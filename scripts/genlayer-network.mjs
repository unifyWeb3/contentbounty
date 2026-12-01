import { studionet, studioDevnet, testnetBradbury } from 'genlayer-js/chains'

// Studionet is the primary network for Milestone 2: it is the only GenLayer
// network whose GenLayer RPC (sim_*/gen_*) answered from this environment on
// 2026-11-30. Studio-dev is the byte-identical fallback. Bradbury's GenLayer
// RPC is retained in the map because the chain definition is still useful,
// but its public RPC is unreachable (see research.md).
export const DEFAULT_GENLAYER_NETWORK = 'studionet'

export const PERSISTENT_DEPLOYMENT_MODE = 'persistent'
export const STUDIO_DEPLOYMENT_MODE = 'studio-simulated'

export const SUPPORTED_GENLAYER_NETWORKS = Object.freeze({
  studionet,
  studioDevnet,
  testnetBradbury,
})

export const STUDIO_NETWORK_NAMES = Object.freeze(['studionet', 'studioDevnet'])

export function selectGenLayerNetwork(configured) {
  const selector = configured?.trim() || DEFAULT_GENLAYER_NETWORK
  if (!Object.hasOwn(SUPPORTED_GENLAYER_NETWORKS, selector)) {
    throw new Error(
      `Unsupported GenLayer network "${selector}". Expected one of: ${Object.keys(SUPPORTED_GENLAYER_NETWORKS).join(', ')}.`,
    )
  }
  return { name: selector, chain: SUPPORTED_GENLAYER_NETWORKS[selector] }
}

export function selectDeploymentMode(network, configuredMode) {
  const mode = configuredMode?.trim()
  if (!mode) {
    throw new Error(
      'GENLAYER_DEPLOY_MODE is required. Use persistent for a persistent network or studio-simulated for Studionet/Studio-dev.',
    )
  }
  if (![PERSISTENT_DEPLOYMENT_MODE, STUDIO_DEPLOYMENT_MODE].includes(mode)) {
    throw new Error(
      `GENLAYER_DEPLOY_MODE "${mode}" is not valid. Use ${PERSISTENT_DEPLOYMENT_MODE} or ${STUDIO_DEPLOYMENT_MODE}.`,
    )
  }
  const isStudio = STUDIO_NETWORK_NAMES.includes(network)
  if (isStudio && mode !== STUDIO_DEPLOYMENT_MODE) {
    throw new Error(
      `${network} has simulated balances; GENLAYER_DEPLOY_MODE must be ${STUDIO_DEPLOYMENT_MODE}.`,
    )
  }
  if (!isStudio && mode !== PERSISTENT_DEPLOYMENT_MODE) {
    throw new Error(
      `${network} is a persistent network; GENLAYER_DEPLOY_MODE must be ${PERSISTENT_DEPLOYMENT_MODE}.`,
    )
  }
  return {
    mode,
    persistent: mode === PERSISTENT_DEPLOYMENT_MODE,
    balancesSimulated: mode === STUDIO_DEPLOYMENT_MODE,
  }
}
