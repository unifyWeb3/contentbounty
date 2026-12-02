#!/usr/bin/env node
// Verify a deployed ContentBounty deployment from outside the deploy process.
//
//   node scripts/verify_deployment.mjs --network studionet
//
// The script re-reads the deployed code with gen_getContractCode, compares it
// byte for byte with the repository source, checks the registry wiring, and
// exercises the read-only surface. It never signs and never moves value.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createClient } from 'genlayer-js'
import { installResilientFetch } from './resilient-fetch.mjs'
import { selectGenLayerNetwork } from './genlayer-network.mjs'

installResilientFetch()

function argumentValue(flag) {
  const index = process.argv.indexOf(flag)
  return index === -1 ? undefined : process.argv[index + 1]
}

function sourceDigest(path) {
  return createHash('sha256').update(readFileSync(path, 'utf8'), 'utf8').digest('hex')
}

export async function verifyDeployment({
  network,
  bountyAddress,
  registryAddress,
  bountySourcePath = 'contracts/content_bounty.py',
  registrySourcePath = 'contracts/content_registry.py',
  clientImpl = createClient,
}) {
  const { name, chain } = selectGenLayerNetwork(network)
  const client = clientImpl({ chain })
  const findings = []

  const bountyCode = await client.getContractCode(bountyAddress)
  const bountyDigest = createHash('sha256').update(bountyCode, 'utf8').digest('hex')
  const expectedBountyDigest = sourceDigest(resolve(bountySourcePath))
  findings.push({
    subject: 'bounty',
    address: bountyAddress,
    deployedSha256: bountyDigest,
    expectedSha256: expectedBountyDigest,
    byteIdentical: bountyDigest === expectedBountyDigest,
  })

  const registryCode = await client.getContractCode(registryAddress)
  const registryDigest = createHash('sha256').update(registryCode, 'utf8').digest('hex')
  const expectedRegistryDigest = sourceDigest(resolve(registrySourcePath))
  findings.push({
    subject: 'registry',
    address: registryAddress,
    deployedSha256: registryDigest,
    expectedSha256: expectedRegistryDigest,
    byteIdentical: registryDigest === expectedRegistryDigest,
  })

  const bountyConfig = await client.readContract({
    address: bountyAddress,
    functionName: 'get_protocol_constants',
    args: [],
    transactionHashVariant: 'finalized',
  })
  const registryConfig = await client.readContract({
    address: registryAddress,
    functionName: 'get_config',
    args: [],
    transactionHashVariant: 'finalized',
  })

  const registryMatches = String(registryConfig.source_contract).toLowerCase() === bountyAddress.toLowerCase()
  const resolved = await client.readContract({
    address: registryAddress,
    functionName: 'resolve_bounty',
    args: [0],
    transactionHashVariant: 'finalized',
  })

  return {
    network: name,
    chainId: chain.id,
    rpcUrl: chain.rpcUrls.default.http[0],
    findings,
    bountyProtocolConstants: bountyConfig,
    registry: {
      owner: registryConfig.owner,
      source_contract: registryConfig.source_contract,
      configured_at: registryConfig.configured_at,
      registry_version: registryConfig.registry_version,
      sourceContractMatchesBounty: registryMatches,
    },
    firstBountyResolution: {
      source_status: resolved.source_status,
      source_detail: resolved.source_detail,
      title: resolved.title,
    },
    allByteIdentical: findings.every((finding) => finding.byteIdentical),
  }
}

if (process.argv[1]?.endsWith('verify_deployment.mjs')) {
  const network = argumentValue('--network') || process.env.GENLAYER_NETWORK?.trim()
  const bountyAddress = argumentValue('--bounty') || process.env.VITE_CONTRACT_ADDRESS?.trim()
  const registryAddress = argumentValue('--registry') || process.env.VITE_REGISTRY_ADDRESS?.trim()
  if (!network || !bountyAddress || !registryAddress) {
    console.error('Usage: node scripts/verify_deployment.mjs --network <selector> --bounty <address> --registry <address>')
    process.exitCode = 1
  } else {
    try {
      const result = await verifyDeployment({ network, bountyAddress, registryAddress })
      console.log(JSON.stringify(result, null, 2))
      if (!result.allByteIdentical) process.exitCode = 1
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    }
  }
}
