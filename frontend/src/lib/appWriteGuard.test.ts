import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const appSource = readFileSync(new URL('../App.vue', import.meta.url), 'utf8')

describe('App wallet write guard', () => {
  it('routes the only SDK writeContract call through runVerifiedWalletWrite', () => {
    expect(appSource.match(/\bwriteContract\s*\(/g)).toHaveLength(1)
    expect(appSource).toMatch(
      /runVerifiedWalletWrite\s*\(\s*\{[\s\S]*?write:\s*\(\)\s*=>\s*client\.writeContract\s*\(/,
    )
  })

  it.each([
    'postBounty',
    'submitEvidence',
    'evaluateSubmission',
    'submitChallenge',
    'reviewChallenge',
    'finalizeChallenge',
    'timeoutChallenge',
    'claimReward',
    'cancelBounty',
    'expireBounty',
    'appealDispute',
    'escalateDispute',
    'pauseBounty',
    'resumeBounty',
    'withdrawReward',
    'withdrawRefund',
    'withdrawBond',
    'subscribeToBounty',
    'cancelSubscription',
  ])('%s delegates its transaction through runWrite', (functionName) => {
    const match = appSource.match(new RegExp(`async function ${functionName}\\([^]*?\\n}`))
    expect(match?.[0]).toContain('runWrite(')
    expect(match?.[0]).not.toContain('writeContract(')
  })

  it('tracks every delayed-settlement transaction action', () => {
    for (const action of [
      'CHALLENGE',
      'REVIEW_CHALLENGE',
      'FINALIZE_CHALLENGE',
      'TIMEOUT_CHALLENGE',
      'CLAIM',
      'APPEAL',
      'ESCALATE',
      'PAUSE',
      'RESUME',
      'SUBSCRIBE',
      'CANCEL_SUBSCRIPTION',
    ]) {
      expect(appSource).toContain(`'${action}'`)
    }
  })

  it('renders dispute bonds without truncating valid wei precision', () => {
    expect(appSource).toContain('formatWei(disputeBond, 18)')
    expect(appSource).toContain('formatWei(dispute.bond || 0, 18)')
  })

  it('discards stale claim-tag reads after the wallet or bounty changes', () => {
    expect(appSource).toContain('const requestId = ++claimTagRequestId')
    expect(appSource).toContain('requestId !== claimTagRequestId')
    expect(appSource).toContain('walletAddress.value !== creatorAddress')
    expect(appSource).toContain('selectedBounty.value?.id !== bountyId')
  })

  it('retains dispute records loaded for other frontend views', () => {
    expect(appSource).toContain('disputes.value = { ...disputes.value, ...loadedDisputes }')
  })

  it('refreshes selected bounty state when returning from wallet activity', () => {
    const match = appSource.match(/async function openBountiesView\(\)[^]*?\n}/)
    expect(match?.[0]).toContain("activeView.value = 'bounties'")
    expect(match?.[0]).toContain('await refreshSelected()')
    expect(appSource).toContain('@click="openSubmissionBounty(submission)"')
  })

  it('surfaces an agreed inconclusive dispute review without implying settlement', () => {
    expect(appSource).toContain("updated?.proposed_outcome === 'INCONCLUSIVE'")
    expect(appSource).toContain('Dispute review was inconclusive')
  })

  it('pins every contract read to the finalized transaction variant', () => {
    expect(appSource).toContain("const FINALIZED = 'finalized' as const")
    const reads = appSource.match(/readContract\(\{/g) ?? []
    expect(reads.length).toBeGreaterThan(0)
    expect(appSource).toMatch(/transactionHashVariant:\s*FINALIZED/)
    // No read may fall back to the default, possibly torn, snapshot.
    const withoutPinned = appSource.split('readContract({').slice(1).filter((chunk) => !chunk.slice(0, 400).includes('transactionHashVariant'))
    expect(withoutPinned).toHaveLength(0)
  })

  it('sends an explicit gas budget and a live fee estimate with every write', () => {
    expect(appSource).toContain('const fees = await client.estimateTransactionFees({})')
    expect(appSource).toMatch(/gas,\s*\n\s*fees,/)
  })

  it('reads the dispute bond for the exact round before a dispute is filed', () => {
    expect(appSource).toContain("'get_dispute_bond'")
    expect(appSource).toMatch(/'get_dispute_bond'[\s\S]{0,120}\[submission\.id, round\]/)
  })

  it('uses the v3 contract methods for the dispute ladder', () => {
    for (const method of [
      'challenge_submission',
      'appeal_dispute',
      'escalate_dispute',
      'review_dispute',
      'finalize_dispute',
      'timeout_dispute',
    ]) {
      expect(appSource).toContain(`'${method}'`)
    }
  })

  it('uses the v3 contract methods for the bounty lifecycle', () => {
    for (const method of [
      'post_bounty',
      'pause_bounty',
      'resume_bounty',
      'submit_content',
      'evaluate_submission',
      'claim_reward',
      'withdraw_reward',
      'withdraw_refund',
      'withdraw_bond',
      'cancel_bounty',
      'expire_bounty',
    ]) {
      expect(appSource).toContain(`'${method}'`)
    }
  })

  it('sends a weighted rubric and a poster policy when posting', () => {
    expect(appSource).toContain('JSON.stringify(criteria)')
    expect(appSource).toContain('JSON.stringify(policy)')
    expect(appSource).toContain('challenge_window_seconds: challengeWindowSeconds')
    expect(appSource).toContain('appeal_window_seconds: appealWindowSeconds')
    expect(appSource).toContain('min_score_percent: minScorePercent')
    expect(appSource).toContain('partial_credit: postForm.value.partialCredit')
  })

  it('sends one to three source URIs in a submission', () => {
    expect(appSource).toContain("'submit_content'")
    expect(appSource).toMatch(/'submit_content',\s*\n\s*\[selectedBounty\.value\.id, uris\]/)
    expect(appSource).toContain('uris.length > 3')
  })

  it('routes registry writes to the registry address, not the bounty address', () => {
    expect(appSource).toContain("'subscribe'")
    expect(appSource).toContain("'cancel_subscription'")
    expect(appSource).toContain('REGISTRY_ADDRESS,')
  })

  it('never renders a historical contract address in the interface source', () => {
    for (const stale of [
      '0x12F6A5654fd0496951cd11976D2ebFa2cB4417Da',
      '0x7F73e10059D0C669c2d2fe3FA716312587aC87c8',
      '0x83d5fA3587b11D435c0E76CF5B9f067450E5B762',
    ]) {
      expect(appSource).not.toContain(stale)
    }
  })
})
