<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { createClient } from 'genlayer-js'
import { TransactionStatus } from 'genlayer-js/types'
import {
  CONTRACT_ADDRESS,
  EXPLORER_URL,
  NETWORK,
  NETWORK_LABEL,
  NETWORK_SELECTOR,
  REGISTRY_ADDRESS,
  RPC_URL,
  isDeployedAddress,
  walletChainParameters,
} from './lib/genlayer'
import {
  classifyTransaction,
  isVerifiedSuccessfulFinalization,
  type TransactionClassification,
  type TransactionPhase,
} from './lib/transactionClassifier'
import {
  runVerifiedWalletWrite,
  verifyInjectedWalletNetwork,
  type EthereumProvider,
} from './lib/walletNetwork'
import {
  APPEAL_REASONS,
  CHALLENGE_REASONS,
  contractErrorMessage,
  disputeReasonLabel,
  disputeReasonsForRound,
  formatCountdown,
  validateSourceUri,
  type DisputeReason,
} from './lib/provenance'
import {
  availableActions,
  ladderClosed,
  registryActions,
  sameAddress,
  type BountyState,
  type DisputeState,
  type SubmissionState,
} from './lib/statusActions'
import { describeDecision, describeVerdict, type VerdictRecord } from './lib/verdict'

type Address = `0x${string}`

/**
 * Every read is pinned to the finalized transaction variant. The default
 * "latest non-final" snapshot can be torn on GenLayer, so an interface that
 * renders it can show a state the chain never agreed on.
 */
const FINALIZED = 'finalized' as const

interface Bounty extends BountyState {
  title: string
  description: string
  rubric_json: string
  rubric_sha256: string
  rubric_version: string
  policy_json: string
  policy_sha256: string
  reward: number | string | bigint
  created_at: number
  status: 'OPEN' | 'LOCKED' | 'FILLED' | 'CANCELLED' | 'EXPIRED'
  has_winner: boolean
  winner_submission_id: number
  min_score_percent: number
  partial_credit: boolean
}

interface RubricCriterion {
  id: string
  requirement: string
  kind: string
  weight: number
}

interface Submission extends SubmissionState {
  evidence_uri: string
  evidence_sha256: string
  bundle_digest: string
  source_count: number
  status: 'PENDING' | 'APPROVED_PENDING' | 'PARTIAL_PENDING' | 'APPROVED' | 'PARTIAL' | 'REJECTED' | 'INCONCLUSIVE' | 'SUPERSEDED'
  submitted_at: number
  evaluated_at: number
  decision: '' | 'APPROVE' | 'PARTIAL' | 'REJECT' | 'INCONCLUSIVE'
  evaluation_decision: '' | 'APPROVE' | 'PARTIAL' | 'REJECT' | 'INCONCLUSIVE'
  criteria_bits: string
  criteria_credits: string
  score_percent: number
  reason_code: string
  verdict_code: string
  rubric_version: string
  evaluator_version: string
  claim_tag: string
  claim_tag_version: string
  approved_at: number
}

interface SubmissionSource {
  id: number
  submission_id: number
  source_index: number
  uri: string
  sha256: string
  char_count: number
  claim_tag_present: boolean
}

interface Dispute extends DisputeState {
  submission_id: number
  bounty_id: number
  initiator: string
  respondent: string
  reason_code: string
  evidence_uri: string
  evidence_sha256: string
  status: 'OPEN' | 'UPHELD' | 'DISMISSED' | 'TIMED_OUT'
  kind: 'CHALLENGE' | 'APPEAL' | 'ESCALATION'
  round: number
  created_at: number
  prior_outcome: string
  proposed_outcome: '' | 'UPHOLD' | 'DISMISS' | 'INCONCLUSIVE'
  proposed_reason_code: string
  proposed_error_class: string
  reviewed_at: number
  finalized_at: number
  bond_released: boolean
  bond_recipient: string
  bond_disposition: string
  verdict_code: string
}

interface RewardQuote {
  submission_id: number
  bounty_id: number
  decision: string
  score_percent: number
  reward: number | string | bigint
  creator_payout: number | string | bigint
  poster_residual: number | string | bigint
  reward_status: string
}

interface Reputation {
  account: string
  approved_count: number
  partial_count: number
  rejected_count: number
  disputes_opened: number
  disputes_upheld: number
  disputes_lost: number
  bounties_posted: number
  score: number
  tier: string
  updated_at: number
}

interface RegistryConfig {
  owner: string
  source_contract: string
  configured_at: number
  subscription_count: number
  registry_version: string
}

interface RegistrySubscription {
  id: number
  subscriber: string
  bounty_id: number
  note: string
  active: boolean
  created_at: number
}

interface RegistryResolution {
  source_status: string
  source_detail: string
  source_contract: string
  bounty_id: number
  poster: string
  title: string
  status: string
  reward: number | string | bigint
  submission_count: number
  min_score_percent: number
  partial_credit: boolean
  has_winner: boolean
  has_provisional_winner: boolean
}

interface EscrowAccounting {
  bounty_escrow_total: number
  refund_pending_total: number
  reward_pending_total: number
  bond_escrowed_total: number
  bond_pending_total: number
  expected_native_balance: number
  bounty_count: number
  submission_count: number
  dispute_count: number
  source_count: number
}

interface CriterionDraft {
  id: string
  requirement: string
  weight: number
  kind: 'BINARY' | 'PARTIAL'
}

interface TxEvidence {
  hash: string
  action: TxAction
  entityId?: number
  label: string
  submittedAt: number
  phase: TransactionPhase
  statusName?: string
  resultName?: string
  executionResultName?: string
  failureReason?: string
  error?: string
}

type TxAction =
  | 'POST'
  | 'SUBMIT'
  | 'EVALUATE'
  | 'CANCEL'
  | 'EXPIRE'
  | 'PAUSE'
  | 'RESUME'
  | 'CHALLENGE'
  | 'APPEAL'
  | 'ESCALATE'
  | 'REVIEW_CHALLENGE'
  | 'FINALIZE_CHALLENGE'
  | 'TIMEOUT_CHALLENGE'
  | 'CLAIM'
  | 'WITHDRAW_REWARD'
  | 'WITHDRAW_REFUND'
  | 'WITHDRAW_BOND'
  | 'SUBSCRIBE'
  | 'CANCEL_SUBSCRIPTION'

type View = 'bounties' | 'post' | 'registry' | 'reputation' | 'activity' | 'transactions'

const TX_STORAGE_KEY = 'contentbounty:v3:transactions'
const READ_PAGE_SIZE = 50
const WRITE_GAS = 12_000_000n

type InjectedEthereumProvider = EthereumProvider & {
  on?(event: string, listener: (...args: any[]) => void): void
  removeListener?(event: string, listener: (...args: any[]) => void): void
}

const provider = computed<InjectedEthereumProvider | undefined>(() => (window as any).ethereum)
const readClient = createClient({ chain: NETWORK }) as any

const activeView = ref<View>('bounties')
const walletAddress = ref<Address | ''>('')
const walletError = ref('')
const loading = ref(false)
const actionBusy = ref('')
const notice = ref<{ type: 'info' | 'success' | 'error'; message: string } | null>(null)
const bounties = ref<Bounty[]>([])
const bountiesError = ref('')
const selectedBounty = ref<Bounty | null>(null)
const submissions = ref<Submission[]>([])
const submissionsLoading = ref(false)
const submissionsError = ref('')
const activitySubmissions = ref<Submission[]>([])
const transactions = ref<TxEvidence[]>(loadTransactions())
const allowedSources = ref<string[]>([])
const claimTag = ref('')
const claimTagLoading = ref(false)
const disputes = ref<Record<number, Dispute>>({})
const disputeHistory = ref<Record<number, Dispute[]>>({})
const sources = ref<Record<number, SubmissionSource[]>>({})
const quotes = ref<Record<number, RewardQuote>>({})
const verdicts = ref<Record<number, VerdictRecord>>({})
const escrow = ref<EscrowAccounting | null>(null)
const escrowError = ref('')
const registryConfig = ref<RegistryConfig | null>(null)
const registryResolution = ref<RegistryResolution | null>(null)
const registrySubscriptions = ref<RegistrySubscription[]>([])
const registryError = ref('')
const reputationLedger = ref<Reputation[]>([])
const ownReputation = ref<Reputation | null>(null)
const reputationError = ref('')
const disputeTarget = ref<Submission | null>(null)
const disputeRound = ref<1 | 2 | 3>(1)
const disputeBond = ref(0n)
const nowSeconds = ref(Math.floor(Date.now() / 1000))
let clockHandle: number | undefined
let claimTagRequestId = 0

const postForm = ref({
  title: '',
  description: '',
  reward: '',
  submissionDays: '7',
  evaluationDays: '3',
  challengeWindowHours: '48',
  appealWindowHours: '48',
  minScorePercent: '100',
  partialCredit: false,
  criteria: [
    { id: 'c1', requirement: '', weight: 1, kind: 'BINARY' as 'BINARY' | 'PARTIAL' },
    { id: 'c2', requirement: '', weight: 1, kind: 'BINARY' as 'BINARY' | 'PARTIAL' },
  ] as CriterionDraft[],
})

const submitForm = ref({ sourceUris: [''] })
const disputeForm = ref({
  reasonCode: 'RIGHTS_OR_PLAGIARISM' as DisputeReason,
  evidenceUri: '',
  confirmed: false,
})
const registryForm = ref({ bountyId: '0', note: '' })

const connected = computed(() => Boolean(walletAddress.value))
const contractConfigured = computed(() => isDeployedAddress(CONTRACT_ADDRESS))
const registryConfigured = computed(() => isDeployedAddress(REGISTRY_ADDRESS))
const mySubmissions = computed(() => {
  if (!walletAddress.value) return []
  const address = walletAddress.value.toLowerCase()
  return activitySubmissions.value.filter((submission) => submission.creator.toLowerCase() === address)
})
const openBounties = computed(() => bounties.value.filter((bounty) => ['OPEN', 'LOCKED'].includes(bounty.status)).length)
const lockedValue = computed(() => bounties.value
  .filter((bounty) => ['OPEN', 'LOCKED'].includes(bounty.status))
  .reduce((sum, bounty) => sum + BigInt(bounty.reward), 0n))
const verifiedFinalizedTransactions = computed(() => transactions.value.filter((entry) =>
  isVerifiedSuccessfulFinalization({
    statusName: entry.statusName,
    resultName: entry.resultName,
    txExecutionResultName: entry.executionResultName,
  }),
).length)
const escrowTotal = computed(() => {
  if (!escrow.value) return 0n
  return BigInt(escrow.value.expected_native_balance ?? 0)
})
const sourceUriErrors = computed(() => submitForm.value.sourceUris.map((uri) => (
  uri ? validateSourceUri(uri, allowedSources.value) : null
)))
const submitUriError = computed(() => sourceUriErrors.value.find((error) => error) ?? null)
const filledSourceUris = computed(() => submitForm.value.sourceUris.map((uri) => uri.trim()).filter(Boolean))
const supportedSourceLabels = computed(() => allowedSources.value.map((host) => (
  host === 'substack.com' ? 'substack.com + subdomains' : host
)))

const actionSet = computed(() => availableActions({
  now: nowSeconds.value,
  wallet: walletAddress.value || null,
  bounty: selectedBounty.value,
  submissions: submissions.value,
  disputes: Object.values(disputes.value),
}))

const bountyActions = computed(() => actionSet.value.bounty)
const submissionActions = computed(() => actionSet.value.submission)
const disputeActions = computed(() => actionSet.value.dispute)

const ownSubscription = computed(() => {
  if (!walletAddress.value) return null
  return registrySubscriptions.value.find(
    (subscription) => sameAddress(subscription.subscriber, walletAddress.value) && subscription.active,
  ) ?? null
})
const registryActionSet = computed(() => registryActions(
  walletAddress.value || null,
  ownSubscription.value ? { subscriber: ownSubscription.value.subscriber, active: ownSubscription.value.active } : null,
))

function hasBountyAction(action: string) {
  return bountyActions.value.includes(action as never)
}

function hasSubmissionAction(submissionId: number, action: string) {
  return (submissionActions.value[submissionId] ?? []).includes(action as never)
}

function hasDisputeAction(disputeId: number, action: string) {
  return (disputeActions.value[disputeId] ?? []).includes(action as never)
}

function loadTransactions(): TxEvidence[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(TX_STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.slice(0, 30) : []
  } catch {
    return []
  }
}

function persistTransactions() {
  localStorage.setItem(TX_STORAGE_KEY, JSON.stringify(transactions.value.slice(0, 30)))
}

function upsertTransaction(entry: TxEvidence) {
  const index = transactions.value.findIndex((item) => item.hash === entry.hash)
  if (index >= 0) transactions.value[index] = entry
  else transactions.value.unshift(entry)
  persistTransactions()
}

function patchTransaction(hash: string, patch: Partial<TxEvidence>) {
  const current = transactions.value.find((item) => item.hash === hash)
  if (!current) return
  upsertTransaction({ ...current, ...patch })
}

function applyTransactionClassification(hash: string, classification: TransactionClassification) {
  patchTransaction(hash, {
    phase: classification.phase,
    statusName: classification.statusName,
    resultName: classification.resultName,
    executionResultName: classification.executionResultName,
    failureReason: classification.failureReason,
  })
}

function showNotice(message: string, type: 'info' | 'success' | 'error' = 'info') {
  notice.value = { message, type }
}

function shortAddress(address: string) {
  return address ? `${address.slice(0, 6)}…${address.slice(-4)}` : ''
}

function formatDate(timestamp: number) {
  if (!timestamp) return '—'
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp * 1000)
}

function formatWei(value: number | string | bigint, precision = 4) {
  const wei = BigInt(value)
  const base = 10n ** 18n
  const whole = wei / base
  const fractional = (wei % base).toString().padStart(18, '0').slice(0, precision).replace(/0+$/, '')
  return fractional ? `${whole}.${fractional}` : whole.toString()
}

function parseGenAmount(value: string): bigint {
  const trimmed = value.trim()
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/.test(trimmed)) {
    throw new Error('Reward must be a positive decimal with at most 18 fractional digits.')
  }
  const [whole, fraction = ''] = trimmed.split('.')
  const wei = BigInt(whole) * 10n ** 18n + BigInt(fraction.padEnd(18, '0'))
  if (wei <= 0n) throw new Error('Reward must be greater than zero.')
  return wei
}

function rubricFor(bounty: Bounty): RubricCriterion[] {
  try {
    const parsed = JSON.parse(bounty.rubric_json)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function totalWeight(bounty: Bounty): number {
  return rubricFor(bounty).reduce((sum, criterion) => sum + Number(criterion.weight ?? 0), 0)
}

function disputeWindowLabel(bounty: Bounty): string {
  const hours = (bounty.challenge_window_seconds ?? 0) / 3_600
  if (hours >= 1) return `${hours} h`
  return `${Math.round((bounty.challenge_window_seconds ?? 0) / 60)} min`
}

function appealWindowLabel(bounty: Bounty): string {
  const hours = (bounty.appeal_window_seconds ?? 0) / 3_600
  if (hours >= 1) return `${hours} h`
  return `${Math.round((bounty.appeal_window_seconds ?? 0) / 60)} min`
}

function refundLabel(bounty: Bounty): string {
  if (bounty.refund_status === 'PENDING') return `${formatWei(bounty.refund_amount)} GEN pending withdrawal`
  if (bounty.refund_status === 'WITHDRAWN') return `${formatWei(bounty.refund_amount)} GEN withdrawn`
  return 'None recorded'
}

function rewardLabel(submission: Submission): string {
  if (submission.reward_status === 'PENDING') return `${formatWei(submission.reward_amount)} GEN pending withdrawal`
  if (submission.reward_status === 'WITHDRAWN') return `${formatWei(submission.reward_amount)} GEN withdrawn`
  return 'Not claimable yet'
}

function quoteLabel(submission: Submission): string {
  const quote = quotes.value[submission.id]
  if (!quote) return 'Quote unavailable'
  return `${formatWei(quote.creator_payout)} GEN to the creator · ${formatWei(quote.poster_residual)} GEN residual to the poster`
}

function bondDispositionLabel(dispute: Dispute | undefined): string {
  if (!dispute) return 'ESCROWED'
  if (dispute.bond_status === 'WITHDRAWN') return 'WITHDRAWN'
  if (dispute.bond_status === 'PENDING') return `${dispute.bond_disposition || 'RECIPIENT'} — pending withdrawal`
  return 'ESCROWED'
}

function statusClass(status: string) {
  return `status status-${status.toLowerCase()}`
}

function disputesFor(submission: Submission): Dispute[] {
  return disputeHistory.value[submission.id] ?? []
}

function latestDisputeFor(submission: Submission): Dispute | undefined {
  const history = disputesFor(submission)
  return history.length ? history[history.length - 1] : undefined
}

function isCreator(submission: Submission) {
  return sameAddress(submission.creator, walletAddress.value)
}

function evaluationEvidence(submissionId: number) {
  return transactions.value.find((entry) => entry.action === 'EVALUATE' && entry.entityId === submissionId)
}

function claimEvidence(submissionId: number) {
  return transactions.value.find((entry) => entry.action === 'CLAIM' && entry.entityId === submissionId)
}

function verdictFor(submissionId: number) {
  return verdicts.value[submissionId]
}

function verdictView(submissionId: number) {
  const record = verdictFor(submissionId)
  if (!record) return null
  return describeVerdict(record)
}

function ladderState(submission: Submission): string {
  if (!selectedBounty.value) return ''
  const closed = ladderClosed(
    submission,
    disputesFor(submission),
    nowSeconds.value,
    selectedBounty.value.appeal_window_seconds,
  )
  if (!submission.dispute_round_count) return 'No dispute opened'
  if (!closed) return 'Ladder open'
  if (submission.dispute_round_count >= 3) return 'Ladder closed after three rounds'
  return 'Ladder closed'
}

function settlementLabel(submission: Submission) {
  if (submission.status === 'APPROVED_PENDING' || submission.status === 'PARTIAL_PENDING') {
    return `Consensus recorded this submission as ${describeDecision(submission.decision, submission.score_percent)}, but no creator reward has moved. Dispute window: ${formatCountdown(submission.challenge_deadline, nowSeconds.value)}.`
  }
  if (submission.reward_status === 'PENDING') {
    return 'The reward is recorded as withdrawable. Nothing has moved until the creator withdraws it.'
  }
  if (submission.reward_status === 'WITHDRAWN') {
    const evidence = claimEvidence(submission.id)
    if (!evidence) {
      return 'The reward was withdrawn by the creator. This browser has no local record of the withdrawal transaction; verify finalization and the recipient balance independently.'
    }
    const classification = classifyTransaction({
      statusName: evidence.statusName,
      resultName: evidence.resultName,
      txExecutionResultName: evidence.executionResultName,
    })
    if (classification.phase === 'FINALIZED') {
      return 'The withdrawal finalized successfully. Confirm the creator balance delta before describing the reward as paid.'
    }
    if (classification.phase === 'ACCEPTED') {
      return 'The withdrawal reached consensus but is not finalized yet.'
    }
    if (classification.phase === 'FAILED') {
      return `The recorded withdrawal transaction failed: ${classification.failureReason ?? 'unknown failure'}.`
    }
    return 'The withdrawal was submitted and remains unconfirmed.'
  }
  if (submission.status !== 'APPROVED' && submission.status !== 'PARTIAL') return ''
  const evidence = claimEvidence(submission.id)
  if (!evidence) return 'The submission state records a settled reward. This browser has no local claim transaction evidence; verify finalization and the recipient balance independently.'
  const classification = classifyTransaction({
    statusName: evidence.statusName,
    resultName: evidence.resultName,
    txExecutionResultName: evidence.executionResultName,
  })
  if (classification.phase === 'FINALIZED') return 'Reward claim finalized successfully. Confirm the creator balance delta before describing the reward as paid.'
  if (classification.phase === 'ACCEPTED') return 'Reward claim reached consensus but is not finalized yet.'
  if (classification.phase === 'FAILED') return `The recorded claim transaction failed: ${classification.failureReason ?? 'unknown failure'}.`
  return 'Reward claim was submitted and remains unconfirmed.'
}

function sourceStateLabel(submission: Submission) {
  if (submission.verdict_code === 'CLAIM_TAG_MISSING') return 'The required wallet claim tag is absent from the current rendered source.'
  if (submission.reason_code === 'DIGEST_MISMATCH') return 'The current rendered source no longer matches the submitted digest.'
  if (submission.verdict_code === 'SOURCES_DISAGREE') return 'The rendered sources did not agree on the same criterion, so the submission stays retryable.'
  return ''
}

function externalAccount(address: Address) {
  return { address, type: 'json-rpc' } as any
}

function writeClient() {
  if (!provider.value || !walletAddress.value) throw new Error('Connect an injected wallet first.')
  return createClient({
    chain: NETWORK,
    account: walletAddress.value as any,
    provider: provider.value as any,
  }) as any
}

async function selectWalletChain() {
  if (!provider.value) throw new Error('No injected wallet was found. Install a compatible wallet extension.')
  const expected = `0x${Number(NETWORK.id).toString(16)}`
  let current: unknown
  try {
    current = await provider.value.request({ method: 'eth_chainId' })
  } catch (error: any) {
    throw new Error(`Could not verify the wallet network before signing: ${error?.message ?? String(error)}. No transaction was sent.`)
  }
  if (String(current).toLowerCase() === expected.toLowerCase()) return
  try {
    await provider.value.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: expected }] })
  } catch (error: any) {
    if (error?.code !== 4902) throw error
    await provider.value.request({ method: 'wallet_addEthereumChain', params: [walletChainParameters] })
  }
}

async function ensureWalletNetwork() {
  await selectWalletChain()
  if (!provider.value) throw new Error('No injected wallet was found. Install a compatible wallet extension.')
  await verifyInjectedWalletNetwork(provider.value, NETWORK_SELECTOR, NETWORK)
}

async function connectWallet() {
  walletError.value = ''
  try {
    if (!provider.value) throw new Error('No injected wallet detected.')
    await ensureWalletNetwork()
    const accounts = await provider.value.request({ method: 'eth_requestAccounts' })
    if (!Array.isArray(accounts) || !accounts[0]) throw new Error('The wallet returned no account.')
    walletAddress.value = accounts[0] as Address
    showNotice(`Connected ${shortAddress(walletAddress.value)}. Signing stays in your wallet.`, 'success')
    if (activeView.value === 'activity') await openActivity()
  } catch (error: any) {
    walletError.value = error?.message ?? String(error)
    showNotice(walletError.value, 'error')
  }
}

function disconnectWallet() {
  walletAddress.value = ''
  showNotice('Disconnected locally. The wallet extension remains locked or connected on its own terms.')
}

async function restoreWallet() {
  if (!provider.value) return
  try {
    const accounts = await provider.value.request({ method: 'eth_accounts' })
    if (Array.isArray(accounts) && accounts[0]) walletAddress.value = accounts[0] as Address
  } catch {
    // A read-only app remains usable when the provider rejects account discovery.
  }
}

async function readContract<T = any>(address: string, functionName: string, args: any[] = []): Promise<T> {
  return readClient.readContract({
    address,
    functionName,
    args,
    transactionHashVariant: FINALIZED,
  }) as Promise<T>
}

async function readAllBounties() {
  const result: Bounty[] = []
  for (let offset = 0; ; offset += READ_PAGE_SIZE) {
    const page = await readContract<Bounty[]>(CONTRACT_ADDRESS, 'get_bounties_page', [offset, READ_PAGE_SIZE])
    result.push(...page)
    if (page.length < READ_PAGE_SIZE) return result
  }
}

async function loadAllowedSources() {
  if (!contractConfigured.value) return
  try {
    allowedSources.value = await readContract<string[]>(CONTRACT_ADDRESS, 'get_allowed_sources')
  } catch (error: any) {
    allowedSources.value = []
    showNotice(`Could not load the contract source policy: ${contractErrorMessage(error)}`, 'error')
  }
}

async function loadClaimTag() {
  const requestId = ++claimTagRequestId
  const bountyId = selectedBounty.value?.id
  const creatorAddress = walletAddress.value
  claimTag.value = ''
  if (!contractConfigured.value || !creatorAddress || bountyId === undefined) {
    claimTagLoading.value = false
    return
  }
  claimTagLoading.value = true
  try {
    const loadedTag = await readContract<string>(CONTRACT_ADDRESS, 'get_claim_tag', [bountyId, creatorAddress])
    if (
      requestId !== claimTagRequestId
      || walletAddress.value !== creatorAddress
      || selectedBounty.value?.id !== bountyId
    ) return
    claimTag.value = loadedTag
  } catch (error: any) {
    if (requestId === claimTagRequestId) {
      showNotice(`Could not derive the claim tag: ${contractErrorMessage(error)}`, 'error')
    }
  } finally {
    if (requestId === claimTagRequestId) claimTagLoading.value = false
  }
}

async function copyClaimTag() {
  if (!claimTag.value) return
  try {
    await navigator.clipboard.writeText(claimTag.value)
    showNotice('Claim tag copied.', 'success')
  } catch {
    showNotice('Clipboard access failed. Select the claim tag manually.', 'error')
  }
}

async function loadDisputeDetails(records: Submission[]) {
  const ids = [...new Set(records.map((submission) => submission.latest_dispute_id).filter((id) => id > 0))]
  const loaded = await Promise.all(ids.map(async (id) => {
    try {
      const dispute = await readContract<Dispute>(CONTRACT_ADDRESS, 'get_dispute', [id])
      return [id, dispute] as const
    } catch {
      return null
    }
  }))
  const loadedDisputes = Object.fromEntries(
    loaded.filter((entry): entry is readonly [number, Dispute] => entry !== null),
  )
  disputes.value = { ...disputes.value, ...loadedDisputes }
}

async function loadDisputeHistories(records: Submission[]) {
  const loaded = await Promise.all(records.map(async (submission) => {
    try {
      const history = await readContract<Dispute[]>(CONTRACT_ADDRESS, 'get_dispute_history', [submission.id])
      return [submission.id, history] as const
    } catch {
      return null
    }
  }))
  disputeHistory.value = {
    ...disputeHistory.value,
    ...Object.fromEntries(loaded.filter((entry): entry is readonly [number, Dispute[]] => entry !== null)),
  }
  const all = Object.values(disputeHistory.value).flat()
  disputes.value = {
    ...disputes.value,
    ...Object.fromEntries(all.map((dispute) => [dispute.id, dispute])),
  }
}

async function loadSubmissionSources(records: Submission[]) {
  const loaded = await Promise.all(records.map(async (submission) => {
    try {
      const list = await readContract<SubmissionSource[]>(CONTRACT_ADDRESS, 'get_submission_sources', [submission.id])
      return [submission.id, list] as const
    } catch {
      return null
    }
  }))
  sources.value = {
    ...sources.value,
    ...Object.fromEntries(loaded.filter((entry): entry is readonly [number, SubmissionSource[]] => entry !== null)),
  }
}

async function loadQuotes(records: Submission[]) {
  const loaded = await Promise.all(records.map(async (submission) => {
    try {
      const quote = await readContract<RewardQuote>(CONTRACT_ADDRESS, 'get_reward_quote', [submission.id])
      return [submission.id, quote] as const
    } catch {
      return null
    }
  }))
  quotes.value = {
    ...quotes.value,
    ...Object.fromEntries(loaded.filter((entry): entry is readonly [number, RewardQuote] => entry !== null)),
  }
}

async function loadBounties() {
  if (!contractConfigured.value) {
    showNotice('Set VITE_CONTRACT_ADDRESS to a deployed ContentBounty v3 contract.', 'error')
    return
  }
  loading.value = true
  bountiesError.value = ''
  try {
    bounties.value = (await readAllBounties()).reverse()
    if (selectedBounty.value) {
      const fresh = bounties.value.find((item) => item.id === selectedBounty.value?.id)
      if (fresh) selectedBounty.value = fresh
    }
  } catch (error: any) {
    bounties.value = []
    bountiesError.value = contractErrorMessage(error)
  } finally {
    loading.value = false
  }
}

async function selectBounty(bounty: Bounty) {
  selectedBounty.value = bounty
  submitForm.value = { sourceUris: [''] }
  disputeTarget.value = null
  await loadSubmissions(bounty.id)
}

async function loadSubmissions(bountyId: number) {
  submissionsLoading.value = true
  submissionsError.value = ''
  try {
    submissions.value = await readSubmissionsForBounty(bountyId)
    await loadDisputeDetails(submissions.value)
    await loadDisputeHistories(submissions.value)
    await loadSubmissionSources(submissions.value)
    await loadQuotes(submissions.value)
    await loadVerdicts(submissions.value)
  } catch (error: any) {
    submissions.value = []
    submissionsError.value = contractErrorMessage(error)
  } finally {
    submissionsLoading.value = false
  }
}

async function loadVerdicts(records: Submission[]) {
  const loaded = await Promise.all(records.map(async (submission) => {
    try {
      const verdict = await readContract<VerdictRecord>(CONTRACT_ADDRESS, 'get_submission_verdict', [submission.id])
      return [submission.id, verdict] as const
    } catch {
      return null
    }
  }))
  verdicts.value = {
    ...verdicts.value,
    ...Object.fromEntries(loaded.filter((entry): entry is readonly [number, VerdictRecord] => entry !== null)),
  }
}

async function loadEscrowAccounting() {
  if (!contractConfigured.value) return
  escrowError.value = ''
  try {
    escrow.value = await readContract<EscrowAccounting>(CONTRACT_ADDRESS, 'get_escrow_accounting')
  } catch (error: any) {
    escrow.value = null
    escrowError.value = contractErrorMessage(error)
  }
}

async function readSubmissionsForBounty(bountyId: number) {
  const result: Submission[] = []
  for (let offset = 0; ; offset += READ_PAGE_SIZE) {
    const page = await readContract<Submission[]>(CONTRACT_ADDRESS, 'get_submissions_page', [bountyId, offset, READ_PAGE_SIZE])
    result.push(...page)
    if (page.length < READ_PAGE_SIZE) return result
  }
}

async function openActivity() {
  activeView.value = 'activity'
  if (!walletAddress.value) return
  actionBusy.value = 'activity'
  try {
    const result: Submission[] = []
    for (let offset = 0; ; offset += READ_PAGE_SIZE) {
      const page = await readContract<Submission[]>(CONTRACT_ADDRESS, 'get_creator_submissions_page', [walletAddress.value, offset, READ_PAGE_SIZE])
      result.push(...page)
      if (page.length < READ_PAGE_SIZE) break
    }
    activitySubmissions.value = result
    await loadDisputeDetails(result)
    await loadDisputeHistories(result)
    await loadVerdicts(result)
  } catch (error: any) {
    showNotice(`Could not load wallet activity: ${error?.message ?? String(error)}`, 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function openBountiesView() {
  activeView.value = 'bounties'
  await refreshSelected()
}

async function openSubmissionBounty(submission: Submission) {
  activeView.value = 'bounties'
  await loadBounties()
  const bounty = bounties.value.find((item) => item.id === submission.bounty_id)
  if (!bounty) {
    showNotice(`Bounty #${submission.bounty_id} is not currently loaded. Refresh the marketplace first.`, 'error')
    return
  }
  await selectBounty(bounty)
}

/**
 * The single write path.
 *
 * Every state-changing call goes through here so that the network preflight,
 * the explicit gas budget, the live fee estimate, the local transaction
 * record, and the finality classification are applied exactly once.
 */
async function runWrite(
  action: TxAction,
  label: string,
  entityId: number | undefined,
  functionName: string,
  args: any[],
  value = 0n,
  targetAddress = CONTRACT_ADDRESS,
  gas = WRITE_GAS,
) {
  if (!walletAddress.value) {
    await connectWallet()
    if (!walletAddress.value) return null
  }
  const signerAddress = walletAddress.value
  await selectWalletChain()
  if (!provider.value) throw new Error('No injected wallet was found. Install a compatible wallet extension.')
  const client = writeClient()
  const fees = await client.estimateTransactionFees({})
  const hash = await runVerifiedWalletWrite({
    provider: provider.value,
    networkSelector: NETWORK_SELECTOR,
    chain: NETWORK,
    write: () => client.writeContract({
      account: externalAccount(signerAddress),
      address: targetAddress,
      functionName,
      args,
      value,
      gas,
      fees,
    }) as Promise<string>,
  })

  upsertTransaction({ hash, action, entityId, label, submittedAt: Date.now(), phase: 'SUBMITTED' })
  showNotice(`${label} submitted. Waiting for consensus acceptance.`)

  try {
    const accepted = await client.waitForTransactionReceipt({
      hash,
      status: TransactionStatus.ACCEPTED,
      retries: 120,
      interval: 3000,
    })
    const classification = classifyTransaction(accepted)
    applyTransactionClassification(hash, classification)
    if (classification.phase === 'FAILED') {
      throw new Error(classification.failureReason ?? `${label} did not reach a successful consensus result.`)
    }
    if (classification.phase === 'FINALIZED') {
      showNotice(`${label} finalized successfully. Verify any expected balance change independently.`, 'success')
      await refreshSelected()
    } else if (classification.phase === 'ACCEPTED') {
      showNotice(`${label} reached majority agreement with successful execution. Finalization is still pending.`, 'success')
      void waitForFinalization(hash, label)
    } else {
      showNotice(`${label} returned ${classification.statusName || 'an unknown status'} without verified acceptance. Tracking continues.`)
      void waitForFinalization(hash, label)
    }
  } catch (error: any) {
    patchTransaction(hash, { error: error?.message ?? String(error) })
    throw error
  }
  return hash
}

async function waitForFinalization(hash: string, label: string) {
  try {
    const finalized = await readClient.waitForTransactionReceipt({
      hash,
      status: TransactionStatus.FINALIZED,
      retries: 240,
      interval: 5000,
    })
    const classification = classifyTransaction(finalized)
    applyTransactionClassification(hash, classification)
    if (classification.phase === 'FINALIZED') {
      showNotice(`${label} finalized successfully. Refresh chain state and verify any balance transfer independently.`, 'success')
      await refreshSelected()
    } else if (classification.phase === 'FAILED') {
      showNotice(`${label} failed: ${classification.failureReason ?? 'unknown transaction failure'}`, 'error')
    } else {
      showNotice(`${label} returned ${classification.statusName || 'an unknown status'} without verified successful finalization.`)
    }
  } catch (error: any) {
    const message = error?.message ?? String(error)
    if (!/timeout|retries/i.test(message)) patchTransaction(hash, { error: message })
  }
}

async function syncTransaction(entry: TxEvidence) {
  try {
    const transaction = await readClient.getTransaction({ hash: entry.hash })
    applyTransactionClassification(entry.hash, classifyTransaction(transaction))
  } catch (error: any) {
    patchTransaction(entry.hash, { error: error?.message ?? String(error) })
  }
}

async function syncTransactions() {
  actionBusy.value = 'sync'
  await Promise.all(transactions.value.map(syncTransaction))
  actionBusy.value = ''
  await refreshSelected()
}

async function postBounty() {
  actionBusy.value = 'post'
  try {
    const criteria = postForm.value.criteria.map((item) => ({
      id: item.id.trim(),
      requirement: item.requirement.trim(),
      weight: Number(item.weight),
      kind: item.kind,
    }))
    if (!criteria.length || criteria.some((item) => !item.id || !item.requirement)) {
      throw new Error('Every rubric criterion needs an id and requirement.')
    }
    if (new Set(criteria.map((item) => item.id)).size !== criteria.length) {
      throw new Error('Rubric criterion ids must be unique.')
    }
    if (criteria.some((item) => !Number.isInteger(item.weight) || item.weight < 1 || item.weight > 10)) {
      throw new Error('Every criterion weight must be an integer between 1 and 10.')
    }
    const submissionSeconds = Math.round(Number(postForm.value.submissionDays) * 86_400)
    const evaluationSeconds = Math.round(Number(postForm.value.evaluationDays) * 86_400)
    const challengeWindowSeconds = Math.round(Number(postForm.value.challengeWindowHours) * 3_600)
    const appealWindowSeconds = Math.round(Number(postForm.value.appealWindowHours) * 3_600)
    const minScorePercent = Number(postForm.value.minScorePercent)
    if (!Number.isSafeInteger(submissionSeconds) || !Number.isSafeInteger(evaluationSeconds)) {
      throw new Error('Deadline values are invalid.')
    }
    if (!Number.isSafeInteger(challengeWindowSeconds) || challengeWindowSeconds < 300 || challengeWindowSeconds > 172_800) {
      throw new Error('The challenge window must be between 5 minutes and 48 hours.')
    }
    if (!Number.isSafeInteger(appealWindowSeconds) || appealWindowSeconds < 300 || appealWindowSeconds > 172_800) {
      throw new Error('The appeal window must be between 5 minutes and 48 hours.')
    }
    if (!Number.isInteger(minScorePercent) || minScorePercent < 1 || minScorePercent > 100) {
      throw new Error('The minimum score must be an integer between 1 and 100.')
    }
    const policy = {
      challenge_window_seconds: challengeWindowSeconds,
      appeal_window_seconds: appealWindowSeconds,
      min_score_percent: minScorePercent,
      partial_credit: postForm.value.partialCredit,
    }
    const hash = await runWrite(
      'POST',
      `Post bounty “${postForm.value.title.trim()}”`,
      undefined,
      'post_bounty',
      [
        postForm.value.title.trim(),
        postForm.value.description.trim(),
        JSON.stringify(criteria),
        JSON.stringify(policy),
        submissionSeconds,
        evaluationSeconds,
      ],
      parseGenAmount(postForm.value.reward),
    )
    if (hash) {
      postForm.value = {
        title: '', description: '', reward: '', submissionDays: '7', evaluationDays: '3',
        challengeWindowHours: '48', appealWindowHours: '48', minScorePercent: '100', partialCredit: false,
        criteria: [
          { id: 'c1', requirement: '', weight: 1, kind: 'BINARY' },
          { id: 'c2', requirement: '', weight: 1, kind: 'BINARY' },
        ],
      }
      activeView.value = 'transactions'
      await loadBounties()
    }
  } catch (error: any) {
    showNotice(error?.message ?? String(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function submitEvidence() {
  if (!selectedBounty.value) return
  actionBusy.value = 'submit'
  try {
    const uris = filledSourceUris.value
    if (!uris.length) throw new Error('At least one source URI is required.')
    if (uris.length > 3) throw new Error('A submission may carry at most three source URIs.')
    if (new Set(uris).size !== uris.length) throw new Error('Every source URI in a bundle must be different.')
    if (!claimTag.value) throw new Error('Connect the submitting wallet and load its claim tag before publishing or submitting.')
    for (const uri of uris) {
      const uriError = validateSourceUri(uri, allowedSources.value)
      if (uriError) throw new Error(uriError)
    }
    const hash = await runWrite(
      'SUBMIT',
      `Submit evidence to bounty #${selectedBounty.value.id}`,
      selectedBounty.value.id,
      'submit_content',
      [selectedBounty.value.id, uris],
    )
    if (hash) {
      submitForm.value = { sourceUris: [''] }
      await refreshSelected()
    }
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function evaluateSubmission(submission: Submission) {
  actionBusy.value = `evaluate-${submission.id}`
  try {
    await runWrite(
      'EVALUATE',
      `Evaluate submission #${submission.id}`,
      submission.id,
      'evaluate_submission',
      [submission.id],
    )
    await refreshSelected()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

/**
 * Open the dispute modal for round 1 (challenge), 2 (appeal) or 3
 * (escalation). The bond is always read from the contract for the exact
 * round, because the ladder charges a different bond per round.
 */
async function openDisputeModal(submission: Submission, round: 1 | 2 | 3, priorDisputeId?: number) {
  if (!walletAddress.value) {
    await connectWallet()
    if (!walletAddress.value) return
  }
  actionBusy.value = `dispute-prepare-${submission.id}`
  try {
    const rawBond = await readContract<number | string | bigint>(CONTRACT_ADDRESS, 'get_dispute_bond', [submission.id, round])
    disputeBond.value = BigInt(rawBond)
    disputeTarget.value = submission
    disputeRound.value = round
    const reasons = disputeReasonsForRound(round)
    disputeForm.value = {
      reasonCode: (reasons[0] ?? 'RIGHTS_OR_PLAGIARISM') as DisputeReason,
      evidenceUri: '',
      confirmed: false,
    }
    if (priorDisputeId) disputePriorId.value = priorDisputeId
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

const disputePriorId = ref(0)

function closeDisputeModal() {
  disputeTarget.value = null
  disputeBond.value = 0n
  disputePriorId.value = 0
  disputeForm.value.confirmed = false
}

async function submitChallenge() {
  const submission = disputeTarget.value
  if (!submission) return
  actionBusy.value = `challenge-${submission.id}`
  try {
    if (!disputeForm.value.confirmed) throw new Error('Confirm the bond routing before continuing.')
    const uri = disputeForm.value.evidenceUri
    const uriError = validateSourceUri(uri, allowedSources.value)
    if (uriError) throw new Error(uriError)
    await runWrite(
      'CHALLENGE',
      `Challenge submission #${submission.id}`,
      submission.id,
      'challenge_submission',
      [submission.id, disputeForm.value.reasonCode, uri],
      disputeBond.value,
    )
    closeDisputeModal()
    await refreshSelected()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function appealDispute(submission: Submission, priorDisputeId: number) {
  await openDisputeModal(submission, 2, priorDisputeId)
  actionBusy.value = `appeal-${submission.id}`
  try {
    if (!disputeForm.value.confirmed) throw new Error('Confirm the bond routing before continuing.')
    const uri = disputeForm.value.evidenceUri
    const uriError = validateSourceUri(uri, allowedSources.value)
    if (uriError) throw new Error(uriError)
    await runWrite(
      'APPEAL',
      `Appeal dispute #${priorDisputeId}`,
      submission.id,
      'appeal_dispute',
      [priorDisputeId, disputeForm.value.reasonCode, uri],
      disputeBond.value,
    )
    closeDisputeModal()
    await refreshSelected()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function escalateDispute(submission: Submission, priorDisputeId: number) {
  await openDisputeModal(submission, 3, priorDisputeId)
  actionBusy.value = `escalate-${submission.id}`
  try {
    if (!disputeForm.value.confirmed) throw new Error('Confirm the bond routing before continuing.')
    const uri = disputeForm.value.evidenceUri
    const uriError = validateSourceUri(uri, allowedSources.value)
    if (uriError) throw new Error(uriError)
    await runWrite(
      'ESCALATE',
      `Escalate dispute #${priorDisputeId}`,
      submission.id,
      'escalate_dispute',
      [priorDisputeId, disputeForm.value.reasonCode, uri],
      disputeBond.value,
    )
    closeDisputeModal()
    await refreshSelected()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function reviewChallenge(dispute: Dispute) {
  actionBusy.value = `review-challenge-${dispute.id}`
  try {
    const hash = await runWrite(
      'REVIEW_CHALLENGE',
      `Review dispute round ${dispute.round} (#${dispute.id})`,
      dispute.id,
      'review_dispute',
      [dispute.id],
    )
    if (!hash) return
    await refreshSelected()
    const updated = disputes.value[dispute.id]
    if (updated?.proposed_outcome === 'INCONCLUSIVE') {
      showNotice(
        `Dispute review was inconclusive (attempt ${updated.attempt_count} of 3). Retry while eligible, or use timeout when its attempt or deadline condition is met.`,
        'info',
      )
    }
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function finalizeChallenge(dispute: Dispute) {
  actionBusy.value = `finalize-challenge-${dispute.id}`
  try {
    await runWrite(
      'FINALIZE_CHALLENGE',
      `Finalize dispute round ${dispute.round} (#${dispute.id})`,
      dispute.id,
      'finalize_dispute',
      [dispute.id],
    )
    await refreshSelected()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function timeoutChallenge(dispute: Dispute) {
  actionBusy.value = `timeout-challenge-${dispute.id}`
  try {
    await runWrite(
      'TIMEOUT_CHALLENGE',
      `Time out dispute round ${dispute.round} (#${dispute.id})`,
      dispute.id,
      'timeout_dispute',
      [dispute.id],
    )
    await refreshSelected()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function claimReward(submission: Submission) {
  actionBusy.value = `claim-${submission.id}`
  try {
    await runWrite(
      'CLAIM',
      `Claim reward for submission #${submission.id}`,
      submission.id,
      'claim_reward',
      [submission.id],
    )
    await refreshSelected()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function withdrawReward(submission: Submission) {
  actionBusy.value = `withdraw-${submission.id}`
  try {
    await runWrite(
      'WITHDRAW_REWARD',
      `Withdraw reward for submission #${submission.id}`,
      submission.id,
      'withdraw_reward',
      [submission.id],
    )
    await refreshSelected()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function withdrawRefund(bounty: Bounty) {
  actionBusy.value = 'withdraw-refund'
  try {
    await runWrite(
      'WITHDRAW_REFUND',
      `Withdraw refund for bounty #${bounty.id}`,
      bounty.id,
      'withdraw_refund',
      [bounty.id],
    )
    await refreshSelected()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function withdrawBond(dispute: Dispute) {
  actionBusy.value = `withdraw-bond-${dispute.id}`
  try {
    await runWrite(
      'WITHDRAW_BOND',
      `Withdraw bond for dispute #${dispute.id}`,
      dispute.id,
      'withdraw_bond',
      [dispute.id],
    )
    await refreshSelected()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function cancelBounty(bounty: Bounty) {
  actionBusy.value = 'cancel'
  try {
    await runWrite('CANCEL', `Cancel bounty #${bounty.id}`, bounty.id, 'cancel_bounty', [bounty.id])
    await refreshSelected()
  } catch (error: any) {
    showNotice(error?.message ?? String(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function expireBounty(bounty: Bounty) {
  actionBusy.value = 'expire'
  try {
    await runWrite('EXPIRE', `Expire bounty #${bounty.id}`, bounty.id, 'expire_bounty', [bounty.id])
    await refreshSelected()
  } catch (error: any) {
    showNotice(error?.message ?? String(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function pauseBounty(bounty: Bounty) {
  actionBusy.value = 'pause'
  try {
    await runWrite('PAUSE', `Pause bounty #${bounty.id}`, bounty.id, 'pause_bounty', [bounty.id])
    await refreshSelected()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function resumeBounty(bounty: Bounty) {
  actionBusy.value = 'resume'
  try {
    await runWrite('RESUME', `Resume bounty #${bounty.id}`, bounty.id, 'resume_bounty', [bounty.id])
    await refreshSelected()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function loadRegistry() {
  activeView.value = 'registry'
  if (!registryConfigured.value) {
    registryError.value = 'Set VITE_REGISTRY_ADDRESS to the deployed registry contract.'
    return
  }
  registryError.value = ''
  try {
    registryConfig.value = await readContract<RegistryConfig>(REGISTRY_ADDRESS, 'get_config')
    registrySubscriptions.value = await readContract<RegistrySubscription[]>(REGISTRY_ADDRESS, 'get_subscriptions_page', [0, READ_PAGE_SIZE])
  } catch (error: any) {
    registryError.value = contractErrorMessage(error)
  }
}

async function resolveRegistryBounty() {
  const bountyId = Number(registryForm.value.bountyId)
  if (!Number.isInteger(bountyId) || bountyId < 0) {
    showNotice('Enter a bounty id to resolve.', 'error')
    return
  }
  actionBusy.value = 'registry-resolve'
  try {
    registryResolution.value = await readContract<RegistryResolution>(REGISTRY_ADDRESS, 'resolve_bounty', [bountyId])
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function subscribeToBounty() {
  const bountyId = Number(registryForm.value.bountyId)
  if (!Number.isInteger(bountyId) || bountyId < 0) {
    showNotice('Enter a bounty id to subscribe to.', 'error')
    return
  }
  actionBusy.value = 'registry-subscribe'
  try {
    await runWrite(
      'SUBSCRIBE',
      `Subscribe to bounty #${bountyId}`,
      bountyId,
      'subscribe',
      [bountyId, registryForm.value.note],
      0n,
      REGISTRY_ADDRESS,
    )
    await loadRegistry()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function cancelSubscription() {
  const bountyId = Number(registryForm.value.bountyId)
  if (!Number.isInteger(bountyId) || bountyId < 0) {
    showNotice('Enter a bounty id to cancel.', 'error')
    return
  }
  actionBusy.value = 'registry-cancel'
  try {
    await runWrite(
      'CANCEL_SUBSCRIPTION',
      `Cancel subscription to bounty #${bountyId}`,
      bountyId,
      'cancel_subscription',
      [bountyId],
      0n,
      REGISTRY_ADDRESS,
    )
    await loadRegistry()
  } catch (error: any) {
    showNotice(contractErrorMessage(error), 'error')
  } finally {
    actionBusy.value = ''
  }
}

async function openReputation() {
  activeView.value = 'reputation'
  if (!contractConfigured.value) return
  reputationError.value = ''
  try {
    reputationLedger.value = await readContract<Reputation[]>(CONTRACT_ADDRESS, 'get_reputation_ledger', [0, 50])
    ownReputation.value = walletAddress.value
      ? await readContract<Reputation>(CONTRACT_ADDRESS, 'get_reputation', [walletAddress.value])
      : null
  } catch (error: any) {
    reputationError.value = contractErrorMessage(error)
  }
}

async function refreshSelected() {
  await loadBounties()
  if (selectedBounty.value) await loadSubmissions(selectedBounty.value.id)
  await loadEscrowAccounting()
}

function addCriterion() {
  if (postForm.value.criteria.length >= 8) return
  postForm.value.criteria.push({
    id: `c${postForm.value.criteria.length + 1}`,
    requirement: '',
    weight: 1,
    kind: 'BINARY',
  })
}

function removeCriterion(index: number) {
  if (postForm.value.criteria.length <= 1) return
  postForm.value.criteria.splice(index, 1)
}

function addSourceUri() {
  if (submitForm.value.sourceUris.length >= 3) return
  submitForm.value.sourceUris.push('')
}

function removeSourceUri(index: number) {
  if (submitForm.value.sourceUris.length <= 1) return
  submitForm.value.sourceUris.splice(index, 1)
}

function disputeReasonOptions(round: number) {
  return round === 1 ? CHALLENGE_REASONS : APPEAL_REASONS
}

function isPoster(bounty: Bounty) {
  return sameAddress(bounty.poster, walletAddress.value)
}

function onAccountsChanged(accounts: string[]) {
  walletAddress.value = (accounts?.[0] ?? '') as Address | ''
  if (activeView.value === 'activity' && walletAddress.value) void openActivity()
}

function onChainChanged() {
  showNotice('Wallet network changed. Reconnect to transact on the configured GenLayer network.')
}

onMounted(async () => {
  provider.value?.on?.('accountsChanged', onAccountsChanged)
  provider.value?.on?.('chainChanged', onChainChanged)
  await restoreWallet()
  await loadAllowedSources()
  await loadBounties()
  await loadEscrowAccounting()
  clockHandle = window.setInterval(() => {
    nowSeconds.value = Math.floor(Date.now() / 1000)
  }, 1000)
  for (const entry of transactions.value.filter((item) => !['FINALIZED', 'FAILED'].includes(item.phase))) {
    void syncTransaction(entry)
  }
})

watch([walletAddress, () => selectedBounty.value?.id], () => {
  void loadClaimTag()
})

onUnmounted(() => {
  claimTagRequestId += 1
  if (clockHandle !== undefined) window.clearInterval(clockHandle)
  provider.value?.removeListener?.('accountsChanged', onAccountsChanged)
  provider.value?.removeListener?.('chainChanged', onChainChanged)
})
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <button class="brand" @click="openBountiesView">
        <span class="brand-mark">CB</span>
        <span><strong>ContentBounty</strong><small>verifiable creative work</small></span>
      </button>
      <nav>
        <button :class="{ active: activeView === 'bounties' }" @click="openBountiesView">Bounties</button>
        <button :class="{ active: activeView === 'post' }" @click="activeView = 'post'">Post</button>
        <button :class="{ active: activeView === 'registry' }" @click="loadRegistry">Registry</button>
        <button :class="{ active: activeView === 'reputation' }" @click="openReputation">Reputation</button>
        <button :class="{ active: activeView === 'activity' }" @click="openActivity">My activity</button>
        <button :class="{ active: activeView === 'transactions' }" @click="activeView = 'transactions'">Transactions</button>
      </nav>
      <div class="wallet-area">
        <span class="network-dot"></span><span class="network-name">{{ NETWORK_LABEL }}</span>
        <button v-if="!connected" class="button primary compact" @click="connectWallet">Connect wallet</button>
        <button v-else class="wallet-button" @click="disconnectWallet" :title="walletAddress">
          {{ shortAddress(walletAddress) }} <span>disconnect</span>
        </button>
      </div>
    </header>

    <div v-if="notice" :class="['notice', `notice-${notice.type}`]">
      <span>{{ notice.message }}</span><button @click="notice = null">×</button>
    </div>

    <main>
      <section class="hero">
        <div>
          <p class="eyebrow">ContentBounty v3.0 · weighted consensus adjudication</p>
          <h1>Escrow for work that can prove itself.</h1>
          <p class="hero-copy">Creators commit one to three immutable sources. Independent GenLayer validators render every source, judge each weighted criterion again for themselves, deterministic contract code derives a score and a verdict, and every payout is pulled by the party it belongs to.</p>
        </div>
        <div class="hero-proof">
          <span>Equivalence rule</span>
          <strong>digest + decision + per-criterion credits + score + reason</strong>
          <small>No model prose is stored. Verdicts come from a closed set of eighteen codes, and no state transition moves value.</small>
        </div>
      </section>

      <section class="metrics">
        <div><strong>{{ bounties.length }}</strong><span>known bounties</span></div>
        <div><strong>{{ openBounties }}</strong><span>accepting or evaluating</span></div>
        <div><strong>{{ formatWei(lockedValue) }} GEN</strong><span>escrow in active bounties</span></div>
        <div><strong>{{ formatWei(escrowTotal) }} GEN</strong><span>contract liability, published on chain</span></div>
      </section>

      <section v-if="activeView === 'bounties'" class="workspace">
        <div class="section-heading">
          <div><p class="eyebrow">Marketplace</p><h2>Browse bounties</h2></div>
          <button class="button secondary" :disabled="loading" @click="refreshSelected">{{ loading ? 'Loading…' : 'Refresh' }}</button>
        </div>

        <div v-if="escrow" class="escrow-strip">
          <div><span>Bounty escrow</span><strong>{{ formatWei(escrow.bounty_escrow_total) }} GEN</strong></div>
          <div><span>Rewards pending withdrawal</span><strong>{{ formatWei(escrow.reward_pending_total) }} GEN</strong></div>
          <div><span>Refunds pending withdrawal</span><strong>{{ formatWei(escrow.refund_pending_total) }} GEN</strong></div>
          <div><span>Dispute bonds held</span><strong>{{ formatWei(escrow.bond_escrowed_total + escrow.bond_pending_total) }} GEN</strong></div>
          <div class="escrow-total"><span>Contract liability</span><strong>{{ formatWei(escrow.expected_native_balance) }} GEN</strong></div>
        </div>
        <p v-else-if="escrowError" class="field-error">Escrow accounting could not be read: {{ escrowError }}</p>

        <div v-if="!contractConfigured" class="empty-card">
          <h3>Contract address required</h3>
          <p>Set <code>VITE_CONTRACT_ADDRESS</code> to the deployed v3 address. The historical v0.2 deployment is explicitly blocked as incompatible.</p>
        </div>
        <div v-else-if="loading && !bounties.length" class="empty-card"><h3>Reading the bounty index…</h3><p>The marketplace is loading from the configured contract.</p></div>
        <div v-else-if="bountiesError" class="empty-card"><h3>The bounty index could not be read</h3><p>{{ bountiesError }}</p></div>
        <div v-else-if="!bounties.length" class="empty-card"><h3>No bounties yet</h3><p>Post the first weighted rubric and escrow.</p></div>
        <div v-else class="bounty-layout">
          <div class="bounty-list">
            <button v-for="bounty in bounties" :key="bounty.id" :class="['bounty-card', { selected: selectedBounty?.id === bounty.id }]" @click="selectBounty(bounty)">
              <div class="card-line"><span class="mono">#{{ bounty.id }}</span><span :class="statusClass(bounty.status)">{{ bounty.status }}</span></div>
              <h3>{{ bounty.title }}</h3>
              <p>{{ bounty.description || 'No description supplied.' }}</p>
              <div class="card-line"><strong>{{ formatWei(bounty.reward) }} GEN</strong><span>{{ bounty.submission_count }} submission{{ bounty.submission_count === 1 ? '' : 's' }}</span></div>
            </button>
          </div>

          <article v-if="selectedBounty" class="detail-panel">
            <div class="detail-head">
              <div><p class="eyebrow">Bounty #{{ selectedBounty.id }}</p><h2>{{ selectedBounty.title }}</h2></div>
              <span :class="statusClass(selectedBounty.status)">{{ selectedBounty.status }}</span>
            </div>
            <p class="description">{{ selectedBounty.description || 'No description supplied.' }}</p>
            <dl class="facts">
              <div><dt>Reward</dt><dd>{{ formatWei(selectedBounty.reward) }} GEN</dd></div>
              <div><dt>Poster</dt><dd><a :href="`${EXPLORER_URL}/address/${selectedBounty.poster}`" target="_blank" rel="noreferrer">{{ shortAddress(selectedBounty.poster) }}</a></dd></div>
              <div><dt>Submit by</dt><dd>{{ formatDate(selectedBounty.submission_deadline) }}</dd></div>
              <div><dt>Evaluate by</dt><dd>{{ formatDate(selectedBounty.evaluation_deadline) }}</dd></div>
              <div><dt>Challenge window</dt><dd>{{ disputeWindowLabel(selectedBounty) }}</dd></div>
              <div><dt>Appeal window</dt><dd>{{ appealWindowLabel(selectedBounty) }}</dd></div>
              <div><dt>Pass threshold</dt><dd>{{ selectedBounty.min_score_percent }}%</dd></div>
              <div><dt>Partial credit</dt><dd>{{ selectedBounty.partial_credit ? 'Enabled' : 'Disabled' }}</dd></div>
              <div><dt>Paused</dt><dd>{{ selectedBounty.paused ? 'Yes' : 'No' }}</dd></div>
              <div><dt>Escrow held</dt><dd>{{ formatWei(selectedBounty.escrow_balance) }} GEN</dd></div>
              <div><dt>Refund</dt><dd>{{ refundLabel(selectedBounty) }}</dd></div>
              <div><dt>Submissions</dt><dd>{{ selectedBounty.submission_count }}</dd></div>
            </dl>

            <div class="rubric">
              <p class="label">Weighted rubric · {{ selectedBounty.rubric_version }} · total weight {{ totalWeight(selectedBounty) }}</p>
              <ol><li v-for="criterion in rubricFor(selectedBounty)" :key="criterion.id"><strong>{{ criterion.id }}</strong><span class="mono">×{{ criterion.weight }} · {{ criterion.kind }}</span><span>{{ criterion.requirement }}</span></li></ol>
              <p class="digest mono">rubric sha256:{{ selectedBounty.rubric_sha256 }}</p>
            </div>

            <div class="rubric">
              <p class="label">Poster policy · {{ selectedBounty.policy_sha256?.slice(0, 16) }}…</p>
              <dl class="result-grid compact-grid">
                <div><dt>Challenge window</dt><dd>{{ selectedBounty.challenge_window_seconds }} s</dd></div>
                <div><dt>Appeal window</dt><dd>{{ selectedBounty.appeal_window_seconds }} s</dd></div>
                <div><dt>Minimum score</dt><dd>{{ selectedBounty.min_score_percent }}%</dd></div>
                <div><dt>Partial credit</dt><dd>{{ selectedBounty.partial_credit ? 'yes' : 'no' }}</dd></div>
              </dl>
            </div>

            <div class="detail-actions">
              <button v-if="hasBountyAction('pause')" class="button secondary" :disabled="Boolean(actionBusy)" @click="pauseBounty(selectedBounty)">Pause bounty</button>
              <button v-if="hasBountyAction('resume')" class="button secondary" :disabled="Boolean(actionBusy)" @click="resumeBounty(selectedBounty)">Resume bounty</button>
              <button v-if="hasBountyAction('cancel')" class="button danger" :disabled="Boolean(actionBusy)" @click="cancelBounty(selectedBounty)">Cancel and record refund</button>
              <button v-if="hasBountyAction('expire')" class="button secondary" :disabled="Boolean(actionBusy)" @click="expireBounty(selectedBounty)">Expire permissionlessly</button>
              <button v-if="hasBountyAction('withdraw_refund')" class="button primary" :disabled="Boolean(actionBusy)" @click="withdrawRefund(selectedBounty)">{{ actionBusy === 'withdraw-refund' ? 'Withdrawing…' : 'Withdraw refund' }}</button>
            </div>

            <form v-if="hasBountyAction('submit')" class="evidence-form" @submit.prevent="submitEvidence">
              <div><p class="label">Publish with your wallet claim tag</p><p class="hint">This tag is specific to the selected bounty, connected wallet, chain, and contract version. Put the exact token in every public source before submitting its URL.</p></div>
              <div v-if="!connected" class="claim-tag-callout"><strong>Connect the wallet that will submit.</strong><span>The contract derives a different tag for every creator address.</span><button type="button" class="button secondary" @click="connectWallet">Connect wallet</button></div>
              <div v-else class="claim-tag-callout">
                <span class="label">Required token</span>
                <div class="claim-tag-row"><code>{{ claimTagLoading ? 'Loading…' : claimTag || 'Unavailable' }}</code><button type="button" class="button secondary compact" :disabled="!claimTag" @click="copyClaimTag">Copy</button></div>
                <strong>Publish first, submit second.</strong>
                <span>On immutable or non-editable platforms, an omitted tag cannot be repaired in this version. Do not publish until this token is included; there is no post-publication or same-submission repair path.</span>
              </div>
              <div><p class="label">Supported publishing surfaces</p><p class="source-list">{{ supportedSourceLabels.join(' · ') || 'Loading contract allowlist…' }}</p><p class="hint">The allowlist constrains renderable sources; it is not proof of authorship or legal ownership.</p></div>
              <div v-for="(uri, index) in submitForm.sourceUris" :key="index" class="source-row">
                <label>Source {{ index + 1 }} HTTPS URI<input v-model="submitForm.sourceUris[index]" type="url" maxlength="512" required placeholder="https://github.com/…" /></label>
                <button type="button" class="remove-button" :disabled="submitForm.sourceUris.length <= 1" @click="removeSourceUri(index)">×</button>
              </div>
              <p v-if="submitUriError" class="field-error">{{ submitUriError }}</p>
              <button type="button" class="text-button" :disabled="submitForm.sourceUris.length >= 3" @click="addSourceUri">+ Add another source</button>
              <p class="hint">A submission may carry one to three sources. The contract commits every source digest into one bundle digest, and the validators must agree on every criterion.</p>
              <button class="button primary" :disabled="Boolean(actionBusy) || !claimTag || Boolean(submitUriError)">{{ actionBusy === 'submit' ? 'Rendering and submitting…' : 'Submit sources for consensus render' }}</button>
            </form>

            <div class="submissions">
              <div class="section-heading compact-heading"><div><p class="label">Submissions</p><p class="hint">Evaluation is permissionless. Inconclusive attempts can retry up to three times.</p></div><button class="text-button" @click="loadSubmissions(selectedBounty.id)">Refresh</button></div>
              <div v-if="submissionsLoading" class="empty-inline">Reading submissions, verdicts, quotes, and dispute rounds…</div>
              <div v-else-if="submissionsError" class="empty-inline">{{ submissionsError }}</div>
              <div v-else-if="!submissions.length" class="empty-inline">No submissions yet.</div>
              <template v-else>
              <article v-for="submission in submissions" :key="submission.id" class="submission-card">
                <div class="submission-head"><div><span class="mono">Submission #{{ submission.id }}</span><a :href="submission.evidence_uri" target="_blank" rel="noreferrer">Open evidence ↗</a></div><span :class="statusClass(submission.status)">{{ submission.status }}</span></div>
                <p class="digest mono">bundle sha256:{{ submission.bundle_digest }}</p>
                <p v-if="submission.claim_tag" class="digest mono">claim:{{ submission.claim_tag }} · {{ submission.claim_tag_version }}</p>

                <div v-if="verdictView(submission.id)" :class="['verdict', `verdict-${verdictView(submission.id)!.tone}`]">
                  <div class="verdict-head"><strong>{{ verdictView(submission.id)!.headline }}</strong><span class="mono">{{ submission.verdict_code || 'NOT EVALUATED' }}</span></div>
                  <p>{{ verdictView(submission.id)!.detail }}</p>
                  <ul v-if="verdictView(submission.id)!.criteria.length">
                    <li v-for="criterion in verdictView(submission.id)!.criteria" :key="criterion.id">
                      <span :class="criterion.met ? 'criterion met' : 'criterion unmet'">{{ criterion.met ? 'met' : 'not met' }}</span>
                      <strong>{{ criterion.id }}</strong>
                      <span class="mono">×{{ criterion.weight }} · {{ criterion.kind }} · credit {{ criterion.credit }}</span>
                      <span>{{ criterion.requirement }}</span>
                    </li>
                  </ul>
                </div>

                <dl class="result-grid">
                  <div><dt>Creator</dt><dd>{{ shortAddress(submission.creator) }}</dd></div>
                  <div><dt>Attempts</dt><dd>{{ submission.attempt_count }} / 3</dd></div>
                  <div><dt>Effective decision</dt><dd>{{ describeDecision(submission.decision, submission.score_percent) }}</dd></div>
                  <div><dt>Evaluation decision</dt><dd>{{ submission.evaluation_decision || '—' }}</dd></div>
                  <div><dt>Weighted score</dt><dd>{{ submission.score_percent }}%</dd></div>
                  <div><dt>Criteria bits</dt><dd class="mono">{{ submission.criteria_bits || '—' }}</dd></div>
                  <div><dt>Criteria credits</dt><dd class="mono">{{ submission.criteria_credits || '—' }}</dd></div>
                  <div><dt>Reason</dt><dd>{{ submission.reason_code || '—' }}</dd></div>
                  <div><dt>Reward</dt><dd>{{ rewardLabel(submission) }}</dd></div>
                  <div><dt>Payout quote</dt><dd>{{ quoteLabel(submission) }}</dd></div>
                  <div><dt>Evaluator</dt><dd class="mono">{{ submission.evaluator_version }}</dd></div>
                  <div><dt>Rubric version</dt><dd class="mono">{{ submission.rubric_version }}</dd></div>
                  <div><dt>Dispute ladder</dt><dd>{{ ladderState(submission) }}</dd></div>
                </dl>
                <p v-if="sourceStateLabel(submission)" class="field-error">{{ sourceStateLabel(submission) }}</p>
                <p v-if="settlementLabel(submission)" class="settlement-note">{{ settlementLabel(submission) }}</p>

                <div v-if="sources[submission.id]?.length" class="source-list-panel">
                  <p class="label">Committed source bundle · {{ sources[submission.id]!.length }} source{{ sources[submission.id]!.length === 1 ? '' : 's' }}</p>
                  <ul>
                    <li v-for="source in sources[submission.id]" :key="source.id">
                      <a :href="source.uri" target="_blank" rel="noreferrer">{{ source.uri }}</a>
                      <span class="mono">sha256:{{ source.sha256 }} · {{ source.char_count }} chars · tag {{ source.claim_tag_present ? 'present' : 'absent' }}</span>
                    </li>
                  </ul>
                </div>

                <div v-if="submission.status === 'APPROVED_PENDING' || submission.status === 'PARTIAL_PENDING'" class="pending-panel">
                  <dl class="result-grid compact-grid">
                    <div><dt>Approved at</dt><dd>{{ formatDate(submission.approved_at) }}</dd></div>
                    <div><dt>Challenge deadline</dt><dd>{{ formatDate(submission.challenge_deadline) }}</dd></div>
                    <div><dt>Local countdown</dt><dd>{{ formatCountdown(submission.challenge_deadline, nowSeconds) }}</dd></div>
                  </dl>
                  <p class="hint">Countdown is informational. The GenVM transaction timestamp is authoritative.</p>
                </div>

                <div v-if="disputesFor(submission).length" class="challenge-panel">
                  <p class="label">Dispute ladder · {{ disputesFor(submission).length }} round{{ disputesFor(submission).length === 1 ? '' : 's' }}</p>
                  <article v-for="dispute in disputesFor(submission)" :key="dispute.id" class="dispute-round">
                    <div class="submission-head"><div><p class="label">Round {{ dispute.round }} · {{ dispute.kind }} #{{ dispute.id }}</p><span :class="statusClass(dispute.status)">{{ dispute.status }}</span></div><a :href="dispute.evidence_uri" target="_blank" rel="noreferrer">Open evidence ↗</a></div>
                    <dl class="result-grid">
                      <div><dt>Initiator</dt><dd>{{ shortAddress(dispute.initiator) }}</dd></div>
                      <div><dt>Respondent</dt><dd>{{ shortAddress(dispute.respondent) }}</dd></div>
                      <div><dt>Reason</dt><dd>{{ disputeReasonLabel(dispute.reason_code) }}</dd></div>
                      <div><dt>Bond</dt><dd>{{ formatWei(dispute.bond || 0, 18) }} GEN</dd></div>
                      <div><dt>Evidence digest</dt><dd class="mono">{{ dispute.evidence_sha256 }}</dd></div>
                      <div><dt>Attempts</dt><dd>{{ dispute.attempt_count }} / 3</dd></div>
                      <div><dt>Review deadline</dt><dd>{{ formatDate(dispute.review_deadline || 0) }}</dd></div>
                      <div><dt>Proposed outcome</dt><dd>{{ dispute.proposed_outcome || 'NONE' }}</dd></div>
                      <div><dt>Final outcome</dt><dd>{{ dispute.status === 'OPEN' ? 'PENDING' : dispute.status }}</dd></div>
                      <div><dt>Verdict code</dt><dd class="mono">{{ dispute.verdict_code || '—' }}</dd></div>
                      <div><dt>Bond disposition</dt><dd>{{ bondDispositionLabel(dispute) }}</dd></div>
                    </dl>
                    <p v-if="dispute.proposed_error_class" class="feedback">{{ dispute.proposed_error_class }} review result</p>
                    <div class="submission-actions">
                      <button v-if="hasDisputeAction(dispute.id, 'review')" class="button secondary" :disabled="Boolean(actionBusy)" @click="reviewChallenge(dispute)">Review round</button>
                      <button v-if="hasDisputeAction(dispute.id, 'finalize')" class="button primary" :disabled="Boolean(actionBusy)" @click="finalizeChallenge(dispute)">Finalize round</button>
                      <button v-if="hasDisputeAction(dispute.id, 'timeout')" class="button secondary" :disabled="Boolean(actionBusy)" @click="timeoutChallenge(dispute)">Time out round</button>
                      <button v-if="hasDisputeAction(dispute.id, 'withdraw_bond')" class="button primary" :disabled="Boolean(actionBusy)" @click="withdrawBond(dispute)">Withdraw bond</button>
                    </div>
                  </article>
                </div>

                <div class="submission-actions">
                  <button v-if="hasSubmissionAction(submission.id, 'evaluate')" class="button secondary" :disabled="Boolean(actionBusy)" @click="evaluateSubmission(submission)">{{ actionBusy === `evaluate-${submission.id}` ? 'Evaluating…' : submission.status === 'INCONCLUSIVE' ? 'Retry evaluation' : 'Evaluate submission' }}</button>
                  <button v-if="hasSubmissionAction(submission.id, 'challenge')" class="button danger" :disabled="Boolean(actionBusy)" @click="openDisputeModal(submission, 1)">Challenge</button>
                  <button v-if="hasSubmissionAction(submission.id, 'appeal')" class="button danger" :disabled="Boolean(actionBusy)" @click="appealDispute(submission, latestDisputeFor(submission)?.id ?? 0)">Appeal round 1</button>
                  <button v-if="hasSubmissionAction(submission.id, 'escalate')" class="button danger" :disabled="Boolean(actionBusy)" @click="escalateDispute(submission, latestDisputeFor(submission)?.id ?? 0)">Escalate round 2</button>
                  <button v-if="hasSubmissionAction(submission.id, 'claim')" class="button primary" :disabled="Boolean(actionBusy)" @click="claimReward(submission)">{{ actionBusy === `claim-${submission.id}` ? 'Claiming…' : 'Claim reward' }}</button>
                  <button v-if="hasSubmissionAction(submission.id, 'withdraw_reward')" class="button primary" :disabled="Boolean(actionBusy)" @click="withdrawReward(submission)">{{ actionBusy === `withdraw-${submission.id}` ? 'Withdrawing…' : 'Withdraw reward' }}</button>
                </div>
              </article>
              </template>
            </div>
          </article>
          <div v-else class="detail-placeholder"><span>←</span><p>Select a bounty to inspect its weighted rubric, policy, submissions, dispute ladder, and settlement evidence.</p></div>
        </div>
      </section>

      <section v-else-if="activeView === 'post'" class="workspace narrow">
        <div class="section-heading"><div><p class="eyebrow">Fund a result</p><h2>Post a weighted bounty</h2></div></div>
        <form class="post-form" @submit.prevent="postBounty">
          <div class="form-grid">
            <label>Title<input v-model="postForm.title" required maxlength="120" placeholder="A precise, outcome-focused title" /></label>
            <label>Reward in GEN<input v-model="postForm.reward" required inputmode="decimal" placeholder="10.0" /></label>
          </div>
          <label>Description<textarea v-model="postForm.description" maxlength="1500" rows="4" placeholder="Context, audience, and delivery expectations"></textarea></label>
          <div class="form-grid">
            <label>Submission window (days)<input v-model="postForm.submissionDays" required type="number" min="0.0034722222" max="90" step="0.01" /></label>
            <label>Evaluation grace (days)<input v-model="postForm.evaluationDays" required type="number" min="0.0034722222" max="30" step="0.01" /></label>
            <label>Challenge window (hours)<input v-model="postForm.challengeWindowHours" required type="number" min="0.0833333333" max="48" step="0.25" /></label>
            <label>Appeal window (hours)<input v-model="postForm.appealWindowHours" required type="number" min="0.0833333333" max="48" step="0.25" /></label>
          </div>
          <div class="form-grid">
            <label>Pass threshold (% of weighted score)<input v-model="postForm.minScorePercent" required type="number" min="1" max="100" step="1" /></label>
            <label class="checkbox-label"><input v-model="postForm.partialCredit" type="checkbox" /> Pay partial credit for a partial score</label>
          </div>
          <p class="hint">The policy is committed with the rubric and cannot be changed afterwards. The contract accepts challenge and appeal windows from 5 minutes to 48 hours and a threshold from 1 to 100 percent.</p>
          <div class="rubric-builder">
            <div class="section-heading compact-heading"><div><p class="label">Weighted rubric</p><p class="hint">Each criterion carries a weight from 1 to 10 and a kind. Binary criteria are met or not met; partial criteria can earn partial credit.</p></div><button type="button" class="text-button" :disabled="postForm.criteria.length >= 8" @click="addCriterion">+ Add criterion</button></div>
            <div v-for="(criterion, index) in postForm.criteria" :key="index" class="criterion-row">
              <input v-model="criterion.id" required maxlength="32" pattern="[A-Za-z0-9_-]+" aria-label="Criterion id" />
              <textarea v-model="criterion.requirement" required maxlength="400" rows="2" :aria-label="`Criterion ${index + 1} requirement`"></textarea>
              <input v-model.number="criterion.weight" required type="number" min="1" max="10" step="1" aria-label="Criterion weight" />
              <select v-model="criterion.kind" aria-label="Criterion kind"><option value="BINARY">BINARY</option><option value="PARTIAL">PARTIAL</option></select>
              <button type="button" class="remove-button" :disabled="postForm.criteria.length === 1" @click="removeCriterion(index)">×</button>
            </div>
          </div>
          <div class="security-callout"><strong>Your wallet signs; this app never asks for or stores a private key.</strong><span>The escrow amount is parsed as an exact 18-decimal integer. Contract validation remains authoritative.</span></div>
          <button class="button primary large" :disabled="Boolean(actionBusy)">{{ actionBusy === 'post' ? 'Posting…' : 'Post bounty and escrow reward' }}</button>
          <p v-if="walletError" class="field-error">{{ walletError }}</p>
        </form>
      </section>

      <section v-else-if="activeView === 'registry'" class="workspace">
        <div class="section-heading"><div><p class="eyebrow">Cross-contract index</p><h2>Registry</h2><p class="section-copy">The registry reads the bounty contract at finalized state and keeps caller-keyed subscriptions. It never holds funds.</p></div><button class="button secondary" @click="loadRegistry">Refresh</button></div>
        <div v-if="!registryConfigured" class="empty-card"><h3>Registry address required</h3><p>Set <code>VITE_REGISTRY_ADDRESS</code> to the deployed registry contract.</p></div>
        <p v-else-if="registryError" class="field-error">{{ registryError }}</p>
        <template v-else>
          <dl v-if="registryConfig" class="facts">
            <div><dt>Registry version</dt><dd class="mono">{{ registryConfig.registry_version }}</dd></div>
            <div><dt>Owner</dt><dd class="mono">{{ registryConfig.owner }}</dd></div>
            <div><dt>Source contract</dt><dd class="mono"><a :href="`${EXPLORER_URL}/address/${registryConfig.source_contract}`" target="_blank" rel="noreferrer">{{ registryConfig.source_contract }}</a></dd></div>
            <div><dt>Configured at</dt><dd>{{ formatDate(registryConfig.configured_at) }}</dd></div>
            <div><dt>Subscriptions</dt><dd>{{ registryConfig.subscription_count }}</dd></div>
          </dl>
          <div class="registry-panel">
            <div class="form-grid">
              <label>Bounty id<input v-model="registryForm.bountyId" inputmode="numeric" placeholder="0" /></label>
              <label>Note<input v-model="registryForm.note" maxlength="140" placeholder="optional note" /></label>
            </div>
            <div class="submission-actions">
              <button class="button secondary" :disabled="Boolean(actionBusy)" @click="resolveRegistryBounty">Resolve bounty</button>
              <button v-if="registryActionSet.includes('subscribe')" class="button primary" :disabled="Boolean(actionBusy)" @click="subscribeToBounty">Subscribe</button>
              <button v-if="registryActionSet.includes('cancel_subscription')" class="button secondary" :disabled="Boolean(actionBusy)" @click="cancelSubscription">Cancel subscription</button>
            </div>
          </div>
          <div v-if="registryResolution" class="verdict verdict-neutral">
            <div class="verdict-head"><strong>Resolved bounty #{{ registryResolution.bounty_id }}</strong><span class="mono">{{ registryResolution.source_status }}</span></div>
            <p v-if="registryResolution.source_detail" class="field-error">{{ registryResolution.source_detail }}</p>
            <dl class="result-grid">
              <div><dt>Title</dt><dd>{{ registryResolution.title || '—' }}</dd></div>
              <div><dt>Status</dt><dd>{{ registryResolution.status || '—' }}</dd></div>
              <div><dt>Reward</dt><dd>{{ formatWei(registryResolution.reward) }} GEN</dd></div>
              <div><dt>Submissions</dt><dd>{{ registryResolution.submission_count }}</dd></div>
              <div><dt>Threshold</dt><dd>{{ registryResolution.min_score_percent }}%</dd></div>
              <div><dt>Partial credit</dt><dd>{{ registryResolution.partial_credit ? 'yes' : 'no' }}</dd></div>
            </dl>
          </div>
          <div class="submissions">
            <p class="label">Subscriptions</p>
            <div v-if="!registrySubscriptions.length" class="empty-inline">No subscriptions recorded yet.</div>
            <table v-else class="data-table">
              <thead><tr><th>Id</th><th>Subscriber</th><th>Bounty</th><th>Note</th><th>Active</th><th>Created</th></tr></thead>
              <tbody><tr v-for="subscription in registrySubscriptions" :key="subscription.id"><td class="mono">{{ subscription.id }}</td><td class="mono">{{ shortAddress(subscription.subscriber) }}</td><td class="mono">#{{ subscription.bounty_id }}</td><td>{{ subscription.note || '—' }}</td><td>{{ subscription.active ? 'yes' : 'no' }}</td><td>{{ formatDate(subscription.created_at) }}</td></tr></tbody>
            </table>
          </div>
        </template>
      </section>

      <section v-else-if="activeView === 'reputation'" class="workspace">
        <div class="section-heading"><div><p class="eyebrow">On-chain behaviour</p><h2>Reputation</h2></div><button class="button secondary" @click="openReputation">Refresh</button></div>
        <p v-if="reputationError" class="field-error">{{ reputationError }}</p>
        <div v-if="ownReputation" class="verdict verdict-neutral">
          <div class="verdict-head"><strong>{{ shortAddress(ownReputation.account) }}</strong><span class="mono">{{ ownReputation.tier }} · score {{ ownReputation.score }}</span></div>
          <dl class="result-grid">
            <div><dt>Approved</dt><dd>{{ ownReputation.approved_count }}</dd></div>
            <div><dt>Partial</dt><dd>{{ ownReputation.partial_count }}</dd></div>
            <div><dt>Rejected</dt><dd>{{ ownReputation.rejected_count }}</dd></div>
            <div><dt>Disputes opened</dt><dd>{{ ownReputation.disputes_opened }}</dd></div>
            <div><dt>Disputes upheld</dt><dd>{{ ownReputation.disputes_upheld }}</dd></div>
            <div><dt>Disputes lost</dt><dd>{{ ownReputation.disputes_lost }}</dd></div>
            <div><dt>Bounties posted</dt><dd>{{ ownReputation.bounties_posted }}</dd></div>
            <div><dt>Updated</dt><dd>{{ formatDate(ownReputation.updated_at) }}</dd></div>
          </dl>
        </div>
        <div class="submissions">
          <p class="label">Reputation ledger</p>
          <div v-if="!reputationLedger.length" class="empty-inline">No reputation records yet.</div>
          <table v-else class="data-table">
            <thead><tr><th>Account</th><th>Tier</th><th>Score</th><th>Approved</th><th>Partial</th><th>Rejected</th><th>Opened</th><th>Upheld</th><th>Lost</th></tr></thead>
            <tbody><tr v-for="entry in reputationLedger" :key="entry.account"><td class="mono">{{ shortAddress(entry.account) }}</td><td>{{ entry.tier }}</td><td class="mono">{{ entry.score }}</td><td class="mono">{{ entry.approved_count }}</td><td class="mono">{{ entry.partial_count }}</td><td class="mono">{{ entry.rejected_count }}</td><td class="mono">{{ entry.disputes_opened }}</td><td class="mono">{{ entry.disputes_upheld }}</td><td class="mono">{{ entry.disputes_lost }}</td></tr></tbody>
          </table>
        </div>
      </section>

      <section v-else-if="activeView === 'activity'" class="workspace">
        <div class="section-heading"><div><p class="eyebrow">Wallet-scoped view</p><h2>My activity</h2></div><button v-if="!connected" class="button primary" @click="connectWallet">Connect wallet</button></div>
        <div v-if="!connected" class="empty-card"><h3>No account connected</h3><p>Connect an injected wallet to filter public submissions by creator. No secret keys enter this application.</p></div>
        <div v-else-if="actionBusy === 'activity'" class="empty-card"><h3>Loading paginated activity…</h3><p>Reading the bounded creator index without scanning the marketplace.</p></div>
        <div v-else-if="!mySubmissions.length" class="empty-card"><h3>No submissions for {{ shortAddress(walletAddress) }}</h3><p>This address has no submissions in the currently loaded v3 bounties.</p></div>
        <div v-else class="activity-grid">
          <article v-for="submission in mySubmissions" :key="submission.id" class="submission-card">
            <div class="submission-head"><button class="text-button" type="button" @click="openSubmissionBounty(submission)">Bounty #{{ submission.bounty_id }} · Submission #{{ submission.id }}</button><span :class="statusClass(submission.status)">{{ submission.status }}</span></div>
            <a :href="submission.evidence_uri" target="_blank" rel="noreferrer">{{ submission.evidence_uri }}</a>
            <p class="feedback">{{ verdictView(submission.id)?.headline ?? 'Not evaluated yet.' }}</p>
            <p v-if="verdictView(submission.id)" class="feedback">{{ verdictView(submission.id)?.detail }}</p>
            <div v-if="submission.status === 'APPROVED_PENDING' || submission.status === 'PARTIAL_PENDING'" class="pending-panel">
              <dl class="result-grid compact-grid">
                <div><dt>Challenge deadline</dt><dd>{{ formatDate(submission.challenge_deadline) }}</dd></div>
                <div><dt>Local countdown</dt><dd>{{ formatCountdown(submission.challenge_deadline, nowSeconds) }}</dd></div>
                <div><dt>Disputes</dt><dd>{{ disputesFor(submission).length ? `${disputesFor(submission).length} round(s)` : 'None recorded' }}</dd></div>
              </dl>
              <p class="hint">Countdown is informational. Open the bounty for challenge, appeal, escalation, and claim actions.</p>
            </div>
            <button class="button secondary compact" type="button" @click="openSubmissionBounty(submission)">Open bounty actions</button>
          </article>
        </div>
      </section>

      <section v-else class="workspace">
        <div class="section-heading"><div><p class="eyebrow">Local transaction evidence</p><h2>Acceptance is not finality</h2><p class="section-copy">Only transaction identifiers and observed lifecycle states are persisted here. This list contains no wallet secrets and does not prove a recipient balance delta.</p></div><button class="button secondary" :disabled="actionBusy === 'sync'" @click="syncTransactions">{{ actionBusy === 'sync' ? 'Syncing…' : 'Sync statuses' }}</button></div>
        <div v-if="!transactions.length" class="empty-card"><h3>No transaction evidence yet</h3><p>Transactions submitted through this browser will survive reload and progress from submitted to accepted to finalized.</p></div>
        <div v-else class="transaction-list">
          <article v-for="entry in transactions" :key="entry.hash" class="transaction-card">
            <div><span :class="statusClass(entry.phase)">{{ entry.phase }}</span><strong>{{ entry.label }}</strong><small>{{ new Date(entry.submittedAt).toLocaleString() }}</small></div>
            <div><a :href="`${EXPLORER_URL}/tx/${entry.hash}`" target="_blank" rel="noreferrer" class="mono">{{ shortAddress(entry.hash) }} ↗</a><span v-if="entry.statusName">status: {{ entry.statusName }}</span><span v-if="entry.resultName">consensus: {{ entry.resultName }}</span><span v-if="entry.executionResultName">execution: {{ entry.executionResultName }}</span><small v-if="entry.failureReason">{{ entry.failureReason }}</small><small v-if="entry.error">Observation error: {{ entry.error }}</small></div>
          </article>
        </div>
        <div class="finality-guide">
          <div><span class="phase-dot submitted"></span><strong>Submitted</strong><p>The consensus transaction id exists. No verdict is claimed.</p></div>
          <div><span class="phase-dot accepted"></span><strong>Accepted</strong><p>A majority agreed and execution returned successfully, but an appeal/finalization window may remain.</p></div>
          <div><span class="phase-dot finalized"></span><strong>Finalized successfully</strong><p>Final status, majority agreement, and successful execution are all present. Verify recipient balance separately before claiming payment confirmation.</p></div>
        </div>
      </section>
    </main>

    <div v-if="disputeTarget" class="modal-backdrop" @click.self="closeDisputeModal">
      <section class="modal" role="dialog" aria-modal="true" aria-labelledby="dispute-title">
        <div class="section-heading compact-heading">
          <div><p class="eyebrow">Dispute round {{ disputeRound }}</p><h2 id="dispute-title">{{ disputeRound === 1 ? 'Challenge' : disputeRound === 2 ? 'Appeal' : 'Escalate' }} submission #{{ disputeTarget.id }}</h2></div>
          <button class="text-button" type="button" @click="closeDisputeModal">Close</button>
        </div>
        <p class="section-copy">The evidence is reviewed by a second consensus round. A review proposes an outcome; deterministic finalization handles the bond and the submission state. Upholding a round flips the effective decision; dismissing it preserves the previous outcome.</p>
        <label>Reason
          <select v-model="disputeForm.reasonCode">
            <option v-for="reason in disputeReasonOptions(disputeRound)" :key="reason.value" :value="reason.value">{{ reason.label }}</option>
          </select>
        </label>
        <label>HTTPS evidence URI<input v-model="disputeForm.evidenceUri" type="url" maxlength="512" placeholder="https://gist.github.com/…" /></label>
        <p v-if="disputeForm.evidenceUri && validateSourceUri(disputeForm.evidenceUri, allowedSources)" class="field-error">{{ validateSourceUri(disputeForm.evidenceUri, allowedSources) }}</p>
        <div class="bond-callout"><strong>Exact bond: {{ formatWei(disputeBond, 18) }} GEN</strong><span>Round 1 routes the bond to the submission creator when the challenge is dismissed. An upheld round pays the initiator. A timed-out round returns the bond to the initiator. The contract requires exact payment.</span></div>
        <label class="checkbox-label"><input v-model="disputeForm.confirmed" type="checkbox" /> I understand the bond routing and confirm this evidence is submitted in good faith.</label>
        <div class="modal-actions"><button class="button secondary" type="button" @click="closeDisputeModal">Cancel</button><button class="button primary" type="button" :disabled="Boolean(actionBusy) || !disputeForm.confirmed || !disputeForm.evidenceUri || Boolean(validateSourceUri(disputeForm.evidenceUri, allowedSources))" @click="submitChallenge">Submit dispute round</button></div>
      </section>
    </div>

    <footer>
      <div><strong>ContentBounty v3.0</strong><span>{{ NETWORK_LABEL }} ({{ NETWORK_SELECTOR }}) · {{ RPC_URL }}</span></div>
      <div><a v-if="contractConfigured" :href="`${EXPLORER_URL}/address/${CONTRACT_ADDRESS}`" target="_blank" rel="noreferrer">Bounty {{ shortAddress(CONTRACT_ADDRESS) }} ↗</a><span v-else>bounty contract not configured</span><a v-if="registryConfigured" :href="`${EXPLORER_URL}/address/${REGISTRY_ADDRESS}`" target="_blank" rel="noreferrer">Registry ↗</a><span>External signer only</span></div>
    </footer>
  </div>
</template>
