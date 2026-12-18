# Procurement traceability & evidence graph

**Status:** target model for local design and implementation planning, 16 December 2026.
This document adds no source or rights approval. It is based on the checked-in procurement
contracts and the retained-evidence findings cited below. “Current” means present in this
repository or explicitly recorded in its verification ledger; it does not mean independently
re-verified against a live publisher. Do not infer fields, source rights, or live freshness.

## 1. Promise and boundaries

Every displayed procurement fact must answer, in one or two actions:

1. **What exactly is being claimed?**
2. **Which source receipt, source record/edition, and field support it?**
3. **Is it source-reported, derived, corrected by CivicSignal, disputed, partial, or stale?**
4. **What evidence is missing or not linkable?**

The graph is a provenance and navigation model, not a causal or legal reasoning engine. It records
that two source records are linked by a stated matching rule; it does not claim that one caused,
authorized, funded, amended, or legally superseded another unless the cited source explicitly says
so. No spend totals or cross-source aggregation are part of this model.

### Current implementation vs target

| Area | Current in repository / verified baseline | Target contract |
|---|---|---|
| Chain identity | `chainIdFor` normalizes a solicitation to `pchain:<normalized>`; if none exists it uses `pref:<normalized reference>`. The issuer is not in the key. | Keep that single canonical chain identity across page, JSON, MCP, watch, brief, and vendor views. No vendor-specific copy of a chain or chain ID. Any future identity merge must resolve to the existing canonical ID and preserve redirects/aliases as evidence. |
| Editions and diffs | `Edition` and `ProcurementChange` carry edition references, before/after values, provenance and a citation. Diff states include first edition, available, and amendment-arrived/diff-unavailable. | Make each changed value independently traceable to both the before and after source fields and citations; show the source edition transition as clickable graph edges. |
| Evidence | `SourceReceipt` records collection, source URL, hash, byte count, observation time and cadence. `Citation` includes source, record ID, URL, publication date, language and a receipt subset. | Introduce a stable evidence reference and a fact-to-evidence relation that names the exact source field/locator, receipt, edition, citation, and any derivation rule. Keep receipt metadata distinct from source claims. |
| Corrections / absence | Observation states are `observed` / `not-observed-in-import`; correction inputs are converted to `our-record`; public copy says omission is not proof of removal. | Separate publisher amendment/correction/explicit withdrawal, CivicSignal correction, import omission, conflict, and unavailable diff. Never translate missing data into a buyer action. |
| Roles | Buyer, contracting authority and end user are distinct role refs, each with a citation and derivation basis. Buyer may be derived only from a published end user. | Preserve role claims per source/edition; show competing claims side by side and identify exactly which source assigns each role. Never infer buyer from contracting authority. |
| Award / contract links | Award rows cite source records. Contract history is rendered only on exact contract-number match; otherwise “not connected”. Proactive rows exist in the private model but are omitted publicly. | Represent every relation as an explicit, typed, evidence-backed edge with its match key and strength. FIN-16 remains private and absent from public facts, receipts, coverage, citations, JSON and MCP unless separately authorized. |
| Coverage | Coverage includes source receipts, observed time, age, cadence, field coverage, notes, stale/partial/current state. | Make source-level and field-level coverage inspectable, with last-good snapshot, freshness calculation, gaps and per-source rights visibility. Never call a snapshot live/current without evidence. |

The read-model/store shapes are in `src/procurement/chain.ts`, `src/procurement/store.ts`,
`src/procurement/view.ts`; the public page is `services/home/app/procurement-chain.tsx`.
Migrations 0011–0013 create the chain/read model, workspace state and workspace action log;
0013 is not a source-evidence history log. Do not treat watch/review events as procurement
publication events.

## 2. Identity and timeline

### Canonical identity

- **Chain** = one procurement solicitation (or the existing reference fallback when solicitation
  is absent) plus its evidenced editions and related records. Identity is not an organization,
  vendor, award, or issuer.
- Use `chainIdFor` as the sole chain-ID minting rule. Keep the existing neutral
  `/{lang}/record/{chainId}` URL. Do not encode buyer, vendor, language, workspace, or source in
  the ID.
- A source record keeps its own source-native ID and locator. A chain contains links to those
  records; it does not replace them.
- If identifiers conflict or an apparent re-tender cannot be shown to be the same solicitation,
  retain separate records and expose the uncertainty. Do not merge on title, organization, vendor
  name, or temporal proximity alone.
- If a later, evidence-backed identity correction is necessary, preserve the old URL as a
  redirect/alias to the canonical chain and record the reason, evidence, effective time, and
  author. This is a target governance rule, not current behavior.

### Timeline semantics

The timeline is an ordered list of **observations and source events**, not a narrative of intent:

1. Published notice/edition.
2. Published amendment or publisher correction, each linked to its own source record.
3. Explicit source-reported cancellation/withdrawal/status change (use the source's term).
4. Award notice(s), each kept distinct by contract number and source record.
5. Exact-match contract-history record, if available and permitted.
6. Observation/import and CivicSignal correction events, visually distinguished from publisher
   events.

Order by source publication/effective timestamp when supplied; retain both timestamps if they
differ. If ordering is ambiguous, expose the source dates and an ordering caveat rather than
inventing sequence. A CivicSignal observation timestamp is not a publication timestamp. Never
label a cancellation “withdrawal” or imply its legal effect unless the source explicitly does.

Each edition has a stable key scoped to its source record and chain, e.g.
`(chainId, sourceRecordId, editionId)`; current `referenceNumber + amendmentNumber` remains
available as an edition key but must not silently collapse distinct publishers' editions.

## 3. Evidence graph and data contracts

The following are **target sketches**, not claims that these exact types/tables already exist.
Reuse current receipt, citation, edition, change and role concepts rather than creating a parallel
chain store. A later API contract should settle exact field names and versioning.

```ts
type EvidenceReceipt = {
  receiptId: string;                 // stable ID for one immutable acquired object/version
  sourceKey: string;                 // approved source/dataset identity
  sourceUrl: string;
  retrievedAt: string;               // our observation time, UTC
  publishedAt?: string | null;       // publisher time, only when supplied
  sha256: string;
  bytes?: number;
  cadence: 'daily' | 'weekly' | 'quarterly' | 'unknown';
  rightsScope: 'public-approved' | 'private-only' | 'withheld';
};

type EvidenceRef = {
  receiptId: string;
  sourceRecordId: string;            // publisher-native identifier, not chain ID
  editionId?: string | null;
  fieldPath: string;                 // source field name/path as acquired
  locator?: string | null;           // row/page/JSON pointer; no invented locator
  citation: Citation;                // URL + language + source + receipt reference
  observedValue?: unknown;           // exact source value; omit sensitive/unauthorized fields
};

type TraceFact<T> = {
  factId: string;
  subject: { kind: 'chain' | 'edition' | 'award' | 'contract' | 'vendor'; id: string };
  predicate: string;
  value: T | null;
  state: 'observed' | 'derived' | 'corrected-by-publisher' | 'corrected-by-civicsignal'
       | 'disputed' | 'not-observed' | 'withheld';
  evidence: EvidenceRef[];           // zero only for an explicitly marked gap/withheld fact
  derivedBy?: { ruleId: string; version: string; inputs: string[] } | null;
  validAt?: string | null;           // source-effective time, not our import time
  observedAt: string;                // receipt/processing time
  supersedesFactId?: string | null;  // never delete the prior fact
};

type TraceEdge = {
  edgeId: string;
  from: { kind: string; id: string };
  to: { kind: string; id: string };
  relation: string;                  // e.g. edition-of, award-for, contract-number-exact-match
  state: 'verified-exact' | 'source-asserted' | 'candidate' | 'conflict' | 'not-linked';
  evidence: EvidenceRef[];
  match: { key: string; leftValue: string; rightValue: string } | null;
  note?: { en: string; fr: string };
};
```

### Evidence rules

- **A displayed fact has one or more evidence refs.** Its evidence drawer must show receipt,
  source record, edition (when applicable), exact field/locator, source language, citation, and
  retrieval/publication dates separately. Never fill missing source metadata from guesswork.
- **Derived facts link to every input fact and a versioned rule.** Example: a stage or action
  verdict links to the latest relevant status/date facts and names the rule; it is not shown as a
  publisher statement. The existing derived buyer rule remains narrowly limited to the published
  end-user claim and must be visibly labelled as derived.
- **Citations and receipts are not interchangeable.** A citation lets a person open the source
  record; a receipt identifies the exact acquired object used to build this snapshot. Both are
  needed when available.
- **No unsupported source-field path.** If the acquired extract does not retain a source field or
  exact row locator, show the available record-level citation and state “field-level source
  locator unavailable”; do not fabricate one.
- **Snapshot reproducibility.** Each materialization generation points to the exact receipt set,
  archive hash, completion time and counts. Facts displayed together must be built from one
  coherent last-good generation; partial failed refreshes do not overwrite it.
- **Rights are part of evidence selection.** Public serialization filters evidence and facts by
  approved source scope. FIN-16 is `private-only`: do not leak its record, source URL/hash,
  receipt, field coverage, match existence, vendor identity, or value through public HTML, JSON,
  MCP, errors, or derived facts. Public award-to-history links may only use evidence permitted by
  the relevant approval.

### Chain and relation contract

```ts
type TraceableChain = {
  contract: 'civicsignal.procurement.chain.v2'; // target version; preserve v1 compatibility
  chainId: string;                              // existing canonical ID
  identityEvidence: EvidenceRef[];
  editions: Array<{ editionId: string; sourceRecordId: string; publishedAt: string | null;
                    citation: Citation; facts: TraceFact<unknown>[] }>;
  timeline: Array<{ eventId: string; kind: string; state: string; at: string | null;
                    fromEditionId?: string; toEditionId?: string; evidence: EvidenceRef[] }>;
  changes: Array<{ changeId: string; field: string; before: TraceFact<unknown> | null;
                   after: TraceFact<unknown> | null; diffState: string }>;
  roles: Array<{ role: 'buyer' | 'contracting-authority' | 'end-user';
                 organizationId: string | null; claim: TraceFact<string>; conflictSet?: string }>;
  links: TraceEdge[];
  coverage: CoverageReceipt;
};
```

Existing public page, JSON and MCP must project the same chain facts, evidence, conflicts, gaps,
and rights-filtered links from one read path. Keep `chainId` stable across v1/v2 and all
consumers; version the payload, not the identity. Citation anchors should target stable
`factId`/edition IDs (or preserve current anchors with redirects), not list positions that move
when a new source is added.

## 4. Change, correction, withdrawal and observation states

Treat these as separate states, not synonyms:

| State | Meaning / evidence rule | EN label | FR label |
|---|---|---|---|
| First edition | One observed edition; no earlier comparison is available. | First edition | Première édition |
| Amendment published | A new source edition explicitly identified as an amendment; link both editions. | Amendment published | Modification publiée |
| Diff available | Comparable source fields differ; show exact before/after, field, editions and both evidence links. | Change shown | Changement affiché |
| Diff unavailable | A new edition is present but no defensible comparable diff can be produced. | Amendment arrived; diff unavailable | Modification reçue; différence indisponible |
| Publisher correction | Publisher explicitly labels/carries a correction; retain the earlier claim and link correction. | Corrected by publisher | Corrigé par l’éditeur |
| CivicSignal correction | Our annotation/repair; mark it as ours, preserve original source claim, and never let it silently change action state. | CivicSignal correction | Correction de CivicSignal |
| Explicit withdrawal | Only when the publisher explicitly records withdrawal/withdrawn; quote its state and source. No inferred legal meaning. | Marked withdrawn by source | Indiqué comme retiré par la source |
| Cancelled | Source says cancelled; do not relabel as withdrawn or add legal consequences. | Cancelled | Annulé |
| Not observed in import | Record/field absent from this import; not evidence of removal or non-existence. | Not observed in this import — not removed | Non observé dans cette importation — pas retiré |
| Conflict | Two supported claims disagree; retain both with their sources, dates and roles. | Sources disagree | Les sources divergent |
| Not connected | No exact admissible link found; this is a coverage/match result, not proof no relation exists. | Not connected | Non relié |

For every diff, render the before and after values adjacent; each side opens its own evidence
reference and edition. A missing side is explicitly “not published in this edition”, not a blank
interpreted as deletion. “Removed” is allowed only as a literal source assertion with a citation.
Do not treat import order, row disappearance, an amendment number, or an award as proof of
causality or legal supersession.

## 5. Roles, award lineage and exact links

### Role lineage

Keep buyer, contracting authority and end user as separate, multi-valued claims. Every role claim
must carry:

- role label and organization identity as actually published;
- source record/edition and field evidence;
- whether the organization ID is resolved, provisional or unresolved, with resolver basis;
- any conflict set and the competing claim(s).

Show competing role claims side by side, e.g. “Tender: [published organization]” and “Award:
[published organization]”; do not select a winner or collapse into a generic issuer. The existing
shared GEDS identity is the intended organization resolver; do not add a local alias table. An
unresolved organization remains visible as a source-named claim. Branch-level scope is not
available unless an evidenced branch identifier exists.

### Award → contract history → proactive disclosure

Model these as separate records and edges, not one money object:

1. **Award notice:** link to a chain only through the existing solicitation/reference identity
   evidence; preserve the award's own contract number, amount, currency, dates and citation.
2. **Contract history:** create `award --contract-number-exact-match--> history record` only
   when normalized exact contract numbers are equal and both records have usable identifiers.
   Store both original values and the exact matched key. Do not infer from same buyer, title,
   supplier, amount, or approximate number.
3. **Proactive disclosure:** keep separate. FIN-16 is private validation only under current
   scope. Even if a private matching key exists, no public edge, source coverage, match count,
   citation, vendor fact, value, or “not connected” statement may reveal that private record.
   Revisit only after explicit source-rights approval.

“Not connected” should state what was checked, on which **publicly approved** source inventory and
snapshot, and the exact matching rule. The current RECON/DECISIONS record reports zero exact
contract-number matches for the DND award sample in the retained consolidated-history export;
therefore do not imply contract-history completeness or show a match from weaker evidence.
Public chain values remain award-notice values with basis/currency. Never sum award notices,
history and proactive disclosure, and never present spend totals.

## 6. Coverage, freshness, gaps and conflicts

### Coverage receipt (target)

```ts
type CoverageReceipt = {
  generation: number;
  asOf: string;                       // snapshot/data-through time
  completedAt: string;                // materializer completion time
  state: 'current' | 'stale' | 'partial' | 'unavailable';
  sources: Array<{
    receiptId: string; sourceKey: string; observedAt: string;
    cadence: string; lastGood: boolean; rightsScope: string;
  }>;
  fields: Array<{
    field: string; sourceKey: string; covered: number | null; total: number | null;
    state: 'covered' | 'partial' | 'not-acquired' | 'withheld' | 'unknown';
    note: { en: string; fr: string };
  }>;
  gaps: Array<{ kind: string; field?: string; sourceKey?: string;
                state: 'not-acquired' | 'not-observed' | 'not-connected' | 'withheld'
                     | 'locator-unavailable' | 'ambiguous';
                note: { en: string; fr: string } }>;
};
```

- Calculate age at serve time from the actual receipt/snapshot timestamp; display exact “data
  through” and “checked” times with timezone. Show source-specific dates/cadences, not one
  misleading global freshness date.
- A source being scheduled daily does not mean our copy is daily or current. State publisher
  cadence only when verified; state our last successful observation independently.
- A failed/partial refresh preserves the last-good generation and visibly marks it stale/partial.
  Staleness makes any action verdict cautious; it must never silently turn a missed deadline into
  an affirmative action.
- Use visible gap markers for not acquired, not observed, not connected, withheld/private,
  ambiguous, and unavailable locator. These states are not interchangeable.
- Never display private-source coverage as a gap or count in public output if doing so reveals the
  excluded source's existence or a private match.

### Conflict display

Place source claims in parallel rows: **claim**, **role/field**, **source edition/date**, **citation**.
Label the disagreement plainly and retain both values. Derived outputs depending on a conflict must
carry the conflict caveat and link to both claims. No confidence score or “resolved” presentation
without a documented, tested evidence rule and visible basis.

## 7. UI display and interaction rules

The chain remains change-first: action verdict, latest change, timeline, then roles, awards,
coverage and citations. Traceability must make the primary record more inspectable without hiding
the decision-relevant content.

1. **Every fact is clickable.** A citation marker opens the exact source record; an adjacent
   “Evidence” action opens a drawer/panel with receipt, source record ID, edition, source field,
   source language, published/retrieved time, match/derivation rule and any limitation. Link the
   drawer to the edition and retain a stable deep link.
2. **Every diff is two-sided.** Show before → after, each with its own source citation/edition
   link; include field name and changed-at date. A CivicSignal-derived summary is visually
   labelled as our summary, not quoted source text.
3. **Timeline nodes open evidence.** Each notice/amendment/correction/award node opens the
   official record and its acquired receipt. Distinguish source events from our import and
   correction events.
4. **Roles never collapse.** Three labelled rows; each value and each conflict side has its own
   evidence link. Missing roles say “Not stated in the notice”; do not attach a generic citation
   that appears to prove absence.
5. **Links disclose the match.** Award/history connections expose “Exact contract number match”
   and both contract-number evidence refs. Anything weaker is a labelled candidate or remains
   unconnected. FIN-16 is omitted, not represented by a public empty section or hidden match.
6. **Coverage is actionable.** The top-level badge links to a details section showing snapshot
   time, last check, source cadence, partial fields, stale threshold, gaps and last-good status.
   EN and FR views report the same evidence state.
7. **No color-only state.** Use text/icon plus accessible labels; keyboard users can reach every
   citation, node, comparison and drawer. Preserve the canonical fragment when opening/closing
   evidence and when signed-out users follow citations.
8. **No unsupported narrative.** Copy may say “after”, “same contract number”, “source reports”
   or “not observed”. It must not say “because”, “therefore caused”, “legally withdrawn”,
   “replaced”, “fully funded”, or “complete” unless those exact claims are source-supported and
   cited.
9. **No money roll-up.** Show individual award values with source, basis and currency; do not add
   distinct sources or present chain/vendor/organization spend totals.
10. **Parity.** HTML, JSON, MCP, watch items and brief items share the same chain ID and facts.
    Any consumer that cannot expose the full drawer still includes stable evidence/citation IDs
    and links to the canonical record.

### EN/FR state vocabulary

Use the state labels in §4 and these existing/target coverage and match labels consistently:

| State | EN | FR |
|---|---|---|
| Current snapshot | Current | À jour |
| Stale snapshot | Stale | Périmé |
| Partial coverage | Partial coverage | Couverture partielle |
| Source unavailable | Source unavailable | Source indisponible |
| Not acquired | Not acquired | Non acquis |
| Not connected | Not connected | Non relié |
| Exact match | Exact match | Correspondance exacte |
| Candidate link | Possible match — verify | Correspondance possible — à vérifier |
| Field locator missing | Field-level source locator unavailable | Localisateur de champ source indisponible |
| CivicSignal correction | CivicSignal correction | Correction de CivicSignal |
| Withheld/private | Not shown — private source | Non affiché — source privée |

Keep existing bilingual copy in `src/procurement/record-view.ts` and `src/procurement/labels.ts`
as the baseline; have a French reviewer approve any newly introduced public state wording before
release. Do not mix EN source values with an FR label in a way that suggests a translated
publisher field exists.

## 8. Vendor traceability without duplicate chain IDs

Vendor identity is an additive graph node; it does not own, replace or namespace procurement
chains.

- Use the vendor program's one canonical vendor ID for a resolved legal entity, plus separate
  source-name/alias claims with their own evidence. Do not invent that ID here or assume supplier
  fields exist: RECON says the M1 award extract does not retain supplier legal names, and the
  programme records vendor-field availability/rights as open evidence questions.
- Connect a vendor to an award only when the source explicitly identifies that vendor in a
  permitted field and the identity resolver's merge is evidence-backed. Keep unresolved or
  disputed names as separate claims; no homonym, parent/subsidiary, JV, renamed-company or
  division merge based on name similarity alone.
- A vendor profile projects the same `chainId` and award/edition IDs used by the chain page.
  Link vendor → award → chain using typed evidence edges; the chain page reciprocally links to
  the vendor claim only where that claim is public and supported.
- Vendor lists, watches and briefs store references to the canonical vendor ID and existing
  `chainId`; they do not mint vendor-scoped chain IDs or duplicate chain records.
- Vendor source coverage and rights are evaluated independently. A public chain remains usable
  when supplier identity is missing/private; show “supplier not identified in this source” only
  when that absence is actually known, otherwise say “supplier data not available in this
  extract”.
- Share only the evidence/identity contract with the vendor workstream. Its directory, aliases,
  legal-entity resolution and list behavior belong in `VENDORS.md`; chain identity, editions,
  procurement facts and exact contract links belong here. Coordinate exact types in the later API
  contract rather than duplicating schemas.

## 9. Acceptance tests and fixtures

These are **target acceptance cases**. Reuse existing fixtures and verification receipts where
possible; add synthetic fixtures only with an explicit synthetic label. Do not use live publisher
calls as test setup.

### Contract tests

1. **Fact-to-evidence completeness:** serialize every rendered fact on the chain page; each has a
   citation and receipt/edition/field evidence or an explicit gap state. Fail closed on an
   unlabelled null or unsupported source-field path.
2. **Two-edition diff:** fixture with a changed closing date and title. Assert before/after each
   point to their own edition, field, receipt and citation; stable fragment opens both.
3. **No fabricated diff:** new edition with no comparable changed field yields
   “Amendment arrived; diff unavailable”, retains the edition citation, and emits no before/after
   claim.
4. **Publisher correction vs our correction:** source correction preserves old fact and identifies
   publisher evidence; a CivicSignal correction is labelled “Our record”, retains the original
   source fact and cannot change action verdict without a separate cited input.
5. **Withdrawal semantics:** explicit source “withdrawn” is shown as source wording; omission on
   next import does not create withdrawal/cancellation or legal-effect language.
6. **Not-observed:** removing a record/field only from a synthetic later import gives “not
   observed”, not “removed”; its prior edition and citations remain accessible.
7. **Conflict:** two supported buyer/contracting-authority claims remain side by side with source
   and date; no automatic winner; verdict carries a caveat where relevant.
8. **Role lineage:** buyer, contracting authority, end user each show their own evidence; buyer
   derivation is explicit and only uses a published end-user claim. Unknown is not inferred.
9. **Exact link gate:** exact contract-number match creates an edge with both evidence refs and
   matched key; near-match, title-only, amount-only and supplier-only cases do not.
10. **Rights boundary:** public HTML/JSON/MCP and error paths contain no FIN-16 records, citations,
    receipts, field-coverage counts, match signals or derived facts. Private fixture is labelled
    private and cannot enter public serializer.
11. **Coverage:** fresh, stale, partial, source-unavailable, not-acquired and last-good fallback
    fixtures display distinct bilingual states and dates. Serve-time age is recomputed from
    receipt times.
12. **No totals / no causal claims:** schema and UI contract reject aggregate spend totals and
    unsupported causal/legal copy. Individual values retain basis, currency and source.
13. **Parity and identity:** page, JSON, MCP, watch, brief and vendor profile return the same
    canonical `chainId`, evidence IDs and public links; no consumer creates an alternate chain ID.
14. **Accessibility/language:** keyboard-only evidence drawer, citation anchors, screen-reader
    labels, 320px layout, and EN/FR state parity; FR-only values are not invented where the source
    is EN-only.

### Existing evidence / fixture anchors

- `docs/product/procurement/VERIFICATION.md` records the retained 2026-11-29 snapshot and V5.1:
  20 chains, 355 field checks, 75 documented derivations, zero unexplained differences. Reuse
  these cases as regression input; this does not prove the target evidence drawer exists.
- `pchain:w0107-275641` is a verified cancelled-chain smoke fixture with EN/FR pages and
  citations. Use it to ensure cancellation is not mislabeled as withdrawal and to check public
  parity.
- The V5.2 adversarial set includes past closing, cancelled, awarded, expired ACAN, award-only/no
  tender and missing closing date. Reuse it to ensure provenance/coverage caveats do not create a
  false affirmative action.
- `S5767070` and `W0107-275641` are already named as edition/timeline fixtures in PLAN.
- Use clearly marked synthetic cases for not-observed, correction, exact-vs-near contract number,
  field locator missing, ambiguous order and conflicting role claims. Do not imply those synthetic
  records came from a publisher.
- Add one bilingual “known gap” fixture where end user is absent; assert “not stated” and no
  buyer inference from the contracting authority.

Release acceptance remains subordinate to BRIEF/PLAN gates, D-08, and the blocked V5.3 status in
`PROGRAMME.md`. This model is not authorization to access sources, expose new fields, migrate,
deploy, recruit or publish.

## 10. Confirmed basis and unresolved items

Confirmed in checked-in sources:

- `src/procurement/chain.ts`: current chain ID normalization/fallback; receipt/citation,
  edition/change, role, observation, coverage and public page contracts.
- `src/procurement/store.ts` and `migrations/0011_procurement.sql`: current read-model tables,
  including editions, changes, roles, awards, proactive rows and materialization pointer.
- `migrations/0012_procurement_workspace.sql`, `migrations/0013_procurement_events.sql`:
  workspace watch/review/brief state and workspace action log, not publisher evidence history.
- `src/procurement/view.ts` and `services/home/app/procurement-chain.tsx`: current cited role,
  award, coverage, diff and timeline presentation; public proactive omission is explicit.
- `docs/product/procurement/RECON.md` / `DECISIONS.md`: retained-source findings, exact-match
  rule, role distinctions, known gaps, no totals, and FIN-16 exclusion.
- `docs/product/procurement/VERIFICATION.md`: retained snapshot evidence and scoped beta status.
- `docs/product/procurement/PROGRAMME.md`: programme requirements, currently blocked V5.3 gate,
  and the vendor/data-rights questions that remain open.

Still unresolved; do not assume:

- Which supplier/vendor identifiers and name fields are present in each retained source and
  permitted for public display.
- Whether a new source/field is covered by existing D-08 approval; any expansion requires a
  separate rights decision.
- Exact source-native edition identifiers and row/page locators for every dataset.
- A durable publisher-event/correction history beyond materialized editions and current
  observation state.
- The exact shared vendor ID contract; coordinate with `VENDORS.md` and the API contract.
- Which fresh, source-specific cadence and last-good receipts exist at the time any future
  implementation is released.
