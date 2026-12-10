# Licence register

Every corpus this product touches, the reproduction regime its source actually
permits, and what that means for what leaves the building.

**This document and `src/corpora/policies.ts` are the same fact in two forms.** The
TypeScript is the enforcement point — `src/licensing.ts` strips an item to its policy
before it can be emitted, so a route cannot leak a corpus it has no right to
redistribute. If you change one, change the other. The test suite in
`test/licensing.test.ts` asserts the boundaries hold.

## The short version

| Corpus | Regime | Commercial? | What we may emit |
|---|---|---|---|
| Federal statutes and regulations | Open Government Licence – Canada | **Yes** | Full section text, with attribution |
| Ontario statutes and regulations | Crown copyright — reproduction permitted | **Yes** | Full section text, with attribution |
| Federal and provincial election results | Open Government Licence – Canada | **Yes** | Full data |
| House of Commons debates (Hansard) | Crown copyright | **No** | Short excerpt + speaker + date + link |
| Senate debates (Hansard) | Senate reproduction terms | **No** | Short excerpt + speaker + date + section link |
| ParlVu live proceedings (House AV) | House of Commons permission; robots `Disallow: /` | Metadata only (facts are not copyrightable) | Meeting metadata and the official player link, with ParlVu/Hansard attribution; no media, playlist, transcript or measured excerpt redistributed. Enabled on the single public surface; robots/rights questions open. |
| Provincial legislative debates | Crown copyright | **No** | Short excerpt + speaker + date + link |
| Canada Gazette | Crown copyright, mixed provenance | **No** | Metadata only |
| Bill status and identifiers | Crown copyright | Metadata only (facts are not copyrightable) | Identifiers, sponsor, stage, dates, link |
| News headlines and metadata | Per-publisher terms | Metadata only | Headline, outlet, timestamp, link |
| GDELT global press monitor | GDELT terms, attribution required | Metadata only | Headline, timestamp, link, tone |
| CanadaBuys tender notices and amendments (FIN-13) | Open Government Licence – Canada | **Yes** | Full record and amendments, with attribution and retrieval date |
| Notices of planned procurement and ACANs (FIN-14) | Open Government Licence – Canada | **Yes** | Full record, with attribution and retrieval date |
| CanadaBuys award notices and contract history (FIN-15) | Open Government Licence – Canada | **Yes** | Full record, with attribution and retrieval date; no cross-source totals |
| Proactive contract disclosures (FIN-16) | Open Government Licence – Canada | **No** in public M1 | Not emitted publicly until D-08 extends and PII is removed |
| HYDAT historical hydrometric data (DAT-05) | Open Government Licence – Canada; ECCC data-server terms; Water Office byline | **Yes** for derived values | Station metadata and derived daily values, with attribution and a source link; never the raw database |

### Procurement — scoped D-08 sign-off

The product owner signed D-08 for three procurement sources on 2026-12-04:

- FIN-13, CanadaBuys tender notices and amendments.
- FIN-14, notices of planned procurement and ACANs.
- FIN-15, CanadaBuys award notices and contract history.

FIN-16, proactive contract disclosures, is **not signed**. It stays out of the public page. The
blocker is personal information: the source carries `buyer_name` and contact fields. Revisit only
after a row-level PII review and a new sign-off.

Conditions of the sign-off: attribution and a source URL on every page; the retrieval date; no
claim that the record is the official version; bilingual coverage where the publisher provides it;
the correction and removal rules in `SOURCE-CHANGE-FEEDS.md`; no totals across award notices,
contract history, and proactive disclosure.

The enforcement point for the procurement route is `src/procurement/licensing.ts`. It keeps the
FIN-13/14/15 public scope, blocks FIN-16 from public emission, and requires attribution and a
retrieval date on every public row. The test is in `test/licensing.test.ts`.

**Scoped public beta (2026-12-05):** the procurement record is live read-only at
`civicsignal.chesterhillsolutions.ca/en/record/{chainId}` (and `/fr/...`) from the retained
2026-11-29 edition under D-08 as above. FIN-16 proactive rows are stored privately and are
never emitted (live JSON carries `proactive: []`, `proactiveOmitted: true`,
`fin16Public: false`). This beta is not a validated release: V5.3 external validation and
the unrelated full-suite failures remain open. Receipt:
[`VERIFICATION.md`](product/procurement/VERIFICATION.md).

## The two that decide the product

### Statutes — clean, and the reason the product is sellable

The **Reproduction of Federal Law Order** (SI/97-5, P.C. 1996-1995, 19 December 1996)
is an Order in Council under s.12 of the Copyright Act that grants blanket permission
to reproduce primary legal information:

> Anyone may, without charge or request for permission, reproduce enactments and
> consolidations of enactments of the Government of Canada, and decisions and reasons
> for decisions of federally-constituted courts and administrative tribunals, provided
> due diligence is exercised in ensuring the accuracy of the materials reproduced and
> the reproduction is not represented as an official version.

There is no fee and no permission requirement, and the Order is not limited to
non-commercial use. Two conditions attach: exercise due diligence on accuracy, and do
not represent the reproduction as an official version. Both are enforced by the
`attribution` string on the corpus policy.

Ontario's position is equivalent: the Government of Ontario permits any person to
reproduce the text and images of statutes, regulations and judicial decisions without
seeking permission and without charge, provided the copy is accurate, is not
represented as an official version, acknowledges Crown copyright, and carries the
notice that it is an *"unofficial version of Government of Ontario legal materials."*
Yukon and Nunavut grant comparable permission. Other provinces set their own policies
and must be checked individually before their material is added.

**Known ambiguity, recorded honestly:** the Order permits *reproduction*. Whether it
extends to the separate copyright right to *communicate to the public* — and whether it
extends to Canadian law accessed from outside Canada — is not settled. The Order also
does not cover provinces or municipalities. We therefore attribute, we link to the
official source for every item, and we do not present any output as the official text.

### Debates — the boundary that shapes the design

Use the House Speaker's permission for federal Hansard. It permits accurate
non-commercial reproduction presented as unofficial. The general permission
excludes commercial use. The Office of the Speaker accepts written applications
for authorization. The House publishes XML as open data, subject to the source's
reuse terms. [House terms](https://www.ourcommons.ca/en/important-notices) ·
[House open data](https://www.ourcommons.ca/en/open-data)

The Senate publishes separate terms permitting accurate, unofficial reproduction and
excluding use for financial gain. The local Senate adapter applies its own `cite-only`
policy and links to the official transcript section. Commercial use remains a D-08
decision. [Senate terms](https://sencanada.ca/en/intellectual-property/)

Ontario is explicit: the Speaker's permission covers using excerpts "without charge"
for uses that are "reasonable, fair and non-commercial, and must credit the Assembly."
**Non-commercial only.**

CivicSignal's debates policy is `cite-only`. It retains the speaker, sitting date,
and official citation. Where excerpt use is permitted, the adapter can return
up to 400 characters of attributed text. The cap is CivicSignal's product limit.
Commercial plans for indexing and excerpt delivery need a documented basis for
the intended use. Confirm that basis before publishing a commercial Hansard feature.

The local importer stores short excerpts. The shared corpus policy excludes full
speech bodies from cite-only responses.

### ParlVu live proceedings — enabled on metadata terms, rights questions open

ParlVu is the House of Commons live player. The live layer is enabled on the
single public surface (`civicsignal.chesterhillsolutions.ca` plus its API) on a
metadata-only basis: event identity, times, venue, channel, the official player
link-out, and the Hansard citation once published. No audio, video, playlist,
transcript or measured excerpt is emitted, proxied or re-hosted.

That is the smallest honest step, not a rights clearance. The published terms
permit accurate, unofficial, non-commercial reproduction, but `robots.txt` is
`Disallow: /`, distribution is not affirmatively permitted, commercial purpose
is excluded, and transcription/retention are unaddressed. The canonical player
URL is unconfirmed. The fetch policy is deliberately bounded (one day, one list,
at most twelve player pages, identified, 30 s cache, no crawl, no media) and the
rollback is a single flag. A Speaker authorisation or documented rights decision,
a D-08 sign-off for customer exposure, and the commercial/transcription decisions
remain open and are listed in
[parlvu/05-live-operations.md](parlvu/05-live-operations.md).

## News

RSS and page-watch feeds are governed by each publisher's terms, and they vary. The
news corpus is `metadata-only`: headline, outlet, timestamp, link, and whatever
classification we derived. Article text is never fetched, stored, or returned.

The wire already has a source policy (`feeds/sources.yaml` in the news pipeline), and
it is the right place to record which feeds permit what. A feed that forbids
aggregation is removed from the feed list, not filtered at emission time.

GDELT is a special case: it never provides article text at all — only headlines and
metadata — so there is nothing to republish. Its terms require attribution, which the
`gdelt` corpus policy carries.

## The Gazette

Canada Gazette notices are Crown copyright, but a Gazette notice can include material
submitted by private parties (public notices, applications), for which Crown copyright
is not assured. The Gazette is therefore `metadata-only` until the provenance of each
notice type is settled, and the ingest job must record which part of the Gazette a
notice came from.

The Gazette preview stores edition metadata, record titles, official links and
explicitly sourced dates. The API applies the `canada-gazette` metadata-only
policy. Hosted source use and refresh frequency remain open under D-08.

## Hydrometric archive (HYDAT)

HYDAT is the Water Survey of Canada's historical hydrometric database: a dated
SQLite release published by Environment and Climate Change Canada at
[collaboration.cmc.ec.gc.ca/cmc/hydrometrics/www](https://collaboration.cmc.ec.gc.ca/cmc/hydrometrics/www/).
DAT-05 retains it and serves station metadata plus year-scoped daily values. Terms
read on 2026-12-09:

- The [Open Government Portal record for Historical Hydrometric Data](https://open.canada.ca/data/en/dataset/1ee9e14d-0814-5201-a3be-705809d8ee0e)
  lists the HYDAT SQL directory as a resource under the **Open Government Licence –
  Canada** (version 2.0). The OGL permits copying, modifying, publishing, adapting,
  distributing and commercial use, provided the source is acknowledged and a link to
  the licence is given where possible.
- ECCC's [Data Services End-use Licence](https://eccc-msc.github.io/open-data/licence/readme_en)
  (v2.1.1, August 2026) governs its data servers and has the same shape: commercial
  use allowed, with attribution such as "Data Source: Environment and Climate Change
  Canada".
- The Water Office [hydrometric disclaimer](https://wateroffice.ec.gc.ca/disclaimer_info_e.html)
  is the strictest reading of the raw product: information "may be distributed or
  copied", but "no agency or individual can bundle the raw information and resell the
  raw information"; value-added products may be charged for, and "an appropriate
  byline acknowledging Environment Canada is required".

**Reading.** Redistribution and commercial use of derived values are permitted. The
Water Office's no-resale condition applies to the raw database, not to a value-added
product; the daily projection is a derivative work and the OGL expressly permits
adaptation while requiring attribution. CivicSignal therefore:

- attributes every serving response with "Data Source: Environment and Climate Change
  Canada", links the OGL, and points at the official station record;
- serves derived values (station fields and daily values projected from HYDAT's
  monthly rows), never the retained zip or SQLite member;
- does not present the values as the official record and carries ECCC's AS IS
  disclaimer.

The `hydat` policy in `src/corpora/policies.ts` records this as
`redistribution: 'open'` with the attribution above and a condition that raw
archive bytes are never emitted. The public door is the Home surface
(`GET /api/hydat/station/<id>` and `GET /api/hydat/series/<id>?series=flow&year=<year>`),
which reaches DAT-05 over a service binding and serves one station or one
year-scoped daily series per request with the attribution in every response.
DAT-05 itself has no route, custom domain or workers.dev address. A bulk
download, the raw HYDAT database, or a commercial raw-data feed needs ECCC's
written permission and a D-08 product sign-off.

## What is deliberately excluded

- **Press journalism** (CBC and others). Excluded by policy in the corpus audit, and
  excluded here. The product is built on official public records, not on other
  people's reporting.
- **The Dictionary of Canadian Biography** — the terms of that work are non-commercial.
- **The Lahman baseball dataset** — research and non-commercial use only.
- **Ontario poll division boundaries** — the Elections Ontario poll-division shapefile
  product is under a *Limited Use* licence that forbids using it to derive another
  data product for distribution or commercial sale. Election *riding* boundaries are
  Open Use and fine. This is why the Ontario products in this repo carry riding-level
  geography, not poll-level.
- **Individual-level political data** — voter files, donor enrichment, scraped contact
  lists. These are not a corpus of this product under any circumstances.

## Rules for adding a corpus

1. Read the source's terms. Do not paraphrase them from a blog post.
2. Record the finding in this document, with a URL and the date it was read.
3. Declare the policy in `src/corpora/policies.ts` with the regime the terms actually
   permit — `open`, `cite-only` or `metadata-only`.
4. Add a test in `test/licensing.test.ts` that fails if the item can emit more than
   its regime allows.
5. If the terms are ambiguous, choose the more restrictive regime until they are not.
