---
title: "ContentBounty Milestone v2 — frozen scope and execution plan"
description: "The ordered task list, done-criteria and verification map for ContentBounty Milestone v2 (contract v3.0)."
source: "frozen on 2026-11-30 after Phase 1-3 research (see benchmark.md and research.md)"
last_updated: "2026-11-30"
---

# Milestone v2 — frozen plan

Target: **≈5× the Milestone 1 scope in substance**, measured by the table in
[`benchmark.md`](./benchmark.md) §3. This file is the contract between the plan and
the evidence: every task names the artefact it produces and the check that proves
it. A task is not "done" until its check passes.

Two constraints were discovered by measurement and are treated as hard design
inputs, not preferences:

* **C1 — one contract class per Python process.** The GenLayer SDK raises
  `only one contract is allowed` when a second `gl.Contract` subclass is defined
  in the same process (measured: `genlayer/gl/genvm_contracts.py:454-470`).
  The registry contract therefore has its own test directory and its own pytest
  invocation, and the two suites never share a process.
* **C2 — Direct Mode cannot execute cross-contract reads.** `gl.get_contract_at(
  address).view().method()` returns `None` under `gltest` Direct Mode (measured:
  `gltest/direct/wasi_mock.py` implements no host call for foreign state). The
  registry's cross-contract read is therefore verified **live on Studionet**, and
  the registry degrades to a deterministic `SOURCE_UNAVAILABLE` result instead
  of crashing when the foreign contract cannot be reached.
* **C3 — Direct Mode cannot emit contract events.** `gl.Event.emit()` reaches the
  host through `gl.advanced.emit_raw_event` → `gl_call` with an `EmitEvent`
  request, and `gltest/direct/wasi_mock.py` implements no handler for it, so the
  call fails with the WASM error code `2**32 - 1`. Emitting an event from any
  write method would therefore make the contract untestable in CI. The v3.0
  contract consequently emits **no** `gl.Event`; the indexing layer (D4) is built
  from the contract's own state plus the node's finalized transaction receipts,
  and that is what the frontend and the exported index consume.

---

## Phase A — foundation (no behaviour change)

| # | Task | Artefact | Done-criteria |
|---|---|---|---|
| A1 | Resilient fetch wrapper | `scripts/resilient-fetch.mjs` | Retries transport resets and JSON-RPC `-32603`; exponential backoff; no key material in logs. Unit-tested. |
| A2 | Network health prober | `scripts/network-health.mjs` | Probes chain id, consensus contract, deploy, read-back and byte-identity for every candidate network; prints a machine-readable table. Unit-tested with an injected transport. |
| A3 | SDK upgrade | `package.json`, `frontend/package.json` | `genlayer-js` 2.2.0 in root and frontend; `npm ci` clean; 2.2.0 requires explicit `gas` + `fees` from `client.estimateTransactionFees({})` — the deploy path proves it. |
| A4 | Network presets | `scripts/genlayer-network.mjs` | Adds `studionet` (61999) and `studioDevnet` (61997) with live consensus contract addresses resolved from the node, not hardcoded guesses. |
| A5 | Branch | `milestone-v2` | `main` remains deployable and untouched at `baf0998` until the final merge. |

## Phase B — contract v3.0 (`contracts/content_bounty.py`)

| # | Task | Behaviour | Done-criteria |
|---|---|---|---|
| B1 | **Weighted rubric** | Criterion entries accept `weight` (1–10) and `kind` (`BINARY`/`PARTIAL`); canonical rubric keeps both; rubric digest covers them. | Canonicalisation tests; digest changes when a weight changes; malformed weights rejected. |
| B2 | **Partial credit** | Score is a weighted percentage 0–100 computed by deterministic contract code; poster declares `min_score_percent` and whether partial payout is allowed; payout = `reward * score_percent // 100`. | Score derivation unit-tested over every weight combination; payout arithmetic tested at 0/1/33/50/99/100; never negative, never above reward. |
| B3 | **Multi-source evidence** | `submit_content` accepts 1–3 HTTPS sources; each is rendered, hashed and required to carry the claim tag; a bundle digest binds the sources. | Bundle digest deterministic; a source that changes after submission yields `DIGEST_MISMATCH`; a source without the tag yields `CLAIM_TAG_MISSING`; >3 or 0 sources rejected. |
| B4 | **Three-round dispute ladder** | Round 1 `challenge_submission`; round 2 `appeal_dispute` (only the round-1 loser, with its own bond); round 3 `escalate_dispute` (only the round-2 loser, larger bond). Each round is independently adjudicated by consensus and has its own deadline, outcome vocabulary and bond disposition. | Every round tested for: filing authorisation, bond amount, deadline, consensus adjudication, finalisation, timeout, bond routing. The loser of a round is the only party that can open the next round. |
| B5 | **Expanded closed verdict set** | ≥13 closed verdict codes including `PARTIAL_CREDIT`, `APPEAL_UPHELD`, `ESCALATION_UPHELD`, `SOURCES_DISAGREE`, `RUBRIC_MISMATCH`, `DEADLINE_ELAPSED`, `BOND_TIMEOUT`. | No model free text in state (asserted by test); every verdict is in the declared tuple; the frontend's vocabulary is checked against the contract constants. |
| B6 | **On-chain reputation** | Per-address counters and a derived score/tier, updated **only** by contract code as a consequence of a consensus outcome or the caller's own action. | A caller cannot write another address's reputation (regression test); tier boundaries tested; reputation never influences payout (test). |
| B7 | **Pause and circuit breaker** | Poster can pause/resume a bounty before any evaluation; a global cap on concurrently open disputes rejects new disputes deterministically. | Pause blocks submission and evaluation; resume restores; the cap rejects the 65th open dispute. |
| B8 | **Indexable state** | Every state transition leaves a queryable, closed-set record in contract state: bounty, submission, dispute (all three rounds) and the ledger views. No `gl.Event` is emitted — see constraint C3 — so the indexer reads state and finalized transaction receipts instead of contract logs. | A direct-mode test asserts every transition is visible through a view method; the live index export contains one entry per transition. |
| B9 | **Accounting** | Escrow accounting covers escrowed, pending and withdrawn liability classes including partial payouts and every bond class. | `expected_native_balance` equals the sum of the classes (test); it matched the observed native balance in the live run. |
| B10 | **Equivalence principle** | Every non-deterministic entry point runs `gl.vm.run_nondet_unsafe` with a validator that re-runs the same work and compares every payout-controlling field. | The four existing entry points keep that shape; the new round-2/round-3 adjudication does too; a static test asserts no nondeterministic call exists outside a `run_nondet_unsafe` closure; a static test asserts no verdict is hardcoded. |

## Phase C — registry contract (`contracts/content_registry.py`)

| # | Task | Behaviour | Done-criteria |
|---|---|---|---|
| C1 | Owner access control | The deployer is the owner; only the owner can point the registry at a bounty contract. | Non-owner write rejected; owner write accepted; owner cannot be changed. |
| C2 | Cross-contract read | `resolve_bounty` / `resolve_submission` read the bounty contract through `gl.get_contract_at(...).view(...)` pinned to finalized state. | Live-verified on Studionet against the deployed v3.0 bounty contract; degrades to `SOURCE_UNAVAILABLE` when the read cannot be made. |
| C3 | Caller-keyed subscriptions | A subscriber records interest in a bounty under **their own** address key. | One address cannot write another address's subscriptions; pagination works; counts match. |
| C4 | Separate test process | The registry suite lives in `tests/direct-registry/` and runs in its own pytest process (constraint C1). | `npm run test:contract:registry` passes; running both suites in one process fails loudly with the SDK's own error. |

## Phase D — tooling

| # | Task | Artefact | Done-criteria |
|---|---|---|---|
| D1 | Fee-aware deploy | `deploy.mjs` rewritten for SDK 2.2.0 | Explicit `gas` + `fees` from `estimateTransactionFees`; reads back `gen_getContractCode` and compares bytes with the repository file; refuses a dirty contract source; writes a deployment proof JSON. |
| D2 | Live harness rewrite | `scripts/live-studionet-milestone.mjs` successor | Correct zero-based submission IDs and one-based dispute IDs (the Milestone 1 script had both wrong); asserts successful execution on every write; retries only the *read* path, never a non-idempotent write; atomic state file writes; deployer guard applied. |
| D3 | Finality discipline | Both harnesses | Reads pinned to `transactionHashVariant: 'finalized'`; dependent writes wait until the expected change is visible in finalized state. |
| D4 | Index exporter | `scripts/export_index.mjs` | Exports a JSON index of bounties, submissions, disputes (all rounds) and the ledger from a deployed contract, cross-referenced with the node's finalized transaction receipts; refuses to include secrets. |
| D5 | Bundle verifier | `scripts/verify_frontend_bundle.mjs` | Rejects **every** historical address, not just v0.2, and fails if the expected address is absent. |
| D6 | CI matrix | `.github/workflows/ci.yml` | Six jobs: contract lint+check, direct tests, registry tests, JS/adversarial tests, frontend build+bundle, whitespace/generated-file drift. |

## Phase E — frontend

| # | Task | Behaviour | Done-criteria |
|---|---|---|---|
| E1 | Action policy | `frontend/src/lib/statusActions.ts` extended for every new status and method (pause, resume, appeal, escalate, partial claim). | The pure function remains the only place actions are decided; its vocabulary is checked against the contract constants by a test. |
| E2 | New views | Bounties, submission/round detail, reputation, escrow ledger. | Four views render real contract data; no fabricated numbers. |
| E3 | Finalized reads | All contract reads | Every read passes `transactionHashVariant: 'finalized'`. |
| E4 | Round history UI | The submission view shows the full dispute ladder with each round's outcome, bond and deadline. | Driven by contract data only. |
| E5 | Reputation UI | The reputation view shows score, tier and counters for the connected address. | Driven by `get_reputation`. |
| E6 | Build integrity | `vite.config.ts`, `frontend/.env.production`, `frontend/.env.example` | Point at the new deployment; the bundle verifier rejects every stale address. |

## Phase F — tests

| # | Suite | Target (Milestone 1 → target) | Done-criteria |
|---|---|---|---|
| F1 | Direct Mode contract | 84 → **≥210** | Every new behaviour above has at least one positive and one negative test. |
| F2 | Registry Direct Mode | 0 → **≥25** | Own process; C1 and C2 behaviours covered. |
| F3 | Frontend vitest | 111 → **≥210** | New action-policy cases, formatting, and view-state cases. |
| F4 | JS harness / adversarial | 117 → **≥190** | ≥12 adversarial cases: prompt injection, digest drift, anchor hijack, source swap, round replay, griefing, partial-credit abuse, pause race, cap exhaustion, appeal by the wrong party, escalation by the wrong party, reputation forgery. |
| F5 | Total | 315 → **≥610** | Counted by the real runners, not by `grep`. |

## Phase G — live proof

| # | Scenario | Done-criteria |
|---|---|---|
| G1 | Approve (full score) | Finalized tx, payout liability recorded, withdrawal executed. |
| G2 | Reject | Finalized tx, no payout. |
| G3 | Partial credit | Weighted score below the threshold, partial payout, exact amount verified against the contract. |
| G4 | Challenge upheld | Round 1 rejects the submission. |
| G5 | Appeal upheld | Round 2 reverses round 1. |
| G6 | Escalation | Round 3 resolves the ladder. |
| G7 | Expiry and refund | Poster withdraws the refund. |
| G8 | Adversarial | Injected prompt fails; digest drift detected. |
| G9 | Reputation | Reputation changes exactly as the contract predicts. |
| G10 | Registry | Cross-contract read returns the deployed bounty's data. |
| G11 | Deployments | Studionet **and** Studio-dev, both byte-identical to the repository file. |
| G12 | Evidence | ≥35 distinct transaction hashes, each with a commit-pinned raw proof URL. |

## Phase H — publish

| # | Task | Done-criteria |
|---|---|---|
| H1 | Documentation | `docs/architecture.md`, `docs/protocol.md`, `docs/rubric-spec.md`, `docs/appeal-spec.md`, `docs/threat-model.md`, `docs/runbook.md`, `docs/api.md`, `docs/MILESTONE-2.md`, `DEPLOYMENTS.md`, `research.md`, `benchmark.md`, `milestone-plan.md`. |
| H2 | Vercel | Deployed from the final commit; READY; the live app completes the full flow against the new contract, confirmed from outside the session. |
| H3 | Merge and tag | `milestone-v2` merged into the default branch; compare link `https://github.com/unifyWeb3/contentbounty/compare/baf099811fcc37a0c2829d83871bf18b31078993...<FINAL>` resolves; tag `v2` and a GitHub release created. |
| H4 | Hostile re-read | Every changed file re-read as a sceptical steward: no hardcoded verdict, no shape-only validator, no fabricated metric, no stale address, no untested claim. |

---

## Explicit non-goals

* No custodial backend, no server-side signing, no private judge. The contract stays
  the source of truth.
* No admin key that can move value. Every outbound transfer stays one of
  `withdraw_reward`, `withdraw_refund`, `withdraw_bond`.
* No model free text persisted in state, at any round.
* No claim of a public testnet deployment while Bradbury and Asimov are
  unreachable (HTTP 522, measured in `research.md`).
* No "5×" achieved by renaming identifiers, padding comments, or duplicating
  tests.
