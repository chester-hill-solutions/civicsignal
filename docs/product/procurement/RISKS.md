# Procurement M1 — risks and blockers

**Status:** 2026-12-04. Local build only. A risk stays here until it is closed with evidence, not
because it is unscheduled.

## Blockers before public M1

| ID | Risk / blocker | Evidence | Impact | Mitigation | Owner | Gate |
| --- | --- | --- | --- | --- | --- | --- |
| **R1** | **New public paths could bypass the V5.6 gate** | The current public route and MCP tool call `readPublicProcurementChain`; route tests pass | A future route could emit directly | Any new public procurement route must call `emitPublicChainPage` / `emitPublicProcurementItems`; keep the route test in CI | EM | V5.6 |
| **R2** | **FIN-16 must stay out of the public page** | FIN-16 is not signed; public page, coverage, embedded chain and citations now omit proactive rows | A regression could republish private validation data | Public-omission test; V5.6 policy boundary; private validation only | EM | P2.3, V5.6 |
| **R3** | Public deploy, remote migration, route and key changes are not authorized | Session constraint; `docs/MASTER.md` release authority | Cannot ship public URL | Stop at local build and migration draft; the user authorizes after V5.1–V5.4 and V5.6 | User / CoS | V5.5 |
| **R4** | Procurement migration exists locally but is not applied remotely | `migrations/0011_procurement.sql`; local SQLite round-trip passes | Production has no store | Remote apply is a release step after V5.6 and user authorization; no local shortcut | EM / CoS | P0.3, V5.5 |
| **R40** | **Procurement shares the corpus D1 lifecycle** | `PROCUREMENT_DB` points at the existing `civicsignal` D1 `8056…`; no remote migration. V5.4/V5.6 audit passed: the only restore path rejects the shared D1, and `assertCorpusRestoreBoundary` requires an explicit allowlist and refuses `procurement_*` | An operator running ad-hoc SQL outside the repository could still drop a table | Migration-direction tests; `test/procurement-restore-boundary.test.ts`; release runbook must call the guard before any corpus restore/truncate; no blanket database drop | EM / data | V5.4, V5.6 |
| **R41** | Corpus restore scripts are not audited against the shared database | V5.4/V5.6 audit covers the restore target, every migration, the corpus load path and the local SQL materializer; release gate **pass** | A new script could bypass the reviewed path | `scripts/verify-procurement-restore-audit.ts` is the repeatable audit; `assertCorpusRestoreBoundary` fails on non-allowlisted or `procurement_*` drops | EM / data | V5.4, V5.6 |
| **R42** | Route localisation/citation drift | P2.1a fixed and tests now cover French title, roles, award/coverage notes, timeline, citations and closing line | A regression could still reintroduce English output | Keep `test/procurement-route.test.ts` in CI; UI spec must not hardcode `.en` | EM / UX | P2.1a |
| **R43** | Shared working tree can hide a clean-checkout failure | `src/routes/workspace-related.ts` is untracked from another session and reddens full typecheck | A release check could pass or fail for the wrong reason | Run V5.4/V5.5 validation on a clean worktree of the committed branch; record commit and tree state | EM | V5.4/V5.5 |
| **R44** | Expired ACAN label is imprecise | V5.2 found that an expired ACAN falls through the closed branch: verdict `no`, but the label says the notice is no longer accepting bids instead of the challenge window has closed | A reader could miss the challenge history | Not a false yes; evaluate moving the ACAN branch before the closed branch in a follow-up | EM | post-M1 |
| **R45** | Unrelated protected-state suite blocks a full green validate | Clean checkout fails `test/protected-state-d1.test.ts` with `PROTECTED_SCHEMA_MISMATCH`; procurement tests pass | V5.5 cannot claim a full green validate until another owner resolves it | Do not fix in procurement scope; record the exact failing files and rerun after the owner's fix | EM / data | V5.5 |
| **R5** | Public route, watch structure and gate entry exist; visual treatment and real-user evidence do not | P2.1/P2.6/W3.1–W3.4 structures pass; UI CSS is in the designer's shared tree, not committed; no external users | Acceptance 5, 6, 9 are unproven | Land the UI CSS; re-run clean-checkout on that commit; V5.3 external cohort | EM / UX | V5.3 |

## Data and identity risks

| ID | Risk | Evidence | Impact | Mitigation | Owner |
| --- | --- | --- | --- | --- | --- |
| **R6** | 16 issuer name variants and 3 genuine conflicts | `fin15-issuer-and-version-findings.json` | Wrong Who block or wrong organization filter | Three separate roles; chain keyed by solicitation; shared GEDS org id; conflict shown, not resolved. The fixture crosswalk is provisional and must be replaced | EM / data |
| **R7** | The 3 conflicts are DND award vs DFO tender, not name variants | `cb-57-26056500`, `cb-967-15142274`, `cb-404-86136286`; title names CCG/DND | A single “issuer” would be wrong | Keep both contracting-authority claims; add “verify the contracting authority” caveat; 20-chain audit labels the discrepancy | EM / PM |
| **R8** | One outstanding contract-version difference | `EN966-140305/265/ZF`; 87 same-version count disagreements | Contract history cannot claim completeness | Award-notice money spine; contract history labelled partial/outside-inventory; resolve before any contract-history claim | Data |
| **R9** | Consolidated history has 0 DND contracts for DND awards | 0/688 match by contract number; history issuer is PSPC | “Contract history” is empty for DND | Show award notices; label contract history missing; proactive is private validation only | EM |
| **R10** | End-user coverage is thin | 399 of 4,877 DND tender rows; 0 of 22 fixture rows for 2022–2025 | Who block often shows “end user not stated” | Do not infer; label “not stated”; enrich from future raw CSVs | Data |
| **R11** | Closing times have no published timezone | e.g. `2026-11-27T16:00:00`; no zone field | A false “ET” label could cause a missed deadline | Preserve the published local time; say the zone is not stated; do not convert | EM / UX |
| **R12** | Future award dates in the source | 3 DND awards: 2027-02-22, 2027-04-22, 2029-08-31 | A future award could sort to the top or become an action date | `dateAnomaly` flag; use publication date; caveat; do not use as action date | EM |
| **R13** | ACAN challenge deadline is derived | Publication + 7 calendar days; export has no separate challenge field | Wrong date could create a false yes/no | Label as derived; cite the notice; verify the rule with the publisher/legal before release | PM / legal |
| **R14** | No contract end dates, so no recompete windows | Award extract lacks term/end date | Awarded chains say “No action — awarded”; possible missed recompete | Defer recompete to M2; add contract end date to the extract then | EM / data |
| **R15** | Proactive disclosure contains personal contact data | `buyer_name` contains names, emails and phone numbers | Privacy/legal breach if private validation is copied into a public fixture or response | Omit `buyer_name` and all contact fields; keep FIN-16 private; no PII in fixtures or public tests | EM / legal |
| **R16** | Award rows can share a contract number | 9 DND chains with 2–9 rows; e.g. `W8486-259804/B` | Summing rows would double count; max-per-contract may undercount distinct suppliers | Highest cumulative value per contract; flag shared rows; state the limit; supplier identity is M2 | EM |
| **R17** | Chain identity by solicitation can collide | Placeholder `X`, `N/A`, `S/O` excluded; duplicate solicitations possible | Two purchases could merge | Exclude placeholders; monitor collisions; add a duplicate-review queue in the 20-chain audit | Data |
| **R18** | Branch-level organization watch has no data | End-user is organization-level; no branch field | “DND or a branch” cannot be fully served | Ship DND organization scope; label branch provisional; add GEDS branch mapping | Product / data |
| **R19** | Brief artifact can drift from the source | Brief copies citations at creation; source may change | A forwarded brief could become stale | Date and version the artifact; keep immutable snapshot; re-publish, do not mutate | EM |
| **R20** | Public brief URL enumeration | Brief locks a public unguessable id; the id generator is not built | Someone could guess other briefs | Generate the id server-side; no personal names in default title; test enumeration resistance | EM |

## Product and delivery risks

| ID | Risk | Evidence | Impact | Mitigation | Owner |
| --- | --- | --- | --- | --- | --- |
| **R21** | 20-chain CanadaBuys side-by-side | V5.1 run against the retained 2026-11-29 edition: 20 rows, 355 field checks, 0 data differences, 0 unexplained | Acceptance 3 proven | Keep `scripts/verify-procurement-v51.ts` and `V5.1-TABLE.md`; never compare to the live site | PM / EM |
| **R22** | Six adversarial chains mix retained and synthetic rows | V5.2: five retained 2026-11-29 chains plus one labelled synthetic missing-deadline case; 0 false yes; positive control yes | The PM/UX set may include a condition not covered | Keep the six named cases as regression; add any PM/UX-specific case to the same harness | PM / EM |
| **R23** | Both-seat task test not run | No external users yet | Acceptance 5, 7, 8, 9 unproven | V5.3 with ≥5 completed users per seat across ≥4 firms per `VALIDATION.md` | PM |
| **R24** | Review latency and watch-view return unproven | No launch | Acceptance 6 unproven | Measure 80% opened within one business day and 4 of 5 weekday visits for three weeks; dismissals not outnumbering saves | PM |
| **R25** | In-app-only is a habit bet, not a delivery detail | No external trigger; no email digest | Out of sight, out of deadline | Week-two gate W3.6; watch view default home, unread count, Reviewed; stop signals in R38 | PM |
| **R26** | Public page performance/caching unknown | No route yet | Slow public reads or high origin load | Short public cache; materialised read model; load test | EM |
| **R27** | Auth gate may leak into public route | Home app workspace middleware | Signed-out citation 302s instead of 200 | Mount public route outside the workspace gate; test unauth 200 | EM |
| **R28** | Bun mismatch | Repo pins `bun@1.3.5`; local `bun --version` is 1.4.4 | CI/runtime difference | Run the focused suite with `bunx bun@1.3.5` before release | EM |
| **R29** | No remote migration or D1 binding applied | Local only | Production cannot serve | Release step after V5.1–V5.4/V5.6 and the user's explicit deploy and migration authorization; no local shortcut | CoS / EM |
| **R30** | `wrangler` remains in package scripts | Repo constraint; do not add new wrangler commands | Tooling drift | Do not add; use `cf` when deploy is authorized; migrate separately | EM |
| **R31** | Citations are not yet rendered bilingually on the page | Citation object carries one language; edition has EN/FR titles | Acceptance 2 (“cited in English and French”) unproven | P2.1 renders EN/FR labels for the same record; add a language chip when one side is missing | EM / UX |
| **R32** | No reason block is deliberate, but the UX spec still describes one | `UX-MILESTONE-1.md` why sections | UI may build a dead block | Follow the brief; the why block is M2; remove it from M1 anatomy | UX / UI |
| **R33** | Lobbying remains blocked at REG-09 | 403 on both bulk exports, dictionaries and register views | Cannot match AURION’s lobbying claim | Out of M1; no route; revisit only with a supported publisher path | CoS |
| **R34** | Public release changes the live manifest/capabilities | Only `statutes-canada` is queryable; 17 sources disabled | A new source in the manifest is a scope decision | Signed D-08 + user deploy authorization; update capabilities and docs together | CoS / EM |
| **R35** | Neutral `/record/` URL is locked but the route is not built | Brief locks `/{lang}/record/{chainId}`; slice uses it | A route might reintroduce the buyer segment | P2.1 builds the neutral path; no buyer segment; anchor preserved | EM |
| **R36** | Brief artifact is EN-only and mutable | `buildCitedBrief` emits `/en/brief/…`; creation copies citations; French brief is an open decision | FR readers and stale forwarded briefs | Decide FR in M1 or defer; keep an immutable version; re-publish, do not mutate | EM / UX |
| **R37** | Observation/correction state is not in the slice | The archive is a complete replay; no partial-import or correction row exists | A future partial import could be misread as a buyer removal | C1.6 adds `not observed in this import` and `our-record` correction states; action unchanged | EM / data |
| **R38** | Out of sight, out of deadline | In-app only, no external trigger; the product depends on the user remembering to open it | A quiet week looks like no change; deadlines pass unseen | Watch view default home; week-two gate: visits below three/week, unread growth, or "can you email me?" stops the in-app-only bet | PM |
| **R39** | Watch view structure is built but the visual spec is pending | Routes and state exist; no final visual system | Acceptance 9 polish and usability unproven | Apply the UI designer’s watch/chain spec without inventing a competing system | EM / UI | V5.3 |

## What would make me stop

- The licence enforcement point (V5.6) cannot be written and tested before the public route ships.
- The in-app-only week-two gate shows users are not returning and the user will not authorize an email fallback.
- The 20-chain side-by-side finds an unexplained discrepancy in title, buyer, contracting
  authority or closing date.
- Any of the six adversarial chains returns `yes` when the user cannot act.
- The Who block cannot keep buyer, contracting authority and end user separate with citations.
- The public route cannot return 200 signed out without breaking the workspace gate.
- The brief cannot copy citations exactly, forcing the GR user to re-key them.