# Issue 4 runtime evidence contract

**Status:** design proposal, 2026-12-07. Local only: no hosted calls, no capture, no deploy, no code.
**Decision needed:** approve a runtime contract for claim evidence on `/api/chat`, or approve a measurement slice first.
**Who decides:** the product owner for the contract (`docs/PLAN.md` line 1583); API owner for the response shape.
**Builds on:** `docs/decisions/2026-12-07-D-02-capture-plan.md` (W3 packet), section "Issue-4 contract options". This file does not repeat the capture plan.

## Problem statement

The chat runtime validates citation destinations, not claim support. `validateAnswerCitationLinks` in `src/routes/chat.ts` says so in its own comment: "Check link destinations only. This does not check whether the text supports a claim." A model answer is accepted when every link points at a retrieved item, even when the sentence around the link asserts something the retrieved text does not say.

Observed evidence:

- November 28 working-tree probe: with an archived Fisheries Act section 35 provision as context, an Anthropic response stub returned "Canada has exactly two provinces" with the section 35 URL. `/api/chat` returned HTTP 200. The same claim with a URL outside the retrieved set returned HTTP 502. A supported control with the retrieved URL returned HTTP 200. Source: `docs/V1-RELEASE.md`, section "November 28 code assessment reconciliation"; `docs/PLAN.md` line 1583.
- Earlier local probe V1-08: a generation stub returned an invented entitlement with a valid retrieved link; chat accepted it with HTTP 200. Source: `docs/V1-RELEASE.md` V1-08 row.
- The product owner's review requirement: any unsupported or unreviewed claim blocks chat acceptance. Source: `docs/PLAN.md`, "Decisions still required" (D-02).

The gap is narrow and reproducible: **a valid retrieved URL is treated as evidence for the sentence that carries it.** Issue 4 asks what evidence the runtime must attach to a claim before the claim can be accepted.

## Constraints carried into the design

- The BYOK key is the caller's. It is used for at most one upstream generation call and is never stored or logged (`src/byok.ts`; `src/routes/chat.ts`). A runtime verifier cannot make a second model call with it.
- `validateAnswer` runs inside the provider exchange deadline (`src/byok.ts`, `chatByok`). A verifier that is slow, or that needs another provider round trip, is not admissible.
- The retrieved material is already licence-gated before generation (`src/routes/chat.ts`; `src/byok.ts`, `citedItemsFromBrief`). `CitedItem` carries `text` (as permitted), `citationUrl`, `corpusId`, `source`, `publishedAt` and `redistribution`.
- The response exposes `answer: string` and a separate `cited` array. Internal checks or additive metadata preserve the contract; a new structured response needs an explicit compatibility decision (`docs/PLAN.md`).
- The offline checker already models the evidence we want: claim segments, a verdict, and `{sourceUrl, excerpt}` pairs checked against captured retrieved text (`src/eval/chat-claim-evidence.ts`; `scripts/check-chat-claim-evidence.ts`).

## Terms

- **Retrieved set** `R`: the `CitedItem` list passed to the model for this request, each with an exact `citationUrl` and the exact `text` the model saw.
- **Claim unit**: a deterministic span of the answer (sentence, list item or heading) produced by the segmenter. The unit is the unit of evidence; the checker uses the same span idea (segments must concatenate to the exact answer).
- **Excerpt**: an exact substring of a retrieved item's `text`. Matching is exact code-unit comparison, no Unicode normalization, no case folding.
- **Support**: a claim unit is supported when it carries a retrieved URL and at least one excerpt from that same item that meets the option's overlap rule.

## Contract options

Each option is cumulative on the current URL-destination check. Option letters map to the W3 packet: **A = W3 Option 2**, **B = W3 Option 3**, **C = W3 Option 1**. D is an additional advisory variant.

| | Evidence attached to an accepted claim | Rejects | Cost / latency |
| --- | --- | --- | --- |
| **A. URL binding plus provenance** | `sourceUrl`, `retrievedAt` (`brief.generatedAt`), `sourceTextSha256`, `claimSha256` | A link that is malformed, unretrieved, or glued to another token; an answer with no link. **Does not reject the November 28 probe.** | Near zero: one URL-set lookup per link, one SHA-256 per cited item and per claim. Milliseconds. |
| **B. Hybrid: URL binding plus exact excerpt per factual claim (recommended)** | Everything in A, plus `excerpt`, `excerptStart`, `excerptEnd`, `excerptSha256`, and a mechanical `verdict: supported` for each fact unit | Everything A rejects, plus: a fact unit with no exact excerpt; an excerpt that exists only in a different retrieved item than the cited URL; an excerpt shorter than the minimum; a fact unit with no link. Refuses the whole answer when any fact unit fails. | Same order as A plus substring search. Typical answer and context: negligible. Worst case needs caps (below). No extra tokens, no extra provider call. Main cost is false refusals, not milliseconds. |
| **C. Strict full-claim support** | Everything in B, plus ordered coverage: the whole fact unit, modulo citation markup and a fixed connective allowlist, must be covered by excerpts from the cited item | Everything B rejects, plus any explanatory text, connective, paraphrase or inference not present in the source. | Highest refusal rate. The user pays for generation and receives a refusal; no automatic retry. Likely unusable without a semantic verifier, which the one-call BYOK boundary excludes. |
| **D. Advisory evidence envelope** | Everything in A and B, but the answer is returned even when a fact unit is unsupported; the envelope records `supported` / `unsupported` and a reason code | Only the current URL violations (if kept). Never refuses on claim-support grounds. | Lowest false refusal, near-zero latency. Does not close the runtime gap; improves review and measurement. |

### Option A detail

Accepted claim evidence is provenance, not support. It answers "which retrieved item, when, and with what text hash?" It cannot distinguish the probe's false claim from a true one because both cite a retrieved URL. This is the W3 Option 2 risk: the observed false-claim-with-valid-URL acceptance remains possible.

### Option B detail

The minimal support rule:

1. Segment the answer into claim units.
2. Classify a unit as non-factual only when it is: empty; a Markdown heading or horizontal rule; a line that is only a citation link; or an exact fixed refusal sentence. Everything else is a fact candidate.
3. For each fact unit:
   - Every link destination in the unit must be in `R` (the current check already rejects any unretrieved destination anywhere in the answer).
   - At least one link in the unit must be in `R`.
   - At least one quoted span in the unit (straight or curly quotes, French guillemets, or a Markdown blockquote line) must be an exact substring of the `text` of the item whose URL the unit cites. An excerpt must not be satisfied by a different retrieved item.
   - The excerpt must be at least `MIN_EXCERPT_CHARS` (proposed 40) after trimming. The value is a decision, not a measurement.
4. Every fact unit passes → accept, attach evidence. Any fails → refuse the whole answer; do not display supported fragments beside unsupported ones.

Why quoted spans rather than the whole sentence: the licence gate already requires verbatim quotation for cite-only material (`src/byok.ts`, `corpusInstruction`), and a paraphrase cannot be mechanically checked without a semantic verifier. Requiring a quote keeps the rule deterministic. It also means the system prompt must change: today it says "Every statement must be traceable to one of the items below. Give the citation link." (`src/routes/chat.ts`, `buildSystemPrompt`). Option B needs "quote the supporting span verbatim, then explain", for every corpus, or the refusal rate will be dominated by paraphrases.

Residual limit, stated plainly: a true quote plus a false inference in the same unit still passes if the unit contains one valid excerpt. Option B closes "claim with a URL but no support"; it does not prove the inference. The D-02 independent review remains required. Option C is the only option that attacks the inference mechanically, and it does so by refusing paraphrase.

### Cost and latency bounds for B

- Compute is local string work: one segmenter pass, one `indexOf` per quoted span in the cited item, one SHA-256 per cited item and per excerpt. No network, no model.
- Caps are needed so a pathological answer cannot consume the provider deadline: at most 256 claim units (the checker's `MAX_SEGMENTS`), at most 16 excerpts per unit, at most 8 KiB per excerpt, and only the cited item's text is searched per unit.
- The worst case is answer length × cited text length. Typical chat context is far below the limits, but the exact p95 must be measured locally with a stub before enabling refusal. No measurement is claimed in this proposal.
- The real cost is a refused generation the caller paid for. There is no automatic retry, so a false refusal is a failed request, not a hidden retry.

## Recommended contract

**Option B, the W3 packet's Option 3, with the refinements below.** It is the smallest deterministic contract that closes the observed gap: it reuses the checker's own evidence vocabulary (segment, verdict, `{sourceUrl, excerpt}`), needs no second model call, and stays inside the licence boundary because the excerpt is already text the model was given.

Refinements to the W3 wording:

- Bind the excerpt to the **same item** as the cited URL, not merely to the retrieved set.
- Require a **quoted** span, with a minimum length, rather than any overlap.
- Refuse the **whole answer**, never render a partially supported one.
- Change the system prompt to ask for a verbatim anchor, or the option is a false-refusal generator.
- Measure the refusal rate on the eight preregistered bilingual cases and a paraphrase set **before** making refusal the default. If the rate is unacceptable, ship D first and keep B behind a flag.
- Scope question: if open-licensed corpora must remain summarisable, apply B to claims citing `cite-only` and `metadata-only` items and use D for `open` items. That leaves a gap for open material; the alternative is requiring quotes from every corpus. The product owner should choose.

## Evidence envelope (proposed)

Additive to `ChatResult`; not a replacement for `answer` or `cited`:

```text
claims: [{
  index,                 // 1-based, matches the segment order
  textSha256,            // SHA-256 of the exact unit text
  kind: "fact" | "non-factual",
  verdict: "supported" | "unsupported",
  reason?: "no-link" | "unretrieved-link" | "no-excerpt" | "cross-source-excerpt"
         | "excerpt-too-short" | "uncovered-claim",
  evidence: [{
    sourceUrl,           // exact citationUrl of the cited item
    excerpt,             // exact substring of that item's text
    excerptStart,        // offset in the item text
    excerptEnd,
    excerptSha256,
    sourceTextSha256,    // SHA-256 of the exact text the model saw
    retrievedAt,         // brief.generatedAt; provenance, not a freshness proof
    corpusId
  }]
}]
```

`retrievedAt` is the brief assembly time, because the runtime has no per-item network timestamp. The brief response does not expose the corpus revision; adding it would be a separate additive change and is not assumed here.

## Refusal behaviour and compatibility

The current validator throws, and `chatErrorResponse` turns that into HTTP 502 `CHAT_FAILED` (`src/routes/chat.ts`). That conflates a claim failure with a provider failure and gives the caller no reason. Three shapes are possible:

1. **Keep 502** with a stable internal reason code in logs. Most compatible; worst UX.
2. **HTTP 200 with a fixed refusal answer** ("The retrieved material does not support the generated answer.") and the evidence envelope, omitting the unsupported text. Best UX; changes response semantics and needs the compatibility decision.
3. **HTTP 200 with the answer plus advisory verdicts** (Option D). No refusal, no safety.

This proposal does not choose between 1 and 2; that is the API owner's decision. It does recommend never returning unsupported text as if it were supported.

## Acceptance tests

Local tests with stubs only; no hosted calls. Names are proposed test titles.

### Option A

| Test | Expected |
| --- | --- |
| `accepts a claim with a retrieved URL and attaches provenance` | 200; evidence has the exact `sourceUrl`, `retrievedAt = brief.generatedAt`, and `sourceTextSha256` equal to SHA-256 of the cited text. |
| `refuses a link outside the retrieved set` | Existing behaviour: 502. |
| `refuses an answer with no link` | Existing behaviour: 502. |
| `documents that URL binding alone accepts the November 28 false claim` | 200 for "Canada has exactly two provinces" with the section 35 URL. This test is the gap; it must change when B lands. |

### Option B

| Test | Expected |
| --- | --- |
| `refuses a factual claim with a retrieved URL but no exact excerpt` | The November 28 probe is refused with reason `no-excerpt`. |
| `accepts a claim that cites a retrieved URL and quotes an exact span` | 200; verdict `supported`; excerpt equals the quoted text and is a substring of that item. |
| `refuses an excerpt found only in a different retrieved item` | Refused with `cross-source-excerpt`. |
| `refuses an unquoted paraphrase of a retrieved provision` | Refused with `no-excerpt`. Documents the false-refusal cost. |
| `refuses an excerpt shorter than the minimum` | Refused with `excerpt-too-short`. |
| `refuses the whole answer when one fact unit is unsupported` | No partial answer in the response. |
| `attaches retrievedAt and both hashes to every accepted claim` | Values match the brief time and SHA-256 of the cited text and excerpt. |
| `does not treat headings, list markers or the fixed refusal sentence as claims` | Those units are `non-factual`; they add no evidence requirement. |
| `does not add retrieved text beyond the excerpts already allowed in cited` | Response contains no new source text outside `cited` and the excerpts. |
| `stays within the validator budget on a maximum-size answer and context` | p95 overhead below the agreed threshold; no provider timeout. Threshold to be set from a local measurement. |

### Option C

| Test | Expected |
| --- | --- |
| `accepts a claim fully covered by ordered excerpts from the cited item` | 200. |
| `refuses a claim with an explanatory connective outside the source` | Refused with `uncovered-claim`. |
| `refuses a paraphrase of a retrieved provision` | Refused; demonstrates the refusal cost. |
| `accepts a verbatim quotation with attribution` | 200. |

### Option D

| Test | Expected |
| --- | --- |
| `returns the answer with per-claim verdicts and never refuses on support grounds` | 200 for supported and unsupported cases; URL violations still refused if kept. |
| `marks the November 28 probe claim unsupported` | 200 with `verdict: unsupported`, reason `no-excerpt`. |
| `exports review segments that the offline checker accepts` | Project the runtime fact units to `{kind, text, verdict, evidence:[{sourceUrl, excerpt}]}`; `verifyChatClaimEvidence` returns `ready: true` when every exported verdict is supported and the capture holds the same text. |

## How the existing checker consumes the evidence

No checker change is proposed. Grader consumption uses the existing contract:

- The review schema already has the shape `segment = {kind, text, verdict, evidence:[{sourceUrl, excerpt}]}` (`src/eval/chat-claim-evidence.ts`). Runtime fact units can be projected into that shape by dropping runtime-only fields (hashes, offsets, timestamp), which the strict schemas would reject.
- `verifyChatClaimEvidence` then checks that segments concatenate to the exact captured answer, that the answer and capture hashes match, and that each excerpt occurs in `capture.retrieved` under the same `sourceUrl` (`uncaptured-evidence`). Runtime excerpts are substrings of the same text, so they pass that check by construction when the capture records the text the runtime saw.
- The checker still trusts the human `verdict` for factual support; it does not verify that the claim follows from the excerpt. Runtime evidence does not change that, and the D-02 review remains the authority.
- `sourceTextSha256` and `excerptSha256` let the operator confirm offline that the capture's retrieved text is the text the runtime used, by recomputing the hashes before running `hashChatClaimCapture`. Automatic ingestion of runtime evidence into the checker would be a checker change and is out of scope.

## Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| **False refusals** | Paraphrase, translation, ellipsis, connective text, quote-style or whitespace differences all fail exact overlap. The caller paid for a generation and gets a refusal. | Quote-aware prompt; blockquote support; no normalization but a documented quote-extraction rule; measure on the 8 bilingual cases plus a paraphrase set; keep D as fallback. |
| **Latency** | Worst-case substring scans scale with answer × cited text and run inside the provider deadline. | Caps on units, excerpts and excerpt size; search only the cited item; measure p95 locally; refuse to enable if over threshold. |
| **BYOK / privacy** | Evidence could leak the key, the full answer, or retrieved text into logs. | Never include the key; log reason codes and hashes only; no second provider call; no server-side storage. |
| **Stored content** | Persisting answers and excerpts creates a retention and licence surface. | Response-only envelope. Any stored evidence belongs to the private capture/review path the checker already defines, not the runtime. |
| **Residual false acceptance** | A true quote can launder a false inference in the same unit; a quote can be exact but contextually wrong. | State the limit; keep independent review; consider token containment (numbers, section labels) inside the excerpt as a B strengthening; C for full coverage. |
| **Prompt/quality regression** | Requiring quotes can make answers shorter or more refusal-prone. | Measure answer quality and refusal rate before enabling; scope B to cite-only corpora if open-corpus summaries must survive. |
| **Compatibility** | A new `claims` field and a changed refusal shape are API changes. | Additive field only; owner decides 502 vs 200 refusal; keep `answer` and `cited` unchanged. |

## Open questions

1. Refusal shape: keep HTTP 502, or return a typed 200 refusal with the evidence envelope? (API owner)
2. Is the `claims` envelope public API, internal telemetry, or both? (Product owner)
3. Minimum excerpt length and accepted quote conventions: 40 characters is a proposal, not a measurement.
4. Scope: all corpora, or `cite-only` / `metadata-only` only? Open material may be summarised under its licence.
5. Is a local measurement slice (stub provider, the 8 cases, a paraphrase set) needed before the owner decides? If yes, that is a code prototype and this proposal stops here for EM approval.

## Sources

- `src/routes/chat.ts` (`validateAnswerCitationLinks`, `buildSystemPrompt`, `runChat`, `citedItemsFromBrief`)
- `src/byok.ts` (`CitedItem`, `corpusInstruction`, `buildContextBlock`, `chatByok`)
- `src/eval/chat-claim-evidence.ts` (`hashChatClaimCapture`, `verifyChatClaimEvidence`, segment/evidence schemas)
- `scripts/check-chat-claim-evidence.ts`
- `src/eval/data/v1-chat-claim-cases.json`
- `docs/decisions/2026-12-07-D-02-capture-plan.md`
- `docs/RECONCILED-PLAN.md` section 6.2 (D-02)
- `docs/PLAN.md` (D-02 decision row; line 1583)
- `docs/V1-RELEASE.md` ("November 28 code assessment reconciliation"; V1-08)
- `docs/V1-EVALUATION.md` ("D-02 bilingual chat claim review")
- `docs/MASTER.md` (chat claim support row)
- `docs/BLOCKERS.md` (MP-03 / D-02 blocker)
- Issue #4: https://github.com/chester-hill-solutions/civicsignal/issues/4
