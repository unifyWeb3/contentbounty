import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const HISTORICAL_V0_2_ADDRESS = '0xFf546d6B1CD45d2859a705a7FA181807670B9015'
export const AUTHORITATIVE_V2_1_1_ADDRESS = '0x0d997CF8E3E8b4b7166ED2e0713F7F6927Ba4c04'
export const AUTHORITATIVE_V2_2_ADDRESS = '0x7F73e10059D0C669c2d2fe3FA716312587aC87c8'
export const AUTHORITATIVE_V2_3_ADDRESS = '0x12F6A5654fd0496951cd11976D2ebFa2cB4417Da'
export const AUTHORITATIVE_V3_0_ADDRESS = '0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6'
export const AUTHORITATIVE_V3_0_REGISTRY_ADDRESS = '0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE'

/**
 * Every contract address that a published bundle must not carry.
 *
 * The bundle is the artifact a reviewer downloads. If a stale deployment is
 * still embedded in it, the interface would send transactions to a contract
 * that is no longer the system of record, so the build fails instead.
 */
export const FORBIDDEN_ADDRESSES = [
  HISTORICAL_V0_2_ADDRESS,
  AUTHORITATIVE_V2_1_1_ADDRESS,
  AUTHORITATIVE_V2_2_ADDRESS,
  AUTHORITATIVE_V2_3_ADDRESS,
  // Superseded Milestone-2 registry deployments. The first one predates the
  // address-conversion fix, the next two predate the bounds fix that answers
  // a missing id from the source counts instead of a rejected source read.
  '0x83d5fA3587b11D435c0E76CF5B9f067450E5B762',
  '0x50aF8eFCBc57d432EE43509763c9e5bDD48807d7',
  '0xA6F070bB675E43ee69C10A70aCa772eF47AcE835',
  // Disposable probe contracts deployed while investigating the live runtime
  // address representation.
  '0xe850c99F',
  '0x32116Efa',
]

export const AUTHORITATIVE_ADDRESS = AUTHORITATIVE_V3_0_ADDRESS
export const AUTHORITATIVE_REGISTRY_ADDRESS = AUTHORITATIVE_V3_0_REGISTRY_ADDRESS

function filesUnder(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? filesUnder(path) : [path]
  })
}

export function verifyFrontendBundle(
  directory,
  { expectedAddress = AUTHORITATIVE_ADDRESS, expectedRegistryAddress = AUTHORITATIVE_REGISTRY_ADDRESS } = {},
) {
  const root = resolve(directory)
  if (!statSync(root).isDirectory()) throw new Error('Frontend bundle directory does not exist: ' + root)
  const files = filesUnder(root)
  const contents = files.map((path) => ({ path, text: readFileSync(path).toString('utf8').toLowerCase() }))

  for (const forbidden of FORBIDDEN_ADDRESSES) {
    const needle = forbidden.toLowerCase()
    const offenders = contents.filter((entry) => entry.text.includes(needle)).map((entry) => entry.path)
    if (offenders.length) {
      throw new Error(`Superseded contract address ${forbidden} embedded in frontend bundle: ${offenders.join(', ')}`)
    }
  }

  const expectedNeedle = expectedAddress?.trim().toLowerCase()
  const expectedAddressEmbedded = Boolean(expectedNeedle) && contents.some((entry) => entry.text.includes(expectedNeedle))
  if (expectedNeedle && !expectedAddressEmbedded) {
    throw new Error(`Authoritative address is absent from frontend bundle: ${expectedAddress}`)
  }

  const registryNeedle = expectedRegistryAddress?.trim().toLowerCase()
  const expectedRegistryEmbedded = Boolean(registryNeedle) && contents.some((entry) => entry.text.includes(registryNeedle))
  if (registryNeedle && !expectedRegistryEmbedded) {
    throw new Error(`Authoritative registry address is absent from frontend bundle: ${expectedRegistryAddress}`)
  }

  return {
    directory: root,
    filesScanned: files.length,
    historicalAddressEmbedded: false,
    forbiddenAddressesChecked: FORBIDDEN_ADDRESSES.length,
    expectedAddress: expectedAddress || null,
    expectedAddressEmbedded,
    expectedRegistryAddress: expectedRegistryAddress || null,
    expectedRegistryEmbedded,
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(verifyFrontendBundle(process.argv[2] || 'frontend/dist'), null, 2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
