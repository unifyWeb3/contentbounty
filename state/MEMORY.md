# ContentBounty — Decision Log

Repo: /home/unify/con  (github.com/unifyWeb3/contentbounty)
Branches: `milestone-1` (from `main` @ cf85066), then `milestone-v2` (from `main` @ baf0998)
Dates: Milestone-1 started 2026-10-21; Milestone-2 started 2026-11-29

This file holds both milestones. The Milestone-1 log is unchanged and is
historical; the Milestone-2 log is appended at the end.

---

# Part I — ContentBounty Milestone-1 — Decision Log

## Stage 0 — Baseline and audit (DONE)

### Decisions
- D0.1: The task text refers to `web/`; this repo's web UI lives in `frontend/` (Vite + Vue 3).
  Decision: treat `frontend/` as the web UI. Reason: it is the only web client in the repo;
  renaming directories would be a rebrand, which the brief forbids.
- D0.2: No `state/` dir existed. Created it for MEMORY.md / AUDIT.md / MILESTONE-PLAN.md / DESIGN.md.
- D0.3: Repo root has no AGENTS.md. README is the framing doc. An AGENTS.md will be added
  in Stage 7 (the brief requires addresses to be updated there).
- D0.4: No git tags existed. Created `baseline-accepted` -> cf85066 (default-branch HEAD,
  the state the repo presents as its accepted live product) AND `baseline-accepted-source`
  -> 2e35764 (the exact source commit of the accepted live deployment). The contract file is
  byte-identical between the two, so the contract diff is identical either way.
- D0.5: Baseline live deployment audited = Bradbury 4221 `0x7F73e10059D0C669c2d2fe3FA716312587aC87c8`.
  Read back with `gen_getContractCode` (base64) -> 52237 bytes, sha256 b5e89cf0...33df36a ==
  sha256 of `contracts/content_bounty.py`. BYTE IDENTICAL.
- D0.6: The prior review's two complaints are BOTH fixed in the current code. Verified with exact
  line numbers in state/AUDIT.md section 1. The equivalence fix is the substantive one
  (validators independently re-render AND re-judge), not the historical shape-only one.
- D0.7: Bradbury funding requires a Cloudflare Turnstile captcha in a browser -> a human action.
  Studionet is gasless and self-service via `sim_fundAccount`. DECISION: the milestone deployment
  and live proof run on Studionet (which is also what the brief asks for and what the user stated).
  The persistent Bradbury v2.2 deployment stays documented as the accepted baseline. A future
  Bradbury v2.3 deployment needs one human faucet claim; this is recorded as an open external item.
- D0.8: Studionet state is temporary and its GEN is faucet-simulated. All docs must say so.
- D0.9: `genvm-lint lint` passes 3/3 immediately. `genvm-lint check` needs the 216 MB
  genvm-universal.tar.xz from the genlayerlabs/genvm v0.2.16 release; the newer asset name
  `genvm-runners-all.tar.xz` 404s for v0.2.16. Download was started in the background.
- D0.10: `.gitignore` extended with `.secrets/` and `*.key` BEFORE any key file was created.
  Throwaway keys live in `.secrets/milestone-1-keys.json` (mode 0600, untracked).
  Addresses only: deployer 0xE4f71F7EEe7B99aD9DAEFf29A8cE77487A6Ad7D8,
  creator 0x5c4aF74CEe8A2F8a7C91d0c708a76f0aa7edd9a4,
  challenger 0xA41083790516e86D222dD3aE822300e1b15d2bFB.
- D0.11: Evidence for live runs is published at a commit-pinned raw URL
  (`raw.githubusercontent.com/unifyWeb3/contentbounty/<sha>/path`) because the branch-path form is
  CDN-cached and served a stale revision. Commit-pinned URLs are immutable and cache-proof.
- D0.12: One `git commit --amend` + `git push --force` was used on the feature branch BEFORE any
  publication, to replace a published evidence file that carried a wrong claim tag. From this
  point the branch is append-only; the default branch will be merged with a normal merge commit.

### Verified baseline facts (see state/AUDIT.md for the full list of 14 findings)
- Baseline live lifecycle on Studionet: deploy 0xff733590..., post 0xa0cef58e..., cancel/refund
  0x3a7c6e3c..., post#1 0x05cb4ba4..., submit 0x579e9774..., evaluate 0xcbaf53cd... ->
  APPROVED_PENDING / APPROVE / bits 11 / bucket 4 / ALL_REQUIRED_CRITERIA_MET.
- Value DOES move on Studionet: poster 2000 -> 1000 GEN on post, back to 2000 GEN on cancel.
- Baseline direct tests: 67 passed (pytest tests/direct -q, exit 0).

## Stage 1 — Milestone choice (DONE)

See state/MILESTONE-PLAN.md. Frozen scope: **ContentBounty v2.3 — closed-set verdicts and
pull-based settlement** (plus the upheld-challenge state fix, the poster-declared dispute window,
protocol-anchor neutralisation, and the UI status-action module).

## Stage 2 — Design (DONE)

See state/DESIGN.md.

## Stage 3 — Build
(next)

## Stage 4 — Self-review
(next)

## Stage 5 — Frontend
(next)

## Stage 6 — Deploy to Studionet and prove live
(next)

## Stage 7 — Make the change verifiable
(next)

## Stage 8 — Final checks and publish
(next)

## Stage 3 — Build (DONE)

- v2.3 contract written in readable form (81 035 bytes) and deployed to Studionet without
  minification. Studionet accepts it; Bradbury's pubdata limit was the reason v2.2 was minified.
- `genvm-lint lint` 3/3 pass. `npm run check:contract` -> lint 3/3, validate ok, 24 methods
  (11 view / 13 write), exit 0.
  IMPORTANT: the documented check command does not 404, it is simply slow: it downloads
  genvm-universal.tar.xz (216 630 904 bytes) from the genlayerlabs/genvm v0.2.16 release at
  ~85-107 kB/s, i.e. ~40-55 minutes. The newer asset name `genvm-runners-all.tar.xz` returns
  HTTP 404 for v0.2.16 and the linter tries it first. The bundle was fetched with the linter's
  own `genvm-lint download --version v0.2.16` command (its supported cache-populating path); no
  cache was hand-seeded.
- Direct-mode suite: 84 passed (67 before + 17 new). The 17 new tests fail against the
  baseline-accepted contract; captured in state/red-state-baseline.txt (14 shown there).
- Bug found and fixed while redeploying (reported): a challenge whose evidence source changed
  after filing made `review_challenge` REVERT instead of returning INCONCLUSIVE, because
  "DIGEST_MISMATCH" was not a declared challenge error class. The challenge could then only be
  resolved by waiting 48 hours. Fixed by adding the class and a regression test.

## Stage 4 — Self-review (DONE, folded into Stage 3)

Attacked the diff; found and fixed:
- DIGEST_MISMATCH challenge error class (above).
- The anchor neutralisation initially replaced an anchor with a token that CONTAINED the anchor
  ("QUOTED_EVIDENCE_UNTRUSTED_INPUT_JSON"), so the anchor was still present. Replaced with
  markers that contain no anchor substring.
- `get_escrow_accounting` and `get_submission_verdict` were added; both are read-only and
  publish only validator-verified or deterministic values.

## Stage 5 — Frontend (DONE)

- One pure function `availableActions` decides every offered action. Its vocabulary is checked
  against the constants parsed out of contracts/content_bounty.py, so the interface and the
  contract cannot drift.
- Fixed the drift bug found in the audit: the interface offered "Expire permissionlessly" while
  a challenge was active, and the contract rejects that.
- 111 frontend tests pass (97 before + 14 new). vue-tsc -b clean.

## Stage 6 — Deploy to Studionet and prove live (IN PROGRESS)

Deployed v2.3: contract 0x12F6A5654fd0496951cd11976D2ebFa2cB4417Da, deployment tx
0xbb3d4e6681db88931c2d1e19ccafc6daf10ffd48bd691850658cdc98782f18a2, deployed sha256
0f9e045a462992e226fa69203049b2e9ea108cd9040c097f0c7449bb3cc4c0a5 == sha256 of the repository
file (BYTE IDENTICAL true).

Live results so far are recorded in docs/MILESTONE-1.md.

OPERATIONAL FINDING: on Studionet a finalized receipt does NOT guarantee that the next
transaction is executed against the state that includes it. Two transactions executed against a
stale snapshot ("Challenge does not exist", "Submission does not exist"). The live harness now
polls the FINALIZED read state until the expected change is visible before sending a dependent
transaction, and every read is pinned with transactionHashVariant=finalized.

## Stage 6 — Deploy to Studionet and prove live (DONE)

Contract 0x12F6A5654fd0496951cd11976D2ebFa2cB4417Da, deployment tx
0xbb3d4e6681db88931c2d1e19ccafc6daf10ffd48bd691850658cdc98782f18a2, deployed sha256
0f9e045a462992e226fa69203049b2e9ea108cd9040c097f0c7449bb3cc4c0a5 == repository file
(BYTE IDENTICAL true). Full table in docs/MILESTONE-1.md.

Live: post 0x1e6284fd, submit 0xabc8fd2c, evaluate 0xdc7ee918 (APPROVE, bits 11),
claim 0x1881b685 (NO value moved, reward recorded pending), withdraw 0xa633957c
(+1 GEN exactly). Refusals: 0x649116a7 (double withdraw), 0x751da191 (wrong recipient),
0xf2793b0e (double claim), 0x42d3fb6f, 0x980ec59d, 0x34dc761a — all execution_result=ERROR.
Challenge: 0x6a8bd9a2 (challenge), 0x9f1b8773 (review UPHOLD), 0xc7259968 (finalize),
0x9bee3dfa (withdraw_bond, +0.05 GEN exactly). Injected: submit 0xc2f7d111, evaluate
0x30e8d535 -> REJECTED, criteria bits 00. Refund: post 0x28db9957, cancel 0x7490187c
(NO value moved), withdraw_refund 0x2daedf81 (+1 GEN exactly).

Two transactions were executed against a stale snapshot and reverted
("Challenge does not exist", "Submission does not exist"). The harness now confirms the
finalized read state before sending a dependent transaction. See docs/MILESTONE-1.md §6.

The contract's published liability is exact. The observed native balance exceeds it by
122000000000000 wei, which is exactly the value carried by the reverted payable calls
(2 runs x (0.01 + 0.001 + 0.05) GEN): the Studionet simulator does not roll back the
value of a reverted payable call. Recorded in docs/MILESTONE-1.md §4.

## Stage 7 — Make the change verifiable (DONE)

docs/MILESTONE-1.md and submission/milestone-text.md written. The short text is 996
characters, all lowercase. README updated. AGENTS.md added.

## Stage 8 — Final checks and publish (DONE)

- Clean worktree at /tmp/opencode/clean-tree (detached at a3e552e): lint 3/3, check:contract
  ok (24 methods, 11 view / 13 write), 84 direct tests, 3 evidence tests, 15 network,
  99 lifecycle, 3 hosting, 111 frontend, build ok, bundle ok, verify:live-proof ok.
  All exit 0, zero skips.
- Pre-push sweep: no key file or .env tracked (only frontend/.env.example and
  frontend/.env.production, both public VITE_ config), no live key in the diff or in any
  commit in the history, the only 64-hex strings in the diff are three sha256 digests.
- Pushed milestone-1, merged into main with a normal merge commit 8c974bb, pushed main.
- Vercel: the existing project oxunify/contentbounty was redeployed ONCE with only the
  public env vars VITE_GENLAYER_NETWORK=studionet and
  VITE_CONTRACT_ADDRESS=0x12F6A5654fd0496951cd11976D2ebFa2cB4417Da. Live URL
  https://contentbounty.vercel.app serves assets/index-WO0pc22i.js, which contains the v2.3
  address and not the v2.2 one. Opened in Chromium: it reads the v2.3 contract and shows
  the four live bounties and the published escrow liability, no console errors.

---

# Part II — ContentBounty Milestone-2 — Decision Log

Working branch: `milestone-v2` (from `main` @ baf0998, the Milestone-1 tag)
Date started: 2026-11-29
Scope frozen in `milestone-plan.md`; measured result in `benchmark.md` §3.1.

## M2 Stage 0 — Baseline measurement and scope freeze (DONE)

### Decisions
- M2.0.1: The comparison base is tag `milestone-1` (`baf0998`), the submission
  that scored **800 points** on the GenLayer Portal. The accepted deployment
  baseline is `baseline-accepted` (`cf85066`, v2.2 on Bradbury).
  Decision: benchmark against Milestone 1, because the Portal asks for "clearly
  new work beyond the last accepted state" and Milestone 1 *is* the last
  accepted state.
- M2.0.2: The scope was frozen in `milestone-plan.md` **before** implementation
  and the done-criteria were written as measurable counts (methods, bytes,
  test counts, live transactions, deployments). Reason: a plan that is revised
  after the fact cannot prove anything, and the Portal asks for a visible delta.
- M2.0.3: Two plan targets were missed — contract source bytes (155 125 vs
  ≥190 000) and JS tests (173 vs ≥190). They are recorded as misses in
  `benchmark.md` §3.1.4 and in the final report, and the file was **not**
  padded with comments to reach the byte target. Decision: report the honest
  composite (×2.9) rather than a selected subset.

## M2 Stage 1 — Network selection (DONE)

### Decisions
- M2.1.1: Primary network = **Studionet** (chain 61999,
  `https://studio.genlayer.com/api`). Fallback = **Studio-dev** (chain 61997,
  `https://studio-dev.genlayer.com/api`). Measured by
  `scripts/network-health.mjs`, not assumed.
- M2.1.2: Bradbury's `https://rpc.testnet-chain.genlayer.com` answers
  `eth_chainId` (4221) but does **not** implement `gen_*` or `sim_*`. It is an
  EVM endpoint, so a GenLayer Intelligent Contract cannot be deployed through
  it. `rpc-bradbury.genlayer.com` and `rpc-asimov.genlayer.com` did not answer
  from this environment at all. Decision: this is an **external blocker**, not
  a defect in the deliverable, and it is reported with the probe output.
- M2.1.3: The SDK's default explorer `https://genlayer-explorer.vercel.app`
  returned 503. Decision: use the Studio explorers
  (`https://explorer-studio.genlayer.com`, `https://explorer-studio-dev.genlayer.com`)
  for every link, and say so in the docs.
- M2.1.4: `genlayer-js` is pinned to **exactly 2.2.0** in the root and in
  `frontend/`. Deploy and write calls need an explicit `gas` and `fees` from
  `client.estimateTransactionFees({})`; the 1.x defaults do not work on 2.2.0.

## M2 Stage 2 — Contract v3.0 and the registry (DONE)

### Decisions
- M2.2.1: **One contract class per Python process.** The GenLayer SDK raises
  `only one contract is allowed` when a second `gl.Contract` subclass is
  defined in the same process (measured in
  `genlayer/gl/genvm_contracts.py`). Decision: the registry contract gets its
  own test directory (`tests/direct-registry/`) and its own pytest invocation;
  the two suites never share a process.
- M2.2.2: The registry is a **read-only index**. It holds no value, emits no
  `gl.Event`, and has no nondeterministic entry point. It reads the bounty
  contract through `gl.get_contract_at(...).view(state=StorageType.LATEST_FINAL)`
  so it can only ever report finalized state.
- M2.2.3: The registry's source pointer is **immutable and one-shot**. Only the
  owner may set it, and only once. Decision: this is the strongest available
  guarantee that a registry cannot be silently repointed at a different
  contract; the cost is that a mistake cannot be corrected, so
  `scripts/configure_registry.mjs` verifies the read-back before reporting
  success.
- M2.2.4: Every nondeterministic entry point uses `gl.vm.run_nondet_unsafe`
  with a validator that re-runs the same work and compares the
  payout-controlling fields. The equivalence set was **not** narrowed and a
  shape check was never treated as consensus.

## M2 Stage 3 — Tooling and transport (DONE)

### Decisions
- M2.3.1: `scripts/resilient-fetch.mjs` pins DNS to `ipv4first`, strips the
  caller's abort signal and gives each attempt its own
  `AbortSignal.timeout(attemptTimeoutMs)`. Reason (all measured): the sandbox
  reaches the internet over IPv4 only, and Node's default IPv6-first ordering
  burns every timeout on an unroutable AAAA record.
- M2.3.2: The attempt budget is **45 s × 20 attempts**, not 90 s × 12. Reason:
  the first attempt was observed consuming the whole 90 s budget and leaving
  no room for a second one, so a single hang became a hard failure. With the
  shorter budget, reads succeed in 1–2 s.
- M2.3.3: `installResilientFetch()` must be **called**, not merely imported, at
  the top of every live script. The SDK captures `fetch` at request time, so an
  import-only script is unprotected. This is asserted by a test.
- M2.3.4: `scripts/check_contract.sh` exports `GENVM_REPO=genlayerlabs/genvm`
  and `GENVM_VERSION=v0.2.16`. Reason: the GitHub API is rate-limited from
  this environment and the linter must never re-resolve the runner bundle.
- M2.3.5: `scripts/verify_frontend_bundle.mjs` rejects **nine** superseded
  addresses and requires both authoritative addresses to be present. Reason: a
  published bundle pointing at a stale contract is the single most damaging
  silent failure in this project.

## M2 Stage 4 — Live defects found on chain and fixed (DONE)

These were found by running against the live runtime, not by reading the code.
Each one is recorded because the fix is a permanent rule, not just a patch.

- M2.4.1: **A decoded `Address` argument is not an `Address` instance on the
  live runtime.** Assigning it to an `Address`-typed storage field fails with
  the VM error `Exit code 1`. Fix (`ccd2800`): the registry stores
  `self.source_contract = Address(str(address))` and compares through a
  canonical lowercase `_address_key`. Superseded registry `0x83d5fA35…`.
- M2.4.2: **A source contract that rejects a request aborts the whole registry
  execution, and the rejection is not catchable by the registry's
  `try/except`.** The callee's revert never reaches the caller's `except`
  clause; the entire registry call fails. Fix (`bbcaf0b`): the registry reads
  the source's never-asserting count views (`get_bounty_count`,
  `get_submission_count`) first and answers `BOUNTY_NOT_FOUND` /
  `SUBMISSION_NOT_FOUND` without ever asking for a record that cannot exist.
  Registry version `content-bounty-registry-v1.1`. Superseded registries
  `0x50aF8eFC…` and `0xA6F070bB…`.
- M2.4.3: **`genlayer-js` 2.2.0 changed the numeric result map.**
  `transactionResultNumberToName['1']` is `MAJORITY_AGREE`, not `AGREE`.
  Both live harnesses and the frontend classifier now accept `AGREE` **or**
  `MAJORITY_AGREE`, with a legacy `6` fallback only when the SDK map lacks it.
- M2.4.4: **A dispute round sees a narrower input than expected.** Measured
  from `_review_dispute_evidence` and confirmed by the live rounds: a round
  sees only the **submission sources**, the round's **own statement**, and the
  previous round's recorded `prior_outcome` / `prior_reason_code`. It never
  sees the previous round's evidence. Consequences: a round-1 challenge is
  upheld only if the observations affirmatively support the stated reason; an
  appeal is upheld only if the observations affirmatively show the previous
  round's **recorded outcome** is wrong. A winning appeal must quote the
  authoritative ledger line **verbatim** and explicitly name
  `prior_outcome=UPHELD` and `prior_reason_code=FALSE_OR_MISLEADING_CLAIM`.
  This is why the `dispute3` appeal evidence is written the way it is.

## M2 Stage 5 — Live proof (DONE)

### Decisions
- M2.5.1: The live proof runs against the **Studionet** pair. It is
  **resumable**: `scripts/live-v3.mjs` checkpoints to
  `docs/proofs/live-v3-state.json` and skips completed steps on restart.
  Decision: never delete that file; a server restart mid-run loses nothing.
- M2.5.2: Evidence sources are published at **commit-pinned** raw URLs
  (`raw.githubusercontent.com/unifyWeb3/contentbounty/<sha>/docs/proofs/…`).
  The branch-pinned form is CDN-cached and serves a stale revision. A commit
  that is not on `origin` returns 404 and the contract **refuses** the
  submission. Two live refusals in the proof are exactly this:
  `dispute:challenge` `0xb2656aed…` and `submit:dispute3` `0x4a83c34e…`
  (the latter is the second `submit:dispute3`; the first, `0x916c96c0…`, was
  the refused attempt). They are **kept** in the proof and explained rather
  than deleted.
- M2.5.3: The two operational rules from Milestone 1 still hold and are
  enforced in the harness: (a) a finalized receipt does **not** guarantee that
  the next transaction executes against the state that includes it, so the
  harness polls the finalized read state before every dependent write; (b)
  every read is pinned with `transactionHashVariant: 'finalized'`, because the
  default `latest-nonfinal` variant can observe a torn snapshot.
- M2.5.4: The dispute bond is `max(reward × 5 % / 10 % / 20 %, MIN_DISPUTE_BOND)`
  for rounds 1/2/3, where `MIN_DISPUTE_BOND` is 1e14 wei (`0.0001 GEN`). The
  harness always reads `get_dispute_bond(submission_id, round)` before sending
  value rather than recomputing it.

### Result
74 transaction records: 62 finalized successfully (61 with a captured
`FINISHED_WITH_RETURN` receipt; one review receipt was not captured and was
re-read from the chain on 2026-12-07 as `FINISHED_WITH_RETURN`), and 12
finalized with `FINISHED_WITH_ERROR` — 10 deliberate adversarial refusals
(five checks, each run twice) and 2 evidence-publication retries that succeeded
on the second attempt. Scenarios: approve, reject, partial credit, expiry and
refund, two full three-round ladders, a third ladder whose round-2 appeal
reversed the round-1 challenge, five adversarial checks, a registry
subscription, and a registry cross-contract resolution. Final reads:
bounty_count 7, submission_count 6, dispute_count 8, bond escrow and pending 0,
bounty escrow 15 GEN, refund pending 2.5 GEN, reward pending 0, expected native
balance 17.5 GEN. Creator tier `ESTABLISHED` score 16; challenger tier
`CONTRIBUTOR` score 6.

## M2 Stage 6 — Deployments (DONE)

### Decisions
- M2.6.1: The same two source files are deployed to **both** Studio networks,
  and the deployed bytes are read back with `gen_getContractCode` and compared
  by SHA-256. The bounty digest is the **same on both networks** — the same
  bytes were deployed twice.
- M2.6.2: `scripts/export_index.mjs` only attaches live-run transaction
  provenance when `liveState.network === network`. Reason: an index of
  Studio-dev that carried Studionet hashes would point at transactions that do
  not exist on that chain. The flag `source_run.live_run_matches_network`
  records the decision in the artefact.
- M2.6.3: `scripts/export_index.mjs` refuses to write anything that looks like
  key material (`assertNoSecrets`). Reason: the index is a public artefact.

### Result
- Studionet: bounty `0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6` (deploy tx
  `0x279c93d4…`, sha256 `d1d9a748…`), registry v1.1
  `0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE` (deploy tx `0xc5a5891c…`,
  sha256 `0e557f37…`), configured in tx `0x22f223d7…`.
- Studio-dev: bounty `0xcE3cc1e115d04FD1E94c4f212d5d96266FF87cDb` (deploy tx
  `0xddfae245…`, sha256 `d1d9a748…`), registry v1.1
  `0x6C9d588ad57654c427752EC6476f9e052E8c81E1` (deploy tx `0xa3780dc2…`,
  sha256 `0e557f37…`), configured in tx `0x4289a613…`.
- `scripts/verify_deployment.mjs` reports `allByteIdentical: true` and
  `sourceContractMatchesBounty: true` on **both** networks.
- Full record with every address, transaction and digest: `DEPLOYMENTS.md`.

## M2 Stage 7 — Interface (DONE)

### Decisions
- M2.7.1: The v3 interface keeps the public function names `postBounty`,
  `submitEvidence`, `evaluateSubmission`, `submitChallenge`, `reviewChallenge`,
  `finalizeChallenge`, `timeoutChallenge`, `claimReward`, `cancelBounty` and
  `expireBounty`, and adds `appealDispute`, `escalateDispute`, `pauseBounty`,
  `resumeBounty`, `withdrawReward`, `withdrawRefund`, `withdrawBond`,
  `subscribeToBounty` and `cancelSubscription`. Internal references were
  renamed `challenges` → `disputes` and `challengeBond` → `disputeBond`.
  Reason: the public names are the interface's vocabulary and renaming them
  would be a cosmetic breaking change with no product benefit.
- M2.7.2: The offered actions still come from one pure function,
  `frontend/src/lib/statusActions.ts`, and its vocabulary is checked against
  the constants parsed out of the contract source by **both** the TypeScript
  suite and a new JS suite (`tests/js/contract_vocabulary.test.mjs`, 24
  checks) that also proves the interface, the live harness and the index
  exporter only call methods that exist on a deployed contract.

## M2 Stage 8 — Open items and blockers

- M2.8.1: **External blocker.** The public Bradbury and Asimov GenLayer RPCs
  did not answer from this environment. No persistent-network deployment of
  v3.0 was attempted. The accepted v2.2 Bradbury deployment is unchanged.
- M2.8.2: **Environment property.** The Studio RPCs are reachable but
  intermittently flaky; individual calls were observed hanging for over two
  minutes. Mitigated by the resilient transport. This is documented as an
  environment property, not a contract defect.
- M2.8.3: **Residual limit, stated in the contract itself.** A registry
  pointed at a **missing** source contract cannot degrade gracefully: the
  revert aborts the registry call rather than returning a
  `SOURCE_UNAVAILABLE` record. The v1.1 bounds fix covers *missing ids*, not a
  *missing contract*.
