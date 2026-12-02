/**
 * Round-1 challenge reasons. A challenge states why the original evaluation
 * should not stand; the reviewer must affirmatively support the stated reason
 * before the round can be upheld.
 */
export const CHALLENGE_REASONS = [
  { value: 'NO_SOURCE_CONTROL', label: 'No source control' },
  { value: 'AUTHORSHIP_DISPUTE', label: 'Authorship dispute' },
  { value: 'RIGHTS_OR_PLAGIARISM', label: 'Rights or plagiarism' },
  { value: 'FALSE_OR_MISLEADING_CLAIM', label: 'False or misleading claim' },
  { value: 'SOURCE_TAMPERED', label: 'Source tampered' },
  { value: 'RUBRIC_EVALUATION_ERROR', label: 'Rubric evaluation error' },
] as const

/**
 * Appeal and escalation reasons. These address the previous round's
 * adjudication, not the original content.
 */
export const APPEAL_REASONS = [
  { value: 'PROCEDURAL_ERROR', label: 'Procedural error' },
  { value: 'EVIDENCE_MISREAD', label: 'Evidence misread' },
  { value: 'BOND_MISROUTED', label: 'Bond misrouted' },
  { value: 'VERDICT_INCONSISTENT', label: 'Verdict inconsistent' },
  { value: 'SOURCE_TAMPERED', label: 'Source tampered' },
] as const

export type ChallengeReason = typeof CHALLENGE_REASONS[number]['value']
export type AppealReason = typeof APPEAL_REASONS[number]['value']
export type DisputeReason = ChallengeReason | AppealReason

/**
 * The reason vocabulary a dispute round accepts. Round 1 takes challenge
 * reasons; rounds 2 and 3 take appeal reasons.
 */
export const DISPUTE_REASONS_BY_ROUND: Record<number, readonly DisputeReason[]> = {
  1: CHALLENGE_REASONS.map((reason) => reason.value),
  2: APPEAL_REASONS.map((reason) => reason.value),
  3: APPEAL_REASONS.map((reason) => reason.value),
}

export function disputeReasonsForRound(round: number): readonly DisputeReason[] {
  return DISPUTE_REASONS_BY_ROUND[round] ?? DISPUTE_REASONS_BY_ROUND[1]
}

export function disputeReasonLabel(value: string): string {
  const known = [...CHALLENGE_REASONS, ...APPEAL_REASONS].find((reason) => reason.value === value)
  return known?.label ?? value
}

export function validateSourceUri(uri: string, allowedSources: string[]): string | null {
  if (!uri) return 'A source URI is required.'
  if ([...uri].some((character) => /\s/.test(character))) return 'The source URI cannot contain whitespace.'
  if (!uri.startsWith('https://')) return 'The source must use canonical HTTPS.'
  if (uri.includes('#')) return 'URL fragments are not supported.'

  const authorityAndPath = uri.slice('https://'.length)
  const slashIndex = authorityAndPath.indexOf('/')
  const authority = slashIndex < 0 ? authorityAndPath : authorityAndPath.slice(0, slashIndex)
  if (!authority) return 'The source URI must include a host.'
  if (authority.includes('@')) return 'Credential-bearing source URIs are not supported.'
  if (authority !== authority.toLowerCase()) return 'The source host must be lowercase.'
  if (authority.includes(':')) return 'Only the canonical HTTPS port is supported.'
  if (authority.startsWith('.') || authority.endsWith('.') || authority.includes('..')) {
    return 'The source host is ambiguous.'
  }

  const labels = authority.split('.')
  if (labels.some((label) => !label || label.startsWith('-') || label.endsWith('-') || !/^[a-z0-9-]+$/.test(label))) {
    return 'The source host is invalid.'
  }

  try {
    const parsed = new URL(uri)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || parsed.hostname !== authority) {
      return 'The source URI is not in canonical HTTPS form.'
    }
  } catch {
    return 'The source URI is invalid.'
  }

  const allowed = allowedSources.includes(authority)
    || (allowedSources.includes('substack.com') && authority.endsWith('.substack.com'))
  if (!allowed) return `The source host ${authority} is not supported.`
  return null
}

export function formatCountdown(deadline: number, now: number): string {
  const remaining = Math.max(0, Math.floor(deadline - now))
  if (remaining === 0) return 'Window elapsed'
  const days = Math.floor(remaining / 86_400)
  const hours = Math.floor((remaining % 86_400) / 3_600)
  const minutes = Math.floor((remaining % 3_600) / 60)
  const seconds = remaining % 60
  if (days > 0) return `${days}d ${hours}h ${minutes}m`
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`
  return `${minutes}m ${seconds}s`
}

/**
 * Turn a contract assertion into an operator-readable sentence.
 *
 * The interface never invents a rule here: each branch restates a condition
 * the contract actually enforces, in the words a user can act on.
 */
export function contractErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  const normalized = raw.toLowerCase()

  if (normalized.includes('no reward is withdrawable')) {
    return 'There is no reward waiting to be withdrawn for this submission.'
  }
  if (normalized.includes('no refund is withdrawable')) {
    return 'There is no refund waiting to be withdrawn for this bounty.'
  }
  if (normalized.includes('no bond is withdrawable')) {
    return 'There is no bond waiting to be withdrawn for this dispute round.'
  }
  if (normalized.includes('only the creator can withdraw')) {
    return 'Only the submission creator can withdraw this reward.'
  }
  if (normalized.includes('only the poster can withdraw the refund')) {
    return 'Only the bounty poster can withdraw this refund.'
  }
  if (normalized.includes('only the bond recipient can withdraw')) {
    return 'Only the recorded bond recipient can withdraw this bond.'
  }
  if (normalized.includes('reward already claimed')) {
    return 'This reward was already claimed.'
  }
  if (normalized.includes('bounty refund already recorded')) {
    return 'A refund was already recorded for this bounty.'
  }
  if (normalized.includes('invalid challenge window')) {
    return 'The dispute window must be between 5 minutes and 48 hours.'
  }
  if (normalized.includes('invalid appeal window')) {
    return 'The appeal window must be between 5 minutes and 48 hours.'
  }
  if (normalized.includes('active dispute blocks reward claim')) {
    return 'Resolve or time out the active dispute before claiming.'
  }
  if (normalized.includes('bounty has an active dispute') || normalized.includes('active dispute')) {
    return 'An active dispute currently blocks this action.'
  }
  if (normalized.includes('claim_tag_missing')) {
    return 'The rendered source does not contain the exact wallet claim tag. Add it before submitting.'
  }
  if (normalized.includes('source host is not allowed') || (normalized.includes('source host') && normalized.includes('not supported'))) {
    return 'This source host is not supported by the contract allowlist.'
  }
  if (normalized.includes('duplicate source uri')) {
    return 'Every source URI in a bundle must be different.'
  }
  if (normalized.includes('invalid source count')) {
    return 'A submission must carry between one and three source URIs.'
  }
  if (normalized.includes('bundle too large')) {
    return 'The combined rendered sources exceed the documented bundle size limit.'
  }
  if (normalized.includes('sources disagree')) {
    return 'The rendered sources did not agree on the same criterion, so the submission stays retryable.'
  }
  if (normalized.includes('dispute review deadline elapsed')) {
    return 'The dispute review window has elapsed. Use the timeout action.'
  }
  if (normalized.includes('challenge deadline elapsed')) return 'The challenge window has already elapsed.'
  if (normalized.includes('active dispute blocks reward claim')) {
    return 'Resolve or time out the active dispute before claiming.'
  }
  if (normalized.includes('active challenge blocks reward claim')) {
    return 'Resolve or time out the active dispute before claiming.'
  }
  if (normalized.includes('duplicate dispute round')) return 'This dispute evidence and reason were already submitted.'
  if (normalized.includes('incorrect dispute bond')) return 'The transaction must send the exact dispute bond shown.'
  if (normalized.includes('only the party entitled to continue may file')) {
    return 'Only the loser of the previous round may open the next round.'
  }
  if (normalized.includes('appeal window elapsed')) return 'The appeal window for this round has elapsed.'
  if (normalized.includes('previous round is not final')) return 'The previous round has not been finalized yet.'
  if (normalized.includes('previous round is not the direct predecessor')) {
    return 'The next round must follow the most recent round directly.'
  }
  if (normalized.includes('invalid dispute reason')) {
    return 'This dispute round does not accept that reason code.'
  }
  if (normalized.includes('dispute review attempts exhausted') || normalized.includes('inconclusive')) {
    return 'The dispute review is inconclusive. Use the timeout action when its attempt or time condition is met.'
  }
  if (normalized.includes('challenge deadline has not elapsed')) return 'The reward cannot be claimed before the challenge deadline.'
  if (normalized.includes('only the creator can claim')) return 'Only the submission creator can claim this reward.'
  if (normalized.includes('submission is not claimable')) return 'This submission is not eligible for reward claim.'
  if (
    normalized.includes('bounty is not locked for settlement')
    || normalized.includes('submission is not the provisional winner')
  ) {
    return 'The reward claim is blocked because this bounty is not locked to the selected provisional submission.'
  }
  if (normalized.includes('bounty has a provisional winner')) {
    return 'Another submission is awaiting dispute-window settlement for this bounty.'
  }  if (normalized.includes('creator cannot challenge own submission')) {
    return 'The submission creator cannot challenge their own submission.'
  }
  if (normalized.includes('dispute timeout is not available')) {
    return 'This dispute cannot time out until three agreed inconclusive reviews or the review deadline.'
  }
  if (normalized.includes('no final dispute proposal')) {
    return 'Review the dispute to an agreed uphold or dismiss proposal before finalizing it.'
  }
  if (normalized.includes('only the poster can pause')) return 'Only the bounty poster can pause this bounty.'
  if (normalized.includes('only the poster can resume')) return 'Only the bounty poster can resume this bounty.'
  if (normalized.includes('bounty is paused')) return 'This bounty is paused, so submissions and evaluation are blocked.'
  if (normalized.includes('bounty is not paused')) return 'This bounty is not paused.'
  if (normalized.includes('bounty already has a winner') || normalized.includes('bounty has a provisional winner')) {
    return 'This bounty already has a winner or a provisional winner.'
  }
  if (normalized.includes('digest_mismatch') || normalized.includes('source changed') || normalized.includes('source mutated')) {
    return 'The rendered source no longer matches its committed digest.'
  }
  return raw
}
