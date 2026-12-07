# API reference (v3.0)

**Scope.** This is the client-facing reference for the deployed contracts and
the JavaScript tooling in this repository. The full prose specification of each
method's preconditions is in [`protocol.md`](protocol.md); this document is the
caller's index: addresses, SDK patterns, method lists, error strings, return
shapes and script entry points.

The reference describes the source in this repository. It does not guarantee
that a particular address is configured in a particular frontend; verify the
address against [`DEPLOYMENTS.md`](../DEPLOYMENTS.md) and the byte-identity
proof before sending value.

---

## 1. Deployments

| Network | Chain id | Bounty contract | Registry contract |
|---|---|---|---|
| **Studionet** (primary) | `61999` | `0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6` | `0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE` |
| **Studio-dev** (fallback) | `61997` | `0xcE3cc1e115d04FD1E94c4f212d5d96266FF87cDb` | `0x6C9d588ad57654c427752EC6476f9e052E8c81E1` |

SDK selectors: `studionet` and `studioDevnet`. RPC endpoints:
`https://studio.genlayer.com/api` and `https://studio-dev.genlayer.com/api`.
Explorers: `https://explorer-studio.genlayer.com` and
`https://explorer-studio-dev.genlayer.com`.

Both deployments are byte-identical to the repository source:

| Contract | Source SHA-256 |
|---|---|
| `contracts/content_bounty.py` | `d1d9a748649a7cb966fbe377f58baf16b1ab05e64b16fa879d4fdc32928e8a05` |
| `contracts/content_registry.py` | `0e557f377958496cc4421bcdfdbe245ddeaa28fbb143946a8a109b36d7fe43f4` |

---

## 2. SDK setup

`genlayer-js` is pinned to `2.2.0`. A read client:

```js
import { createClient } from 'genlayer-js'
import { studionet } from 'genlayer-js/chains'

const client = createClient({ chain: studionet })
```

A write client needs an account and a provider:

```js
const writer = createClient({
  chain: studionet,
  account: '0x…',          // the injected wallet's address
  provider: window.ethereum,
})
```

### Reads must be pinned to finalized state

```js
const bounties = await client.readContract({
  address: '0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6',
  functionName: 'get_bounties_page',
  args: [0, 50],
  transactionHashVariant: 'finalized',
})
```

Pinning matters. The default `latest-nonfinal` variant can observe a torn
snapshot, and a finalized receipt does not guarantee that the next transaction
will execute against state that includes it. A client that writes after a read
should poll the finalized read until the expected change appears.

### Writes need explicit gas and fees

```js
const fees = await writer.estimateTransactionFees({})
const hash = await writer.writeContract({
  account: externalAccount,      // { address, type: 'json-rpc' }
  address: '0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6',
  functionName: 'post_bounty',
  args: [title, description, rubricJson, policyJson, 86_400, 3_600],
  value: 5n * 10n ** 18n,        // 5 GEN
  gas: 8_000_000n,               // the frontend uses 12_000_000n
  fees,
})
```

The frontend waits for `TransactionStatus.ACCEPTED`, classifies the receipt,
and then waits for `TransactionStatus.FINALIZED` separately. A successful write
is `statusName === 'FINALIZED'` **and**
`executionResultName === 'FINISHED_WITH_RETURN'`; `resultName` is
`MAJORITY_AGREE` (SDK 2.2.0) or `AGREE` (older maps). The shared classifier is
`frontend/src/lib/transactionClassifier.ts`.

### Values and arguments

| Contract type | JavaScript value |
|---|---|
| `u256` | `bigint` (a decimal string is accepted by some SDK paths; do not rely on it) |
| `str` | `string` |
| `bool` | `boolean` |
| `Address` | `0x`-prefixed 20-byte string |
| `list` | `Array` |

Timestamps are Unix epoch **seconds**, derived from the chain's transaction
timestamp. They are not milliseconds.

---

## 3. Bounty contract — write methods

All writes are state transitions. Only the three `withdraw_*` methods transfer
value. `payable` marks methods that must receive native value.

| Method | Payable | Purpose |
|---|---|---|
| `post_bounty(title, description, rubric_json, policy_json, submission_window_seconds, evaluation_grace_seconds) -> u256` | yes | Create a bounty; the sent value is the reward and escrow. |
| `pause_bounty(bounty_id)` | no | Poster stops submissions, evaluation and new dispute rounds. |
| `resume_bounty(bounty_id)` | no | Poster reverses a pause. |
| `submit_content(bounty_id, source_uris) -> u256` | no | Commit 1–3 HTTPS sources and a claim tag. |
| `evaluate_submission(submission_id) -> dict` | no | Run the weighted rubric through the consensus evaluator. |
| `challenge_submission(submission_id, reason_code, evidence_uri) -> u256` | yes | Open round 1; send the exact 5 % bond. |
| `appeal_dispute(prior_dispute_id, reason_code, evidence_uri) -> u256` | yes | Open round 2 as the round-1 loser; send the exact 10 % bond. |
| `escalate_dispute(prior_dispute_id, reason_code, evidence_uri) -> u256` | yes | Open round 3 as the round-2 loser; send the exact 20 % bond. |
| `review_dispute(dispute_id) -> dict` | no | Ask the consensus reviewer for a proposal. Permissionless. |
| `finalize_dispute(dispute_id) -> dict` | no | Apply a final `UPHOLD` / `DISMISS` proposal. Permissionless. |
| `timeout_dispute(dispute_id) -> dict` | no | Close an unreviewable round with no penalty. Permissionless. |
| `claim_reward(submission_id)` | no | Mark the creator reward (or partial payout) withdrawable. |
| `withdraw_reward(submission_id)` | no | Transfer the creator reward. **Value path 1.** |
| `withdraw_refund(bounty_id)` | no | Transfer the poster refund, including a partial residual. **Value path 2.** |
| `withdraw_bond(dispute_id)` | no | Transfer the dispute bond to its recorded recipient. **Value path 3.** |
| `cancel_bounty(bounty_id)` | no | Poster refund for a bounty with no submissions. |
| `expire_bounty(bounty_id)` | no | Poster refund after the evaluation grace with no winner. |

### The dispute bond must be read first

```js
const bond = await client.readContract({
  address: BOUNTY,
  functionName: 'get_dispute_bond',
  args: [submissionId, round],     // round = 1, 2 or 3
  transactionHashVariant: 'finalized',
})
// send exactly `bond`; any other value is refused with "Incorrect dispute bond"
```

---

## 4. Bounty contract — view methods

Twenty-three views. None mutates state or moves value.

| Method | Returns |
|---|---|
| `get_claim_tag(bounty_id, creator_address)` | The `cb-…` claim tag for that bounty and address. |
| `get_allowed_sources()` | The allowed source-host list. |
| `get_bounty_count()` | Number of bounties. |
| `get_submission_count()` | Number of submissions. |
| `get_dispute_count()` | Number of disputes (ids are 1-based). |
| `get_open_dispute_count()` | Number of `OPEN` disputes. |
| `get_bounty(bounty_id)` | Full bounty record. |
| `get_bounty_policy(bounty_id)` | Policy JSON, digest and decoded policy fields. |
| `get_submission(submission_id)` | Full submission record. |
| `get_submission_sources(submission_id)` | One record per source: `uri`, `sha256`, `char_count`, `claim_tag_present`. |
| `get_submission_verdict(submission_id)` | Closed-set verdict plus `criteria_json` rows. |
| `get_reward_quote(submission_id)` | `creator_payout`, `poster_residual`, `reward_status`. |
| `get_dispute(dispute_id)` | Full dispute record. |
| `get_dispute_history(submission_id)` | All rounds for one submission, in order. |
| `get_dispute_bond(submission_id, round_number)` | Exact bond for a round. |
| `get_reputation(account)` | Reputation record; zeroed `NOVICE` when absent. |
| `get_reputation_ledger(offset, limit)` | Page of reputation records; `limit` 1–50. |
| `get_escrow_accounting()` | Every liability class and `expected_native_balance`. |
| `get_bounties_page(offset, limit)` | Page of bounty records; `limit` 1–50. |
| `get_submissions_page(bounty_id, offset, limit)` | Page of submissions for a bounty. |
| `get_creator_submissions_page(creator, offset, limit)` | Page of submissions for a creator. |
| `get_disputes_page(offset, limit)` | Page of dispute records. |
| `get_protocol_constants()` | The full closed-set vocabulary and bounds. |

Full return shapes: [`protocol.md` §4](protocol.md#4-bounty-contract--view-methods).

---

## 5. Registry contract

The registry is an index, not a trust boundary. It holds no value, emits no
events and has no nondeterministic entry point. Cross-contract reads use
`StorageType.LATEST_FINAL`.

### Writes

| Method | Purpose |
|---|---|
| `set_source_contract(address)` | Owner-only, set-once pointer to one bounty contract. |
| `subscribe(bounty_id, note)` | Record the caller's interest; `note` ≤ 200 characters. |
| `cancel_subscription(bounty_id)` | Deactivate the caller's own subscription. |

### Views

| Method | Returns |
|---|---|
| `resolve_bounty(bounty_id)` | A source record or `SOURCE_UNAVAILABLE` with a closed-set detail. |
| `resolve_submission(bounty_id, submission_id)` | A submission record, including a bounty-membership check. |
| `resolve_bounty_page(offset, limit)` | A page of source bounty records. |
| `get_owner()` | The deployer that owns the configuration. |
| `get_config()` | `owner`, `source_contract`, `configured_at`, `subscription_count`, `registry_version`. |
| `get_subscription_count()` | Number of subscriptions ever created. |
| `get_subscription(subscription_id)` | One subscription record. |
| `get_subscriber_subscription_count(account)` | A caller's subscription count. |
| `get_subscriber_subscriptions_page(account, offset, limit)` | A caller's subscriptions. |
| `get_subscriptions_page(offset, limit)` | A page of all subscriptions. |
| `get_protocol_constants()` | Registry bounds and closed-set status codes. |

### Source status vocabulary

| `source_status` | `source_detail` | Meaning |
|---|---|---|
| `OK` | `""` | The record was read and validated. |
| `SOURCE_UNAVAILABLE` | `NOT_CONFIGURED` | No source pointer yet. |
| `SOURCE_UNAVAILABLE` | `CALL_FAILED` | The source call failed. |
| `SOURCE_UNAVAILABLE` | `INVALID_SOURCE_SHAPE` | The source returned a record that failed validation. |
| `SOURCE_UNAVAILABLE` | `SUBMISSION_NOT_IN_BOUNTY` | The submission exists but belongs to another bounty. |
| `SOURCE_UNAVAILABLE` | `BOUNTY_NOT_FOUND` | The source's bounty count proves the id cannot exist. |
| `SOURCE_UNAVAILABLE` | `SUBMISSION_NOT_FOUND` | The source's submission count proves the id cannot exist. |

`SOURCE_UNAVAILABLE` is a successful view call with a failure detail, not an
exception. A registry pointed at a **missing** contract is different: the
cross-contract revert aborts the call and cannot be caught. Read
`get_config().source_contract` and compare it to `DEPLOYMENTS.md` before
trusting a registry.

---

## 6. Error strings

The contract raises assertions with fixed messages. A client should match the
message, not a generic “execution failed”.

### Bounty lifecycle

| Message | Raised by |
|---|---|
| `Bounty does not exist` | any method taking a bounty id |
| `Bounty is closed` | pause/resume/evaluate on a terminal bounty |
| `Bounty is paused` | submit/evaluate/new dispute round |
| `Bounty is not paused` | resume |
| `Bounty is already paused` | pause |
| `Bounty is not accepting submissions` | submit on a non-open/locked bounty |
| `Bounty cannot be cancelled` | cancel on a non-open bounty |
| `Bounty has submissions` | cancel with submissions |
| `Bounty has a provisional winner` | cancel/pause/expire while a provisional winner exists |
| `Bounty has an active dispute` | cancel/expire while a dispute is open |
| `Bounty already has a winner` | pause/expire after settlement |
| `Bounty cannot expire` | expire on a terminal bounty |
| `Bounty is not locked for settlement` | claim on a non-locked bounty |
| `Bounty refund already recorded` | cancel/expire twice |
| `Reward must be greater than zero` | `post_bounty` |
| `Invalid title length` / `Invalid description length` | `post_bounty` |
| `Invalid submission window` / `Invalid evaluation grace` | `post_bounty` |
| `Submission deadline passed` | `submit_content` |
| `Evaluation deadline passed` | `evaluate_submission` |
| `Evaluation grace is active` | `expire_bounty` |

### Evidence and evaluation

| Message | Raised by |
|---|---|
| `Invalid source count` | `submit_content` |
| `Sources must be a list` / `Source URI must be a string` | `submit_content` |
| `Duplicate source URI` / `Evidence bundle already submitted` | `submit_content` |
| `Creator already submitted` | `submit_content` |
| `Evidence URI must use HTTPS` | evidence URI validation |
| `Evidence source host is not allowed` | host allowlist |
| `Evidence URI contains whitespace` / `…must not contain a fragment` / `…must not contain credentials` / `…host must be lowercase` / `…canonical HTTPS port` | evidence URI validation |
| `CLAIM_TAG_MISSING: required claim tag is absent` | `submit_content` |
| `Evidence failed submission validation: <reason>` | `submit_content` |
| `Evaluation attempts exhausted` | `evaluate_submission` |
| `Submission is terminal` | `evaluate_submission` |
| `Submission does not exist` | submission methods |
| `Bounty has a provisional winner` | `evaluate_submission` |
| `Invalid consensus result` | post-consensus shape check |

### Disputes

| Message | Raised by |
|---|---|
| `Invalid dispute reason` | any filing |
| `Incorrect dispute bond` | any filing |
| `Open dispute limit reached` | any filing |
| `Duplicate dispute round` | any filing |
| `Challenge deadline elapsed` | round 1 |
| `Submission is not challengeable` | round 1 |
| `Creator cannot challenge own submission` | round 1 |
| `Submission already has an active dispute` | any filing |
| `Only a challenge can be appealed` / `Only an appeal can be escalated` | wrong prior round |
| `Previous round is not the direct predecessor` | wrong round number |
| `Previous round is not final` | prior round still open |
| `Appeal window elapsed` | rounds 2–3 |
| `Only the party entitled to continue may file` | rounds 2–3 |
| `Submission is not appealable` | rounds 2–3 |
| `Dispute does not exist` | dispute methods |
| `Dispute is no longer open` | review/finalize/timeout |
| `Dispute review deadline elapsed` / `Dispute review attempts exhausted` | review |
| `Dispute already has a final proposal` | review |
| `No final dispute proposal` | finalize |
| `Dispute has a final proposal` | timeout |
| `Dispute timeout is not available` | timeout |
| `Invalid dispute evidence commitment` | filing |
| `Dispute evidence failed validation: <reason>` | filing |

### Settlement

| Message | Raised by |
|---|---|
| `Only the creator can claim` | `claim_reward` |
| `Submission is not claimable` | `claim_reward` |
| `Challenge deadline has not elapsed` | `claim_reward` |
| `Active dispute blocks reward claim` | `claim_reward` |
| `Dispute ladder is still open` | `claim_reward` |
| `Reward already claimed` | `claim_reward` |
| `Submission is not the provisional winner` | `claim_reward` |
| `Partial payout is zero` | `claim_reward` |
| `Only the creator can withdraw` / `No reward is withdrawable` | `withdraw_reward` |
| `Only the poster can withdraw the refund` / `No refund is withdrawable` | `withdraw_refund` |
| `Only the bond recipient can withdraw` / `No bond is withdrawable` | `withdraw_bond` |

### Registry

| Message | Raised by |
|---|---|
| `Only the owner can configure the source` | `set_source_contract` |
| `Source contract is already configured` | `set_source_contract` |
| `Source contract must not be the zero address` | `set_source_contract` |
| `Subscription note is too long` | `subscribe` |
| `Already subscribed` | `subscribe` |
| `Subscription limit reached` | `subscribe` |
| `Subscription does not exist` / `Only the subscriber can cancel` / `Subscription is already inactive` | `cancel_subscription` |
| `Subscription does not exist` | `get_subscription` |
| `Invalid page size` | any page view |

---

## 7. Return-shape quick reference

### `get_bounty`

`id`, `poster`, `title`, `description`, `rubric_json`, `rubric_sha256`,
`rubric_version`, `reward`, `created_at`, `submission_deadline`,
`evaluation_deadline`, `challenge_window_seconds`, `appeal_window_seconds`,
`min_score_percent`, `partial_credit`, `policy_json`, `policy_sha256`,
`status`, `paused`, `submission_count`, `has_winner`, `winner_submission_id`,
`has_provisional_winner`, `provisional_submission_id`, `escrow_balance`,
`refund_amount`, `refund_status`.

### `get_submission`

`id`, `bounty_id`, `creator`, `evidence_uri`, `evidence_sha256`,
`bundle_digest`, `source_count`, `status`, `attempt_count`, `submitted_at`,
`evaluated_at`, `decision`, `evaluation_decision`, `criteria_bits`,
`criteria_credits`, `score_percent`, `reason_code`, `verdict_code`,
`rubric_sha256`, `rubric_version`, `evaluator_version`, `claim_tag`,
`claim_tag_version`, `approved_at`, `challenge_deadline`,
`active_dispute_id`, `latest_dispute_id`, `dispute_round_count`,
`reward_claimed`, `reward_amount`, `reward_status`.

### `get_dispute`

`id`, `submission_id`, `bounty_id`, `round`, `kind`, `initiator`,
`respondent`, `reason_code`, `evidence_uri`, `evidence_sha256`, `bond`,
`status`, `prior_outcome`, `created_at`, `review_deadline`, `attempt_count`,
`proposed_outcome`, `proposed_reason_code`, `proposed_error_class`,
`reviewed_at`, `finalized_at`, `verdict_code`, `loser`, `bond_released`,
`bond_recipient`, `bond_disposition`, `bond_status`.

### `get_submission_verdict`

`submission_id`, `bounty_id`, `status`, `verdict_code`, `decision`,
`evaluation_decision`, `criteria_bits`, `criteria_credits`, `score_percent`,
`reason_code`, `rubric_sha256`, `rubric_version`, `evaluator_version`,
`bundle_digest`, `evidence_uri`, `criteria_json`.

`criteria_json` is a **string** containing a JSON array of
`{id, kind, weight, requirement, met, credit}`. Parse it; do not assume it is
already an array.

### `get_reward_quote`

`submission_id`, `bounty_id`, `decision`, `score_percent`, `reward`,
`creator_payout`, `poster_residual`, `reward_status`.

`creator_payout` is the full reward for `APPROVE`,
`reward * score_percent // 100` for `PARTIAL`, and `0` otherwise.

### `get_escrow_accounting`

`bounty_escrow_total`, `refund_pending_total`, `reward_pending_total`,
`bond_escrowed_total`, `bond_pending_total`, `expected_native_balance`,
`bounty_count`, `submission_count`, `dispute_count`, `source_count`.

`expected_native_balance` is the sum of the five liability classes. Compare it
with the observed native balance of the contract address; a difference is an
accounting signal, not proof of theft.

### Registry resolution

```json
{
  "source_status": "OK",
  "source_detail": "",
  "source_contract": "0xA33F4C11…",
  "bounty_id": 4,
  "poster": "0x7f82d071…",
  "title": "DISPUTE: independently verified dataset claim",
  "status": "LOCKED",
  "reward": "5000000000000000000",
  "submission_count": 1,
  "min_score_percent": 100,
  "partial_credit": false,
  "has_winner": false,
  "has_provisional_winner": true
}
```

`reward` is a decimal **string** here (the registry casts it); the bounty
contract returns `reward` as an integer. Normalise before comparing.

---

## 8. Frontend modules

| Module | Exports | Responsibility |
|---|---|---|
| `lib/networkSelection.ts` | `DEFAULT_GENLAYER_NETWORK`, `SUPPORTED_GENLAYER_NETWORKS`, `selectGenLayerNetwork`, `TEMPORARY_NETWORKS` | Resolve `VITE_GENLAYER_NETWORK` to a chain and explorer; label temporary networks. |
| `lib/genlayer.ts` | `NETWORK`, `NETWORK_SELECTOR`, `NETWORK_LABEL`, `RPC_URL`, `EXPLORER_URL`, `CONTRACT_ADDRESS`, `REGISTRY_ADDRESS`, `isDeployedAddress`, `walletChainParameters` | The build-time configuration boundary. |
| `lib/statusActions.ts` | `availableActions`, `registryActions`, `mayOpenNextRound`, `ladderClosed`, `sameAddress`, `isZeroAddress` | The **only** source of which actions the interface may offer. Vocabulary is checked against the contracts. |
| `lib/transactionClassifier.ts` | `classifyTransaction`, `isVerifiedSuccessfulFinalization` | Map an SDK receipt to `SUBMITTED` / `PROCESSING` / `ACCEPTED` / `FINALIZED` / `FAILED`; accept `AGREE` or `MAJORITY_AGREE`. |
| `lib/verdict.ts` | `describeVerdict`, `describeDecision` | Turn a verdict record into user-facing text and a tone. |
| `lib/provenance.ts` | `CHALLENGE_REASONS`, `APPEAL_REASONS`, `DISPUTE_REASONS_BY_ROUND`, `validateSourceUri`, `formatCountdown`, `contractErrorMessage` | Reason vocabularies, client-side URI pre-validation, countdowns and error decoding. |
| `lib/walletNetwork.ts` | `verifyInjectedWalletNetwork`, `runVerifiedWalletWrite`, `WalletNetworkPreflightError` | Verify chain id and shared-chain head before a write; refuse a stale or wrong network. |

The interface never holds a signing key. It uses an injected wallet, verifies
the chain before signing, and re-reads finalized state after a receipt.

---

## 9. Scripts

| Script | Purpose |
|---|---|
| `deploy.mjs` | Deploy a contract, record a deployment proof, refuse a dirty source unless `ALLOW_DIRTY_DEPLOY=1`. |
| `scripts/configure_registry.mjs` | Call `set_source_contract` once. |
| `scripts/verify_deployment.mjs` | Read `gen_getContractCode`, compare SHA-256, verify registry wiring and one resolved bounty. |
| `scripts/export_index.mjs` | Export a verified index of bounties, submissions, disputes and reputation, with live-run provenance only when the network matches. |
| `scripts/live-v3.mjs` | Resumable live harness: `prepare`, `run`, `report`. |
| `scripts/verify_frontend_bundle.mjs` | Reject a built bundle containing any superseded address or missing the current pair. |
| `scripts/network-health.mjs` | Probe the configured RPC and chain id. |
| `scripts/resilient-fetch.mjs` | DNS `ipv4first`, per-attempt timeout, bounded retries. Must be **called** via `installResilientFetch()`. |
| `scripts/export_live_proof.mjs` | Validate or export a sanitized live proof. |

Common commands:

```bash
npm run lint:contract
npm run check:contract
npm run check:contract:registry
npm run test:contract
npm run test:contract:registry
npm run test:evidence
npm run test:network
npm run test:lifecycle
npm run test:hosting
npm run test:tooling
npm --prefix frontend test
npm run build:frontend
npm run verify:frontend-bundle
npm run verify:deployment
npm run export:index
```

---

## 10. Artefacts

### Deployment proof (`docs/proofs/deploy-*.json`)

| Field | Meaning |
|---|---|
| `network`, `chain_id`, `rpc_url` | Deployment target. |
| `contract_address` | Deployed address. |
| `transaction_hash` | Deployment transaction. |
| `source_path`, `source_sha256` | Repository file and its digest. |
| `deployed_sha256` | Digest of `gen_getContractCode`. |
| `byte_identical` | `source_sha256 == deployed_sha256`. |
| `source_commit` | Commit recorded at deploy time. |
| `working_tree_dirty` | Whether other files were modified at deploy time. |
| `deployer_address`, `gas`, `fee_value_wei`, `receipt` | Transaction metadata. |

The proof's `explorer` field records the SDK default at deploy time. The working
explorer for each network is the one in `DEPLOYMENTS.md`; use that, not the
proof field.

### Index (`docs/proofs/index-*.json`)

| Field | Meaning |
|---|---|
| `counts` | Bounties, submissions, disputes, reputation entries. |
| `protocol_constants` | The source contract's own vocabulary. |
| `escrow_accounting` | The published liability snapshot. |
| `registry_config`, `registry_transactions` | Registry pointer and its transactions. |
| `reputation_ledger` | Reputation records. |
| `bounties` | Bounty records with submissions, disputes and transaction provenance. |
| `source_run` | The live run that produced the index, and `live_run_matches_network`. |

An index is evidence of what was read, not a substitute for reading the chain.
`live_run_matches_network: false` means the provenance section describes a
different network's run and must not be presented as this network's activity.

---

## 11. Related documents

* [On-chain protocol reference](protocol.md) — full preconditions and return
  shapes.
* [Weighted rubric specification](rubric-spec.md) — scoring and payout
  arithmetic.
* [Dispute ladder specification](appeal-spec.md) — rounds, bonds and flips.
* [Threat model](threat-model.md) — adversarial cases.
* [Operator runbook](runbook.md) — deploy, verify and recover.
* [Deployments](../DEPLOYMENTS.md) — every address and transaction.
