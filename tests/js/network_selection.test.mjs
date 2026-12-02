import assert from 'node:assert/strict'
import test from 'node:test'
import { studioDevnet, studionet, testnetBradbury } from 'genlayer-js/chains'
import {
  selectDeploymentMode,
  selectGenLayerNetwork,
  SUPPORTED_GENLAYER_NETWORKS,
} from '../../scripts/genlayer-network.mjs'

test('network selection defaults to Studionet, the measured working network', () => {
  assert.deepEqual(selectGenLayerNetwork(), { name: 'studionet', chain: studionet })
  assert.deepEqual(selectGenLayerNetwork('studionet'), { name: 'studionet', chain: studionet })
  assert.deepEqual(selectGenLayerNetwork('studioDevnet'), { name: 'studioDevnet', chain: studioDevnet })
})

test('the supported map contains exactly the three documented networks', () => {
  assert.deepEqual(Object.keys(SUPPORTED_GENLAYER_NETWORKS), ['studionet', 'studioDevnet', 'testnetBradbury'])
})

test('network selection rejects unsupported and misspelled values', () => {
  assert.throws(() => selectGenLayerNetwork('localnet'), /Unsupported GenLayer network/)
  assert.throws(() => selectGenLayerNetwork('Studionet'), /Unsupported GenLayer network/)
  assert.throws(() => selectGenLayerNetwork('studio-dev'), /Unsupported GenLayer network/)
  assert.throws(() => selectGenLayerNetwork('testnetAsimov'), /Unsupported GenLayer network/)
})

test('Bradbury selection retains the complete official chain configuration', () => {
  const selected = selectGenLayerNetwork('testnetBradbury')
  assert.equal(selected.chain.id, 4221)
  assert.equal(selected.chain.rpcUrls.default.http[0], 'https://rpc.testnet-chain.genlayer.com')
  assert.equal(selected.chain.consensusMainContract.address, testnetBradbury.consensusMainContract.address)
})

test('Studio networks carry simulated balances', () => {
  assert.deepEqual(selectDeploymentMode('studionet', 'studio-simulated'), {
    mode: 'studio-simulated',
    persistent: false,
    balancesSimulated: true,
  })
  assert.deepEqual(selectDeploymentMode('studioDevnet', 'studio-simulated'), {
    mode: 'studio-simulated',
    persistent: false,
    balancesSimulated: true,
  })
  assert.deepEqual(selectDeploymentMode('testnetBradbury', 'persistent'), {
    mode: 'persistent',
    persistent: true,
    balancesSimulated: false,
  })
})

test('deployment modes fail loudly instead of silently crossing network classes', () => {
  assert.throws(() => selectDeploymentMode('studionet', 'persistent'), /simulated balances/)
  assert.throws(() => selectDeploymentMode('testnetBradbury', 'studio-simulated'), /persistent network/)
  assert.throws(() => selectDeploymentMode('studionet', ''), /GENLAYER_DEPLOY_MODE is required/)
  assert.throws(() => selectDeploymentMode('studionet', 'studio'), /not valid/)
})
