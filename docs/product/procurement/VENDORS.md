# Supplier directory and identity layer

**Status:** target design for M2; supplier pages are explicitly deferred from M1.

**Scope:** DND-first, evidence-backed public procurement records. This is not a company registry,
ownership database, supplier score, or spend-ranking product. Use **supplier / fournisseur** in
the interface; “vendor” is the internal concept and stable ID.

## Decision

Create a supplier profile only when a public, rights-cleared source names a supplier and the
identity link is supported by evidence. Preserve each source assertion and its exact record
identity. A name match is a search aid, not proof that two records describe the same legal person.
When evidence is absent or conflicts, retain the separate source records and show the uncertainty;
do not guess, silently merge, or turn the gap into a global “Unknown vendor” entity.

No supplier page, rollup, or alert may publish until the supplier-name field has a verified
public-serving basis under D-08. FIN-16 remains private-only unless D-08 is extended and its
personal-information risk is cleared.

## Current evidence vs target

| Area | Current (M1) | Target (M2, gated) |
| --- | --- | --- |
| Award supplier name | `federal-procurement.py` requires the CanadaBuys `supplierLegalName-nomLegalFournisseur-eng` column in its award/history schema check. The procurement-links parser does not carry it into award rows; `Award`, `procurement_chain_awards`, and the public chain model have no supplier field. | Retain the source string and source-record locator only after confirming the field's semantics, row-level population, citation, and rights. |
| Other vendor-name field | `procurement_chain_proactive.vendor_name` / `vendorName` comes from FIN-16 proactive disclosure. | Never use it in a public profile, search result, facet, graph, cache, or alert under current D-08. |
| Procurement identity | One chain per normalized solicitation; buyer, contracting authority, and end user remain distinct. Shared GEDS organization IDs are for procurement organizations, not supplier identity. | Link a named supplier to an exact award record first; connect that record to a chain only through the existing evidenced chain relationship. |
| Watch state | M1 pursuit watches are chain-scoped; organization watch is separate. Migration 0012 has no supplier-list or supplier-watch model. | Add supplier lists and supplier watches as separate, gated scopes; do not overload or change chain identity. |
| Coverage | The retained DND replay contains 4,795 chains, 4,877 tender rows, and 1,235 award rows. No reviewed evidence gives a supplier-name fill rate, identity-key coverage, or alias-quality measure. | Publish field-level coverage and freshness; do not imply a complete supplier universe. |
| Category | No supplier category is retained in the current chain/award model. | Filter only on a source-published category or an explicitly governed, evidenced mapping. Never infer one from a title. |

The schema check proves that a column is expected, not that it is populated, unique, bilingual, or
cleared for this use. The retained local source rows were not available in the checkout used for
this design, so no supplier coverage count is asserted.

### Source and rights gate

- D-08 publicly serves FIN-13/14/15 with attribution, source URL, and retrieval date. It also
  requires confirmation that the licence covers the export and any third-party content. Before
  using the supplier-name field, record that field-level review and its permitted uses; do not
  infer the decision from the general FIN-15 sign-off.
- FIN-16 is explicitly unsigned/private-only in M1. Its `vendor_name` is not a shortcut for
  supplier identity. The source also contains `buyer_name` and contact data; keep those fields,
  values, citations, and derived aliases out of public paths and fixtures.
- Attribute each public fact to CanadaBuys / PSPC, with its source URL and retrieval date, through
  the procurement licence boundary. A supplier profile is a derived view, not an official record.
- Verify whether the award field is populated and what it means per notice; whether the French
  supplier-name field exists; whether multiple suppliers can appear for one award/contract; and
  whether any published supplier identifier is stable and authoritative. Do not fill these gaps
  from external registries until source rights, privacy, CHS reuse, and product approval are
  checked.

## Identity contract

### Stable ID and evidence

1. Assign an opaque, immutable internal ID (for example, `supplier:<opaque-id>`) only to an
   evidenced identity. Do not derive it from a name, address, contract number, or current
   corporate status. Never recycle an ID.
2. Keep source identifiers namespaced by issuing authority and source. A source identifier can
   establish identity only after its meaning, uniqueness, stability, and rights are verified.
   Store the published value verbatim; do not treat a solicitation or contract number as a
   supplier identifier.
3. Store names as assertions, not a mutable display-name column: exact published text, language,
   source-declared name kind, source record/field, citation and retrieval date, archive receipt,
   and any source-stated effective dates. Preserve the source text; do not translate, silently
   correct, or replace it with a preferred label.
4. Distinguish **legal name**, **operating/trade name**, and **name as published** only when the
   source explicitly labels the kind or a cited authority establishes it. The current CanadaBuys
   column is called “supplier legal name”; retain that source label, but verify its dictionary
   definition and actual row semantics before presenting it as independently verified legal
   identity. Never infer an operating name from a division, website, acronym, or marketing brand.
5. Record an identity decision with evidence, reviewer/provenance, decision date, and scope.
   Suggested states are **verified**, **provisional**, **ambiguous**, and **unresolved**. Only
   verified identities can be grouped in public lists or receive identity-based alerts; group
   membership remains explainable and auditable. A provisional candidate may be shown only with
   an explicit label and separate source records.
6. Correct merges and splits as versioned, reversible decisions. Keep old IDs resolvable with a
   correction trail; do not rewrite historic citations or silently move old award links. Notify
   affected watchers if a verified correction changes a profile's membership.

### Names, variants, and difficult cases

- **Spelling, punctuation, and accents:** preserve the exact source form and language. Search may
  use case-, punctuation-, and accent-insensitive keys to improve recall, but that normalization
  must never merge identities or change displayed names. Do not strip legal suffixes for identity
  resolution.
- **Bilingual names:** treat English and French forms as two source assertions. Link them to one
  supplier only when a source or reviewed evidence says they belong together. Do not translate
  proper names. If only English is published, say so in French rather than invent a French form.
- **Homonyms and collisions:** identical strings can represent different suppliers. Keep separate
  IDs when authoritative identifiers differ. If no discriminator exists, mark the candidate
  ambiguous and leave award links ungrouped; exact text equality is not enough.
- **Divisions and branches:** a division may be a name, operating unit, or separate legal entity.
  Do not fold it into a parent or create a parent edge unless a cited source states that
  relationship. A division label alone is not proof.
- **Joint ventures and consortia:** if the source names a JV as awardee, represent the named JV as
  the awardee identity. Add member/lead relationships only when a source explicitly names the
  members and roles. Do not infer the JV's members from familiar company names or later awards.
- **Unknown or absent names:** keep the award and its citation, with a reason such as
  `not-published`, `redacted`, `field-empty`, `rights-excluded`, or `identity-unresolved`.
  Do not create a shared “Unknown vendor” profile. A literal placeholder such as “Unknown vendor”
  is not an identity assertion.
- **Conflicting evidence:** retain each claim with its source and date; show a conflict state and
  do not pick a winner by source recency or string similarity alone. Separate supplier-identity
  conflicts from buyer/contracting-authority/end-user role conflicts.

### Award association

The supplier-to-award edge must cite the exact source award row, including its
`referenceNumber` and `amendmentNumber`; preserve `solicitationNumber` and
`contractNumber` when published. Connect the award to the chain through the chain's existing
notice/solicitation evidence. A contract number by itself is not a supplier join key: the replay
has chains with multiple award rows for one contract number, and the current value rule is not a
supplier-resolution rule.

Represent the observed role exactly. A source field named supplier establishes only that the
supplier was named on that source record; it does not establish “prime”, subcontractor, incumbent,
manufacturer, or JV member unless the source says so. Keep multiple supplier assertions for one
contract when supported; if rows disagree, show the conflict instead of deduplicating by contract
number.

## Directory and profile

### List, search, and facets

The DND-first supplier directory is a way to find cited award activity, not a ranking. Search
source-published names, verified aliases, and exact procurement identifiers. Clearly distinguish
verified matches from candidate/ambiguous results. Every result opens a profile or the underlying
source record; there are no unattributed “company” cards.

Facets:

| Facet | Contract |
| --- | --- |
| Supplier role | Source-supported role only (initially, “supplier named in award”). Do not imply prime/subcontractor status. |
| Organization | Procurement organizations associated through the chain's buyer, contracting-authority, or end-user roles. Show which role matched; retain disagreements. |
| Status | Separate procurement-record stage (open, closing, awarded, closed, cancelled, planned, unknown) from identity state (verified, provisional, ambiguous, unresolved). Never label a supplier “active” or “inactive” without a current authoritative source for that legal status. |
| Recent activity | Filter by dated, cited publication/amendment/award activity and an explicit as-of window. “No recent records” means no qualifying records in this corpus/window, not that the supplier is inactive. |
| Category | Source-published category or approved, versioned mapping with evidence. Until such a field is retained and validated, show “not published”; do not classify from title text or an opaque model. |

Show record counts only with a stated source and coverage window. Do not show supplier spend
totals, rankings, market share, “top supplier” badges, inferred contract value totals, or
cross-source sums. Individual source-published award values may appear only beside their exact
award citation and basis, subject to the same FIN-15 gate as the chain page.

### Supplier profile sections

1. **Identity and names:** stable supplier ID; identity state; source-published name(s), language,
   asserted kind, and evidence; verified aliases separated from candidates; source dates.
2. **Award records:** one row per exact award notice/amendment, with supplier role as stated,
   solicitation, reference/amendment, contract number if present, published date, source status,
   source URL, retrieval date, and the chain link status. Keep separate award rows separate.
3. **Contract history:** only an exact supported link, with its own source, identifiers, coverage,
   and explicit matched/partial/outside-inventory/not-acquired state. Do not imply completeness.
   RECON reports no consolidated-history match for 0 of 688 DND award notices; this remains a
   visible source-coverage limit, not a reason to manufacture a link.
4. **Amendments and changes:** list only source editions that identify the supplier or are
   linked through its exact award record. Preserve the current diff-unavailable state; never
   invent a supplier change from a changed contract value or a name string.
5. **Relationships:** only cited, typed relationships under the graph boundaries below. Include
   source, effective dates when published, and conflict/coverage notes for every edge.
6. **Coverage and freshness:** last checked/retrieved time by source, date range, field-level
   name/identifier coverage, partial-source notes, stale state, and “not observed in this import”
   versus “removed by publisher”. Do not copy FIN-16 coverage into public M1/M2 unless separately
   authorized.
7. **Corrections and conflicts:** our corrections clearly marked as ours; preserve source
   assertions and a dated resolution trail. A correction does not change the official source or
   action verdict.

## Saved lists, watches, and notifications

- Let an authenticated user save private supplier lists (for example, “current pursuits” or
  “competitors to review”). Lists contain stable supplier IDs plus the identity state at save
  time; they are private to the user/workspace by default. Sharing requires an explicit future
  product decision and must not expose private notes or FIN-16.
- A supplier watch is distinct from a chain pursuit watch and an organization watch. It follows
  only verified supplier IDs. It must not subscribe to a fuzzy name query that can silently change
  membership. Give users a review queue for ambiguous candidate records instead.
- Initial notification channel: in-app only, consistent with M1. Do not add email/push until the
  in-app habit gate and a separate product/privacy decision support it.
- Notify on: (1) a newly published, rights-cleared award explicitly linked to the watched supplier;
  (2) a new amendment/change on an exact watched award/contract association; and (3) a verified
  identity correction or a newly surfaced material conflict that affects the watch.
- Do not notify on fuzzy candidates, unrelated chain changes, or a replay of the same source
  edition. Deduplicate by source/resource, exact record and edition, event type, and supplier ID.
  Every alert states why it matched, the exact identifiers, citation, source date, retrieval/as-of
  date, freshness, and any identity caveat. Reassignment after an identity correction is a new,
  auditable event, not a silent edit.
- Do not create supplier watch state or alerts from FIN-16 while it is private-only.

## B2G and government-relations jobs

- **Capture / proposal lead:** check whether a supplier is named on a specific award, see the exact
  award and amendment trail, distinguish the contracting authority from the end user, and watch
  verified public award changes relevant to a pursuit. The directory is evidence for a bid/no-bid
  discussion, not a qualification or performance rating.
- **BD / government-relations lead:** prepare a dated, cited view of supplier activity for a
  client or internal briefing; compare source-backed procurement events across organizations;
  forward the exact public records and disclose coverage gaps. Do not turn observed awards into
  lobbying, influence, market-share, or “preferred supplier” claims.
- Both seats see the same supplier identity decision, award association, citation, and conflict
  state. Their different entry points do not create separate identity systems.

## Relationship graph boundaries

Allowed graph facts are narrowly typed and evidence-backed:

- supplier — **has source-published name** → name assertion;
- supplier — **named as supplier on** → exact award notice/amendment;
- award notice — **linked to** → procurement chain, through the existing exact source relationship;
- supplier — **uses operating name / legal name is** → name assertion, only when the evidence
  expressly supports that kind;
- supplier — **parent of / subsidiary of / branch of / member of JV / JV lead** → another supplier
  or JV, only when the cited source explicitly states that relationship and its scope.

Every edge carries its source, citation, source record ID, observed/retrieved time, effective dates
if available, and resolution state. Keep contradictory edges side by side. A name alias is not an
ownership edge. Similar names, shared addresses, domains, directors, procurement organizations,
contract numbers, or co-occurrence are not evidence of common ownership or JV membership. Do not
infer successors, parents, subsidiaries, subcontractors, or mergers. Do not traverse relationship
edges to transfer awards between suppliers. Candidate matches may exist in a private review queue,
never as public graph facts.

## Acceptance fixtures and tests (target; not implemented here)

Use synthetic names and identifiers, plus cited retained-source rows only after rights review.
Every fixture asserts the exact display label, identity state, source citation, link, and EN/FR
copy. Tests must prove both that supported links work and that unsupported links stay absent.

| Fixture | Required result |
| --- | --- |
| Same verified source identifier, bilingual source name assertions | One stable supplier ID; two preserved forms; neither form is translated or discarded. |
| Accent/spelling collision, e.g. synthetic “Élan Services Ltd.” / “Elan Services Ltd.” with distinct authoritative IDs | Search can return both for either query; identities remain separate. |
| Homonym: identical published name on two records with different verified supplier identifiers | Two profiles and IDs; no merge or shared award history. |
| Same name, no discriminator | Ambiguous/unresolved; no auto-profile grouping or supplier alert. |
| Legal name plus operating name with explicit source evidence | One profile with separately typed claims and citations; without that evidence, keep them separate/candidate. |
| Division/branch with no sourced parent edge | No parent/child relationship and no award inheritance. Add the edge only in a paired fixture where an official source explicitly states it. |
| JV named as awardee; members absent, then members explicitly sourced | JV remains its own awardee; no inferred members in the first case; typed, cited member edges only in the second. |
| Two award rows share one contract number but name different suppliers | Link each supplier only to its exact award row; preserve the shared-number provenance; if the same award row makes conflicting supplier claims, show the conflict; do not merge vendors or sum values. |
| Empty name, redacted name, and literal “Unknown vendor” placeholder | Award remains cited; distinct unknown reasons; zero shared unknown-supplier profiles. |
| Conflicting alias assertions or overlapping effective dates | Preserve both claims, show conflict, block automatic merge and identity-based alert. |
| Existing DFO-tender/DND-award role-conflict fixtures | Keep buyer/contracting-authority/end-user claims separate; do not treat them as supplier identity evidence. |
| Partial/stale source, later omission, and our-record correction | Show source freshness/coverage; “not observed” is not “removed”; correction stays labelled and does not rewrite source history. |
| FIN-16 row, citation, value, alias, or derived alert on public route | Licence boundary rejects all public emission; no FIN-16-derived public coverage or identity. |
| FIN-15 supplier field with no recorded field-level rights decision or retrieval date | Public supplier name/profile is withheld until the gate is satisfied. |
| List facets and bilingual routes | Role, organization, status, recent activity, and category filters have deterministic counts; EN/FR labels match; absent category is “not published”; no spend totals in HTML, JSON, or alerts. |
| Watch replay and corrected identity | Replay is idempotent; only verified links alert; a material correction emits one auditable alert and preserves the prior decision. |

### Required bilingual labels

| English | Français |
| --- | --- |
| Suppliers | Fournisseurs |
| Search suppliers | Rechercher des fournisseurs |
| Supplier | Fournisseur |
| Name as published | Nom tel que publié |
| Legal name | Dénomination légale |
| Operating name | Nom commercial |
| Supplier named in award | Fournisseur nommé dans l’avis d’attribution |
| Buyer | Acheteur |
| Contracting authority | Autorité contractante |
| End user | Utilisateur final |
| Identity verified | Identité vérifiée |
| Provisional identity | Identité provisoire |
| Ambiguous identity | Identité ambiguë |
| Identity unresolved | Identité non résolue |
| Role | Rôle |
| Organization | Organisation |
| Status | État |
| Recent activity | Activité récente |
| Category | Catégorie |
| Saved supplier lists | Listes de fournisseurs enregistrées |
| Save supplier list | Enregistrer la liste de fournisseurs |
| Watch supplier | Suivre ce fournisseur |
| New award | Nouvelle attribution |
| New amendment | Nouvelle modification |
| Identity conflict | Conflit d’identité |
| Source freshness | Fraîcheur des sources |
| Not stated in source | Non indiqué dans la source |
| Category not published | Catégorie non publiée |
| Not observed in this import | Non observé dans cette importation |
| No recent records in this corpus | Aucun dossier récent dans ce corpus |
| This source publishes the name in English only | Cette source publie le nom uniquement en anglais |
| Source conflict | Conflit entre les sources |
| Last checked | Dernière vérification |
| Supplier spend totals are not shown | Les totaux des dépenses par fournisseur ne sont pas affichés |

Localize states and controls, but preserve proper names exactly as published. If a supplier name
is available in English only, identify that limitation in both languages.

## Must-solve identity risks and launch gate

1. **Field and rights are unproven for this use.** The expected FIN-15 field is dropped before the
   current award model; FIN-16 cannot be public. Prove non-empty field coverage, semantics,
   identifiers, citation and field-level rights before any public supplier directory.
2. **No verified supplier key is retained.** Name-only matching will create homonym collisions,
   especially across accents, suffixes, spelling variants, divisions, and bilingual forms. Require
   a source identifier or reviewed evidence; otherwise leave the identity ambiguous.
3. **Award-to-supplier granularity is uncertain.** Shared contract numbers and multiple award rows
   make contract-level joining unsafe. Preserve exact notice/amendment identity and test conflicting
   suppliers before listing contract history.
4. **Corporate structure and JV membership are easy to overstate.** No parent, subsidiary,
   successor, division, prime, subcontractor, or JV-member edge without a direct, cited source.
5. **Coverage can look more complete than it is.** Missing names, missing French forms, partial
   history, stale snapshots, and publisher omissions must be explicit and source-specific.
6. **Identity corrections can corrupt history and alerts.** Merges/splits need reversible
   provenance, stable old IDs, review, and auditable watcher notifications.
7. **Aggregates can imply certainty and financial completeness.** No supplier spend totals,
   rankings, shares, or cross-source sums; individual values stay attached to their cited record.

**Public launch gate:** field-level source/rights sign-off; measured name and identifier coverage;
zero false merges in the adversarial fixtures and hand audit; exact-row award links; bilingual
state tests; FIN-16 exclusion; and a visible correction/freshness path. If any gate fails, keep the
directory private/deferred rather than lowering the identity threshold.

## Evidence and reuse check

- **Searched:** this repository’s procurement code, scripts, migrations, and evidence; the CHS
  published package tree for supplier/vendor identity work; the current procurement decisions and
  M2 plan.
- **Used:** existing chain IDs, exact source citations/receipts, separate procurement roles,
  shared GEDS IDs for buyer-side organizations, source-coverage/freshness states, and the
  procurement licence boundary. This design adds no second chain identity and no external source.
- **Not enough:** GEDS resolves government organizations, not suppliers; the current FIN-15
  supplier field is not retained in the serving model; FIN-16 is private-only; no CHS package or
  reviewed evidence found here provides the required supplier identity and ownership assertions.
  Therefore the directory remains an M2 target pending the evidence gates above.

## Source notes

- `docs/product/procurement/BRIEF.md`, `DECISIONS.md` (D2/D8/D9/D11), `PLAN.md` (M2),
  `RECON.md`, `VALIDATION.md`, and `RISKS.md`.
- `docs/LICENCE-REGISTER.md`, `docs/AURION-FRAME.md`, and
  `docs/evidence/2026-11-29/fin15-issuer-and-version-findings.json`.
- `scripts/federal-procurement.py` (required supplier-name header),
  `scripts/canadabuys-procurement-links.py` (supplier field is not selected into parsed rows),
  `src/procurement/chain.ts`, `src/procurement/store.ts`,
  `src/procurement/licensing.ts`, `src/procurement/public.ts`,
  `migrations/0011_procurement.sql`, and `migrations/0012_procurement_workspace.sql`.
- The existing FIN-15 data model does not establish a supplier identity, supplier relationship,
  supplier profile, or public supplier-name coverage. Those are target decisions, not current
  product claims.
