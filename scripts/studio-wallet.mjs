#!/usr/bin/env node
// Local Studionet wallet helper. Keys are generated once into .secrets/ (which
// is gitignored), are never printed, and are never written anywhere else.
//
//   node scripts/studio-wallet.mjs ensure
//   node scripts/studio-wallet.mjs fund            # funds all known wallets
//   node scripts/studio-wallet.mjs address poster
import { installResilientFetch } from './resilient-fetch.mjs'

installResilientFetch()
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createAccount, createClient, generatePrivateKey } from 'genlayer-js'
import { studioDevnet, studionet } from 'genlayer-js/chains'

const KEY_DIR = resolve('.secrets')
const ROLES = ['deployer', 'poster', 'creator', 'challenger']

function keyPath(role) {
  return resolve(KEY_DIR, `${role}.key`)
}

function ensureKey(role) {
  mkdirSync(KEY_DIR, { recursive: true })
  const path = keyPath(role)
  if (!existsSync(path)) {
    writeFileSync(path, `${generatePrivateKey()}\n`, { mode: 0o600 })
    chmodSync(path, 0o600)
  }
  const privateKey = readFileSync(path, 'utf8').trim()
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) throw new Error(`Malformed key file: ${path}`)
  return privateKey
}

function requireRole(role) {
  if (!ROLES.includes(role)) throw new Error(`Unknown role "${role}". Expected one of: ${ROLES.join(', ')}`)
  return ensureKey(role)
}

async function fund(role, client, chain) {
  const account = createAccount(requireRole(role))
  const balance = await client.getBalance({ address: account.address })
  const target = 100n * 10n ** 18n
  if (balance >= target) {
    return { role, address: account.address, balance: balance.toString(), funded: false }
  }
  const amount = target - balance
  await client.request({ method: 'sim_fundAccount', params: [account.address, amount.toString()] })
  const after = await client.getBalance({ address: account.address })
  return { role, address: account.address, balance: after.toString(), funded: true }
}

async function main() {
  const command = process.argv[2] || 'ensure'
  const networkName = process.env.GENLAYER_NETWORK?.trim() || 'studionet'
  const chain = networkName === 'studioDevnet' ? studioDevnet : studionet
  if (command === 'ensure') {
    const rows = ROLES.map((role) => {
      const account = createAccount(ensureKey(role))
      return { role, address: account.address }
    })
    console.log(JSON.stringify({ network: networkName, wallets: rows }, null, 2))
    return
  }
  if (command === 'address') {
    const role = process.argv[3] || 'deployer'
    console.log(createAccount(requireRole(role)).address)
    return
  }
  if (command === 'fund') {
    const client = createClient({ chain })
    const rows = []
    for (const role of ROLES) rows.push(await fund(role, client, chain))
    console.log(JSON.stringify({ network: networkName, funded_at: new Date().toISOString(), wallets: rows }, null, 2))
    return
  }
  throw new Error(`Unknown command "${command}". Use ensure, fund or address.`)
}

main().catch((error) => {
  console.error('studio-wallet failed:', error?.message ?? error)
  process.exitCode = 1
})
