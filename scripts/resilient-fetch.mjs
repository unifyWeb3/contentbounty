// Global fetch hardening for the flaky outbound TLS in this environment.
// Import this FIRST in every live script: it retries transport failures and
// JSON-RPC "Internal database error" responses with exponential backoff.
//
// The sandbox reaches the public internet over IPv4 only. Node's default DNS
// ordering prefers IPv6 here and every request burns its timeout on an
// unroutable AAAA record, so the resolver is pinned to IPv4 first.
import { setDefaultResultOrder } from 'node:dns'

setDefaultResultOrder('ipv4first')

const RETRYABLE_CODES = new Set([-32603, -32000, -1])

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function isRetryableStatus(status) {
  return status === 429 || status === 502 || status === 503 || status === 504
}

async function readBodySafe(response) {
  try {
    return await response.text()
  } catch {
    return ''
  }
}

export function installResilientFetch({ attempts = 20, baseDelayMs = 1200, attemptTimeoutMs = 45_000 } = {}) {
  if (globalThis.__contentBountyResilientFetch) return globalThis.__contentBountyResilientFetch

  const original = globalThis.fetch.bind(globalThis)

  const resilient = async (input, init = {}) => {
    const headers = new Headers(init.headers ?? {})
    if (!headers.has('User-Agent')) {
      headers.set(
        'User-Agent',
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      )
    }
    // The caller's abort signal is deliberately not forwarded. RPC clients
    // attach a short timeout to it, which would kill every retry of a slow
    // but healthy request. Each attempt gets its own budget instead.
    //
    // The budget is short enough that a dead attempt is abandoned quickly
    // and a long enough retry budget remains: the Studionet RPC has been
    // observed to drop a connection for more than two minutes before
    // answering again, and a 90 second budget spent on the first attempt
    // left no room for a second one.
    const { signal: _ignoredSignal, ...restInit } = init
    const nextInit = { ...restInit, headers }

    let lastError = null
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const response = await original(input, {
          ...nextInit,
          signal: AbortSignal.timeout(attemptTimeoutMs),
        })
        if (!isRetryableStatus(response.status)) {
          // A JSON-RPC error body can still be transient ("Internal database error").
          const contentType = response.headers.get('content-type') ?? ''
          if (contentType.includes('application/json')) {
            const text = await readBodySafe(response)
            let retryable = false
            try {
              const parsed = JSON.parse(text)
              const code = parsed?.error?.code
              retryable = RETRYABLE_CODES.has(code) && /internal database error|temporar|timeout|busy/i.test(
                String(parsed?.error?.message ?? ''),
              )
            } catch {
              retryable = false
            }
            if (!retryable) {
              return new Response(text, {
                status: response.status,
                statusText: response.statusText,
                headers: response.headers,
              })
            }
            lastError = new Error(`RPC ${response.status}: transient JSON-RPC error`)
            await sleep(baseDelayMs * attempt)
            continue
          }
          return response
        }
        lastError = new Error(`HTTP ${response.status}`)
      } catch (error) {
        lastError = error
      }
      await sleep(baseDelayMs * attempt)
    }
    throw lastError ?? new Error('fetch failed after retries')
  }

  globalThis.fetch = resilient
  globalThis.__contentBountyResilientFetch = resilient
  return resilient
}
