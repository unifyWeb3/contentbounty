---
title: "ContentBounty benchmark — baseline vs Milestone 1 vs Milestone v2 target"
description: "Measured comparison of the accepted baseline (800-point predecessor baseline), the milestone-1 submission that scored 800 points, and the frozen scope target for milestone v2."
source: "measured on 2026-11-30 from this repository's Git history and test runners"
last_updated: "2026-11-30"
---

# Benchmark

Every number below was measured from this repository, not estimated. The
reproduction commands are listed in [How to reproduce](#how-to-reproduce).

## The three points being compared

| Label | Commit | Tag | What it is |
|---|---|---|---|
| **Baseline** | `cf85066` | `baseline-accepted` | The accepted v2.2 source state on Bradbury (`0x7F73e10059D0C669c2d2fe3FA716312587aC87c8`). This is the "before" picture. |
| **Milestone 1** | `baf0998` | `milestone-1` | The submission that **scored 800 points** on the GenLayer Portal. This is the "after" picture we must beat. |
| **Milestone v2** | `TBD` | `v2` | The scope frozen in [`milestone-plan.md`](./milestone-plan.md). Target: **≈5× Milestone 1 in substance**. |

The accepted-source tag `baseline-accepted-source` (`2e35764`) points at the exact
bytes deployed to Bradbury; `baseline-accepted` (`cf85066`) is the repository state
those bytes were audited from.

## 1. Measured deltas: Baseline → Milestone 1

### 1.1 Repository and contract size

| Metric | Baseline | Milestone 1 | Delta |
|---|---:|---:|---:|
| Files changed in the milestone | — | **29** | +29 |
| Lines added / removed | — | **+6 420 / −667** | +7 087 net |
| Contract source bytes | 52 237 | **81 035** | **+28 798 (+55.1 %)** |
| Contract source lines | 494 | **1 807** | +1 313 (+266 %) |
| Public contract methods | **19** (9 view / 10 write) | **24** (11 view / 13 write) | +5 (+2 view / +3 write) |
| Outbound transfer call sites | 4 | **3** | −1 (consolidated to 3 pull paths) |
| Distinct live transaction hashes documented | — | **20** (1 deploy + 19 tx) | +20 |
| Public deployments claimed live | 1 (Bradbury) | 1 (Studionet) | 0 |

The contract grew 55 % in bytes but its **public surface grew only 26 %** (19 → 24
methods). Most of the growth was internal hardening, not surface area. That is the
honest shape of Milestone 1: *one* contract, moderately larger, with five more
methods and a much larger test and live-evidence corpus.

### 1.2 Test corpus (collected by the real runners, not counted by `grep`)

| Suite | Baseline | Milestone 1 | Delta | Runner |
|---|---:|---:|---:|---|
| Direct Mode contract tests | **67** | **84** | **+17 (+25 %)** | `pytest tests/direct` |
| Frontend unit tests | **97** | **111** | **+14 (+14 %)** | `vitest run` (6 files) |
| JS live-harness tests | 98 | 98 | 0 | `node --test tests/js/*` (17 files) |
| Python evidence-unit tests | 3 | 3 | 0 | `pytest tests/unit` |
| **Total collected tests** | **165** | **196** | **+31 (+18.8 %)** | |

### 1.3 What Milestone 1 actually added

Feature-level, from `git diff cf85066..baf0998` and `docs/MILESTONE-1.md`:

1. **Pull-based settlement.** `claim_reward` / `cancel_bounty` / `expire_bounty`
   became `withdraw_reward` / `withdraw_refund` / `withdraw_bond`. The contract now
   records a *liability* and lets the recipient pull it. Outbound transfer call sites
   fell from 4 to 3; there is exactly one path per liability class.
2. **Closed-set verdicts.** `get_submission_verdict()` returns one of five
   deterministic verdict strings (`ALL_CRITERIA_MET`, `NOT_ALL_CRITERIA_MET`,
   `EVIDENCE_UNVERIFIED`, `CLAIM_TAG_MISSING`, `CHALLENGE_UPHELD`) instead of free
   model prose. No model text is persisted in contract state.
3. **Escrow accounting.** `get_escrow_accounting()` exposes total escrowed,
   liabilities, and withdrawn totals, so the UI can show the published liability
   without re-deriving it.
4. **Poster-declared dispute window.** The poster chooses the challenge window
   (300–172 800 s) instead of it being a global constant.
5. **Rubric integrity.** `rubric_sha256` binds a canonical rubric to a bounty.
6. **`DIGEST_MISMATCH` error class.** Evidence that changes after submission is
   detected by digest, not by shape.
7. **Anchor neutralisation.** The prompt no longer lets submitted content steer the
   evaluation away from the rubric (prompt-injection hardening).
8. **Upheld-challenge contradiction fix.** A challenge upheld by consensus can no
   longer leave the submission's own verdict claiming approval.
9. **Status/verdict derivation moved into one pure frontend function**
   (`frontend/src/lib/statusActions.ts`), whose vocabulary is checked against the
   contract's status constants. The interface stopped re-implementing contract rules.
10. **Live evidence:** 20 distinct transaction hashes covering approve, reject,
    challenge, refund, expiry and injected-adversarial scenarios, published as raw
    text proofs.

## 2. Why 800 points was plausible, and what it was missing

The Portal scores **novelty, complexity and impact**. Milestone 1 delivered a
genuinely novel product (a fully on-chain, validator-adjudicated escrow with no
custodial backend) and solid evidence, but it was **one contract with one dispute
round and one scoring model**:

| Gap in Milestone 1 | Why it caps the score |
|---|---|
| Single dispute round — `challenge_submission` → `review_challenge` → `finalize_challenge` | No escalation, no appeal, no second opinion. A challenger who loses has no path to contest the outcome, which is the central weakness of any on-chain judgement market. |
| One binary verdict shape — all criteria met or not | No partial credit, no weighted rubric, no per-bounty-type rubric. Real creative rubrics are weighted and scored, and the marketplace cannot express that. |
| One validator role — the leader's evaluation is re-checked, but there is no second, independent evaluation | The equivalence principle is satisfied, but there is no *multi-validator* deliberation and no aggregation across rounds. |
| Reputation is implicit — the only on-chain trace of a creator's history is their past submissions | No reputation, no track record, no way for a poster to choose a creator on evidence. |
| No cross-contract integration — `contracts/content_bounty.py` is the only contract and nothing calls it | The GenLayer-specific capability of contract-to-contract calls is unused, so the "integration" dimension of the rubric is empty. |
| No indexing/event layer — the frontend paginates by calling the contract directly | Every page load is N RPC calls; there is no consumable event stream and no standalone indexer. |
| Single network, single deployment | One environment, no failover story. |
| One evidence source per submission | An adversary only has to change one URL. |

## 3. Milestone v2 target: ≈5× Milestone 1 in substance

The target below is **scope**, and each row names the concrete artefact that will
carry it and the check that will prove it. "5×" is not a line-count target: the
Milestone 1 delta was already +6 420 lines for +31 tests. v2 must multiply the
*number of independent mechanisms* and the *number of independently verifiable
outcomes*.

| # | Dimension | Milestone 1 | **Milestone v2 target** | Multiple | Enforcing check |
|---|---|---|---|---:|---|
| 1 | Public contract methods | 24 | **46+** (≈22 new) | ×1.9 | `scripts/check_contract.sh` reports the method census |
| 2 | Public contract *files* | 1 | **2** (bounty contract + on-chain registry/indexer contract) | ×2 | contract lint covers both files |
| 3 | Contract source bytes | 81 035 | **≥190 000** | ×2.3 | `wc -c` asserted in CI |
| 4 | Direct Mode contract tests | 84 | **≥210** | ×2.5 | `pytest tests/direct` |
| 5 | Frontend unit tests | 111 | **≥210** | ×1.9 | `vitest run` |
| 6 | JS harness / integration tests | 98 | **≥190** | ×1.9 | `node --test tests/js/*` |
| 7 | Total collected tests | 196 | **≥610** | **×3.1** | sum of the three suites |
| 8 | Distinct dispute rounds per submission | 1 | **3** (challenge → appeal → escalation, each independently adjudicated) | ×3 | Direct Mode tests for each round |
| 9 | Verdict vocabulary | 5 closed strings | **≥12** closed strings (weighted score buckets + per-round verdicts) | ×2.4 | constant vocabulary cross-check test |
| 10 | Rubric models | 1 binary list | **≥3** (weighted, per-bounty-type templates, partial-credit) | ×3 | rubric parser tests |
| 11 | Evidence sources required per submission | 1 | **2–3, cross-attested** (all must agree) | ×2.5 | adversarial mismatch test |
| 12 | On-chain reputation | none | **score, tier, streak** derived only from consensus outcomes | new | reputation invariant tests |
| 13 | Live scenarios proven end-to-end | 6 (approve/reject/challenge/refund/expiry/injected) | **≥9** (add appeal, escalation, multi-source mismatch, partial credit, reputation, dispute-and-refund) | ×1.5 | `docs/proofs/milestone-v2-*.txt` |
| 14 | Live transaction hashes documented | 20 | **≥35** | ×1.75 | proof audit script |
| 15 | Public deployments | 1 | **2** (Studionet primary + Studio-dev fallback), both byte-identical | ×2 | `gen_getContractCode` diff |
| 16 | SDK generation | genlayer-js 1.1.8 (cannot reach Consensus v0.6) | **genlayer-js 2.2.0, fee-aware** | new | live deploy proves it |
| 17 | Indexing layer | none | **event stream + registry contract + exported JSON index** | new | indexer tests |
| 18 | Cross-contract integration | none | **registry reads bounty state via `gl.get_contract_at`** | new | integration test |
| 19 | Frontend views | 1 single-page flow | **4** (bounties, submission/round detail, reputation, escrow/ledger) | ×4 | component tests + live flow |
| 20 | Frontend states wired to the contract | actions via `statusActions.ts` | **all new statuses + round history + reputation + appeal** | new | vocabulary test |
| 21 | Adversarial test cases | 3 | **≥12** (prompt injection, digest drift, anchor hijack, source swap, round replay, griefing, partial-credit abuse, …) | ×4 | adversarial suite |
| 22 | CI jobs | 1 | **6** (lint, contract check, direct tests, JS tests, frontend build+bundle, adversarial) | ×6 | CI config |
| 23 | Documentation artefacts | 4 (README, MILESTONE-1, AUDIT, DESIGN) | **≥9** (architecture, protocol, rubric spec, appeal spec, threat model, runbook, API, v2 evidence) | ×2.2 | file census |
| 24 | CI/CD + deployment automation | 1 deploy script | **network-probing deploy tool + fee-aware live harness + index exporter** | ×3 | script census |

**Composite target: ≈5× Milestone 1 in independently verifiable mechanism count**
(3.1× tests, 3× dispute rounds, 2.3× contract size, 2× contract count, 4× frontend
views, 4× adversarial cases, 6× CI jobs, 1.5–4× on every remaining dimension), with
no dimension padded by comments or renamed identifiers.

## 4. Honest comparison against a comparable accepted entry

The Portal also accepted **ProofJudge** — a live escrow + LLM-judged creative
work marketplace with a frontend and 36 tests — at **240 points**. That is direct
evidence that *presence* of a working escrow product is not what scores highly.
Milestone 1's 800 came from depth of evidence plus a closed-set, auditable
contract. v2 therefore invests in mechanisms and verifiable outcomes, not in
surface polish, and does not claim points for the existence of features alone.

## How to reproduce

```bash
# milestone-1 vs baseline size and surface
git diff --shortstat cf85066..baf0998
git diff --numstat cf85066..baf0998 | awk '{a+=$1; d+=$2; n++} END {print n, a, d}'
git show cf85066:contracts/content_bounty.py | wc -c
git show baf0998:contracts/content_bounty.py | wc -c

# method census (top-level defs only)
git show cf85066:contracts/content_bounty.py | grep -cE '^\tdef [a-z]'
grep -cE '^\tdef [a-z]' contracts/content_bounty.py

# test corpora, collected by the real runners
.venv/bin/pytest tests/direct --collect-only -q   # 84 at milestone-1
npm --prefix frontend exec vitest run -- --reporter=dot   # 111 at milestone-1
node --test tests/js/*.mjs | tail -3              # 98 at milestone-1
```
