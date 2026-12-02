#!/usr/bin/env node
/**
 * Export a verifiable index of a deployed ContentBounty deployment.
 *
 *   node scripts/export_index.mjs --network studionet \
 *     --bounty 0x... --registry 0x... --out docs/proofs/index-studionet.json
 *
 * The index contains every bounty, every submission with its committed
 * sources and verdict, every dispute round, the reputation ledger and the
 * escrow accounting, all read from finalized chain state. Where a local live
 * run recorded the transaction that created an entity, the index also carries
 * that transaction hash and its independently re-read finalized receipt.
 *
 * The exporter refuses to write a file that contains anything that looks like
 * key material, and it never reads the key directory.
 */
import { existsSync, readFileSync } from 'node:fs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createClient } from 'genlayer-js'
import { installResilientFetch } from './resilient-fetch.mjs'
import { selectGenLayerNetwork } from './genlayer-network.mjs'

installResilientFetch()

const PAGE_SIZE = 50
const FINALIZED = 'finalized'

const HEX_64 = /^0x[0-9a-fA-F]{64}$/
const HEX_40 = /0x[0-9a-fA-F]{40}/
const SECRET_KEY_NAMES = /private|secret|mnemonic|seed|passphrase|api[_-]?key/i
// Public digests are 32 bytes too, so a hash is only trusted when the field
// name says so. A 32-byte value in an unnamed field is treated as key
// material and refuses the export.
const PUBLIC_DIGEST_NAMES = /(^|_)(hash|sha256|sha_256|digest|txid|commit)$/i

export function argumentValue(flag) {
  const index = process.argv.indexOf(flag)
  return index === -1 ? undefined : process.argv[index + 1]
}

/**
 * Refuse to publish an index that carries key material.
 *
 * The exporter reads public chain state, so a private key can only appear
 * through a bug or a poisoned input. The check is deliberately blunt: a value
 * that is exactly 32 bytes of hex in a field that is not named like a public
 * digest, or any field that is named like a secret, fails the export. A URL
 * that carries a public transaction hash is not key material.
 */
export function assertNoSecrets(value, path = 'index', key = '') {
  if (typeof value === 'string') {
    if (SECRET_KEY_NAMES.test(key)) {
      throw new Error(`Refusing to write ${path}: the field name looks like a secret`)
    }
    if (HEX_64.test(value) && !PUBLIC_DIGEST_NAMES.test(key)) {
      throw new Error(`Refusing to write ${path}: the value looks like key material`)
    }
    if (SECRET_KEY_NAMES.test(value) && HEX_40.test(value)) {
      throw new Error(`Refusing to write ${path}: the value looks like a credential`)
    }
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoSecrets(item, `${path}[${index}]`, key))
    return
  }
  if (value && typeof value === 'object') {
    for (const [childKey, item] of Object.entries(value)) {
      if (SECRET_KEY_NAMES.test(childKey)) {
        throw new Error(`Refusing to write ${path}.${childKey}: the field name looks like a secret`)
      }
      assertNoSecrets(item, `${path}.${childKey}`, childKey)
    }
  }
}

/**
 * Map the labels recorded by the live harness onto contract entities.
 *
 * The harness records one label per transaction. The mapping is what turns a
 * flat transaction list into a per-entity provenance chain.
 */
export function buildEntityTransactions(liveState, manifest) {
  const scenarios = liveState?.scenarios ?? {}
  const bounties = manifest?.bounties ?? {}
  const map = {
    bounty: {},
    submission: {},
    dispute: {},
    registry: [],
  }
  for (const [name, spec] of Object.entries(bounties)) {
    map.bounty[spec.bounty_id] = [`post:${name}`]
  }
  for (const [name, scenario] of Object.entries(scenarios)) {
    if (!scenario || typeof scenario !== 'object') continue
    if (scenario.submission_id !== undefined) {
      map.submission[scenario.submission_id] = [
        `submit:${name}`,
        `evaluate:${name}`,
        `claim:${name}`,
        `withdraw-reward:${name}`,
      ]
    }
    if (scenario.challenge_id !== undefined) {
      map.dispute[scenario.challenge_id] = [
        `${name}:challenge`,
        `${name}:review-challenge:attempt-1`,
        `${name}:finalize-challenge`,
        `${name}:withdraw-bond-1`,
      ]
    }
    if (scenario.appeal_id !== undefined) {
      map.dispute[scenario.appeal_id] = [
        `${name}:appeal-by-${scenario.appeal_by}`,
        `${name}:review-appeal:attempt-1`,
        `${name}:finalize-appeal`,
        `${name}:withdraw-bond-2`,
      ]
    }
    if (scenario.escalation_id !== undefined) {
      map.dispute[scenario.escalation_id] = [
        `${name}:escalate-by-${scenario.escalation_by}`,
        `${name}:review-escalation:attempt-1`,
        `${name}:finalize-escalation`,
        `${name}:withdraw-bond-3`,
      ]
    }
  }
  map.registry.push('registry:set-source', 'registry:subscribe')
  return map
}

function labelsFor(map, kind, id) {
  return (map[kind]?.[id] ?? []).filter(Boolean)
}

/**
 * Export the index.
 *
 * `clientImpl` and `state` are injected so the tests can drive the exporter
 * without a network.
 */
export async function exportIndex({
  network,
  bountyAddress,
  registryAddress,
  clientImpl = createClient,
  liveStatePath = resolve('docs/proofs/live-v3-state.json'),
  manifestPath = resolve('docs/proofs/live-v3-manifest.json'),
  explorer = '',
}) {
  const { name, chain } = selectGenLayerNetwork(network)
  const client = clientImpl({ chain })
  const read = async (address, functionName, args = []) => client.readContract({
    address,
    functionName,
    args,
    transactionHashVariant: FINALIZED,
  })

  const liveState = existsSync(liveStatePath) ? JSON.parse(readFileSync(liveStatePath, 'utf8')) : null
  const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null
  // The local live run records transactions on one network only. Linking
  // them into an index of a different network would attach hashes that do
  // not exist on that chain, so the provenance is only attached when the
  // run and the export describe the same network.
  const liveRunMatchesNetwork = liveState?.network === name
  const entityTransactions = liveRunMatchesNetwork
    ? buildEntityTransactions(liveState, manifest)
    : buildEntityTransactions(null, null)
  const transactionsByLabel = new Map(
    (liveRunMatchesNetwork ? liveState?.transactions ?? [] : []).map((entry) => [entry.label, entry]),
  )

  const receipts = new Map()
  const receiptFor = async (label) => {
    if (!label || !transactionsByLabel.has(label)) return null
    const entry = transactionsByLabel.get(label)
    if (receipts.has(entry.hash)) return receipts.get(entry.hash)
    let record = null
    try {
      const transaction = await client.getTransaction({ hash: entry.hash })
      record = {
        hash: entry.hash,
        label: entry.label,
        explorer: explorer ? `${explorer.replace(/\/$/, '')}/tx/${entry.hash}` : '',
        status_name: transaction?.statusName ?? transaction?.status_name ?? '',
        result_name: transaction?.resultName ?? transaction?.result_name ?? '',
        execution_result_name: transaction?.txExecutionResultName ?? transaction?.tx_execution_result_name ?? '',
      }
    } catch (error) {
      record = {
        hash: entry.hash,
        label: entry.label,
        explorer: explorer ? `${explorer.replace(/\/$/, '')}/tx/${entry.hash}` : '',
        status_name: 'UNREADABLE',
        result_name: '',
        execution_result_name: '',
        error: error instanceof Error ? error.message : String(error),
      }
    }
    receipts.set(entry.hash, record)
    return record
  }

  const transactionsFor = async (kind, id) => {
    const out = []
    for (const label of labelsFor(entityTransactions, kind, id)) {
      const receipt = await receiptFor(label)
      if (receipt) out.push(receipt)
    }
    return out
  }

  const bountyCount = Number(await read(bountyAddress, 'get_bounty_count'))
  const submissionCount = Number(await read(bountyAddress, 'get_submission_count'))
  const disputeCount = Number(await read(bountyAddress, 'get_dispute_count'))

  const bounties = []
  for (let offset = 0; offset < bountyCount; offset += PAGE_SIZE) {
    const page = await read(bountyAddress, 'get_bounties_page', [offset, PAGE_SIZE])
    for (const bounty of page) {
      const submissions = []
      const submissionTotal = Number(bounty.submission_count ?? 0)
      for (let submissionOffset = 0; submissionOffset < submissionTotal; submissionOffset += PAGE_SIZE) {
        const submissionPage = await read(bountyAddress, 'get_submissions_page', [bounty.id, submissionOffset, PAGE_SIZE])
        for (const submission of submissionPage) {
          const sources = await read(bountyAddress, 'get_submission_sources', [submission.id])
          const verdict = await read(bountyAddress, 'get_submission_verdict', [submission.id])
          const quote = await read(bountyAddress, 'get_reward_quote', [submission.id])
          const history = await read(bountyAddress, 'get_dispute_history', [submission.id])
          const rounds = []
          for (const dispute of history) {
            rounds.push({
              ...dispute,
              transactions: await transactionsFor('dispute', Number(dispute.id)),
            })
          }
          submissions.push({
            ...submission,
            sources,
            verdict,
            reward_quote: quote,
            dispute_rounds: rounds,
            transactions: await transactionsFor('submission', Number(submission.id)),
          })
        }
      }
      bounties.push({
        ...bounty,
        submissions,
        transactions: await transactionsFor('bounty', Number(bounty.id)),
      })
    }
  }

  const reputation = []
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await read(bountyAddress, 'get_reputation_ledger', [offset, PAGE_SIZE])
    reputation.push(...page)
    if (page.length < PAGE_SIZE) break
  }

  const index = {
    exported_at: new Date().toISOString(),
    network: name,
    chain_id: chain.id,
    rpc_url: chain.rpcUrls.default.http[0],
    explorer: explorer.replace(/\/$/, ''),
    bounty_contract: bountyAddress,
    registry_contract: registryAddress,
    counts: {
      bounties: bountyCount,
      submissions: submissionCount,
      disputes: disputeCount,
      reputation_entries: reputation.length,
    },
    protocol_constants: await read(bountyAddress, 'get_protocol_constants'),
    escrow_accounting: await read(bountyAddress, 'get_escrow_accounting'),
    registry_config: await read(registryAddress, 'get_config'),
    registry_transactions: (await Promise.all(entityTransactions.registry.map((label) => receiptFor(label)))).filter(Boolean),
    reputation_ledger: reputation,
    bounties,
    source_run: {
      live_state_commit: liveRunMatchesNetwork ? liveState?.evidence_commit ?? '' : '',
      transactions_recorded: liveRunMatchesNetwork ? liveState?.transactions?.length ?? 0 : 0,
      live_run_matches_network: liveRunMatchesNetwork,
    },
  }

  assertNoSecrets(index)
  return index
}

if (process.argv[1]?.endsWith('export_index.mjs')) {
  const network = argumentValue('--network') || process.env.GENLAYER_NETWORK?.trim()
  const bountyAddress = argumentValue('--bounty') || process.env.VITE_CONTRACT_ADDRESS?.trim()
  const registryAddress = argumentValue('--registry') || process.env.VITE_REGISTRY_ADDRESS?.trim()
  const out = argumentValue('--out') || resolve('docs/proofs/index.json')
  const explorer = argumentValue('--explorer') || ''
  if (!network || !bountyAddress || !registryAddress) {
    console.error('Usage: node scripts/export_index.mjs --network <selector> --bounty <address> --registry <address> [--out <file>] [--explorer <url>]')
    process.exitCode = 1
  } else {
    try {
      const index = await exportIndex({ network, bountyAddress, registryAddress, explorer })
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, `${JSON.stringify(index, null, 2)}\n`)
      console.log(JSON.stringify({
        out,
        network: index.network,
        chain_id: index.chain_id,
        counts: index.counts,
        transactions_recorded: index.source_run.transactions_recorded,
      }, null, 2))
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    }
  }
}
