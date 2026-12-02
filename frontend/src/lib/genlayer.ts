import { selectGenLayerNetwork } from './networkSelection'

const selectedNetwork = selectGenLayerNetwork(import.meta.env.VITE_GENLAYER_NETWORK as string | undefined)

export const NETWORK_SELECTOR = selectedNetwork.name
export const NETWORK = selectedNetwork.chain
export const NETWORK_IS_TEMPORARY = selectedNetwork.temporary
export const NETWORK_LABEL = NETWORK_IS_TEMPORARY
  ? `${NETWORK.name} (temporary state · faucet GEN)`
  : NETWORK.name
export const RPC_URL = NETWORK.rpcUrls.default.http[0]
export const EXPLORER_URL = selectedNetwork.explorer
export const CONTRACT_ADDRESS = ((import.meta.env.VITE_CONTRACT_ADDRESS as string | undefined)?.trim() || '') as `0x${string}`
export const REGISTRY_ADDRESS = ((import.meta.env.VITE_REGISTRY_ADDRESS as string | undefined)?.trim() || '') as `0x${string}`

export function isDeployedAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value)
}

export const walletChainParameters = {
  chainId: `0x${Number(NETWORK.id).toString(16)}`,
  chainName: NETWORK.name,
  nativeCurrency: NETWORK.nativeCurrency,
  rpcUrls: [RPC_URL],
  blockExplorerUrls: [EXPLORER_URL],
}
