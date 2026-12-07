# Product review 2026-12-07

**Status:** product review record, 2026-12-07. It authorizes nothing and changes no gate.
Nine independent reviews - CPO, three PMs, UX, UI and three engineers - informed it. The
same day's user decisions are recorded in `docs/RECONCILED-PLAN.md` section 14, and
section 10 there stays the work order.

## 1. Product thesis and the spine

Thesis, verbatim: "CivicSignal is a cited Canadian policy-intelligence workspace for
staffers and GR teams".

The spine is **WATCH -> TRIAGE -> CITE -> BRIEF**:

| Stage | Surface | Role |
| --- | --- | --- |
| WATCH | Watchlist | the queue |
| TRIAGE | Home | the inbox |
| CITE | Saved sources | the citation shelf |
| BRIEF | Briefs | the output |

The policy file is the scoped loop; everything else is settings.

## 2. Surface verdicts

| Verdict | Surfaces |
| --- | --- |
| Clear | Calendar, Saved sources, Members |
| Weak | Home, Watchlist, Briefings, Procurement, Sign-in, public procurement pages, API/MCP, public home |
| Incoherent | Policy file, Source records, Admin/Operations |

## 3. Prioritized roadmap

**P0**

- Watchlist table
- Merge Source records into Sources
- Policy-file goal + settings route
- Procurement truth/bugs
- Overview activity + all drafts
- Session/auth
- Ops deadlock/receipt/CAS
- Retrieval JEV budget/hybrid limit/deadline/502
- Public procurement watch dead-end

**P1**

- Occurrence ledger + Operations screen
- One Watches component
- Activity inbox
- API contract unification (one list key, pagination, lookup, error envelope, core OpenAPI, key issuance, homepage links)
- MCP docs/error mapping
- One design-system pass
- Workspace duplication cleanup
- Procurement front door + public brief branding

**P2**

- Pagination standardization
- Pipeline schema cleanup
- Worker vs Bun/Postgres parity (retired by the Cloudflare-only user decision, 2026-12-07 - kept here as a record of the review, not as work)
- French/meta polish
- Lint-ratchet

These are product-priority inputs, not a second work order: `docs/RECONCILED-PLAN.md`
section 10 stays the work order.

## 4. Kill list

- Source records nav item
- Two of three procurement rail destinations
- One of Briefings vs per-file briefs
- /procurement as front door
- The second API plane as a product surface

## 5. Protect list

- Procurement record honesty
- Calendar verified-date discipline
- Saved sources
- Bilingual/44px/shell craft
- Agent manifest/OpenAPI

## 6. What this review does not do

It makes no product or legal decision and authorizes no deploy, spend, hosted call or
release. Its P0/P1/P2 roadmap, kill and protect lists are priority inputs for the
product owners; they do not change a gate in `docs/RECONCILED-PLAN.md` section 6 or the
release sequence in `docs/V1-RELEASE-CANDIDATE-PLAN.md`.

## 7. Standing engineering standard

The user's standard, verbatim: "We want to do as much of the work in a way that's
repeatable, well documented, DRY, and updatable as it's a somewhat brittle model overall."

Every wave is held to it, expanded exactly as follows:

- **Repeatable** - idempotent scripts and operations, deterministic generation, no
  manual-only steps, migrations tracked.
- **Well documented** - design record, data model, runbook and "how to update" per
  system.
- **DRY** - one canonical helper per concept: no duplicated queries, predicates, error
  envelopes, pagination shapes or citation mappings.
- **Updatable** - versioned schemas and interfaces, forward migrations, config over
  hardcoding, feature flags, no edits to hash-pinned vendor code.
- **Brittle by design, acknowledged** - invariants enforced in code and tested at the
  boundaries.

## Sources

- `docs/RECONCILED-PLAN.md` (sections 6, 10 and 14); `docs/V1-RELEASE-CANDIDATE-PLAN.md`
- `docs/decisions/2026-12-07-external-sign-in.md`; `docs/decisions/2026-12-07-D-05-review-index.md`; `docs/decisions/2026-12-07-D-06-audience.md`
- `CONTEXT.md`; `docs/product/procurement/BRIEF.md`
