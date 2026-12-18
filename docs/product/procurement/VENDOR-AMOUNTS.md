# Vendor profile amounts — options and evidence

**Status:** exploration for the open vendor-profile amount decision; no new rule is locked here.
**Scope:** local repository evidence only. No hosted reads, credentials, source acquisition, or
outreach. This note does not extend D-08 or authorize a vendor profile.

## Recommendation

Default to **no supplier-level total or value ranking**. If a future, rights-cleared vendor profile
is approved, show amounts only on the exact linked award record, with its source citation, currency,
and an explicit field/basis label. Keep `contractAmount` and `totalContractValue` distinct; do not
reuse the current chain summary as though it were a supplier amount. Show exact contract-history
records as separately sourced context, never as another amount to add. Do not show FIN-16 values,
including as hidden coverage or a private-match clue, in public output.

This respects D9, which is locked for M1: no portfolio, organization, or DND spend totals; one
per-chain value and basis only. A vendor aggregate would need a separate future product decision.
Even if a future aggregate were authorized, call it a **published contract value**, not spend,
payments, revenue, or supplier performance.

## Evidence from the checked-in implementation

### Amount fields and current transformations

- CanadaBuys award parsing selects `contractNumber`, `contractAwardDate`, `contractAmount`,
  `totalContractValue`, and `contractCurrency` (`scripts/canadabuys-procurement-links.py`). The
  source dictionary semantics recorded in `DATA-READINESS.md` are: `contractAmount` is awarded
  value including taxes; `totalContractValue` is cumulative value from award to present.
- `federal-procurement.py` requires the English `supplierLegalName` award column for schema
  validation, but this proves only that the expected header exists. It does not carry the supplier
  name into the award row or establish fill rate, field-level serving rights, or supplier identity.
- `build-procurement-dnd-fixture.py` maps the two money fields separately to `amount` and
  `totalValue`, plus `currency`. `AwardNoticeInput` has both. The built `Award` model, however,
  stores one `amount`, preferring `totalValue` and falling back to `amount`; it does not retain a
  basis discriminator. `moneyFor()` uses `totalValue` only, groups by exact trimmed contract number
  plus currency within a chain, takes the highest published cumulative value per key, then adds
  distinct contract numbers separately by currency. Missing contract number, total value, or a
  valid three-letter currency excludes a row from that summary; it is counted as unpriced, not
  treated as zero. See `src/procurement/chain.ts` and
  `test/procurement-chain.test.ts` (shared-contract and CAD/USD cases).
- The per-award table/model retains contract number, reference number, amendment number, award date,
  one amount, currency, and citation (`migrations/0011_procurement.sql`, `src/procurement/store.ts`).
  Its amount field has already collapsed the source basis as described above. The award ID is
  composed from chain, contract number, reference number, and amendment number. A missing source
  contract number is currently replaced with the reference number in the model; that fallback is
  not proof of contract lineage and must not be used to deduplicate contracts.
- Award notice identity is source reference plus amendment, while chains are solicitation-keyed.
  `DATA-READINESS.md` records nine DND chains with two to nine award rows for one contract number;
  the test fixture includes a chain with nine rows for a shared contract number. This demonstrates
  amendment/row overlap, not nine independent contract values.
- Currency normalization accepts only a three-letter code, uppercases it, and does not convert it.
  The checked-in test asserts separate CAD and USD values. A missing/invalid currency is not safely
  inferable as CAD. The current model validates nonnegative award amounts; FIN-16 amendment values
  use a signed parser, so a negative amendment value must not be treated as an award total.

### Other sources and overlap

- FIN-15 contract history has contract amount and currency fields, but display/linking is gated on
  an exact contract-number match. The retained replay reports zero consolidated-history matches
  for 688 DND award notices. Where an exact match exists, it is another record/version in the
  contract lineage—not an additional award to add to the award notice.
- FIN-16 proactive disclosure has `contract_value`, `original_value`, and `amendment_value`, plus
  vendor name and reporting period in the private-validation model. The checked-in model does not
  retain a currency for these values. Matching it by procurement ID to a chain is not proof of an
  exact award/supplier relation. D-08 leaves FIN-16 private-only; its name, values, citation,
  receipt, match existence, coverage, or derived information must not be emitted publicly.
- FIN-13/14/15 have the recorded D-08 public scope with attribution, source URL, and retrieval
  date, but the vendor-name field has not passed the separate field-use/semantics/coverage gate in
  `VENDORS.md`. Public availability of an award value does not establish that it belongs to a
  resolved vendor profile.
- Existing chain logic is not vendor logic: it has no retained supplier identity or supplier-to-
  award edge. A contract number alone is specifically not a supplier join key; same contract
  numbers may have multiple award rows and, potentially, different supplier assertions.

### Evidence limits

`DATA-READINESS.md` records 1,235 DND-involved award rows and 501 DND chains with an award value
in the retained replay. The full source archives are absent from this checkout, and no supplier
name fill rate or stable supplier-ID coverage is established. These population counts therefore
do not establish how many vendor profiles could safely receive an amount. The current evidence
supports amount behavior and known overlaps, not a population-wide vendor-amount census.

## Options

| Option | What the profile shows | Assessment |
|---|---|---|
| **A. Exact-award values only (recommended)** | A value on each exact award notice/amendment row, with source field, basis, currency, date, and citation. Preserve two values if both source fields are retained; otherwise show the one field and name it precisely. | Least inference. No new aggregation or lineage dedupe. Must first establish a public, evidence-backed supplier-to-exact-award link and field-level rights. |
| **B. One value per exact contract lineage** | One cumulative value for an exact contract number, selecting the existing D1 “highest published cumulative total” rule and retaining links to all contributing award editions. Keep currencies separate. | Possible future derived view, not safe from contract number alone: require every included award row to link to the same verified supplier, consistent currency/basis, no conflicting supplier assertion, and a tested correction/amendment policy. Existing max rule is chain-scoped, not validated as a vendor rule. |
| **C. Supplier aggregate across distinct contracts, by currency** | Sum one value per deduplicated contract lineage for one verified supplier; never convert currency or mix sources. | Not for M1 and not the default. Requires Option B gates, complete source/identity coverage for the stated corpus and date range, proof that lineages are distinct, and an explicit decision to publish a vendor aggregate. A partial corpus must not look like lifetime spend. |
| **D. Sum all award rows or combine award/history/proactive values** | Add every visible row or every source value. | Reject. Amendments repeat/cumulate values; history overlaps awards; FIN-16 is private; source populations and bases differ. It double-counts and/or breaches rights boundaries. |

## Proposed display, sorting, and filtering contract

- Keep the basic list sorted by a cited source date (publication/award date), not by amount. Use a
  stable tie-break by source record identity. Do not call a value “recent spend”.
- If users later request amount sorting, require an explicit currency and basis. Sort only
  comparable values of the same currency and same source field/basis; place missing values in a
  separate “not published / not comparable” group. No implicit FX conversion, mixed-currency rank,
  “top supplier”, or rank over an incomplete vendor corpus.
- If amount filters are later approved, scope them to a named basis and currency. Missing is
  unknown, not zero; it does not pass a zero threshold. Do not filter by FIN-16 or expose counts
  that reveal its hidden rows.
- An award row should retain the source's exact reference/amendment and contract number. A
  contract-lineage panel may group only through an exact supported contract identifier, preserve
  each edition, and show disagreements. Never merge by supplier name, solicitation alone, amount,
  title, near-match contract number, or amendment order.
- Do not display a chain-level total on each vendor award row as though it were that supplier's
  amount. Do not sum distinct contracts until the supplier-to-award links and lineage are
  independently proven.

### Bilingual labels (proposed; needs French review)

| English | Français |
|---|---|
| Contract amount (including taxes) | Montant du contrat (taxes comprises) |
| Cumulative total contract value | Valeur totale cumulative du contrat |
| Value basis | Base de la valeur |
| Per-award value | Valeur par avis d’attribution |
| Currency not stated | Devise non indiquée |
| Amount not published in this record | Montant non publié dans cet avis |
| Not comparable across currencies | Non comparable entre devises |
| Exact contract-number match | Correspondance exacte du numéro de contrat |
| Supplier link not verified | Lien avec le fournisseur non vérifié |

Preserve source values and proper names as published. Label a derived per-contract amount as
derived, with the deduplication rule and all source citations. The UI/API/JSON must use the same
basis and rights-filtered records in EN and FR.

## Adversarial fixture and test gates

Use clearly synthetic suppliers, identifiers, amounts, and source records; do not add real FIN-16
rows or sensitive data to public fixtures.

1. **Amendment overlap:** multiple award notices with the same exact contract number, progressively
   higher/lower `totalContractValue`, and different `contractAmount`; show every exact notice in
   Option A and never sum amendments. For Option B, assert the selected rule and citations.
2. **Shared contract / supplier conflict:** same contract number with award rows naming two
   different suppliers, plus the same source award linked to conflicting supplier claims. Keep
   distinct award evidence; block Option B/C for the conflicting lineage; no vendor inherits the
   other supplier's amount.
3. **Source overlap:** an award plus an exact FIN-15 history record with the same contract number
   and value, and a FIN-16 proactive row for the procurement. Public output contains only permitted
   award/history facts and never adds either overlap. FIN-16 values, links, citations, receipt,
   counts, and “not connected” clues are absent.
4. **Identifier collision:** exact contract ID, whitespace/case normalization if explicitly
   supported, near-match, placeholder (`N/A`, `S/O`, `-`), missing ID, and reference-number
   fallback. Only the documented exact match creates lineage; a fallback never creates a contract
   aggregate.
5. **Currency:** same contract number with CAD and USD, missing currency, malformed code, and
   mixed currencies across contracts. No conversion or mixed-currency sum/rank; missing/invalid
   currency stays unknown and is not defaulted to CAD.
6. **Missing and zero:** absent amount, empty amount, explicit zero, and valid positive amount.
   Distinguish zero from missing in UI, JSON, filters, and counts; do not silently drop the reason
   a value is unavailable.
7. **Basis and signed values:** both award fields present, only one present, invalid/negative award
   values, and synthetic negative FIN-16 amendment values. The displayed basis must match the source
   field; a negative private amendment value cannot enter a public award amount.
8. **Supplier identity/coverage:** same-name homonyms, absent name, name-only candidate, verified
   identifier, and conflicting identity. Amounts appear only on verified exact award links; profile
   coverage states source/field gaps and never implies an exhaustive vendor history.
9. **Ordering/filtering:** dates tie, mixed bases/currencies, missing amount, and changing amendment
   values. Default ordering remains date/source-identity; optional amount filter/sort is
   currency+basis scoped and deterministic in both languages.
10. **Public boundary:** inject FIN-16 name, value, currency-like text, citation, receipt,
    match/coverage count, and derived aggregate into page, JSON, API/MCP, error, and cache paths.
    Every public serializer rejects or removes the whole private-derived surface, not just the
    vendor name.
11. **Rights/provenance:** FIN-14 amount without a field-level source locator still carries the
    available record citation and says the field locator is unavailable; no fabricated row link.
    Attribution, source URL, retrieval date, record ID, basis, and currency survive output.
12. **No aggregate regression:** M1 schemas/routes reject vendor totals, rankings, market share,
    and cross-source sums. Any future aggregate requires a separate product/legal decision and
    separate acceptance gate; D9 remains unchanged meanwhile.

## Decision gates before implementation

1. Resolve the product question: exact-award display only, or a separately approved future
   contract/vendor aggregate. The recommendation here is exact-award only.
2. Complete `VENDORS.md` gates: field semantics and rights; actual name coverage; a verified vendor
   identity key or reviewed evidence; and exact supplier-to-award association. No amount is
   attributable to a vendor merely because it shares a contract or procurement number.
3. Preserve `contractAmount` and `totalContractValue` separately through input, read model, and
   public serializer; bind amount basis to its exact source field and citation. Do not label the
   current coalesced `Award.amount` as a specific basis without recovering that provenance.
4. Reconcile contract lineage with exact identifiers and conflicts; prove amendments are not
   double-counted. Contract history remains context, not a second amount to add.
5. Keep FIN-16 excluded at every public boundary. Any proposed rights expansion requires a separate
   source-owner/privacy/product decision; this note is not that approval.
6. Add bilingual and adversarial tests above; test page, JSON, API/MCP, sorting/filter behavior,
   cache, and errors. If any amount has no admissible evidence or rights basis, omit it or label the
   precise gap—never fill it with zero or a guessed supplier link.

## Accountability

- **Searched:** `VENDORS.md`, `DATA-READINESS.md`, `DECISIONS.md` (D9), `TRACEABILITY.md`,
  `migrations/0011_procurement.sql`, `scripts/federal-procurement.py`,
  `scripts/canadabuys-procurement-links.py`, `scripts/build-procurement-dnd-fixture.py`,
  `src/procurement/chain.ts`, `src/procurement/store.ts`, and procurement chain tests/fixtures.
- **Used:** existing award fields, citations, exact record IDs, currency separation, current
  chain-scoped value rule, D-08 rights boundary, D9's M1 limit, and existing adversarial money
  tests. No source, package, or alternate identity model was added.
- **Not enough:** supplier name and stable identity are not retained in the award model; the
  supplier field's fill rate/serving basis is unverified; contract IDs do not alone establish
  supplier linkage; the current amount model loses field basis; full archives are absent; and
  FIN-16 is private-only. Therefore no supplier amount total or rank is defensible from the current
  implementation.
