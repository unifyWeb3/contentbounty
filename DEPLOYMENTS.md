---
title: "ContentBounty v3.0 — deployments"
description: "Every Milestone-2 deployment: network, chain id, RPC, explorer, contract address, deployment transaction, source digest and the byte-identity proof."
last_updated: "2026-12-02"
---

# Deployments

ContentBounty v3.0 ships as **two contracts**:

| Contract | File | Role |
|---|---|---|
| `ContentBounty` | `contracts/content_bounty.py` | Holds every escrow, every submission, every dispute round and the reputation ledger. The only contract that can move value. |
| `ContentRegistry` | `contracts/content_registry.py` | A read-only index. Points at one bounty contract, resolves finalized state for third parties, and keeps per-caller subscriptions. Holds no value, emits no events and has no nondeterministic entry point. |

The same two source files are deployed to **both** Studio networks. The deployed
contract code is **byte-identical** to the repository file on each network; the
proof is re-read from the chain with `gen_getContractCode` and compared by
SHA-256, not trusted from the deploy script's own summary.

> **Studionet state is temporary and its GEN is faucet-simulated.** These are
> working demonstrations, not funded production deployments. Neither the
> balances nor the state carry value.

---

## 1. Primary network — Studionet

| | |
|---|---|
| Chain id | **61999** |
| RPC | `https://studio.genlayer.com/api` |
| Explorer | `https://explorer-studio.genlayer.com` |
| Explorer API | `https://explorer-studio.genlayer.com/api/transactions/<tx-hash>` |
| SDK selector | `studionet` |

### Bounty contract

| | |
|---|---|
| Address | `0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6` |
| Deployer | `0xcc8Ac54d9d5E18B06a6c7d59538c53c318Ee70F4` |
| Deployment tx | `0x279c93d408be3f00d6d0b65a791beba302da8933cbe394e2d03b67c4c8568656` |
| Source commit | `412fdd82149ebfda967338d5d58c8c73c21eac3f` |
| Source SHA-256 | `d1d9a748649a7cb966fbe377f58baf16b1ab05e64b16fa879d4fdc32928e8a05` |
| Deployed SHA-256 | `d1d9a748649a7cb966fbe377f58baf16b1ab05e64b16fa879d4fdc32928e8a05` |
| Byte-identical | **yes** |
| Explorer link | <https://explorer-studio.genlayer.com/address/0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6> |

### Registry contract (v1.1)

| | |
|---|---|
| Address | `0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE` |
| Deployer | `0xcc8Ac54d9d5E18B06a6c7d59538c53c318Ee70F4` |
| Deployment tx | `0xc5a5891cdf91fcd8f8336b74778154664aab40a7b0b9daa64258c6c57ff05eea` |
| Source commit | `bbcaf0b4f0824620fc3a513831360ffa2a30c785` |
| Source SHA-256 | `0e557f377958496cc4421bcdfdbe245ddeaa28fbb143946a8a109b36d7fe43f4` |
| Deployed SHA-256 | `0e557f377958496cc4421bcdfdbe245ddeaa28fbb143946a8a109b36d7fe43f4` |
| Byte-identical | **yes** |
| Registry version | `content-bounty-registry-v1.1` |
| Explorer link | <https://explorer-studio.genlayer.com/address/0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE> |

### Registry configuration

The registry's source pointer is immutable and can only be set once, by the
deployer. This is the transaction that set it:

| | |
|---|---|
| Tx | `0x22f223d70473c43ec211099e635ee3d92ac0ebbf96a0fa66f2d0da5a029def9d` |
| Method | `set_source_contract` |
| Source | `0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6` |
| Configured at | `1796188001` (chain timestamp) |
| Explorer link | <https://explorer-studio.genlayer.com/tx/0x22f223d70473c43ec211099e635ee3d92ac0ebbf96a0fa66f2d0da5a029def9d> |

---

## 2. Fallback network — Studio-dev

| | |
|---|---|
| Chain id | **61997** |
| RPC | `https://studio-dev.genlayer.com/api` |
| Explorer | `https://explorer-studio-dev.genlayer.com` |
| SDK selector | `studioDevnet` |

### Bounty contract

| | |
|---|---|
| Address | `0xcE3cc1e115d04FD1E94c4f212d5d96266FF87cDb` |
| Deployer | `0xcc8Ac54d9d5E18B06a6c7d59538c53c318Ee70F4` |
| Deployment tx | `0xddfae24553e78589b78dfc8ba47a4629a2b31212764f9156bc62ee57d320eea9` |
| Source commit | `dba1137bf34f6d8d9ad1f263c2d0bfe1ed49643d` |
| Source SHA-256 | `d1d9a748649a7cb966fbe377f58baf16b1ab05e64b16fa879d4fdc32928e8a05` |
| Deployed SHA-256 | `d1d9a748649a7cb966fbe377f58baf16b1ab05e64b16fa879d4fdc32928e8a05` |
| Byte-identical | **yes** |
| Explorer link | <https://explorer-studio-dev.genlayer.com/address/0xcE3cc1e115d04FD1E94c4f212d5d96266FF87cDb> |

The source digest is **identical** to Studionet's: the same bytes of
`contracts/content_bounty.py` were deployed to both networks.

### Registry contract (v1.1)

| | |
|---|---|
| Address | `0x6C9d588ad57654c427752EC6476f9e052E8c81E1` |
| Deployer | `0xcc8Ac54d9d5E18B06a6c7d59538c53c318Ee70F4` |
| Deployment tx | `0xa3780dc20441fbfcff0deb1fad5e6caeb846cdff0d676f2360899e0f7e51eb3e` |
| Source commit | `bbcaf0b4f0824620fc3a513831360ffa2a30c785` |
| Source SHA-256 | `0e557f377958496cc4421bcdfdbe245ddeaa28fbb143946a8a109b36d7fe43f4` |
| Deployed SHA-256 | `0e557f377958496cc4421bcdfdbe245ddeaa28fbb143946a8a109b36d7fe43f4` |
| Byte-identical | **yes** |
| Registry version | `content-bounty-registry-v1.1` |
| Explorer link | <https://explorer-studio-dev.genlayer.com/address/0x6C9d588ad57654c427752EC6476f9e052E8c81E1> |

### Registry configuration

| | |
|---|---|
| Tx | `0x4289a613bedd2fac310da4b66c3ec3c6487ed99a0f5c89b26748b458e2529628` |
| Method | `set_source_contract` |
| Source | `0xcE3cc1e115d04FD1E94c4f212d5d96266FF87cDb` |
| Configured at | `1796188055` (chain timestamp) |
| Explorer link | <https://explorer-studio-dev.genlayer.com/tx/0x4289a613bedd2fac310da4b66c3ec3c6487ed99a0f5c89b26748b458e2529628> |

---

## 3. How byte-identity is verified

`scripts/verify_deployment.mjs` reads the deployed code back from the chain
with `gen_getContractCode` and hashes it, then hashes the repository file and
compares the two digests. It also reads the registry's `get_config` and
confirms the configured source is the bounty contract it was pointed at, and
attempts a registry resolution against the deployed pair: `OK` with bounty
`#0` on Studionet, and `SOURCE_UNAVAILABLE` / `BOUNTY_NOT_FOUND` on the empty
Studio-dev deployment (the graceful-degradation path).

```
node scripts/verify_deployment.mjs \
  --network studionet \
  --bounty 0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6 \
  --registry 0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE
```

Measured result on 2026-12-02:

```
allByteIdentical: true
bounty   0xA33F4C11...  deployed sha256 d1d9a748649a7cb9…  expected d1d9a748649a7cb9…  identical
registry 0xAB743236…  deployed sha256 0e557f377958496c…  expected 0e557f377958496c…  identical
registry.sourceContractMatchesBounty: true
```

The same command against Studio-dev reports `allByteIdentical: true` with the
same two digests.

The machine-readable deployment proofs are committed at:

| Proof | Deployment |
|---|---|
| `docs/proofs/deploy-bounty-studionet.json` | Bounty, Studionet |
| `docs/proofs/deploy-registry-studionet.json` | Registry v1.1, Studionet |
| `docs/proofs/deploy-bounty-studio-dev.json` | Bounty, Studio-dev |
| `docs/proofs/deploy-registry-studio-dev.json` | Registry v1.1, Studio-dev |

---

## 4. Superseded deployments

These addresses are **rejected** by `scripts/verify_frontend_bundle.mjs`. A
published bundle that contains any of them fails the build.

| Address | What it was | Why it was superseded |
|---|---|---|
| `0x12F6A5654fd0496951cd11976D2ebFa2cB4417Da` | v2.3 bounty on Studionet | The Milestone-1 contract, superseded by v3.0. The accepted v2.2 Bradbury deployment is unchanged. |
| `0x7F73e10059D0C669c2d2fe3FA716312587aC87c8` | v2.2 bounty on Bradbury | The accepted baseline, unchanged. |
| `0x0d997CF8E3E8b4b7166ED2e0713F7F6927Ba4c04` | v2.1.1 bounty | Historical. |
| `0x83d5fA3587b11D435c0E76CF5B9f067450E5B762` | Registry, first Milestone-2 attempt | Predates the address-conversion fix: a calldata-decoded `Address` is not an `Address` instance on the live runtime, so storing it into an `Address`-typed field failed with VM error `Exit code 1`. |
| `0x50aF8eFCBc57d432EE43509763c9e5bDD48807d7` | Registry v1.0, Studionet | Predates the bounds fix: a source contract that rejects a request aborts the whole registry execution, and the revert is **not** catchable by the registry's `try/except`. The registry now answers missing ids from the source's count views. |
| `0xA6F070bB675E43ee69C10A70aCa772eF47AcE835` | Registry v1.0, Studio-dev | Same bounds defect. |
| `0xe850c99F…`, `0x32116Efa…` | Disposable probes | Deployed while investigating the live-runtime address representation. |

---

## 5. Live proof deployments

The full lifecycle proof runs against the **Studionet** pair. Its evidence is
committed under `docs/proofs/`:

| Artefact | Contents |
|---|---|
| `docs/proofs/live-v3-manifest.json` | The prepared scenarios: 7 bounties, their rubrics, policies, claim tags and the evidence files. |
| `docs/proofs/live-v3-state.json` | The live run: 74 transactions with their hashes, receipts, scenario outcomes and the final read snapshot. |
| `docs/proofs/index-studionet.json` | The exported index: 7 bounties, 6 submissions, 8 disputes, 3 reputation entries, each cross-referenced with its finalized receipt. |
| `docs/proofs/index-studio-dev.json` | The exported index for the fallback deployment (no bounties posted there). |
| `docs/proofs/evidence/*.md` | The published evidence the validators actually read, one file per statement. |

Evidence URLs are **commit-pinned**: the contract fetches
`https://raw.githubusercontent.com/unifyWeb3/contentbounty/<sha>/docs/proofs/evidence/<file>`.
A commit that is not on `origin` returns 404 and the submission is refused by
the contract, so the evidence commit must be pushed before the run starts.

The export was regenerated from finalized chain state with:

```
node scripts/export_index.mjs --network studionet \
  --bounty 0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6 \
  --registry 0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE \
  --explorer https://explorer-studio.genlayer.com \
  --out docs/proofs/index-studionet.json
```

---

## 6. Networks considered and rejected

| Network | Chain id | Result | Evidence |
|---|---|---|---|
| **Studionet** | 61999 | **Primary.** `gen_*` and `sim_*` answer; contracts deploy and finalize. | `docs/proofs/deploy-bounty-studionet.json` |
| **Studio-dev** | 61997 | **Fallback.** Same behaviour, byte-identical deployments. | `docs/proofs/deploy-bounty-studio-dev.json` |
| Bradbury | 4221 | The SDK's public RPC answers `eth_chainId` but does not implement `gen_*` or `sim_*`. It is an EVM endpoint, so a GenLayer Intelligent Contract cannot be deployed through it. | `research.md` |
| Asimov | — | The public RPC did not answer from this environment. | `research.md` |

The SDK's own explorer default, `https://genlayer-explorer.vercel.app`,
returned 503 during this milestone; the working Studio explorers are the ones
listed above.

---

## 7. Frontend configuration

The published frontend is built from `frontend/.env.production`:

```
VITE_GENLAYER_NETWORK=studionet
VITE_CONTRACT_ADDRESS=0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6
VITE_REGISTRY_ADDRESS=0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE
```

`npm run verify:frontend-bundle` scans the built bundle and fails if it
contains any of the nine forbidden addresses or if either authoritative
address is absent.

---

## 8. Deploying it yourself

`deploy.mjs` refuses to deploy a dirty contract source unless
`ALLOW_DIRTY_DEPLOY=1` is set, because the deployment proof records the
source commit and digest — a dirty tree would make that proof a lie. The
deployer key is read from `.secrets/` (gitignored) and is never printed or
written to a proof file.

```
GENLAYER_NETWORK=studionet \
GENLAYER_DEPLOY_MODE=studio-simulated \
GENLAYER_DEPLOYER_PRIVATE_KEY="$(cat .secrets/deployer.key)" \
GENLAYER_EXPLORER=https://explorer-studio.genlayer.com \
node deploy.mjs --contract contracts/content_registry.py \
  --proof docs/proofs/deploy-registry-studionet.json
```

A registry can only be configured once, by its owner:

```
node scripts/configure_registry.mjs \
  --network studionet \
  --registry 0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE \
  --bounty 0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6
```
