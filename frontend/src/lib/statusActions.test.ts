import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  BOUNTY_STATUSES,
  DISPUTE_KINDS,
  DISPUTE_OUTCOMES,
  DISPUTE_STATUSES,
  LIABILITY_STATUSES,
  MAX_DISPUTE_ROUNDS,
  REPUTATION_TIERS,
  SUBMISSION_STATUSES,
  VERDICT_CODES,
  availableActions,
  isZeroAddress,
  ladderClosed,
  mayOpenNextRound,
  registryActions,
  sameAddress,
  type BountyState,
  type DisputeState,
  type SubmissionState,
} from './statusActions'

const CONTRACT_SOURCE = fileURLToPath(new URL('../../../contracts/content_bounty.py', import.meta.url))
const REGISTRY_SOURCE = fileURLToPath(new URL('../../../contracts/content_registry.py', import.meta.url))

function contractConstants(): Record<string, string> {
  const source = readFileSync(CONTRACT_SOURCE, 'utf8')
  const constants: Record<string, string> = {}
  const pattern = /^([A-Z][A-Z0-9_]*)\s*=\s*"([^"]*)"/gm
  let match: RegExpExecArray | null
  while ((match = pattern.exec(source)) !== null) {
    constants[match[1]] = match[2]
  }
  return constants
}

function registryConstants(): Record<string, string> {
  const source = readFileSync(REGISTRY_SOURCE, 'utf8')
  const constants: Record<string, string> = {}
  const pattern = /^([A-Z][A-Z0-9_]*)\s*=\s*"([^"]*)"/gm
  let match: RegExpExecArray | null
  while ((match = pattern.exec(source)) !== null) {
    constants[match[1]] = match[2]
  }
  return constants
}

const CONSTANTS = contractConstants()
const REGISTRY_CONSTANTS = registryConstants()

function bounty(overrides: Partial<BountyState> = {}): BountyState {
  return {
    id: 0,
    poster: '0xposter',
    status: 'OPEN',
    submission_deadline: 1_000,
    evaluation_deadline: 2_000,
    submission_count: 0,
    has_winner: false,
    has_provisional_winner: false,
    provisional_submission_id: 0,
    refund_status: '',
    refund_amount: 0,
    escrow_balance: 0,
    challenge_window_seconds: 300,
    appeal_window_seconds: 300,
    paused: false,
    ...overrides,
  }
}

function submission(overrides: Partial<SubmissionState> = {}): SubmissionState {
  return {
    id: 0,
    bounty_id: 0,
    creator: '0xcreator',
    status: 'PENDING',
    attempt_count: 0,
    challenge_deadline: 1_500,
    active_dispute_id: 0,
    latest_dispute_id: 0,
    dispute_round_count: 0,
    reward_claimed: false,
    reward_status: '',
    reward_amount: 0,
    ...overrides,
  }
}

function dispute(overrides: Partial<DisputeState> = {}): DisputeState {
  return {
    id: 1,
    submission_id: 0,
    round: 1,
    kind: 'CHALLENGE',
    initiator: '0xchallenger',
    respondent: '0xcreator',
    loser: '0x0000000000000000000000000000000000000000',
    status: 'OPEN',
    review_deadline: 1_500,
    attempt_count: 0,
    proposed_outcome: '',
    finalized_at: 0,
    bond: 10,
    bond_status: 'ESCROWED',
    bond_recipient: '0x0000000000000000000000000000000000000000',
    ...overrides,
  }
}

describe('contract vocabulary', () => {
  it('matches the bounty status constants declared in the contract source', () => {
    expect([...BOUNTY_STATUSES].sort()).toEqual(
      [
        CONSTANTS.BOUNTY_OPEN,
        CONSTANTS.BOUNTY_LOCKED,
        CONSTANTS.BOUNTY_FILLED,
        CONSTANTS.BOUNTY_CANCELLED,
        CONSTANTS.BOUNTY_EXPIRED,
      ].sort(),
    )
  })

  it('matches the submission status constants declared in the contract source', () => {
    expect([...SUBMISSION_STATUSES].sort()).toEqual(
      [
        CONSTANTS.SUBMISSION_PENDING,
        CONSTANTS.SUBMISSION_APPROVED_PENDING,
        CONSTANTS.SUBMISSION_PARTIAL_PENDING,
        CONSTANTS.SUBMISSION_APPROVED,
        CONSTANTS.SUBMISSION_PARTIAL,
        CONSTANTS.SUBMISSION_REJECTED,
        CONSTANTS.SUBMISSION_INCONCLUSIVE,
        CONSTANTS.SUBMISSION_SUPERSEDED,
      ].sort(),
    )
  })

  it('matches the dispute status constants declared in the contract source', () => {
    expect([...DISPUTE_STATUSES].sort()).toEqual(
      [
        CONSTANTS.DISPUTE_OPEN,
        CONSTANTS.DISPUTE_UPHELD,
        CONSTANTS.DISPUTE_DISMISSED,
        CONSTANTS.DISPUTE_TIMED_OUT,
      ].sort(),
    )
  })

  it('matches the dispute round names declared in the contract source', () => {
    expect([...DISPUTE_KINDS].sort()).toEqual(
      [
        CONSTANTS.DISPUTE_ROUND_CHALLENGE,
        CONSTANTS.DISPUTE_ROUND_APPEAL,
        CONSTANTS.DISPUTE_ROUND_ESCALATION,
      ].sort(),
    )
  })

  it('matches the liability status constants declared in the contract source', () => {
    expect([...LIABILITY_STATUSES].sort()).toEqual(
      [CONSTANTS.LIABILITY_NONE, CONSTANTS.LIABILITY_PENDING, CONSTANTS.LIABILITY_WITHDRAWN].sort(),
    )
  })

  it('matches the dispute outcome vocabulary declared in the contract source', () => {
    expect([...DISPUTE_OUTCOMES]).toEqual(['', 'UPHOLD', 'DISMISS', 'INCONCLUSIVE'])
  })

  it('matches the reputation tiers declared in the contract source', () => {
    expect([...REPUTATION_TIERS].sort()).toEqual(
      [
        CONSTANTS.REPUTATION_TIER_NOVICE,
        CONSTANTS.REPUTATION_TIER_CONTRIBUTOR,
        CONSTANTS.REPUTATION_TIER_ESTABLISHED,
        CONSTANTS.REPUTATION_TIER_TRUSTED,
      ].sort(),
    )
  })

  it('publishes exactly the eighteen verdict codes the contract declares', () => {
    const published = VERDICT_CODES.filter((code) => code !== '')
    expect(published).toHaveLength(18)
    expect(new Set(published).size).toBe(18)
    for (const code of published) {
      expect(Object.values(CONSTANTS)).toContain(code)
    }
  })

  it('keeps the empty verdict sentinel that the contract uses for unset verdicts', () => {
    expect(VERDICT_CODES[0]).toBe('')
    expect(VERDICT_CODES).toContain('')
  })

  it('exposes the registry source statuses declared in the registry source', () => {
    expect(REGISTRY_CONSTANTS.SOURCE_STATUS_OK).toBe('OK')
    expect(REGISTRY_CONSTANTS.SOURCE_STATUS_UNAVAILABLE).toBe('SOURCE_UNAVAILABLE')
  })

  it('exposes the registry source details declared in the registry source', () => {
    expect(REGISTRY_CONSTANTS.DETAIL_NOT_CONFIGURED).toBe('NOT_CONFIGURED')
    expect(REGISTRY_CONSTANTS.DETAIL_CALL_FAILED).toBe('CALL_FAILED')
    expect(REGISTRY_CONSTANTS.DETAIL_INVALID_SOURCE_SHAPE).toBe('INVALID_SOURCE_SHAPE')
    expect(REGISTRY_CONSTANTS.DETAIL_SUBMISSION_NOT_IN_BOUNTY).toBe('SUBMISSION_NOT_IN_BOUNTY')
  })
})

describe('availableActions: bounty level', () => {
  it('offers nothing without a selected bounty', () => {
    const set = availableActions({ now: 0, wallet: null, bounty: null, submissions: [], disputes: [] })
    expect(set.bounty).toEqual([])
    expect(set.submission).toEqual({})
    expect(set.dispute).toEqual({})
  })

  it.each([
    ['OPEN', true],
    ['LOCKED', true],
    ['FILLED', false],
    ['CANCELLED', false],
    ['EXPIRED', false],
  ] as const)('offers submission on a %s bounty: %s', (status, expected) => {
    const set = availableActions({
      now: 100,
      wallet: '0xstranger',
      bounty: bounty({ status }),
      submissions: [],
      disputes: [],
    })
    expect(set.bounty.includes('submit')).toBe(expected)
  })

  it('withholds submission after the submission deadline', () => {
    const set = availableActions({
      now: 1_001,
      wallet: '0xstranger',
      bounty: bounty(),
      submissions: [],
      disputes: [],
    })
    expect(set.bounty).not.toContain('submit')
  })

  it('withholds submission from a creator that already submitted', () => {
    const set = availableActions({
      now: 100,
      wallet: '0xcreator',
      bounty: bounty({ submission_count: 1 }),
      submissions: [submission({ creator: '0xcreator' })],
      disputes: [],
    })
    expect(set.bounty).not.toContain('submit')
  })

  it('withholds submission when the bounty is paused', () => {
    const set = availableActions({
      now: 100,
      wallet: '0xstranger',
      bounty: bounty({ paused: true }),
      submissions: [],
      disputes: [],
    })
    expect(set.bounty).not.toContain('submit')
  })

  it('withholds submission when the bounty already holds sixty-four submissions', () => {
    const set = availableActions({
      now: 100,
      wallet: '0xstranger',
      bounty: bounty({ submission_count: 64 }),
      submissions: [],
      disputes: [],
    })
    expect(set.bounty).not.toContain('submit')
  })

  it.each([
    ['poster', '0xposter', true],
    ['other', '0xother', false],
  ] as const)('offers pause to the %s only', (_label, wallet, expected) => {
    const set = availableActions({
      now: 100,
      wallet,
      bounty: bounty(),
      submissions: [],
      disputes: [],
    })
    expect(set.bounty.includes('pause')).toBe(expected)
  })

  it('withholds pause while a provisional winner exists', () => {
    const set = availableActions({
      now: 100,
      wallet: '0xposter',
      bounty: bounty({ status: 'LOCKED', has_provisional_winner: true, provisional_submission_id: 3 }),
      submissions: [submission({ id: 3, status: 'APPROVED_PENDING' })],
      disputes: [],
    })
    expect(set.bounty).not.toContain('pause')
  })

  it('withholds pause while a dispute is active', () => {
    const set = availableActions({
      now: 100,
      wallet: '0xposter',
      bounty: bounty({ status: 'LOCKED' }),
      submissions: [submission({ status: 'APPROVED_PENDING', active_dispute_id: 1 })],
      disputes: [dispute()],
    })
    expect(set.bounty).not.toContain('pause')
  })

  it('offers resume only to the poster and only while paused', () => {
    const poster = availableActions({
      now: 100,
      wallet: '0xposter',
      bounty: bounty({ paused: true }),
      submissions: [],
      disputes: [],
    })
    expect(poster.bounty).toContain('resume')

    const other = availableActions({
      now: 100,
      wallet: '0xother',
      bounty: bounty({ paused: true }),
      submissions: [],
      disputes: [],
    })
    expect(other.bounty).not.toContain('resume')

    const notPaused = availableActions({
      now: 100,
      wallet: '0xposter',
      bounty: bounty(),
      submissions: [],
      disputes: [],
    })
    expect(notPaused.bounty).not.toContain('resume')
  })

  it('offers cancel only to the poster on an untouched bounty', () => {
    const set = availableActions({
      now: 100,
      wallet: '0xposter',
      bounty: bounty(),
      submissions: [],
      disputes: [],
    })
    expect(set.bounty).toContain('cancel')
  })

  it.each([
    ['a stranger', '0xother', false],
    ['a submitted bounty', '0xposter', false],
  ] as const)('withholds cancel for %s', (_label, wallet, expected) => {
    const set = availableActions({
      now: 100,
      wallet,
      bounty: bounty({ submission_count: wallet === '0xposter' ? 1 : 0 }),
      submissions: wallet === '0xposter' ? [submission()] : [],
      disputes: [],
    })
    expect(set.bounty.includes('cancel')).toBe(expected)
  })

  it('withholds cancel while a dispute is active', () => {
    const set = availableActions({
      now: 100,
      wallet: '0xposter',
      bounty: bounty(),
      submissions: [submission({ active_dispute_id: 1 })],
      disputes: [dispute()],
    })
    expect(set.bounty).not.toContain('cancel')
  })

  it('offers expiry after the evaluation deadline', () => {
    const set = availableActions({
      now: 3_000,
      wallet: null,
      bounty: bounty({ status: 'LOCKED', evaluation_deadline: 2_000 }),
      submissions: [submission({ active_dispute_id: 0 })],
      disputes: [],
    })
    expect(set.bounty).toContain('expire')
  })

  it('withholds expiry while a dispute is active', () => {
    const set = availableActions({
      now: 3_000,
      wallet: null,
      bounty: bounty({ status: 'LOCKED', evaluation_deadline: 2_000 }),
      submissions: [submission({ active_dispute_id: 1 })],
      disputes: [dispute()],
    })
    expect(set.bounty).not.toContain('expire')
  })

  it('withholds expiry while a provisional winner exists', () => {
    const set = availableActions({
      now: 3_000,
      wallet: null,
      bounty: bounty({ status: 'LOCKED', evaluation_deadline: 2_000, has_provisional_winner: true }),
      submissions: [],
      disputes: [],
    })
    expect(set.bounty).not.toContain('expire')
  })

  it('offers a refund withdrawal only to the poster with a pending refund', () => {
    const poster = availableActions({
      now: 2_000,
      wallet: '0xposter',
      bounty: bounty({ status: 'CANCELLED', refund_status: 'PENDING', refund_amount: 100 }),
      submissions: [],
      disputes: [],
    })
    expect(poster.bounty).toContain('withdraw_refund')

    const other = availableActions({
      now: 2_000,
      wallet: '0xother',
      bounty: bounty({ status: 'CANCELLED', refund_status: 'PENDING', refund_amount: 100 }),
      submissions: [],
      disputes: [],
    })
    expect(other.bounty).not.toContain('withdraw_refund')
  })

  it('withholds a refund withdrawal when the refund was already withdrawn', () => {
    const set = availableActions({
      now: 2_000,
      wallet: '0xposter',
      bounty: bounty({ status: 'EXPIRED', refund_status: 'WITHDRAWN', refund_amount: 100 }),
      submissions: [],
      disputes: [],
    })
    expect(set.bounty).not.toContain('withdraw_refund')
  })
})

describe('availableActions: submission level', () => {
  it.each([
    ['PENDING', true],
    ['INCONCLUSIVE', true],
    ['APPROVED_PENDING', false],
    ['PARTIAL_PENDING', false],
    ['APPROVED', false],
    ['PARTIAL', false],
    ['REJECTED', false],
    ['SUPERSEDED', false],
  ] as const)('offers evaluation for a %s submission: %s', (status, expected) => {
    const set = availableActions({
      now: 100,
      wallet: null,
      bounty: bounty({ status: 'LOCKED' }),
      submissions: [submission({ status })],
      disputes: [],
    })
    expect(set.submission[0].includes('evaluate')).toBe(expected)
  })

  it('withholds evaluation after three attempts', () => {
    const set = availableActions({
      now: 100,
      wallet: null,
      bounty: bounty({ status: 'LOCKED' }),
      submissions: [submission({ status: 'INCONCLUSIVE', attempt_count: 3 })],
      disputes: [],
    })
    expect(set.submission[0]).not.toContain('evaluate')
  })

  it('withholds evaluation after the evaluation deadline', () => {
    const set = availableActions({
      now: 3_000,
      wallet: null,
      bounty: bounty({ status: 'LOCKED', evaluation_deadline: 2_000 }),
      submissions: [submission({ status: 'PENDING' })],
      disputes: [],
    })
    expect(set.submission[0]).not.toContain('evaluate')
  })

  it('withholds evaluation when the bounty is paused', () => {
    const set = availableActions({
      now: 100,
      wallet: null,
      bounty: bounty({ status: 'LOCKED', paused: true }),
      submissions: [submission({ status: 'PENDING' })],
      disputes: [],
    })
    expect(set.submission[0]).not.toContain('evaluate')
  })

  it('does not offer evaluation when another submission holds the provisional win', () => {
    const set = availableActions({
      now: 100,
      wallet: null,
      bounty: bounty({
        status: 'LOCKED',
        has_provisional_winner: true,
        provisional_submission_id: 9,
      }),
      submissions: [submission({ id: 0, status: 'PENDING' })],
      disputes: [],
    })
    expect(set.submission[0]).not.toContain('evaluate')
  })

  it.each([
    ['APPROVED_PENDING', true],
    ['PARTIAL_PENDING', true],
    ['REJECTED', false],
    ['PENDING', false],
  ] as const)('offers a challenge for a %s submission: %s', (status, expected) => {
    const set = availableActions({
      now: 100,
      wallet: '0xchallenger',
      bounty: bounty({ status: 'LOCKED' }),
      submissions: [submission({ status })],
      disputes: [],
    })
    expect(set.submission[0].includes('challenge')).toBe(expected)
  })

  it('never offers a challenge to the creator of the submission', () => {
    const set = availableActions({
      now: 100,
      wallet: '0xcreator',
      bounty: bounty({ status: 'LOCKED' }),
      submissions: [submission({ status: 'APPROVED_PENDING' })],
      disputes: [],
    })
    expect(set.submission[0]).not.toContain('challenge')
  })

  it('withholds a challenge after the challenge deadline', () => {
    const set = availableActions({
      now: 1_500,
      wallet: '0xchallenger',
      bounty: bounty({ status: 'LOCKED' }),
      submissions: [submission({ status: 'APPROVED_PENDING', challenge_deadline: 1_500 })],
      disputes: [],
    })
    expect(set.submission[0]).not.toContain('challenge')
  })

  it('withholds a challenge while a dispute is already active', () => {
    const set = availableActions({
      now: 100,
      wallet: '0xchallenger',
      bounty: bounty({ status: 'LOCKED' }),
      submissions: [submission({ status: 'APPROVED_PENDING', active_dispute_id: 1 })],
      disputes: [dispute()],
    })
    expect(set.submission[0]).not.toContain('challenge')
  })

  it('offers an appeal to the loser of an upheld challenge', () => {
    const set = availableActions({
      now: 1_600,
      wallet: '0xcreator',
      bounty: bounty({ status: 'LOCKED', appeal_window_seconds: 300 }),
      submissions: [submission({ status: 'REJECTED', latest_dispute_id: 1, dispute_round_count: 1 })],
      disputes: [dispute({ status: 'UPHELD', loser: '0xcreator', finalized_at: 1_500, round: 1 })],
    })
    expect(set.submission[0]).toContain('appeal')
  })

  it('does not offer an appeal to the winner of an upheld challenge', () => {
    const set = availableActions({
      now: 1_600,
      wallet: '0xchallenger',
      bounty: bounty({ status: 'LOCKED', appeal_window_seconds: 300 }),
      submissions: [submission({ status: 'REJECTED', latest_dispute_id: 1, dispute_round_count: 1 })],
      disputes: [dispute({ status: 'UPHELD', loser: '0xcreator', finalized_at: 1_500, round: 1 })],
    })
    expect(set.submission[0]).not.toContain('appeal')
  })

  it('withholds an appeal after the appeal window elapsed', () => {
    const set = availableActions({
      now: 2_000,
      wallet: '0xcreator',
      bounty: bounty({ status: 'LOCKED', appeal_window_seconds: 300 }),
      submissions: [submission({ status: 'REJECTED', latest_dispute_id: 1, dispute_round_count: 1 })],
      disputes: [dispute({ status: 'UPHELD', loser: '0xcreator', finalized_at: 1_500, round: 1 })],
    })
    expect(set.submission[0]).not.toContain('appeal')
  })

  it('offers an escalation to the loser of an upheld appeal', () => {
    const set = availableActions({
      now: 1_600,
      wallet: '0xchallenger',
      bounty: bounty({ status: 'LOCKED', appeal_window_seconds: 300 }),
      submissions: [submission({ status: 'REJECTED', latest_dispute_id: 2, dispute_round_count: 2 })],
      disputes: [
        dispute({ id: 2, round: 2, kind: 'APPEAL', status: 'UPHELD', loser: '0xchallenger', finalized_at: 1_500 }),
      ],
    })
    expect(set.submission[0]).toContain('escalate')
  })

  it('offers no further round after the third round', () => {
    const set = availableActions({
      now: 1_600,
      wallet: '0xcreator',
      bounty: bounty({ status: 'LOCKED', appeal_window_seconds: 300 }),
      submissions: [submission({ status: 'REJECTED', latest_dispute_id: 3, dispute_round_count: 3 })],
      disputes: [
        dispute({ id: 3, round: 3, kind: 'ESCALATION', status: 'UPHELD', loser: '0xcreator', finalized_at: 1_500 }),
      ],
    })
    expect(set.submission[0]).not.toContain('appeal')
    expect(set.submission[0]).not.toContain('escalate')
  })

  it('offers a claim only to the creator after the challenge window', () => {
    const before = availableActions({
      now: 1_499,
      wallet: '0xcreator',
      bounty: bounty({
        status: 'LOCKED',
        has_provisional_winner: true,
        provisional_submission_id: 0,
      }),
      submissions: [submission({ status: 'APPROVED_PENDING' })],
      disputes: [],
    })
    expect(before.submission[0]).not.toContain('claim')

    const after = availableActions({
      now: 1_500,
      wallet: '0xcreator',
      bounty: bounty({
        status: 'LOCKED',
        has_provisional_winner: true,
        provisional_submission_id: 0,
      }),
      submissions: [submission({ status: 'APPROVED_PENDING' })],
      disputes: [],
    })
    expect(after.submission[0]).toContain('claim')
  })

  it('offers a claim for a partial-credit submission', () => {
    const set = availableActions({
      now: 1_500,
      wallet: '0xcreator',
      bounty: bounty({
        status: 'LOCKED',
        has_provisional_winner: true,
        provisional_submission_id: 0,
      }),
      submissions: [submission({ status: 'PARTIAL_PENDING' })],
      disputes: [],
    })
    expect(set.submission[0]).toContain('claim')
  })

  it('never offers a claim to a stranger', () => {
    const set = availableActions({
      now: 1_500,
      wallet: '0xother',
      bounty: bounty({
        status: 'LOCKED',
        has_provisional_winner: true,
        provisional_submission_id: 0,
      }),
      submissions: [submission({ status: 'APPROVED_PENDING' })],
      disputes: [],
    })
    expect(set.submission[0]).not.toContain('claim')
  })

  it('withholds a claim while the dispute ladder is still open', () => {
    const set = availableActions({
      now: 2_000,
      wallet: '0xcreator',
      bounty: bounty({
        status: 'LOCKED',
        has_provisional_winner: true,
        provisional_submission_id: 0,
        appeal_window_seconds: 300,
      }),
      submissions: [submission({ status: 'APPROVED_PENDING', latest_dispute_id: 1, dispute_round_count: 1 })],
      disputes: [dispute({ status: 'DISMISSED', loser: '0xchallenger', finalized_at: 1_900 })],
    })
    expect(set.submission[0]).not.toContain('claim')
  })

  it('offers a reward withdrawal only to the recorded creator', () => {
    const set = availableActions({
      now: 2_000,
      wallet: '0xcreator',
      bounty: bounty({ status: 'FILLED' }),
      submissions: [submission({ status: 'APPROVED', reward_status: 'PENDING', reward_amount: 100 })],
      disputes: [],
    })
    expect(set.submission[0]).toContain('withdraw_reward')

    const stranger = availableActions({
      now: 2_000,
      wallet: '0xother',
      bounty: bounty({ status: 'FILLED' }),
      submissions: [submission({ status: 'APPROVED', reward_status: 'PENDING', reward_amount: 100 })],
      disputes: [],
    })
    expect(stranger.submission[0]).not.toContain('withdraw_reward')
  })

  it('withholds a reward withdrawal after the reward was withdrawn', () => {
    const set = availableActions({
      now: 2_000,
      wallet: '0xcreator',
      bounty: bounty({ status: 'FILLED' }),
      submissions: [submission({ status: 'APPROVED', reward_status: 'WITHDRAWN', reward_amount: 100 })],
      disputes: [],
    })
    expect(set.submission[0]).not.toContain('withdraw_reward')
  })
})

describe('availableActions: dispute level', () => {
  it('offers a review for an open dispute without a proposal', () => {
    const set = availableActions({
      now: 100,
      wallet: null,
      bounty: bounty(),
      submissions: [],
      disputes: [dispute()],
    })
    expect(set.dispute[1]).toEqual(['review'])
  })

  it('offers a review again after an inconclusive proposal', () => {
    const set = availableActions({
      now: 100,
      wallet: null,
      bounty: bounty(),
      submissions: [],
      disputes: [dispute({ proposed_outcome: 'INCONCLUSIVE' })],
    })
    expect(set.dispute[1]).toEqual(['review'])
  })

  it.each([
    ['UPHOLD', true],
    ['DISMISS', true],
  ] as const)('offers a finalisation after a %s proposal: %s', (proposed, expected) => {
    const set = availableActions({
      now: 100,
      wallet: null,
      bounty: bounty(),
      submissions: [],
      disputes: [dispute({ proposed_outcome: proposed })],
    })
    expect(set.dispute[1].includes('finalize')).toBe(expected)
  })

  it('offers a timeout after three failed review attempts', () => {
    const set = availableActions({
      now: 100,
      wallet: null,
      bounty: bounty(),
      submissions: [],
      disputes: [dispute({ attempt_count: 3 })],
    })
    expect(set.dispute[1]).toEqual(['timeout'])
  })

  it('offers a timeout after the review deadline elapsed', () => {
    const set = availableActions({
      now: 1_500,
      wallet: null,
      bounty: bounty(),
      submissions: [],
      disputes: [dispute()],
    })
    expect(set.dispute[1]).toEqual(['timeout'])
  })

  it.each([
    ['UPHELD'],
    ['DISMISSED'],
    ['TIMED_OUT'],
  ] as const)('offers nothing for a %s dispute', (status) => {
    const set = availableActions({
      now: 100,
      wallet: null,
      bounty: bounty(),
      submissions: [],
      disputes: [dispute({ status })],
    })
    expect(set.dispute[1]).toEqual([])
  })

  it('offers a bond withdrawal only to the recorded bond recipient', () => {
    const set = availableActions({
      now: 2_000,
      wallet: '0xchallenger',
      bounty: bounty(),
      submissions: [],
      disputes: [dispute({ bond_status: 'PENDING', bond_recipient: '0xchallenger' })],
    })
    expect(set.dispute[1]).toContain('withdraw_bond')

    const other = availableActions({
      now: 2_000,
      wallet: '0xother',
      bounty: bounty(),
      submissions: [],
      disputes: [dispute({ bond_status: 'PENDING', bond_recipient: '0xchallenger' })],
    })
    expect(other.dispute[1]).not.toContain('withdraw_bond')
  })

  it('withholds a bond withdrawal while the bond is still escrowed', () => {
    const set = availableActions({
      now: 2_000,
      wallet: '0xchallenger',
      bounty: bounty(),
      submissions: [],
      disputes: [dispute({ bond_status: 'ESCROWED', bond_recipient: '0xchallenger' })],
    })
    expect(set.dispute[1]).not.toContain('withdraw_bond')
  })
})

describe('mayOpenNextRound', () => {
  it('lets the loser of an upheld round continue', () => {
    expect(mayOpenNextRound(dispute({ status: 'UPHELD', loser: '0xcreator' }), '0xcreator')).toBe(true)
    expect(mayOpenNextRound(dispute({ status: 'UPHELD', loser: '0xcreator' }), '0xother')).toBe(false)
  })

  it('lets the loser of a dismissed round continue', () => {
    expect(mayOpenNextRound(dispute({ status: 'DISMISSED', loser: '0xchallenger' }), '0xchallenger')).toBe(true)
  })

  it('lets the initiator of a timed-out round continue', () => {
    expect(mayOpenNextRound(dispute({ status: 'TIMED_OUT', initiator: '0xchallenger' }), '0xchallenger')).toBe(true)
    expect(mayOpenNextRound(dispute({ status: 'TIMED_OUT', initiator: '0xchallenger' }), '0xcreator')).toBe(false)
  })

  it('blocks an open dispute', () => {
    expect(mayOpenNextRound(dispute({ status: 'OPEN' }), '0xchallenger')).toBe(false)
  })

  it('blocks a missing wallet', () => {
    expect(mayOpenNextRound(dispute({ status: 'UPHELD', loser: '0xcreator' }), null)).toBe(false)
  })
})

describe('ladderClosed', () => {
  it('is closed when no dispute was ever opened', () => {
    expect(ladderClosed(submission(), [], 0, 300)).toBe(true)
  })

  it('is open while the last round is still open', () => {
    expect(
      ladderClosed(submission({ latest_dispute_id: 1 }), [dispute({ status: 'OPEN' })], 100, 300),
    ).toBe(false)
  })

  it('stays open inside the appeal window of the second round', () => {
    expect(
      ladderClosed(
        submission({ latest_dispute_id: 1 }),
        [dispute({ status: 'DISMISSED', round: 1, finalized_at: 1_000 })],
        1_100,
        300,
      ),
    ).toBe(false)
  })

  it('closes after the appeal window of the second round', () => {
    expect(
      ladderClosed(
        submission({ latest_dispute_id: 1 }),
        [dispute({ status: 'DISMISSED', round: 1, finalized_at: 1_000 })],
        1_301,
        300,
      ),
    ).toBe(true)
  })

  it('closes after the third round regardless of the appeal window', () => {
    expect(
      ladderClosed(
        submission({ latest_dispute_id: 3 }),
        [dispute({ status: 'UPHELD', round: 3, finalized_at: 1_000 })],
        1_001,
        300,
      ),
    ).toBe(true)
  })

  it('uses three rounds as the hard limit of the ladder', () => {
    expect(MAX_DISPUTE_ROUNDS).toBe(3)
  })
})

describe('registryActions', () => {
  it('offers a subscription without a wallet', () => {
    expect(registryActions(null, 0, [])).toEqual([])
  })

  it('offers a subscription when the caller has none for the bounty', () => {
    expect(registryActions('0xwallet', 0, [])).toEqual(['subscribe'])
  })

  it('offers a cancellation to the subscriber of an active record', () => {
    expect(
      registryActions('0xwallet', 0, [{ subscriber: '0xwallet', bounty_id: 0, active: true }]),
    ).toEqual(['cancel_subscription'])
  })

  it('offers a subscription again after the caller cancelled', () => {
    expect(
      registryActions('0xwallet', 0, [{ subscriber: '0xwallet', bounty_id: 0, active: false }]),
    ).toEqual(['subscribe'])
  })

  it('never offers a cancellation for somebody else record', () => {
    expect(
      registryActions('0xwallet', 0, [{ subscriber: '0xother', bounty_id: 0, active: true }]),
    ).toEqual(['subscribe'])
  })

  it('keeps a second bounty subscribable for a caller with a live subscription elsewhere', () => {
    expect(
      registryActions('0xwallet', 0, [{ subscriber: '0xwallet', bounty_id: 4, active: true }]),
    ).toEqual(['subscribe'])
  })

  it('matches the caller address case-insensitively', () => {
    expect(
      registryActions('0xWallet', 2, [{ subscriber: '0xwallet', bounty_id: 2, active: true }]),
    ).toEqual(['cancel_subscription'])
  })

  it('offers no action until a bounty id is entered', () => {
    expect(
      registryActions('0xwallet', null, [{ subscriber: '0xwallet', bounty_id: 0, active: true }]),
    ).toEqual([])
  })
})

describe('sameAddress', () => {
  it('compares addresses case-insensitively and rejects missing values', () => {
    expect(sameAddress('0xAbC', '0xabc')).toBe(true)
    expect(sameAddress('0xabc', '0xabd')).toBe(false)
    expect(sameAddress(null, '0xabc')).toBe(false)
    expect(sameAddress('0xabc', undefined)).toBe(false)
  })
})

describe('isZeroAddress', () => {
  it('detects the zero address in any case', () => {
    expect(isZeroAddress('0x0000000000000000000000000000000000000000')).toBe(true)
    expect(isZeroAddress('0x0000000000000000000000000000000000000000'.toUpperCase().replace('0X', '0x'))).toBe(true)
  })

  it('rejects a non-zero address and a missing value', () => {
    expect(isZeroAddress('0xabc')).toBe(false)
    expect(isZeroAddress(null)).toBe(false)
    expect(isZeroAddress(undefined)).toBe(false)
  })
})
