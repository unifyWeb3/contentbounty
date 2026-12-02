const url = process.argv[2] ?? 'https://studio.genlayer.com/api'
const variant = process.argv[3] ?? 'finalized'
const method = process.argv[4] ?? 'get_bounty_count'

const body = {
  jsonrpc: '2.0',
  id: 1,
  method: 'gen_call',
  params: [{
    type: 'read',
    to: '0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6',
    from: '0x0000000000000000000000000000000000000000',
    data: '0x',
    transaction_hash_variant: variant,
  }],
}

const started = Date.now()
try {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120000),
  })
  const text = await response.text()
  console.log('variant', variant, 'http', response.status, Date.now() - started, 'ms')
  console.log(text.slice(0, 400))
} catch (error) {
  console.log('variant', variant, 'FAIL', Date.now() - started, 'ms', error?.message, error?.cause?.code ?? '')
}
