import { describe, expect, it } from 'vitest'
import { studioDevnet, studionet, testnetBradbury } from 'genlayer-js/chains'
import {
  DEFAULT_GENLAYER_NETWORK,
  GENLAYER_EXPLORERS,
  SUPPORTED_GENLAYER_NETWORKS,
  TEMPORARY_NETWORKS,
  selectGenLayerNetwork,
} from './networkSelection'

describe('selectGenLayerNetwork', () => {
  it('defaults an unset or blank selector to Studionet', () => {
    expect(selectGenLayerNetwork().name).toBe(DEFAULT_GENLAYER_NETWORK)
    expect(selectGenLayerNetwork('  ').name).toBe(DEFAULT_GENLAYER_NETWORK)
    expect(selectGenLayerNetwork().chain).toBe(studionet)
  })

  it.each([
    ['studionet', studionet],
    ['studioDevnet', studioDevnet],
    ['testnetBradbury', testnetBradbury],
  ] as const)('returns the complete official %s chain object', (name, chain) => {
    const selected = selectGenLayerNetwork(name)
    expect(selected.chain).toBe(SUPPORTED_GENLAYER_NETWORKS[name])
    expect(selected.chain.consensusMainContract.address).toBe(chain.consensusMainContract.address)
    expect(selected.chain.rpcUrls.default.http[0]).toBe(chain.rpcUrls.default.http[0])
  })

  it('rejects unsupported or differently-cased selectors', () => {
    expect(() => selectGenLayerNetwork('localnet')).toThrow('Unsupported GenLayer network')
    expect(() => selectGenLayerNetwork('Studionet')).toThrow('Unsupported GenLayer network')
    expect(() => selectGenLayerNetwork('testnetAsimov')).toThrow('Unsupported GenLayer network')
  })

  it('marks Studionet and Studio-dev as temporary networks', () => {
    expect(selectGenLayerNetwork('studionet').temporary).toBe(true)
    expect(selectGenLayerNetwork('studioDevnet').temporary).toBe(true)
    expect(selectGenLayerNetwork('testnetBradbury').temporary).toBe(false)
    expect(TEMPORARY_NETWORKS).toEqual(['studionet', 'studioDevnet'])
  })

  it('publishes an explorer host for every supported network', () => {
    for (const name of Object.keys(SUPPORTED_GENLAYER_NETWORKS) as Array<keyof typeof SUPPORTED_GENLAYER_NETWORKS>) {
      expect(selectGenLayerNetwork(name).explorer).toBe(GENLAYER_EXPLORERS[name])
      expect(GENLAYER_EXPLORERS[name]).toMatch(/^https:\/\//)
      expect(GENLAYER_EXPLORERS[name]).not.toMatch(/\/$/)
    }
  })

  it('uses the Studionet explorer that was observed serving pages', () => {
    expect(GENLAYER_EXPLORERS.studionet).toBe('https://explorer-studio.genlayer.com')
    expect(GENLAYER_EXPLORERS.studioDevnet).toBe('https://explorer-studio-dev.genlayer.com')
  })

  it('retains the official Bradbury execution configuration', () => {
    const bradbury = selectGenLayerNetwork('testnetBradbury').chain
    expect(bradbury.id).toBe(4221)
    expect(bradbury.rpcUrls.default.http[0]).toBe('https://rpc.testnet-chain.genlayer.com')
    expect(bradbury.consensusMainContract.address).toBe(testnetBradbury.consensusMainContract.address)
  })

  it('pins Studionet to chain 61999 and Studio-dev to chain 61997', () => {
    expect(selectGenLayerNetwork('studionet').chain.id).toBe(61999)
    expect(selectGenLayerNetwork('studionet').chain.rpcUrls.default.http[0]).toBe('https://studio.genlayer.com/api')
    expect(selectGenLayerNetwork('studioDevnet').chain.id).toBe(61997)
    expect(selectGenLayerNetwork('studioDevnet').chain.rpcUrls.default.http[0]).toBe('https://studio-dev.genlayer.com/api')
  })
})
