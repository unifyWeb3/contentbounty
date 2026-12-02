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
    console.log(label, 'OK', Date.now() - started, 'ms', JSON.stringify(value).slice(0, 100))
    return value
  } catch (error) {
    console.log(label, 'FAIL', Date.now() - started, 'ms', (error?.message?.split('\n')[0] ?? '').slice(0, 90))
    return null
  }
}

for (let i = 1; i <= 4; i += 1) {
  await attempt(`finalized get_bounty_count #${i}`, () => client.readContract({ address: bounty, functionName: 'get_bounty_count', args: [], transactionHashVariant: 'finalized' }))
}
