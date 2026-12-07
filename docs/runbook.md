# Operator runbook (v3.0)

**Scope.** This is the operational procedure for the two contracts, the
frontend and the live proof in this repository. It assumes a Unix-like shell,
the repository at its project root, and the keys described in §2. Every command
is written to be copy-pasteable from that root.

Studionet state is temporary and its GEN is faucet-simulated. A successful run
proves mechanics, not the safety of money. Never use a valuable key for a
Studionet deployment.

---

## 1. Prerequisites

| Tool | Version used | Check |
|---|---|---|
| Node.js | 24.x | `node -v` |
| npm | 11.x | `npm -v` |
| Python | 3.14.x in this environment | `.venv/bin/python --version` |
| Git | any recent | `git --version` |
| Vercel CLI | only for deployment | `vercel --version` |

`requirements.txt` pins:

* `genlayer-py` at commit `a3dc35e0…`
* `genlayer-test` at commit `9c09578b…`
* `genvm-linter` at commit `fa4a4d45…`
* `requests`, `python-dotenv`, `eth-account`, `eth-utils`

`package.json` pins `genlayer-js` to exactly `2.2.0`. Do not float it; the
receipt name maps and the numeric status maps differ between 1.x and 2.x.

---

## 2. Keys and environment

### Files

The live harness reads one key per role from `.secrets/`:

```text
.secrets/deployer.key
.secrets/poster.key
.secrets/creator.key
.secrets/challenger.key
```

`.secrets/` is gitignored. The scripts never print a key and never write one to
a proof file. The keys are throwaway test keys; do not reuse them anywhere.

### Environment variables

| Variable | Used by | Meaning |
|---|---|---|
| `GENLAYER_NETWORK` | `deploy.mjs`, `live-v3.mjs` | `studionet`, `studioDevnet` or `testnetBradbury`. |
| `GENLAYER_DEPLOY_MODE` | `deploy.mjs` | `studio-simulated` for Studionet/Studio-dev, `persistent` otherwise. |
| `GENLAYER_DEPLOYER_PRIVATE_KEY` | `deploy.mjs` | `0x` + 64 hex. |
| `GENLAYER_EXPLORER` | `deploy.mjs` | Explorer base URL recorded in the proof. |
| `ALLOW_DIRTY_DEPLOY` | `deploy.mjs` | `1` allows a dirty contract source and records the exception. |
| `GENVM_VERSION` | `check:contract*` | `v0.2.16`. |
| `GENVM_REPO` | `check_contract.sh` | `genlayerlabs/genvm`. |
| `GENVM_SOURCE_MODE` | `check_contract.sh` | `release`. |
| `GENVM_PY_STD_SOURCE` | direct tests in CI | Path to `.genvm/runners/genlayer-py-std`. |
| `VITE_GENLAYER_NETWORK` | frontend build | Network selector. |
| `VITE_CONTRACT_ADDRESS` | frontend build | Bounty address. |
| `VITE_REGISTRY_ADDRESS` | frontend build | Registry address. |

The live harness (`scripts/live-v3.mjs`) reads keys from `.secrets/`; the older
`scripts/live-studionet-milestone.mjs` reads
`GENLAYER_DEPLOYER_PRIVATE_KEY`, `GENLAYER_CREATOR_PRIVATE_KEY` and
`GENLAYER_CHALLENGER_PRIVATE_KEY` from the environment. Do not mix them.

---

## 3. Install and baseline

```bash
git clone https://github.com/unifyWeb3/contentbounty.git
cd contentbounty
git checkout v2                 # the milestone tag, once published

python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
npm ci
npm ci --prefix frontend
```

Check the contract headers before anything else:

```bash
head -2 contracts/content_bounty.py
head -2 contracts/content_registry.py
```

Both must carry exactly:

```text
# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }
```

`scripts/lint:contract` and the direct tests fail if the header drifts.

---

## 4. Static checks and tests

Run the fast gates first:

```bash
npm run lint:contract
npm run test:contract
npm run test:contract:registry
npm run test:evidence
```

The semantic check downloads a 216 MB runner bundle on first use:

```bash
npm run check:contract
npm run check:contract:registry
```

If the download fails, populate the linter cache with its own command; do not
hand-seed a cache:

```bash
.venv/bin/genvm-lint download --version v0.2.16
```

Then the JavaScript and frontend suites:

```bash
npm run test:network
npm run test:lifecycle
npm run test:hosting
npm run test:tooling
npm --prefix frontend test
npm run build:frontend
npm run verify:frontend-bundle
```

The full expected state is 691 tests passing, 0 failed, 0 skipped: 229 bounty
direct, 54 registry, 3 evidence, 173 JS, 232 frontend. The counts are the
measured state of `v2`; a later change must update the number in the same
commit, not leave a stale claim.

---

## 5. Deploy a contract

A deployment proof records the source commit and digest. The script refuses a
dirty **contract source** unless `ALLOW_DIRTY_DEPLOY=1` is set explicitly.

```bash
GENLAYER_NETWORK=studionet \
GENLAYER_DEPLOY_MODE=studio-simulated \
GENLAYER_DEPLOYER_PRIVATE_KEY="$(cat .secrets/deployer.key)" \
GENLAYER_EXPLORER=https://explorer-studio.genlayer.com \
node deploy.mjs \
  --contract contracts/content_bounty.py \
  --proof docs/proofs/deploy-bounty-studionet.json
```

The command prints the address, transaction hash, receipt classification and
the `VITE_*` line to record. It waits for `FINALIZED` and verifies
`gen_getContractCode` against the source digest before it writes the proof.

Registry:

```bash
GENLAYER_NETWORK=studionet \
GENLAYER_DEPLOY_MODE=studio-simulated \
GENLAYER_DEPLOYER_PRIVATE_KEY="$(cat .secrets/deployer.key)" \
GENLAYER_EXPLORER=https://explorer-studio.genlayer.com \
node deploy.mjs \
  --contract contracts/content_registry.py \
  --proof docs/proofs/deploy-registry-studionet.json
```

### Configure the registry

The registry's source pointer is **set-once** and owner-only. Read the
deployed bounty address from the bounty proof, not from memory:

```bash
node scripts/configure_registry.mjs \
  --network studionet \
  --registry 0x<registry> \
  --bounty 0x<bounty>
```

The script reads the registry's `get_config` first and refuses if the source is
already configured. A wrong pointer cannot be corrected; redeploy the registry
if it is wrong.

### Verify byte identity and wiring

```bash
node scripts/verify_deployment.mjs \
  --network studionet \
  --bounty 0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6 \
  --registry 0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE
```

Expected:

```text
allByteIdentical: true
bounty   … identical
registry … identical
registry.sourceContractMatchesBounty: true
```

The same command with `--network studioDevnet` and the Studio-dev pair must
report the same digests.

---

## 6. Publish evidence and run the live proof

The live harness has three stages:

```bash
node scripts/live-v3.mjs prepare   # write evidence files + manifest
node scripts/live-v3.mjs run       # execute or resume the scenarios
node scripts/live-v3.mjs report    # re-read finalized state and summarise
```

### Prepare

`prepare` writes:

* `docs/proofs/live-v3-manifest.json` — bounties, rubrics, policies, claim tags,
  evidence filenames and file digests;
* `docs/proofs/evidence/*.md` — the files the contract will fetch.

The manifest records the **current commit**. Evidence URLs are commit-pinned:

```text
https://raw.githubusercontent.com/unifyWeb3/contentbounty/<sha>/docs/proofs/evidence/<file>
```

A commit that is not on `origin` returns 404. Therefore:

```bash
node scripts/live-v3.mjs prepare
git add docs/proofs/live-v3-manifest.json docs/proofs/evidence
git commit -m "chore(live): publish the evidence files for the v3 run"
git push origin milestone-v2
```

Only then run the harness. The harness checks that the evidence directory and
manifest are clean before `run` and refuses otherwise.

### Run

```bash
node scripts/live-v3.mjs run
```

The run is **resumable**. State is written to
`docs/proofs/live-v3-state.json` after every transaction. If the process is
interrupted, rerun `run`; it skips scenarios already recorded and continues.
Never delete that file to “start clean” unless you intend to discard the
evidence and pay for a new run.

The harness uses four roles:

| Role | Key file | Purpose |
|---|---|---|
| `deployer` | `.secrets/deployer.key` | Deploys and configures the registry. |
| `poster` | `.secrets/poster.key` | Posts bounties and funds escrow. |
| `creator` | `.secrets/creator.key` | Submits evidence and claims rewards. |
| `challenger` | `.secrets/challenger.key` | Opens disputes and pays bonds. |

### Report

```bash
node scripts/live-v3.mjs report
```

`report` re-reads the finalized state and prints the scenario summary, the
counts, the escrow accounting and the reputation ledger. It does not mutate
state.

### What a complete run proves

A complete run contains 74 transaction records: 62 finalized successfully and
12 finalized with `FINISHED_WITH_ERROR`. Of the 12 errors, 10 are deliberate
adversarial refusals (five checks, each run twice) and 2 are evidence-publication
retries that succeeded on the second attempt. The harness scenarios are approve,
reject, partial, three dispute ladders, expiry, registry subscription and the
five adversarial checks. A missing receipt on one review transaction does not
mean it failed: re-read the transaction from the chain before re-sending, and
do not present a partial run as complete.

---

## 7. Export the index

```bash
node scripts/export_index.mjs \
  --network studionet \
  --bounty 0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6 \
  --registry 0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE \
  --explorer https://explorer-studio.genlayer.com \
  --out docs/proofs/index-studionet.json
```

The exporter reads finalized state, attaches transaction provenance only when
`liveState.network === network`, and runs `assertNoSecrets` before writing. A
fallback index with no activity is valid; it records
`live_run_matches_network: false`.

For Studio-dev:

```bash
node scripts/export_index.mjs \
  --network studioDevnet \
  --bounty 0xcE3cc1e115d04FD1E94c4f212d5d96266FF87cDb \
  --registry 0x6C9d588ad57654c427752EC6476f9e052E8c81E1 \
  --explorer https://explorer-studio-dev.genlayer.com \
  --out docs/proofs/index-studio-dev.json
```

---

## 8. Build and publish the frontend

The production build reads `frontend/.env.production`:

```text
VITE_GENLAYER_NETWORK=studionet
VITE_CONTRACT_ADDRESS=0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6
VITE_REGISTRY_ADDRESS=0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE
```

Build and check the bundle:

```bash
npm run build:frontend
npm run verify:frontend-bundle
```

The verifier fails if any of the nine superseded addresses appears, or if
either current address is missing. It reads the built `frontend/dist`, not the
source.

### Vercel

The repository has no `vercel.json`; configure the project with:

| Setting | Value |
|---|---|
| Root directory | `frontend` |
| Framework | Vite |
| Build command | `npm run build` |
| Output directory | `dist` |
| Install command | `npm ci` |

Set the three `VITE_*` variables in the project's Production environment, then
deploy the **final commit** of `milestone-v2`:

```bash
cd frontend
vercel --prod
```

After the deployment is READY, fetch the public URL from outside the session
and complete the read and write flow against the new contract. A dashboard
“Ready” badge is not evidence that the app works.

---

## 9. Recovery

### RPC flakiness

Studio RPC calls can hang and then fail. The repository ships
`scripts/resilient-fetch.mjs`, which:

* pins DNS to `ipv4first`;
* strips the caller's abort signal;
* gives each attempt its own `AbortSignal.timeout(attemptTimeoutMs)`;
* retries within 45 s / 20 attempts.

It must be **called**, not merely imported:

```js
import { installResilientFetch } from './resilient-fetch.mjs'
installResilientFetch()
```

If a read times out, retry; do not conclude the contract is broken from one
failed `gen_call`.

### A finalized receipt but stale state

A finalized receipt does not guarantee the next transaction executes against
state that includes it. Before a dependent write, poll the relevant finalized
read until the expected value appears. Reads in the frontend, the exporter and
the harness all use `transactionHashVariant: 'finalized'`; the default
`latest-nonfinal` can observe a torn snapshot.

### A live run stops mid-scenario

Rerun `node scripts/live-v3.mjs run`. State is on disk. If a transaction was
sent but not recorded, the harness's recovery code inspects the chain before
re-sending; do not manually replay a write without reading the state first.

### A deployment is wrong

There is no upgrade path. Deploy a new contract, record it in
`DEPLOYMENTS.md`, update `frontend/.env.production`, rebuild, re-run
`verify:frontend-bundle`, and redeploy the frontend. A registry is set-once;
if its pointer is wrong, deploy a new registry.

### Evidence 404s

The contract refuses a submission whose evidence URL is not reachable. Check
that the evidence commit is pushed:

```bash
git ls-remote origin <sha>
curl -I https://raw.githubusercontent.com/unifyWeb3/contentbounty/<sha>/docs/proofs/evidence/<file>
```

A branch-pinned URL is CDN-cached and can serve a stale revision; always pin the
commit.

---

## 10. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `GENLAYER_NETWORK is required` | env var missing | Set `studionet` or `studioDevnet`. |
| `GENLAYER_DEPLOY_MODE is required` | env var missing | Set `studio-simulated` for Studio. |
| `Refusing to deploy a dirty contract source` | uncommitted contract edit | Commit it, or set `ALLOW_DIRTY_DEPLOY=1` and record why. |
| `fetch failed` / `UND_ERR_CONNECT_TIMEOUT` | IPv6 RPC path / transient RPC | Use `installResilientFetch()`; retry. |
| `Incorrect dispute bond` | stale or rounded bond | Read `get_dispute_bond` immediately before sending. |
| `CLAIM_TAG_MISSING: required claim tag is absent` | evidence lacks the tag or the wrong creator/bounty tag | Regenerate with `get_claim_tag`; the tag is per bounty and creator. |
| `Evidence failed submission validation: FETCH_FAILED` | URL is not public or the commit is not pushed | Publish at a commit-pinned raw URL and push it. |
| `Evidence failed submission validation: DIGEST_MISMATCH` | source changed between commit and evaluation | Re-publish immutable content; the digest is binding. |
| `SOURCE_UNAVAILABLE` / `CALL_FAILED` | registry points at a missing or wrong contract | Read `get_config`; compare to `DEPLOYMENTS.md`. |
| `Execution result: FINISHED_WITH_ERROR` / `Exit code 1` | a VM-level failure, often an address representation or a revert | Read the receipt and the contract assertion; do not retry blindly. |
| `verify:frontend-bundle` fails | stale contract address in the env or source | Update `frontend/.env.production`; rebuild; rerun. |
| A read returns an old value | `latest-nonfinal` or a torn snapshot | Pin `transactionHashVariant: 'finalized'` and poll. |
| `gen_getContractCode` 404 | wrong network or wrong address | Check chain id and the deployment proof. |
| Vercel build succeeds but the app points at the old contract | env vars set at the wrong scope | Set `VITE_*` in Production, redeploy from the final commit. |

---

## 11. What not to do

* Do not deploy a contract from a dirty source without recording the exception.
* Do not reuse a Studionet key on a value-bearing network.
* Do not delete `docs/proofs/live-v3-state.json` to force a re-run.
* Do not edit a deployed contract's source and call the deployment proof valid;
  re-read `gen_getContractCode` and compare the digest.
* Do not treat a registry read as authoritative when the bounty contract is
  available; the registry is an index.
* Do not claim a live run is complete from a dashboard badge. Read the state
  file and the finalized receipts.

---

## 12. Related documents

* [Deployments](../DEPLOYMENTS.md) — every address, transaction and digest.
* [API reference](api.md) — SDK calls and error strings.
* [Protocol reference](protocol.md) — method preconditions.
* [Threat model](threat-model.md) — what the checks do and do not prove.
* [Milestone 2 evidence](MILESTONE-2.md) — the measured run.
