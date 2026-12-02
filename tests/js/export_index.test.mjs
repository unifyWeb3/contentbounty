import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  assertNoSecrets,
  buildEntityTransactions,
  exportIndex,
} from '../../scripts/export_index.mjs'

const BOUNTY = '0x1111111111111111111111111111111111111111'
const REGISTRY = '0x2222222222222222222222222222222222222222'
const CREATOR = '0x3333333333333333333333333333333333333333'

function writeJson(name, value) {
  const directory = mkdtempSync(join(tmpdir(), 'contentbounty-index-'))
  const path = join(directory, name)
  writeFileSync(path, JSON.stringify(value, null, 2))
  return path
}

const MANIFEST = {
  bounties: {
    approve: { bounty_id: 0 },
    dispute: { bounty_id: 1 },
  },
}

const LIVE_STATE = {
  network: 'studionet',
  evidence_commit: 'abc123',
  transactions: [
    { label: 'post:approve', hash: '0x' + 'a'.repeat(64) },
    { label: 'submit:approve', hash: '0x' + 'b'.repeat(64) },
    { label: 'evaluate:approve', hash: '0x' + 'c'.repeat(64) },
    { label: 'dispute:challenge', hash: '0x' + 'd'.repeat(64) },
    { label: 'registry:set-source', hash: '0x' + 'e'.repeat(64) },
  ],
  scenarios: {
    approve: { submission_id: 5 },
    dispute: { submission_id: 6, challenge_id: 7, appeal_id: 8, appeal_by: 'creator' },
  },
}

function fakeClient(overrides = {}) {
  const calls = []
  const bounty = {
    id: 0,
    title: 'A bounty',
    submission_count: 1,
    status: 'OPEN',
    reward: '1000000000000000000',
  }
  const submission = {
    id: 5,
    bounty_id: 0,
    creator: CREATOR,
    status: 'APPROVED',
    decision: 'APPROVE',
  }
  const records = {
    get_bounty_count: 1,
    get_submission_count: 1,
    get_dispute_count: 1,
    get_bounties_page: [bounty],
    get_submissions_page: [submission],
    get_submission_sources: [{ id: 1, uri: 'https://github.com/x' }],
    get_submission_verdict: { verdict_code: 'ALL_CRITERIA_MET' },
    get_reward_quote: { creator_payout: '1' },
    get_dispute_history: [{ id: 7, round: 1, status: 'UPHELD' }],
    get_reputation_ledger: [{ account: CREATOR, score: 5 }],
    get_escrow_accounting: { expected_native_balance: '1' },
    get_protocol_constants: { rubric_version: 'content-bounty-rubric-v3' },
    get_config: { owner: CREATOR, source_contract: BOUNTY, registry_version: 'content-bounty-registry-v1.1' },
    ...overrides,
  }
  return {
    calls,
    client: {
      async readContract({ address, functionName, args }) {
        calls.push({ address, functionName, args })
        const record = records[functionName]
        if (record === undefined) throw new Error(`Unexpected view ${functionName}`)
        return typeof record === 'function' ? record(args) : record
      },
      async getTransaction({ hash }) {
        return {
          hash,
          statusName: 'FINALIZED',
          resultName: 'MAJORITY_AGREE',
          txExecutionResultName: 'FINISHED_WITH_RETURN',
        }
      },
    },
  }
}

test('the entity map links every contract entity to its transaction labels', () => {
  const map = buildEntityTransactions(LIVE_STATE, MANIFEST)
  assert.deepEqual(map.bounty[0], ['post:approve'])
  assert.deepEqual(map.bounty[1], ['post:dispute'])
  assert.deepEqual(map.submission[5], [
    'submit:approve',
    'evaluate:approve',
    'claim:approve',
    'withdraw-reward:approve',
  ])
  assert.deepEqual(map.dispute[7], [
    'dispute:challenge',
    'dispute:review-challenge:attempt-1',
    'dispute:finalize-challenge',
    'dispute:withdraw-bond-1',
  ])
  assert.deepEqual(map.dispute[8], [
    'dispute:appeal-by-creator',
    'dispute:review-appeal:attempt-1',
    'dispute:finalize-appeal',
    'dispute:withdraw-bond-2',
  ])
  assert.deepEqual(map.registry, ['registry:set-source', 'registry:subscribe'])
})

test('the entity map tolerates a missing live state', () => {
  const map = buildEntityTransactions(null, null)
  assert.deepEqual(map.bounty, {})
  assert.deepEqual(map.submission, {})
  assert.deepEqual(map.dispute, {})
})

test('the index carries every bounty, submission, source, verdict and round', async () => {
  const { client, calls } = fakeClient()
  const index = await exportIndex({
    network: 'studionet',
    bountyAddress: BOUNTY,
    registryAddress: REGISTRY,
    clientImpl: () => client,
    liveStatePath: writeJson('state.json', LIVE_STATE),
    manifestPath: writeJson('manifest.json', MANIFEST),
    explorer: 'https://explorer-studio.genlayer.com',
  })

  assert.equal(index.network, 'studionet')
  assert.equal(index.chain_id, 61999)
  assert.equal(index.bounty_contract, BOUNTY)
  assert.equal(index.registry_contract, REGISTRY)
  assert.equal(index.counts.bounties, 1)
  assert.equal(index.counts.submissions, 1)
  assert.equal(index.counts.disputes, 1)
  assert.equal(index.bounties.length, 1)
  assert.equal(index.bounties[0].submissions.length, 1)
  assert.equal(index.bounties[0].submissions[0].sources.length, 1)
  assert.equal(index.bounties[0].submissions[0].verdict.verdict_code, 'ALL_CRITERIA_MET')
  assert.equal(index.bounties[0].submissions[0].dispute_rounds.length, 1)
  assert.equal(index.bounties[0].submissions[0].dispute_rounds[0].status, 'UPHELD')
  assert.equal(index.reputation_ledger.length, 1)
  assert.equal(index.source_run.live_state_commit, 'abc123')
  assert.ok(calls.every((call) => call.address === BOUNTY || call.address === REGISTRY))
})

test('every index read is pinned to the finalized transaction variant', async () => {
  const { client } = fakeClient()
  const variants = []
  const tracked = {
    ...client,
    async readContract(args) {
      variants.push(args.transactionHashVariant)
      return client.readContract(args)
    },
  }
  await exportIndex({
    network: 'studionet',
    bountyAddress: BOUNTY,
    registryAddress: REGISTRY,
    clientImpl: () => tracked,
    liveStatePath: writeJson('state.json', LIVE_STATE),
    manifestPath: writeJson('manifest.json', MANIFEST),
  })
  assert.ok(variants.length > 5)
  assert.deepEqual([...new Set(variants)], ['finalized'])
})

test('the index carries the finalized receipt of every linked transaction', async () => {
  const { client } = fakeClient()
  const index = await exportIndex({
    network: 'studionet',
    bountyAddress: BOUNTY,
    registryAddress: REGISTRY,
    clientImpl: () => client,
    liveStatePath: writeJson('state.json', LIVE_STATE),
    manifestPath: writeJson('manifest.json', MANIFEST),
    explorer: 'https://explorer-studio.genlayer.com',
  })
  const bountyTransactions = index.bounties[0].transactions
  assert.equal(bountyTransactions.length, 1)
  assert.equal(bountyTransactions[0].status_name, 'FINALIZED')
  assert.equal(bountyTransactions[0].result_name, 'MAJORITY_AGREE')
  assert.ok(bountyTransactions[0].explorer.startsWith('https://explorer-studio.genlayer.com/tx/'))
  assert.equal(index.registry_transactions.length, 1)
  assert.equal(index.registry_transactions[0].label, 'registry:set-source')
})

test('an unreadable receipt is recorded as unreadable instead of failing the export', async () => {
  const { client } = fakeClient()
  const failing = {
    ...client,
    async getTransaction() {
      throw new Error('rpc unavailable')
    },
  }
  const index = await exportIndex({
    network: 'studionet',
    bountyAddress: BOUNTY,
    registryAddress: REGISTRY,
    clientImpl: () => failing,
    liveStatePath: writeJson('state.json', LIVE_STATE),
    manifestPath: writeJson('manifest.json', MANIFEST),
  })
  assert.equal(index.bounties[0].transactions[0].status_name, 'UNREADABLE')
  assert.match(index.bounties[0].transactions[0].error, /rpc unavailable/)
})

test('the secret scan refuses a private key anywhere in the index', () => {
  assert.throws(
    () => assertNoSecrets({ nested: { value: '0x' + 'f'.repeat(64) } }),
    /looks like key material/,
  )
  assert.throws(() => assertNoSecrets(['0x' + '1'.repeat(64)]), /looks like key material/)
})

test('the secret scan refuses a field that is named like a secret', () => {
  assert.throws(
    () => assertNoSecrets({ private_key: 'not a key' }),
    /looks like a secret/,
  )
  assert.throws(
    () => assertNoSecrets({ record: { mnemonic: 'words' } }),
    /looks like a secret/,
  )
})

test('the secret scan accepts ordinary addresses and named public digests', () => {
  assert.doesNotThrow(() => assertNoSecrets({
    bounty_contract: BOUNTY,
    transaction_hash: '0x' + 'a'.repeat(64),
    evidence_sha256: '0x' + 'b'.repeat(64),
    bundle_digest: '0x' + 'c'.repeat(64),
    note: 'a public note',
  }))
})

test('the export refuses to write an index that carries key material', async () => {
  const { client } = fakeClient({
    get_protocol_constants: { deployer_private_key: '0x' + '2'.repeat(64) },
  })
  await assert.rejects(
    exportIndex({
      network: 'studionet',
      bountyAddress: BOUNTY,
      registryAddress: REGISTRY,
      clientImpl: () => client,
      liveStatePath: writeJson('state.json', LIVE_STATE),
      manifestPath: writeJson('manifest.json', MANIFEST),
    }),
    /looks like key material|looks like a secret/,
  )
})

test('the export works without a local live run', async () => {
  const { client } = fakeClient()
  const index = await exportIndex({
    network: 'studionet',
    bountyAddress: BOUNTY,
    registryAddress: REGISTRY,
    clientImpl: () => client,
    liveStatePath: join(tmpdir(), 'contentbounty-index-missing-state.json'),
    manifestPath: join(tmpdir(), 'contentbounty-index-missing-manifest.json'),
  })
  assert.deepEqual(index.bounties[0].transactions, [])
  assert.equal(index.source_run.transactions_recorded, 0)
})

test('the export does not attach another network\'s transactions', async () => {
  // The live run records Studionet transactions. An index of Studio-dev
  // must not carry those hashes, because they do not exist on that chain.
  const { client } = fakeClient()
  const index = await exportIndex({
    network: 'studioDevnet',
    bountyAddress: BOUNTY,
    registryAddress: REGISTRY,
    clientImpl: () => client,
    liveStatePath: writeJson('state.json', LIVE_STATE),
    manifestPath: writeJson('manifest.json', MANIFEST),
    explorer: 'https://explorer-studio-dev.genlayer.com',
  })
  assert.equal(index.network, 'studioDevnet')
  assert.equal(index.source_run.live_run_matches_network, false)
  assert.equal(index.source_run.transactions_recorded, 0)
  assert.equal(index.source_run.live_state_commit, '')
  assert.deepEqual(index.bounties[0].transactions, [])
  assert.deepEqual(index.registry_transactions, [])
})

test('the export attaches the live run when the network matches', async () => {
  const { client } = fakeClient()
  const index = await exportIndex({
    network: 'studionet',
    bountyAddress: BOUNTY,
    registryAddress: REGISTRY,
    clientImpl: () => client,
    liveStatePath: writeJson('state.json', { ...LIVE_STATE, network: 'studionet' }),
    manifestPath: writeJson('manifest.json', MANIFEST),
  })
  assert.equal(index.source_run.live_run_matches_network, true)
  assert.equal(index.source_run.transactions_recorded, 5)
  assert.equal(index.bounties[0].transactions.length, 1)
})
