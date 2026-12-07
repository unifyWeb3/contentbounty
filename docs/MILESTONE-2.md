---
title: "ContentBounty Milestone 2 — evidence"
description: "Every claim in the Milestone-2 submission mapped to the commit that implements it, the test that proves it, and the live transaction that demonstrates it on GenLayer Studionet."
source: "measured on 2026-11-29 to 2026-12-02 from this repository, the GenLayer Studionet chain (61999), and the Studio-dev chain (61997)"
last_updated: "2026-12-02"
---

# Milestone 2 — evidence

Baseline: tag **`milestone-1`** (`baf0998`) — the submission that scored **800
points** on the GenLayer Portal. Everything below is new work beyond that
state.

Each claim is mapped to **the commit that implements it**, **the test that
proves it**, and **the live transaction that demonstrates it**. A claim with no
live transaction is marked as such rather than implied.

| | |
|---|---|
| Branch | `milestone-v2` |
| Contracts | `contracts/content_bounty.py` v3.0, `contracts/content_registry.py` v1.1.0 |
| Primary network | GenLayer **Studionet**, chain **61999** |
| Fallback network | GenLayer **Studio-dev**, chain **61997** |
| Live transactions | **74** across 9 harness scenarios (10 proven categories); 62 finalized successfully, 12 finalized with an error (10 adversarial refusals across 5 checks, 2 evidence retries) |
| Tests collected | **691** (229 + 54 direct-mode, 232 frontend, 173 JS, 3 evidence) |
| Deployments | **4**, all byte-identical to the repository files |

> **Studionet state is temporary and its GEN is faucet-simulated.** These are
> working demonstrations, not funded production deployments. Neither the
> balances nor the state carry value. The accepted v2.2 deployment on Bradbury
> is unchanged.

---

## 0. How to read this file

Every live transaction hash in this file is on Studionet and is reachable at:

```
https://explorer-studio.genlayer.com/tx/<hash>
```

The machine-readable source of truth is
[`docs/proofs/live-v3-state.json`](./proofs/live-v3-state.json) — every
transaction, its receipt summary, the scenario outcomes and the final read
snapshot. The exported index is
[`docs/proofs/index-studionet.json`](./proofs/index-studionet.json). The
deployment records are in [`DEPLOYMENTS.md`](../DEPLOYMENTS.md).

---

## 1. Claim → commit → test → live transaction

### Claim 1 — A second contract: a finalized-state registry

| | |
|---|---|
| **Commit** | `412fdd8` (contract), `ccd2800` (live address fix), `bbcaf0b` (live bounds fix) |
| **Source** | `contracts/content_registry.py`, 541 lines, 23 203 bytes, sha256 `0e557f37…e43f4` |
| **Tests** | `npm run test:contract:registry` → **54 passed**; `npm run check:contract:registry` → 14 methods (11 view / 3 write) |
| **Live** | deployment `0xc5a5891c…`; configuration `0x22f223d7…`; `registry:subscribe` `0x80898f1e…3ef4ac` |
| **Cross-contract read** | `registry_bounty` in the final reads resolves bounty `#4` with `source_status: OK`; `registry_submission` resolves submission `#3` with `source_status: OK` |

The registry is a **read-only index**. It holds no value, emits no `gl.Event`
and has no nondeterministic entry point — it resolves a bounty or a submission
by reading the configured contract through
`gl.get_contract_at(...).view(state=StorageType.LATEST_FINAL)`, so it can only
ever report finalized state.

**A live defect was found and fixed here.** A source contract that *rejects* a
request aborts the whole registry execution, and the rejection is **not**
catchable by the registry's `try/except`. Measured on Studionet against
registry v1.0:

| Registry call | Result |
|---|---|
| `resolve_bounty(5)` (exists) | `OK`, the bounty record |
| `resolve_bounty(6)` (one past `bounty_count`) | **`gen_call: execution failed`** |
| `resolve_bounty(10005)` | **`gen_call: execution failed`** |
| `resolve_submission(0, 5)` (one past `submission_count`) | **`gen_call: execution failed`** |

The fix (`bbcaf0b`, registry v1.1) reads the source's never-asserting count
views first and answers from those. Re-measured on **both** networks:

| Registry call | Result |
|---|---|
| `resolve_bounty(6)` | `SOURCE_UNAVAILABLE` / `BOUNTY_NOT_FOUND` |
| `resolve_bounty(10005)` | `SOURCE_UNAVAILABLE` / `BOUNTY_NOT_FOUND` |
| `resolve_submission(0, 5)` | `SOURCE_UNAVAILABLE` / `SUBMISSION_NOT_FOUND` |
| `resolve_submission(6, 0)` | `SOURCE_UNAVAILABLE` / `BOUNTY_NOT_FOUND` |

A second live defect, fixed earlier in `ccd2800`: a calldata-decoded `Address`
argument is **not** an `Address` instance on the live runtime, so storing it
into an `Address`-typed field failed with the VM error `Exit code 1`. The
registry stores `self.source_contract = Address(str(address))` and compares
through a canonical lowercase key.

The residual limit is stated in the contract itself: a registry pointed at a
**missing** source contract cannot degrade gracefully — the revert aborts the
registry call instead of returning a `SOURCE_UNAVAILABLE` record.

---

### Claim 2 — A weighted rubric with deterministic scoring

| | |
|---|---|
| **Commit** | `412fdd8` |
| **Source** | Rubric canonicalisation, scoring and the rubric digest in `contracts/content_bounty.py` |
| **Tests** | Part of the 229 direct-mode tests; the `get_protocol_constants` view publishes `rubric_version: content-bounty-rubric-v3` |
| **Live** | `post:partial` `0xb70fbfd7…b7b30e` → `submit:partial` `0xc317cf4b…3f20c` → `evaluate:partial` `0x0a469542…290f9db` |

The rubric is an ordered list of criteria, each with an `id`, a
`requirement`, a `weight` (1–10) and a `kind` (`BINARY` or `PARTIAL`). The
score is a **deterministic weighted percentage computed by contract code**,
not by the model.

The live partial-credit bounty:

```json
[{"id":"benchmark-table","kind":"BINARY","requirement":"The evidence includes a benchmark table with latency numbers.","weight":1},
 {"id":"security-audit","kind":"PARTIAL","requirement":"The evidence includes a security audit report.","weight":1}]
```

| | |
|---|---|
| Rubric digest | `b7433757411f591ca5f72644a487d3b44066c16f2028b70a80d2c067a3b0deae` |
| Criterion credits | `100,0` |
| Deterministic score | **50 %** |
| Poster's threshold | `min_score_percent: 80` |
| Partial credit allowed | `true` |
| Verdict | `PARTIAL_CREDIT`, status `PARTIAL_PENDING` |
| Reward | 5 GEN |
| Payout | `5 GEN × 50 // 100` = **2.5 GEN** |
| Remainder refunded | **2.5 GEN**, `refund_status: PENDING` |

Full arithmetic in [`docs/rubric-spec.md`](./rubric-spec.md).

---

### Claim 3 — A three-round dispute ladder

| | |
|---|---|
| **Commit** | `412fdd8` (contract), `320b633` (second ladder), `bc46e81` (appeal-restored ladder) |
| **Source** | `challenge_submission` → `appeal_dispute` → `escalate_dispute`, each independently adjudicated |
| **Tests** | Part of the 229 direct-mode tests and the 99 JS lifecycle tests |
| **Live** | 3 ladders, 8 dispute rounds, 74 transactions total |

Each round has its own bond, deadline, outcome vocabulary and bond
disposition. Only the **loser** of a round may open the next one.

```text
round 1: max(reward *  5 %, MIN_DISPUTE_BOND)   MIN_DISPUTE_BOND = 0.0001 GEN
round 2: max(reward * 10 %, MIN_DISPUTE_BOND)
round 3: max(reward * 20 %, MIN_DISPUTE_BOND)
```

For the 5 GEN bounties in the live proof that is **0.25 / 0.5 / 1 GEN**.

#### Ladder 1 — bounty `#4`, submission `#3`

| Round | Opened by | Outcome | Verdict | Bond | Bond goes to |
|---|---|---|---|---|---|
| 1 CHALLENGE | challenger | `DISMISSED` | `CHALLENGE_DISMISSED` | 0.25 GEN | the creator |
| 2 APPEAL | challenger (loser) | `DISMISSED` | `APPEAL_DISMISSED` | 0.5 GEN | the creator |
| 3 ESCALATION | challenger (loser) | `DISMISSED` | `ESCALATION_DISMISSED` | 1 GEN | the creator |

No round was upheld. The submission remained `APPROVE`
(`APPROVED_PENDING`) and the bounty stayed `LOCKED` with its 5 GEN still
escrowed at the final read. This ladder demonstrates the other extreme: a
challenger who is entitled to open every round and loses every one.

#### Ladder 2 — bounty `#5`

This ladder starts with an **upheld** challenge: the challenger wins round 1,
the decision flips from `APPROVE` to `REJECT`, and the creator (the loser)
appeals. The appeal and the escalation are both dismissed, so the rejection
stands. The bounty ends `OPEN` with the 5 GEN still escrowed, because the
winning submission was rejected and no other submission is evaluable.

#### Ladder 3 — bounty `#6`, submission `#5`: an appeal that **reverses** the challenge

This is the scenario the milestone was built for.

| Step | Transaction | Result |
|---|---|---|
| Evaluation | `0x075e254d…a572f` | `APPROVE`, credits `100`, score 100 %, status `APPROVED_PENDING` |
| Round 1 CHALLENGE | `0x968bcc6b…1b49` | opened by the challenger, reason `FALSE_OR_MISLEADING_CLAIM`, bond 0.25 GEN |
| Round 1 review | `0x8ca56854…94788` | proposal `UPHOLD` |
| Round 1 finalize | `0x96f2c123…366d6` | **`UPHELD`**, verdict `CHALLENGE_UPHELD` — decision flipped to `REJECT` |
| Round 2 APPEAL | `0xcac1dc1c…d9b6` | opened by the creator (the round-1 loser), reason `EVIDENCE_MISREAD`, bond 0.5 GEN |
| Round 2 review | `0x01582684…b12e` | proposal `UPHOLD` |
| Round 2 finalize | `0xab100b2d…805c7` | **`UPHELD`**, verdict `APPEAL_UPHELD` — decision restored to `APPROVE` |
| Claim | `0x44298626…1d04` | `APPROVED_PENDING` → `APPROVED` |
| Withdraw reward | `0x447dc0f9…5774` | **5 GEN** released to the creator |
| Bond 1 withdrawal | `0x7f6b7278…0bae7` | 0.25 GEN to the round-1 initiator |
| Bond 2 withdrawal | `0x3aead0d4…893ab` | 0.5 GEN to the round-2 initiator |

The submission's own record after the ladder, read back from the chain:

```json
{
  "decision": "APPROVE",
  "criteria_bits": "1",
  "criteria_credits": "100",
  "dispute_round_count": 2,
  "active_dispute_id": 0,
  "challenge_deadline": 1796190191
}
```

**A round only sees the submission sources, its own statement, and the
previous round's recorded outcome and reason code.** It never sees the
previous round's evidence. The consequence is concrete and was measured, not
inferred: a round-1 challenge is upheld only if the observations affirmatively
support the stated reason, and an appeal is upheld only if the observations
affirmatively show that the previous round's **recorded outcome** is wrong. A
winning appeal therefore has to quote the authoritative ledger line
**verbatim** and name the prior outcome and reason code explicitly. The appeal
evidence file for this ladder is
[`docs/proofs/evidence/appeal-4.md`](./proofs/evidence/appeal-4.md), published
at the commit-pinned URL the contract actually fetched.

Full specification in [`docs/appeal-spec.md`](./appeal-spec.md).

---

### Claim 4 — A closed verdict vocabulary of 18 codes

| | |
|---|---|
| **Commit** | `412fdd8` |
| **Tests** | Part of the 229 direct-mode tests; the vocabulary is checked against the interface by `tests/js/contract_vocabulary.test.mjs` |
| **Live** | `verdict_code` observed on chain: `ALL_CRITERIA_MET`, `NOT_ALL_CRITERIA_MET`, `PARTIAL_CREDIT`, `CHALLENGE_UPHELD`, `APPEAL_UPHELD`, `CHALLENGE_DISMISSED`, `ESCALATION_DISMISSED` |

No model prose is stored anywhere. Every persisted verdict field is either
recomputed by every validator or derived by deterministic contract code. The
codes observed live are listed above; the full closed set is published by
`get_protocol_constants`.

---

### Claim 5 — On-chain reputation, written only by contract code

| | |
|---|---|
| **Commit** | `412fdd8` |
| **Tests** | Part of the 229 direct-mode tests, including the rule that no unauthenticated caller may create global state about another address |
| **Live** | `get_reputation` in the final reads |

| Address | Score | Tier | Opened | Upheld | Lost | Approved | Partial | Rejected |
|---|---:|---|---:|---:|---:|---:|---:|---:|
| creator `0xbD5b164A…96464` | **16** | `ESTABLISHED` | 3 | 1 | 2 | 2 | 1 | 1 |
| challenger `0x8EBc8229…643b` | **6** | `CONTRIBUTOR` | 5 | 2 | 3 | 0 | 0 | 0 |

Reputation never influences a payout. It is a consequence of consensus
outcomes, written by contract code.

---

### Claim 6 — Multi-source evidence with a claim tag and a bundle digest

| | |
|---|---|
| **Commit** | `412fdd8` |
| **Tests** | Part of the 229 direct-mode tests, including the prompt-anchor neutralisation checks |
| **Live** | every `submit:*` transaction; the claim tag and bundle digest are readable on chain |

`submit_content` accepts **1–3** HTTPS sources. Each is rendered, hashed and
required to carry the domain-separated claim tag; a bundle digest binds them,
so an adversary has to change every source. The live partial-credit
submission carries bundle digest
`d6ed7e369a7ba53c4db3434f1b2cd6abff9dfb47ef132e8fab6cdc954fe5e6ff` and claim
tag `cb-d918636b4df15ac48eb6`.

---

### Claim 7 — Pause, resume and a global open-dispute circuit breaker

| | |
|---|---|
| **Commit** | `412fdd8` |
| **Tests** | Part of the 229 direct-mode tests |
| **Live** | `adversarial:pause-by-stranger` `0xaaf6e5c1…fdce74` — **refused**, because only the poster may pause |

---

### Claim 8 — Five adversarial checks, all correctly refused

| | |
|---|---|
| **Commit** | `412fdd8`, hardened by `053e84f` |
| **Tests** | 5 live checks (10 refused transactions, each run twice) plus 12 adversarial cases in the JS and direct-mode suites |
| **Live** | every attempt has `success: false` and `execution_result: ERROR` on chain |

| Attack | Transaction | Result |
|---|---|---|
| Submit from a non-allowlisted host | `0xa36e3513…d90395` | **refused** — the source host is not on the allowlist |
| Pause a bounty you do not own | `0xaaf6e5c1…fdce74` | **refused** — only the poster may pause |
| Claim a reward you do not own | `0x976abf4b…e11d9e` | **refused** — the caller must be the submission creator |
| Withdraw the same reward twice | `0xb21899a9…36c473` | **refused** — the withdrawal is one-shot |
| Re-point the registry at another source | `0x16ce9f11…fd1005` | **refused** — the source pointer is immutable and one-shot |

The table shows the second attempt for each check; the first attempt for each
appears in §4 with a different hash and the same refusal. Both attempts are
retained in the proof.

---

### Claim 9 — Expiry and refund

| | |
|---|---|
| **Commit** | `412fdd8` |
| **Tests** | Part of the 229 direct-mode tests |
| **Live** | `post:expiry` `0x1197f433…75b05d` → `expiry:expire` `0x7f642178…c4907f` → `expiry:withdraw-refund` `0x6461e366…9f9ddc` |

Bounty `#0` was posted and never submitted to. After the submission window and
the evaluation grace period elapsed, `expire_bounty` recorded the refund and
`withdraw_refund` released **5 GEN** back to the poster. The deadlines came
from `gl.message_raw["datetime"]`, never from a caller's clock.

---

### Claim 10 — The exported index and the deployment verifier

| | |
|---|---|
| **Commit** | `9dc1d65` (exporter + vocabulary guard), `3c55725` (both indexes + transport) |
| **Tests** | `npm run test:tooling` → **50 passed** (13 exporter, 13 deployment verifier, 24 vocabulary) |
| **Live** | `docs/proofs/index-studionet.json` and `docs/proofs/index-studio-dev.json`, both exported from finalized chain state |

`scripts/export_index.mjs` exports every bounty, submission, source, verdict,
dispute round, reputation entry and escrow class from finalized chain state,
cross-referenced with the node's finalized receipts, and refuses to write
anything that looks like key material.

The exporter only attaches live-run transaction provenance when the run and
the export describe the **same network**; a Studio-dev index carries no
Studionet hashes, because those transactions do not exist on that chain. The
decision is recorded in the artefact as
`source_run.live_run_matches_network`.

`scripts/verify_deployment.mjs` reads the deployed code back with
`gen_getContractCode` and proves it is byte-identical to the repository file,
and proves the registry wiring. Measured on **both** networks:

```
allByteIdentical: true
bounty    0xA33F4C11…  deployed sha256 d1d9a748649a7cb9…  expected d1d9a748649a7cb9…  identical
registry 0xAB743236…  deployed sha256 0e557f377958496c…  expected 0e557f377958496c…  identical
registry.sourceContractMatchesBounty: true
```

---

## 2. The deployments

| | Studionet (primary) | Studio-dev (fallback) |
|---|---|---|
| Chain id | **61999** | **61997** |
| RPC | `https://studio.genlayer.com/api` | `https://studio-dev.genlayer.com/api` |
| Explorer | `https://explorer-studio.genlayer.com` | `https://explorer-studio-dev.genlayer.com` |
| Bounty contract | [`0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6`](https://explorer-studio.genlayer.com/address/0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6) | [`0xcE3cc1e115d04FD1E94c4f212d5d96266FF87cDb`](https://explorer-studio-dev.genlayer.com/address/0xcE3cc1e115d04FD1E94c4f212d5d96266FF87cDb) |
| Bounty deploy tx | [`0x279c93d4…68656`](https://explorer-studio.genlayer.com/tx/0x279c93d408be3f00d6d0b65a791beba302da8933cbe394e2d03b67c4c8568656) | [`0xddfae245…0eea9`](https://explorer-studio-dev.genlayer.com/tx/0xddfae24553e78589b78dfc8ba47a4629a2b31212764f9156bc62ee57d320eea9) |
| Registry contract | [`0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE`](https://explorer-studio.genlayer.com/address/0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE) | [`0x6C9d588ad57654c427752EC6476f9e052E8c81E1`](https://explorer-studio-dev.genlayer.com/address/0x6C9d588ad57654c427752EC6476f9e052E8c81E1) |
| Registry deploy tx | [`0xc5a5891c…5eea`](https://explorer-studio.genlayer.com/tx/0xc5a5891cdf91fcd8f8336b74778154664aab40a7b0b9daa64258c6c57ff05eea) | [`0xa3780dc2…1eb3e`](https://explorer-studio-dev.genlayer.com/tx/0xa3780dc20441fbfcff0deb1fad5e6caeb846cdff0d676f2360899e0f7e51eb3e) |
| Registry configured | [`0x22f223d7…def9d`](https://explorer-studio.genlayer.com/tx/0x22f223d70473c43ec211099e635ee3d92ac0ebbf96a0fa66f2d0da5a029def9d) | [`0x4289a613…29628`](https://explorer-studio-dev.genlayer.com/tx/0x4289a613bedd2fac310da4b66c3ec3c6487ed99a0f5c89b26748b458e2529628) |

Source digests:

| File | SHA-256 | Bytes |
|---|---|---|
| `contracts/content_bounty.py` | `d1d9a748649a7cb966fbe377f58baf16b1ab05e64b16fa879d4fdc32928e8a05` | 131 922 |
| `contracts/content_registry.py` | `0e557f377958496cc4421bcdfdbe245ddeaa28fbb143946a8a109b36d7fe43f4` | 23 203 |

The bounty digest is **the same on both networks** — the same bytes were
deployed twice. Full record, including every superseded address:
[`DEPLOYMENTS.md`](../DEPLOYMENTS.md).

---

## 3. The final chain state

Read back from the chain with `transactionHashVariant: 'finalized'`:

```json
{
  "bounty_count": 7,
  "submission_count": 6,
  "dispute_count": 8,
  "bond_escrowed_total": 0,
  "bond_pending_total": 0,
  "bounty_escrow_total": "15000000000000000000",
  "refund_pending_total": "2500000000000000000",
  "reward_pending_total": 0,
  "expected_native_balance": "17500000000000000000"
}
```

The accounting reconciles exactly:

| Bounty | Status | Escrow | Refund | Why |
|---|---|---:|---:|---|
| `#0` | `EXPIRED` | 0 | 5 GEN (withdrawn) | never submitted to; expired and refunded |
| `#1` | `FILLED` | 0 | 0 | full approval; 5 GEN to the creator |
| `#2` | `LOCKED` | 5 GEN | 0 | rejected; escrow retained |
| `#3` | `FILLED` | 0 | 2.5 GEN pending | 50 % partial credit: 2.5 GEN paid, 2.5 GEN refunded |
| `#4` | `LOCKED` | 5 GEN | 0 | challenge upheld; no winner |
| `#5` | `OPEN` | 5 GEN | 0 | ladder ended; bounty reopened |
| `#6` | `FILLED` | 0 | 0 | appeal upheld; 5 GEN to the creator |

`15 GEN + 2.5 GEN + 0 GEN + 0 GEN = 17.5 GEN` = `expected_native_balance`.

**The contract's liability accounting is exact.** On Studionet a reverted
payable call credits the contract without a matching debit, so the raw native
balance can exceed the published liability by the value of the reverted calls.
That is a property of the simulator, was measured to the wei in Milestone 1,
and is recorded in [`docs/MILESTONE-1.md`](./MILESTONE-1.md) §4.

---

## 4. Every live transaction

74 transactions, all on Studionet (chain 61999): 62 finalized successfully
(61 with a captured `FINISHED_WITH_RETURN` receipt, plus one whose receipt was
not captured by the harness and was re-read from the chain on 2026-12-07 as
`FINALIZED` / `FINISHED_WITH_RETURN`, `outcome: DISMISS`), and 12 finalized
with `FINISHED_WITH_ERROR`. Of the 12 errors, **10 are deliberate adversarial
refusals** — five distinct checks, each attempted twice — and **2 are
evidence-publication retries** that succeeded on the second attempt. The
machine-readable record with receipts is
[`docs/proofs/live-v3-state.json`](./proofs/live-v3-state.json).

| Label | Transaction | Outcome |
|---|---|---|
| `registry:subscribe` | `0x80898f1e…3ef4ac` | ok |
| `post:expiry` | `0x1197f433…75b05d` | ok |
| `post:approve` | `0x9c9761b4…a2bacb` | ok |
| `post:reject` | `0xe5b3ba47…2f73de` | ok |
| `post:partial` | `0xb70fbfd7…b7b30e` | ok |
| `post:dispute` | `0x701b8ab4…f19946` | ok |
| `submit:approve` | `0x5a817442…5a7ea1` | ok |
| `submit:reject` | `0x31393c73…c683fc` | ok |
| `submit:partial` | `0xc317cf4b…c3f20c` | ok |
| `submit:dispute` | `0x3dc2d75c…f3852f` | ok |
| `evaluate:approve` | `0x1deb0db3…1e4fe0` | ok |
| `evaluate:reject` | `0x80e16afe…728482` | ok |
| `evaluate:partial` | `0x0a469542…90f9db` | ok |
| `evaluate:dispute` | `0x9bc19fcb…fc892f` | ok |
| `dispute:challenge` | `0xb2656aed…6bcb7f` | **refused** |
| `dispute:challenge` | `0xafe44692…e02a06` | ok |
| `dispute:review-challenge` | `0xc8fa4f2a…f9154a` | ok |
| `dispute:finalize-challenge` | `0xb839204c…107bc0` | ok |
| `dispute:appeal-by-challenger` | `0x2dd7d828…40f3bc` | ok |
| `dispute:review-appeal` | `0x9fbac3bb…ec5549` | ok |
| `dispute:review-appeal:attempt-1` | `0x90266bc8…2596b0` | ok |
| `dispute:finalize-appeal` | `0x8f09a6e7…19e568` | ok |
| `dispute:escalate-by-challenger` | `0xc3416da4…3065b0` | ok |
| `dispute:review-escalation:attempt-1` | `0x54c2e10d…5e4704` | ok |
| `dispute:finalize-escalation` | `0xa9143c8a…7695a3` | ok |
| `claim:approve` | `0x789daa8c…706056` | ok |
| `withdraw-reward:approve` | `0x923a5942…91e54f` | ok |
| `claim:partial` | `0x45835a90…8d312e` | ok |
| `withdraw-reward:partial` | `0xdd933d4b…4893ae` | ok |
| `dispute:withdraw-bond-1` | `0x0c06352e…f9756d` | ok |
| `dispute:withdraw-bond-2` | `0xccc15ef1…f9cd64` | ok |
| `dispute:withdraw-bond-3` | `0xf7b53e51…2a6c63` | ok |
| `expiry:expire` | `0x7f642178…c4907f` | ok |
| `expiry:withdraw-refund` | `0x6461e366…9f9ddc` | ok |
| `adversarial:submit-bad-host` | `0x2134517b…cb0a8e` | **refused** |
| `adversarial:pause-by-stranger` | `0x884f4379…b970a8` | **refused** |
| `adversarial:unauthorized-claim` | `0x1f693b8f…2a128c` | **refused** |
| `adversarial:double-withdraw` | `0x1b781fa3…581faa` | **refused** |
| `adversarial:immutable-source` | `0x1891e2d0…3158b8` | **refused** |
| `post:dispute2` | `0xb94358eb…2060d1` | ok |
| `submit:dispute2` | `0x2fc710f2…83e95c` | ok |
| `evaluate:dispute2` | `0x117abdb9…a4c7ce` | ok |
| `dispute2:challenge` | `0x8e31e80c…0b8515` | ok |
| `dispute2:review-challenge:attempt-1` | `0xf918e237…93eb4a` | ok |
| `dispute2:finalize-challenge` | `0xe5e7e8ff…24c82f` | ok |
| `dispute2:appeal-by-creator` | `0x87d52eeb…0e6760` | ok |
| `dispute2:review-appeal:attempt-1` | `0x1570641d…f5a233` | ok (receipt re-read) |
| `dispute2:finalize-appeal` | `0x2a8c6a49…4833db` | ok |
| `dispute2:escalate-by-creator` | `0x08b80deb…d0c95a` | ok |
| `dispute2:review-escalation:attempt-1` | `0xbcfa61ff…bd8af9` | ok |
| `dispute2:finalize-escalation` | `0x0602591b…f686ca` | ok |
| `dispute2:withdraw-bond-1` | `0xce85b81b…923144` | ok |
| `dispute2:withdraw-bond-2` | `0xbe05eb1a…b76b77` | ok |
| `dispute2:withdraw-bond-3` | `0x66e05607…092b1f` | ok |
| `registry:subscribe` | `0xff45a671…6183b7` | ok |
| `post:dispute3` | `0x0bb8e8d5…76cae7` | ok |
| `submit:dispute3` | `0x916c96c0…8012ed` | **refused** |
| `submit:dispute3` | `0x4a83c34e…be8b1b` | ok |
| `evaluate:dispute3` | `0x075e254d…8a572f` | ok |
| `dispute3:challenge` | `0x968bcc6b…9c1b49` | ok |
| `dispute3:review-challenge:attempt-1` | `0x8ca56854…c94788` | ok |
| `dispute3:finalize-challenge` | `0x96f2c123…b366d6` | ok |
| `dispute3:appeal-by-creator` | `0xcac1dc1c…36d9b6` | ok |
| `dispute3:review-appeal:attempt-1` | `0x01582684…f0b12e` | ok |
| `dispute3:finalize-appeal` | `0xab100b2d…6805c7` | ok |
| `dispute3:withdraw-bond-1` | `0x7f6b7278…70bae7` | ok |
| `dispute3:withdraw-bond-2` | `0x3aead0d4…93ab6f` | ok |
| `dispute3:claim` | `0x44298626…7e1d04` | ok |
| `dispute3:withdraw-reward` | `0x447dc0f9…f15774` | ok |
| `adversarial:submit-bad-host` | `0xa36e3513…d90395` | **refused** |
| `adversarial:pause-by-stranger` | `0xaaf6e5c1…fdce74` | **refused** |
| `adversarial:unauthorized-claim` | `0x976abf4b…e11d9e` | **refused** |
| `adversarial:double-withdraw` | `0xb21899a9…36c473` | **refused** |
| `adversarial:immutable-source` | `0x16ce9f11…fd1005` | **refused** |

### Two refusals that are kept and explained

Two transactions in the list are refusals caused by the **evidence commit not
being on `origin` yet**. The contract fetches evidence from commit-pinned
`raw.githubusercontent.com` URLs, and a commit that is not pushed returns 404,
so the submission or challenge is refused by the contract. They are **kept**
in the proof rather than deleted, because they are part of the record of how
the run was executed:

| Label | Transaction | Cause |
|---|---|---|
| `dispute:challenge` (first attempt) | `0xb2656aed…bcb7f` | the evidence commit was not yet on `origin`; the same challenge succeeded as `0xafe44692…02a06` after the push |
| `submit:dispute3` (first attempt) | `0x916c96c0…012ed` | the same cause; the same submission succeeded as `0x4a83c34e…b8b1b` after the push |

The other ten error receipts are the adversarial checks: five distinct refusals
(`submit-bad-host`, `pause-by-stranger`, `unauthorized-claim`,
`double-withdraw`, `immutable-source`), each attempted twice and each refused
both times with `FINISHED_WITH_ERROR`. They are listed individually above and
summarised in §3.

---

## 5. Test results

Every number below was collected by the real runner, not counted by hand.

| Suite | Command | Result |
|---|---|---|
| Direct Mode — bounty contract | `npm run test:contract` | **229 passed** |
| Direct Mode — registry contract | `npm run test:contract:registry` | **54 passed** |
| Evidence preparation | `npm run test:evidence` | **3 passed** |
| Network selection | `npm run test:network` | **21 passed** |
| Live lifecycle | `npm run test:lifecycle` | **99 passed** |
| Evidence hosting | `npm run test:hosting` | **3 passed** |
| Tooling (index, deployment, vocabulary) | `npm run test:tooling` | **50 passed** |
| Frontend unit tests | `npm --prefix frontend test` | **232 passed** |
| **Total** | | **691 passed, 0 failed, 0 skipped** |

Contract validation:

| Check | Command | Result |
|---|---|---|
| Lint | `npm run lint:contract` | 3 checks passed |
| SDK validation — bounty | `npm run check:contract` | ok — 40 methods (23 view / 17 write) |
| SDK validation — registry | `npm run check:contract:registry` | ok — 14 methods (11 view / 3 write) |

Frontend:

| Check | Command | Result |
|---|---|---|
| Build | `npm run build:frontend` | ok |
| Bundle verification | `npm run verify:frontend-bundle` | ok — 8 files scanned, 9 forbidden addresses checked, both authoritative addresses embedded |
| Deployment verification — Studionet | `npm run verify:deployment` | `allByteIdentical: true` |
| Deployment verification — Studio-dev | `npm run verify:deployment` | `allByteIdentical: true` |

---

## 6. Commit history

Small, meaningful commits on `milestone-v2`, in order:

| Commit | What it does |
|---|---|
| `92dd665` | docs: quantify the baseline, freeze the v3 scope, record the network research |
| `412fdd8` | feat(contract): weighted rubrics, partial credit, a three-round dispute ladder and a finalized-state registry |
| `053e84f` | feat(tooling): SDK 2.2 deploy with byte verification, network health probes and the v3 live harness |
| `ccd2800` | fix(registry): store the source address through an explicit conversion that the live runtime accepts |
| `8bb6eb7` | chore(live): point the live manifest at the corrected registry deployment |
| `3c01705` | chore(live): record the corrected registry deployment proof |
| `320b633` | feat(live): add a second dispute ladder and harden the RPC transport |
| `dba1137` | feat(frontend): ship the v3.0 interface with weighted rubrics, the dispute ladder and the registry |
| `bbcaf0b` | fix(registry): answer missing ids from the source counts instead of a rejected read |
| `bc46e81` | chore(live): add the appeal-restored ladder and record the fixed registry deployments |
| `9dc1d65` | feat(tooling): export a verifiable deployment index and guard the contract vocabulary |
| `3c55725` | chore(live): export the deployment index for both networks and harden the RPC transport |
| `358e1b6` | chore: drop the temporary RPC probe scripts |

---

## 7. What this milestone does **not** claim

Stated plainly, because the Portal asks for evidence and a claim that outruns
its evidence is a defect:

* **No value is proven.** Studionet and Studio-dev GEN is faucet-simulated and
  the state is temporary. The proof shows that the escrow mechanics move
  simulated value correctly; it does not show money.
* **No persistent-network deployment of v3.0.** The public Bradbury and Asimov
  GenLayer RPCs did not answer from this environment. The accepted v2.2
  Bradbury deployment is unchanged and still live.
* **The registry is not a trust boundary.** Anyone can read the bounty contract
  directly. It is an index.
* **A registry pointed at a missing source contract cannot degrade
  gracefully** — the revert aborts the registry call rather than returning a
  `SOURCE_UNAVAILABLE` record.
* **A dispute round never sees the previous round's evidence.** This is
  deliberate and measured, but it is a narrow adjudication surface.
* **Tests do not replace a formal security audit.** These are public
  testnets.
* **Two plan targets were missed** — contract source bytes (155 125 vs
  ≥190 000) and JS tests (173 vs ≥190). They are recorded as misses in
  [`benchmark.md`](../benchmark.md) §3.1.4, and the file was not padded with
  comments to reach the byte target.

---

## 8. Evidence index

| Artefact | Contents |
|---|---|
| [`docs/proofs/live-v3-state.json`](./proofs/live-v3-state.json) | The live run: 74 transactions with hashes, receipt summaries, scenario outcomes and the final read snapshot. |
| [`docs/proofs/live-v3-manifest.json`](./proofs/live-v3-manifest.json) | The prepared scenarios: 7 bounties, their rubrics, policies, claim tags and the evidence files. |
| [`docs/proofs/index-studionet.json`](./proofs/index-studionet.json) | The exported index for Studionet, cross-referenced with finalized receipts. |
| [`docs/proofs/index-studio-dev.json`](./proofs/index-studio-dev.json) | The exported index for Studio-dev. |
| [`docs/proofs/evidence/*.md`](./proofs/evidence/) | The published evidence the validators actually read, one file per statement. |
| [`docs/proofs/deploy-*.json`](./proofs/) | The four deployment proofs with the source digest and byte-identity flag. |
| [`DEPLOYMENTS.md`](../DEPLOYMENTS.md) | Every deployment: network, chain id, RPC, explorer, address, transaction and digest. |
| [`benchmark.md`](../benchmark.md) | The measured baseline vs Milestone 1 vs Milestone 2 comparison, including the two missed targets. |
| [`research.md`](../research.md) | The measured network selection and the four live-runtime findings. |
| [`state/MEMORY.md`](../state/MEMORY.md) | The decision log for both milestones. |
