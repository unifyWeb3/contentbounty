import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  AUTHORITATIVE_ADDRESS,
  AUTHORITATIVE_REGISTRY_ADDRESS,
  AUTHORITATIVE_V2_1_1_ADDRESS,
  AUTHORITATIVE_V2_3_ADDRESS,
  FORBIDDEN_ADDRESSES,
  verifyFrontendBundle,
} from '../../scripts/verify_frontend_bundle.mjs'

function bundleWith(contents) {
  const directory = mkdtempSync(join(tmpdir(), 'contentbounty-bundle-'))
  writeFileSync(join(directory, 'index.js'), contents)
  return directory
}

test('bundle verification rejects the historical v0.2 address', () => {
  const directory = bundleWith('const address = "0xFf546d6B1CD45d2859a705a7FA181807670B9015"')
  assert.throws(() => verifyFrontendBundle(directory), /Superseded contract address/i)
})

test('bundle verification rejects a production bundle missing the authoritative address', () => {
  const directory = bundleWith('const address = ""')
  assert.throws(() => verifyFrontendBundle(directory), /authoritative address is absent/i)
})

test('bundle verification rejects a production bundle missing the registry address', () => {
  const directory = bundleWith(`const address = "${AUTHORITATIVE_ADDRESS}"`)
  assert.throws(() => verifyFrontendBundle(directory), /registry address is absent/i)
})

test('bundle verification requires the authoritative address and rejects no historical address', () => {
  const directory = bundleWith(`const address = "${AUTHORITATIVE_ADDRESS}"\nconst registry = "${AUTHORITATIVE_REGISTRY_ADDRESS}"`)
  assert.deepEqual(verifyFrontendBundle(directory), {
    directory,
    filesScanned: 1,
    historicalAddressEmbedded: false,
    forbiddenAddressesChecked: FORBIDDEN_ADDRESSES.length,
    expectedAddress: AUTHORITATIVE_ADDRESS,
    expectedAddressEmbedded: true,
    expectedRegistryAddress: AUTHORITATIVE_REGISTRY_ADDRESS,
    expectedRegistryEmbedded: true,
  })
})

test('a bundle that does not carry the requested expected address is rejected', () => {
  const directory = bundleWith(`const address = "${AUTHORITATIVE_ADDRESS}"\nconst registry = "${AUTHORITATIVE_REGISTRY_ADDRESS}"`)
  // Every superseded deployment is forbidden, so an explicit v2.1.1
  // expectation cannot be satisfied and must fail loudly instead of silently
  // accepting a bundle that points somewhere else.
  assert.throws(
    () => verifyFrontendBundle(directory, { expectedAddress: AUTHORITATIVE_V2_1_1_ADDRESS }),
    /authoritative address is absent/i,
  )
  // New address must be present by default
  assert.ok(verifyFrontendBundle(directory).expectedAddressEmbedded)
})

test('bundle verification rejects every superseded deployment address', () => {
  for (const forbidden of FORBIDDEN_ADDRESSES) {
    const directory = bundleWith(
      `const address = "${AUTHORITATIVE_ADDRESS}"\nconst registry = "${AUTHORITATIVE_REGISTRY_ADDRESS}"\nconst stale = "${forbidden}"`,
    )
    assert.throws(
      () => verifyFrontendBundle(directory),
      /Superseded contract address/i,
      `expected ${forbidden} to be rejected`,
    )
  }
})

test('bundle verification rejects the superseded Milestone-1 deployment', () => {
  const directory = bundleWith(
    `const address = "${AUTHORITATIVE_ADDRESS}"\nconst registry = "${AUTHORITATIVE_REGISTRY_ADDRESS}"\nconst stale = "${AUTHORITATIVE_V2_3_ADDRESS}"`,
  )
  assert.throws(() => verifyFrontendBundle(directory), /Superseded contract address/i)
})

test('bundle verification rejects a bundle that only carries the registry address', () => {
  const directory = bundleWith(`const registry = "${AUTHORITATIVE_REGISTRY_ADDRESS}"`)
  assert.throws(() => verifyFrontendBundle(directory), /authoritative address is absent/i)
})
