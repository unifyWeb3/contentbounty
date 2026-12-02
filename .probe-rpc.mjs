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
    console.log(label, 'OK', Date.now() - started, 'ms', JSON.stringify(value).slice(0, 120))
  } catch (error) {
    console.log(label, 'FAIL', Date.now() - started, 'ms', error?.message?.split('\n')[0], error?.cause?.code ?? '')
  }
}

await attempt('get_bounty_count', () => client.readContract({ address: bounty, functionName: 'get_bounty_count', args: [], transactionHashVariant: 'finalized' }))
await attempt('get_bounty_count(latest)', () => client.readContract({ address: bounty, functionName: 'get_bounty_count', args: [] }))
await attempt('get_protocol_constants', () => client.readContract({ address: bounty, functionName: 'get_protocol_constants', args: [], transactionHashVariant: 'finalized' }))
await attempt('get_bounties_page', () => client.readContract({ address: bounty, functionName: 'get_bounties_page', args: [0, 5], transactionHashVariant: 'finalized' }))
