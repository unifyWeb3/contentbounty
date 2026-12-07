# ContentBounty

**Escrow for work that can prove itself.**

ContentBounty is a marketplace for creative work on the GenLayer network. A
poster defines an ordered rubric and escrows a GEN reward. A creator submits
public evidence. GenLayer validators evaluate every required criterion,
while deterministic contract logic controls the verdict and settlement.

This is not an off-chain review dashboard. The contract records the bounty,
evidence commitment, submission lifecycle, consensus result, challenge state,
and deterministic settlement. An evaluation can approve a provisional result,
but only the explicit `claim_reward` path records the creator reward after
the dispute window, and only the explicit `withdraw_reward` path releases it.

[![Live app (v3.0, Studionet)](https://img.shields.io/badge/live-v3.0-studionet-0A33F4C)](https://contentbounty.vercel.app)
[![CI](https://github.com/unifyWeb3/contentbounty/actions/workflows/ci.yml/badge.svg)](https://github.com/unifyWeb3/contentbounty/actions/workflows/ci.yml)
[![GenLayer](https://img.shields.io/badge/GenLayer-Intelligent%20Contract-6d5dfc)](https://docs.genlayer.com/)
[![Vue 3](https://img.shields.io/badge/Vue-3-42b883)](https://vuejs.org/)
[![Python 3.12](https://img.shields.io/badge/Python-3.12-3776ab)](https://www.python.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## What changed in v3.0 (this milestone)

Baseline for the comparison: tag `milestone-1` (the v2.3 submission that
scored **800 points** on the GenLayer Portal, Studionet
`0x12F6A5654fd0496951cd11976D2ebFa2cB4417Da`).
Full evidence: [`docs/MILESTONE-2.md`](docs/MILESTONE-2.md).
Measured delta: [`benchmark.md`](benchmark.md).

| Change | What it means |
|---|---|
| **A second contract** | `contracts/content_registry.py` reads a configured bounty contract through `gl.get_contract_at(...).view(state=StorageType.LATEST_FINAL)` and keeps per-caller subscriptions. It holds no value, emits no events and has no nondeterministic entry point — it is an index, not a custodian. The GenLayer cross-contract capability is now actually used. |
| **Weighted rubric** | Criterion entries carry a `weight` (1–10) and a `kind` (`BINARY` or `PARTIAL`). The score is a deterministic weighted percentage computed by contract code, not by the model. |
| **Partial credit** | The poster declares `min_score_percent` and whether partial payout is allowed. The payout is `reward * score_percent // 100` and the remainder is refunded through the normal path. |
| **A three-round dispute ladder** | `challenge_submission` → `appeal_dispute` → `escalate_dispute`. Each round is independently adjudicated by consensus and has its own bond, deadline, outcome vocabulary and bond disposition. Only the loser of a round may open the next one. A round-1 challenge that is upheld flips an approval into a rejection; an upheld appeal restores it. |
| **A closed verdict set of 18 codes** | Including `PARTIAL_CREDIT`, `APPEAL_UPHELD`, `ESCALATION_UPHELD`, `SOURCES_DISAGREE`, `RUBRIC_MISMATCH`, `DEADLINE_ELAPSED`, `BOND_TIMEOUT`. Still no model prose anywhere in state. |
| **On-chain reputation** | Per-address counters and a derived score and tier, written **only** by contract code as a consequence of a consensus outcome. A caller cannot write another address's reputation, and reputation never influences payout. |
| **Pause and a circuit breaker** | The poster can pause and resume a bounty before any evaluation, and a global cap on concurrently open disputes rejects new disputes deterministically. |
| **Multi-source evidence** | `submit_content` accepts 1–3 HTTPS sources. Each is rendered, hashed and required to carry the claim tag; a bundle digest binds them, so an adversary has to change every source. |
| **An exported JSON index** | `scripts/export_index.mjs` exports every bounty, submission, source, verdict, dispute round, reputation entry and escrow class from finalized chain state, cross-referenced with the node's finalized receipts, and refuses to write anything that looks like key material. |
| **A deployment verifier** | `scripts/verify_deployment.mjs` re-reads the deployed code with `gen_getContractCode` and proves it is byte-identical to the repository file, then proves the registry wiring. |
| **Hardened RPC transport** | DNS pinned to IPv4 (the sandbox reaches the internet over IPv4 only), transport failures retried with backoff, and an attempt budget that leaves room for a second attempt when the first one hangs. |

## Live deployment (current v3.0)

Two contracts, deployed to **two** networks, all four deployments
**byte-identical** to the repository files. Full record:
[`DEPLOYMENTS.md`](DEPLOYMENTS.md).

| | Studionet (primary) | Studio-dev (fallback) |
|---|---|---|
| Chain id | 61999 | 61997 |
| RPC | `https://studio.genlayer.com/api` | `https://studio-dev.genlayer.com/api` |
| Bounty contract | [`0xA33F4C11...Ac2C7a6`](https://explorer-studio.genlayer.com/address/0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6) | [`0xcE3cc1e1...F87cDb`](https://explorer-studio-dev.genlayer.com/address/0xcE3cc1e115d04FD1E94c4f212d5d96266FF87cDb) |
| Registry contract | [`0xAB743236...bdc3FE`](https://explorer-studio.genlayer.com/address/0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE) | [`0x6C9d588a...c81E1`](https://explorer-studio-dev.genlayer.com/address/0x6C9d588ad57654c427752EC6476f9e052E8c81E1) |

| Source | SHA-256 | Bytes |
|---|---|---|
| `contracts/content_bounty.py` | `d1d9a748649a7cb966fbe377f58baf16b1ab05e64b16fa879d4fdc32928e8a05` | 131 922 |
| `contracts/content_registry.py` | `0e557f377958496cc4421bcdfdbe245ddeaa28fbb143946a8a109b36d7fe43f4` | 23 203 |

The deployed bytes were read back with `gen_getContractCode` and compared with
the repository files by SHA-256. The bounty digest is **the same on both
networks** — the same bytes were deployed twice.

Read this honestly before you use it:

* **Studionet state is temporary.** The official GenLayer network reference
  lists Studionet as a hosted development environment whose state resets are
  expected. These deployments are proof of work, not a permanent home.
* **GEN on Studionet and Studio-dev is faucet-simulated and is worth nothing.**
  `sim_fundAccount` mints the balances. The live proof shows that value moves
  through the escrow and back out through the withdrawal path; it does not
  show money.
* **The accepted v2.2 deployment is still live on Bradbury** at
  `0x7F73e10059D0C669c2d2fe3FA716312587aC87c8` (chain 4221, persistent), and
  it is unchanged.

| Surface | Link |
|---|---|
| Current v3.0 bounty contract (Studionet) | [`0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6`](https://explorer-studio.genlayer.com/address/0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6) |
| Current v3.0 registry contract (Studionet) | [`0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE`](https://explorer-studio.genlayer.com/address/0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE) |
| Milestone-2 evidence | [docs/MILESTONE-2.md](docs/MILESTONE-2.md) |
| Deployment record | [DEPLOYMENTS.md](DEPLOYMENTS.md) |
| Accepted v2.2 contract (Bradbury, persistent) | [`0x7F73e10059D0C669c2d2fe3FA716312587aC87c8`](https://explorer-bradbury.genlayer.com/address/0x7F73e10059D0C669c2d2fe3FA716312587aC87c8) |
| v2.2 deployment transaction | [`0x7b5ef343...8532`](https://explorer-bradbury.genlayer.com/tx/0x7b5ef343bffa78cc0f735ce0c7e41488b288a9bbe4c72d417a36f70349f18532) |
| v2.2 deployment proof | [Bradbury v2.2 proof](docs/proofs/bradbury-v22-deployment-proof.json) |
| Source | https://github.com/unifyWeb3/contentbounty |
| Historical v2.3 contract (archived) | [`0x12F6A5654fd0496951cd11976D2ebFa2cB4417Da`](https://explorer-studio.genlayer.com/address/0x12F6A5654fd0496951cd11976D2ebFa2cB4417Da) |
| Historical v2.1.1 contract (archived) | [`0x0d997CF8E3E8b4b7166ED2e0713F7F6927Ba4c04`](https://explorer-bradbury.genlayer.com/address/0x0d997CF8E3E8b4b7166ED2e0713F7F6927Ba4c04) |
| Historical proof | [Bradbury proof v1](docs/proofs/bradbury-persistent-proof-v1.json) |
| X walkthrough | [Watch on X](https://x.com/i/status/2087119821921993214) |
| YouTube demo | [Watch on YouTube](https://youtu.be/wv_5xmYamDU) |

## How it works

| Operation | What happens on GenLayer |
|---|---|
| `post_bounty(...)` | The poster funds a reward, defines deadlines and the dispute window, and commits an ordered rubric with its digest. |
| `submit_content(bounty_id, source_uris)` | Consensus renders 1–3 allowlisted HTTPS sources, normalizes them, checks the creator's claim tag, and stores their per-source SHA-256 commitments and a bundle digest. |
| `evaluate_submission(submission_id)` | A leader grades every weighted rubric criterion; validators independently repeat the evidence pipeline and compare each payout-controlling field. Approval becomes `APPROVED_PENDING` and a graded pass becomes `PARTIAL_PENDING`; no reward moves. |
| `challenge_submission(submission_id, reason_code, evidence_uri)` | A non-creator challenger opens round 1 with a fixed reason and the exact challenge bond inside the challenge window. |
| `appeal_dispute(...)` / `escalate_dispute(...)` | The loser of the previous round opens rounds 2 and 3 with the exact round bond, inside the appeal window. |
| `review_dispute(dispute_id)` | A consensus review proposes `UPHOLD`, `DISMISS`, or `INCONCLUSIVE` for one round; it never moves funds. |
| `finalize_dispute(dispute_id)` / `timeout_dispute(dispute_id)` | Deterministic logic applies a final proposal or closes an unreviewable round, and records who may withdraw the bond. |
| `claim_reward(submission_id)` | After the challenge deadline and with the ladder closed, the creator alone records the reward as withdrawable and the bounty becomes `FILLED`. **No value moves.** |
| `withdraw_reward(submission_id)` | The creator pulls the recorded reward. Exactly once, creator only. |
| `withdraw_refund(bounty_id)` | The poster pulls a recorded refund from a cancelled or expired bounty. Exactly once, poster only. |
| `withdraw_bond(dispute_id)` | The recorded bond recipient pulls the bond. Exactly once, recipient only. |
| Rejected result | The submission is terminal and remains unpaid. |
| Inconclusive result | Fetch, parser, or digest uncertainty can be retried without misclassifying the creator. |
| `cancel_bounty(...)` | The poster can record a refund for an untouched open bounty. The refund is pulled separately. |
| `expire_bounty(...)` | Anyone can record a refund after the evaluation deadline if no provisional winner or active challenge exists. |

Core equivalence rule:

```text
evidence SHA-256 + bundle digest + decision + per-criterion bits and credits
+ score percent + reason code + claim-tag state + sources-disagree flag
```

Feedback wording is not part of equivalence because no model wording is stored
at all. The verdict is a closed set derived by deterministic contract code.
The model never chooses the payment amount or recipient.

## GenLayer integrations

| Integration | Where it is used |
|---|---|
| Intelligent Contract on Studionet and Bradbury | Escrow, bounty state, submissions, consensus results, transfers, and refunds. |
| `gl.nondet.web.render` | Retrieves bounded public evidence during submission and evaluation. |
| `gl.nondet.exec_prompt` | Extracts observations and judges every ordered rubric criterion. |
| `gl.vm.run_nondet_unsafe` | Runs the leader result against an independent validator policy that re-renders the evidence and re-runs the judgment. |
| `emit_transfer` | Moves value only from `withdraw_reward`, `withdraw_refund` and `withdraw_bond`. No state transition emits a transfer. |
| `Keccak256` | Derives the domain-separated pre-submission claim tag; no ECDSA recovery primitive is assumed. |
| `gl.message_raw["datetime"]` | Supplies the authoritative transaction timestamp used for all deadlines. |
| GenLayer explorer | Provides public contract and transaction lifecycle evidence. |
| `genlayer-js` | Connects the Vue frontend to reads and externally signed wallet writes. |

## Verified deployments

**Current v3.0** (Studionet + Studio-dev, weighted rubric, three-round ladder,
registry):

| Surface | Details |
|---|---|
| Bounty contract | [`0xA33F4C11...Ac2C7a6`](https://explorer-studio.genlayer.com/address/0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6) Studionet 61999 and [`0xcE3cc1e1...F87cDb`](https://explorer-studio-dev.genlayer.com/address/0xcE3cc1e115d04FD1E94c4f212d5d96266FF87cDb) Studio-dev 61997 |
| Registry contract | [`0xAB743236...bdc3FE`](https://explorer-studio.genlayer.com/address/0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE) and [`0x6C9d588a...c81E1`](https://explorer-studio-dev.genlayer.com/address/0x6C9d588ad57654c427752EC6476f9e052E8c81E1) |
| Source | `contracts/content_bounty.py` sha256 `d1d9a748...e8a05` (131 922 bytes), `contracts/content_registry.py` sha256 `0e557f37...e43f4` (23 203 bytes), both `py-genlayer:1jb45...` |
| Byte identity | `gen_getContractCode` read back and compared with the repository files on **both** networks: **identical**, and the bounty digest is the same on both |
| Methods | bounty 40 (23 view / 17 write), registry 14 (11 view / 3 write), `genvm-lint check` |
| Tests | 229 + 54 direct-mode, 232 frontend, 173 JS — **691 total** |
| Live transactions | **74** across 9 harness scenarios (10 proven categories): 62 finalized successfully, 12 finalized with an error (10 adversarial refusals across 5 checks, 2 evidence retries) — all recorded in `docs/proofs/live-v3-state.json` |
| Milestone evidence | [docs/MILESTONE-2.md](docs/MILESTONE-2.md) |

**Accepted v2.2** (Bradbury, delayed settlement, `APPROVED_PENDING` + 48 h window).
This is the earlier accepted version and it is unchanged:

| Surface | Details |
|---|---|
| Contract | [`0x7F73e10059D0C669c2d2fe3FA716312587aC87c8`](https://explorer-bradbury.genlayer.com/address/0x7F73e10059D0C669c2d2fe3FA716312587aC87c8) Bradbury 4221 |
| Deployment tx | [`0x7b5ef343...8532`](https://explorer-bradbury.genlayer.com/tx/0x7b5ef343bffa78cc0f735ce0c7e41488b288a9bbe4c72d417a36f70349f18532) `FINALIZED/AGREE` |
| Source | commit `2e35764`, sha256 `b5e89cf0...33df36a` (minified 52 237 bytes) |
| Deployment proof | [Bradbury v2.2 proof](docs/proofs/bradbury-v22-deployment-proof.json) |

**Historical v2.1.1** (immediate settlement, no challenge window):

| Scenario | On-chain result | Evidence |
|---|---|---|
| Bounty `#0`, submission `#0` | `REJECTED`, `CRITERIA_NOT_MET` | [Evaluation transaction](https://explorer-bradbury.genlayer.com/tx/0xd3d6cafc07bbe23725fc742dab66e6d43d0b7c2ba36c7d19082cb7ad5657df33) |
| Bounty `#4`, submission `#2` | `INCONCLUSIVE`, `DIGEST_MISMATCH` | [Evaluation transaction](https://explorer-bradbury.genlayer.com/tx/0x0708c8cb1c4f287292844b8e4f10ae27f4f45963176692d9031d8dbd3ef0b1aa) |
| Bounty `#5`, submission `#3` | `APPROVED` (immediate), `ALL_REQUIRED_CRITERIA_MET` | [Evaluation transaction](https://explorer-bradbury.genlayer.com/tx/0x5eca4c1ab3d15e7586aca3b32aabf035beba9917c310ad78da442b239ac1c227) |

Historical links are archived at [`0x0d997...`](https://explorer-bradbury.genlayer.com/address/0x0d997CF8E3E8b4b7166ED2e0713F7F6927Ba4c04) and do not demonstrate the delayed-claim machine.

## Verification path

1. Open the published frontend — confirm it loads a bundle containing
   `0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6` and
   `0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE`, and not any of the nine
   forbidden historical addresses.
2. Open the **current v3.0 bounty contract** on the Studionet explorer; check
   `get_allowed_sources`, `get_claim_tag`, `get_protocol_constants` and
   `get_escrow_accounting`.
3. Open the **current v3.0 registry contract** and check `get_config`, then
   `resolve_bounty` on a bounty id that does not exist — it answers
   `SOURCE_UNAVAILABLE` / `BOUNTY_NOT_FOUND` rather than aborting.
4. Open the **accepted v2.2 contract** `0x7F73...` on the Bradbury explorer.
5. Read the deployed v3.0 source back and compare it with the repository file:

```bash
curl -s -X POST https://studio.genlayer.com/api -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"gen_getContractCode","params":["0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6"]}'
sha256sum contracts/content_bounty.py
```

Or run the verifier, which does the read-back, the digest comparison and the
registry wiring check in one step:

```bash
node scripts/verify_deployment.mjs --network studionet \
  --bounty 0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6 \
  --registry 0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE
```

6. Read [docs/MILESTONE-2.md](docs/MILESTONE-2.md) for the claim -> commit ->
   test -> live transaction table, and `state/AUDIT.md` for the baseline audit.

## Product screens

![ContentBounty live marketplace](docs/assets/contentbounty-product.png)

![Approved ContentBounty submission](docs/assets/contentbounty-verified-outcome.png)

The interface deliberately separates an approved on-chain result from payout
confirmation observed by the current browser. The persistent balance proof is
linked above and is independently checked against the finalized recipient delta.

## Architecture

```mermaid
flowchart LR
    P[Poster wallet] -->|post bounty + escrow GEN| C[ContentBounty v3.0<br/>Intelligent Contract]
    R[Creator wallet] -->|submit 1-3 HTTPS evidence URIs| C
    C -->|request bounded render| E[Public HTTPS evidence]
    E -->|rendered text + SHA-256| C
    C -->|leader evaluation| V[GenLayer leader + validators]
    V -->|digest + decision + bits + bucket + reason| C
    C -->|round 1: challenge| D1[Dispute round 1]
    D1 -->|round 2: appeal by the loser| D2[Dispute round 2]
    D2 -->|round 3: escalation by the loser| D3[Dispute round 3]
    C -->|record reward, refund, or bond liability| L[Contract liability]
    L -->|explicit withdrawal by the recorded recipient| T[Finalized transfer]
    C -->|finalized state read| X[ContentRegistry v1.1<br/>read-only index]
    X -->|resolve_bounty / resolve_submission| F[Vue frontend<br/>injected wallet]
    F -->|reads + signed writes| C
    C -->|state + lifecycle receipts| F
    C --> X2[GenLayer explorer<br/>deployment evidence]
```

No custodial backend, private judge, or frontend-held signing key controls the
outcome. The Intelligent Contract is the source of truth.

## Lifecycle

| Bounty status | Meaning |
|---|---|
| `OPEN` | Funded with no provisional or final winner. It may be untouched, or reopened after an upheld challenge; submission and cancellation eligibility still follow the stored deadlines and counts. |
| `LOCKED` | At least one submission remains evaluable, or a provisional winner is awaiting settlement. Poster cancellation is disabled. |
| `FILLED` | A consensus-approved submission won. The reward is recorded as withdrawable and the creator pulls it. |
| `CANCELLED` | An untouched bounty was cancelled. A refund is recorded and the poster pulls it. |
| `EXPIRED` | The deadline passed without a winner. A refund is recorded and the poster pulls it. |

Submissions move through `PENDING`, `APPROVED_PENDING`, `PARTIAL_PENDING`,
`APPROVED`, `PARTIAL`, `REJECTED`, `INCONCLUSIVE`, and `SUPERSEDED`.
`APPROVED_PENDING` means the consensus evaluation passed, but the reward is
still escrowed during the dispute window. Only `claim_reward` changes it to
final `APPROVED`, and `claim_reward` only records the reward; `withdraw_reward`
moves it. Disputes use exactly `OPEN`, `UPHELD`, `DISMISSED`, and `TIMED_OUT`;
`active_dispute_id=0` means there is no active dispute, and the bond is
recorded for withdrawal when the dispute settles. Inconclusive evaluations and
dispute reviews can retry only within their bounded attempt/deadline rules.

The dispute window is a poster-declared parameter, stored on the bounty when it
is posted and copied into `challenge_deadline` at approval. The contract
accepts 300 to 172 800 seconds. The creator sees the exact window on the
bounty before submitting.

## Repository layout

```text
contracts/                  GenLayer Intelligent Contracts (bounty + registry)
frontend/                   Vue product with injected wallet signing
hosting/live-evidence/      Public canonical evidence Worker
scripts/                    Deployment, proof, index, recovery, and safety tools
tests/direct/               GenLayer Direct Mode bounty contract tests
tests/direct-registry/      GenLayer Direct Mode registry contract tests
tests/js/                   Lifecycle, proof, network, vocabulary, and tooling tests
tests/unit/                 Evidence preparation tests
DEPLOYMENTS.md              Every deployment: network, address, tx, digest, proof
docs/MILESTONE-2.md         Milestone-2 claim -> commit -> test -> live table
docs/architecture.md        The system, the actors and the state model
docs/protocol.md            The on-chain method reference
docs/rubric-spec.md         The weighted rubric and the scoring rules
docs/appeal-spec.md         The three-round dispute ladder
docs/threat-model.md        Threats, enforcing rules and the tests that prove them
docs/runbook.md             How to deploy, verify, run the proof and recover
docs/api.md                 The API reference for both contracts
docs/assets/                Product screenshots
docs/proofs/                Sanitized proofs and published evidence sources
state/                      Baseline audit, milestone plan, design, decision log
submission/                 The Changes & Improvements text
benchmark.md                Measured baseline vs Milestone 1 vs Milestone 2
research.md                 Measured network selection and runtime findings
```

## Run locally

Requirements: Node.js 22, npm, and Python 3.12.

```bash
git clone https://github.com/unifyWeb3/contentbounty.git
cd contentbounty
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
npm ci
npm ci --prefix frontend
cp frontend/.env.example frontend/.env
npm --prefix frontend run dev
```

Production build against the current v3.0 deployment:

```bash
npm run build:frontend
npm run verify:frontend-bundle
```

The production build fails closed if required network or address configuration is missing or malformed. The tracked addresses are the live v3.0 Studionet deployment (`0xA33F4C11...`) and its registry (`0xAB743236...`); the accepted v2.2 Bradbury deployment is `0x7F73...` and the historical `0x0d997...` and `0x12F6A565...` are archived. The bundle verifier rejects all nine stale addresses.

## Prepare evidence

Evidence must be UTF-8 raw text at a stable HTTPS URI. After line-ending and
outer-whitespace normalization, it must contain 1 to 16,000 characters.

```bash
.venv/bin/python scripts/prepare_evidence.py --uri https://raw.githubusercontent.com/owner/repository/main/evidence.txt --file evidence.txt --write-canonical canonical-evidence.txt
```

Submission consensus remains authoritative and stores the renderer-derived
digest. Before publishing, the creator must place the displayed claim tag in the
source. A later content change becomes `DIGEST_MISMATCH`; removing the tag is a
deterministic `CLAIM_TAG_MISSING` rejection before any LLM evaluation.

## Consensus security and provenance

### Claim tag

For a selected bounty and wallet, the pure `get_claim_tag(bounty_id,
creator_address)` view derives a readable token from a domain separator, version,
chain ID, contract address, bounty ID, and creator address. The current runtime
provides an Ethereum-compatible `Keccak256`, so the contract uses an 80-bit
hexadecimal prefix in the form `cb-<20 hex characters>`. The frontend obtains
the same canonical value from the view before publication and offers a copy
action. Eighty bits keeps the birthday-collision probability around 4e-13 even
across one million tags, while keeping the token short enough to place in a
post.

The tag is a practical control signal: if the exact token is present in the
normalized rendered source, the submitting wallet had sufficient control of the
publishing surface to place it at render time. The deterministic check is
case-insensitive and requires token boundaries. It is performed by consensus
before submission state is allocated and again before any evaluation prompt.

The tag does not prove legal authorship, copyright ownership, the real-world
identity behind a wallet, originality, truthfulness of claims, or permanent
control of a source. It is not a legal or cryptographic authorship attestation.
Platforms where a post cannot be edited must receive the tag before publication;
an omitted tag cannot be repaired by this implementation. There is no
post-publication or same-submission repair path in this scope.

### Supported source surfaces

The deterministic source policy accepts only `github.com`,
`raw.githubusercontent.com`, `gist.github.com`, `mirror.xyz`, `hackmd.io`,
`medium.com`, and `substack.com` plus valid Substack subdomains. URLs must be
canonical HTTPS, contain no credentials or fragments, and use an exact allowed
host. The allowlist constrains sources the GenVM renderer is prepared to handle;
it is not proof of ownership or authorship. X/Twitter is intentionally excluded
until a reliable, deterministic renderer path is established.

### The three-round dispute ladder

An approval enters `APPROVED_PENDING` and records the dispute deadline, which
is the poster-declared window stored on the bounty (300 to 172 800 seconds).
The bounty remains `LOCKED`, no competitor is superseded, and no creator reward
is transferred. A challenge uses one fixed reason code:

`NO_SOURCE_CONTROL`, `AUTHORSHIP_DISPUTE`, `RIGHTS_OR_PLAGIARISM`,
`FALSE_OR_MISLEADING_CLAIM`, `SOURCE_TAMPERED`, or
`RUBRIC_EVALUATION_ERROR`.

The exact integer bond for each round is:

```text
round 1: max(reward *  5 %, MIN_DISPUTE_BOND)
round 2: max(reward * 10 %, MIN_DISPUTE_BOND)
round 3: max(reward * 20 %, MIN_DISPUTE_BOND)
```

where `MIN_DISPUTE_BOND` is `0.0001 GEN`. Read the exact amount from
`get_dispute_bond(submission_id, round)` before sending value.

A round-1 **challenge** uses one fixed reason code:

`NO_SOURCE_CONTROL`, `AUTHORSHIP_DISPUTE`, `RIGHTS_OR_PLAGIARISM`,
`FALSE_OR_MISLEADING_CLAIM`, `SOURCE_TAMPERED`, or
`RUBRIC_EVALUATION_ERROR`.

A round-2 **appeal** and a round-3 **escalation** address the previous
round's adjudication rather than the original content, and use one fixed
reason code:

`PROCEDURAL_ERROR`, `EVIDENCE_MISREAD`, `BOND_MISROUTED`,
`VERDICT_INCONSISTENT`, or `SOURCE_TAMPERED`.

Each round has its own bond, deadline, outcome vocabulary and bond
disposition. Only the **loser** of a round may open the next one: the
challenger appeals when the challenge is upheld, and the creator escalates
when the appeal is upheld.

The submission creator cannot challenge their own submission; the bounty poster
may challenge because the poster is an economically interested party who still
needs a permissionless way to dispute an incorrect approval. An upheld or timed-
out challenge records the bond as withdrawable by the challenger and rejects
only an upheld submission. A dismissed challenge records the bond as
withdrawable by the submission creator as compensation for a frivolous
challenge, while leaving the approved result claimable after the original
deadline. Every bond is recorded for withdrawal exactly once, and only the
recorded recipient can withdraw it.

`review_dispute` is a nondeterministic proposal round. It independently
renders and commits both sources, checks the stored digest and claim tag, and
only then uses bounded prompts with source text framed as untrusted data.
`finalize_dispute` is a separate deterministic settlement round; review output
cannot itself move funds. Leader/validator disagreement reverts without a
proposal or bond movement. No model wording is stored at all, so nothing
outside the equivalence set is persisted.

**A round only sees the submission sources, its own statement, and the
previous round's recorded outcome and reason code.** It never sees the
previous round's evidence. The consequence is concrete: a round-1 challenge
is upheld only if the observations affirmatively support the stated reason,
and an appeal is upheld only if the observations affirmatively show that the
previous round's recorded outcome is wrong. A winning appeal therefore has to
quote the authoritative ledger line **verbatim** inside its own statement and
name the prior outcome and reason code explicitly. This was measured live on
Studionet, not inferred.

An upheld challenge flips an approval into a rejection and rejects only the
upheld submission. An upheld appeal flips it back.

Dispute review can time out either after three agreed inconclusive attempts or
after the round's deadline. The elapsed-time path is mandatory so a
validator disagreement cannot lock escrow forever. Timeout intentionally fails
open to the already consensus-approved result: the bond returns to the
challenger, the active dispute clears, and the creator may claim once the
original dispute window has elapsed.

`claim_reward` is the only path that can make a creator reward due. It checks
the creator caller, deadline, active challenge, provisional winner, bounty lock,
and one-time claim, updates all settlement fields, marks the bounty `FILLED`,
and supersedes remaining pending competitors. It does not emit a transfer.
`withdraw_reward` is the only path that moves the reward, and it only pays the
creator who owns the submission, once.

### The registry

`contracts/content_registry.py` is a **read-only index**. It holds no value,
emits no events and has no nondeterministic entry point. Its owner points it
at exactly one bounty contract, once, and the pointer can never be changed.

It resolves a bounty or a submission by reading the configured contract
through `gl.get_contract_at(...).view(state=StorageType.LATEST_FINAL)`, so it
can only ever report **finalized** bounty state. Every failure mode is
collapsed into a deterministic `SOURCE_UNAVAILABLE` result with a named
detail: `NOT_CONFIGURED`, `CALL_FAILED`, `INVALID_SOURCE_SHAPE`,
`SUBMISSION_NOT_IN_BOUNTY`, `BOUNTY_NOT_FOUND` or `SUBMISSION_NOT_FOUND`.

The registry reads the source's count views before it reads a detail view,
because a source contract that rejects a request aborts the whole registry
execution and the rejection is **not** catchable by the registry's
`try/except`. That was a live defect found in this milestone; see
[`research.md`](research.md).

Subscriptions are written under the **caller's own** address key, so one
address cannot create or remove another address's records.

### Deferred identity work

This implementation deliberately does not include a wallet-to-platform handle
registry, registration proofs, source generations, reverse indexes, or a signed
identity attestation. The claim tag and allowlist establish practical source
control evidence only. A future registry can add authoritative platform/handle
binding after its platform-specific proof model and deterministic renderer
requirements are specified.

## Test and verify

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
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
npm run verify:live-proof
```

Online proof verification is separate and read-only:

```bash
npm run verify:live-proof:online
```

## Security and limitations

- The frontend uses an injected wallet and never requests or stores a private
  key.
- Before every write, the frontend verifies the GenLayer execution state and
  the configured consensus contract identity.
- An accepted transaction is never presented as finalized.
- Payout confirmation requires a finalized withdrawal execution and a
  recipient balance delta; an evaluation approval alone is never payment, and
  a recorded liability is never presented as a transfer.
- No model wording is stored on chain, so the interface never presents
  unverified text as a consensus result. It presents the closed-set verdict and
  the per-criterion bits that the validators agreed on.
- A missing claim tag is a deterministic rejection with no LLM call; changed or
  otherwise unverifiable evidence remains an `INCONCLUSIVE` path where the
  contract cannot make a deterministic claim-tag decision.
- The challenge mechanism disputes plagiarism, rights, false claims, source
  control, or evaluation error; it does not turn an LLM judgment into legal
  adjudication.
- A dispute round sees only the submission sources, its own statement, and the
  previous round's recorded outcome. It does not see the previous round's
  evidence, so a party that loses a round has to argue against the recorded
  outcome, not against a document the other party controls.
- Bradbury and Studionet are public testnets. Tests and live proof do not
  replace a formal security audit.
- Bradbury shares chain ID `4221` with another GenLayer network. Wallets that
  cannot switch automatically must use the Bradbury RPC configuration.
- The v3.0 milestone deployments are on Studionet and Studio-dev, whose state is
  temporary and whose GEN is faucet-simulated. They prove the escrow mechanics,
  not money.
- A persistent Bradbury deployment of v3.0 needs one faucet claim in a browser;
  the official faucet is protected by a captcha and cannot be automated. The
  public Bradbury RPC was unreachable from this environment during this
  milestone, so no Bradbury deployment of v3.0 was attempted.
- On Studionet, a reverted payable call credits the contract without a
  matching debit. The contract's own liability accounting is exact, but the
  raw native balance can exceed it by the value of reverted calls. This was
  measured to the wei and is recorded in `docs/MILESTONE-1.md` §4.
- The registry is a convenience index, not a trust boundary. Anyone can read
  the bounty contract directly. A registry pointed at a **missing** source
  contract cannot degrade gracefully: the revert aborts the registry call
  rather than returning a `SOURCE_UNAVAILABLE` record.

## Deployment status

**Current v3.0** is deployed and finalized on two networks, as two contracts.
The deployed bytes were read back with `gen_getContractCode` and are
byte-identical to the repository files on **both** networks, and the bounty
digest is the same on both.

| Network | Bounty | Registry |
|---|---|---|
| Studionet 61999 | `0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6` | `0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE` |
| Studio-dev 61997 | `0xcE3cc1e115d04FD1E94c4f212d5d96266FF87cDb` | `0x6C9d588ad57654c427752EC6476f9e052E8c81E1` |

Full record, including every deployment transaction and source digest:
[`DEPLOYMENTS.md`](DEPLOYMENTS.md).

**Accepted v2.2** is still deployed and finalized at `0x7F73e10059D0C669c2d2fe3FA716312587aC87c8` (Bradbury 4221, tx `0x7b5ef343...8532`, source `2e35764`/`b5e89cf...`). It is unchanged. The checked-in v2.1.1 proof remains valid historical evidence but is not evidence for v2.2 or v3.0.

The full live proof for v3.0 — 74 transactions across 9 harness scenarios
(10 proven categories), including an upheld appeal that restores a rejected
approval — is in
[`docs/MILESTONE-2.md`](docs/MILESTONE-2.md), with the machine-readable record
in `docs/proofs/live-v3-state.json` and the exported index in
`docs/proofs/index-studionet.json`.

## Documentation

- [Milestone-2 evidence: claim -> commit -> test -> live transaction](docs/MILESTONE-2.md)
- [Milestone-2 Changes & Improvements text](submission/milestone-text.md)
- [Every deployment: network, address, tx, digest, proof](DEPLOYMENTS.md)
- [System architecture](docs/architecture.md)
- [On-chain protocol reference](docs/protocol.md)
- [Weighted rubric specification](docs/rubric-spec.md)
- [Dispute ladder specification](docs/appeal-spec.md)
- [Threat model](docs/threat-model.md)
- [Operator runbook](docs/runbook.md)
- [API reference](docs/api.md)
- [Measured benchmark](benchmark.md)
- [Measured network and runtime research](research.md)
- [Milestone-1 evidence: claim -> commit -> test -> live transaction](docs/MILESTONE-1.md)
- [Baseline audit, milestone plan and design](state/AUDIT.md)
- [ContentBounty v2 specification](docs/CONTENT_BOUNTY_V2_SPEC.md)
- [Live consensus testing and recovery](docs/LIVE_CONSENSUS_TESTING.md)
- [Persistent Bradbury proof](docs/proofs/bradbury-persistent-proof-v1.json)
- [Frontend safety model](frontend/README.md)
- [Historical v2.1.1 Evidence Worker](hosting/live-evidence/README.md)
- [Historical implementation log through v2.1.1](IMPLEMENTATION_LOG.md)

`AUDIT_REPORT.md` covers the historical pre-v2 commit and is not a report on the
current verified deployment. The baseline audit of the accepted v2.2 deployment
is in `state/AUDIT.md`.

## License

[MIT](LICENSE) Copyright 2026 unifyWeb3
