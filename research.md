---
title: "GenLayer network selection — ContentBounty Milestone v2"
description: "Measured RPC health, finality and deploy/call behaviour of every candidate GenLayer network, and the chosen primary/fallback pair with chain IDs, RPC URLs and explorers."
source: "measured on 2026-11-29/30 from this repository's working environment"
last_updated: "2026-11-30"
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
