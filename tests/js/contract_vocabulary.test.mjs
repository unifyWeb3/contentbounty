/**
 * Contract and interface vocabulary parity.
 *
 * `AGENTS.md` rule 5 says the interface may only offer actions the contract
 * accepts, and that the offered actions come from one pure function whose
 * vocabulary is checked against the constants parsed out of the contract
 * sources. The TypeScript suite checks the vocabulary from inside the
 * frontend; this suite checks the same thing from the outside, by reading
 * the contract sources, the interface source and the live harness, so a
 * drift that only touches one of them still fails the build.
 *
 * The checks are deliberately structural. They do not re-implement contract
 * rules; they prove that both sides speak the same names.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const ROOT = resolve(import.meta.dirname, '..', '..')
const read = (relative) => readFileSync(resolve(ROOT, relative), 'utf8')

const BOUNTY_SOURCE = read('contracts/content_bounty.py')
const REGISTRY_SOURCE = read('contracts/content_registry.py')
const APP_SOURCE = read('frontend/src/App.vue')
const STATUS_ACTIONS_SOURCE = read('frontend/src/lib/statusActions.ts')
const PROVENANCE_SOURCE = read('frontend/src/lib/provenance.ts')
const LIVE_SOURCE = read('scripts/live-v3.mjs')
const EXPORTER_SOURCE = read('scripts/export_index.mjs')

/**
 * Parse the public methods of a contract source.
 *
 * The decorator style is fixed: `@gl.public.view` or `@gl.public.write`,
 * optionally followed by `.payable`, on its own line, then the `def` on the
 * next line.
 */
export function parsePublicMethods(source) {
  const methods = { view: new Set(), write: new Set() }
  const pattern = /@gl\.public\.(view|write)(?:\.payable)?\s*\n\s*def\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g
  let match
  while ((match = pattern.exec(source)) !== null) {
    methods[match[1]].add(match[2])
  }
  return methods
}

/**
 * Parse the module-level constants of a contract source.
 *
 * A constant is a string, a number, or a tuple/list of other constants. The
 * values are resolved so that a closed set can be compared with the
 * interface without knowing how the contract spelled it. Tuples may span
 * several lines, so the value is read with balanced-delimiter scanning
 * rather than a single-line pattern.
 */
export function parseModuleConstants(source) {
  const raw = new Map()
  const pattern = /^([A-Z][A-Z0-9_]*)\s*=\s*/gm
  let match
  while ((match = pattern.exec(source)) !== null) {
    const rest = source.slice(match.index + match[0].length)
    const value = readBalancedValue(rest)
    if (value !== null) raw.set(match[1], value)
  }
  const resolved = new Map()
  const resolve = (name, seen = new Set()) => {
    if (resolved.has(name)) return resolved.get(name)
    if (!raw.has(name) || seen.has(name)) return undefined
    seen.add(name)
    const value = raw.get(name)
    if (value.startsWith('"') && value.endsWith('"')) {
      const literal = value.slice(1, -1)
      resolved.set(name, literal)
      return literal
    }
    if (value.startsWith('(') || value.startsWith('[')) {
      const close = value.startsWith('(') ? ')' : ']'
      const inner = value.slice(1, value.endsWith(close) ? -1 : undefined)
      const entries = splitTopLevel(inner)
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)
        .map((entry) => {
          if (entry.startsWith('"') && entry.endsWith('"')) return entry.slice(1, -1)
          return resolve(entry, seen)
        })
      resolved.set(name, entries)
      return entries
    }
    const numeric = Number(value.replace(/_/g, ''))
    if (Number.isFinite(numeric)) {
      resolved.set(name, numeric)
      return numeric
    }
    return undefined
  }
  for (const name of raw.keys()) resolve(name)
  return resolved
}

/**
 * Read one Python expression from the head of a string, tracking balanced
 * delimiters so a multi-line tuple is read as a whole.
 */
function readBalancedValue(text) {
  let index = 0
  while (index < text.length && /\s/.test(text[index])) index += 1
  const start = index
  const openers = '([{'
  const closers = ')]}'
  if (!openers.includes(text[index])) {
    // A single-line scalar: read up to the end of the line.
    const end = text.indexOf('\n', index)
    return text.slice(index, end === -1 ? undefined : end).trim()
  }
  let depth = 0
  let inString = false
  let quote = ''
  while (index < text.length) {
    const char = text[index]
    if (inString) {
      if (char === '\\') index += 1
      else if (char === quote) inString = false
    } else if (char === '"' || char === "'") {
      inString = true
      quote = char
    } else if (openers.includes(char)) {
      depth += 1
    } else if (closers.includes(char)) {
      depth -= 1
      if (depth === 0) return text.slice(start, index + 1)
    } else if (char === '\n' && depth === 0) {
      break
    }
    index += 1
  }
  return text.slice(start, index).trim()
}

/**
 * Split a Python expression on top-level commas.
 */
function splitTopLevel(text) {
  const parts = []
  let depth = 0
  let inString = false
  let quote = ''
  let current = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (inString) {
      current += char
      if (char === '\\') {
        current += text[index + 1] ?? ''
        index += 1
      } else if (char === quote) {
        inString = false
      }
      continue
    }
    if (char === '"' || char === "'") {
      inString = true
      quote = char
      current += char
      continue
    }
    if ('([{'.includes(char)) depth += 1
    if (')]}'.includes(char)) depth -= 1
    if (char === ',' && depth === 0) {
      parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  if (current.trim().length > 0) parts.push(current)
  return parts
}

/**
 * Parse the closed-set lists that `get_protocol_constants` publishes.
 *
 * The contract declares its interface vocabulary in exactly one place, so
 * the test reads that place instead of guessing which constants belong to
 * which set. Three spellings are accepted: a literal list of constants, a
 * `list(NAME)` copy of a tuple, and a list comprehension over a tuple.
 */
export function parseProtocolConstants(source) {
  const start = source.indexOf('def get_protocol_constants')
  assert.notEqual(start, -1, 'the contract must publish get_protocol_constants')
  const body = source.slice(start)
  const constants = parseModuleConstants(source)
  const lists = new Map()
  const scalars = new Map()

  const resolveTuple = (name) => {
    const value = constants.get(name)
    assert.ok(value !== undefined, `the contract references an unknown constant: ${name}`)
    return Array.isArray(value) ? value : [value]
  }

  const listPattern = /"([a-z_0-9]+)":\s*\[([\s\S]*?)\],/g
  let match
  while ((match = listPattern.exec(body)) !== null) {
    const inner = match[2]
    const comprehension = inner.match(/for\s+\w+\s+in\s+([A-Z][A-Z0-9_]*)/)
    if (comprehension) {
      const values = resolveTuple(comprehension[1])
      // The contract publishes the verdict set without the empty code, so
      // the comprehension's own filter has to be honoured.
      if (/!=\s*["']{2}/.test(inner)) {
        lists.set(match[1], values.filter((value) => value !== ''))
      } else {
        lists.set(match[1], values)
      }
      continue
    }
    const entries = [...inner.matchAll(/([A-Z][A-Z0-9_]*)\b/g)].map((entry) => entry[1])
    const resolved = entries.map((name) => {
      assert.ok(constants.has(name), `the contract references an unknown constant: ${name}`)
      const value = constants.get(name)
      return Array.isArray(value) ? value : [value]
    }).flat()
    lists.set(match[1], resolved)
  }

  const listCopyPattern = /"([a-z_0-9]+)":\s*list\(([A-Z][A-Z0-9_]*)\)/g
  while ((match = listCopyPattern.exec(body)) !== null) {
    lists.set(match[1], resolveTuple(match[2]))
  }

  const scalarPattern = /"([a-z_0-9]+)":\s*([A-Z][A-Z0-9_]*)\b/g
  while ((match = scalarPattern.exec(body)) !== null) {
    const value = constants.get(match[2])
    scalars.set(match[1], value === undefined ? match[2] : value)
  }
  const numberPattern = /"([a-z_0-9]+)":\s*(\d+)\s*,/g
  while ((match = numberPattern.exec(body)) !== null) {
    scalars.set(match[1], Number(match[2]))
  }
  return { lists, scalars }
}

/**
 * Extract the positional arguments of every call to a named function.
 *
 * The index is the argument position that carries the contract function
 * name: `readContract(address, 'name', args)` is position 1,
 * `runWrite(action, label, id, 'name', args)` is position 3, and
 * `this.send(role, address, 'name', args)` is position 2.
 */
export function extractCallArguments(source, callName, position) {
  const names = new Set()
  const pattern = new RegExp(`(?:^|[^.\\w])${callName.replace('.', '\\.')}\\s*(?:<[^>]*>)?\\s*\\(`, 'g')
  let match
  while ((match = pattern.exec(source)) !== null) {
    const open = source.indexOf('(', match.index + match[0].length - 1)
    let depth = 0
    let inString = false
    let quote = ''
    let index = open
    for (; index < source.length; index += 1) {
      const char = source[index]
      if (inString) {
        if (char === '\\') index += 1
        else if (char === quote) inString = false
        continue
      }
      if (char === '"' || char === "'" || char === '`') {
        inString = true
        quote = char
        continue
      }
      if ('([{'.includes(char)) depth += 1
      else if (')]}'.includes(char)) {
        depth -= 1
        if (depth === 0) break
      }
    }
    const argumentsText = source.slice(open + 1, index)
    const args = splitTopLevel(argumentsText)
    const raw = (args[position] ?? '').trim()
    // Only a quoted literal names a contract function. A bare identifier is
    // a local variable, such as the `functionName` parameter of the
    // harness's own `send` wrapper.
    if (!/^['"`][a-zA-Z_][a-zA-Z0-9_]*['"`]$/.test(raw)) continue
    names.add(raw.slice(1, -1))
  }
  return names
}

/**
 * Collect the contract function names a JavaScript caller asks the chain for.
 */
export function parseCalledFunctionNames(source) {
  const names = new Set()
  for (const name of extractCallArguments(source, 'readContract', 1)) names.add(name)
  for (const name of extractCallArguments(source, 'writeContract', 1)) names.add(name)
  for (const name of extractCallArguments(source, 'runWrite', 3)) names.add(name)
  for (const name of extractCallArguments(source, 'this.send', 2)) names.add(name)
  for (const name of extractCallArguments(source, 'this.read', 1)) names.add(name)
  return names
}

/**
 * Collect the exported string lists of a frontend module.
 */
export function parseExportedLists(source) {
  const lists = new Map()
  const pattern = /export const ([A-Z][A-Z0-9_]*)\s*=\s*\[([\s\S]*?)\]\s*as const/g
  let match
  while ((match = pattern.exec(source)) !== null) {
    lists.set(match[1], [...match[2].matchAll(/'([^']*)'/g)].map((entry) => entry[1]))
  }
  return lists
}

/**
 * Collect the `value` entries of an exported reason list.
 *
 * The provenance module exports `{ value, label }` pairs. Only the value is
 * protocol vocabulary; the label is display text.
 */
export function parseExportedReasonValues(source) {
  const values = new Map()
  const pattern = /export const ([A-Z][A-Z0-9_]*)\s*=\s*\[([\s\S]*?)\]\s*as const/g
  let match
  while ((match = pattern.exec(source)) !== null) {
    values.set(match[1], [...match[2].matchAll(/value:\s*'([^']*)'/g)].map((entry) => entry[1]))
  }
  return values
}

const bountyMethods = parsePublicMethods(BOUNTY_SOURCE)
const registryMethods = parsePublicMethods(REGISTRY_SOURCE)
const bountyStrings = parseModuleConstants(BOUNTY_SOURCE)
const protocol = parseProtocolConstants(BOUNTY_SOURCE)
const frontendLists = parseExportedLists(STATUS_ACTIONS_SOURCE)
const provenanceLists = parseExportedReasonValues(PROVENANCE_SOURCE)

const ALL_METHODS = new Set([
  ...bountyMethods.view,
  ...bountyMethods.write,
  ...registryMethods.view,
  ...registryMethods.write,
])

test('the contract exposes a view and a write surface', () => {
  assert.ok(bountyMethods.view.size >= 20, `expected at least 20 views, got ${bountyMethods.view.size}`)
  assert.ok(bountyMethods.write.size >= 15, `expected at least 15 writes, got ${bountyMethods.write.size}`)
  assert.ok(registryMethods.view.size >= 8, `expected at least 8 registry views, got ${registryMethods.view.size}`)
  assert.ok(registryMethods.write.size >= 2, `expected at least 2 registry writes, got ${registryMethods.write.size}`)
})

test('the registry never writes, emits or runs a nondeterministic entry point', () => {
  assert.ok(!REGISTRY_SOURCE.includes('emit_transfer'))
  assert.ok(!REGISTRY_SOURCE.includes('gl.Event'))
  assert.ok(!REGISTRY_SOURCE.includes('run_nondet'))
  assert.ok(!REGISTRY_SOURCE.includes('gl.nondet'))
})

test('every function the interface calls exists on a deployed contract', () => {
  const called = parseCalledFunctionNames(APP_SOURCE)
  assert.ok(called.size >= 20, `expected the interface to call at least 20 views, got ${called.size}`)
  const unknown = [...called].filter((name) => !ALL_METHODS.has(name))
  assert.deepEqual(unknown, [], `the interface calls functions that no contract exposes: ${unknown.join(', ')}`)
})

test('every function the live harness calls exists on a deployed contract', () => {
  const called = parseCalledFunctionNames(LIVE_SOURCE)
  assert.ok(called.size >= 15, `expected the harness to call at least 15 functions, got ${called.size}`)
  const unknown = [...called].filter((name) => !ALL_METHODS.has(name))
  assert.deepEqual(unknown, [], `the harness calls functions that no contract exposes: ${unknown.join(', ')}`)
})

test('every function the index exporter calls exists on a deployed contract', () => {
  const called = parseCalledFunctionNames(EXPORTER_SOURCE)
  const unknown = [...called].filter((name) => !ALL_METHODS.has(name))
  assert.deepEqual(unknown, [], `the exporter calls functions that no contract exposes: ${unknown.join(', ')}`)
})

test('the interface writes only through the contract write surface', () => {
  const called = parseCalledFunctionNames(APP_SOURCE)
  const writes = [...called].filter((name) => !bountyMethods.view.has(name) && !registryMethods.view.has(name))
  assert.ok(writes.length >= 10, `expected at least 10 write calls, got ${writes.length}`)
  const unknown = writes.filter((name) => !bountyMethods.write.has(name) && !registryMethods.write.has(name))
  assert.deepEqual(unknown, [], `the interface writes to functions that are not write methods: ${unknown.join(', ')}`)
})

test('the bounty status vocabulary matches the contract constants', () => {
  assert.deepEqual(frontendLists.get('BOUNTY_STATUSES'), protocol.lists.get('bounty_statuses'))
})

test('the submission status vocabulary matches the contract constants', () => {
  assert.deepEqual(frontendLists.get('SUBMISSION_STATUSES'), protocol.lists.get('submission_statuses'))
})

test('the dispute status and round vocabulary matches the contract constants', () => {
  assert.deepEqual(frontendLists.get('DISPUTE_STATUSES'), protocol.lists.get('dispute_statuses'))
  assert.deepEqual(frontendLists.get('DISPUTE_KINDS'), protocol.lists.get('dispute_rounds'))
})

test('the verdict vocabulary matches the contract constants', () => {
  const frontend = frontendLists.get('VERDICT_CODES') ?? []
  const contract = protocol.lists.get('verdict_codes') ?? []
  assert.deepEqual(frontend.filter((code) => code !== ''), contract)
})

test('the reputation tier vocabulary matches the contract constants', () => {
  assert.deepEqual(frontendLists.get('REPUTATION_TIERS'), protocol.lists.get('reputation_tiers'))
})

test('the dispute reason vocabularies match the contract constants', () => {
  assert.deepEqual(provenanceLists.get('CHALLENGE_REASONS'), protocol.lists.get('challenge_reason_codes'))
  assert.deepEqual(provenanceLists.get('APPEAL_REASONS'), protocol.lists.get('appeal_reason_codes'))
})

test('the liability status vocabulary matches the contract constants', () => {
  const expected = [
    bountyStrings.get('LIABILITY_NONE'),
    bountyStrings.get('LIABILITY_PENDING'),
    bountyStrings.get('LIABILITY_WITHDRAWN'),
  ]
  assert.deepEqual(frontendLists.get('LIABILITY_STATUSES'), expected)
})

test('the bond status vocabulary matches the contract constants', () => {
  const expected = [
    bountyStrings.get('BOND_ESCROWED'),
    bountyStrings.get('LIABILITY_PENDING'),
    bountyStrings.get('LIABILITY_WITHDRAWN'),
  ]
  assert.deepEqual(frontendLists.get('BOND_STATUSES'), expected)
})

test('the dispute outcome vocabulary matches the contract constants', () => {
  const expected = [
    '',
    bountyStrings.get('OUTCOME_UPHOLD'),
    bountyStrings.get('OUTCOME_DISMISS'),
    bountyStrings.get('OUTCOME_INCONCLUSIVE'),
  ]
  assert.deepEqual(frontendLists.get('DISPUTE_OUTCOMES'), expected)
})

test('the protocol limits the interface offers match the contract constants', () => {
  const pairs = [
    ['MAX_EVALUATION_ATTEMPTS', 'MAX_EVALUATION_ATTEMPTS'],
    ['MAX_DISPUTE_ATTEMPTS', 'MAX_DISPUTE_ATTEMPTS'],
    ['MAX_DISPUTE_ROUNDS', 'MAX_DISPUTE_ROUNDS'],
    ['MAX_SUBMISSIONS_PER_BOUNTY', 'MAX_SUBMISSIONS_PER_BOUNTY'],
    ['MAX_OPEN_DISPUTES', 'MAX_OPEN_DISPUTES'],
    ['MAX_EVIDENCE_SOURCES', 'MAX_EVIDENCE_SOURCES'],
  ]
  for (const [frontendName, contractName] of pairs) {
    const frontend = frontendLists.get(frontendName)
    const contract = bountyStrings.get(contractName)
    if (!frontend || contract === undefined) continue
    assert.deepEqual(frontend.map(Number), [Number(contract)], `${frontendName} drifted`)
  }
})

test('the contract publishes the protocol limits the interface relies on', () => {
  for (const key of ['max_criteria', 'min_criterion_weight', 'max_criterion_weight', 'max_evidence_sources', 'max_bundle_chars', 'max_open_disputes', 'max_dispute_rounds']) {
    assert.ok(protocol.scalars.has(key), `the contract does not publish ${key}`)
  }
  assert.equal(protocol.scalars.get('rubric_version'), 'content-bounty-rubric-v3')
  assert.equal(protocol.scalars.get('bundle_version'), 'content-bounty-bundle-v1')
})

test('the registry names its failure details', () => {
  const details = [...REGISTRY_SOURCE.matchAll(/^DETAIL_[A-Z_]+ = "([^"]+)"/gm)].map((entry) => entry[1])
  assert.ok(details.length >= 4, `expected the registry to name its failure details, got ${details.length}`)
  assert.ok(details.includes('BOUNTY_NOT_FOUND'))
  assert.ok(details.includes('SUBMISSION_NOT_FOUND'))
})

test('the contract keeps its runner dependency header', () => {
  for (const source of [BOUNTY_SOURCE, REGISTRY_SOURCE]) {
    assert.ok(
      source.includes('# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }'),
      'the runner dependency header is missing',
    )
  }
})

test('the contract exposes the three dispute rounds the interface offers', () => {
  for (const name of ['challenge_submission', 'appeal_dispute', 'escalate_dispute']) {
    assert.ok(bountyMethods.write.has(name), `${name} is not a write method`)
  }
})

test('the contract exposes the outbound transfer paths the interface offers', () => {
  for (const name of ['withdraw_reward', 'withdraw_refund', 'withdraw_bond']) {
    assert.ok(bountyMethods.write.has(name), `${name} is not a write method`)
  }
})

test('the contract exposes exactly three outbound transfer paths', () => {
  const source = BOUNTY_SOURCE
  const transfers = [...source.matchAll(/emit_transfer\(/g)]
  assert.equal(transfers.length, 3, `expected exactly three transfer sites, got ${transfers.length}`)
})

test('the registry exposes the subscription surface the interface offers', () => {
  assert.ok(registryMethods.write.has('subscribe'))
  assert.ok(registryMethods.write.has('cancel_subscription'))
  assert.ok(registryMethods.view.has('get_subscriptions_page'))
  assert.ok(registryMethods.view.has('resolve_bounty'))
})

test('the registry version is carried by the contract and by the frontend bundle check', () => {
  assert.ok(REGISTRY_SOURCE.includes('REGISTRY_VERSION = "content-bounty-registry-v1.1"'))
  const bundle = read('scripts/verify_frontend_bundle.mjs')
  assert.ok(bundle.includes('0xAB7432368A0B34D1E53eAde588bF0fFE4fdbc3FE'))
  assert.ok(bundle.includes('0xA33F4C11D6987B3FCA7D256834Fb51C69Ac2C7a6'))
  // Every superseded Milestone-2 registry deployment must be rejected by the
  // bundle check, so a published bundle cannot point at a stale registry.
  for (const stale of [
    '0x83d5fA3587b11D435c0E76CF5B9f067450E5B762',
    '0x50aF8eFCBc57d432EE43509763c9e5bDD48807d7',
    '0xA6F070bB675E43ee69C10A70aCa772eF47AcE835',
  ]) {
    assert.ok(bundle.includes(stale), `the bundle check does not reject ${stale}`)
  }
})
