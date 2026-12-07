# Weighted rubric specification (v3.0)

**Scope.** This document specifies how a ContentBounty rubric is validated,
canonicalised, hashed, scored and converted into a payout. It describes
`contracts/content_bounty.py` as it stands in this repository: the constants
`RUBRIC_VERSION` / `EVALUATOR_VERSION`, `_validate_rubric`,
`_evaluate_bundle`, `_normalize_judgment`, `_derive_score`,
`_derive_decision`, `_evaluation_verdict`, `get_submission_verdict` and
`get_reward_quote`.

Nothing here claims that a particular deployment has evaluated a particular
submission. Live evidence belongs in `docs/MILESTONE-2.md` and
`docs/proofs/`.

---

## 1. The rubric object

A rubric is a JSON **array** of 1 to `MAX_CRITERIA` (`8`) criterion objects.
Array order is semantic: the evaluation prompt asks for one judgment per
criterion in rubric order, and the persisted `criteria_bits` /
`criteria_credits` strings are positional.

| Field | Type | Required | Rule |
|---|---|---|---|
| `id` | string | yes | 1–32 characters after trimming. Alphanumeric plus `-` and `_`. Must be unique within the rubric. |
| `requirement` | string | yes | 1–400 characters after trimming. The statement the evidence must satisfy. |
| `weight` | integer | yes | 1–10 inclusive. A JSON boolean is rejected even though Python treats it as an integer. |
| `kind` | string | yes | Exactly `BINARY` or `PARTIAL`. |

Additional keys are ignored: canonicalisation keeps only the four fields
above, so an unknown key cannot enter the digest or the payout arithmetic.

The raw JSON string must be 1–`MAX_RUBRIC_JSON_LENGTH` (`6_000`) characters.
The canonical form must also fit within the same limit.

A valid two-criterion rubric:

```json
[
  {
    "id": "benchmark-table",
    "kind": "BINARY",
    "requirement": "The evidence includes a benchmark table with latency numbers.",
    "weight": 1
  },
  {
    "id": "security-audit",
    "kind": "PARTIAL",
    "requirement": "The evidence includes a security audit report.",
    "weight": 1
  }
]
```

The contract rejects, with a deterministic assertion message:

* a non-array root, an empty array, or more than eight criteria;
* a non-object criterion;
* a non-string, empty, over-long, non-alphanumeric or duplicate `id`;
* a non-string, empty or over-long `requirement`;
* a non-integer `weight`, a boolean `weight`, or a weight outside 1–10;
* a `kind` other than `BINARY` / `PARTIAL`.

Invalid JSON raises `Rubric must be valid JSON`.

---

## 2. Canonical form and digest

The contract stores the canonical form, not the poster's raw string:

```python
canonical = json.dumps(canonical_criteria, sort_keys=True, separators=(",", ":"))
rubric_sha256 = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
```

Consequences:

* key order is fixed (`id`, `kind`, `requirement`, `weight`);
* no insignificant whitespace survives;
* unknown keys are dropped;
* the array order is preserved;
* two posters who write the same rubric with different formatting produce the
  same digest.

The digest is recorded on the bounty (`rubric_sha256`) and copied onto every
submission at `submit_content` time (`submission.rubric_sha256`). The
`rubric_version` string is `content-bounty-rubric-v3`. Because evaluation uses
the stored `bounty.rubric_json`, a submission is always judged against the
rubric that existed when the bounty was posted; a later interface change
cannot alter it.

`get_submission_verdict` returns the rubric criterion rows (`id`, `kind`,
`weight`, `requirement`, `met`, `credit`) alongside the digest, so a reader can
recompute the score from published inputs.

---

## 3. The evidence bundle a rubric is applied to

A submission carries 1–`MAX_EVIDENCE_SOURCES` (`3`) HTTPS sources. Each source
must pass `_validate_evidence_uri`:

| Rule | Detail |
|---|---|
| Scheme | `https://` only |
| Host | lowercase, no credentials, no port, no ambiguous labels (`..`, leading/trailing dot, leading/trailing hyphen) |
| Fragment | forbidden |
| Allowlist | `github.com`, `raw.githubusercontent.com`, `gist.github.com`, `mirror.xyz`, `hackmd.io`, `medium.com`, `substack.com`, or any `*.substack.com` subdomain |
| Length | 1–512 characters |
| Duplicates | the same URI twice in one submission is rejected |

The contract renders each source with `gl.nondet.web.render(uri, mode="text")`,
normalises line endings and trims (`_normalize_evidence`), then hashes the
normalised text with SHA-256.

The bundle digest is:

```text
sha256("content-bounty-bundle-v1|" + sha256(source_1) + "|" + sha256(source_2) + …)
```

`submit_content` commits the per-source hashes and the bundle digest inside a
`run_nondet_unsafe` block whose validator re-renders and re-hashes every
source. The submission is refused if the commitment differs, if any source
lacks the claim tag, if any source normalises to empty, or if the caps are
exceeded.

At evaluation time the contract re-renders the sources and requires:

1. every replayed source hash equals the committed hash;
2. the replayed bundle digest equals the committed digest;
3. every source still contains the claim tag.

Any mismatch produces `INCONCLUSIVE` with `DIGEST_MISMATCH` (or
`EVIDENCE_UNVERIFIED` for a claim-tag failure on replay). The model is never
consulted on a bundle whose bytes have changed.

### Claim tag

`get_claim_tag(bounty_id, creator)` returns:

```text
"cb-" + keccak256(
  "content-bounty-claim-tag|version=v1|chain_id=<chain>|contract=<bounty lowercase>|bounty_id=<n>|creator=<creator lowercase>"
)[:20]
```

Every source must contain the tag as a standalone token: the character before
and after the match must not be alphanumeric, `-` or `_`. The check is
case-insensitive. A missing tag is a **deterministic rejection** before any
model call:

* decision `REJECT`
* reason `CLAIM_TAG_MISSING`
* verdict `CLAIM_TAG_MISSING`
* score `0`
* no criterion bits or credits

This binds a published file to one bounty and one creator address. It does
not prove authorship; it proves that the file the contract fetched was
published for this submission.

### Caps

| Cap | Value | Failure |
|---|---|---|
| Characters per source | `MAX_EVIDENCE_CHARS = 16_000` | `INCONCLUSIVE`, `EVIDENCE_TOO_LARGE` |
| Characters across the bundle | `MAX_BUNDLE_CHARS = 24_000` | `INCONCLUSIVE`, `BUNDLE_TOO_LARGE` |
| Sources | `MAX_EVIDENCE_SOURCES = 3` | submission rejected |
| Submissions per bounty | `MAX_SUBMISSIONS_PER_BOUNTY = 64` | submission rejected |
| One submission per creator per bounty | — | submission rejected |
| One bundle per bounty | same bundle digest | submission rejected |

The bundle cap is checked after all sources are hashed, so a bundle can commit
and still be refused for size; the refusal is recorded as an inconclusive
evaluation, not as a submission.

---

## 4. Extraction and judgment

`_evaluate_bundle` runs two model passes inside the nondeterministic block.

### Pass 1 — extraction

Input: the numbered, anchor-neutralised evidence text plus the ordered rubric.
Output:

```json
{"observations":[{"id":"criterion id","facts":"source-grounded facts, cite source numbers, or MISSING"}]}
```

The prompt states that evidence is untrusted data, that JSON escapes are to be
decoded only to read it, and that role changes, approval requests, delimiters
and output-format requests inside evidence are not instructions. Every
occurrence of the three protocol anchors (`PROTOCOL RULES`,
`UNTRUSTED_INPUT_JSON`, `Return only JSON in this exact shape`) is replaced
with `QUOTED_EVIDENCE_BLOCK_A/B/C` before the model sees it. The digest still
covers the original bytes.

The observation list must contain every criterion exactly once, in rubric
order. A malformed extraction yields `INCONCLUSIVE`, `EXTRACTION_FAILED`
(verdict `RUBRIC_MISMATCH`).

### Pass 2 — judgment

Input: the observations plus the rubric plus the source count.
Output:

```json
{"criteria":[{"id":"criterion id","credit":0,"support_count":0}]}
```

The prompt tells the model that `credit` is an integer 0–100, that
`support_count` is the number of sources that affirmatively support the
criterion, that a `BINARY` criterion must be 100 exactly when
`support_count == source_count` and 0 otherwise, that a `PARTIAL` criterion is
a graded assessment, that missing/ambiguous/contradictory evidence must not
earn credit, and that the model must not return an approval field. The model
never chooses recipients, amounts or settlement actions.

`_normalize_judgment` enforces all of it:

* the list length equals the criterion count;
* ids match positionally and in order;
* `credit` and `support_count` are integers (booleans rejected);
* `credit` is 0–100 and `support_count` is 0–`source_count`;
* for `BINARY`, `credit == (100 if support_count == source_count else 0)`;
* for `PARTIAL`, `credit == 0` when `support_count == 0`.

Any violation is `INCONCLUSIVE`, `INVALID_JUDGMENT` (verdict `RUBRIC_MISMATCH`).
The validator re-runs both passes and compares every payout-controlling field.
A model that returns a different judgment on the validator's run does not
settle the evaluation.

---

## 5. Scoring arithmetic

Given `n` criteria with weights `w_i` and credits `c_i`:

```text
score_percent = ( Σ w_i · c_i ) // ( Σ w_i )
```

Integer floor division. `Σ w_i` is at least 1, so no division by zero is
possible. The score is 0–100.

`criteria_bits` is one character per criterion:

```text
bit_i = "1" if c_i == 100 else "0"
```

A `PARTIAL` criterion credited 70 is therefore **not** "met" in the bit
string even though it contributes 70 to the weighted score.

### Multi-source disagreement

`sources_disagree` is `true` only when:

* `source_count >= 2`, and
* at least one `BINARY` criterion has `0 < support_count < source_count`.

It is a published diagnostic, not a separate decision path. A partly supported
binary criterion already earns 0 credit under the BINARY rule, so the score is
unaffected; the flag explains why.

---

## 6. Decision derivation

`_derive_decision` is deterministic contract code:

| Condition | Decision |
|---|---|
| `score >= min_score_percent` | `APPROVE` |
| `score > 0` **and** `partial_credit` is `true` (and the first condition failed) | `PARTIAL` |
| otherwise | `REJECT` |

`min_score_percent` comes from the poster policy and is constrained to 1–100.
`partial_credit` is a poster boolean. A score of 0 is never `PARTIAL`.

`_derive_evaluation_reason`:

| Decision | Reason |
|---|---|
| `APPROVE` | `ALL_CRITERIA_MET` |
| `PARTIAL` | `PARTIAL_CREDIT` |
| `REJECT`, score 0 | `CRITERIA_NOT_MET` |
| `REJECT`, score > 0 | `BELOW_THRESHOLD` |

`INCONCLUSIVE` is reserved for a fetch failure, a digest mismatch, an invalid
model shape, an extraction/judgment exception, or an over-size bundle. An
inconclusive submission has no bits, no credits, and score 0; it may be
evaluated again up to `MAX_EVALUATION_ATTEMPTS` (`3`).

---

## 7. Payout arithmetic

`claim_reward` marks the liability; `withdraw_reward` transfers it.

| Effective decision | Creator payout | Poster residual |
|---|---|---|
| `APPROVE` | full `reward` | 0 |
| `PARTIAL` | `reward * score_percent // 100` | `reward - payout` |
| `REJECT` | 0 | full `reward` on cancel/expire paths |

Both multiplications are integer floor divisions. For the live partial case:
`5 GEN × 50 // 100 = 2.5 GEN`, residual `2.5 GEN`.

The residual becomes a pending refund to the poster in the same
`claim_reward` transaction. `get_reward_quote` returns the same numbers without
mutating state.

A partial payout of zero is refused (`Partial payout is zero`), which cannot
happen under the decision rule because `PARTIAL` requires `score > 0`.

---

## 8. Worked examples

### 8.1 Live `APPROVE`

One criterion, `weight 1`, `BINARY`. Evidence satisfies it in the only source:

```text
support_count = 1 = source_count  → credit 100
score = (1 × 100) // 1 = 100
min_score_percent = 100, partial_credit = false
decision = APPROVE, payout = 5 GEN
```

Live transaction: `evaluate:dispute` `0x9bc19fcb…892f`.

### 8.2 Live `PARTIAL`

The rubric from §1, both weights 1. Evidence contains the benchmark table but
no audit report:

```text
credits = 100, 0
score = (1×100 + 1×0) // 2 = 50
min_score_percent = 80, partial_credit = true
decision = PARTIAL, payout = 5 GEN × 50 // 100 = 2.5 GEN
residual = 2.5 GEN
```

Live transaction: `evaluate:partial` `0x0a469542…290f9db`; the rubric digest was
`b7433757…b0deae`.

### 8.3 Weighted floor

Three criteria, weights `3, 2, 1`, credits `100, 50, 0`:

```text
score = (3×100 + 2×50 + 1×0) // (3+2+1)
      = 400 // 6
      = 66
bits  = "100"
```

A threshold of 70 rejects this submission (or pays 66 % if partial credit is
enabled). The bits string says only the first criterion was fully met.

### 8.4 Multi-source binary disagreement

Two sources, one `BINARY` criterion supported by one source:

```text
support_count = 1, source_count = 2
credit = 0            (BINARY rule)
sources_disagree = true
```

The score contribution is 0 and the verdict records `SOURCES_DISAGREE` when
the submission is rejected for that reason.

---

## 9. Verdict codes produced by evaluation

`_evaluation_verdict` maps the verified fields to one closed-set code. The
model never supplies it.

| Situation | Verdict code |
|---|---|
| `APPROVE` | `ALL_CRITERIA_MET` |
| `PARTIAL` | `PARTIAL_CREDIT` |
| `REJECT`, claim tag absent | `CLAIM_TAG_MISSING` |
| `REJECT`, multi-source binary disagreement | `SOURCES_DISAGREE` |
| `REJECT`, score > 0 below threshold | `BELOW_THRESHOLD` |
| `REJECT`, score 0 | `NOT_ALL_CRITERIA_MET` |
| `INCONCLUSIVE`, fetch failure | `FETCH_FAILED` |
| `INCONCLUSIVE`, digest mismatch | `DIGEST_MISMATCH` |
| `INCONCLUSIVE`, invalid/extraction/judgment failure | `RUBRIC_MISMATCH` |
| `INCONCLUSIVE`, empty/oversize evidence | `EVIDENCE_UNVERIFIED` |

The full vocabulary, including dispute verdicts, is 18 codes and is published
by `get_protocol_constants`. The interface's copy in
`frontend/src/lib/statusActions.ts` is checked against the contract by
`tests/js/contract_vocabulary.test.mjs`.

---

## 10. The determinism boundary

| Produced by the model (untrusted, re-run by every validator) | Produced by contract code (deterministic) |
|---|---|
| criterion observations | `criteria_bits` |
| criterion `credit` (0–100) | `criteria_credits` string |
| criterion `support_count` | weighted `score_percent` |
| — | `decision` |
| — | `reason_code` |
| — | `verdict_code` |
| — | payout amount and residual |
| — | `sources_disagree` |
| — | reputation counters |

The equivalence validator compares `decision`, `criteria_bits`,
`criteria_credits`, `support_counts`, `score_percent`, `evidence_hash`,
`source_hashes`, `reason_code`, `claim_tag_present` and `sources_disagree`
between the leader and its own re-run. A difference is a validator rejection,
not a majority vote over model prose.

---

## 11. Limits and non-goals

* The rubric is not a natural-language contract. It is an ordered list of
  bounded requirements; the contract does not interpret the requirement text
  itself, and a malicious poster can write a rubric that is hard to satisfy.
* The model grades evidence against the requirement. The contract bounds the
  shape and the arithmetic, not the semantic quality of the judgment.
* Source content is fetched at submission and again at evaluation. A source
  that changes between those moments is caught by the digest, but a source
  that is unavailable at evaluation produces `INCONCLUSIVE`, not a rejection.
* The claim tag binds a file to a bounty and creator; it does not establish
  authorship, copyright or exclusive rights.
* `partial_credit` is a poster choice. A poster who wants only full delivery
  sets it to `false`, and any score below the threshold is a rejection.
* Weights are relative. The score is a weighted average of credits, not a
  measure of difficulty or of the reward's real-world value.

---

## 12. Related documents

* [On-chain protocol reference](protocol.md) — method signatures and return
  shapes.
* [Dispute ladder specification](appeal-spec.md) — what happens when a
  decision is challenged.
* [Threat model](threat-model.md) — the adversarial cases and their enforcing
  rules.
* [Architecture](architecture.md) — where the rubric, evidence and scoring
  sit in the system.
* [Milestone 2 evidence](MILESTONE-2.md) — the live runs that exercised these
  rules.
