import { installResilientFetch } from './scripts/resilient-fetch.mjs'
installResilientFetch()
import { createClient } from 'genlayer-js'
import { studionet } from 'genlayer-js/chains'

const client = createClient({ chain: studionet })
const bounty = '0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6'

async function attempt(label, fn) {
  const started = Date.now()
  try {
    const value = await fn()
    console.log(label, 'OK', Date.now() - started, 'ms', JSON.stringify(value).slice(0, 80))
  } catch (error) {
    console.log(label, 'FAIL', Date.now() - started, 'ms', (error?.message?.split('\n')[0] ?? '').slice(0, 80))
  }
}

for (const method of ['get_protocol_constants', 'get_bounty_count', 'get_submission_count', 'get_dispute_count', 'get_escrow_accounting']) {
  await attempt(`finalized ${method}`, () => client.readContract({ address: bounty, functionName: method, args: [], transactionHashVariant: 'finalized' }))
}
