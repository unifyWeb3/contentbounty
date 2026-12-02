import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { verifyDeployment } from '../../scripts/verify_deployment.mjs'
import { configureRegistry, readDeployerKey, registryKeyPath } from '../../scripts/configure_registry.mjs'

const BOUNTY = '0x1111111111111111111111111111111111111111'
const REGISTRY = '0x2222222222222222222222222222222222222222'
const OWNER = '0x3333333333333333333333333333333333333333'
const ZERO = '0x0000000000000000000000000000000000000000'

function writeSource(name, body) {
  const directory = mkdtempSync(join(tmpdir(), 'contentbounty-deploy-'))
  const path = join(directory, name)
  writeFileSync(path, body)
  return path
}

function digest(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function fakeClient(overrides = {}) {
  const calls = []
  const records = {
    get_protocol_constants: { rubric_version: 'content-bounty-rubric-v3' },
    get_config: {
      owner: OWNER,
      source_contract: BOUNTY,
      configured_at: 1796188001,
      registry_version: 'content-bounty-registry-v1.1',
    },
    resolve_bounty: { source_status: 'OK', source_detail: '', title: 'A bounty' },
    ...overrides,
  }
  return {
    calls,
    client: {
      async getContractCode(address) {
        calls.push({ method: 'getContractCode', address })
        return overrides.code ?? 'contract source'
      },
      async readContract({ address, functionName, args }) {
        calls.push({ method: 'readContract', address, functionName, args })
        const record = records[functionName]
        if (record === undefined) throw new Error(`Unexpected view ${functionName}`)
        return record
      },
    },
  }
}

test('the verifier compares the deployed code with the repository source', async () => {
  const source = 'contract source\n'
  const { client, calls } = fakeClient()
  const result = await verifyDeployment({
    network: 'studionet',
    bountyAddress: BOUNTY,
    registryAddress: REGISTRY,
    bountySourcePath: writeSource('bounty.py', source),
    registrySourcePath: writeSource('registry.py', 'registry source\n'),
    clientImpl: () => ({
      ...client,
      async getContractCode(address) {
        calls.push({ method: 'getContractCode', address })
        return address === BOUNTY ? source : 'registry source\n'
      },
    }),
  })
  assert.equal(result.allByteIdentical, true)
  assert.equal(result.findings[0].deployedSha256, digest(source))
  assert.equal(result.findings[0].expectedSha256, digest(source))
  assert.equal(result.findings[0].byteIdentical, true)
  assert.equal(result.network, 'studionet')
  assert.equal(result.chainId, 61999)
})

test('the verifier fails when the deployed code differs from the source', async () => {
  const { client } = fakeClient()
  const result = await verifyDeployment({
    network: 'studionet',
    bountyAddress: BOUNTY,
    registryAddress: REGISTRY,
    bountySourcePath: writeSource('bounty.py', 'contract source\n'),
    registrySourcePath: writeSource('registry.py', 'registry source\n'),
    clientImpl: () => client,
  })
  assert.equal(result.findings[0].byteIdentical, false)
  assert.equal(result.allByteIdentical, false)
})

test('the verifier reports the registry wiring', async () => {
  const { client } = fakeClient()
  const result = await verifyDeployment({
    network: 'studionet',
    bountyAddress: BOUNTY,
    registryAddress: REGISTRY,
    bountySourcePath: writeSource('bounty.py', 'contract source\n'),
    registrySourcePath: writeSource('registry.py', 'registry source\n'),
    clientImpl: () => client,
  })
  assert.equal(result.registry.sourceContractMatchesBounty, true)
  assert.equal(result.registry.source_contract, BOUNTY)
  assert.equal(result.firstBountyResolution.source_status, 'OK')
})

test('the verifier reports a registry that points somewhere else', async () => {
  const { client } = fakeClient({
    get_config: {
      owner: OWNER,
      source_contract: '0x4444444444444444444444444444444444444444',
      configured_at: 1,
      registry_version: 'content-bounty-registry-v1.1',
    },
  })
  const result = await verifyDeployment({
    network: 'studionet',
    bountyAddress: BOUNTY,
    registryAddress: REGISTRY,
    bountySourcePath: writeSource('bounty.py', 'contract source\n'),
    registrySourcePath: writeSource('registry.py', 'registry source\n'),
    clientImpl: () => client,
  })
  assert.equal(result.registry.sourceContractMatchesBounty, false)
})

test('the verifier pins every read to finalized state', async () => {
  const variants = []
  const { client } = fakeClient()
  await verifyDeployment({
    network: 'studionet',
    bountyAddress: BOUNTY,
    registryAddress: REGISTRY,
    bountySourcePath: writeSource('bounty.py', 'contract source\n'),
    registrySourcePath: writeSource('registry.py', 'registry source\n'),
    clientImpl: () => ({
      ...client,
      async readContract(args) {
        variants.push(args.transactionHashVariant)
        return client.readContract(args)
      },
    }),
  })
  assert.deepEqual([...new Set(variants)], ['finalized'])
})

test('the verifier refuses an unsupported network', async () => {
  const { client } = fakeClient()
  await assert.rejects(
    verifyDeployment({
      network: 'mainnet',
      bountyAddress: BOUNTY,
      registryAddress: REGISTRY,
      bountySourcePath: writeSource('bounty.py', 'contract source\n'),
      registrySourcePath: writeSource('registry.py', 'registry source\n'),
      clientImpl: () => client,
    }),
    /Unsupported GenLayer network/,
  )
})

test('the registry configurator writes the source once and reads it back', async () => {
  const sent = []
  let configured = false
  const client = {
    async readContract({ functionName }) {
      if (functionName === 'get_config') {
        return {
          owner: OWNER,
          source_contract: configured ? BOUNTY : ZERO,
          configured_at: 1,
          registry_version: 'content-bounty-registry-v1.1',
        }
      }
      throw new Error(`Unexpected view ${functionName}`)
    },
    async estimateTransactionFees() {
      return { feeValue: 1n }
    },
    async writeContract(args) {
      sent.push(args)
      configured = true
      return '0x' + 'a'.repeat(64)
    },
    async waitForTransactionReceipt() {
      return { statusName: 'FINALIZED', resultName: 'MAJORITY_AGREE', txExecutionResultName: 'FINISHED_WITH_RETURN' }
    },
  }
  const result = await configureRegistry({
    network: 'studionet',
    registryAddress: REGISTRY,
    bountyAddress: BOUNTY,
    privateKey: '0x' + '1'.repeat(64),
    clientImpl: () => client,
    accountImpl: () => ({ address: OWNER }),
  })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].functionName, 'set_source_contract')
  assert.deepEqual(sent[0].args, [BOUNTY])
  assert.equal(result.alreadyConfigured, false)
  assert.equal(result.config.source_contract, BOUNTY)
})

test('the registry configurator refuses a malformed address', async () => {
  await assert.rejects(
    configureRegistry({
      network: 'studionet',
      registryAddress: 'not-an-address',
      bountyAddress: BOUNTY,
      privateKey: '0x' + '1'.repeat(64),
    }),
    /not a 20-byte hex address/,
  )
  await assert.rejects(
    configureRegistry({
      network: 'studionet',
      registryAddress: REGISTRY,
      bountyAddress: '0x123',
      privateKey: '0x' + '1'.repeat(64),
    }),
    /not a 20-byte hex address/,
  )
})

test('the registry configurator refuses to reconfigure a registry that points elsewhere', async () => {
  const client = {
    async readContract() {
      return {
        owner: OWNER,
        source_contract: '0x4444444444444444444444444444444444444444',
        configured_at: 1,
        registry_version: 'content-bounty-registry-v1.1',
      }
    },
  }
  await assert.rejects(
    configureRegistry({
      network: 'studionet',
      registryAddress: REGISTRY,
      bountyAddress: BOUNTY,
      privateKey: '0x' + '1'.repeat(64),
      clientImpl: () => client,
      accountImpl: () => ({ address: OWNER }),
    }),
    /already configured/,
  )
})

test('the registry configurator accepts a registry that already points at the bounty', async () => {
  let wrote = false
  const client = {
    async readContract() {
      return {
        owner: OWNER,
        source_contract: BOUNTY,
        configured_at: 1,
        registry_version: 'content-bounty-registry-v1.1',
      }
    },
    async writeContract() {
      wrote = true
      return '0x' + 'a'.repeat(64)
    },
  }
  const result = await configureRegistry({
    network: 'studionet',
    registryAddress: REGISTRY,
    bountyAddress: BOUNTY,
    privateKey: '0x' + '1'.repeat(64),
    clientImpl: () => client,
    accountImpl: () => ({ address: OWNER }),
  })
  assert.equal(result.alreadyConfigured, true)
  assert.equal(result.transactionHash, null)
  assert.equal(wrote, false)
})

test('the deployer key is read from the gitignored key directory', () => {
  assert.equal(registryKeyPath('/tmp/keys'), '/tmp/keys/deployer.key')
  const directory = mkdtempSync(join(tmpdir(), 'contentbounty-keys-'))
  writeFileSync(join(directory, 'deployer.key'), '0x' + '2'.repeat(64) + '\n')
  assert.equal(readDeployerKey(directory), '0x' + '2'.repeat(64))
})

test('the deployer key reader refuses a malformed key file', () => {
  const directory = mkdtempSync(join(tmpdir(), 'contentbounty-keys-'))
  writeFileSync(join(directory, 'deployer.key'), 'not-a-key')
  assert.throws(() => readDeployerKey(directory), /Malformed key file/)
})

test('the deployer key reader refuses a missing key file', () => {
  const directory = mkdtempSync(join(tmpdir(), 'contentbounty-keys-'))
  assert.throws(() => readDeployerKey(directory), /Missing/)
})
