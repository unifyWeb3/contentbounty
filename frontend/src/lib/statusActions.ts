/**
 * The single source of truth for which contract actions the interface may
 * offer.
 *
 * Every rule here mirrors a precondition in `contracts/content_bounty.py`
 * (and, for the registry rules, in `contracts/content_registry.py`). The
 * vocabulary in this file is checked against the constants parsed out of the
 * contract sources by `statusActions.test.ts`, so the interface and the
 * contracts cannot drift apart silently.
 */

export const BOUNTY_STATUSES = ['OPEN', 'LOCKED', 'FILLED', 'CANCELLED', 'EXPIRED'] as const
export type BountyStatus = (typeof BOUNTY_STATUSES)[number]

export const SUBMISSION_STATUSES = [
  'PENDING',
  'APPROVED_PENDING',
  'PARTIAL_PENDING',
  'APPROVED',
  'PARTIAL',
  'REJECTED',
  'INCONCLUSIVE',
  'SUPERSEDED',
] as const
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number]

export const DISPUTE_STATUSES = ['OPEN', 'UPHELD', 'DISMISSED', 'TIMED_OUT'] as const
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number]

export const DISPUTE_KINDS = ['CHALLENGE', 'APPEAL', 'ESCALATION'] as const
export type DisputeKind = (typeof DISPUTE_KINDS)[number]

export const LIABILITY_STATUSES = ['', 'PENDING', 'WITHDRAWN'] as const
export type LiabilityStatus = (typeof LIABILITY_STATUSES)[number]

export const BOND_STATUSES = ['ESCROWED', 'PENDING', 'WITHDRAWN'] as const
export type BondStatus = (typeof BOND_STATUSES)[number]

export const VERDICT_CODES = [
  '',
  'ALL_CRITERIA_MET',
  'PARTIAL_CREDIT',
  'NOT_ALL_CRITERIA_MET',
  'BELOW_THRESHOLD',
  'EVIDENCE_UNVERIFIED',
  'CLAIM_TAG_MISSING',
  'DIGEST_MISMATCH',
  'SOURCES_DISAGREE',
  'RUBRIC_MISMATCH',
  'DEADLINE_ELAPSED',
  'BOND_TIMEOUT',
  'CHALLENGE_UPHELD',
  'CHALLENGE_DISMISSED',
  'APPEAL_UPHELD',
  'APPEAL_DISMISSED',
  'ESCALATION_UPHELD',
  'ESCALATION_DISMISSED',
  'FETCH_FAILED',
] as const
export type VerdictCode = (typeof VERDICT_CODES)[number]

export const DISPUTE_OUTCOMES = ['', 'UPHOLD', 'DISMISS', 'INCONCLUSIVE'] as const
export type DisputeOutcome = (typeof DISPUTE_OUTCOMES)[number]

export const REPUTATION_TIERS = ['NOVICE', 'CONTRIBUTOR', 'ESTABLISHED', 'TRUSTED'] as const
export type ReputationTier = (typeof REPUTATION_TIERS)[number]

export const MAX_EVALUATION_ATTEMPTS = 3
export const MAX_DISPUTE_ATTEMPTS = 3
export const MAX_DISPUTE_ROUNDS = 3
export const MAX_SUBMISSIONS_PER_BOUNTY = 64
export const MAX_OPEN_DISPUTES = 8
export const MAX_EVIDENCE_SOURCES = 3

export type BountyAction =
  | 'submit'
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'expire'
  | 'withdraw_refund'

export type SubmissionAction =
  | 'evaluate'
  | 'challenge'
  | 'appeal'
  | 'escalate'
  | 'claim'
  | 'withdraw_reward'

export type DisputeAction = 'review' | 'finalize' | 'timeout' | 'withdraw_bond'

export type RegistryAction = 'subscribe' | 'cancel_subscription'

export interface BountyState {
  id: number
  poster: string
  status: BountyStatus
  submission_deadline: number
  evaluation_deadline: number
  challenge_window_seconds: number
  appeal_window_seconds: number
  submission_count: number
  has_winner: boolean
  has_provisional_winner: boolean
  provisional_submission_id: number
  refund_status: LiabilityStatus
  refund_amount: number
  escrow_balance: number
  paused: boolean
}

export interface SubmissionState {
  id: number
  bounty_id: number
  creator: string
  status: SubmissionStatus
  attempt_count: number
  challenge_deadline: number
  active_dispute_id: number
  latest_dispute_id: number
  dispute_round_count: number
  reward_claimed: boolean
  reward_status: LiabilityStatus
  reward_amount: number
}

export interface DisputeState {
  id: number
  submission_id: number
  round: number
  kind: DisputeKind
  initiator: string
  respondent: string
  loser: string
  status: DisputeStatus
  review_deadline: number
  attempt_count: number
  proposed_outcome: DisputeOutcome
  finalized_at: number
  bond: number
  bond_status: BondStatus
  bond_recipient: string
}

export interface ActionInput {
  now: number
  wallet: string | null
  bounty: BountyState | null
  submissions: SubmissionState[]
  disputes: DisputeState[]
}

export interface ActionSet {
  bounty: BountyAction[]
  submission: Record<number, SubmissionAction[]>
  dispute: Record<number, DisputeAction[]>
}

export function sameAddress(left: string | null | undefined, right: string | null | undefined): boolean {
  if (!left || !right) return false
  return left.toLowerCase() === right.toLowerCase()
}

export function isZeroAddress(address: string | null | undefined): boolean {
  if (!address) return false
  return address.toLowerCase() === '0x0000000000000000000000000000000000000000'
}

/**
 * A round may be opened only by the loser of the previous round. A timed-out
 * round returns the bond to its initiator, and that initiator continues.
 */
export function mayOpenNextRound(dispute: DisputeState, wallet: string | null): boolean {
  if (!wallet) return false
  if (dispute.status === 'TIMED_OUT') return sameAddress(dispute.initiator, wallet)
  if (dispute.status !== 'UPHELD' && dispute.status !== 'DISMISSED') return false
  return sameAddress(dispute.loser, wallet)
}

/**
 * The ladder is closed once the last round is final, or once the appeal
 * window of the last round has elapsed.
 */
export function ladderClosed(
  submission: SubmissionState,
  disputes: DisputeState[],
  now: number,
  appealWindowSeconds: number,
): boolean {
  if (!submission.latest_dispute_id) return true
  const latest = disputes.find((dispute) => dispute.id === submission.latest_dispute_id)
  if (!latest) return true
  if (latest.status === 'OPEN') return false
  if (latest.round >= MAX_DISPUTE_ROUNDS) return true
  return now > latest.finalized_at + appealWindowSeconds
}

/**
 * Derive every action the contract would accept for the given state.
 *
 * This is a pure function of contract state and the wallet address. It never
 * looks at the network, and it is the only place the interface decides what
 * may be offered to the user.
 */
export function availableActions(input: ActionInput): ActionSet {
  const { now, wallet, bounty, submissions, disputes } = input
  const set: ActionSet = { bounty: [], submission: {}, dispute: {} }

  if (!bounty) return set

  const activeDispute = submissions.some((submission) => submission.active_dispute_id !== 0)
  const creatorSubmitted = submissions.some(
    (submission) => sameAddress(submission.creator, wallet),
  )
  const isPoster = sameAddress(bounty.poster, wallet)

  // submit_content
  if (
    (bounty.status === 'OPEN' || bounty.status === 'LOCKED')
    && !bounty.paused
    && now <= bounty.submission_deadline
    && bounty.submission_count < MAX_SUBMISSIONS_PER_BOUNTY
    && !creatorSubmitted
  ) {
    set.bounty.push('submit')
  }

  // pause_bounty
  if (
    isPoster
    && (bounty.status === 'OPEN' || bounty.status === 'LOCKED')
    && !bounty.paused
    && !bounty.has_winner
    && !bounty.has_provisional_winner
    && !activeDispute
  ) {
    set.bounty.push('pause')
  }

  // resume_bounty
  if (
    isPoster
    && (bounty.status === 'OPEN' || bounty.status === 'LOCKED')
    && bounty.paused
  ) {
    set.bounty.push('resume')
  }

  // cancel_bounty
  if (
    isPoster
    && bounty.status === 'OPEN'
    && bounty.submission_count === 0
    && !bounty.has_provisional_winner
    && !activeDispute
    && bounty.refund_status === ''
  ) {
    set.bounty.push('cancel')
  }

  // expire_bounty
  if (
    (bounty.status === 'OPEN' || bounty.status === 'LOCKED')
    && now > bounty.evaluation_deadline
    && !bounty.has_winner
    && !bounty.has_provisional_winner
    && !activeDispute
    && bounty.refund_status === ''
  ) {
    set.bounty.push('expire')
  }

  // withdraw_refund
  if (isPoster && bounty.refund_status === 'PENDING' && bounty.refund_amount > 0) {
    set.bounty.push('withdraw_refund')
  }

  for (const submission of submissions) {
    const actions: SubmissionAction[] = []
    const isCreator = sameAddress(submission.creator, wallet)
    const latest = disputes.find((dispute) => dispute.id === submission.latest_dispute_id)

    // evaluate_submission
    if (
      (submission.status === 'PENDING' || submission.status === 'INCONCLUSIVE')
      && submission.attempt_count < MAX_EVALUATION_ATTEMPTS
      && (bounty.status === 'OPEN' || bounty.status === 'LOCKED')
      && !bounty.paused
      && now <= bounty.evaluation_deadline
      && (!bounty.has_provisional_winner
        || bounty.provisional_submission_id === submission.id)
    ) {
      actions.push('evaluate')
    }

    // challenge_submission (round 1)
    if (
      (submission.status === 'APPROVED_PENDING' || submission.status === 'PARTIAL_PENDING')
      && submission.active_dispute_id === 0
      && now < submission.challenge_deadline
      && !isCreator
    ) {
      actions.push('challenge')
    }

    // appeal_dispute (round 2) and escalate_dispute (round 3)
    if (
      latest
      && submission.active_dispute_id === 0
      && (submission.status === 'APPROVED_PENDING'
        || submission.status === 'PARTIAL_PENDING'
        || submission.status === 'REJECTED')
      && (latest.status === 'UPHELD' || latest.status === 'DISMISSED' || latest.status === 'TIMED_OUT')
      && now <= latest.finalized_at + bounty.appeal_window_seconds
      && mayOpenNextRound(latest, wallet)
    ) {
      if (latest.round === 1) actions.push('appeal')
      if (latest.round === 2) actions.push('escalate')
    }

    // claim_reward
    if (
      isCreator
      && (submission.status === 'APPROVED_PENDING' || submission.status === 'PARTIAL_PENDING')
      && now >= submission.challenge_deadline
      && submission.active_dispute_id === 0
      && ladderClosed(submission, disputes, now, bounty.appeal_window_seconds)
      && !submission.reward_claimed
      && submission.reward_status === ''
      && bounty.status === 'LOCKED'
      && bounty.has_provisional_winner
      && bounty.provisional_submission_id === submission.id
    ) {
      actions.push('claim')
    }

    // withdraw_reward
    if (isCreator && submission.reward_status === 'PENDING' && submission.reward_amount > 0) {
      actions.push('withdraw_reward')
    }

    set.submission[submission.id] = actions
  }

  for (const dispute of disputes) {
    const actions: DisputeAction[] = []

    // review_dispute
    if (
      dispute.status === 'OPEN'
      && now < dispute.review_deadline
      && dispute.attempt_count < MAX_DISPUTE_ATTEMPTS
      && (dispute.proposed_outcome === '' || dispute.proposed_outcome === 'INCONCLUSIVE')
    ) {
      actions.push('review')
    }

    // finalize_dispute
    if (
      dispute.status === 'OPEN'
      && (dispute.proposed_outcome === 'UPHOLD' || dispute.proposed_outcome === 'DISMISS')
    ) {
      actions.push('finalize')
    }

    // timeout_dispute
    if (
      dispute.status === 'OPEN'
      && (dispute.proposed_outcome === '' || dispute.proposed_outcome === 'INCONCLUSIVE')
      && (dispute.attempt_count >= MAX_DISPUTE_ATTEMPTS || now >= dispute.review_deadline)
    ) {
      actions.push('timeout')
    }

    // withdraw_bond
    if (
      dispute.bond_status === 'PENDING'
      && dispute.bond > 0
      && sameAddress(dispute.bond_recipient, wallet)
    ) {
      actions.push('withdraw_bond')
    }

    set.dispute[dispute.id] = actions
  }

  return set
}

/**
 * Registry actions are keyed by the caller's own subscription record for the
 * selected bounty. The registry fingerprints subscriptions by
 * (subscriber, bounty_id), so a live subscription to one bounty never hides
 * the subscription to another bounty.
 */
export function registryActions(
  wallet: string | null,
  bountyId: number | null,
  subscriptions: ReadonlyArray<{ subscriber: string; bounty_id: number; active: boolean }>,
): RegistryAction[] {
  const actions: RegistryAction[] = []
  if (!wallet) return actions
  if (bountyId === null || !Number.isInteger(bountyId) || bountyId < 0) return actions
  const own = subscriptions.find(
    (subscription) =>
      subscription.bounty_id === bountyId && sameAddress(subscription.subscriber, wallet),
  )
  if (own?.active) {
    actions.push('cancel_subscription')
    return actions
  }
  actions.push('subscribe')
  return actions
}
