#!/usr/bin/env node
/**
 * Point a deployed registry at its bounty contract.
 *
 *   node scripts/configure_registry.mjs --network studionet \
 *     --registry 0x... --bounty 0x...
 *
 * The registry accepts `set_source_contract` exactly once, from the owner.
 * This script therefore fails loudly when the registry is already configured
 * and refuses to guess which network it is talking to.
 *
 * Keys are read from `.secrets/` (gitignored) and are never printed.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createAccount, createClient } from 'genlayer-js'
import { TransactionStatus } from 'genlayer-js/types'
import { installResilientFetch } from './resilient-fetch.mjs'
import { selectGenLayerNetwork } from './genlayer-network.mjs'
import { summarizeReceipt, successfulDeploymentSummary } from '../deploy.mjs'

installResilientFetch()

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/

export function argumentValue(flag) {
  const index = process.argv.indexOf(flag)
  return index === -1 ? undefined : process.argv[index + 1]
}

export function registryKeyPath(keyDir = resolve('.secrets')) {
  return resolve(keyDir, 'deployer.key')
}

export function readDeployerKey(keyDir = resolve('.secrets')) {
  const path = registryKeyPath(keyDir)
  if (!existsSync(path)) {
    throw new Error(`Missing ${path}; run scripts/studio-wallet.mjs ensure first.`)
  }
  const value = readFileSync(path, 'utf8').trim()
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) throw new Error(`Malformed key file: ${path}`)
  return value
}

/**
 * Configure the registry and read the configuration back.
 *
 * The function is exported so tests can drive it with a fake client; the
 * production path uses the real SDK client.
 */
export async function configureRegistry({
  network,
  registryAddress,
  bountyAddress,
  clientImpl = createClient,
  accountImpl = createAccount,
  privateKey = readDeployerKey(),
}) {
  if (!ADDRESS_PATTERN.test(registryAddress)) {
    throw new Error(`Registry address is not a 20-byte hex address: ${registryAddress}`)
  }
  if (!ADDRESS_PATTERN.test(bountyAddress)) {
    throw new Error(`Bounty address is not a 20-byte hex address: ${bountyAddress}`)
  }

  const { name, chain } = selectGenLayerNetwork(network)
  const client = clientImpl({ chain })
  const account = accountImpl(privateKey)

  const before = await client.readContract({
    address: registryAddress,
    functionName: 'get_config',
    args: [],
    transactionHashVariant: 'finalized',
  })
  const alreadyConfigured = String(before.source_contract || '').toLowerCase() !== `0x${'0'.repeat(40)}`
  if (alreadyConfigured) {
    if (String(before.source_contract).toLowerCase() === bountyAddress.toLowerCase()) {
      return { network: name, chainId: chain.id, registryAddress, bountyAddress, transactionHash: null, alreadyConfigured: true, config: before }
    }
    throw new Error(
      `Registry ${registryAddress} is already configured to ${before.source_contract}, which is not ${bountyAddress}. The source is immutable.`,
    )
  }

  const fees = await client.estimateTransactionFees({})
  const transactionHash = await client.writeContract({
    account,
    address: registryAddress,
    functionName: 'set_source_contract',
    args: [bountyAddress],
    gas: 8_000_000n,
    fees,
  })

  const receipt = await client.waitForTransactionReceipt({
    hash: transactionHash,
    status: TransactionStatus.FINALIZED,
    retries: 240,
    interval: 3000,
  })
  const summary = summarizeReceipt(receipt)
  if (!successfulDeploymentSummary(summary)) {
    throw new Error(
      `Registry configuration did not finalize successfully: status=${summary.statusName || 'UNKNOWN'}, consensus=${summary.resultName || 'UNKNOWN'}, execution=${summary.executionResultName || 'UNKNOWN'}.`,
    )
  }

  const config = await client.readContract({
    address: registryAddress,
    functionName: 'get_config',
    args: [],
    transactionHashVariant: 'finalized',
  })
  if (String(config.source_contract).toLowerCase() !== bountyAddress.toLowerCase()) {
    throw new Error(
      `Registry read-back does not point at the bounty contract: ${config.source_contract} != ${bountyAddress}`,
    )
  }

  return {
    network: name,
    chainId: chain.id,
    registryAddress,
    bountyAddress,
    transactionHash,
    alreadyConfigured: false,
    receipt: summary,
    config,
  }
}

if (process.argv[1]?.endsWith('configure_registry.mjs')) {
  const network = argumentValue('--network') || process.env.GENLAYER_NETWORK?.trim()
  const registryAddress = argumentValue('--registry')
  const bountyAddress = argumentValue('--bounty')
  if (!network || !registryAddress || !bountyAddress) {
    console.error('Usage: node scripts/configure_registry.mjs --network <selector> --registry <address> --bounty <address>')
    process.exitCode = 1
  } else {
    try {
      const result = await configureRegistry({ network, registryAddress, bountyAddress })
      console.log(JSON.stringify({
        network: result.network,
        chain_id: result.chainId,
        registry_address: result.registryAddress,
        bounty_address: result.bountyAddress,
        transaction_hash: result.transactionHash,
        already_configured: result.alreadyConfigured,
        receipt: result.receipt,
        source_contract: result.config.source_contract,
        configured_at: result.config.configured_at,
      }, null, 2))
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    }
  }
}
