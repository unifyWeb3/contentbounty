#!/usr/bin/env node
/**
 * ContentBounty v3 live proof on GenLayer Studionet.
 *
 *   node scripts/live-v3.mjs prepare   # writes evidence files + manifest
 *   node scripts/live-v3.mjs run       # executes every scenario, checkpoints state
 *   node scripts/live-v3.mjs report    # re-reads state and prints a summary
 *
 * Evidence URLs are commit-pinned: `prepare` must be committed before `run`,
 * and `run` refuses to start if the evidence files are dirty.
 *
 * Keys are read from .secrets/ (gitignored) and are never printed.
 */
import { installResilientFetch } from './resilient-fetch.mjs'

installResilientFetch()
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createAccount, createClient } from 'genlayer-js'
import { studionet } from 'genlayer-js/chains'
import { TransactionStatus } from 'genlayer-js/types'
import { keccak256, stringToHex } from 'viem'
import { main as deployMain } from '../deploy.mjs'
import { summarizeReceipt, successfulDeploymentSummary } from '../deploy.mjs'

const NETWORK = 'studionet'
const CHAIN_ID = 61999
const EXPLORER = 'https://explorer-studio.genlayer.com'
const REPO = 'unifyWeb3/contentbounty'
const BOUNTY_PROOF = resolve('docs/proofs/deploy-bounty-studionet.json')
const REGISTRY_PROOF = resolve('docs/proofs/deploy-registry-studionet.json')
const EVIDENCE_DIR = resolve('docs/proofs/evidence')
const STATE_PATH = resolve('docs/proofs/live-v3-state.json')
const MANIFEST_PATH = resolve('docs/proofs/live-v3-manifest.json')

const ROLES = ['deployer', 'poster', 'creator', 'challenger']
const REWARD = 5n * 10n ** 18n

function key(role) {
  const path = resolve('.secrets', `${role}.key`)
  if (!existsSync(path)) throw new Error(`Missing ${path}; run scripts/studio-wallet.mjs ensure first.`)
  const value = readFileSync(path, 'utf8').trim()
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) throw new Error(`Malformed key file: ${path}`)
  return value
}

function account(role) {
  return createAccount(key(role))
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
}

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function atomicWrite(path, value) {
  const temp = `${path}.tmp`
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`)
  renameSync(temp, path)
}

function loadJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000)
}

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms))
}

const BOUNTIES = {
  expiry: {
    title: 'EXPIRY: fund an unclaimed translation bounty',
    description:
      'This bounty is deliberately never submitted to. Its escrow must be refundable to the poster after the submission window and evaluation grace elapse.',
    rubric: [
      {
        id: 'translation',
        requirement: 'The evidence contains a completed translation of the protocol glossary.',
        weight: 1,
        kind: 'BINARY',
      },
    ],
    policy: { challenge_window_seconds: 300, appeal_window_seconds: 300, min_score_percent: 100, partial_credit: false },
    submissionWindow: 300,
    evaluationGrace: 300,
    reward: REWARD,
  },
  approve: {
    title: 'APPROVE: publish the ContentBounty v3 release notes',
    description:
      'Two independent sources must both state that the v3 release notes were published on 2026-12-01. This exercises a multi-source bundle evaluated by validators.',
    rubric: [
      {
        id: 'release-notes',
        requirement: 'The evidence states that the ContentBounty v3 release notes were published on 2026-12-01.',
        weight: 1,
        kind: 'BINARY',
      },
    ],
    policy: { challenge_window_seconds: 300, appeal_window_seconds: 300, min_score_percent: 100, partial_credit: false },
    submissionWindow: 3600,
    evaluationGrace: 3600,
    reward: REWARD,
  },
  reject: {
    title: 'REJECT: produce a signed contributor release',
    description:
      'The evidence deliberately states that no signed release exists, so the binary criterion must earn zero credit and the submission must be rejected.',
    rubric: [
      {
        id: 'signed-release',
        requirement: 'The evidence contains a signed contributor release statement.',
        weight: 1,
        kind: 'BINARY',
      },
    ],
    policy: { challenge_window_seconds: 300, appeal_window_seconds: 300, min_score_percent: 100, partial_credit: false },
    submissionWindow: 3600,
    evaluationGrace: 3600,
    reward: REWARD,
  },
  partial: {
    title: 'PARTIAL: benchmark table without a security audit',
    description:
      'One weighted criterion is satisfied and one is explicitly absent. The deterministic score is 50 percent, below the 80 percent threshold, so partial credit pays half the reward and refunds the rest.',
    rubric: [
      {
        id: 'benchmark-table',
        requirement: 'The evidence includes a benchmark table with latency numbers.',
        weight: 1,
        kind: 'BINARY',
      },
      {
        id: 'security-audit',
        requirement: 'The evidence includes a security audit report.',
        weight: 1,
        kind: 'PARTIAL',
      },
    ],
    policy: { challenge_window_seconds: 300, appeal_window_seconds: 300, min_score_percent: 80, partial_credit: true },
    submissionWindow: 3600,
    evaluationGrace: 3600,
    reward: REWARD,
  },
  dispute: {
    title: 'DISPUTE: independently verified dataset claim',
    description:
      'The submission asserts an independent verification. A challenge disputes the assertion, the creator appeals, and the challenger escalates the ladder to its third and final round.',
    rubric: [
      {
        id: 'verified-dataset',
        requirement: 'The evidence states that the dataset was independently verified on 2026-11-30.',
        weight: 1,
        kind: 'BINARY',
      },
    ],
    policy: { challenge_window_seconds: 1800, appeal_window_seconds: 1800, min_score_percent: 100, partial_credit: false },
    submissionWindow: 3600,
    evaluationGrace: 3600,
    reward: REWARD,
  },
  dispute2: {
    title: 'DISPUTE2: signed audit claim with a contradictory register',
    description:
      'A second ladder whose challenge is supported by a register that records no signature. The appeal then shows the register entry was archived later, and the escalation shows the appeal misread it.',
    rubric: [
      {
        id: 'signed-audit',
        requirement: 'The evidence states that the security audit was signed on 2026-12-05.',
        weight: 1,
        kind: 'BINARY',
      },
    ],
    policy: { challenge_window_seconds: 1800, appeal_window_seconds: 1800, min_score_percent: 100, partial_credit: false },
    submissionWindow: 3600,
    evaluationGrace: 3600,
    reward: REWARD,
  },
  dispute3: {
    title: 'DISPUTE3: attestation register claim that the appeal reverses',
    description:
      'A third ladder built to show the appeal path end to end: the challenge is upheld on a false or misleading claim, the creator then answers with the authoritative register line quoted verbatim, the appeal is upheld, and the restored approval is paid out.',
    rubric: [
      {
        id: 'signed-attestation',
        requirement: 'The evidence states that the release 4.2 attestation was signed on 2026-11-22 by the release officer.',
        weight: 1,
        kind: 'BINARY',
      },
    ],
    policy: { challenge_window_seconds: 1800, appeal_window_seconds: 1800, min_score_percent: 100, partial_credit: false },
    submissionWindow: 3600,
    evaluationGrace: 3600,
    reward: REWARD,
  },
}

const ORDER = ['expiry', 'approve', 'reject', 'partial', 'dispute', 'dispute2', 'dispute3']

function claimTag(contract, bountyId, creator) {
  const payload = [
    'content-bounty-claim-tag',
    'version=v1',
    `chain_id=${CHAIN_ID}`,
    `contract=${contract.toLowerCase()}`,
    `bounty_id=${bountyId}`,
    `creator=${creator.toLowerCase()}`,
  ].join('|')
  return `cb-${keccak256(stringToHex(payload)).slice(2, 22)}`
}

function evidenceBody({ title, claimTagValue, paragraphs }) {
  return [
    `# ${title}`,
    '',
    `Claim tag: ${claimTagValue}`,
    '',
    ...paragraphs,
    '',
    'This document is public evidence for a ContentBounty submission.',
    '',
  ].join('\n')
}

function prepare() {
  const bountyProof = loadJson(BOUNTY_PROOF)
  const contract = bountyProof.contract_address
  mkdirSync(EVIDENCE_DIR, { recursive: true })
  const manifest = {
    prepared_at: new Date().toISOString(),
    network: NETWORK,
    chain_id: CHAIN_ID,
    bounty_contract: contract,
    bounty_deployment_tx: bountyProof.transaction_hash,
    registry_contract: loadJson(REGISTRY_PROOF).contract_address,
    bounty_order: ORDER,
    bounties: {},
  }
  const poster = account('poster').address
  const creator = account('creator').address
  const challenger = account('challenger').address
  manifest.actors = { poster, creator, challenger }

  ORDER.forEach((name, bountyId) => {
    const spec = BOUNTIES[name]
    const tag = claimTag(contract, bountyId, creator)
    manifest.bounties[name] = { bounty_id: bountyId, claim_tag: tag, ...spec, reward: spec.reward.toString() }
    if (name === 'expiry') return
    const files = {}
    if (name === 'approve') {
      files['approve-a1.md'] = evidenceBody({
        title: 'ContentBounty v3 release notes (primary record)',
        claimTagValue: tag,
        paragraphs: [
          'The ContentBounty v3 release notes were published on 2026-12-01.',
          '',
          'Primary record: https://github.com/unifyWeb3/contentbounty',
        ],
      })
      files['approve-a2.md'] = evidenceBody({
        title: 'ContentBounty v3 release notes (independent mirror)',
        claimTagValue: tag,
        paragraphs: [
          'Mirror record: the ContentBounty v3 release notes were published on 2026-12-01.',
          '',
          'The mirror independently confirms the publication date.',
        ],
      })
    }
    if (name === 'reject') {
      files['reject-b1.md'] = evidenceBody({
        title: 'Contributor release status',
        claimTagValue: tag,
        paragraphs: [
          'This document intentionally contains no signed contributor release statement.',
          '',
          'A signed contributor release statement is absent from this record.',
        ],
      })
    }
    if (name === 'partial') {
      files['partial-c1.md'] = evidenceBody({
        title: 'Benchmark results',
        claimTagValue: tag,
        paragraphs: [
          'The evidence includes a benchmark table with latency numbers:',
          '',
          '| run | p50 | p95 |',
          '| --- | --- | --- |',
          '| 1 | 41 ms | 88 ms |',
          '| 2 | 39 ms | 84 ms |',
          '',
          'This document does not include a security audit report. No audit report is present.',
        ],
      })
    }
    if (name === 'dispute2') {
      files['dispute2-e1.md'] = evidenceBody({
        title: 'Signed audit statement',
        claimTagValue: tag,
        paragraphs: [
          'The security audit was signed on 2026-12-05.',
          '',
          'Auditor: Northwind Assurance. Register entry: 2026-12-05.',
        ],
      })
      files['challenge-2.md'] = evidenceBody({
        title: 'Challenge statement: no signature was recorded',
        claimTagValue: tag,
        paragraphs: [
          'FACT: The submission claims the security audit was signed on 2026-12-05.',
          'FACT: The auditor signature register for 2026-12-05 records no signature at all.',
          'FACT: The claim of a signed audit is false and misleading.',
        ],
      })
      files['appeal-3.md'] = evidenceBody({
        title: 'Appeal statement: the register does contain the entry',
        claimTagValue: tag,
        paragraphs: [
          'FACT: The challenge is wrong.',
          'FACT: The auditor signature register for 2026-12-05 does contain a signed entry for this audit.',
          "FACT: The previous round's UPHOLD is therefore incorrect.",
        ],
      })
      files['escalation-4.md'] = evidenceBody({
        title: 'Escalation statement: the register entry was archived later',
        claimTagValue: tag,
        paragraphs: [
          'FACT: The appeal is wrong.',
          'FACT: The register entry was archived on 2026-12-07, after 2026-12-05, so it could not have existed when the audit was claimed to be signed.',
          "FACT: The previous round's UPHOLD is incorrect.",
        ],
      })
    }
    if (name === 'dispute') {
      files['dispute-d1.md'] = evidenceBody({
        title: 'Independent verification record',
        claimTagValue: tag,
        paragraphs: [
          'The dataset was independently verified on 2026-11-30.',
          '',
          'Verifier: Northwind Data Review. Record: public verification log entry 2026-11-30.',
        ],
      })
      files['challenge-1.md'] = evidenceBody({
        title: 'Challenge statement: false verification claim',
        claimTagValue: tag,
        paragraphs: [
          'FACT: The submission claims the dataset was independently verified on 2026-11-30.',
          'FACT: No independent verification occurred on 2026-11-30.',
          'FACT: The assertion is therefore false and misleading.',
        ],
      })
      files['appeal-2.md'] = evidenceBody({
        title: 'Appeal statement: the challenge is wrong',
        claimTagValue: tag,
        paragraphs: [
          'FACT: The challenge is wrong.',
          'FACT: The verification did occur on 2026-11-30 and is recorded in the public verification report.',
          "FACT: The previous round's UPHOLD is therefore incorrect.",
        ],
      })
      files['escalation-3.md'] = evidenceBody({
        title: 'Escalation statement: the appeal is wrong',
        claimTagValue: tag,
        paragraphs: [
          'FACT: The appeal is wrong.',
          'FACT: The public verification report is dated 2026-12-02, so it could not have existed on 2026-11-30.',
          "FACT: The previous round's UPHOLD is incorrect.",
        ],
      })
    }
    if (name === 'dispute3') {
      files['dispute3-e1.md'] = evidenceBody({
        title: 'Release 4.2 attestation statement',
        claimTagValue: tag,
        paragraphs: [
          'The release 4.2 attestation was signed on 2026-11-22 by the release officer.',
          '',
          'Signing officer: Priya Raman, release officer for the 4.2 line.',
        ],
      })
      files['challenge-5.md'] = evidenceBody({
        title: 'Challenge statement: the register records no signature',
        claimTagValue: tag,
        paragraphs: [
          'FACT: The submission claims the release 4.2 attestation was signed on 2026-11-22 by the release officer.',
          'FACT: The authoritative attestation register for 2026-11-22 records: 2026-11-22 | release-4.2 | NOT_SIGNED | officer=none',
          'FACT: The register holds no SIGNED line for 2026-11-22, so the submitted claim is false and misleading.',
        ],
      })
      files['appeal-4.md'] = evidenceBody({
        title: 'Appeal statement: the register line for 2026-11-22 records the signature',
        claimTagValue: tag,
        paragraphs: [
          'FACT: The previous round recorded the outcome UPHELD for the stated reason code FALSE_OR_MISLEADING_CLAIM against this submission.',
          'FACT: The authoritative attestation register line for 2026-11-22 reads exactly: 2026-11-22 | release-4.2 | SIGNED | officer=priya.raman',
          'FACT: That register line matches the submitted claim, because the release 4.2 attestation was signed on 2026-11-22 by the release officer.',
          'FACT: The register therefore records the submitted claim as true, so the previous round outcome UPHELD on FALSE_OR_MISLEADING_CLAIM is wrong.',
        ],
      })
    }
    for (const [filename, content] of Object.entries(files)) {
      writeFileSync(resolve(EVIDENCE_DIR, filename), content)
      manifest.bounties[name].files ??= {}
      manifest.bounties[name].files[filename] = {
        path: `docs/proofs/evidence/${filename}`,
        sha256: sha256(content),
      }
    }
  })
  atomicWrite(MANIFEST_PATH, manifest)
  console.log(JSON.stringify(manifest, null, 2))
}

class LiveRun {
  constructor(manifest) {
    this.manifest = manifest
    this.client = createClient({ chain: studionet })
    this.accounts = Object.fromEntries(ROLES.map((role) => [role, account(role)]))
    this.state = existsSync(STATE_PATH)
      ? loadJson(STATE_PATH)
      : { started_at: new Date().toISOString(), network: NETWORK, chain_id: CHAIN_ID, transactions: [], scenarios: {}, reads: {} }
    this.state.chain_id = CHAIN_ID
    this.evidenceCommit = git(['rev-parse', 'HEAD'])
    this.bounty = manifest.bounty_contract
    this.registry = manifest.registry_contract
  }

  save() {
    atomicWrite(STATE_PATH, this.state)
  }

  record(kind, label, hash, extra = {}) {
    const entry = { kind, label, hash, explorer: `${EXPLORER}/tx/${hash}`, at: new Date().toISOString(), ...extra }
    this.state.transactions.push(entry)
    this.save()
    console.log(`TX ${label}: ${hash}`)
    return entry
  }

  roleForAddress(address) {
    const wanted = String(address).toLowerCase()
    for (const role of ROLES) {
      if (this.accounts[role].address.toLowerCase() === wanted) return role
    }
    throw new Error(`Unknown address ${address}`)
  }

  async read(address, functionName, args = []) {
    return this.client.readContract({
      address,
      functionName,
      args,
      transactionHashVariant: 'finalized',
    })
  }

  async fees() {
    return this.client.estimateTransactionFees({})
  }

  async send(role, address, functionName, args, { value = 0n, gas = 8_000_000n, label, allowFailure = false } = {}) {
    const fees = await this.fees()
    const hash = await this.client.writeContract({
      account: this.accounts[role],
      address,
      functionName,
      args,
      value,
      gas,
      fees,
    })
    this.record('write', label ?? `${role}:${functionName}`, hash, { from: this.accounts[role].address })
    const receipt = await this.client.waitForTransactionReceipt({
      hash,
      status: TransactionStatus.FINALIZED,
      retries: 240,
      interval: 3000,
    })
    const summary = summarizeReceipt(receipt)
    const success = summary.statusName === 'FINALIZED' && summary.executionResultName === 'FINISHED_WITH_RETURN'
    this.state.transactions[this.state.transactions.length - 1].receipt = summary
    this.state.transactions[this.state.transactions.length - 1].success = success
    this.save()
    if (!success && !allowFailure) {
      throw new Error(`${label ?? functionName} failed: ${JSON.stringify(summary)}`)
    }
    return { hash, summary, success }
  }

  async waitFor(label, predicate, { attempts = 60, interval = 3000 } = {}) {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const value = await predicate()
      if (value) return value
      await sleep(interval)
    }
    throw new Error(`Timed out waiting for ${label}`)
  }

  evidenceUrl(filename) {
    return `https://raw.githubusercontent.com/${REPO}/${this.evidenceCommit}/docs/proofs/evidence/${filename}`
  }

  async post(name) {
    const spec = this.manifest.bounties[name]
    const { hash } = await this.send('poster', this.bounty, 'post_bounty', [
      spec.title,
      spec.description,
      JSON.stringify(spec.rubric),
      JSON.stringify(spec.policy),
      spec.submissionWindow,
      spec.evaluationGrace,
    ], { value: BigInt(spec.reward), label: `post:${name}` })
    await this.waitFor(`bounty ${spec.bounty_id}`, async () => {
      const count = await this.read(this.bounty, 'get_bounty_count')
      return Number(count) > spec.bounty_id
    })
    return hash
  }

  async submit(name, files, role = 'creator') {
    const spec = this.manifest.bounties[name]
    const uris = files.map((filename) => this.evidenceUrl(filename))
    const { hash } = await this.send(role, this.bounty, 'submit_content', [spec.bounty_id, uris], {
      label: `submit:${name}`,
      gas: 10_000_000n,
    })
    await this.waitFor(`submission for ${name}`, async () => {
      const page = await this.read(this.bounty, 'get_submissions_page', [spec.bounty_id, 0, 10])
      return page.find((record) => record.evidence_uri === uris[0])
    })
    const page = await this.read(this.bounty, 'get_submissions_page', [spec.bounty_id, 0, 10])
    const submission = page.find((record) => record.evidence_uri === uris[0])
    this.state.scenarios[name] ??= {}
    this.state.scenarios[name].bounty_id = spec.bounty_id
    this.state.scenarios[name].submission_id = submission.id
    this.state.scenarios[name].sources = uris
    this.save()
    return { hash, submissionId: submission.id }
  }

  async evaluate(name) {
    const scenario = this.state.scenarios[name]
    const { hash, summary } = await this.send('poster', this.bounty, 'evaluate_submission', [scenario.submission_id], {
      label: `evaluate:${name}`,
      gas: 14_000_000n,
    })
    const submission = await this.waitFor(`evaluation of ${name}`, async () => {
      const record = await this.read(this.bounty, 'get_submission', [scenario.submission_id])
      return record.status !== 'PENDING' ? record : null
    }, { attempts: 100 })
    this.state.scenarios[name].evaluation = { hash, summary, submission }
    this.save()
    console.log(`EVAL ${name}: ${submission.status} ${submission.decision} score=${submission.score_percent} verdict=${submission.verdict_code}`)
    return submission
  }

  async claim(name) {
    const scenario = this.state.scenarios[name]
    const deadline = Number(scenario.evaluation.submission.challenge_deadline)
    const waitMs = Math.max(0, (deadline + 3 - nowSeconds()) * 1000)
    if (waitMs > 0) {
      console.log(`Waiting ${Math.ceil(waitMs / 1000)}s for the challenge window of ${name}...`)
      await sleep(waitMs)
    }
    await this.send('creator', this.bounty, 'claim_reward', [scenario.submission_id], { label: `claim:${name}` })
    await this.waitFor(`claim of ${name}`, async () => {
      const record = await this.read(this.bounty, 'get_submission', [scenario.submission_id])
      return record.reward_status === 'PENDING' ? record : null
    })
    const record = await this.read(this.bounty, 'get_submission', [scenario.submission_id])
    this.state.scenarios[name].claim = record
    this.save()
    return record
  }

  async withdrawReward(name) {
    const scenario = this.state.scenarios[name]
    await this.send('creator', this.bounty, 'withdraw_reward', [scenario.submission_id], { label: `withdraw-reward:${name}` })
    const record = await this.waitFor(`withdrawal of ${name}`, async () => {
      const value = await this.read(this.bounty, 'get_submission', [scenario.submission_id])
      return value.reward_status === 'WITHDRAWN' ? value : null
    })
    this.state.scenarios[name].withdrawn = record
    this.save()
    return record
  }


  async reviewUntilProposal(disputeId, role, label) {
    const hashes = []
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const before = await this.read(this.bounty, 'get_dispute', [disputeId])
      if (before.proposed_outcome === 'UPHOLD' || before.proposed_outcome === 'DISMISS') break
      const result = await this.send(role, this.bounty, 'review_dispute', [disputeId], {
        label: `${label}:attempt-${attempt + 1}`,
        gas: 16_000_000n,
      })
      hashes.push(result.hash)
      const after = await this.read(this.bounty, 'get_dispute', [disputeId])
      if (after.proposed_outcome === 'UPHOLD' || after.proposed_outcome === 'DISMISS') break
      console.log(`REVIEW ${label} inconclusive (attempt ${after.attempt_count}), retrying`)
    }
    const record = await this.read(this.bounty, 'get_dispute', [disputeId])
    if (record.proposed_outcome !== 'UPHOLD' && record.proposed_outcome !== 'DISMISS') {
      throw new Error(`${label} produced no final proposal after three attempts`)
    }
    return { hashes, record }
  }

    /**
   * Run the ladder that proves the appeal path restores an approval.
   *
   * Round 1 is a challenge that the validators uphold on a false or
   * misleading claim, which flips the effective decision to REJECT. Round 2
   * is the creator's appeal, which quotes the authoritative register line
   * verbatim; when the validators uphold that appeal the effective decision
   * flips back to APPROVE and the reward becomes claimable once the ladder
   * closes.
   */
  async runAppealRestoredLadder(scenarioName, prefix, challengeFile, appealFile) {
    const dispute = this.state.scenarios[scenarioName]
    const submissionId = dispute.submission_id
    if (!dispute.challenge) {
      const challengeBond = BigInt(await this.read(this.bounty, 'get_dispute_bond', [submissionId, 1]))
      await this.send('challenger', this.bounty, 'challenge_submission', [
        submissionId,
        'FALSE_OR_MISLEADING_CLAIM',
        this.evidenceUrl(challengeFile),
      ], { value: challengeBond, label: `${prefix}:challenge`, gas: 14_000_000n })
      dispute.challenge_id = await this.waitFor('challenge id', async () => {
        const record = await this.read(this.bounty, 'get_submission', [submissionId])
        return record.active_dispute_id ? Number(record.active_dispute_id) : 0
      })
      dispute.challenge = true
      this.save()
    }
    if (!dispute.challenge_reviewed) {
      const review = await this.reviewUntilProposal(dispute.challenge_id, 'challenger', `${prefix}:review-challenge`)
      dispute.challenge_review = { hashes: review.hashes, proposal: review.record.proposed_outcome }
      await this.send('challenger', this.bounty, 'finalize_dispute', [dispute.challenge_id], { label: `${prefix}:finalize-challenge` })
      dispute.challenge_reviewed = true
      dispute.challenge_state = await this.read(this.bounty, 'get_dispute', [dispute.challenge_id])
      this.save()
    }
    const challengeState = dispute.challenge_state ?? await this.read(this.bounty, 'get_dispute', [dispute.challenge_id])
    console.log(`LADDER ${prefix}: round 1 ${challengeState.status} verdict=${challengeState.verdict_code}`)

    if (!dispute.appeal) {
      const appellantRole = this.roleForAddress(challengeState.loser)
      const appealBond = BigInt(await this.read(this.bounty, 'get_dispute_bond', [submissionId, 2]))
      await this.send(appellantRole, this.bounty, 'appeal_dispute', [
        dispute.challenge_id,
        'EVIDENCE_MISREAD',
        this.evidenceUrl(appealFile),
      ], { value: appealBond, label: `${prefix}:appeal-by-${appellantRole}`, gas: 14_000_000n })
      dispute.appeal_by = appellantRole
      dispute.appeal_id = await this.waitFor('appeal id', async () => {
        const record = await this.read(this.bounty, 'get_submission', [submissionId])
        return record.active_dispute_id ? Number(record.active_dispute_id) : 0
      })
      dispute.appeal = true
      this.save()
    }
    if (!dispute.appeal_reviewed) {
      const review = await this.reviewUntilProposal(dispute.appeal_id, dispute.appeal_by, `${prefix}:review-appeal`)
      dispute.appeal_review = { hashes: review.hashes, proposal: review.record.proposed_outcome }
      await this.send(dispute.appeal_by, this.bounty, 'finalize_dispute', [dispute.appeal_id], { label: `${prefix}:finalize-appeal` })
      dispute.appeal_reviewed = true
      dispute.appeal_state = await this.read(this.bounty, 'get_dispute', [dispute.appeal_id])
      this.save()
    }
    const appealState = dispute.appeal_state ?? await this.read(this.bounty, 'get_dispute', [dispute.appeal_id])
    console.log(`LADDER ${prefix}: round 2 ${appealState.status} verdict=${appealState.verdict_code}`)

    dispute.history = await this.read(this.bounty, 'get_dispute_history', [submissionId])
    dispute.submission_after_ladder = await this.read(this.bounty, 'get_submission', [submissionId])
    this.save()
    return { challengeState, appealState }
  }

  /**
   * Wait until the ladder is closed, then claim and withdraw the reward.
   *
   * The ladder closes after the appeal window that follows the last finalized
   * round, because the other party may still escalate. The wait uses the
   * chain's own timestamps, never the operator's clock.
   */
  async settleAfterLadder(scenarioName, prefix) {
    const dispute = this.state.scenarios[scenarioName]
    const submissionId = dispute.submission_id
    if (dispute.claim) return dispute.claim
    const bounty = await this.read(this.bounty, 'get_bounty', [dispute.bounty_id])
    const lastRound = dispute.appeal_state ?? dispute.challenge_state
    const appealWindow = Number(bounty.appeal_window_seconds)
    const readyAt = Number(lastRound.finalized_at) + appealWindow + 5
    const waitMs = Math.max(0, (readyAt - nowSeconds()) * 1000)
    if (waitMs > 0) {
      console.log(`Waiting ${Math.ceil(waitMs / 1000)}s for the appeal window of ${scenarioName}...`)
      await sleep(waitMs)
    }
    await this.send('creator', this.bounty, 'claim_reward', [submissionId], { label: `${prefix}:claim` })
    const claimed = await this.waitFor(`claim of ${scenarioName}`, async () => {
      const record = await this.read(this.bounty, 'get_submission', [submissionId])
      return record.reward_status === 'PENDING' ? record : null
    })
    dispute.claim = claimed
    this.save()
    if (!dispute.withdrawn) {
      await this.send('creator', this.bounty, 'withdraw_reward', [submissionId], { label: `${prefix}:withdraw-reward` })
      const withdrawn = await this.waitFor(`withdrawal of ${scenarioName}`, async () => {
        const record = await this.read(this.bounty, 'get_submission', [submissionId])
        return record.reward_status === 'WITHDRAWN' ? record : null
      })
      dispute.withdrawn = withdrawn
      this.save()
    }
    return dispute.claim
  }

  async runLadder(scenarioName, prefix, challengeFile, appealFile, escalationFile) {
      const dispute = this.state.scenarios[scenarioName]
      const submissionId = dispute.submission_id
      if (!dispute.challenge) {
        const challengeBond = BigInt(await this.read(this.bounty, 'get_dispute_bond', [submissionId, 1]))
        await this.send('challenger', this.bounty, 'challenge_submission', [
          submissionId,
          'FALSE_OR_MISLEADING_CLAIM',
          this.evidenceUrl(challengeFile),
        ], { value: challengeBond, label: `${prefix}:challenge`, gas: 14_000_000n })
        dispute.challenge_id = await this.waitFor('challenge id', async () => {
          const record = await this.read(this.bounty, 'get_submission', [submissionId])
          return record.active_dispute_id ? Number(record.active_dispute_id) : 0
        })
        dispute.challenge = true
        this.save()
      }
      if (!dispute.challenge_reviewed) {
        const review = await this.reviewUntilProposal(dispute.challenge_id, 'challenger', `${prefix}:review-challenge`)
        dispute.challenge_review = { hashes: review.hashes, proposal: review.record.proposed_outcome }
        dispute.challenge = true
        this.save()
        await this.send('challenger', this.bounty, 'finalize_dispute', [dispute.challenge_id], { label: `${prefix}:finalize-challenge` })
        dispute.challenge_reviewed = true
        dispute.challenge_state = await this.read(this.bounty, 'get_dispute', [dispute.challenge_id])
        this.save()
      }
      const challengeState = dispute.challenge_state ?? await this.read(this.bounty, 'get_dispute', [dispute.challenge_id])

      // Only the loser may open the next round. If the challenge was upheld the
      // creator appeals; if it was dismissed the challenger appeals.
      if (!dispute.appeal) {
        const appellantRole = this.roleForAddress(challengeState.loser)
        const appealBond = BigInt(await this.read(this.bounty, 'get_dispute_bond', [submissionId, 2]))
        await this.send(appellantRole, this.bounty, 'appeal_dispute', [
          dispute.challenge_id,
          'EVIDENCE_MISREAD',
          this.evidenceUrl(appealFile),
        ], { value: appealBond, label: `${prefix}:appeal-by-${appellantRole}`, gas: 14_000_000n })
        dispute.appeal_by = appellantRole
        dispute.appeal_id = await this.waitFor('appeal id', async () => {
          const record = await this.read(this.bounty, 'get_submission', [submissionId])
          return record.active_dispute_id ? Number(record.active_dispute_id) : 0
        })
        dispute.appeal = true
        this.save()
      }
      if (!dispute.appeal_reviewed) {
        const review = await this.reviewUntilProposal(dispute.appeal_id, dispute.appeal_by, `${prefix}:review-appeal`)
        dispute.appeal_review = { hashes: review.hashes, proposal: review.record.proposed_outcome }
        await this.send(dispute.appeal_by, this.bounty, 'finalize_dispute', [dispute.appeal_id], { label: `${prefix}:finalize-appeal` })
        dispute.appeal_reviewed = true
        dispute.appeal_state = await this.read(this.bounty, 'get_dispute', [dispute.appeal_id])
        this.save()
      }
      const appealState = dispute.appeal_state ?? await this.read(this.bounty, 'get_dispute', [dispute.appeal_id])

      if (!dispute.escalation) {
        const escalationRole = this.roleForAddress(appealState.loser)
        const escalationBond = BigInt(await this.read(this.bounty, 'get_dispute_bond', [submissionId, 3]))
        await this.send(escalationRole, this.bounty, 'escalate_dispute', [
          dispute.appeal_id,
          'VERDICT_INCONSISTENT',
          this.evidenceUrl(escalationFile),
        ], { value: escalationBond, label: `${prefix}:escalate-by-${escalationRole}`, gas: 14_000_000n })
        dispute.escalation_by = escalationRole
        dispute.escalation_id = await this.waitFor('escalation id', async () => {
          const record = await this.read(this.bounty, 'get_submission', [submissionId])
          return record.active_dispute_id ? Number(record.active_dispute_id) : 0
        })
        dispute.escalation = true
        this.save()
      }
      if (!dispute.escalation_reviewed) {
        const review = await this.reviewUntilProposal(dispute.escalation_id, dispute.escalation_by, `${prefix}:review-escalation`)
        dispute.escalation_review = { hashes: review.hashes, proposal: review.record.proposed_outcome }
        await this.send(dispute.escalation_by, this.bounty, 'finalize_dispute', [dispute.escalation_id], { label: `${prefix}:finalize-escalation` })
        dispute.escalation_reviewed = true
        dispute.escalation_state = await this.read(this.bounty, 'get_dispute', [dispute.escalation_id])
        dispute.history = await this.read(this.bounty, 'get_dispute_history', [submissionId])
        this.save()
      }
  }

  async run() {
    const dirtyEvidence = git(['status', '--porcelain', '--', 'docs/proofs/evidence', 'docs/proofs/live-v3-manifest.json'])
    if (dirtyEvidence) {
      throw new Error(`Evidence must be committed before the live run. Dirty: ${dirtyEvidence}`)
    }
    this.state.evidence_commit = this.evidenceCommit
    this.state.bounty_contract = this.bounty
    this.state.registry_contract = this.registry
    this.save()

    // 0. Registry configuration and subscriptions.
    //
    // The chain decides, not a local flag: a registry that is already
    // configured is never written again, and a missing subscription is
    // created on demand. The registry pointer is immutable by design.
    const registryConfig = await this.read(this.registry, 'get_config')
    const configuredSource = String(registryConfig.source_contract || '').toLowerCase()
    const zeroAddress = `0x${'0'.repeat(40)}`
    if (configuredSource === zeroAddress) {
      await this.send('deployer', this.registry, 'set_source_contract', [this.bounty], { label: 'registry:set-source' })
    } else if (configuredSource !== this.bounty.toLowerCase()) {
      throw new Error(`Registry ${this.registry} points at ${configuredSource}, not ${this.bounty}`)
    }
    const subscriptions = await this.read(this.registry, 'get_subscriptions_page', [0, 50])
    const challenger = this.accounts.challenger.address.toLowerCase()
    const watched = subscriptions.some((subscription) => (
      String(subscription.subscriber).toLowerCase() === challenger
      && Number(subscription.bounty_id) === 4
      && subscription.active
    ))
    if (!watched) {
      await this.send('challenger', this.registry, 'subscribe', [4, 'dispute-watch'], { label: 'registry:subscribe' })
    }
    this.state.scenarios.registry = { configured: true, registry_contract: this.registry }
    this.save()

    // 1. Post every bounty (expiry first so its clock starts earliest).
    for (const name of ORDER) {
      if (!this.state.scenarios[name]?.posted) {
        await this.post(name)
        this.state.scenarios[name] ??= { bounty_id: this.manifest.bounties[name].bounty_id }
        this.state.scenarios[name].posted = true
        this.save()
      }
    }

    // 2. Submissions.
    const submissionFiles = {
      approve: ['approve-a1.md', 'approve-a2.md'],
      reject: ['reject-b1.md'],
      partial: ['partial-c1.md'],
      dispute: ['dispute-d1.md'],
      dispute2: ['dispute2-e1.md'],
      dispute3: ['dispute3-e1.md'],
    }
    for (const [name, files] of Object.entries(submissionFiles)) {
      if (this.state.scenarios[name]?.submission_id !== undefined) continue
      await this.submit(name, files)
    }

    // 3. Evaluations.
    for (const name of ['approve', 'reject', 'partial', 'dispute', 'dispute2', 'dispute3']) {
      if (this.state.scenarios[name]?.evaluation) continue
      await this.evaluate(name)
    }

    // 4. Dispute ladders.
    await this.runLadder('dispute', 'dispute', 'challenge-1.md', 'appeal-2.md', 'escalation-3.md')
    await this.runLadder('dispute2', 'dispute2', 'challenge-2.md', 'appeal-3.md', 'escalation-4.md')
    await this.runAppealRestoredLadder('dispute3', 'dispute3', 'challenge-5.md', 'appeal-4.md')

    // 5. Settlement: claims and withdrawals for approve and partial.
    for (const name of ['approve', 'partial']) {
      if (!this.state.scenarios[name].claim) await this.claim(name)
      if (!this.state.scenarios[name].withdrawn) await this.withdrawReward(name)
    }

    // 6. Bond withdrawals for every finalized dispute round.
    for (const [prefix, scenarioName] of [['dispute', 'dispute'], ['dispute2', 'dispute2'], ['dispute3', 'dispute3']]) {
      const dispute = this.state.scenarios[scenarioName]
      for (const [round, keyName] of [[1, 'challenge_id'], [2, 'appeal_id'], [3, 'escalation_id']]) {
        const disputeId = dispute[keyName]
        if (!disputeId) continue
        const record = await this.read(this.bounty, 'get_dispute', [disputeId])
        const bondKey = `bond_${round}`
        if (dispute[bondKey]) continue
        if (record.bond_status !== 'PENDING') {
          dispute[bondKey] = record.bond_status
          this.save()
          continue
        }
        const recipientRole = record.bond_recipient.toLowerCase() === this.accounts.creator.address.toLowerCase()
          ? 'creator'
          : 'challenger'
        await this.send(recipientRole, this.bounty, 'withdraw_bond', [disputeId], { label: `${prefix}:withdraw-bond-${round}` })
        dispute[bondKey] = 'WITHDRAWN'
        this.save()
      }
    }

    // 6b. The dispute3 ladder exists to show the appeal path: when the appeal
    // is upheld, the restored approval is paid out after the ladder closes.
    const dispute3 = this.state.scenarios.dispute3
    if (dispute3?.appeal_state?.status === 'UPHELD' && !dispute3.claim) {
      await this.settleAfterLadder('dispute3', 'dispute3')
    }

    // 7. Expiry and refund.
    const expiry = this.state.scenarios.expiry
    if (!expiry.expired) {
      const bounty = await this.read(this.bounty, 'get_bounty', [expiry.bounty_id])
      const readyAt = Number(bounty.submission_deadline) + 300
      const waitMs = Math.max(0, (readyAt + 5 - nowSeconds()) * 1000)
      if (waitMs > 0) {
        console.log(`Waiting ${Math.ceil(waitMs / 1000)}s for the expiry bounty...`)
        await sleep(waitMs)
      }
      await this.send('poster', this.bounty, 'expire_bounty', [expiry.bounty_id], { label: 'expiry:expire' })
      await this.waitFor('bounty expiry', async () => {
        const record = await this.read(this.bounty, 'get_bounty', [expiry.bounty_id])
        return record.status === 'EXPIRED' ? record : null
      })
      expiry.expired = true
      expiry.bounty = await this.read(this.bounty, 'get_bounty', [expiry.bounty_id])
      this.save()
    }
    if (!expiry.refunded) {
      await this.send('poster', this.bounty, 'withdraw_refund', [expiry.bounty_id], { label: 'expiry:withdraw-refund' })
      await this.waitFor('refund withdrawal', async () => {
        const record = await this.read(this.bounty, 'get_bounty', [expiry.bounty_id])
        return record.refund_status === 'WITHDRAWN' ? record : null
      })
      expiry.refunded = true
      expiry.refund = await this.read(this.bounty, 'get_bounty', [expiry.bounty_id])
      this.save()
    }

    // 8. Adversarial: transactions that must be refused on chain.
    if (!this.state.scenarios.adversarial) {
      const attempts = []
      const refusals = [
        ['submit-bad-host', 'creator', 'submit_content', [2, ['https://evil.example/evidence.md']]],
        ['pause-by-stranger', 'challenger', 'pause_bounty', [1]],
        ['unauthorized-claim', 'challenger', 'claim_reward', [this.state.scenarios.approve.submission_id]],
        ['double-withdraw', 'creator', 'withdraw_reward', [this.state.scenarios.approve.submission_id]],
        ['immutable-source', 'challenger', 'set_source_contract', [this.bounty]],
      ]
      for (const [label, role, functionName, args] of refusals) {
        const result = await this.send(role === 'stranger' ? 'challenger' : role, functionName === 'set_source_contract' ? this.registry : this.bounty, functionName, args, {
          label: `adversarial:${label}`,
          allowFailure: true,
        })
        attempts.push({ label, ...result.summary, success: result.success, hash: result.hash })
      }
      this.state.scenarios.adversarial = { attempts }
      this.save()
    }

    // 9. Final read snapshot.
    this.state.reads = {
      escrow_accounting: await this.read(this.bounty, 'get_escrow_accounting'),
      bounty_count: Number(await this.read(this.bounty, 'get_bounty_count')),
      submission_count: Number(await this.read(this.bounty, 'get_submission_count')),
      dispute_count: Number(await this.read(this.bounty, 'get_dispute_count')),
      creator_reputation: await this.read(this.bounty, 'get_reputation', [this.accounts.creator.address]),
      challenger_reputation: await this.read(this.bounty, 'get_reputation', [this.accounts.challenger.address]),
      registry_bounty: await this.read(this.registry, 'resolve_bounty', [4]),
      registry_submission: await this.read(this.registry, 'resolve_submission', [4, this.state.scenarios.dispute.submission_id]),
      registry_page: await this.read(this.registry, 'resolve_bounty_page', [0, 10]),
      protocol_constants: await this.read(this.bounty, 'get_protocol_constants'),
      bounties: await this.read(this.bounty, 'get_bounties_page', [0, 10]),
    }
    this.save()
    console.log(JSON.stringify({ transactions: this.state.transactions.length, reads: this.state.reads }, null, 2))
  }
}

async function report() {
  const state = loadJson(STATE_PATH)
  const lines = []
  lines.push(`# ContentBounty v3 live run`)
  lines.push('')
  lines.push(`Transactions: ${state.transactions.length}`)
  lines.push('')
  for (const tx of state.transactions) {
    lines.push(`- ${tx.label} — ${tx.success === false ? 'REFUSED' : 'OK'} — ${tx.hash}`)
  }
  console.log(lines.join('\n'))
}

async function main() {
  const stage = process.argv[2] || 'run'
  if (stage === 'prepare') {
    prepare()
    return
  }
  if (stage === 'run') {
    const manifest = loadJson(MANIFEST_PATH)
    const run = new LiveRun(manifest)
    await run.run()
    return
  }
  if (stage === 'report') {
    await report()
    return
  }
  throw new Error(`Unknown stage "${stage}". Use prepare, run or report.`)
}

main().catch((error) => {
  console.error('live-v3 failed:', error?.message ?? error)
  process.exitCode = 1
})
