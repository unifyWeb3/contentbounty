# Three-round dispute ladder specification (v3.0)

**Scope.** This document specifies the dispute ladder in
`contracts/content_bounty.py`: who may open each round, what evidence a round
sees, how a round is adjudicated, how the bond is routed, how the decision
flips and how settlement is gated. It describes the code in this repository.
Live outcomes quoted here are the measured runs recorded in
`docs/proofs/live-v3-state.json`; a claim about a round is only made with a
transaction or a finalized read behind it.

The ladder is **binary**. A round does not add a score or a partial result. An
upheld round flips the submission's effective decision; a dismissed round
leaves it unchanged. The only way to undo a flip is to win the next round.

---

## 1. Rounds, bonds and who may open them

| Round | Kind | Bond | Who may open it | Prior outcome recorded |
|---|---|---|---|---|
| 1 | `CHALLENGE` | `max(reward × 5 %, MIN_DISPUTE_BOND)` | any address except the submission's creator | effective outcome of the evaluation (`APPROVED` / `REJECTED`) |
| 2 | `APPEAL` | `max(reward × 10 %, MIN_DISPUTE_BOND)` | the **loser** of round 1 | round 1 `status` (`UPHELD` / `DISMISSED` / `TIMED_OUT`) |
| 3 | `ESCALATION` | `max(reward × 20 %, MIN_DISPUTE_BOND)` | the **loser** of round 2 | round 2 `status` |

`MIN_DISPUTE_BOND = 100_000_000_000_000` wei (`0.0001 GEN`). For a 5 GEN
bounty the three bonds are `0.25`, `0.5` and `1 GEN`. The exact value is
published by `get_dispute_bond(submission_id, round_number)`; the call must
send exactly that value (`Incorrect dispute bond` otherwise).

`MAX_OPEN_DISPUTES = 8` applies **across the whole contract**, not per bounty.
A ninth simultaneously open dispute is refused. A round is no longer open once
it is `UPHELD`, `DISMISSED` or `TIMED_OUT`.

### Round 1 preconditions

`challenge_submission(submission_id, reason_code, evidence_uri)` asserts:

* the submission exists and the bounty is not paused;
* the reason is one of the six `CHALLENGE_REASON_CODES`;
* fewer than eight disputes are open contract-wide;
* the submission status is `APPROVED_PENDING` or `PARTIAL_PENDING`;
* the submission has no active dispute;
* `now < challenge_deadline` (the challenge window is exclusive at the end);
* the caller is not the submission's creator;
* the evidence URI passes the source allowlist and length rules;
* the evidence renders, is non-empty, is at most 16,000 characters, hashes
  deterministically, and the commitment is duplicate-free;
* the `(submission, round, reason, evidence_hash)` fingerprint has not been
  used before.

The respondent is the submission's creator. The challenge deadline is
`approved_at + bounty.challenge_window_seconds`.

### Rounds 2 and 3 preconditions

`appeal_dispute(prior_dispute_id, …)` requires `prior.round == 1`.
`escalate_dispute(prior_dispute_id, …)` requires `prior.round == 2`. Both then
call the shared filing path, which asserts:

* the submission status is `APPROVED_PENDING`, `PARTIAL_PENDING` or
  `REJECTED` (so a rejection can be appealed);
* the submission has no active dispute;
* the prior round is the **direct predecessor** (`prior.round == round - 1`);
* the prior round is final (`UPHELD`, `DISMISSED` or `TIMED_OUT`);
* `now <= prior.finalized_at + bounty.appeal_window_seconds`;
* the caller is entitled to continue:
  * normally the caller is `prior.loser`;
  * if the prior round `TIMED_OUT`, the caller is `prior.initiator`;
* the reason is one of the five `APPEAL_REASON_CODES`;
* the bond is exact, the evidence passes the same commitment rules, and the
  fingerprint is new.

The respondent is the **other party of the previous round**:

```python
respondent = prior.initiator if prior.loser == prior.respondent else prior.respondent
```

So if the challenger won round 1, the creator is the loser and the challenger
is the respondent in round 2. If the challenger lost round 1 and appeals, the
creator is the respondent.

---

## 2. Reason codes

### Round 1 — `CHALLENGE_REASON_CODES`

| Code | Meaning |
|---|---|
| `NO_SOURCE_CONTROL` | the creator does not control the claimed source |
| `AUTHORSHIP_DISPUTE` | the work is not the creator's |
| `RIGHTS_OR_PLAGIARISM` | the work infringes rights or is plagiarised |
| `FALSE_OR_MISLEADING_CLAIM` | the published claim is false or misleading |
| `SOURCE_TAMPERED` | the source was altered to mislead the evaluation |
| `RUBRIC_EVALUATION_ERROR` | the evaluation misapplied the rubric |

### Rounds 2 and 3 — `APPEAL_REASON_CODES`

| Code | Meaning |
|---|---|
| `PROCEDURAL_ERROR` | the previous round's procedure was wrong |
| `EVIDENCE_MISREAD` | the previous round misread the evidence |
| `BOND_MISROUTED` | the previous round routed the bond incorrectly |
| `VERDICT_INCONSISTENT` | the previous round's outcome is inconsistent |
| `SOURCE_TAMPERED` | the source was altered to mislead the round |

The reason is **fixed** at filing. A review cannot change it; a model that
returns a different `reason_code` is rejected as an invalid shape.

---

## 3. What a round sees

A round re-renders and re-hashes:

1. **every submission source** (1–3), requiring each replay hash to equal the
   hash committed at submission time, and each source to still contain the
   claim tag;
2. **the round's own evidence statement**, requiring its replay hash to equal
   the hash committed at filing.

It then gives the model exactly:

* the submission sources, numbered, with prompt anchors neutralised;
* the round's own statement, neutralised;
* the round kind (`CHALLENGE` / `APPEAL` / `ESCALATION`);
* the fixed stated reason code;
* for rounds 2 and 3, `prior_outcome` and `prior_reason_code`.

It does **not** see the previous round's evidence statement. This is a
deliberate, measured property: the ladder is not a re-trial of the previous
statement. It is an adjudication of whether the previous round's **recorded
outcome** is wrong, using the current round's statement as the challenge to
that record. A winning appeal therefore has to quote the authoritative ledger
line verbatim and name the prior outcome and reason code explicitly.

The review prompt:

* for `CHALLENGE`, `UPHOLD` only when the observations affirmatively support
  the fixed stated reason;
* for `APPEAL` / `ESCALATION`, `UPHOLD` only when the observations
  affirmatively show the previous round's recorded outcome is wrong;
* `DISMISS` when they do not;
* `INCONCLUSIVE` only when the observations cannot support a reliable
  judgment.

The model returns only:

```json
{"outcome":"UPHOLD|DISMISS|INCONCLUSIVE","reason_code":"fixed stated reason"}
```

It never chooses recipients, amounts or settlement actions.

### Shape validation

`_valid_dispute_review_shape` requires:

* `outcome` in `UPHOLD`, `DISMISS`, `INCONCLUSIVE`;
* `reason_code` in the allowed set for the round (and equal to the fixed
  reason);
* `error_class` in the closed set `""`, `[EXPECTED]`, `[EXTERNAL]`,
  `[TRANSIENT]`, `[LLM_ERROR]`, `DIGEST_MISMATCH`;
* `original_hash` and `evidence_hash` are empty or 64 hex characters;
* `claim_tag_present` is a boolean;
* a final outcome (`UPHOLD` / `DISMISS`) has an empty error class and both
  hashes non-empty;
* `INCONCLUSIVE` has a non-empty error class.

The validator re-runs the entire review — both source replays and both model
passes — and compares `outcome`, `reason_code`, `error_class`,
`original_hash`, `evidence_hash` and `claim_tag_present`. A mismatch rejects
the leader's result.

---

## 4. Review, finalize and timeout

### `review_dispute(dispute_id)`

Permissionless. It requires an `OPEN` dispute, `now < review_deadline`
(`created_at + 172800`, 48 hours), fewer than `MAX_DISPUTE_ATTEMPTS` (`3`)
recorded attempts, and no final proposal.

It stores `proposed_outcome`, `proposed_reason_code`,
`proposed_error_class` and `reviewed_at`. An `INCONCLUSIVE` proposal increments
`attempt_count`; a final proposal does not. A final proposal can be reviewed no
further, but a new review is allowed after an inconclusive one.

### `finalize_dispute(dispute_id)`

Permissionless. It requires an `OPEN` dispute and a `proposed_outcome` of
`UPHOLD` or `DISMISS`. It is the only place where a round's status becomes
final.

| Proposed | Status | Verdict | Loser | Bond recipient | Disposition |
|---|---|---|---|---|---|
| `UPHOLD` | `UPHELD` | `CHALLENGE_UPHELD` / `APPEAL_UPHELD` / `ESCALATION_UPHELD` | respondent | initiator | `INITIATOR` |
| `DISMISS` | `DISMISSED` | `CHALLENGE_DISMISSED` / `APPEAL_DISMISSED` / `ESCALATION_DISMISSED` | initiator | respondent | `RESPONDENT` |

`finalize_dispute` does **not** transfer value. It records
`bond_released = true`, `bond_recipient`, `bond_disposition`, and
`bond_status = PENDING`. The recipient later calls `withdraw_bond`.

### `timeout_dispute(dispute_id)`

Permissionless. Available only when the dispute is `OPEN`, has no final
proposal, and either `attempt_count >= 3` or `now >= review_deadline`.

The **no-penalty rule** applies:

* status `TIMED_OUT`, verdict `BOND_TIMEOUT`;
* `loser` is the zero address;
* the bond returns to the initiator (`TIMEOUT_RETURN`);
* the prior outcome stands;
* the initiator — not the loser — may open the next round.

A timeout is not a win. It does not flip the decision.

---

## 5. How the decision flips

`_flipped_decision(current, evaluation_decision)` is the whole rule:

```text
if current is APPROVE or PARTIAL:  new = REJECT
otherwise:                         new = evaluation_decision
```

On an upheld round:

| Current effective decision | New decision | Submission status |
|---|---|---|
| `APPROVE` | `REJECT` | `REJECTED` |
| `PARTIAL` | `REJECT` | `REJECTED` |
| `REJECT` | `evaluation_decision` (`APPROVE` / `PARTIAL` / `REJECT`) | `APPROVED_PENDING` / `PARTIAL_PENDING` / `REJECTED` |

So the ladder can only move between the evaluation's original decision and
`REJECT`. It cannot invent an approval the evaluation did not reach.

When a flip restores `APPROVE` or `PARTIAL`:

* `approved_at = now`;
* `challenge_deadline = now` — the restored approval does **not** reopen the
  round-1 challenge window; the ladder that produced it is the only route back;
* the submission becomes the bounty's provisional winner and the bounty is
  `LOCKED`.

When a flip produces `REJECT`:

* `active_dispute_id = 0`;
* the provisional winner is cleared if this submission held it;
* the bounty becomes `LOCKED` if another evaluable submission exists, else
  `OPEN`.

On a dismissed round the submission status is unchanged; only
`active_dispute_id` is cleared and the initiator's reputation is debited with a
loss.

The round's verdict code overwrites the submission's `verdict_code`, so the
submission record shows the last round's verdict, while `evaluation_decision`
preserves what evaluation originally reached. `get_submission_verdict` returns
both.

---

## 6. Settlement gating

`claim_reward(submission_id)` requires all of:

* the caller is the submission's creator;
* status is `APPROVED_PENDING` or `PARTIAL_PENDING`;
* `now >= challenge_deadline`;
* no active dispute;
* `_ladder_closed(submission, now)`;
* the reward has not been claimed;
* the bounty is `LOCKED` and the submission is its provisional winner.

`_ladder_closed`:

| Latest round | Closed when |
|---|---|
| none | true |
| `OPEN` | false |
| round 3 | true immediately after finalization |
| round 1 or 2 | `now > finalized_at + bounty.appeal_window_seconds` |

A restored approval has `challenge_deadline = now`, but the ladder still has to
close: after a round-2 win the creator waits out the appeal window, and after a
round-3 win the ladder closes immediately.

`claim_reward` computes the amount from the **current effective decision**:

* `APPROVE` → full reward;
* `PARTIAL` → `reward * score_percent // 100`;
* residual → poster refund, `PENDING`.

It marks the liability; `withdraw_reward` and `withdraw_refund` transfer it.

---

## 7. Reputation

The ladder updates the reputation ledger deterministically:

| Event | Counter | Points |
|---|---|---|
| round filed | `disputes_opened += 1` | 0 |
| round upheld | `disputes_upheld += 1` | +3 |
| round dismissed | `disputes_lost += 1` | 0 |
| timeout | no win/loss counter | 0 |

`score = 5 × approved_count + 3 × partial_count + 3 × disputes_upheld`.
Tiers: `NOVICE` (0), `CONTRIBUTOR` (1–9), `ESTABLISHED` (10–24), `TRUSTED`
(25+). The live creator ends at 16 (`2 approved`, `1 partial`, `1 upheld`) —
`ESTABLISHED`; the live challenger ends at 6 (`2 upheld`) — `CONTRIBUTOR`.

Reputation is a record of contract-observed events, not a credit score. It
does not gate any action.

---

## 8. The live ladders

Three independent ladders were run on Studionet. The numbers below come from
`docs/proofs/live-v3-state.json`; the transaction hashes are in
`docs/MILESTONE-2.md`.

### Ladder 1 — bounty `#4`, submission `#3` (all rounds dismissed)

| Round | Opened by | Outcome | Verdict | Bond | Recipient |
|---|---|---|---|---|---|
| 1 `CHALLENGE` | challenger | `DISMISSED` | `CHALLENGE_DISMISSED` | 0.25 GEN | creator |
| 2 `APPEAL` | challenger (loser) | `DISMISSED` | `APPEAL_DISMISSED` | 0.5 GEN | creator |
| 3 `ESCALATION` | challenger (loser) | `DISMISSED` | `ESCALATION_DISMISSED` | 1 GEN | creator |

The submission stayed `APPROVE` (`APPROVED_PENDING`); the bounty stayed
`LOCKED` with 5 GEN escrowed. This is the ladder where a challenger is
entitled to every round and loses every one.

### Ladder 2 — bounty `#5` (challenge upheld, appeals dismissed)

| Round | Opened by | Outcome | Verdict | Bond | Recipient |
|---|---|---|---|---|---|
| 1 `CHALLENGE` | challenger | `UPHELD` | `CHALLENGE_UPHELD` | 0.25 GEN | challenger |
| 2 `APPEAL` | creator (loser) | `DISMISSED` | `APPEAL_DISMISSED` | 0.5 GEN | challenger |
| 3 `ESCALATION` | creator (loser) | `DISMISSED` | `ESCALATION_DISMISSED` | 1 GEN | challenger |

Round 1 flipped `APPROVE` → `REJECT`. The rejection stood. The bounty ended
`OPEN` with 5 GEN escrowed because the only submission was rejected and no
other submission was evaluable.

### Ladder 3 — bounty `#6`, submission `#5` (an appeal that reverses the challenge)

| Step | Transaction | Result |
|---|---|---|
| Evaluation | `0x075e254d…a572f` | `APPROVE`, credit `100`, score 100 %, `APPROVED_PENDING` |
| Round 1 `CHALLENGE` | `0x968bcc6b…` | `FALSE_OR_MISLEADING_CLAIM`, bond 0.25 GEN |
| Round 1 review | `0x8ca56854…` | proposal `UPHOLD` |
| Round 1 finalize | `0x96f2c123…` | `UPHELD`, `CHALLENGE_UPHELD`, decision `REJECT` |
| Round 2 `APPEAL` | `0xcac1dc1c…` | `EVIDENCE_MISREAD`, bond 0.5 GEN, opened by the creator |
| Round 2 review | `0x01582684…` | proposal `UPHOLD` |
| Round 2 finalize | `0xab100b2d…` | `UPHELD`, `APPEAL_UPHELD`, decision restored to `APPROVE` |
| Claim | `0x44298626…` | `APPROVED_PENDING` → `APPROVED` |
| `withdraw_reward` | `0x447dc0f9…` | 5 GEN to the creator |
| Bond 1 withdrawal | `0x7f6b7278…` | 0.25 GEN to the round-1 initiator |
| Bond 2 withdrawal | `0x3aead0d4…` | 0.5 GEN to the round-2 initiator |

After the ladder the submission read back as `decision: APPROVE`,
`dispute_round_count: 2`, `active_dispute_id: 0`. This is the milestone's
central claim: an appeal can reverse a challenge and restore the reward.

---

## 9. Failure modes and limits

* **Only the loser may continue.** A party who won a round cannot appeal their
  own win. If the loser declines to continue, the ladder ends when the appeal
  window elapses.
* **A timeout favours the initiator.** It returns the bond and lets the
  initiator open the next round. It does not flip the decision. A griefer can
  therefore keep a dispute alive across rounds by paying each bond; the bond
  cost and the eight-open-dispute cap are the limits.
* **A round never re-reads the previous round's statement.** An appeal that
  merely repeats the original complaint without addressing the recorded
  outcome will be dismissed. This was measured, not assumed.
* **The model can be wrong.** A round is a bounded adjudication, not a court.
  The equivalence validator makes the result consensus-safe, not objectively
  correct.
* **The bond is not a penalty on the respondent.** A dismissed round pays the
  respondent; an upheld round pays the initiator. The bond makes frivolous
  rounds expensive, but it does not compensate the respondent for the work of
  defending beyond the bond itself.
* **Eight open disputes block the contract.** This is a global liveness bound.
  An adversary who can fund eight simultaneous disputes can delay new rounds
  until they are finalized or time out.
* **No value moves during filing, review, finalize or timeout.** Only the three
  `withdraw_*` methods transfer value, each against a recorded recipient.
* **A missing source contract cannot be adjudicated.** A round re-renders the
  submission sources; if a source is gone, the round is inconclusive rather
  than upheld or dismissed.

---

## 10. Related documents

* [Weighted rubric specification](rubric-spec.md) — how the decision being
  challenged was produced.
* [On-chain protocol reference](protocol.md) — exact method signatures and
  return shapes.
* [Threat model](threat-model.md) — adversarial cases and their enforcing
  rules.
* [Architecture](architecture.md) — the actors and the state model.
* [Milestone 2 evidence](MILESTONE-2.md) — the live ladder transactions.
