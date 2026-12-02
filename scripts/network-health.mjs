#!/usr/bin/env node
// Probe every candidate GenLayer network with the same calls the deployment
// and the harness depend on. Prints one JSON row per network; exits non-zero
// only if the primary network fails, because the fallback is informational.
import { installResilientFetch } from './resilient-fetch.mjs'

installResilientFetch()
import { SUPPORTED_GENLAYER_NETWORKS, STUDIO_NETWORK_NAMES } from './genlayer-network.mjs'

const PROBE_ACCOUNT = '0x0000000000000000000000000000000000000001'
const PROBES = [
  ['eth_chainId', []],
  ['gen_getContractCode', [PROBE_ACCOUNT]],
  ['sim_getConsensusContract', ['ConsensusMain']],
]

async function rpc(url, method, params, timeoutMs = 15000) {
  const started = Date.now()
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await response.text()
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = { raw: text.slice(0, 120) }
    }
    return {
      method,
      http_status: response.status,
      duration_ms: Date.now() - started,
      ok: response.ok && !parsed.error,
      method_exists: parsed.error ? parsed.error.code !== -32601 : true,
      error: parsed.error?.message,
      result: typeof parsed.result === 'string' || typeof parsed.result === 'number' ? parsed.result : '[object]',
    }
  } catch (error) {
    return {
      method,
      ok: false,
      method_exists: false,
      duration_ms: Date.now() - started,
      error: error?.cause?.code || error?.name || String(error?.message ?? error),
    }
  }
}

async function main() {
  const rows = []
  for (const [name, chain] of Object.entries(SUPPORTED_GENLAYER_NETWORKS)) {
    const url = chain.rpcUrls.default.http[0]
    const isStudio = STUDIO_NETWORK_NAMES.includes(name)
    const results = []
    for (const [method, params] of PROBES) {
      // Non-Studio networks only understand their base EVM methods; record the
      // GenLayer methods as unsupported instead of pretending they work.
      if (!isStudio && method.startsWith('sim_')) {
        results.push({ method, ok: false, error: 'not a Studio network' })
        continue
      }
      results.push(await rpc(url, method, params))
    }
    rows.push({
      network: name,
      chain_id: chain.id,
      rpc_url: url,
      is_studio: isStudio,
      explorer: chain.blockExplorers?.default?.url ?? '',
      probes: results,
      genlayer_rpc: results.every((result) => result.ok || result.method_exists),
    })
  }
  console.log(JSON.stringify({ probed_at: new Date().toISOString(), rows }, null, 2))
  const primary = rows.find((row) => row.network === 'studionet')
  if (!primary?.genlayer_rpc) process.exitCode = 1
}

main().catch((error) => {
  console.error('network-health failed:', error?.message ?? error)
  process.exitCode = 1
})
