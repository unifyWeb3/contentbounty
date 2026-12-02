import { describe, expect, it } from 'vitest'
import {
  APPEAL_REASONS,
  CHALLENGE_REASONS,
  DISPUTE_REASONS_BY_ROUND,
  contractErrorMessage,
  disputeReasonLabel,
  disputeReasonsForRound,
  formatCountdown,
  validateSourceUri,
} from './provenance'

const allowed = [
  'github.com',
  'raw.githubusercontent.com',
  'gist.github.com',
  'mirror.xyz',
  'hackmd.io',
  'medium.com',
  'substack.com',
]

describe('source allowlist validation', () => {
  it.each([
    'https://github.com/org/repo',
    'https://raw.githubusercontent.com/org/repo/main/post.txt',
    'https://gist.github.com/user/id',
    'https://mirror.xyz/example.eth/post',
    'https://hackmd.io/example',
    'https://medium.com/@author/post',
    'https://substack.com/home/post/p-example',
    'https://author.substack.com/p/example',
  ])('accepts %s', (uri) => {
    expect(validateSourceUri(uri, allowed)).toBeNull()
  })

  it.each([
    'http://github.com/org/repo',
    'https://user:pass@github.com/org/repo',
    'https://github.com/org/repo#fragment',
    'https://github.com.evil.example/org/repo',
    'https://evil.example/github.com/org/repo',
    'https://GitHub.com/org/repo',
    'https://github.com:443/org/repo',
    ' https://github.com/org/repo',
    'https://github.com/org/repo ',
  ])('rejects %s', (uri) => {
    expect(validateSourceUri(uri, allowed)).not.toBeNull()
  })

  it('requires a source URI', () => {
    expect(validateSourceUri('', allowed)).toMatch(/required/i)
  })

  it('rejects a host that is not on the allowlist', () => {
    expect(validateSourceUri('https://example.com/post', allowed)).toMatch(/not supported/i)
  })
})

describe('dispute reason vocabulary', () => {
  it('publishes six round-1 challenge reasons', () => {
    expect(CHALLENGE_REASONS).toHaveLength(6)
    expect(CHALLENGE_REASONS.map((reason) => reason.value)).toEqual([
      'NO_SOURCE_CONTROL',
      'AUTHORSHIP_DISPUTE',
      'RIGHTS_OR_PLAGIARISM',
      'FALSE_OR_MISLEADING_CLAIM',
      'SOURCE_TAMPERED',
      'RUBRIC_EVALUATION_ERROR',
    ])
  })

  it('publishes five appeal and escalation reasons', () => {
    expect(APPEAL_REASONS).toHaveLength(5)
    expect(APPEAL_REASONS.map((reason) => reason.value)).toEqual([
      'PROCEDURAL_ERROR',
      'EVIDENCE_MISREAD',
      'BOND_MISROUTED',
      'VERDICT_INCONSISTENT',
      'SOURCE_TAMPERED',
    ])
  })

  it('keeps round-1 reasons separate from appeal reasons', () => {
    const round1 = DISPUTE_REASONS_BY_ROUND[1]
    const round2 = DISPUTE_REASONS_BY_ROUND[2]
    expect(round1).not.toContain('EVIDENCE_MISREAD')
    expect(round2).not.toContain('RIGHTS_OR_PLAGIARISM')
    expect(round2).toEqual(round3Of())
  })

  function round3Of() {
    return DISPUTE_REASONS_BY_ROUND[3]
  }

  it('falls back to the round-1 vocabulary for an unknown round', () => {
    expect(disputeReasonsForRound(9)).toEqual(DISPUTE_REASONS_BY_ROUND[1])
    expect(disputeReasonsForRound(0)).toEqual(DISPUTE_REASONS_BY_ROUND[1])
  })

  it('labels known reasons and echoes unknown ones', () => {
    expect(disputeReasonLabel('RIGHTS_OR_PLAGIARISM')).toBe('Rights or plagiarism')
    expect(disputeReasonLabel('NOT_A_REASON')).toBe('NOT_A_REASON')
  })
})

describe('countdown formatting', () => {
  it('formats a bounded live countdown', () => {
    expect(formatCountdown(100_000, 10_000)).toBe('1d 1h 0m')
    expect(formatCountdown(10, 10)).toBe('Window elapsed')
  })

  it('formats hours and minutes below a day', () => {
    expect(formatCountdown(3_600 + 120, 0)).toBe('1h 2m 0s')
  })

  it('formats minutes and seconds below an hour', () => {
    expect(formatCountdown(125, 0)).toBe('2m 5s')
  })

  it('never renders a negative countdown', () => {
    expect(formatCountdown(10, 100)).toBe('Window elapsed')
  })
})

describe('contract error mapping', () => {
  it('maps reward failures to explicit user-facing errors', () => {
    expect(contractErrorMessage(new Error('CLAIM_TAG_MISSING'))).toMatch(/claim tag/i)
    expect(contractErrorMessage(new Error('Only the creator can claim'))).toMatch(/submission creator/i)
    expect(contractErrorMessage(new Error('Bounty is not locked for settlement'))).toMatch(/claim is blocked/i)
    expect(contractErrorMessage(new Error('Submission is not the provisional winner'))).toMatch(/claim is blocked/i)
    expect(contractErrorMessage(new Error('Bounty has a provisional winner'))).toMatch(/awaiting.*settlement/i)
    expect(contractErrorMessage(new Error('Reward already claimed'))).toMatch(/already claimed/i)
    expect(contractErrorMessage(new Error('No reward is withdrawable'))).toMatch(/no reward waiting/i)
  })

  it('maps refund and bond failures to explicit user-facing errors', () => {
    expect(contractErrorMessage(new Error('No refund is withdrawable'))).toMatch(/no refund waiting/i)
    expect(contractErrorMessage(new Error('No bond is withdrawable'))).toMatch(/no bond waiting/i)
    expect(contractErrorMessage(new Error('Only the bond recipient can withdraw'))).toMatch(/recorded bond recipient/i)
    expect(contractErrorMessage(new Error('Only the poster can withdraw the refund'))).toMatch(/bounty poster/i)
  })

  it('maps dispute failures to explicit user-facing errors', () => {
    expect(contractErrorMessage(new Error('Incorrect dispute bond'))).toMatch(/exact dispute bond/i)
    expect(contractErrorMessage(new Error('Active dispute blocks reward claim'))).toMatch(/resolve or time out/i)
    expect(contractErrorMessage(new Error('Dispute timeout is not available'))).toMatch(/three agreed inconclusive/i)
    expect(contractErrorMessage(new Error('Dispute review deadline elapsed'))).toMatch(/timeout action/i)
    expect(contractErrorMessage(new Error('No final dispute proposal'))).toMatch(/review.*before finalizing/i)
    expect(contractErrorMessage(new Error('Duplicate dispute round'))).toMatch(/already submitted/i)
    expect(contractErrorMessage(new Error('Invalid dispute reason'))).toMatch(/does not accept that reason/i)
    expect(contractErrorMessage(new Error('Only the party entitled to continue may file'))).toMatch(/loser of the previous round/i)
    expect(contractErrorMessage(new Error('Appeal window elapsed'))).toMatch(/appeal window/i)
    expect(contractErrorMessage(new Error('Previous round is not final'))).toMatch(/not been finalized/i)
    expect(contractErrorMessage(new Error('Previous round is not the direct predecessor'))).toMatch(/most recent round/i)
  })

  it('maps bounty lifecycle failures to explicit user-facing errors', () => {
    expect(contractErrorMessage(new Error('Only the poster can pause'))).toMatch(/bounty poster/i)
    expect(contractErrorMessage(new Error('Only the poster can resume'))).toMatch(/bounty poster/i)
    expect(contractErrorMessage(new Error('Bounty is paused'))).toMatch(/paused/i)
    expect(contractErrorMessage(new Error('Bounty is not paused'))).toMatch(/not paused/i)
    expect(contractErrorMessage(new Error('Bounty has an active dispute'))).toMatch(/active dispute/i)
  })

  it('maps source failures to explicit user-facing errors', () => {
    expect(contractErrorMessage(new Error('Invalid source count'))).toMatch(/one and three source/i)
    expect(contractErrorMessage(new Error('Duplicate source URI'))).toMatch(/must be different/i)
    expect(contractErrorMessage(new Error('Bundle too large'))).toMatch(/bundle size limit/i)
    expect(contractErrorMessage(new Error('Sources disagree'))).toMatch(/did not agree/i)
    expect(contractErrorMessage(new Error('DIGEST_MISMATCH'))).toMatch(/committed digest/i)
    expect(contractErrorMessage(new Error('Source host is not allowed'))).toMatch(/allowlist/i)
  })

  it('returns an unknown error unchanged instead of inventing a rule', () => {
    expect(contractErrorMessage(new Error('Something entirely new'))).toBe('Something entirely new')
  })

  it('accepts a non-error value', () => {
    expect(contractErrorMessage('Incorrect dispute bond')).toMatch(/exact dispute bond/i)
  })
})
