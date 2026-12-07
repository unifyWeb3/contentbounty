# AGENTS.md

Working notes for anyone (human or agent) changing this repository. They
describe the current state of the project, not the historical one. The
historical implementation log is `IMPLEMENTATION_LOG.md` and the historical
pre-v2 audit is `AUDIT_REPORT.md`; neither describes the current contract.

## What this project is

ContentBounty is an escrow marketplace for creative work on GenLayer. A poster
defines an ordered rubric and escrows a GEN reward, a creator submits a public
HTTPS source, GenLayer validators evaluate every rubric criterion, and
deterministic contract code derives the verdict and the settlement. The
Intelligent Contract is the source of truth: there is no custodial backend, no
private judge and no frontend-held signing key.

## Current deployment

| | |
|---|---|
| Current bounty contract (v3.0) | `0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6` on **Studionet** (chain 61999) |
| Bounty deployment tx | `0x279c93d408be3f00d6d0b65a791beba302da8933cbe394e2d03b67c4c8568656` |
| Current registry contract (v1.1.0) | `0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE` on **Studionet** |
| Registry deployment tx | `0xc5a5891cdf91fcd8f8336b74778154664aab40a7b0b9daa64258c6c57ff05eea` |
| Registry source configured in | `0x22f223d70473c43ec211099e635ee3d92ac0ebbf96a0fa66f2d0da5a029def9d` |
| Source sha256 (bounty) | `d1d9a748649a7cb966fbe377f58baf16b1ab05e64b16fa879d4fdc32928e8a05` |
| Source sha256 (registry) | `0e557f377958496cc4421bcdfdbe245ddeaa28fbb143946a8a109b36d7fe43f4` |
| Byte-identical fallback (Studio-dev) | bounty `0xcE3cc1e115d04FD1E94c4f212d5d96266FF87cDb`, registry `0x6C9d588ad57654c427752EC6476f9e052E8c81E1` |
| Accepted baseline (v2.2) | `0x7F73e10059D0C669c2d2fe3FA716312587aC87c8` on **Bradbury** (chain 4221), unchanged |
| Baseline tags | `baseline-accepted` (cf85066), `baseline-accepted-source` (2e35764) |
| Milestone evidence | `docs/MILESTONE-2.md` |
| Deployment record | `DEPLOYMENTS.md` |
| Milestone text | `submission/milestone-text.md` |

The deployed source and the repository files must be byte-identical on both
networks. Check with `node scripts/verify_deployment.mjs`; the proof reads
`gen_getContractCode` and compares SHA-256. Every address and transaction is in
`DEPLOYMENTS.md`.

Studionet state is temporary and its GEN is faucet-simulated. Neither is
value.

## Rules that must keep holding

1. **The equivalence principle is the security boundary.** Every nondeterministic
   entry point runs `gl.vm.run_nondet_unsafe` with a validator that re-runs the
   same work itself and compares the payout-controlling fields
   (evidence SHA-256, bundle digest, decision, per-criterion bits and credits,
   score percent, reason code, claim-tag state, sources-disagree flag). Do not
   narrow the equivalence set, and do not treat a shape check as consensus.
2. **Never persist what a validator did not verify.** No model prose belongs in
   contract state. The verdict is a closed set derived by deterministic
   contract code from verified fields.
3. **No unauthenticated caller may create global state about another
   address.** Per-address maps are keyed by the caller only. The registry's
   owner-only, set-once `set_source_contract` writes configuration, not a
   per-user record.
4. **No state transition moves value.** `withdraw_reward`, `withdraw_refund` and
   `withdraw_bond` are the only outbound transfer paths, each authorised
   against a recorded recipient and each runnable once.
5. **The interface may only offer actions the contract accepts.** The offered
   actions come from one pure function, `frontend/src/lib/statusActions.ts`,
   whose vocabulary is checked against the status constants parsed out of
   `contracts/content_bounty.py`. Do not re-implement contract rules in the
   interface.
6. **Deadlines come from `gl.message_raw["datetime"]`**, never from a
   caller's clock.
7. **Documentation and the interface must not claim more than the tests and
   the live runs prove.** Label staged or simulated data as such.

## Commands

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
npm ci && npm ci --prefix frontend

npm run lint:contract        # fast AST gate, 3 checks
npm run check:contract       # lint + SDK validation (downloads a 216 MB bundle the first time)
npm run check:contract:registry
npm run test:contract        # Direct Mode bounty tests (229)
npm run test:contract:registry  # Direct Mode registry tests (54)
npm run test:evidence
npm run test:network
npm run test:lifecycle
npm run test:hosting
npm run test:tooling
npm --prefix frontend test   # vitest (232)
npm run build:frontend       # vue-tsc -b && vite build
npm run verify:frontend-bundle
npm run verify:deployment
npm run export:index
```

`npm run check:contract` downloads `genvm-universal.tar.xz` (216 630 904 bytes)
from the `genlayerlabs/genvm` v0.2.16 release. The newer asset name
`genvm-runners-all.tar.xz` 404s for v0.2.16 and is tried first. Use the
linter's own `genvm-lint download --version v0.2.16` to populate its cache;
never hand-seed a cache.

## Live runs

`scripts/live-v3.mjs` drives the live proof (`prepare`, `run`, `report`). It
reads one throwaway key per role from `.secrets/` (gitignored) and never writes
key material to disk or prints a key. The older
`scripts/live-studionet-milestone.mjs` reads its keys from the environment; do
not mix the two.

Two operational rules learned the hard way:

* A finalized receipt does **not** guarantee that the next transaction is
  executed against the state that includes it. Confirm the finalized read
  state shows the expected change before sending a dependent transaction.
* Pin reads with `transactionHashVariant: 'finalized'`. The default
  `latest-nonfinal` variant can observe a torn snapshot.

Evidence sources must be published at **commit-pinned** raw URLs
(`raw.githubusercontent.com/unifyWeb3/contentbounty/<sha>/docs/proofs/…`).
The branch-pinned form is CDN-cached and served a stale revision.

## Layout

```text
contracts/content_bounty.py     the escrow and dispute contract (the only value path)
contracts/content_registry.py   the read-only index over one bounty contract
frontend/                        Vue 3 + Vite product, injected wallet only
scripts/                         deploy, live proof, export, bundle and byte-identity checks
tests/direct/                    Direct Mode bounty contract tests
tests/direct-registry/           Direct Mode registry contract tests
tests/js/                        lifecycle, proof, network, tooling and recovery tests
tests/unit/                      evidence preparation tests
docs/                            specification, milestone evidence, proofs
state/                           baseline audit, milestone plan, design, decision log
submission/                      the Changes & Improvements text
hosting/live-evidence/           public canonical evidence Worker (historical v2.1.1)
```

`state/MEMORY.md` is the decision log. Read it first when resuming work.
