---
title: "GenLayer network selection — ContentBounty Milestone v2"
description: "Measured RPC health, finality and deploy/call behaviour of every candidate GenLayer network, and the chosen primary/fallback pair with chain IDs, RPC URLs and explorers."
source: "measured on 2026-11-29/30 and re-verified on 2026-12-02 from this repository's working environment"
last_updated: "2026-12-02"
---

# Network selection

All measurements below were taken from the build environment, not from memory.
The same script (`scripts/network-health.mjs`) produced every row.

## Candidates tested

| Candidate | RPC URL | Chain ID | `eth_chainId` | `gen_getContractCode` | deploy | read back | Verdict |
|---|---|---|---|---|---|---|---|
| **Studionet** (stable hosted Studio) | `https://studio.genlayer.com/api` | 61999 (`0xf22f`) | OK | OK | **SUCCESS**, byte-identical | OK | **PRIMARY** |
| **Studio-dev** (release-candidate preview) | `https://studio-dev.genlayer.com/api` | 61997 (`0xf22d`) | OK | OK | **SUCCESS**, byte-identical | OK | **FALLBACK** |
| Studio-next (browser alias) | `https://studio-next.genlayer.com/api` | 61997 (`0xf22d`) | OK | — | — | — | Alias of studio-dev; not used directly |
| Testnet Bradbury | `https://rpc-bradbury.genlayer.com/api` | 4221 | **HTTP 522** | — | — | — | **UNREACHABLE** |
| Testnet Asimov | `https://rpc-asimov.genlayer.com/api` | 4221 | **HTTP 522** | — | — | — | **UNREACHABLE** |
| Testnet Clarke | `https://rpc.testnet-chain.genlayer.com` (GenLayer Chain RPC only) | 4221 | not published | — | — | — | No public GenLayer node RPC |
| Localnet | `http://127.0.0.1:4000/api` | 61127 | n/a | n/a | n/a | n/a | No local Studio in this environment |

## What was actually measured

`scripts/network-health.mjs` probes each network for:

1. `eth_chainId` — chain identity;
2. `sim_getConsensusContract("ConsensusMain")` — the live consensus contract
   address and ABI, resolved from the node instead of trusted from a static
   chain file;
3. `gen_getContractCode` — contract read-back;
4. a **full deployment** of the repository's own `contracts/content_bounty.py`
   (81 035 bytes);
5. the **deployment receipt** (status, consensus result, leader execution
   result);
6. `gen_getContractCode` on the new address, compared byte-for-byte with the
   repository file;
7. a **read call** (`get_escrow_accounting`) against the new deployment.

A candidate is only selected if steps 4–7 all succeed. No candidate was
selected on the basis of an RPC responding to `eth_chainId` alone.

### Observed deployment results

**Studionet** — primary

```text
source sha256     0f9e045a462992e226fa69203049b2e9ea108cd9040c097f0c7449bb3cc4c0a5
source bytes      81035
deployer          0x1Bdf06732B04Dc1cdbC7bcbfA563333bB0dae226
deploy tx         0xb27d854a9c7b35d9de91aee8ddee4b2a8ec19ce0172e08c60d2c4871a47ed678
contract          0xAEDd51E59049e9753f5203630a26482829E2a247
status            FINALIZED
consensus         MAJORITY_AGREE
leader execution  SUCCESS
deployed bytes    81035
deployed sha256   0f9e045a462992e226fa69203049b2e9ea108cd9040c097f0c7449bb3cc4c0a5
BYTE_IDENTICAL    true
read-back         get_escrow_accounting -> 0 bounties, 0 submissions, 0 challenges
```

**Studio-dev** — fallback

```text
deployer          0x08df4527227a58fD0E9fcD3b46788aBc399c156f
deploy tx         0xb2b7a6db520cf244dae00971f19d72ae6bd38991df0c6099be3552b451a0ec75
contract          0xF4cc9a1d4e2A3B07dD2dcE69Fd5C4656f91dA561
status            FINALIZED
consensus         MAJORITY_AGREE
leader execution  SUCCESS
BYTE_IDENTICAL    true
read-back         get_escrow_accounting -> 0 bounties, 0 submissions, 0 challenges
```

## Finality

Studionet finalized both the deployment and the v2.3 baseline's historical
transactions within a few seconds of submission. The **finality hazard
documented in Milestone 1 still applies**: a finalized receipt does **not**
guarantee that the next transaction executes against a state that includes it.
The live harness therefore pins every read to `transactionHashVariant:
'finalized'` and polls the finalized read state until the expected change is
visible before it sends a dependent transaction. This is unchanged from
Milestone 1 and is re-verified by the v2 live harness.

## Toolchain finding that decided the toolchain

The live consensus contract on both Studio environments is **Consensus v0.6**,
whose ABI differs from the ABI the repository pins:

* The pinned `genlayer-js@1.1.8` encodes deployments through the pre-v0.6
  `deploySalted` path. Against the live v0.6 consensus contract that path
  **reverts**: `Transaction reverted: EVM tx … to consensus contract
  0xb7278A61aa25c888815aFC32Ad3cC52fF24fE575 was reverted.`
* `genlayer-js@2.2.0` targets the v0.6 flow: it builds the fee-aware
  `addTransaction` payload, requires an explicit `gas`, and requires a
  `fees` object built from the node's live fee policy
  (`estimateTransactionFees()`).

The Milestone 1 deployment path therefore **cannot work today** on any Studio
environment without upgrading the SDK. This is a required change for v2, and
it is implemented in `scripts/genlayer-network.mjs` plus the new live harness.

### Fee model on Consensus v0.6

The node exposes a fee policy that the SDK turns into a `fees` object:

```json
{
  "distribution": {
    "leaderTimeunitsAllocation": "100",
    "validatorTimeunitsAllocation": "200",
    "appealRounds": "0",
    "executionBudgetPerRound": "25000000000000000",
    "rotations": ["3"],
    "maxPriceGenPerTimeUnit": "2",
    "storageFeeMaxGasPrice": "300000000",
    "receiptFeeMaxGasPrice": "300000000"
  },
  "feeValue": "100000000000010352"
}
```

`feeValue` is what the sender must top up. On the measured Studionet
deployment the sender was refunded `99921372000009529` wei of the
`100000000000010352` wei it posted, so the *net* protocol fee for that
deployment was `78628000000023` wei. The v2 harness records the exact
`feeValue`, the exact refund, and the resulting net fee for every live
transaction, so the cost of the milestone is measurable rather than asserted.

## Network-level facts a reader needs

* **Studionet is temporary.** Its state resets, and its GEN is minted by
  `sim_fundAccount`. A deployment there proves that the contract *works*; it
  does not prove that money moved. Every document that cites a Studionet
  address says this.
* **The public testnets are unreachable from this environment.** Both
  `rpc-bradbury.genlayer.com` and `rpc-asimov.genlayer.com` return HTTP 522
  (Cloudflare origin timeout) for every request, including `eth_chainId`.
  This is recorded as an external blocker with the exact status codes, not as
  a claim about the networks themselves.
* **Clarke has no published GenLayer node RPC.** The docs publish only the
  GenLayer *Chain* RPC (`https://rpc.testnet-chain.genlayer.com`), and
  explicitly state that `gen_call` requires a GenLayer node RPC that "is not
  published yet".
* **Funding.** `sim_fundAccount(address, amount)` works on both Studio
  environments and requires no captcha, no ETH, and no human action. Fresh
  throwaway keys are generated per run; only addresses are ever printed.

## Explorer links

| Network | Explorer |
|---|---|
| Studionet | `https://explorer-studio.genlayer.com` |
| Studio-dev | `https://explorer-studio-dev.genlayer.com` |
| Bradbury | `https://scan.testnet-chain.genlayer.com` |
| Asimov | `https://explorer-asimov.genlayer.com` |

Contract links are `<explorer>/address/<address>` and transaction links are
`<explorer>/tx/<tx-hash>`.

## Decision

**Primary: Studionet (chain 61999, `https://studio.genlayer.com/api`).**
It is the stable hosted Studio, it is the only network in this environment
where a deployment *and* a call both succeed today, it needs no human faucet
claim, and it is the environment the previous accepted milestone used, so the
delta is directly comparable.

**Fallback: Studio-dev (chain 61997, `https://studio-dev.genlayer.com/api`).**
It is the release-candidate preview, it is independently deployed and read
back in this milestone, and it is used as the fallback when Studionet is
unreachable or when a run needs a clean, recently reset chain. It is a
different chain ID with a different consensus deployment, so it is never
substituted for Studionet in the same proof: every deployment record names
the network explicitly.

---

# Re-verification on 2026-12-02

Everything below was measured again during the Milestone-2 execution phase. The
original findings held; four new findings were added.

## The public testnets are still unreachable

Re-probed from the same environment:

| Probe | Result |
|---|---|
| `https://rpc-bradbury.genlayer.com/api` | TCP connect failed, code `000`, in ~0.13 s |
| `https://rpc-asimov.genlayer.com/api` | TCP connect timed out |
| `https://rpc.testnet-chain.genlayer.com` (`eth_chainId`) | Answers `4221` |

The Bradbury finding from the first pass was refined here: the **GenLayer
Chain** RPC at `rpc.testnet-chain.genlayer.com` *does* answer `eth_chainId`
with `4221`, but it does **not** implement `gen_*` or `sim_*`. It is an EVM
endpoint, so a GenLayer Intelligent Contract cannot be deployed through it.
This is an external blocker and is reported as such — it is not a claim that
the networks are broken.

## The Studio RPCs are reachable but intermittently flaky

Both Studio endpoints answered `eth_chainId` immediately on every probe, but
individual JSON-RPC calls were observed to hang for over two minutes and then
fail with `fetch failed`. The cause is local: the sandbox reaches the public
internet over IPv4 only, and Node's default DNS ordering prefers the IPv6
AAAA record, so every request burns its timeout on an unroutable address.

`scripts/resilient-fetch.mjs` pins the resolver to `ipv4first` and retries
transport failures with backoff. Measured before and after:

| Configuration | `gen_call` outcome |
|---|---|
| Plain `fetch`, no DNS pinning | `fetch failed`, `ETIMEDOUT` after 2.3 s |
| Resilient fetch, 90 s attempt budget | `fetch failed` after 124 s (the first attempt consumed the whole budget) |
| Resilient fetch, 45 s attempt budget, 20 attempts | **success**, 1–2 s per call |

The attempt budget was shortened and the attempt count raised for that
reason. `installResilientFetch()` must be **called**, not merely imported, at
the top of every live script: the SDK's transport captures `fetch` at request
time, so a script that only imports the helper is unprotected.

## The live runtime represents a decoded address as a string, not an `Address`

This was found by deployment, not by reading the SDK.

A calldata-decoded `Address` argument is **not** an `Address` instance on the
live runtime. Assigning it to an `Address`-typed storage field fails with the
VM error `Exit code 1`:

```text
Address argument -> calldata decode -> plain string
self.source_contract = decoded_address   # type error, Exit code 1
```

The registry therefore converts explicitly and compares through a canonical
lowercase key:

```python
self.source_contract = Address(str(address))
provider = gl.get_contract_at(Address(self._address_key(self.source_contract)))
```

Confirmed twice: once as the live address-conversion fix that produced
registry `ccd2800`, and once when the same pattern was needed for the
bounds fix below.

## A source contract that rejects a request aborts the whole registry execution

This is a **live defect that the Direct Mode tests could not have found**, and
it is the reason the registry was revised to v1.1.

Measured on Studionet against the deployed v3.0 bounty contract:

| Registry call | Result |
|---|---|
| `resolve_bounty(5)` (a bounty that exists) | `OK`, the bounty record |
| `resolve_bounty(6)` (one past `bounty_count`) | **`gen_call: execution failed`** |
| `resolve_bounty(10005)` | **`gen_call: execution failed`** |
| `resolve_submission(0, 5)` (one past `submission_count`) | **`gen_call: execution failed`** |
| `resolve_bounty_page(999, 10)` | `OK`, empty page |

The registry wrapped every source read in `try/except Exception`, so the
failure *should* have degraded to `SOURCE_UNAVAILABLE`. It did not. A callee
that rejects a request does not raise a catchable Python exception in the
caller: the revert aborts the entire registry execution, and the caller's
`except` clause is never reached.

The fix is to never ask for a record that cannot exist. The registry reads the
source's never-asserting count views first and answers from those:

```python
bounty_count = self._source_count("get_bounty_count")
if int(bounty_id) >= bounty_count:
    return self._unavailable_bounty(bounty_id, DETAIL_BOUNTY_NOT_FOUND)
```

After the fix, measured on both networks:

| Registry call | Result |
|---|---|
| `resolve_bounty(6)` on Studionet | `SOURCE_UNAVAILABLE` / `BOUNTY_NOT_FOUND` |
| `resolve_bounty(10005)` on Studionet | `SOURCE_UNAVAILABLE` / `BOUNTY_NOT_FOUND` |
| `resolve_submission(0, 5)` on Studionet | `SOURCE_UNAVAILABLE` / `SUBMISSION_NOT_FOUND` |
| `resolve_submission(6, 0)` on Studionet | `SOURCE_UNAVAILABLE` / `BOUNTY_NOT_FOUND` |

Registry v1.1 was deployed to both networks and the behaviour re-verified
there; the superseded v1.0 deployments are on the bundle verifier's forbidden
list.

The residual limit is stated in the contract itself: a **missing** source
contract cannot be guarded against this way. The revert then aborts the
registry call and the caller sees a failed transaction rather than a
`SOURCE_UNAVAILABLE` record.

## `genlayer-js` 2.2.0 changed the numeric result map

The SDK's `transactionResultNumberToName` differs between 1.x and 2.2.0:

| Number | 1.x | 2.2.0 |
|---|---|---|
| `1` | `AGREE` | `MAJORITY_AGREE` |

Both live harnesses and the frontend classifier therefore accept **either**
`AGREE` or `MAJORITY_AGREE`, with a legacy `6` fallback only when the SDK map
does not define it. The receipt classifier was updated in `dba1137`.

## The dispute review model sees a narrower input than expected

Measured from `_review_dispute_evidence` and confirmed by the live rounds: a
dispute round sees **only**

* the **submission sources** (the creator's published evidence), and
* the **round's own statement**, and
* the previous round's recorded `prior_outcome` and `prior_reason_code`.

It never sees the previous round's evidence. The consequences are concrete:

* A round-1 challenge is upheld only if the observations affirmatively support
  the stated reason code.
* An appeal or escalation is upheld only if the observations affirmatively show
  that the previous round's **recorded outcome** is wrong. A winning appeal
  must therefore quote the authoritative ledger line **verbatim** inside its
  own statement and explicitly name `prior_outcome=UPHELD` and
  `prior_reason_code=FALSE_OR_MISLEADING_CLAIM`.

This is why the live `dispute3` ladder was written the way it was, and why the
appeal evidence file quotes the register line character-for-character.
