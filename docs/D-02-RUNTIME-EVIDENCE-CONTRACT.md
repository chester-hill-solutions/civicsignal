# D-02 runtime evidence contract (issue #4)

**Status:** proposal for Chief of Staff decision. Local only: no product code changed, no hosted calls, no deploy.
**Base:** `origin/main` `724e9da` (2026-12-07).
**Author:** worker `ses_db12d3fd9ffeqjPQmTOu1ljWTk` (CivicSignal agent).
**Related:** `docs/BLOCKERS.md:45` (D-02 gate), `docs/V1-EVALUATION.md:419` (review procedure), `docs/PLAN.md:555,735,1583` and `docs/RECONCILED-PLAN.md:200,234,353` (issue #4 scope), issue #4.
**Evidence basis:** the issue body is hosted and was not read in this local slice. The contract is derived from the local references above, the code, and the D-02 packet.

## 0. Summary

The runtime validates citation **destinations**, not claims. An answer that cites a retrieved URL is accepted even when the sentence attached to it is unsupported. The recorded probe returned HTTP 200 for “Canada has exactly two provinces” with the retrieved section 35 URL, and HTTP 502 only when the same claim carried a URL outside the retrieved set (`docs/V1-RELEASE.md:1546`; earlier reproduction at `:1389`). The offline D-02 review can judge support, but it runs after capture and does not constrain what the runtime returns.

This proposal defines:

- what a factual segment is;
- what runtime evidence must accompany a cited claim;
- what is validated inside the successful-usage boundary;
- failure and refusal semantics;
- the test matrix.

Recommendation in one line: adopt the evidence envelope and refusal semantics now (phase 0), add deterministic per-claim citation and exact-excerpt binding next (phase 1), and keep semantic support with the independent reviewer rather than a second hosted model unless a budget is explicitly approved.

## 1. Current state

### 1.1 Runtime path

`/api/chat` is wired at `src/index.ts:102-110`: the request is parsed, then `runBillableChat` wraps `runChat`.

`runChat` (`src/routes/chat.ts:357`):

1. re-parses the request and checks provider, model, and key presence;
2. retrieves material through `deps.retrieve`;
3. builds `cited` from the brief (`citedItemsFromBrief`, `src/routes/chat.ts:129-150`; items without a title are dropped at `:132`; text is `body ?? excerpt ?? ''`);
4. when `cited.length === 0`, returns a canned refusal with `generation: { status: 'skipped', reason: 'no-retrieved-material' }` (`src/routes/chat.ts:388-400`);
5. otherwise reserves one usage unit (`src/routes/chat.ts:401`) and calls `chatByok` with `validateAnswer: (answer) => validateAnswerCitationLinks(answer, cited.map((item) => item.citationUrl))` (`src/routes/chat.ts:409`).

`validateAnswerCitationLinks` (`src/routes/chat.ts:204`) is explicitly a destination check: link destinations must equal retrieved URLs, markdown must be well formed, and at least one link must exist. It does not read whether the sentence is supported.

`chatByok` (`src/byok.ts:297`) performs the provider exchange. The `validateAnswer` callback runs at `src/byok.ts:354`; a throw is folded into a `GenerationValidationError` carrying a closed-enum code from `GENERATION_VALIDATION_CODES` (`src/byok.ts:50-61`). `GenerationFailureError` (`src/byok.ts:89`) exposes only provider, phase, upstream status, and, for `response-validation`, the code. `errorResponse` (`src/http.ts:111`) copies only those bounded fields (`:121-132`).

### 1.2 Successful-usage boundary

`runBillableChat` (`src/metering.ts:61`) reserves one unit immediately before provider work (`reserveGeneration`, `:73`), releases it when the work throws (`:97`), and calls `recordSuccessfulBillable` only after the work resolves (`:137`). Therefore:

- a validation rejection after the provider answered is **not billed** by CivicSignal;
- the caller's own provider charge for that generation is **not refundable** by CivicSignal;
- a check is “inside the boundary” when its failure prevents the response from being returned and prevents the usage unit from being consumed.

### 1.3 Offline evidence contract

`src/eval/chat-claim-evidence.ts` defines plan, capture, and review artifacts. A review segment is a discriminated union (`:27`): `non-factual` (text) or `fact` (text, verdict, evidence[]). `verifyChatClaimEvidence` (`:185`) checks target binding, recorder/reviewer independence, exact request/answer/capture hashes, contiguous answer coverage (`:235-240`), answer/refusal invariants (`:244-245`), and per-claim verdict and evidence (`:248-252`). The eight preregistered cases are in `src/eval/data/v1-chat-claim-cases.json`.

### 1.4 D-02 packet state (2026-12-06)

From `docs/evidence/2026-12-06/d02-capture-packet.md` in the `civicsignal-d02` worktree and its `dist/evaluation/d02-2026-12-06/` artifacts:

- 8 preregistered cases, 6 captured. Election EN and FR are incomplete: HTTP 502, generation phase `response-validation`, upstream 200. No answer was captured.
- The review file holds 7 cases. The checker on the packet returns `{"ready":false,"reviewedCases":0,"supportedClaims":0,"issues":[{"code":"missing-case","input":"capture","caseId":"chat-evidence-election-appointment-en"},{"code":"missing-case","input":"capture","caseId":"chat-evidence-election-appointment-fr"},{"code":"missing-case","input":"review","caseId":"chat-evidence-election-appointment-fr"}]}`, exit 1.
- Baseline suites on pinned Bun 1.3.5: `test/chat-claim-evidence.test.ts` 30 passed; `test/chat.test.ts` 166 passed.

The packet separates the two failure classes this contract must keep apart: a **product** failure (a generated answer rejected by response validation) and a **missing evidence** failure (no capture or review for a case).

## 2. Definitions

### 2.1 Factual segment

A **factual segment** is the smallest contiguous span of the answer text that asserts a proposition about the world which is truth-evaluable and checkable against retrieved material.

Normative rules:

1. Segments are ordered, contiguous, non-overlapping, and cover the entire answer exactly once. Offsets are UTF-16 code-unit offsets, because the offline checker compares with `String.prototype.startsWith(text, offset)` (`src/eval/chat-claim-evidence.ts:231-240`).
2. A segment is `fact` only if removing it would remove an assertion. Headings, list markers, pure citation spans, and formatting are `non-factual`.
3. A span that mixes an assertion with a non-assertion is split until each part is minimal. “Smallest” is about assertion boundaries, not character count.
4. A refusal is non-factual only when it asserts nothing about the subject. “I could not find the answer” is non-factual. “The Privacy Act does not apply to X” is factual, even inside a refusal.
5. A hedged sentence (“likely”, “may”) still asserts a proposition and is factual.
6. Citation markup is never part of the claim text. A citation span is `non-factual`, attached to the claim it follows or is embedded in. Coverage still includes it.
7. Language does not change the rules. French typography (guillemets, non-breaking space before `?` and `:`) is preserved exactly; offsets count it as written.
8. A question or instruction in the answer (“Do you want the section?”) is non-factual. A meta statement about the answer (“I cite section 4”) is non-factual unless it also asserts something about the world.

Examples (synthetic, matching the vocabulary already used by the tests):

- `fact`: “Rule A applies.”
- `fact`: “La règle A s’applique.”
- `non-factual`: `[Source](https://example.invalid/test-act/1)`
- `non-factual`: “There is not enough evidence to answer.”
- `fact` inside a refusal: “The Act does not cover that ferry timetable.”

### 2.2 Cited claim

A **cited claim** is a factual segment carrying at least one **resolved citation** and at least one **bound excerpt**:

- resolved citation: a citation destination in the segment, or in the citation span immediately attached to it (not elsewhere in the answer), that exactly equals a retrieved item's `citationUrl` (exact spelling, no normalization);
- bound excerpt: an exact substring of that retrieved item's text, with offsets, presented as the claim's support.

A URL is provenance, not support. The contract keeps those words distinct.

### 2.3 Runtime evidence envelope

The machine-readable record the runtime can produce for one answer without trusting model prose:

```
{
  target: { candidate, revision, provider, model },
  requestSha256, answerSha256,
  outcome: 'answer' | 'refusal',
  retrieved: [{ index, corpusId, citationUrl, titleSha256, textSha256, textLength, redistribution }],
  segments: [{ index, kind: 'fact' | 'non-factual', start, end, textSha256 }],
  claims: [{ segment, citations: [{ retrievedIndex, citationUrl }],
             evidence: [{ retrievedIndex, excerptSha256, excerptStart, excerptEnd }] }],
  validation: { code?, phase?, upstreamStatus? },
  usage: { operationId, reservation: 'none' | 'held' | 'settled' | 'released' }
}
```

Rules: every field is a closed enum, an offset, a hash, or copied from the retrieved item. Nothing is derived from the answer except its own hash and segment offsets. No key, prompt, answer text, or retrieved body appears in logs or failure metadata (the exclusion stated in `docs/V1-OPERATIONS.md:465-500`).

### 2.4 Three levels of “validated”

Never conflated:

- **V0 provenance:** the citation destination is a retrieved URL (today).
- **V1 binding:** the claim is attached to the right citation and its excerpt is an exact substring of that retrieved text.
- **V2 support:** the excerpt actually entails the claim. This is a judgment. Only the independent reviewer records it; a second model judge would be a hosted, non-deterministic opinion, not proof.

## 3. The contract

### 3.1 Per-claim requirements

1. Every factual segment has at least one resolved citation.
2. Every resolved citation has at least one bound excerpt.
3. Every bound excerpt is an exact substring of the cited retrieved item.
4. A citation in another paragraph, or after a different claim, does not support this claim (adjacency rule).
5. When two retrieved items share a URL, binding is by retrieved index and the envelope records which one. URL-only binding is ambiguous and rejected.
6. A retrieved item with empty text can be a destination but cannot support a claim.
7. The envelope never records `support: true`. The strongest runtime value is `bound`; `supported` belongs to the reviewer.
8. An answer with zero factual segments is a refusal and must be classified as one; a refusal with a factual segment fails.

### 3.2 Inside the successful-usage boundary (blocking)

These failures throw `GenerationValidationError` with a closed code, return HTTP 502 `UPSTREAM_UNAVAILABLE`, and release the usage reservation:

- existing request, provider, model, and key checks;
- existing answer-shape, key-echo, markdown, destination, and at-least-one-link checks;
- segmentation coverage and ordering (rule 2.1.1);
- answer/refusal invariants (2.1.4, 3.1.7, 3.1.8);
- per-claim citation resolution (3.1.1, 3.1.2);
- exact-excerpt binding (3.1.3);
- adjacency and duplicate-URL ambiguity (3.1.4, 3.1.5).

Reuse the offline checker vocabulary (`src/eval/chat-claim-evidence.ts:90-94`) instead of inventing a second one: `incomplete-answer-coverage`, `missing-factual-claims`, `refusal-contains-claims`, `missing-claim-evidence`, `uncaptured-evidence`. Add only `missing-claim-citation` for a factual segment with no citation. `unsupported-claim` stays reviewer-only and must never be emitted by the runtime.

### 3.3 Outside the boundary (recorded, never blocking in this slice)

- V2 semantic support and verdicts.
- Answer helpfulness, tone, completeness.
- Whether the model chose the best source.
- Hosted route and MCP checks, and the D-02 capture itself.

A 200 response must never be described as “verified”, “supported”, or “fact-checked”. If the API exposes the envelope, the honest value is `support: 'unreviewed'`.

### 3.4 Failure and refusal semantics

| Situation | Response | Evidence | Usage |
| --- | --- | --- | --- |
| No retrieved material | 200 canned refusal | `outcome: refusal`, no claims, `generation: skipped` | no reservation, no provider call |
| Provider transport, timeout, or HTTP failure | 502 | `phase`, `upstreamStatus` when a response was observed | reserved then released |
| Answer shape, key echo, malformed markdown, non-retrieved destination, or no links | 502 | closed `validationCode` under `response-validation` | reserved then released |
| Factual segment with no citation | 502 | `missing-claim-citation` | reserved then released |
| Citation present, excerpt absent | 502 | `missing-claim-evidence` | reserved then released |
| Excerpt not an exact substring of the cited item | 502 | `uncaptured-evidence` | reserved then released |
| Refusal containing a factual segment | 502 | `refusal-contains-claims` | reserved then released |
| Answer with no factual segments | 502 | `missing-factual-claims` | reserved then released |
| Coverage gap or overlap | 502 | `incomplete-answer-coverage` | reserved then released |
| Claim bound but semantically doubtful | 200 | envelope `support: unreviewed`; reviewer decides | settled |
| Generation skipped for no material | 200 | as above | no reservation |

The D-02 election cases are row 3: the provider answered (upstream 200) and response validation rejected the answer. They are product failures, not provider failures. They consumed the caller's provider call but no CivicSignal usage unit.

### 3.5 What the contract must never do

- Never infer a verdict from the presence of a URL.
- Never derive a diagnostic code from answer text, provider payload, or key material (`src/byok.ts:50-61`).
- Never put prompt, answer, provider body, or key material into board, repl, git, logs, or chat.
- Never widen the licence gate: evidence excerpts come from the already-gated `cited` text.

## 4. Options and trade-offs

| Option | What it validates | Strengths | Costs and risks |
| --- | --- | --- | --- |
| **A. Envelope only** (phase 0) | V0 today; records segments, citations, usage | no prompt change, deterministic, ships now, gives D-02 the data | does not close issue #4 alone |
| **B. Deterministic binding** (phase 1) | V1 by sentence segmentation and citation adjacency; exact excerpt only when the model quotes | local, no model cooperation, testable | paraphrase claims usually have no exact excerpt; either false rejects or a toothless excerpt rule |
| **C. Model-declared inventory** (phase 1') | V1 on a structured `claims[]` block the model emits | matches the offline review shape; excerpts can be exact; mechanical checks catch fabrication | prompt and model change, more output tokens; the model can omit a claim, and omission is not detectable without a reviewer |
| **D. Second-model judge** | V2-ish | catches paraphrase | hosted spend, non-determinism, new prompt-injection surface; not local-only |

Trade-offs:

- A alone is honest but leaves the known false-claim 200 in place.
- B without model cooperation cannot reliably prove excerpt support for paraphrase. Enforcing exact quotes changes answer style and may increase refusals.
- C gives the checker real material while keeping the model untrusted: every excerpt is verified against retrieved text, every citation against retrieved URLs, and no verdict is accepted from the model.
- D is the only option that could approximate V2 at runtime, and it violates the local-only constraint of this slice. It should be a separate budgeted decision.

**Recommendation:** A now, then C with B's deterministic segmentation as fallback, and no D in this slice.

1. **Phase 0 (this proposal):** define terms; add the envelope internally; fix refusal semantics so a pure refusal may omit a link when material exists; add metering-boundary tests. No prompt change.
2. **Phase 1:** request a structured claim inventory with exact quotes; validate coverage, citation resolution, excerpt substrings, and refusal invariants; fail closed on V1 violations. Keep `support: unreviewed`.
3. **Phase 2:** only if the product owner wants runtime V2, decide a hosted judge budget explicitly. Otherwise the reviewer remains the only source of `supported`.

## 5. Test matrix

Baseline before changes, pinned Bun 1.3.5: `test/chat-claim-evidence.test.ts` 30 passed; `test/chat.test.ts` 166 passed.

| Layer | File | Case | Expected |
| --- | --- | --- | --- |
| Unit, definitions | `test/chat-claim-evidence.test.ts` | EN and FR answer segmented into fact and citation spans; concat equals answer | coverage holds |
| Unit | same | refusal text with zero facts | valid refusal |
| Unit | same | refusal containing “The Act does not cover X” | `refusal-contains-claims` |
| Unit | same | two retrieved items share a URL | index disambiguates; URL-only binding rejected |
| Unit | same | empty-text retrieved item cited | citation resolves; evidence cannot bind |
| Unit, runtime | `test/chat.test.ts` | false claim plus valid retrieved URL (the `:1389` / `:1546` probe) | never reported as supported; after phase 1, `missing-claim-evidence` |
| Unit, runtime | same | claim links to a URL from another paragraph | adjacency failure |
| Unit, runtime | same | refusal with material and no link | allowed (no `no-links`) |
| Unit, runtime | same | citation inside a code span | not evidence (existing rule) |
| Unit, provider | `test/byok.test.ts` | new codes are closed-enum and only under `response-validation` | code survives; unknown code dropped |
| Unit, boundary | `test/metering.test.ts` (new) | validation throw after reserve | `releaseMonthly` called; `consumeMonthly` not called |
| Unit, boundary | same | success after reserve | consume once; operation id stable |
| Unit, boundary | same | generation skipped | no reserve |
| Unit, envelope | `test/chat-evidence-contract.test.ts` (new) | envelope has no answer text, prompt, key, or provider body | absent by field scan |
| Property | same | random answer strings and segmentations | accepted iff concat equals answer |
| Bilingual | `test/chat-claim-evidence.test.ts` | FR refusal and FR answer | same invariants |
| Operator-local | `dist/evaluation/d02-2026-12-06` | replay the checker on the packet | exactly the three recorded missing-case issues; not committed |

The real D-02 answers are private and must not be committed as fixtures. Tests use synthetic text with the same shape.

## 6. Acceptance criteria for issue #4

1. This contract is reviewed and accepted (or amended) by the product owner.
2. Phase 0 envelope and refusal semantics implemented with tests; the existing 196 tests stay green.
3. Phase 1 blocking checks implemented with the applicable matrix rows; a V1 violation returns 502 with a closed code and releases the usage unit.
4. The false-claim probe no longer returns a 200 that presents the claim as verified; the strongest runtime label is `unreviewed`.
5. All eight D-02 cases have a capture and an independent review, or the incomplete cases are explicitly recorded as product failures.
6. Hosted checks (successful Zen generation, exact-candidate HTTP and MCP routes) are recorded separately. They are environmental and cannot be closed locally.

## 7. Open decisions

1. **Blocking or labelling:** should a claim with no bound evidence be a 502 (fail closed) or a 200 labelled `unreviewed`? Recommendation: 502 for V1 violations; label only for V2 uncertainty.
2. **Surface:** internal envelope only, or an additive API field? Recommendation: internal first; add a field when a consumer exists.
3. **Refusal link waiver:** should a pure refusal skip the current at-least-one-link rule when material exists? Recommendation: yes, and test it in both languages.
4. **Code namespace:** extend `GENERATION_VALIDATION_CODES` or add a separate claim namespace? Recommendation: extend, because `errorResponse` already filters by the closed enum and phase.
5. **Hosted judge:** not now. If ever, it needs its own budget and a D-02-style review.

## 8. Exact references

| Topic | Path and lines |
| --- | --- |
| Chat route and Citation validator | `src/routes/chat.ts:157` (prompt), `:204` (destination-only validator), `:298` (result shape), `:357` (runChat), `:388-400` (skipped generation), `:401` (reserve), `:409` (validateAnswer wiring) |
| Provider boundary | `src/byok.ts:50-61` (closed codes), `:89` (bounded failure), `:297` (chatByok), `:354` (validateAnswer call) |
| Usage boundary | `src/metering.ts:61` (runBillableChat), `:73` (reserve), `:97` (release), `:137` (record success) |
| Error surface | `src/http.ts:111-140` |
| API wiring | `src/index.ts:90-110`, `:146` |
| Offline evidence | `src/eval/chat-claim-evidence.ts:27` (segment union), `:90-94` (issue codes), `:120` (prepare), `:185` (verify), `:231-252` (coverage, invariants, claims) |
| Registered cases | `src/eval/data/v1-chat-claim-cases.json` (8 cases) |
| Procedure | `docs/V1-EVALUATION.md:419` |
| Gate | `docs/BLOCKERS.md:45` |
| Known probe | `docs/V1-RELEASE.md:1389`, `:1546` |
| BYOK operations and exclusions | `docs/V1-OPERATIONS.md:465-500` |
| Public endpoint text | `services/home/app/api-docs-content.ts:57` |
| Checker CLI | `scripts/check-chat-claim-evidence.ts` |
| Packet generator | `scripts/prepare-chat-claim-preregistration.ts` |
| Existing tests | `test/chat.test.ts`, `test/chat-claim-evidence.test.ts`, `test/byok.test.ts` |
| D-02 packet (worktree, not main) | `civicsignal-d02:docs/evidence/2026-12-06/d02-capture-packet.md`; `dist/evaluation/d02-2026-12-06/*.json` |

## Appendix A. Worked segmentation sketch

Synthetic answer:

```
The Privacy Act requires a direct link. [Privacy Act s. 4](https://example.invalid/p-21/s4)
```

| # | kind | text | claim | citation |
| ---: | --- | --- | --- | --- |
| 1 | fact | `The Privacy Act requires a direct link. ` | yes | attached: segment 2 |
| 2 | non-factual | `[Privacy Act s. 4](https://example.invalid/p-21/s4)` | no | resolves to retrieved index 0 |

A refusal:

```
I could not find that in the retrieved material.
```

| # | kind | text |
| ---: | --- | --- |
| 1 | non-factual | whole answer |

The second example is a valid refusal with zero claims. The first is an answer with one cited claim. If the retrieved index 0 text does not contain an exact excerpt offered for segment 1, the claim fails V1 even though its URL resolves.
