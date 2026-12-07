# ContentBounty on-chain protocol reference (v3.0)

**Scope.** This document is the on-chain protocol reference for the two
contracts in this repository:

* `contracts/content_bounty.py` — header marker `# v3.0.0`, class
  `ContentBounty(gl.Contract)`. It holds every fund and every lifecycle
  record, and it is the only contract that can move value.
* `contracts/content_registry.py` — header marker `# v1.1.0`, class
  `ContentRegistry(gl.Contract)`. It is a read-only index over one bounty
  contract, plus per-caller subscription records. It holds no value, emits no
  events and has no nondeterministic entry point.

Every signature, constant and numeric bound quoted below is taken from those
two files as they stand in this repository. The document describes what the
code does; it makes no claim about a deployment's state, a live run's
outcome, or the value of GEN on any network. Studionet state is temporary
and its GEN is faucet-simulated.

---

## 1. Conventions and types

| Annotation | Meaning |
|---|---|
| `u256` | Unsigned 256-bit integer. In the JavaScript SDK these arrive as `bigint`. |
| `str` | UTF-8 string. |
| `bool` | Boolean. |
| `Address` | 20-byte account address. |
| `list` | Homogeneous array (`list` of `str` for `source_uris`). |
| `dict` | A returned object with named keys. |

Two decorator families mark the public surface:

* `@gl.public.write` — a state transition. No value moves.
* `@gl.public.write.payable` — a state transition that **accepts native
  value** with the call.
* `@gl.public.view` — a read-only call. It never mutates state and never
  moves value.

**No public write on the bounty contract takes an `Address` argument.**
Every recipient is taken from state that the contract itself recorded, and
every authorisation is checked against `gl.message.sender_address`. The
registry has exactly one `Address`-taking write, `set_source_contract`; it is
owner-only and set-once, and it writes configuration, not a payment or a
per-user record.

Two limits apply to the whole bounty surface and are worth stating up front:

* `MAX_OPEN_DISPUTES = 8` — the contract refuses to open a new dispute round
  while eight disputes are open.
* `MIN_DISPUTE_BOND = 100_000_000_000_000` wei — the floor for every round's
  bond.

---

## 2. Deadlines and the clock

**All deadlines come from the consensus transaction timestamp, never from a
caller's clock.** Both contracts implement the same `_now()` helper:

```python
raw_datetime = gl.message_raw["datetime"]
```

The value is parsed as an ISO-8601 timestamp, required to carry a timezone,
converted to UTC and reduced to whole seconds since the Unix epoch. A
malformed or timezone-less timestamp raises `gl.vm.UserError("Invalid
transaction datetime")`. There is no `block.timestamp`, no `now()` call and
no caller-supplied time anywhere in either contract.

The bounty contract's deadline fields are:

| Field | Set where | Formula |
|---|---|---|
| `Bounty.created_at` | `post_bounty` | `_now()` at posting |
| `Bounty.submission_deadline` | `post_bounty` | `created_at + submission_window_seconds` |
| `Bounty.evaluation_deadline` | `post_bounty` | `created_at + submission_window_seconds + evaluation_grace_seconds` |
| `Submission.approved_at` | `evaluate_submission` | `_now()` at the approval |
| `Submission.challenge_deadline` | `evaluate_submission` | `approved_at + Bounty.challenge_window_seconds`; set to `now` when an upheld round restores an approval |
| `Dispute.created_at` | dispute filing | `_now()` at filing |
| `Dispute.review_deadline` | dispute filing | `created_at + DISPUTE_REVIEW_TIMEOUT_SECONDS` |
| `Dispute.finalized_at` | `finalize_dispute`, `timeout_dispute` | `_now()` at finalisation |
| `Bounty.appeal_window_seconds` | `post_bounty` | poster-declared, copied from the canonical policy; it is a window, not a deadline |
| `Bounty.challenge_window_seconds` | `post_bounty` | poster-declared, copied from the canonical policy; it is a window, not a deadline |

The appeal window is always measured from the previous round's
`finalized_at`, never from wall-clock time and never from the previous
round's `created_at`.

Bounds on the poster-declared and caller-declared windows:

| Constant | Value | Meaning |
|---|---|---|
| `MIN_SUBMISSION_WINDOW_SECONDS` | `300` | Shortest submission window |
| `MAX_SUBMISSION_WINDOW_SECONDS` | `90 * 24 * 60 * 60` (7 776 000) | Longest submission window |
| `MIN_EVALUATION_GRACE_SECONDS` | `300` | Shortest evaluation grace |
| `MAX_EVALUATION_GRACE_SECONDS` | `30 * 24 * 60 * 60` (2 592 000) | Longest evaluation grace |
| `MIN_CHALLENGE_WINDOW_SECONDS` | `300` | Shortest challenge window |
| `MAX_CHALLENGE_WINDOW_SECONDS` | `172800` | Longest challenge window |
| `MIN_APPEAL_WINDOW_SECONDS` | `300` | Shortest appeal window |
| `MAX_APPEAL_WINDOW_SECONDS` | `172800` | Longest appeal window |
| `DISPUTE_REVIEW_TIMEOUT_SECONDS` | `172800` | Time allowed to review one dispute round |
| `MAX_EVALUATION_ATTEMPTS` | `3` | Evaluation attempts per submission |
| `MAX_DISPUTE_ATTEMPTS` | `3` | Review attempts per dispute round |
| `MAX_SUBMISSIONS_PER_BOUNTY` | `64` | Submissions accepted per bounty |
| `MAX_EVIDENCE_SOURCES` | `3` | Sources per submission |
| `MAX_OPEN_DISPUTES` | `8` | Concurrent open disputes |
| `MAX_CRITERIA` | `8` | Criteria per rubric |
| `MIN_CRITERION_WEIGHT` / `MAX_CRITERION_WEIGHT` | `1` / `10` | Criterion weight range |
| `MAX_EVIDENCE_CHARS` | `16_000` | Characters per rendered source |
| `MAX_BUNDLE_CHARS` | `24_000` | Characters per rendered bundle |
| `MAX_TITLE_LENGTH` | `120` | Bounty title length |
| `MAX_DESCRIPTION_LENGTH` | `1_500` | Bounty description length |
| `MAX_RUBRIC_JSON_LENGTH` | `6_000` | Rubric JSON length |
| `MAX_POLICY_JSON_LENGTH` | `1_000` | Policy JSON length |
| `MAX_CRITERION_ID_LENGTH` | `32` | Criterion id length |
| `MAX_REQUIREMENT_LENGTH` | `400` | Criterion requirement length |
| `MAX_EVIDENCE_URI_LENGTH` | `512` | Evidence URI length |

---

## 3. Bounty contract — write methods

Seventeen write methods. Four are payable.

### 3.1 `post_bounty`

```python
@gl.public.write.payable
def post_bounty(
    self,
    title: str,
    description: str,
    rubric_json: str,
    policy_json: str,
    submission_window_seconds: u256,
    evaluation_grace_seconds: u256,
) -> u256
```

**Purpose.** Creates a bounty, escrows the reward and commits the rubric and
the policy.

**Authorisation.** Any account may post. The poster is
`gl.message.sender_address`.

**Preconditions.**

* `0 < len(title.strip()) <= 120`; `len(description.strip()) <= 1_500`.
* `gl.message.value > 0` — the reward must be greater than zero. The reward
  is `gl.message.value`.
* `submission_window_seconds` in `[300, 7 776 000]`;
  `evaluation_grace_seconds` in `[300, 2 592 000]`.
* `rubric_json` is at most `6_000` characters and parses as a JSON **array** of
  `1..8` objects. Each criterion
  needs `id` (string, unique, alphanumeric/hyphen/underscore, ≤ 32 chars),
  `requirement` (string, `1..400` chars), `weight` (integer, `1..10`) and
  `kind` (`"BINARY"` or `"PARTIAL"`). The contract canonicalises the rubric
  to `id, kind, requirement, weight` sorted by key, so the digest covers
  every payout-controlling input.
* `policy_json` parses as a JSON **object** with exactly the four keys
  `challenge_window_seconds`, `appeal_window_seconds`, `min_score_percent`
  and `partial_credit`, no more and no fewer. The two windows must be in
  `[300, 172800]`, `min_score_percent` in `[1, 100]`, `partial_credit` a
  boolean.

**State written.** A `Bounty` record with `status = "OPEN"`,
`paused = false`, `rubric_sha256` and `policy_sha256` (SHA-256 over the
canonical forms), `rubric_version = "content-bounty-rubric-v3"`,
`reward = gl.message.value`, `escrow_balance = gl.message.value`,
`refund_amount = 0`, `refund_status = ""`. The poster's reputation counter
`bounties_posted` is incremented.

**Payout effect.** Value is **received**, not sent. The reward is escrowed
and later released through `withdraw_reward` or `withdraw_refund`.

**Returns.** The new `bounty_id`.

---

### 3.2 `pause_bounty`

```python
@gl.public.write
def pause_bounty(self, bounty_id: u256) -> None
```

**Purpose.** Stops new submissions and evaluations on a bounty without
touching the escrow.

**Authorisation.** Poster only: `bounty.poster == gl.message.sender_address`.

**Preconditions.** The bounty exists; `status` is `OPEN` or `LOCKED`; it is
not already paused; it has no winner and no provisional winner; and no
submission of that bounty has an active dispute.

**State written.** `paused = true`.

**Payout effect.** None.

---

### 3.3 `resume_bounty`

```python
@gl.public.write
def resume_bounty(self, bounty_id: u256) -> None
```

**Purpose.** Reverses `pause_bounty`.

**Authorisation.** Poster only.

**Preconditions.** The bounty exists; it **is** paused; `status` is `OPEN` or
`LOCKED`.

**State written.** `paused = false`.

**Payout effect.** None.

---

### 3.4 `submit_content`

```python
@gl.public.write
def submit_content(self, bounty_id: u256, source_uris: list) -> u256
```

**Purpose.** Commits a creator's public evidence bundle to a bounty.

**Authorisation.** Any account may submit, one submission per creator per
bounty. The creator is `gl.message.sender_address`.

**Preconditions.**

* The bounty exists; `status` is `OPEN` or `LOCKED`; it is not paused;
  `_now() <= submission_deadline`.
* `bounty.submission_count < 64`.
* `source_uris` is a list of `1..3` strings. Every URI must be validated by
  `_validate_evidence_uri`: HTTPS only, no whitespace, no fragment, no
  credentials in the authority, lowercase host, canonical port, no ambiguous
  host, and the host must be in `ALLOWED_SOURCE_HOSTS` — `github.com`,
  `raw.githubusercontent.com`, `gist.github.com`, `mirror.xyz`, `hackmd.io`,
  `medium.com`, `substack.com` — or a non-empty subdomain of `substack.com`.
  Duplicate URIs are rejected.
* The creator has not already submitted to this bounty, and the resulting
  bundle digest has not already been submitted to this bounty.

**Nondeterminism.** The sources are rendered, hashed and claim-tag checked
inside `gl.vm.run_nondet_unsafe(leader_fn, validator_fn)`. The validator
re-runs the whole commitment and compares `ok`, `reason_code`,
`bundle_digest`, `total_chars`, `claim_tag_present`, `failed_index` and, per
source, `sha256`, `char_count` and `claim_tag_present`.

**Preconditions after consensus.** The commitment must be `ok` and its reason
must not be `CLAIM_TAG_MISSING` — a source without the creator's claim tag
fails the transaction. Other failure reasons (`FETCH_FAILED`,
`EMPTY_EVIDENCE`, `EVIDENCE_TOO_LARGE`, `BUNDLE_TOO_LARGE`) fail the
transaction too, because no submission is written for an invalid bundle.

**State written.** A `Submission` record with `status = "PENDING"`,
`attempt_count = 0`, `decision = ""`, `evaluation_decision = ""`,
`criteria_bits = ""`, `criteria_credits = ""`, `score_percent = 0`,
`reason_code = ""`, `verdict_code = ""`, `reward_claimed = false`,
`reward_status = ""`, `active_dispute_id = 0`, `latest_dispute_id = 0`,
`dispute_round_count = 0`, plus `rubric_sha256`, `rubric_version`,
`evaluator_version = "content-bounty-evaluator-v3.0-weighted-credits"`,
`claim_tag` and `claim_tag_version = "v1"`. One `EvidenceSource` record per
URI with its `sha256`, `char_count` and `claim_tag_present`. The bounty moves
to `status = "LOCKED"` and its `submission_count` is incremented.

**Payout effect.** None.

**Returns.** The new `submission_id`.

---

### 3.5 `evaluate_submission`

```python
@gl.public.write
def evaluate_submission(self, submission_id: u256) -> dict
```

**Purpose.** Runs the rubric evaluation over a submission's committed
sources and records the deterministic verdict.

**Authorisation.** Permissionless — any account may call it. This is
deliberate: the poster cannot suppress a candidate.

**Preconditions.**

* The submission exists; `status` is `PENDING` or `INCONCLUSIVE`;
  `attempt_count < 3`.
* The bounty exists; `status` is `OPEN` or `LOCKED`; it is not paused;
  `_now() <= evaluation_deadline`.
* The bounty has no provisional winner other than this submission.

**Nondeterminism.** The sources are re-rendered, hashed and checked against
the committed per-source hashes and the committed `bundle_digest`; the
extraction and judgment models then produce per-criterion `credit` and
`support_count`. The whole evaluation runs inside
`gl.vm.run_nondet_unsafe(leader_fn, validator_fn)`, and the validator
re-runs it and compares `decision`, `criteria_bits`, `criteria_credits`,
`support_counts`, `score_percent`, `evidence_hash`, `source_hashes`,
`reason_code`, `claim_tag_present` and `sources_disagree`.

**Deterministic derivation.** The contract recomputes the score as
`sum(weight * credit) // sum(weight)`, derives the decision from
`score_percent`, `min_score_percent` and `partial_credit` (`>= min` →
`APPROVE`; `> 0` and partial credit enabled → `PARTIAL`; otherwise
`REJECT`), derives the reason code from the decision and score, and maps the
result to a closed-set `verdict_code`. A result whose stated values do not
match the recomputation is rejected as `Invalid consensus result`.

**State written.** `attempt_count` is incremented; `evaluated_at`,
`decision`, `evaluation_decision`, `criteria_bits`, `criteria_credits`,
`score_percent`, `reason_code` and `verdict_code` are set. On `APPROVE` the
status becomes `APPROVED_PENDING`; on `PARTIAL` it becomes
`PARTIAL_PENDING`; in both cases `approved_at` is set,
`challenge_deadline = approved_at + bounty.challenge_window_seconds`, the
bounty becomes `LOCKED` and the submission becomes the provisional winner.
On `REJECT` the status becomes `REJECTED` and the creator's `rejected_count`
is incremented. On `INCONCLUSIVE` the status becomes `INCONCLUSIVE`, which
stays retryable.

**Payout effect.** None. The reward is not recorded here.

**Returns.** The evaluation result: `decision`, `criteria_bits`,
`criteria_credits`, `support_counts`, `score_percent`, `evidence_hash`,
`source_hashes`, `reason_code`, `claim_tag_present`, `sources_disagree`.

---

### 3.6 `challenge_submission` (round 1)

```python
@gl.public.write.payable
def challenge_submission(self, submission_id: u256, reason_code: str, evidence_uri: str) -> u256
```

**Purpose.** Opens the first dispute round against an approved submission.

**Authorisation.** Any account **except the submission's creator**
(`submission.creator != gl.message.sender_address`).

**Preconditions.**

* The submission exists and its `status` is `APPROVED_PENDING` or
  `PARTIAL_PENDING`; it has no active dispute; `_now() < challenge_deadline`.
* The bounty is not paused.
* `reason_code` is one of `CHALLENGE_REASON_CODES`: `NO_SOURCE_CONTROL`,
  `AUTHORSHIP_DISPUTE`, `RIGHTS_OR_PLAGIARISM`, `FALSE_OR_MISLEADING_CLAIM`,
  `SOURCE_TAMPERED`, `RUBRIC_EVALUATION_ERROR`. The code is validated by
  membership in that closed set, not by length.
* `gl.message.value == bond`, where the round-1 bond is
  `max(reward * 500 // 10_000, MIN_DISPUTE_BOND)` — five percent of the
  bounty reward, floored at 100 000 000 000 000 wei.
* Fewer than `MAX_OPEN_DISPUTES` disputes are open.
* `evidence_uri` passes the same URI validation as a submission source.

**Nondeterminism.** The dispute statement is rendered and hashed inside
`gl.vm.run_nondet_unsafe`; the validator re-runs it and compares `ok`,
`evidence_hash`, `char_count`, `reason_code` and `claim_tag_present`. The
statement needs no claim tag.

**State written.** A `Dispute` record with `round = 1`,
`kind = "CHALLENGE"`, `status = "OPEN"`, `initiator` the caller,
`respondent` the creator, `prior_outcome` the effective outcome of the
current decision (`APPROVED`, `REJECTED` or `INCONCLUSIVE`),
`review_deadline = created_at + 172800`, `attempt_count = 0`,
`proposed_outcome = ""`, `bond_status = "ESCROWED"`, `bond_released = false`.
The submission's `active_dispute_id`, `latest_dispute_id` and
`dispute_round_count` are set, and the initiator's `disputes_opened` counter
is incremented. A fingerprint over `(submission_id, round, reason_code,
evidence_hash)` prevents the same round from being filed twice.

**Payout effect.** Value is **received** as the bond. The bond is released
later by `withdraw_bond`, to the recorded recipient only.

**Returns.** The new `dispute_id` (1-based).

---

### 3.7 `appeal_dispute` (round 2)

```python
@gl.public.write.payable
def appeal_dispute(self, prior_dispute_id: u256, reason_code: str, evidence_uri: str) -> u256
```

**Purpose.** Opens the second dispute round against a finalised round-1
challenge.

**Authorisation.** Only the party entitled to continue
(`_may_open_next_round`): the **loser** of the previous round, or its
**initiator** if the previous round timed out.

**Preconditions.**

* `prior_dispute_id` exists and its `round` is `1`.
* The previous round is final: `status` is `UPHELD`, `DISMISSED` or
  `TIMED_OUT`.
* `_now() <= prior.finalized_at + bounty.appeal_window_seconds`.
* The submission's `status` is `APPROVED_PENDING`, `PARTIAL_PENDING` or
  `REJECTED`, and it has no active dispute.
* The bounty is not paused; `reason_code` is one of `APPEAL_REASON_CODES`:
  `PROCEDURAL_ERROR`, `EVIDENCE_MISREAD`, `BOND_MISROUTED`,
  `VERDICT_INCONSISTENT`, `SOURCE_TAMPERED`.
* `gl.message.value == bond`, where the round-2 bond is
  `max(reward * 1000 // 10_000, MIN_DISPUTE_BOND)` — ten percent of the
  bounty reward, floored at the same minimum.

**State written.** As for round 1, with `round = 2`, `kind = "APPEAL"`, the
respondent being the other party of the previous round and `prior_outcome`
being the previous round's status.

**Payout effect.** Value is received as the bond.

**Returns.** The new `dispute_id`.

---

### 3.8 `escalate_dispute` (round 3)

```python
@gl.public.write.payable
def escalate_dispute(self, prior_dispute_id: u256, reason_code: str, evidence_uri: str) -> u256
```

**Purpose.** Opens the third and final dispute round against a finalised
round-2 appeal.

**Authorisation.** Only the party entitled to continue: the loser of round 2,
or its initiator if round 2 timed out.

**Preconditions.** As for `appeal_dispute`, except that `prior_dispute_id`
must refer to a round-`2` dispute. The round-3 bond is
`max(reward * 2000 // 10_000, MIN_DISPUTE_BOND)` — twenty percent of the
bounty reward, floored at the same minimum.

**State written.** As for the other rounds, with `round = 3`,
`kind = "ESCALATION"`.

**Payout effect.** Value is received as the bond.

**Returns.** The new `dispute_id`.

---

### 3.9 `review_dispute`

```python
@gl.public.write
def review_dispute(self, dispute_id: u256) -> dict
```

**Purpose.** Adjudicates one open dispute round.

**Authorisation.** Permissionless — any account may call it. The reviewer
is not a role.

**Preconditions.** The dispute exists; `status == "OPEN"`;
`_now() < review_deadline`; `attempt_count < 3`; and `proposed_outcome` is
still `""` or `"INCONCLUSIVE"` — once a final proposal exists the round can
no longer be reviewed.

**Nondeterminism.** Both evidence bundles are re-verified — the submission's
sources and the initiator's statement — and their hashes are compared with
the committed ones; a changed source yields the `DIGEST_MISMATCH` error
class. The extraction and judgment models then produce the round's outcome.
The whole adjudication runs inside `gl.vm.run_nondet_unsafe`, and the
validator re-runs it and compares `outcome`, `reason_code`, `error_class`,
`original_hash`, `evidence_hash` and `claim_tag_present`.

**Outcome vocabulary.** `outcome` is `UPHOLD`, `DISMISS` or
`INCONCLUSIVE`. `reason_code` must be in the allowed set for the round —
`CHALLENGE_REASON_CODES` for round 1, `APPEAL_REASON_CODES` for rounds 2
and 3. `error_class` is one of `""`, `"[EXPECTED]"`, `"[EXTERNAL]"`,
`"[TRANSIENT]"`, `"[LLM_ERROR]"` or `"DIGEST_MISMATCH"`; it is empty for a
final `UPHOLD`/`DISMISS` and non-empty for `INCONCLUSIVE`.

**State written.** `proposed_outcome`, `proposed_reason_code` and
`proposed_error_class` are set and `reviewed_at` is recorded. The
`attempt_count` is incremented **only** when the outcome is `INCONCLUSIVE`,
so a retryable round can be retried up to three times while a final proposal
does not consume an attempt.

**Payout effect.** None. The outcome is a proposal; `finalize_dispute`
applies it.

**Returns.** The review result: `outcome`, `reason_code`, `error_class`,
`original_hash`, `evidence_hash`, `claim_tag_present`.

---

### 3.10 `finalize_dispute`

```python
@gl.public.write
def finalize_dispute(self, dispute_id: u256) -> dict
```

**Purpose.** Applies a reviewed outcome to a dispute round, flips the
submission's effective decision when the round is upheld, and routes the
bond.

**Authorisation.** Permissionless — any account may call it.

**Preconditions.** The dispute exists; `status == "OPEN"`;
`proposed_outcome` is `UPHOLD` or `DISMISS`.

**State written.**

* On `UPHOLD`: `status = "UPHELD"`, `loser = respondent`,
  `verdict_code` is the round's upheld code (`CHALLENGE_UPHELD`,
  `APPEAL_UPHELD` or `ESCALATION_UPHELD`), and the bond is routed to the
  initiator with `bond_disposition = "INITIATOR"`, `bond_released = true`,
  `bond_status = "PENDING"`. The submission's effective decision is
  recomputed by `_flipped_decision`: an `APPROVE` or `PARTIAL` decision
  becomes `REJECT`, and a `REJECT` decision is restored to the evaluation's
  original `evaluation_decision`. If the new decision is `REJECT`, the
  submission becomes `REJECTED`, `active_dispute_id` is cleared, and the
  provisional winner is cleared if it was this submission; the bounty
  becomes `OPEN` when no other submission is still evaluable, otherwise
  `LOCKED`. If the new decision is `APPROVE` or `PARTIAL`, the submission
  returns to `APPROVED_PENDING` or `PARTIAL_PENDING`, `approved_at` is reset
  to now, `challenge_deadline` is set to that same instant — a restored
  approval does not reopen the round-1 window — and the submission becomes
  the provisional winner again. The initiator's `disputes_upheld` counter is
  incremented.
* On `DISMISS`: `status = "DISMISSED"`, `loser = initiator`,
  `verdict_code` is the round's dismissed code (`CHALLENGE_DISMISSED`,
  `APPEAL_DISMISSED` or `ESCALATION_DISMISSED`), the bond is routed to the
  respondent with `bond_disposition = "RESPONDENT"`, `bond_released = true`,
  `bond_status = "PENDING"`, the submission's `active_dispute_id` is
  cleared, and the initiator's `disputes_lost` counter is incremented. The
  submission's effective decision does not change.

`finalized_at` is recorded in both cases.

**Payout effect.** None. The bond routing records who may withdraw; the
transfer happens in `withdraw_bond`.

**Returns.** The full dispute record as `get_dispute` returns it.

---

### 3.11 `timeout_dispute`

```python
@gl.public.write
def timeout_dispute(self, dispute_id: u256) -> dict
```

**Purpose.** Closes a dispute round that could not be reviewed in time.

**Authorisation.** Permissionless.

**Preconditions.** The dispute exists; `status == "OPEN"`; `proposed_outcome`
is still `""` or `"INCONCLUSIVE"`; and either `attempt_count >= 3` or
`_now() >= review_deadline`.

**State written.** `status = "TIMED_OUT"`,
`verdict_code = "BOND_TIMEOUT"`, `loser = ZERO_ADDRESS`, `finalized_at`
recorded. The bond is routed back to the round's initiator with
`bond_disposition = "TIMEOUT_RETURN"`, `bond_released = true`,
`bond_status = "PENDING"`. The submission's `active_dispute_id` is
cleared. The prior outcome stands and the initiator may open the next round.

**Payout effect.** None. The bond is returned to its initiator through
`withdraw_bond`.

**Returns.** The full dispute record as `get_dispute` returns it.

---

### 3.12 `claim_reward`

```python
@gl.public.write
def claim_reward(self, submission_id: u256) -> None
```

**Purpose.** Records the creator's reward as withdrawable and closes the
bounty.

**Authorisation.** The submission's creator only:
`submission.creator == gl.message.sender_address`.

**Preconditions.**

* The submission exists; `status` is `APPROVED_PENDING` or
  `PARTIAL_PENDING`.
* `_now() >= challenge_deadline`.
* `active_dispute_id == 0`.
* The dispute ladder is closed (`_ladder_closed`): there is no dispute, or
  the latest dispute is final and either is round 3 or
  `_now() > finalized_at + appeal_window_seconds`.
* `reward_claimed` is false and `reward_status == ""`.
* The bounty is `LOCKED`, has a provisional winner, and that winner is this
  submission.

**State written.** The status becomes `APPROVED` or `PARTIAL`;
`reward_claimed = true`; `reward_amount` is set to the payout;
`reward_status = "PENDING"`. The bounty becomes `FILLED` with
`has_winner = true`, `winner_submission_id` set, the provisional winner
cleared and `escrow_balance = 0`. If the payout is smaller than the reward,
the residual becomes `bounty.refund_amount` with `refund_status = "PENDING"`.
Every other `PENDING` or `INCONCLUSIVE` submission of the bounty becomes
`SUPERSEDED` with `reason_code = "ANOTHER_SUBMISSION_APPROVED"`. The
creator's `approved_count` or `partial_count` is incremented.

**Payout effect.** None. This records a liability; `withdraw_reward` moves
the value.

**Payout amount.** For `APPROVED_PENDING` the amount is the full
`bounty.reward`. For `PARTIAL_PENDING` the amount is
`bounty.reward * submission.score_percent // 100`, which must be greater
than zero (`Partial payout is zero`).

---

### 3.13 `withdraw_reward` — outbound transfer path 1

```python
@gl.public.write
def withdraw_reward(self, submission_id: u256) -> None
```

**Purpose.** Transfers the reward that `claim_reward` recorded.

**Authorisation.** The submission's creator only, and only when
`reward_status == "PENDING"`.

**State written.** `reward_status = "WITHDRAWN"`, then
`_Recipient(submission.creator).emit_transfer(value=amount, on="withdrawn")`.

**Payout effect.** Sends `submission.reward_amount` to the submission's
creator. Exactly once: the status is set to `WITHDRAWN` before the transfer
site, so a second call fails with `No reward is withdrawable`.

---

### 3.14 `withdraw_refund` — outbound transfer path 2

```python
@gl.public.write
def withdraw_refund(self, bounty_id: u256) -> None
```

**Purpose.** Transfers the poster's refund, including a partial-credit
residual.

**Authorisation.** The bounty's poster only, and only when
`bounty.refund_status == "PENDING"`.

**State written.** `refund_status = "WITHDRAWN"`, then
`_Recipient(bounty.poster).emit_transfer(value=amount, on="withdrawn")`.

**Payout effect.** Sends `bounty.refund_amount` to the poster. Exactly once.

---

### 3.15 `withdraw_bond` — outbound transfer path 3

```python
@gl.public.write
def withdraw_bond(self, dispute_id: u256) -> None
```

**Purpose.** Transfers a dispute bond that a finalisation or timeout routed
to a recipient.

**Authorisation.** The recorded `bond_recipient` only, and only when
`bond_status == "PENDING"`.

**State written.** `bond_status = "WITHDRAWN"`, then
`_Recipient(dispute.bond_recipient).emit_transfer(value=amount, on="withdrawn")`.

**Payout effect.** Sends `dispute.bond` to the recorded recipient. Exactly
once.

---

### 3.16 `cancel_bounty`

```python
@gl.public.write
def cancel_bounty(self, bounty_id: u256) -> None
```

**Purpose.** Cancels an untouched bounty and records the poster's refund.

**Authorisation.** The bounty's poster only.

**Preconditions.** The bounty exists; `status == "OPEN"`;
`submission_count == 0`; it has no provisional winner; no submission has an
active dispute; and `refund_status == ""`.

**State written.** `status = "CANCELLED"`, `refund_amount = bounty.reward`,
`refund_status = "PENDING"`, `escrow_balance = 0`.

**Payout effect.** None. `withdraw_refund` moves the value.

---

### 3.17 `expire_bounty`

```python
@gl.public.write
def expire_bounty(self, bounty_id: u256) -> None
```

**Purpose.** Closes a bounty whose evaluation grace has elapsed and records
the poster's refund.

**Authorisation.** Permissionless — any account may call it.

**Preconditions.** The bounty exists; `status` is `OPEN` or `LOCKED`;
`_now() > evaluation_deadline`; it has no winner and no provisional winner;
no submission has an active dispute; and `refund_status == ""`.

**State written.** Every `PENDING` or `INCONCLUSIVE` submission becomes
`SUPERSEDED` with `reason_code = "BOUNTY_EXPIRED"` and
`verdict_code = "DEADLINE_ELAPSED"`. The bounty becomes `EXPIRED`,
`refund_amount = bounty.reward`, `refund_status = "PENDING"`,
`escrow_balance = 0`.

**Payout effect.** None. `withdraw_refund` moves the value.

---

## 4. Bounty contract — view methods

Twenty-three view methods. None of them mutates state or moves value.

| Signature | Returns |
|---|---|
| `get_claim_tag(bounty_id: u256, creator_address: Address) -> str` | The claim tag `"cb-" + keccak256(domain_payload)[:20]`, where the payload is `content-bounty-claim-tag\|version=v1\|chain_id=…\|contract=…\|bounty_id=…\|creator=…`. Derived for any address, not only for existing submissions. |
| `get_allowed_sources() -> list` | The list of allowed source hosts (`ALLOWED_SOURCE_HOSTS`). |
| `get_bounty_count() -> u256` | The number of bounties created. |
| `get_submission_count() -> u256` | The number of submissions created. |
| `get_dispute_count() -> u256` | The number of disputes created (dispute ids are 1-based). |
| `get_open_dispute_count() -> u256` | The number of disputes whose status is `OPEN`. |
| `get_bounty(bounty_id: u256) -> dict` | The full bounty record: `id`, `poster`, `title`, `description`, `rubric_json`, `rubric_sha256`, `rubric_version`, `reward`, `created_at`, `submission_deadline`, `evaluation_deadline`, `challenge_window_seconds`, `appeal_window_seconds`, `min_score_percent`, `partial_credit`, `policy_json`, `policy_sha256`, `status`, `paused`, `submission_count`, `has_winner`, `winner_submission_id`, `has_provisional_winner`, `provisional_submission_id`, `escrow_balance`, `refund_amount`, `refund_status`. |
| `get_bounty_policy(bounty_id: u256) -> dict` | `bounty_id`, `policy_json`, `policy_sha256`, `challenge_window_seconds`, `appeal_window_seconds`, `min_score_percent`, `partial_credit`. |
| `get_submission(submission_id: u256) -> dict` | The full submission record: `id`, `bounty_id`, `creator`, `evidence_uri`, `evidence_sha256`, `bundle_digest`, `source_count`, `status`, `attempt_count`, `submitted_at`, `evaluated_at`, `decision`, `evaluation_decision`, `criteria_bits`, `criteria_credits`, `score_percent`, `reason_code`, `verdict_code`, `rubric_sha256`, `rubric_version`, `evaluator_version`, `claim_tag`, `claim_tag_version`, `approved_at`, `challenge_deadline`, `active_dispute_id`, `latest_dispute_id`, `dispute_round_count`, `reward_claimed`, `reward_amount`, `reward_status`. |
| `get_submission_sources(submission_id: u256) -> list` | One object per source: `id`, `submission_id`, `source_index`, `uri`, `sha256`, `char_count`, `claim_tag_present`. |
| `get_submission_verdict(submission_id: u256) -> dict` | The closed-set verdict: `submission_id`, `bounty_id`, `status`, `verdict_code`, `decision`, `evaluation_decision`, `criteria_bits`, `criteria_credits`, `score_percent`, `reason_code`, `rubric_sha256`, `rubric_version`, `evaluator_version`, `bundle_digest`, `evidence_uri`, and `criteria_json` — a JSON array of `id`, `kind`, `weight`, `requirement`, `met`, `credit` per criterion. It contains only validator-verified values, deterministic contract output and the poster-committed rubric — never model prose. |
| `get_reward_quote(submission_id: u256) -> dict` | The deterministic payout quote for the current effective decision: `submission_id`, `bounty_id`, `decision`, `score_percent`, `reward`, `creator_payout`, `poster_residual`, `reward_status`. `creator_payout` is the full reward for `APPROVE` and `reward * score_percent // 100` for `PARTIAL`, otherwise `0`. |
| `get_dispute(dispute_id: u256) -> dict` | The full dispute record: `id`, `submission_id`, `bounty_id`, `round`, `kind`, `initiator`, `respondent`, `reason_code`, `evidence_uri`, `evidence_sha256`, `bond`, `status`, `prior_outcome`, `created_at`, `review_deadline`, `attempt_count`, `proposed_outcome`, `proposed_reason_code`, `proposed_error_class`, `reviewed_at`, `finalized_at`, `verdict_code`, `loser`, `bond_released`, `bond_recipient`, `bond_disposition`, `bond_status`. |
| `get_dispute_history(submission_id: u256) -> list` | The dispute records of that submission, in round order — one `get_dispute` object per round. |
| `get_dispute_bond(submission_id: u256, round_number: u256) -> u256` | The bond required for that round: 5 %, 10 % or 20 % of the bounty reward for rounds 1, 2 and 3, each floored at `MIN_DISPUTE_BOND`. `round_number` must be `1..3`. |
| `get_reputation(account: Address) -> dict` | The reputation record for one account: `account`, `approved_count`, `partial_count`, `rejected_count`, `disputes_opened`, `disputes_upheld`, `disputes_lost`, `bounties_posted`, `score`, `tier`, `updated_at`. An account with no record returns the zeroed record with tier `NOVICE` and `updated_at = 0`. |
| `get_reputation_ledger(offset: u256, limit: u256) -> list` | A page of reputation records. `limit` must be in `1..50`. |
| `get_escrow_accounting() -> dict` | The published liability — see section 6. |
| `get_bounties_page(offset: u256, limit: u256) -> list` | A page of `get_bounty` objects. `limit` must be in `1..50`. |
| `get_submissions_page(bounty_id: u256, offset: u256, limit: u256) -> list` | A page of `get_submission` objects for one bounty. `limit` must be in `1..50`. |
| `get_creator_submissions_page(creator: Address, offset: u256, limit: u256) -> list` | A page of `get_submission` objects for one creator, across bounties. `limit` must be in `1..50`. |
| `get_disputes_page(offset: u256, limit: u256) -> list` | A page of `get_dispute` objects. `limit` must be in `1..50`. |
| `get_protocol_constants() -> dict` | The interface vocabulary in one object: `rubric_version`, `evaluator_version`, `policy_version`, `bundle_version`, `claim_tag_version`, `max_criteria`, `min_criterion_weight`, `max_criterion_weight`, `max_evidence_sources`, `max_bundle_chars`, `max_open_disputes`, `max_dispute_rounds` (3), `criterion_kinds`, `bounty_statuses`, `submission_statuses`, `decisions`, `dispute_rounds`, `dispute_statuses`, `verdict_codes`, `challenge_reason_codes`, `appeal_reason_codes`, `reputation_tiers`. |

---

## 5. Registry contract

The registry is a read-only index over one bounty contract plus per-caller
subscription records. It holds no value, emits no events and has no
nondeterministic entry point. Its cross-contract reads go through
`gl.get_contract_at(...).view(state=StorageType.LATEST_FINAL)`, so it can
only report finalized bounty state.

### 5.1 Write methods

#### `set_source_contract`

```python
@gl.public.write
def set_source_contract(self, address: Address) -> None
```

**Purpose.** Points the registry at the bounty contract it indexes.

**Authorisation.** The deployer only: the sender must equal `self.owner`,
which is the account that deployed the registry.

**Preconditions.** The source is not yet configured (`source_contract` is
still the zero address) and `address` is not the zero address. The pointer
can therefore be set exactly once and never re-pointed.

**State written.** `source_contract = address`, `configured_at = _now()`
(from `gl.message_raw["datetime"]`).

**Payout effect.** None.

#### `subscribe`

```python
@gl.public.write
def subscribe(self, bounty_id: u256, note: str) -> u256
```

**Purpose.** Records the caller's interest in a bounty under the caller's own
key.

**Authorisation.** Any account may subscribe, but only for itself. The
subscriber is `gl.message.sender_address`.

**Preconditions.** `len(note) <= 200` (`MAX_NOTE_LENGTH`); the account has
fewer than `MAX_SUBSCRIPTIONS_PER_ACCOUNT` (100) subscription records.

**State written.** A `Subscription` record with `subscriber` the caller,
`bounty_id`, `note`, `active = true`, `created_at = _now()`. If the caller
already has a record for that bounty, that record is reused: it is
reactivated and its note is replaced. The fingerprint, the per-subscriber
index and the per-subscriber count are updated. A subscription is always
written under the caller's own key, so one address cannot create or remove
another address's records.

**Payout effect.** None.

**Returns.** The zero-based subscription index.

#### `cancel_subscription`

```python
@gl.public.write
def cancel_subscription(self, bounty_id: u256) -> None
```

**Purpose.** Deactivates the caller's own subscription.

**Authorisation.** The subscriber only: the stored record's `subscriber` must
equal the sender.

**Preconditions.** The caller has a subscription for that bounty and it is
currently active.

**State written.** `active = false`. The record is retained, so the caller
can reactivate it later with `subscribe`.

**Payout effect.** None.

### 5.2 View methods

| Signature | Returns |
|---|---|
| `resolve_bounty(bounty_id: u256) -> dict` | The bounty as the configured source reports it at finalized state: `source_status`, `source_detail`, `source_contract`, `bounty_id`, `poster`, `title`, `status`, `reward`, `submission_count`, `min_score_percent`, `partial_credit`, `has_winner`, `has_provisional_winner`. |
| `resolve_submission(bounty_id: u256, submission_id: u256) -> dict` | The submission as the configured source reports it, with proof that it belongs to the requested bounty: `source_status`, `source_detail`, `source_contract`, `bounty_id`, `submission_id`, `creator`, `status`, `decision`, `score_percent`, `verdict_code`. |
| `resolve_bounty_page(offset: u256, limit: u256) -> dict` | A page of bounty resolutions: `source_status`, `source_detail`, `source_contract`, `bounties` — a list of the same bounty objects `resolve_bounty` returns. `limit` must be in `1..50` (`MAX_PAGE_SIZE`). |
| `get_owner() -> Address` | The registry owner, the account that deployed it. |
| `get_config() -> dict` | `owner`, `source_contract`, `configured_at`, `subscription_count`, `registry_version` (`"content-bounty-registry-v1.1"`). |
| `get_subscription_count() -> u256` | The number of subscription records ever created. |
| `get_subscription(subscription_id: u256) -> dict` | One subscription: `id`, `subscriber`, `bounty_id`, `note`, `active`, `created_at`. |
| `get_subscriber_subscription_count(account: Address) -> u256` | The number of subscription records belonging to one account. |
| `get_subscriber_subscriptions_page(account: Address, offset: u256, limit: u256) -> list` | A page of one account's subscription records. `limit` must be in `1..50`. |
| `get_subscriptions_page(offset: u256, limit: u256) -> list` | A page of all subscription records. `limit` must be in `1..50`. |
| `get_protocol_constants() -> dict` | `registry_version`, `source_statuses`, `source_details`, `max_note_length` (200), `max_subscriptions_per_account` (100), `max_page_size` (50). |

### 5.3 The registry's failure vocabulary

`source_status` is `OK` or `SOURCE_UNAVAILABLE`. `source_detail` is one of
`NOT_CONFIGURED`, `CALL_FAILED`, `INVALID_SOURCE_SHAPE`,
`SUBMISSION_NOT_IN_BOUNTY`, `BOUNTY_NOT_FOUND`, `SUBMISSION_NOT_FOUND`.

The registry reads the source's count views first, because a source contract
that rejects a request aborts the whole registry execution rather than
raising a catchable Python exception. A missing id is therefore answered
from the counts (`BOUNTY_NOT_FOUND`, `SUBMISSION_NOT_FOUND`) without ever
asking the source for a record that cannot exist. A source contract that is
missing entirely cannot be guarded against this way; the revert then aborts
the registry call and the caller sees a failed transaction.

---

## 6. Escrow accounting

`get_escrow_accounting()` publishes every liability the bounty contract
holds, as five classes plus their sum:

| Class | What it sums |
|---|---|
| `bounty_escrow_total` | `Bounty.escrow_balance` over all bounties — GEN still held for a bounty that has not been settled. |
| `refund_pending_total` | `Bounty.refund_amount` over bounties whose `refund_status == "PENDING"` — owed to the poster and not yet withdrawn. |
| `reward_pending_total` | `Submission.reward_amount` over submissions whose `reward_status == "PENDING"` — owed to the creator and not yet withdrawn. |
| `bond_escrowed_total` | `Dispute.bond` over disputes whose `bond_status == "ESCROWED"` — a filed, not yet finalised bond. |
| `bond_pending_total` | `Dispute.bond` over disputes whose `bond_status == "PENDING"` — a routed bond not yet withdrawn. |

**The invariant.**

```text
expected_native_balance
    = bounty_escrow_total
    + refund_pending_total
    + reward_pending_total
    + bond_escrowed_total
    + bond_pending_total
```

`expected_native_balance` is defined by the contract as exactly that sum, so
the published figure is always the sum of the five classes. The classes are
mutually exclusive by construction: a bounty that has been cancelled,
expired or claimed has `escrow_balance = 0` and its liability has moved into
`refund_pending_total` or `reward_pending_total`; a bond that has been
finalised has moved from `bond_escrowed_total` into `bond_pending_total`; and
a withdrawn liability leaves the published set entirely.

`get_escrow_accounting()` also returns `bounty_count`, `submission_count`,
`dispute_count` and `source_count`.

The figure is the contract's own published liability. It is meant to be
compared off chain with the contract's observed native balance. On Studionet
that comparison has been observed to differ, because the simulator credits
the value of a reverted payable call and does not roll it back; the
Milestone-1 evidence records this discrepancy and its exact cause in
`docs/MILESTONE-1.md` §4. The contract's accounting is exact; the observed
balance on that network carries the simulator's residue.

---

## 7. The three outbound transfer paths

The bounty contract contains exactly three `emit_transfer` sites, and they
are the only ways value leaves it:

| Method | Recipient | Amount | Recorded before the transfer | Runs |
|---|---|---|---|---|
| `withdraw_reward(submission_id)` | `submission.creator` | `submission.reward_amount` | `reward_status = "WITHDRAWN"` | Once |
| `withdraw_refund(bounty_id)` | `bounty.poster` | `bounty.refund_amount` | `refund_status = "WITHDRAWN"` | Once |
| `withdraw_bond(dispute_id)` | `dispute.bond_recipient` | `dispute.bond` | `bond_status = "WITHDRAWN"` | Once |

They are the only outbound paths because:

1. **Every other write method moves no value.** `post_bounty`,
   `challenge_submission`, `appeal_dispute` and `escalate_dispute` *receive*
   value. `submit_content`, `evaluate_submission`, `review_dispute`,
   `finalize_dispute`, `timeout_dispute`, `claim_reward`, `cancel_bounty`,
   `expire_bounty`, `pause_bounty` and `resume_bounty` only write state.
   The contract declares no other event or transfer site.
2. **Each path is authorised against a recorded recipient.** The recipient is
   not an argument: it is the address the contract itself recorded — the
   creator, the poster, or the bond recipient chosen by the finalisation or
   timeout. The caller must be that address.
3. **Each path is one-shot.** The status field is set to `WITHDRAWN` before
   the transfer site, so a second attempt fails the `status == "PENDING"`
   precondition.
4. **The liability is recorded first.** A payout becomes withdrawable only
   after the deterministic path that decides it — `claim_reward`,
   `cancel_bounty`, `expire_bounty`, `finalize_dispute` or `timeout_dispute`
   — has recorded the amount and the recipient. No state transition can
   transfer value on its own.

The registry contract has no transfer path at all.

---

## 8. Closed-set vocabularies

Every persisted string on the bounty contract comes from a module-level
constant. The sets are:

| Set | Members |
|---|---|
| Bounty statuses | `OPEN`, `LOCKED`, `FILLED`, `CANCELLED`, `EXPIRED` |
| Submission statuses | `PENDING`, `APPROVED_PENDING`, `PARTIAL_PENDING`, `APPROVED`, `PARTIAL`, `REJECTED`, `INCONCLUSIVE`, `SUPERSEDED` |
| Decisions | `APPROVE`, `PARTIAL`, `REJECT`, `INCONCLUSIVE` |
| Dispute rounds | `CHALLENGE`, `APPEAL`, `ESCALATION` |
| Dispute statuses | `OPEN`, `UPHELD`, `DISMISSED`, `TIMED_OUT` |
| Dispute outcomes | `UPHOLD`, `DISMISS`, `INCONCLUSIVE` |
| Liability statuses | `""` (none), `PENDING`, `WITHDRAWN` |
| Bond statuses | `ESCROWED`, `PENDING`, `WITHDRAWN` |
| Bond dispositions | `INITIATOR`, `RESPONDENT`, `TIMEOUT_RETURN` |
| Criterion kinds | `BINARY`, `PARTIAL` |
| Reputation tiers | `NOVICE`, `CONTRIBUTOR`, `ESTABLISHED`, `TRUSTED` |

The 18 verdict codes are `ALL_CRITERIA_MET`, `PARTIAL_CREDIT`,
`NOT_ALL_CRITERIA_MET`, `BELOW_THRESHOLD`, `EVIDENCE_UNVERIFIED`,
`CLAIM_TAG_MISSING`, `DIGEST_MISMATCH`, `SOURCES_DISAGREE`,
`RUBRIC_MISMATCH`, `DEADLINE_ELAPSED`, `BOND_TIMEOUT`, `CHALLENGE_UPHELD`,
`CHALLENGE_DISMISSED`, `APPEAL_UPHELD`, `APPEAL_DISMISSED`,
`ESCALATION_UPHELD`, `ESCALATION_DISMISSED`, `FETCH_FAILED`.

The evaluation reason codes are `ALL_CRITERIA_MET`, `PARTIAL_CREDIT`,
`CRITERIA_NOT_MET`, `BELOW_THRESHOLD`, `CLAIM_TAG_MISSING`,
`DIGEST_MISMATCH`, `FETCH_FAILED`, `EMPTY_EVIDENCE`, `EVIDENCE_TOO_LARGE`,
`BUNDLE_TOO_LARGE`, `INVALID_JUDGMENT`, `EXTRACTION_FAILED`,
`JUDGMENT_FAILED`.

Two further reason strings are written into `Submission.reason_code` by
contract code rather than by the evaluator: `ANOTHER_SUBMISSION_APPROVED`
(when a rival submission claims the reward) and `BOUNTY_EXPIRED` (when the
bounty expires). They are deterministic contract output, not model prose.

Version constants: `RUBRIC_VERSION = "content-bounty-rubric-v3"`,
`EVALUATOR_VERSION = "content-bounty-evaluator-v3.0-weighted-credits"`,
`POLICY_VERSION = "content-bounty-policy-v1"`,
`BUNDLE_VERSION = "content-bounty-bundle-v1"`,
`CLAIM_TAG_DOMAIN = "content-bounty-claim-tag"`,
`CLAIM_TAG_VERSION = "v1"`, `CLAIM_TAG_HEX_LENGTH = 20`,
`REGISTRY_VERSION = "content-bounty-registry-v1.1"`.

---

## 9. The consensus boundary, restated for implementers

Every nondeterministic entry point on the bounty contract — `submit_content`,
`evaluate_submission`, the three dispute-filing methods and `review_dispute`
— runs `gl.vm.run_nondet_unsafe(leader_fn, validator_fn)`. The validator
re-runs the same work itself and compares the payout-controlling fields. If
the comparison fails, the round or transaction does not produce a persisted
result.

The comparison sets are:

| Entry point | Compared fields |
|---|---|
| `submit_content` | `ok`, `reason_code`, `bundle_digest`, `total_chars`, `claim_tag_present`, `failed_index`, and per source `sha256`, `char_count`, `claim_tag_present` |
| `evaluate_submission` | `decision`, `criteria_bits`, `criteria_credits`, `support_counts`, `score_percent`, `evidence_hash`, `source_hashes`, `reason_code`, `claim_tag_present`, `sources_disagree` |
| dispute filing | `ok`, `evidence_hash`, `char_count`, `reason_code`, `claim_tag_present` |
| `review_dispute` | `outcome`, `reason_code`, `error_class`, `original_hash`, `evidence_hash`, `claim_tag_present` |

Do not narrow these sets, and do not treat a shape check as consensus. A
shape check proves that one result is internally consistent; equivalence
proves that an independent execution reproduced it. Only the second property
makes the persisted value safe to pay out. See `docs/architecture.md` §4 for
the full reasoning.

---

## 10. Related documents

| Document | Contents |
|---|---|
| `docs/architecture.md` | System architecture: contracts, actors, state model, the equivalence principle, the dispute ladder, the frontend and the tooling layer |
| `DEPLOYMENTS.md` | Deployment addresses, transaction hashes, source digests and the byte-identity proof |
| `docs/MILESTONE-1.md` | The Milestone-1 evidence record, including the escrow-balance discrepancy in §4 |
| `docs/proofs/` | Deployment proofs, the live-v3 manifest and state, the exported index and the published evidence files |
| `AGENTS.md` | The non-negotiable project rules |
