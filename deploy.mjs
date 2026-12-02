import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAccount, createClient } from 'genlayer-js'
import {
  ExecutionResult,
  TransactionResult,
  TransactionStatus,
  executionResultNumberToName,
  transactionResultNumberToName,
  transactionsStatusNumberToName,
} from 'genlayer-js/types'
import { selectDeploymentMode, selectGenLayerNetwork } from './scripts/genlayer-network.mjs'
import { installResilientFetch } from './scripts/resilient-fetch.mjs'

installResilientFetch()
import { assertSafeDeployerAccount } from './scripts/deployer-guard.mjs'

// Studionet simulates gas through its own metering; explicit budgets keep the
// transaction well-defined instead of relying on an SDK default.
const DEFAULT_DEPLOY_GAS = 30_000_000n

function gitValue(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim()
  } catch {
    return 'unavailable'
  }
}

function argumentValue(flag) {
  const index = process.argv.indexOf(flag)
  if (index === -1) return undefined
  return process.argv[index + 1]
}

function normalizeReceiptField(receipt, nameFields, numberFields, mapping) {
  for (const field of nameFields) {
    const value = receipt?.[field]
    if (typeof value === 'string' && value.trim()) return value.trim().toUpperCase()
  }
  for (const field of numberFields) {
    const value = receipt?.[field]
    if (value !== undefined && value !== null && mapping[String(value)]) return mapping[String(value)]
  }
  return ''
}

export function summarizeReceipt(receipt) {
  return {
    statusName: normalizeReceiptField(
      receipt,
      ['statusName', 'status_name'],
      ['status'],
      transactionsStatusNumberToName,
    ),
    resultName: normalizeReceiptField(
      receipt,
      ['resultName', 'result_name'],
      ['result'],
      transactionResultNumberToName,
    ),
    executionResultName: normalizeReceiptField(
      receipt,
      ['txExecutionResultName', 'tx_execution_result_name'],
      ['txExecutionResult', 'tx_execution_result'],
      executionResultNumberToName,
    ),
  }
}

export function successfulDeploymentSummary(summary) {
  const agreed = summary.resultName === TransactionResult.AGREE
    || summary.resultName === TransactionResult.MAJORITY_AGREE
  return summary.statusName === TransactionStatus.FINALIZED
    && agreed
    && summary.executionResultName === ExecutionResult.FINISHED_WITH_RETURN
}

export function guardedDeploymentAccount(privateKey, createAccountImpl = createAccount) {
  return assertSafeDeployerAccount(createAccountImpl(privateKey))
}

export function extractContractAddress(receipt) {
  const candidates = [
    receipt?.data?.contract_address,
    receipt?.contractAddress,
    receipt?.result?.contract_address,
    receipt?.txDataDecoded?.contract_address,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && /^0x[0-9a-fA-F]{40}$/.test(candidate)) return candidate
  }
  return ''
}

export async function main({
  createAccountImpl = createAccount,
  createClientImpl = createClient,
  argv = process.argv,
} = {}) {
  const configuredNetwork = process.env.GENLAYER_NETWORK?.trim()
  if (!configuredNetwork) {
    throw new Error(
      'GENLAYER_NETWORK is required. Use studionet (primary), studioDevnet (fallback) or testnetBradbury.',
    )
  }
  const { name: networkSelector, chain } = selectGenLayerNetwork(configuredNetwork)
  const deploymentMode = selectDeploymentMode(networkSelector, process.env.GENLAYER_DEPLOY_MODE)
  const privateKey = process.env.GENLAYER_DEPLOYER_PRIVATE_KEY
  if (!privateKey || !/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
    throw new Error('Set GENLAYER_DEPLOYER_PRIVATE_KEY to a 0x-prefixed 32-byte key.')
  }

  const index = argv.indexOf('--contract')
  const requestedContract = (index === -1 ? undefined : argv[index + 1])
    || process.env.GENLAYER_CONTRACT_PATH
    || 'contracts/content_bounty.py'
  const sourcePath = resolve(requestedContract)
  const code = readFileSync(sourcePath, 'utf8')
  const sourceDigest = createHash('sha256').update(code, 'utf8').digest('hex')
  const sourceCommit = gitValue(['rev-parse', 'HEAD'])
  const dirtyTree = gitValue(['status', '--porcelain'])
  const sourceDirty = gitValue(['status', '--porcelain', '--', sourcePath])
  const allowDirty = process.env.ALLOW_DIRTY_DEPLOY === '1'
  if (sourceDirty && sourceDirty !== 'unavailable' && !allowDirty) {
    throw new Error(
      `Refusing to deploy a dirty contract source (${relative(process.cwd(), sourcePath)}). Commit it first or set ALLOW_DIRTY_DEPLOY=1 to record the exception explicitly.`,
    )
  }
  const rpcUrl = chain.rpcUrls.default.http[0]
  const explorerUrl = (process.env.GENLAYER_EXPLORER
    || chain.blockExplorers?.default?.url
    || '').replace(/\/$/, '')
  const account = guardedDeploymentAccount(privateKey, createAccountImpl)
  const client = createClientImpl({ chain })

  console.log('Network selector:', networkSelector)
  console.log('Deployment mode:', deploymentMode.mode)
  console.log('Persistent balances:', deploymentMode.persistent)
  console.log('Balances simulated:', deploymentMode.balancesSimulated)
  console.log('Network name:', chain.name)
  console.log('Chain ID:', chain.id)
  console.log('RPC:', rpcUrl)
  console.log('Explorer:', explorerUrl)
  console.log('Source:', sourcePath)
  console.log('Source SHA-256:', sourceDigest)
  console.log('Source commit:', sourceCommit)
  console.log('Working tree dirty:', dirtyTree === 'unavailable' ? 'unknown' : dirtyTree ? 'yes' : 'no')
  console.log('Contract source dirty:', sourceDirty === 'unavailable' ? 'unknown' : sourceDirty ? 'yes (explicitly allowed)' : 'no')
  console.log('Deploying from:', account.address)

  const fees = await client.estimateTransactionFees({})
  console.log('Fee policy source:', fees.policy?.source ?? 'rpc')
  console.log('Fee value (wei):', fees.feeValue?.toString?.() ?? String(fees.feeValue))

  const tx = await client.deployContract({
    account,
    code,
    args: [],
    gas: DEFAULT_DEPLOY_GAS,
    fees,
  })
  console.log('Deployment transaction:', tx)
  if (explorerUrl) console.log('Transaction explorer:', `${explorerUrl}/tx/${tx}`)
  console.log('Waiting for successful finalization...')

  const receipt = await client.waitForTransactionReceipt({
    hash: tx,
    status: TransactionStatus.FINALIZED,
    retries: 240,
    interval: 3000,
  })
  const summary = summarizeReceipt(receipt)
  console.log('Receipt classification:', JSON.stringify(summary))

  if (!successfulDeploymentSummary(summary)) {
    throw new Error(
      `Deployment did not finalize successfully: status=${summary.statusName || 'UNKNOWN'}, consensus=${summary.resultName || 'UNKNOWN'}, execution=${summary.executionResultName || 'UNKNOWN'}.`,
    )
  }

  const address = extractContractAddress(receipt)
  if (!address) {
    throw new Error('Successful finalization receipt did not contain a valid contract address.')
  }

  const deployedCode = await client.getContractCode(address)
  const deployedDigest = createHash('sha256').update(deployedCode, 'utf8').digest('hex')
  if (deployedDigest !== sourceDigest) {
    throw new Error(
      `Deployed code is not byte-identical to the source: source=${sourceDigest} deployed=${deployedDigest}`,
    )
  }

  const proof = {
    network: networkSelector,
    deployment_mode: deploymentMode.mode,
    chain_id: chain.id,
    rpc_url: rpcUrl,
    explorer: explorerUrl,
    contract_address: address,
    transaction_hash: tx,
    source_path: relative(process.cwd(), sourcePath),
    source_sha256: sourceDigest,
    deployed_sha256: deployedDigest,
    byte_identical: true,
    source_commit: sourceCommit,
    working_tree_dirty: dirtyTree !== '' && dirtyTree !== 'unavailable',
    deployer_address: account.address,
    gas: DEFAULT_DEPLOY_GAS.toString(),
    fee_value_wei: fees.feeValue?.toString?.() ?? String(fees.feeValue),
    receipt: summary,
    recorded_at: new Date().toISOString(),
  }
  const proofIndex = argv.indexOf('--proof')
  const proofPath = proofIndex === -1 ? undefined : argv[proofIndex + 1]
  if (proofPath) {
    const target = resolve(proofPath)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, `${JSON.stringify(proof, null, 2)}\n`)
    console.log('Proof written:', relative(process.cwd(), target))
  }

  console.log('DEPLOYED, FINALIZED AND BYTE-VERIFIED')
  console.log(`VITE_GENLAYER_NETWORK=${networkSelector}`)
  const envName = networkSelector === 'studioDevnet' ? 'VITE_CONTRACT_ADDRESS_STUDIO_DEV' : 'VITE_CONTRACT_ADDRESS'
  console.log(`${envName}=${address}`)
  if (explorerUrl) console.log('Contract explorer:', `${explorerUrl}/address/${address}`)
  console.log('Record the network, address, transaction hash, source commit and source digest in DEPLOYMENTS.md.')
  return proof
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error('Deployment failed:', error?.message ?? error)
    process.exitCode = 1
  })
}
