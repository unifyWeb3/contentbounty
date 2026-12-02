import type { VerdictCode } from './statusActions'

export interface VerdictCriterion {
  id: string
  kind: string
  weight: number
  requirement: string
  met: boolean
  credit: number
}

export interface VerdictRecord {
  status: string
  verdict_code: VerdictCode
  decision: string
  evaluation_decision: string
  criteria_bits: string
  criteria_credits: string
  score_percent: number
  reason_code: string
  rubric_sha256: string
  bundle_digest: string
  evidence_uri: string
  criteria_json: string
}

export type VerdictTone = 'positive' | 'negative' | 'caution' | 'neutral'

export interface VerdictView {
  headline: string
  detail: string
  tone: VerdictTone
  criteria: VerdictCriterion[]
}

const REASON_TEXT: Record<string, string> = {
  ALL_CRITERIA_MET: 'Every weighted rubric criterion is evidenced by the rendered sources.',
  CRITERIA_NOT_MET: 'No weighted rubric criterion is evidenced by the rendered sources.',
  PARTIAL_CREDIT: 'Some weighted rubric criteria are evidenced, so the creator earns partial credit.',
  BELOW_THRESHOLD: 'The weighted score is below the threshold the poster fixed when the bounty was posted.',
  CLAIM_TAG_MISSING: 'The wallet claim tag is absent from the rendered sources, so no rubric was judged.',
  DIGEST_MISMATCH: 'The rendered source no longer matches the committed digest.',
  FETCH_FAILED: 'The evidence sources could not be rendered.',
  EMPTY_EVIDENCE: 'The rendered sources contained no readable text.',
  EVIDENCE_TOO_LARGE: 'A rendered source exceeds the documented size limit.',
  BUNDLE_TOO_LARGE: 'The combined rendered sources exceed the documented bundle size limit.',
  EXTRACTION_FAILED: 'The evaluator could not extract bounded observations.',
  JUDGMENT_FAILED: 'The evaluator could not produce a bounded criterion judgment.',
  INVALID_JUDGMENT: 'The evaluator returned an unusable criterion judgment.',
  SOURCES_DISAGREE: 'The rendered sources did not agree on the same criterion.',
  RUBRIC_MISMATCH: 'The rendered evidence was judged against a different rubric than the one committed.',
  DEADLINE_ELAPSED: 'The evaluation deadline had already elapsed when the evaluation ran.',
  BOND_TIMEOUT: 'The dispute round timed out and its bond returned to the initiator.',
}

function parseCriteria(criteriaJson: string): VerdictCriterion[] {
  try {
    const parsed = JSON.parse(criteriaJson || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (row): row is VerdictCriterion =>
        Boolean(row) && typeof row.id === 'string' && typeof row.met === 'boolean',
    )
  } catch {
    return []
  }
}

function creditSummary(criteria: VerdictCriterion[]): string {
  if (!criteria.length) return ''
  const met = criteria.filter((row) => row.met).length
  const partial = criteria.filter((row) => !row.met && row.credit > 0).length
  if (!partial) return `${met} of ${criteria.length} criteria are evidenced by the sources the validators rendered.`
  return `${met} of ${criteria.length} criteria are fully evidenced and ${partial} more earn partial credit.`
}

/**
 * Turn the closed-set verdict stored by the contract into readable copy.
 *
 * Every string produced here is derived from a value the validators agreed on
 * or from deterministic contract code. Nothing is read from model output,
 * because the contract does not store any.
 */
export function describeVerdict(verdict: VerdictRecord): VerdictView {
  const criteria = parseCriteria(verdict.criteria_json)
  const reasonText = REASON_TEXT[verdict.reason_code] ?? ''
  const summary = creditSummary(criteria)

  switch (verdict.verdict_code) {
    case 'ALL_CRITERIA_MET':
      return {
        headline: 'All criteria met',
        detail: summary || 'Every weighted rubric criterion is evidenced by the rendered sources.',
        tone: 'positive',
        criteria,
      }
    case 'PARTIAL_CREDIT':
      return {
        headline: 'Partial credit',
        detail: summary || 'Some weighted rubric criteria are evidenced, so the creator earns partial credit.',
        tone: 'caution',
        criteria,
      }
    case 'NOT_ALL_CRITERIA_MET':
      return {
        headline: 'Not all criteria met',
        detail: summary || 'No weighted rubric criterion is evidenced by the rendered sources.',
        tone: 'negative',
        criteria,
      }
    case 'BELOW_THRESHOLD':
      return {
        headline: 'Below the poster threshold',
        detail: reasonText,
        tone: 'negative',
        criteria,
      }
    case 'CLAIM_TAG_MISSING':
      return {
        headline: 'Claim tag missing',
        detail: 'The rendered sources do not carry the submitting wallet claim tag, so no rubric was judged.',
        tone: 'negative',
        criteria,
      }
    case 'SOURCES_DISAGREE':
      return {
        headline: 'Sources disagree',
        detail: 'The rendered sources did not agree on the same criterion, so the submission stays retryable.',
        tone: 'caution',
        criteria,
      }
    case 'DIGEST_MISMATCH':
      return {
        headline: 'Digest mismatch',
        detail: 'The rendered source no longer matches the committed digest, so nothing was judged.',
        tone: 'negative',
        criteria,
      }
    case 'RUBRIC_MISMATCH':
      return {
        headline: 'Rubric mismatch',
        detail: 'The evidence was judged against a different rubric than the one the poster committed.',
        tone: 'negative',
        criteria,
      }
    case 'DEADLINE_ELAPSED':
      return {
        headline: 'Evaluation deadline elapsed',
        detail: 'The evaluation deadline had already elapsed when the evaluation ran.',
        tone: 'caution',
        criteria,
      }
    case 'BOND_TIMEOUT':
      return {
        headline: 'Dispute round timed out',
        detail: 'The review round produced no final proposal, so its bond returned to the initiator unchanged.',
        tone: 'caution',
        criteria,
      }
    case 'CHALLENGE_UPHELD':
      return {
        headline: 'Approval overturned by a challenge',
        detail: 'The first dispute round upheld a challenge against this submission, so the approval no longer stands.',
        tone: 'negative',
        criteria,
      }
    case 'APPEAL_UPHELD':
      return {
        headline: 'Appeal overturned the challenge',
        detail: 'The second dispute round upheld the appeal, so the previous round outcome was reversed.',
        tone: 'positive',
        criteria,
      }
    case 'ESCALATION_UPHELD':
      return {
        headline: 'Escalation overturned the appeal',
        detail: 'The third dispute round upheld the escalation, so the previous round outcome was reversed.',
        tone: 'positive',
        criteria,
      }
    case 'CHALLENGE_DISMISSED':
      return {
        headline: 'Challenge dismissed',
        detail: 'The first dispute round dismissed the challenge, so the evaluation outcome stands.',
        tone: 'positive',
        criteria,
      }
    case 'APPEAL_DISMISSED':
      return {
        headline: 'Appeal dismissed',
        detail: 'The second dispute round dismissed the appeal, so the previous round outcome stands.',
        tone: 'caution',
        criteria,
      }
    case 'ESCALATION_DISMISSED':
      return {
        headline: 'Escalation dismissed',
        detail: 'The third dispute round dismissed the escalation, so the previous round outcome stands.',
        tone: 'caution',
        criteria,
      }
    case 'EVIDENCE_UNVERIFIED':
      return {
        headline: 'Evidence unverified',
        detail: reasonText || 'The evidence could not be verified against the rubric, so the submission stays retryable.',
        tone: 'caution',
        criteria,
      }
    case 'FETCH_FAILED':
      return {
        headline: 'Evidence could not be fetched',
        detail: 'The evidence sources could not be rendered, so the submission stays retryable.',
        tone: 'caution',
        criteria,
      }
    case '':
      return {
        headline: 'Not evaluated',
        detail: 'No consensus evaluation has been recorded for this submission yet.',
        tone: 'neutral',
        criteria,
      }
    default:
      return {
        headline: verdict.reason_code || 'Undetermined',
        detail: reasonText,
        tone: 'caution',
        criteria,
      }
  }
}

/**
 * A one-line description of the effective decision, including the weighted
 * score that produced it.
 */
export function describeDecision(decision: string, scorePercent: number): string {
  if (!decision) return 'Not evaluated'
  if (decision === 'APPROVE') return `Approved at ${scorePercent}%`
  if (decision === 'PARTIAL') return `Partial credit at ${scorePercent}%`
  if (decision === 'REJECT') return `Rejected at ${scorePercent}%`
  if (decision === 'INCONCLUSIVE') return 'Inconclusive, retryable'
  return decision
}
