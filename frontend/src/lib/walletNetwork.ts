import { decodeFunctionResult, encodeFunctionData, type Abi } from 'viem'
import type { GenLayerChain } from 'genlayer-js/types'

export interface EthereumProvider {
  request(args: { method: string; params?: unknown[] | Record<string, unknown> }): Promise<unknown>
}

export type RpcRequest = (method: string, params?: unknown[]) => Promise<unknown>

export interface WalletNetworkVerification {
  chainId: string
  /**
   * Set only for a chain whose id is shared with another network. The Studio
   * networks expose their consensus system contract through GenVM, not as EVM
   * bytecode, so `eth_getCode` returns `0x` there and the probe is not
   * applicable. On chain 4221 the probe is what distinguishes the two
   * networks that answer to the same id.
   */
  consensusAddress?: string
  consensusProbe?: 'VERSION' | 'getContracts'
  consensusVersion?: string
  referenceConsensusVersion?: string
  latestCommonBlockNumber?: string
  latestCommonBlockHash?: string
  confirmedBlockNumber?: string
  confirmedBlockHash?: string
  /** @deprecated Alias for latestCommonBlockNumber. */
  comparedBlockNumber?: string
  /** @deprecated Alias for latestCommonBlockHash. */
  comparedBlockHash?: string
  comparedHeadLag?: string
}

export class WalletNetworkPreflightError extends Error {
  constructor(
    public readonly code:
      | 'CHAIN_ID_MISMATCH'
      | 'CONSENSUS_CODE_MISSING'
      | 'CONSENSUS_PROBE_FAILED'
      | 'AMBIGUOUS_SHARED_CHAIN'
      | 'CONSENSUS_IDENTITY_MISMATCH'
      | 'RPC_FAILURE',
    message: string,
  ) {
    super(message)
    this.name = 'WalletNetworkPreflightError'
  }
}

const SHARED_TESTNET_CHAIN_ID = 4221
/** Maximum accepted head difference while two RPCs are sampled. */
export const MAX_SHARED_CHAIN_HEAD_LAG = 3n
/** Confirmations left behind both sampled heads before comparing identity. */
export const SHARED_CHAIN_CONFIRMATION_MARGIN = 2n

function expectedChainId(chain: GenLayerChain) {
  return `0x${Number(chain.id).toString(16)}`
}

function normalizeHex(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function isNonemptyCode(value: unknown): value is string {
  const code = normalizeHex(value)
  return /^0x[0-9a-f]+$/.test(code) && code.length > 2 && code.length % 2 === 0
}

function parseHexQuantity(value: unknown, label: string): bigint {
  const normalized = normalizeHex(value)
  if (!/^0x[0-9a-f]+$/.test(normalized)) {
    throw new Error(`${label} returned an invalid hex quantity`)
  }
  return BigInt(normalized)
}

function blockHash(value: unknown, label: string): string {
  if (!value || typeof value !== 'object') throw new Error(`${label} returned no block`)
  const hash = normalizeHex((value as { hash?: unknown }).hash)
  if (!/^0x[0-9a-f]{64}$/.test(hash)) throw new Error(`${label} returned an invalid block hash`)
  return hash
}

function sharedChainInstruction(networkSelector: string, chain: GenLayerChain) {
  return `Change the wallet's chain-4221 RPC to ${chain.rpcUrls.default.http[0]} for ${networkSelector}, then retry. The transaction was blocked before signing.`
}

async function providerRequest(
  provider: EthereumProvider,
  method: string,
  params: unknown[] | undefined,
  networkSelector: string,
): Promise<unknown> {
  try {
    return await provider.request({ method, params })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new WalletNetworkPreflightError(
      'RPC_FAILURE',
      `The injected wallet could not complete ${method} while verifying ${networkSelector}: ${detail}. No transaction was sent.`,
    )
  }
}

export function createSelectedNetworkRpcRequest(
  chain: GenLayerChain,
  fetchImplementation: typeof fetch = fetch,
): RpcRequest {
  let requestId = 0
  return async (method, params = []) => {
    const response = await fetchImplementation(chain.rpcUrls.default.http[0], {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++requestId, method, params }),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const body = await response.json() as { result?: unknown; error?: { message?: string } }
    if (!body || typeof body !== 'object' || (!Object.prototype.hasOwnProperty.call(body, 'result') && !body.error)) {
      throw new Error('malformed JSON-RPC response')
    }
    if (body.error) throw new Error(body.error.message || 'JSON-RPC error')
    return body.result
  }
}

function consensusProbe(chain: GenLayerChain) {
  const contract = chain.consensusMainContract
  if (!contract) throw new Error('The selected SDK chain has no consensus contract')
  const abi = contract.abi as Abi
  const hasVersion = abi.some((item) => item.type === 'function' && item.name === 'VERSION')
  const functionName = hasVersion ? 'VERSION' : 'getContracts'
  if (!abi.some((item) => item.type === 'function' && item.name === functionName)) {
    throw new Error('The selected consensus ABI has no supported identity probe')
  }
  return {
    abi,
    functionName: functionName as 'VERSION' | 'getContracts',
    data: encodeFunctionData({ abi, functionName }),
  }
}

function validateConsensusProbeResult(
  chain: GenLayerChain,
  functionName: 'VERSION' | 'getContracts',
  value: unknown,
): string | undefined {
  const result = normalizeHex(value)
  if (!/^0x[0-9a-f]+$/.test(result) || result === '0x') {
    throw new Error(`${functionName} returned no ABI data`)
  }
  const decoded = decodeFunctionResult({
    abi: chain.consensusMainContract!.abi as Abi,
    functionName,
    data: result as `0x${string}`,
  })
  if (functionName === 'VERSION') {
    if (typeof decoded !== 'string' || !decoded.trim()) throw new Error('VERSION returned an empty value')
    return decoded.trim()
  }
  if (!decoded || typeof decoded !== 'object') throw new Error('getContracts returned an invalid value')
  return undefined
}

async function officialRequest(
  request: RpcRequest,
  method: string,
  params: unknown[] | undefined,
  networkSelector: string,
): Promise<unknown> {
  try {
    return await request(method, params)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new WalletNetworkPreflightError(
      'RPC_FAILURE',
      `The official ${networkSelector} RPC could not complete ${method}: ${detail}. No transaction was sent.`,
    )
  }
}

async function verifySharedChainHistory(
  provider: EthereumProvider,
  networkSelector: string,
  chain: GenLayerChain,
  referenceRequest: RpcRequest,
) {
  try {
    const [walletHeightValue, referenceHeightValue] = await Promise.all([
      providerRequest(provider, 'eth_blockNumber', undefined, networkSelector),
      officialRequest(referenceRequest, 'eth_blockNumber', undefined, networkSelector),
    ])
    const walletHeight = parseHexQuantity(walletHeightValue, 'Injected wallet eth_blockNumber')
    const referenceHeight = parseHexQuantity(referenceHeightValue, 'Selected network eth_blockNumber')
    const headLag = walletHeight > referenceHeight
      ? walletHeight - referenceHeight
      : referenceHeight - walletHeight
    if (headLag > MAX_SHARED_CHAIN_HEAD_LAG) {
      throw new WalletNetworkPreflightError(
        'AMBIGUOUS_SHARED_CHAIN',
        `The wallet and selected ${networkSelector} RPC heads differ by ${headLag} blocks, exceeding the permitted lag of ${MAX_SHARED_CHAIN_HEAD_LAG}. ${sharedChainInstruction(networkSelector, chain)}`,
      )
    }
    const latestCommonHeight = walletHeight < referenceHeight ? walletHeight : referenceHeight
    const latestCommonBlockNumber = `0x${latestCommonHeight.toString(16)}`
    const [walletLatestCommonBlock, referenceLatestCommonBlock] = await Promise.all([
      providerRequest(provider, 'eth_getBlockByNumber', [latestCommonBlockNumber, false], networkSelector),
      officialRequest(referenceRequest, 'eth_getBlockByNumber', [latestCommonBlockNumber, false], networkSelector),
    ])
    const walletLatestCommonHash = blockHash(
      walletLatestCommonBlock,
      'Injected wallet latest-common eth_getBlockByNumber',
    )
    const referenceLatestCommonHash = blockHash(
      referenceLatestCommonBlock,
      'Selected network latest-common eth_getBlockByNumber',
    )
    if (walletLatestCommonHash !== referenceLatestCommonHash) {
      throw new WalletNetworkPreflightError(
        'AMBIGUOUS_SHARED_CHAIN',
        `The wallet and selected ${networkSelector} RPC disagree at latest common block ${latestCommonBlockNumber}. Identical chain history is treated as equivalent execution state because the wallet RPC URL is unavailable. ${sharedChainInstruction(networkSelector, chain)}`,
      )
    }

    let confirmedBlockNumber: string | undefined
    let confirmedBlockHash: string | undefined
    if (latestCommonHeight >= SHARED_CHAIN_CONFIRMATION_MARGIN) {
      const confirmedHeight = latestCommonHeight - SHARED_CHAIN_CONFIRMATION_MARGIN
      confirmedBlockNumber = `0x${confirmedHeight.toString(16)}`
      const [walletConfirmedBlock, referenceConfirmedBlock] = await Promise.all([
        providerRequest(provider, 'eth_getBlockByNumber', [confirmedBlockNumber, false], networkSelector),
        officialRequest(referenceRequest, 'eth_getBlockByNumber', [confirmedBlockNumber, false], networkSelector),
      ])
      const walletConfirmedHash = blockHash(
        walletConfirmedBlock,
        'Injected wallet confirmed eth_getBlockByNumber',
      )
      const referenceConfirmedHash = blockHash(
        referenceConfirmedBlock,
        'Selected network confirmed eth_getBlockByNumber',
      )
      if (walletConfirmedHash !== referenceConfirmedHash) {
        throw new WalletNetworkPreflightError(
          'AMBIGUOUS_SHARED_CHAIN',
          `The wallet and selected ${networkSelector} RPC disagree at confirmed continuity block ${confirmedBlockNumber}. ${sharedChainInstruction(networkSelector, chain)}`,
        )
      }
      confirmedBlockHash = walletConfirmedHash
    }
    return {
      latestCommonBlockNumber,
      latestCommonBlockHash: walletLatestCommonHash,
      confirmedBlockNumber,
      confirmedBlockHash,
      headLag: headLag.toString(),
    }
  } catch (error) {
    if (error instanceof WalletNetworkPreflightError) throw error
    const detail = error instanceof Error ? error.message : String(error)
    throw new WalletNetworkPreflightError(
      'AMBIGUOUS_SHARED_CHAIN',
      `The wallet's chain-4221 RPC could not be distinguished as ${networkSelector}: ${detail}. ${sharedChainInstruction(networkSelector, chain)}`,
    )
  }
}

async function readConsensusIdentity(
  requester: (method: string, params?: unknown[]) => Promise<unknown>,
  networkSelector: string,
  chain: GenLayerChain,
  blockTag: string,
  sourceLabel: string,
) {
  const consensusAddress = chain.consensusMainContract!.address
  const probe = consensusProbe(chain)
  const code = await requester('eth_getCode', [consensusAddress, blockTag])
  if (!isNonemptyCode(code)) {
    throw new WalletNetworkPreflightError(
      sourceLabel === 'injected' ? 'CONSENSUS_CODE_MISSING' : 'CONSENSUS_IDENTITY_MISMATCH',
      `${sourceLabel === 'injected' ? 'No deployed code was found' : 'The official RPC returned no deployed code'} at the official ${networkSelector} consensus contract ${consensusAddress} at ${blockTag}. ${sharedChainInstruction(networkSelector, chain)}`,
    )
  }
  const probeResult = await requester(
    'eth_call',
    [{ to: consensusAddress, data: probe.data }, blockTag],
  )
  let consensusVersion: string | undefined
  try {
    consensusVersion = validateConsensusProbeResult(chain, probe.functionName, probeResult)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new WalletNetworkPreflightError(
      sourceLabel === 'injected' ? 'CONSENSUS_PROBE_FAILED' : 'CONSENSUS_IDENTITY_MISMATCH',
      `The ${sourceLabel} ${networkSelector} consensus contract failed the official ${probe.functionName} ABI probe at ${blockTag}: ${detail}. No transaction was sent.`,
    )
  }
  const normalizedProbeResult = normalizeHex(probeResult)
  if (!/^0x[0-9a-f]+$/.test(normalizedProbeResult) || normalizedProbeResult === '0x') {
    throw new WalletNetworkPreflightError(
      sourceLabel === 'injected' ? 'CONSENSUS_PROBE_FAILED' : 'CONSENSUS_IDENTITY_MISMATCH',
      `The ${sourceLabel} ${networkSelector} consensus ABI probe returned malformed data at ${blockTag}. No transaction was sent.`,
    )
  }
  return {
    code: normalizeHex(code),
    probeResult: normalizedProbeResult,
    consensusVersion,
  }
}

export async function verifyInjectedWalletNetwork(
  provider: EthereumProvider,
  networkSelector: string,
  chain: GenLayerChain,
  referenceRequest: RpcRequest = createSelectedNetworkRpcRequest(chain),
): Promise<WalletNetworkVerification> {
  const expected = expectedChainId(chain)
  const current = normalizeHex(await providerRequest(provider, 'eth_chainId', undefined, networkSelector))
  if (current !== expected) {
    throw new WalletNetworkPreflightError(
      'CHAIN_ID_MISMATCH',
      `Wallet chain ID ${current || 'UNKNOWN'} does not match ${networkSelector} (${expected}). No transaction was sent.`,
    )
  }

  const verification: WalletNetworkVerification = { chainId: current }
  if (chain.id !== SHARED_TESTNET_CHAIN_ID) return verification

  const consensusAddress = chain.consensusMainContract?.address
  if (!consensusAddress) {
    throw new WalletNetworkPreflightError(
      'CONSENSUS_PROBE_FAILED',
      `The selected ${networkSelector} SDK chain has no consensus contract. No transaction was sent.`,
    )
  }
  verification.consensusAddress = consensusAddress
  verification.consensusProbe = consensusProbe(chain).functionName
  const comparison = await verifySharedChainHistory(
    provider,
    networkSelector,
    chain,
    referenceRequest,
  )
  const walletIdentity = await readConsensusIdentity(
    (method, params) => providerRequest(provider, method, params, networkSelector),
    networkSelector,
    chain,
    comparison.latestCommonBlockNumber,
    'injected',
  )
  const officialIdentity = await readConsensusIdentity(
    (method, params) => officialRequest(referenceRequest, method, params, networkSelector),
    networkSelector,
    chain,
    comparison.latestCommonBlockNumber,
    'official',
  )
  if (walletIdentity.code !== officialIdentity.code) {
    throw new WalletNetworkPreflightError(
      'CONSENSUS_IDENTITY_MISMATCH',
      `The wallet's Bradbury consensus bytecode does not match the official Bradbury RPC at latest common block ${comparison.latestCommonBlockNumber}. Identical chain history is treated as equivalent execution state only when this contract identity also matches. ${sharedChainInstruction(networkSelector, chain)}`,
    )
  }
  if (walletIdentity.probeResult !== officialIdentity.probeResult) {
    throw new WalletNetworkPreflightError(
      'CONSENSUS_IDENTITY_MISMATCH',
      `The wallet's Bradbury consensus ABI probe does not match the official Bradbury RPC at latest common block ${comparison.latestCommonBlockNumber}. ${sharedChainInstruction(networkSelector, chain)}`,
    )
  }
  verification.consensusVersion = walletIdentity.consensusVersion
  verification.referenceConsensusVersion = officialIdentity.consensusVersion
  verification.latestCommonBlockNumber = comparison.latestCommonBlockNumber
  verification.latestCommonBlockHash = comparison.latestCommonBlockHash
  verification.confirmedBlockNumber = comparison.confirmedBlockNumber
  verification.confirmedBlockHash = comparison.confirmedBlockHash
  verification.comparedBlockNumber = comparison.latestCommonBlockNumber
  verification.comparedBlockHash = comparison.latestCommonBlockHash
  verification.comparedHeadLag = comparison.headLag
  return verification
}

export async function runVerifiedWalletWrite<T>(options: {
  provider: EthereumProvider
  networkSelector: string
  chain: GenLayerChain
  write: () => Promise<T>
  referenceRequest?: RpcRequest
}): Promise<T> {
  await verifyInjectedWalletNetwork(
    options.provider,
    options.networkSelector,
    options.chain,
    options.referenceRequest,
  )
  return options.write()
}
