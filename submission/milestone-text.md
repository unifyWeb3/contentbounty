# Milestone 2 — Changes & Improvements (ContentBounty)

Repo: https://github.com/unifyWeb3/contentbounty
Baseline tag: `milestone-1` (the accepted 800-point submission)
Milestone tag: `v2`
New contract (Studionet, chain 61999): bounty `0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6`, registry `0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE`
Deployment transactions: `0x279c93d408be3f00d6d0b65a791beba302da8933cbe394e2d03b67c4c8568656` (bounty), `0xc5a5891cdf91fcd8f8336b74778154664aab40a7b0b9daa64258c6c57ff05eea` (registry)
Fallback network (Studio-dev, chain 61997): bounty `0xcE3cc1e115d04FD1E94c4f212d5d96266FF87cDb`, registry `0x6C9d588ad57654c427752EC6476f9e052E8c81E1`

---

## (a) Detailed version

ContentBounty v3.0 is new work on top of the accepted Milestone-1 state, not a
resubmission. The accepted v2.2 deployment stays live and unchanged on
Bradbury at `0x7F73e10059D0C669c2d2fe3FA716312587aC87c8`; v3.0 is a new
deployment with new addresses, and the full delta is in
[`docs/MILESTONE-2.md`](../docs/MILESTONE-2.md).

### What changed in the contracts

1. **A second contract.** `contracts/content_registry.py` reads a configured
   bounty contract through `gl.get_contract_at(...).view(state=StorageType.LATEST_FINAL)`
   and keeps per-caller subscriptions. It holds no value, emits no events and
   has no nondeterministic entry point — it is an index, not a custodian. The
   GenLayer cross-contract capability is now actually used.
2. **A weighted rubric.** Criterion entries carry a `weight` (1–10) and a
   `kind` (`BINARY` or `PARTIAL`). The score is a deterministic weighted
   percentage computed by contract code, not by the model.
3. **Partial credit.** The poster declares `min_score_percent` and whether
   partial payout is allowed. The payout is `reward * score_percent // 100`
   and the remainder is refunded through the normal path. Proven live: a 50 %
   score against an 80 % threshold paid 2.5 GEN of a 5 GEN reward and left
   2.5 GEN refundable.
4. **A three-round dispute ladder.** `challenge_submission` → `appeal_dispute`
   → `escalate_dispute`, each independently adjudicated by consensus, each
   with its own bond (5 % / 10 % / 20 % of the reward, minimum 0.0001 GEN),
   deadline, outcome vocabulary and bond disposition. Only the loser of a
   round may open the next one. A round-1 challenge that is upheld flips an
   approval into a rejection; an upheld appeal flips it back.
5. **A closed verdict set of 18 codes**, including `PARTIAL_CREDIT`,
   `APPEAL_UPHELD`, `ESCALATION_UPHELD`, `SOURCES_DISAGREE`, `RUBRIC_MISMATCH`,
   `DEADLINE_ELAPSED`, `BOND_TIMEOUT`. Still no model prose anywhere in state.
6. **On-chain reputation.** Per-address counters and a derived score and tier,
   written only by contract code as a consequence of a consensus outcome. A
   caller cannot write another address's reputation, and reputation never
   influences a payout.
7. **Pause and a circuit breaker.** The poster can pause and resume a bounty
   before any evaluation, and a global cap on concurrently open disputes
   rejects new disputes deterministically.
8. **Multi-source evidence.** `submit_content` accepts 1–3 HTTPS sources; each
   is rendered, hashed and required to carry the claim tag, and a bundle digest
   binds them.

### Two live defects found and fixed

Both were found by running against the live runtime, not by reading the code,
and both are now permanent rules.

* A calldata-decoded `Address` argument is **not** an `Address` instance on the
  live runtime, so storing it into an `Address`-typed field failed with the VM
  error `Exit code 1`. The registry now converts explicitly and compares
  through a canonical lowercase key.
* A source contract that **rejects** a request aborts the whole registry
  execution, and the rejection is **not** catchable by the registry's
  `try/except`. The registry now reads the source's never-asserting count
  views first and answers `BOUNTY_NOT_FOUND` / `SUBMISSION_NOT_FOUND` instead
  of asking for a record that cannot exist.

### What changed in the interface

One pure function still decides which actions are offered, and its vocabulary
is now checked against the constants parsed out of the contract source by
**both** the TypeScript suite and a new JS suite that also proves the
interface, the live harness and the index exporter only call methods that
exist on a deployed contract. The v3 interface adds the registry, reputation
and activity views, the weighted-rubric composer, the dispute ladder with its
per-round bonds and deadlines, and the withdrawal actions.

### Proof, all on Studionet

74 transaction records across 9 harness scenarios (10 proven categories), all
recorded with their hashes and receipts. The headline scenario is a
**three-round ladder whose appeal reverses the challenge**: an approval was
challenged and upheld (the decision flipped to `REJECT`), the creator appealed,
the appeal was upheld (`APPEAL_UPHELD`), the submission was restored to
`APPROVE`, the reward was claimed and withdrawn, and both bonds were routed to
their recorded recipients. Also proven: full approval, rejection, 50 % partial
credit, expiry with a refund, a second full ladder, five adversarial checks
that were each refused on chain twice, a registry subscription, and a registry
cross-contract resolution at finalized state.

The deployed bytes were read back with `gen_getContractCode` and are
byte-identical to the repository files on **both** networks — the bounty
digest is the same on Studionet and Studio-dev.

### Tests

691 tests collected by the real runners, all passing: 229 direct-mode bounty
tests, 54 direct-mode registry tests, 232 frontend tests, 173 JS
harness/tooling tests and 3 evidence tests. `genvm-lint check` reports 40
methods on the bounty contract (23 view / 17 write) and 14 on the registry
(11 view / 3 write).

### Limits, stated plainly

Studionet state is temporary and its GEN is faucet-simulated, so the live run
proves the escrow mechanics, not money. The public Bradbury and Asimov
GenLayer RPCs did not answer from this environment, so **v3.0 is not deployed
on Bradbury**; the accepted v2.2 Bradbury deployment is unchanged. The
registry is a convenience index, not a trust boundary — anyone can read the
bounty contract directly. A registry pointed at a *missing* source contract
cannot degrade gracefully: the revert aborts the registry call rather than
returning a `SOURCE_UNAVAILABLE` record. A dispute round sees only the
submission sources, its own statement, and the previous round's recorded
outcome and reason code — it never sees the previous round's evidence. Two
frozen plan targets were missed (contract source bytes 155 125 vs ≥190 000,
JS tests 173 vs ≥190) and are recorded as misses in `benchmark.md` §3.1.4
rather than papered over.

## (b) Under 1000 characters, lowercase, plain

```text
contentbounty v3.0, new work on the 800-point milestone-1. repo github.com/unifyweb3/contentbounty, tags milestone-1..v2. studionet: bounty 0xa33f4c11d6987b3fca7d256834fb51c69ac2c7a6, registry 0xab7432368a0b34d1e53eade588bf0ffe4fdbc3fe. deployed bytes match the repo.

changed: a read-only finalized-state registry; weighted rubrics with partial credit; a three-round dispute ladder where an upheld appeal reverses a challenge; on-chain reputation; pause and a dispute cap; multi-source evidence with a claim tag and bundle digest.

proof: 74 live transactions on studionet; an upheld appeal restores a rejected approval and pays the reward; 5 adversarial checks refused twice; 691 tests pass. evidence: raw.githubusercontent.com/unifyweb3/contentbounty/v2/docs/proofs/live-v3-state.json and docs/milestone-2.md.

limits: studionet is temporary and its gen is faucet-simulated; this proves mechanics, not money. bradbury rpc was unreachable, so v3.0 is not deployed there.
```

## What stewards can verify, and how

| What | How |
|---|---|
| The milestone is new work, not a resubmission | `git diff --stat milestone-1..v2` — 68 files, +16 019 / −2 664 lines; `docs/MILESTONE-2.md` §1 |
| The deployed code is the repository code | `node scripts/verify_deployment.mjs --network studionet --bounty 0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6 --registry 0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE` → `allByteIdentical: true` |
| The same bytes are on both networks | the same command with `--network studioDevnet`; the bounty digest `d1d9a748…e8a05` is identical on both |
| The registry resolves finalized state and degrades correctly | `resolve_bounty(6)` → `SOURCE_UNAVAILABLE` / `BOUNTY_NOT_FOUND` on both networks |
| The appeal actually reversed the challenge | `get_submission(5)` → `decision: APPROVE`, `dispute_round_count: 2`; the round history in `get_dispute_history(5)` |
| The refusals were refusals | the ten adversarial transactions in `docs/proofs/live-v3-state.json` (five checks, each run twice), each `success: false` / `execution_result: ERROR` |
| The escrow accounting is exact | `get_escrow_accounting` → 15 GEN bounty + 2.5 GEN refund + 0 reward = 17.5 GEN expected native balance |
| The tests are real | `npm run test:contract` (229), `npm run test:contract:registry` (54), `npm --prefix frontend test` (232), `npm run test:tooling` (50) — 691 total, 0 failed, 0 skipped |
| The interface only offers actions the contract accepts | `npm run test:tooling` → the contract-vocabulary suite (24 checks) parses the contract constants and the interface source |
| The published frontend points at the new deployment | `npm run verify:frontend-bundle` → 9 forbidden addresses checked, both authoritative addresses embedded |
| The live run is reproducible | `scripts/live-v3.mjs prepare|run|report`, documented in `docs/runbook.md` |
