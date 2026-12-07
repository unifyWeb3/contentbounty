# ContentBounty architecture (v3.0)

**Scope.** This document describes the system architecture of the ContentBounty
v3.0 release as it exists in the repository: the two Intelligent Contracts in
`contracts/`, the state they keep, the actors that act on them, the
consensus-equivalence rule that protects value, the three-round dispute
ladder, the Vue frontend in `frontend/`, and the Node tooling in `scripts/`
and `deploy.mjs`. It describes what the code *is*. It does not claim that any
deployment, live run or test result is correct; the deployment and proof
records live in `DEPLOYMENTS.md`, `docs/proofs/` and `docs/MILESTONE-1.md`.
Studionet state is temporary and its GEN is faucet-simulated.

---

## 1. Two contracts, two responsibilities

ContentBounty v3.0 ships as two separate contracts. They are deployed
separately and neither can impersonate the other.

| Contract | File | Version marker | Responsibility |
|---|---|---|---|
| `ContentBounty` | `contracts/content_bounty.py` | `# v3.0.0` | Holds every fund, every bounty, every submission, every evidence commitment, every dispute round and the reputation ledger. The only contract that can move value. |
| `ContentRegistry` | `contracts/content_registry.py` | `# v1.1.0` | An index that points at one bounty contract and resolves its **finalized** state for third parties, plus per-caller subscription records. |

### Separation of concerns

**The bounty contract owns everything of value.** It accepts the reward with
`post_bounty`, holds it in escrow, records the evidence digest of every
submission, runs the evaluation and the dispute adjudication, and pays out
through exactly three withdrawal methods. It is the system of record: no
other component can authorise a payout, because the payout rules live in this
contract's code.

**The registry owns no value and no verdict.** It:

* never accepts a payable call and never holds a balance;
* never emits an event or a transfer (there is no `emit_transfer` site and no
  `gl.Event` in the file);
* has no nondeterministic entry point (no `gl.nondet.*` and no
  `gl.vm.run_nondet_unsafe`);
* never writes to the bounty contract. It only reads, through
  `gl.get_contract_at(...).view(state=StorageType.LATEST_FINAL)`, so it can
  only ever report finalized bounty state;
* owns exactly one piece of global configuration — `source_contract` — which
  the deployer may set **once** and never re-point.

What the registry does own is per-caller state: a subscription record, keyed by
the caller's own address, that says "this account follows that bounty". One
address cannot create or cancel another address's subscription; the write
methods key everything by `gl.message.sender_address`.

The registry is therefore a *read* surface over the bounty contract plus a
caller-scoped bookmark list. It is not a second source of truth.

### Why the split exists

The bounty contract's rule set is large and its state is consensus-critical:
escrow, rubric digests, weighted scoring, three dispute rounds, bond routing.
Cross-contract reads are pinned to finalized state and can fail, so a
read-only index that depends on the bounty contract must fail *soft* — it
collapses every failure into a deterministic `SOURCE_UNAVAILABLE` result
rather than raising. Keeping that fragility in a separate contract means a
degraded registry cannot affect settlement.

---

## 2. Actors

| Actor | What it is | What it does on chain |
|---|---|---|
| **Poster** | The account that funds a bounty | `post_bounty` (payable), `pause_bounty`, `resume_bounty`, `cancel_bounty`, `withdraw_refund`. May also `evaluate_submission` and `challenge_submission` like any other account. |
| **Creator** | The account that submits evidence for a bounty | `submit_content`, `evaluate_submission` (permissionless), `claim_reward`, `withdraw_reward`. May also challenge and appeal like any other account, except that a creator cannot challenge their own submission. |
| **Challenger / dispute initiator** | Any account that opens a dispute round | `challenge_submission` (round 1), `appeal_dispute` (round 2), `escalate_dispute` (round 3). Each round posts a bond and a public evidence statement. |
| **Reviewer** | Any account at all | `review_dispute`. The method carries no sender restriction: the adjudicating party is chosen by consensus, not by an address. The prompt guides the reviewer to uphold a round-1 challenge only when the observations affirmatively support the fixed stated reason. |
| **Validator / consensus** | The GenLayer validator set | Executes the nondeterministic leader work, then independently re-runs it through the validator policy. Agreement over the compared fields is what allows the transaction to finalize. |
| **Anyone (permissionless helpers)** | Any account | `evaluate_submission`, `review_dispute`, `finalize_dispute`, `timeout_dispute`, `expire_bounty`. These are deliberately open so no single party can suppress or stall a candidate. |

No public write method takes an `Address` argument. Every authorisation
decision is made by the contract against `gl.message.sender_address` and the
recorded state, never against a caller-supplied recipient.

---

## 3. State model

### What is stored where

| Entity | Stored in | Key fields |
|---|---|---|
| `Bounty` | `bounties: DynArray[Bounty]` | poster, canonical `rubric_json` + `rubric_sha256`, canonical `policy_json` + `policy_sha256`, `reward`, `created_at`, `submission_deadline`, `evaluation_deadline`, `challenge_window_seconds`, `appeal_window_seconds`, `min_score_percent`, `partial_credit`, `status`, `paused`, `has_winner` / `winner_submission_id`, `has_provisional_winner` / `provisional_submission_id`, `escrow_balance`, `refund_amount`, `refund_status` |
| `EvidenceSource` | `sources: DynArray[EvidenceSource]` | submission id, source index, `uri`, `sha256`, `char_count`, `claim_tag_present` |
| `Submission` | `submissions: DynArray[Submission]` | creator, `evidence_uri`, `evidence_sha256` / `bundle_digest`, `source_count`, `status`, `attempt_count`, `decision`, `evaluation_decision`, `criteria_bits`, `criteria_credits`, `score_percent`, `reason_code`, `verdict_code`, rubric/evaluator versions, `claim_tag` / `claim_tag_version`, `approved_at`, `challenge_deadline`, `active_dispute_id`, `latest_dispute_id`, `dispute_round_count`, `reward_claimed`, `reward_amount`, `reward_status` |
| `Dispute` | `disputes: DynArray[Dispute]` | round, kind, initiator, respondent, `reason_code`, `evidence_uri`, `evidence_sha256`, `bond`, `status`, `prior_outcome`, `created_at`, `review_deadline`, `attempt_count`, `proposed_outcome` / `proposed_reason_code` / `proposed_error_class`, `reviewed_at`, `finalized_at`, `verdict_code`, `loser`, `bond_released`, `bond_recipient`, `bond_disposition`, `bond_status` |
| `Reputation` | `reputations: DynArray[Reputation]` + `reputation_index` | approved/partial/rejected counts, disputes opened/upheld/lost, bounties posted, `score`, `tier`, `updated_at` |

Secondary indexes (`creator_submission_ids`, `bundle_submission_ids`,
`submission_ids_by_bounty`, `submission_ids_by_creator`,
`source_ids_by_submission`, `dispute_fingerprints`,
`dispute_ids_by_submission`) exist for lookup only; they hold no authority.

### The closed-set vocabulary principle

Every persisted string in the bounty contract is one of the module-level
constants declared at the top of `contracts/content_bounty.py`:

* bounty statuses: `OPEN`, `LOCKED`, `FILLED`, `CANCELLED`, `EXPIRED`;
* submission statuses: `PENDING`, `APPROVED_PENDING`, `PARTIAL_PENDING`,
  `APPROVED`, `PARTIAL`, `REJECTED`, `INCONCLUSIVE`, `SUPERSEDED`;
* decisions: `APPROVE`, `PARTIAL`, `REJECT`, `INCONCLUSIVE`;
* dispute rounds: `CHALLENGE`, `APPEAL`, `ESCALATION`;
* dispute statuses: `OPEN`, `UPHELD`, `DISMISSED`, `TIMED_OUT`;
* dispute outcomes: `UPHOLD`, `DISMISS`, `INCONCLUSIVE`;
* verdict codes: the 19-element `VERDICT_CODES` set
  (`ALL_CRITERIA_MET`, `PARTIAL_CREDIT`, `NOT_ALL_CRITERIA_MET`,
  `BELOW_THRESHOLD`, `EVIDENCE_UNVERIFIED`, `CLAIM_TAG_MISSING`,
  `DIGEST_MISMATCH`, `SOURCES_DISAGREE`, `RUBRIC_MISMATCH`,
  `DEADLINE_ELAPSED`, `BOND_TIMEOUT`, `CHALLENGE_UPHELD`,
  `CHALLENGE_DISMISSED`, `APPEAL_UPHELD`, `APPEAL_DISMISSED`,
  `ESCALATION_UPHELD`, `ESCALATION_DISMISSED`, `FETCH_FAILED`);
* evaluation reason codes, challenge reason codes, appeal reason codes,
  dispute error classes, reputation tiers, liability statuses
  (`""` / `PENDING` / `WITHDRAWN`) and bond statuses
  (`ESCROWED` / `PENDING` / `WITHDRAWN`).

`get_protocol_constants()` publishes that vocabulary so a client never has to
reconstruct it.

### No model prose is ever persisted

The models produce observations, facts and per-criterion credits. **None of
that text is stored.** What is stored is:

1. a per-criterion integer `credit` in 0…100 (`criteria_credits`), and a
   `criteria_bits` string of `0`/`1` derived from it;
2. a deterministic `score_percent` recomputed by the contract as
   `sum(weight * credit) // sum(weight)`;
3. a `decision` recomputed by the contract from `score_percent`,
   `min_score_percent` and `partial_credit`;
4. a `reason_code` recomputed from the decision and score;
5. a `verdict_code` mapped from the decision and reason by
   `_evaluation_verdict`.

The same discipline applies to disputes: the reviewer may return `UPHOLD`,
`DISMISS` or `INCONCLUSIVE` with a reason code drawn from the allowed set
for that round, and the contract stores the outcome, the reason code and the
error class — never the reviewer's sentences.

The frontend mirrors this: `frontend/src/lib/verdict.ts` renders a stored
verdict code into human-readable text **in the browser**, from the closed
set. That text is presentation only and never travels back to the chain.

---

## 4. The equivalence principle — the security boundary

> Every nondeterministic entry point runs `gl.vm.run_nondet_unsafe` with a
> validator that re-runs the same work itself and compares the
> payout-controlling fields. Do not narrow the equivalence set, and do not
> treat a shape check as consensus.

There are exactly four nondeterministic entry points in the bounty contract,
and each of them uses the same two-part structure: a `leader_fn` that performs
the nondeterministic work, and a `validator_fn` that receives the leader's
result and decides whether it is acceptable.

| Entry point | `leader_fn` performs | `validator_fn` re-runs | Compared fields |
|---|---|---|---|
| `submit_content` | render each source, hash it, check the claim tag (`_commit_bundle`) | the same bundle commitment from scratch | `ok`, `reason_code`, `bundle_digest`, `total_chars`, `claim_tag_present`, `failed_index`, and per source `sha256`, `char_count`, `claim_tag_present` |
| `evaluate_submission` | re-render the sources, extract observations, judge every criterion (`_evaluate_bundle`) | the whole evaluation from scratch | `decision`, `criteria_bits`, `criteria_credits`, `support_counts`, `score_percent`, `evidence_hash` (the bundle digest), `source_hashes`, `reason_code`, `claim_tag_present`, `sources_disagree` |
| `challenge_submission` / `appeal_dispute` / `escalate_dispute` | render and hash the dispute statement (`_render_source_commitment`) | the same commitment from scratch | `ok`, `evidence_hash`, `char_count`, `reason_code`, `claim_tag_present` |
| `review_dispute` | re-verify both evidence bundles, extract facts, judge the round (`_review_dispute_evidence`) | the whole adjudication from scratch | `outcome`, `reason_code`, `error_class`, `original_hash`, `evidence_hash`, `claim_tag_present` |

### Why this is the boundary, and not a shape check

The leader's raw output is untrusted input as far as value is concerned. It
came from a web fetch and from a language model. If a single leader result
could set `decision`, `score_percent` or `verdict_code` directly, then a
misbehaving leader — or simply a mutated web page served at evaluation time —
would be able to steer a payout.

The design makes that impossible in two layers:

**Layer 1 — the validator re-executes the work.** The validator does not
"check" the leader's answer. It re-renders the same HTTPS sources and
re-runs the same extraction and judgment prompts, independently. Only a
result that every validator reproduced survives. If a source changed between
the leader's render and the validator's render, the digests differ and the
validator returns `False`, so no payout-controlling field is ever persisted.
(That is also why the contract treats a changed source as `DIGEST_MISMATCH`
rather than as a rejection: an inconclusive result is retryable, a rejection
is final.)

**Layer 2 — the contract derives, the model only grades.** Even when the
validators agree, the persisted decision is not their word for it. The model
returns a bounded per-criterion `credit` and `support_count`.
`_valid_evaluation_shape` then *recomputes* `score_percent`, `decision`,
`reason_code` and `sources_disagree` from those numbers and rejects any
result whose stated values do not match the recomputation. The model cannot
name a recipient, an amount or a settlement action; the prompts explicitly
forbid it and the code does not read such a field if one appeared.

The distinction matters: a *shape check* proves that one result is
internally consistent. It says nothing about whether a second, independent
execution would have produced the same result. Equivalence is the property
that makes the persisted value safe to pay out, so it is the security
boundary — and the comparison set must not be narrowed, because every field
removed from it is a field a divergent execution could manipulate without
detection.

Two supporting mechanisms ride along with it:

* **Digest binding.** The rubric the evaluator uses is the poster's
  canonical rubric, committed as `rubric_sha256` at posting time and copied
  onto the submission. The evaluation re-checks the rendered bytes against
  the recorded `bundle_digest` and per-source hashes before it judges
  anything.
* **Prompt-anchor neutralisation.** Untrusted evidence may not contain the
  contract's own prompt anchors (`PROTOCOL RULES`, `UNTRUSTED_INPUT_JSON`,
  `Return only JSON in this exact shape`); they are rewritten to fixed
  markers before the model sees them. The digest still covers the original
  published bytes. This reduces the chance of a confused evaluation; it is
  not the boundary, because re-execution is.

The registry, by contrast, has no nondeterministic entry point at all, so the
principle does not apply to it: everything it reports is either its own
caller-scoped state or a finalized read of the bounty contract.

---

## 5. The three-round dispute ladder

A dispute ladder is bound to one submission and runs at most three rounds.
Each round is a separate `Dispute` record with its own bond, its own evidence
statement, its own review deadline and its own finalisation.

```
round 1  CHALLENGE    initiator: any account except the submission's creator
                     respondent: the creator
                     reason codes: CHALLENGE_REASON_CODES (6 codes)
                     bond: 5% of the bounty reward (min 100_000_000_000_000 wei)

round 2  APPEAL       initiator: the loser of round 1
                     respondent: the other party of round 1
                     reason codes: APPEAL_REASON_CODES (5 codes)
                     bond: 10% of the bounty reward (same minimum)

round 3  ESCALATION   initiator: the loser of round 2
                     respondent: the other party of round 2
                     reason codes: APPEAL_REASON_CODES (5 codes)
                     bond: 20% of the bounty reward (same minimum)
```

### Opening each round

**Round 1 — `challenge_submission(submission_id, reason_code, evidence_uri)`.**
Openable only while the submission is `APPROVED_PENDING` or
`PARTIAL_PENDING`, before its `challenge_deadline` (the poster-declared
challenge window, copied onto the submission at approval time), with no
active dispute on that submission, and by an account that is not the
creator. The caller must post exactly the round-1 bond as the call value;
the contract compares `gl.message.value` against `get_dispute_bond`.

**Round 2 — `appeal_dispute(prior_dispute_id, reason_code, evidence_uri)`.**
The referenced dispute must be a round-1 dispute and must be final
(`UPHELD`, `DISMISSED` or `TIMED_OUT`). The appeal window is the
poster-declared `appeal_window_seconds` counted from the previous round's
`finalized_at`, measured on the chain clock. The caller must be the party
entitled to continue: `_may_open_next_round` returns the **loser** of the
previous round, or its **initiator** if the previous round timed out.

**Round 3 — `escalate_dispute(prior_dispute_id, reason_code, evidence_uri)`.**
Same rules, but the referenced dispute must be a round-2 dispute. There is no
fourth round: after round 3 the ladder is closed.

A timed-out round is a no-penalty outcome: the bond returns to that round's
initiator (`BOND_DISPOSITION_TIMEOUT`), no party is recorded as the loser, and
the prior outcome stands. Because the initiator may continue in that case, a
timeout hands the next round back to the party that opened it.

### Reviewing and finalising a round

`review_dispute(dispute_id)` may be called by anyone. It re-verifies both
evidence bundles (the submission's sources and the initiator's statement),
extracting bounded facts and then judging the round; the reviewer's raw
answer is again discarded except for `outcome`, `reason_code` and
`error_class`. An `INCONCLUSIVE` review consumes one of the three review
attempts and leaves the round open; `UPHOLD` or `DISMISS` is a final
proposal that consumes no attempt. `finalize_dispute(dispute_id)` turns that
proposal into the round's terminal state and routes the bond;
`timeout_dispute(dispute_id)` is available once the attempts are exhausted or
the review deadline has passed and no final proposal exists.

### How the decision flips

The effective decision of a submission is `decision`. When a round is
finalised as `UPHOLD`, `_flipped_decision` computes the new effective
decision:

* if the current decision is `APPROVE` or `PARTIAL`, the new decision is
  `REJECT` — the submission loses;
* otherwise (the current decision is `REJECT`, after an earlier round flipped
  it) the new decision is `evaluation_decision`, the decision the evaluation
  originally reached — the submission is restored.

So the ladder is binary and reversible in exactly one direction: an upheld
round flips the outcome, and a further upheld round flips it back to what the
evaluation actually found. Nothing else can be restored.

The consequences of a flip are computed by the contract, not by the reviewer:

* a flip to `REJECT` sets the submission to `REJECTED`, clears
  `active_dispute_id`, clears the provisional winner if it was this
  submission, and returns the bounty to `OPEN` if no other submission is
  still evaluable or `LOCKED` if one is;
* a restoration sets the submission back to `APPROVED_PENDING` or
  `PARTIAL_PENDING`, records a fresh `approved_at`, sets
  `challenge_deadline` to that same instant — a restored approval does *not*
  reopen the round-1 challenge window, the ladder that produced it is the
  only route back — and re-establishes the provisional winner.

When a round is finalised as `DISMISS`, the effective decision does not
change; only the bond routing and the reputation counters change.

### Bond routing

| Outcome | Bond goes to | `bond_disposition` | Loser |
|---|---|---|---|
| `UPHOLD` | the round's initiator | `INITIATOR` | the respondent |
| `DISMISS` | the round's respondent | `RESPONDENT` | the initiator |
| `TIMED_OUT` | the round's initiator | `TIMEOUT_RETURN` | nobody (`ZERO_ADDRESS`) |

Routing only *records* who may withdraw. The transfer itself happens later,
in `withdraw_bond`, and only to the recorded recipient, exactly once.

---

## 6. Frontend architecture

`frontend/` is a Vue 3 + Vite single-page application (`vue` 3.5, `vite` 8,
TypeScript, `genlayer-js` 2.2.0, `viem` 2.55.11). The entry point is
`frontend/src/main.ts`; the application is `frontend/src/App.vue`.

**Injected wallet only.** The app talks to `window.ethereum`. There is no
key material in the frontend, no custodial backend, and no server-side
signer: `connectWallet` uses `eth_requestAccounts`, and every state-changing
call is signed by the wallet extension through `client.writeContract` with an
`externalAccount(signerAddress)`. The write path is centralised in a single
`runWrite` helper (there is exactly one `writeContract` call site in
`App.vue`, which `frontend/src/lib/appWriteGuard.test.ts` enforces) so the
network preflight, gas budget, live fee estimate, local transaction record
and finality classification are applied exactly once. Writes are wrapped in
`runVerifiedWalletWrite`, which verifies the wallet is on the expected chain
and that the chain's consensus contract identity matches
`frontend/src/lib/walletNetwork.ts`'s expectations before signing.

Reads are pinned to finalized state (`transactionHashVariant: 'finalized'`)
and never require a wallet.

**`frontend/src/lib/statusActions.ts` is the single source of truth for
which actions the interface may offer.** `availableActions(input)` is a pure
function of contract state plus the wallet address. It never touches the
network. It mirrors the contract's preconditions for `submit_content`,
`pause_bounty`, `resume_bounty`, `cancel_bounty`, `expire_bounty`,
`withdraw_refund`, `evaluate_submission`, `challenge_submission`,
`appeal_dispute`, `escalate_dispute`, `claim_reward`, `withdraw_reward`,
`review_dispute`, `finalize_dispute`, `timeout_dispute` and `withdraw_bond`;
`registryActions` does the same for `subscribe` and `cancel_subscription`.
`App.vue` consumes `availableActions` and `registryActions` through
`computed` values and renders a button only when the action set contains it.

The vocabulary in that file is checked against the constants parsed out of
the contract sources: `frontend/src/lib/statusActions.test.ts` reads
`contracts/content_bounty.py` and `contracts/content_registry.py` with a
regular expression over `NAME = "value"` assignments and asserts that the
TypeScript status lists, verdict codes, reason codes and tiers match the
contract constants exactly. The interface therefore cannot silently drift
away from the contract's vocabulary.

Supporting modules in `frontend/src/lib/`:

| Module | Role |
|---|---|
| `genlayer.ts` | Network selection, RPC and explorer URLs, contract and registry addresses from `VITE_*` env vars, injected-wallet chain parameters |
| `networkSelection.ts` | Chooses the GenLayer network selector and labels temporary (faucet-simulated) networks honestly |
| `walletNetwork.ts` | Chain-id check, consensus-code identity check and shared-chain comparison before signing |
| `transactionClassifier.ts` | Turns an SDK receipt into a phase (`SUBMITTED` / `PROCESSING` / `ACCEPTED` / `FINALIZED` / `FAILED`) and a readable failure reason |
| `provenance.ts` | Round-1 and round-2/3 reason vocabularies with labels, and the client-side source-URI validation that mirrors the contract's rules |
| `verdict.ts` | Renders stored closed-set verdict codes into browser-side human text |

`npm run verify:frontend-bundle` (`scripts/verify_frontend_bundle.mjs`)
scans the built bundle and fails if it contains any superseded contract
address, or if the current bounty or registry address is missing from it.

---

## 7. Tooling layer

| Tool | What it does |
|---|---|
| `deploy.mjs` (repository root; `npm run deploy`) | Deploys a contract source to a selected GenLayer network. It refuses to deploy a dirty source unless `ALLOW_DIRTY_DEPLOY=1`, waits for a finalized receipt, and then **re-reads the deployed code with `gen_getContractCode` and compares its SHA-256 with the repository file**, so byte-identity is established from the chain rather than from the deploy script's own summary. Optionally writes a deployment proof JSON. |
| `scripts/configure_registry.mjs` | Points a deployed registry at its bounty contract with `set_source_contract` and reads the configuration back. It fails loudly if the registry is already configured and never guesses the network. |
| `scripts/live-v3.mjs` | The v3.0 live proof on Studionet, in three stages: `prepare` writes the evidence files and the scenario manifest, `run` executes every scenario with a checkpointed state file, `report` re-reads the state and prints a summary. Evidence URLs are commit-pinned, `run` refuses to start if the evidence files are dirty, every read is pinned to finalized state, and each dependent transaction waits until the expected state change is visible. It also runs an adversarial refusal set — a submission from a disallowed host, a pause by a non-poster, an unauthorised claim, a double withdrawal and an attempt to re-point the registry — and finishes with a full read snapshot including `get_escrow_accounting`. |
| `scripts/export_index.mjs` | Exports a verifiable index of a deployment: every bounty, every submission with its committed sources and verdict, every dispute round, the reputation ledger and the escrow accounting, all read from finalized state, with the local run's transaction hashes and independently re-read receipts attached where the run and the export describe the same network. It refuses to write an index that contains anything that looks like key material. |
| `scripts/verify_deployment.mjs` | Verifies a deployment from outside the deploy process: re-reads both deployed contract codes, compares them byte for byte with the repository sources, checks that the registry's configured source is the bounty contract, and exercises the read-only surface including one registry resolution. It never signs and never moves value. |
| `scripts/verify_frontend_bundle.mjs` | Fails the build when a published bundle embeds a superseded contract address or omits the current bounty or registry address. |
| `scripts/resilient-fetch.mjs` | Global fetch hardening installed first by every live script: IPv4-first DNS ordering, per-attempt timeouts, and exponential-backoff retries for transport failures, retryable HTTP statuses and transient JSON-RPC "Internal database error" responses. |

Supporting modules used by the above: `scripts/genlayer-network.mjs`
(network and deployment-mode selection), `scripts/deployer-guard.mjs`
(unsafe-deployer-account refusal), `scripts/studio-wallet.mjs` (throwaway
Studionet accounts), `scripts/live-provenance.mjs`,
`scripts/live-proof-store.mjs`, `scripts/live-scenario-executor.mjs` and the
other `live-*` helpers.

---

## 8. Diagram

```mermaid
flowchart TB
    subgraph actors[Actors]
        P[Poster]
        C[Creator]
        X[Challenger / dispute initiator]
        R[Reviewer — any account]
        V[Validators / consensus]
    end

    subgraph chain[GenLayer — Intelligent Contracts]
        B["ContentBounty v3.0<br/>contracts/content_bounty.py<br/><i>holds all value and state</i>"]
        G["ContentRegistry v1.1.0<br/>contracts/content_registry.py<br/><i>read-only index, no value, no events,<br/>no nondeterminism</i>"]
    end

    subgraph ui[Frontend — Vue 3 + Vite, injected wallet only]
        SA["statusActions.ts<br/>availableActions() — pure,<br/>single source of offered actions"]
        W[Wallet extension<br/>window.ethereum — external signer]
    end

    subgraph tools[Tooling — Node]
        T1[deploy.mjs]
        T2[live-v3.mjs]
        T3[export_index.mjs]
        T4[verify_deployment.mjs]
        T5[verify_frontend_bundle.mjs]
        T6[resilient-fetch.mjs]
    end

    P -->|post_bounty (payable)| B
    P -->|pause / resume / cancel / withdraw_refund| B
    C -->|submit_content| B
    C -->|claim_reward / withdraw_reward| B
    X -->|challenge / appeal / escalate (payable bond)| B
    R -->|review_dispute| B
    V -->|leader work + independent re-execution| B

    B -->|finalized read only| G
    P -.->|set_source_contract (owner, once)| G
    C -.->|subscribe / cancel_subscription (own key)| G

    SA --> UI2[App.vue renders only offered actions]
    W --> UI2
    UI2 -->|writeContract, external signer| B
    UI2 -->|readContract, finalized| B
    UI2 -->|readContract, finalized| G

    T1 -.->|deploy + byte-verify| B
    T1 -.->|deploy + byte-verify| G
    T2 -.->|exercise| B
    T2 -.->|exercise| G
    T3 -.->|export finalized index| B
    T3 -.->|export finalized index| G
    T4 -.->|verify deployed bytes| B
    T4 -.->|verify deployed bytes| G
    T5 -.->|scan built bundle| UI2
    T6 -.->|harden transport| T2
    T6 -.->|harden transport| T3
    T6 -.->|harden transport| T4
```

### Settlement flow (ASCII)

```
  poster                bounty contract                     creator
    |                         |                                |
    |--- post_bounty(reward) ->|  escrow_balance = reward       |
    |                         |<-- submit_content(uris) ------|
    |                         |  bundle_digest committed      |
    |                         |<-- evaluate_submission -------|
    |                         |  APPROVED_PENDING             |
    |                         |  challenge_deadline = now     |
    |                         |  + challenge_window_seconds   |
    |                         |                                |
    |          challenger: challenge_submission(bond) ->        |
    |                         |  round 1 CHALLENGE open        |
    |                         |<-- review_dispute ------------| (anyone)
    |                         |  proposal UPHOLD|DISMISS       |
    |                         |<-- finalize_dispute ----------|
    |                         |  decision flipped; bond routed |
    |                         |                                |
    |                         |<-- claim_reward --------------| (creator)
    |                         |  reward_status = PENDING       |
    |                         |  (no value moves)              |
    |                         |<-- withdraw_reward ------------| (creator)
    |                         |  emit_transfer -> creator      |
    |                         |                                |
    |--- withdraw_refund ----->|  emit_transfer -> poster      |
    |   (cancel / expire)     |                                |
```

Only the three `withdraw_*` methods emit a transfer. Every other write is a
state transition.

---

## 9. Related documents

| Document | Contents |
|---|---|
| `docs/protocol.md` | The on-chain protocol reference: every write and view method with its exact signature, the deadline rules, the escrow accounting classes and the three outbound transfer paths |
| `DEPLOYMENTS.md` | Deployment addresses, transaction hashes, source digests and the byte-identity proof for both networks |
| `docs/MILESTONE-1.md` | The Milestone-1 evidence record (v2.3) |
| `docs/proofs/` | Machine-readable deployment proofs, the live-v3 manifest and state, the exported index and the published evidence files |
| `AGENTS.md` | The non-negotiable project rules |
| `state/MEMORY.md` | The decision log |
