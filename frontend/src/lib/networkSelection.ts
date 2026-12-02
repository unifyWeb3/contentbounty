import { studioDevnet, studionet, testnetBradbury } from 'genlayer-js/chains'

/**
 * Studionet is the default because it is the only network in this project
 * where a GenLayer Intelligent Contract has been deployed, exercised end to
 * end, and byte-verified. Bradbury stays selectable for the archived
 * baseline, but it is not the default any more.
 */
export const DEFAULT_GENLAYER_NETWORK = 'studionet'

export const SUPPORTED_GENLAYER_NETWORKS = {
  studionet,
  studioDevnet,
  testnetBradbury,
} as const

export type SupportedGenLayerNetwork = keyof typeof SUPPORTED_GENLAYER_NETWORKS

/**
 * The `genlayer-js` chain definition for Studionet points at an explorer
 * deployment that answers 503. These are the explorer hosts that were
 * observed serving contract and transaction pages.
 */
export const GENLAYER_EXPLORERS: Record<SupportedGenLayerNetwork, string> = {
  studionet: 'https://explorer-studio.genlayer.com',
  studioDevnet: 'https://explorer-studio-dev.genlayer.com',
  testnetBradbury: 'https://scan.testnet-chain.genlayer.com',
}

/**
 * Studionet and Studio-dev hold temporary state and faucet-simulated GEN.
 * The label says so in the interface, because a reader must not mistake a
 * smoke deployment for a funded production deployment.
 */
export const TEMPORARY_NETWORKS: SupportedGenLayerNetwork[] = ['studionet', 'studioDevnet']

export function selectGenLayerNetwork(configured?: string) {
  const selector = configured?.trim() || DEFAULT_GENLAYER_NETWORK
  if (!Object.prototype.hasOwnProperty.call(SUPPORTED_GENLAYER_NETWORKS, selector)) {
    throw new Error(
      `Unsupported GenLayer network "${selector}". Expected one of: ${Object.keys(SUPPORTED_GENLAYER_NETWORKS).join(', ')}.`,
    )
  }
  const name = selector as SupportedGenLayerNetwork
  return {
    name,
    chain: SUPPORTED_GENLAYER_NETWORKS[name],
    explorer: GENLAYER_EXPLORERS[name].replace(/\/$/, ''),
    temporary: TEMPORARY_NETWORKS.includes(name),
  }
}
