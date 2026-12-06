# AURION: the product-mog frame

**Status:** working note, 2026-12-04. Public-site review plus the current pipeline inventory.
**Decision:** compete. We do not sit beside AURION. We make a procurement-only
dashboard look like a lookup table.

**Assumption:** AURION is an external product. If Dominion Dynamics is a partner or
our own brand, the same list becomes the build order.

## The one line

AURION tells you what Ottawa is buying. CivicSignal tells you why, what changed, and
what to do about it, with a citation.

Shorter: **they index the purchase. We index the reason.**

**Build status, 2026-12-04:** milestone 1 proves the **change** and the **proof**. The
reason layer is milestone 2. The product brief is
`docs/product/procurement/BRIEF.md`; it controls the build order where this note and
the brief disagree.

## What AURION is

A public site by Dominion Dynamics. The page title is "Canadian Federal Procurement
Intelligence". The sign-in page says: "Free, open intelligence on Canadian federal
procurement, lobbying, and supplier networks." Sign-in uses Google or Microsoft.
Discover, Entities, and Watchlist require sign-in. Dashboard, Procurements, and
Organizations are open.

Observed surfaces, 2026-12-04:

| Surface | What it shows |
| --- | --- |
| Dashboard | Data through 2026-12-05. 172 published this week, 27 awards filed. Open tenders, a live feed, and five anomalies. |
| Procurements | 843 active chains, 219 close in 7 days. Search, organization filter (73 options), sort, include closed, save view. |
| Organizations | 50 organizations, $81.36B total. Chains, share of spend, total spend, exclusive and shared spend. |
| Entities | Supplier pages. Gated. |
| Watchlist | Gated. |
| Discover | Gated. |

The procurement table carries title, organization, stage, value, time left, and
posted date. Notice identifiers are CanadaBuys (`cb-...`) and PSPC
(`WS...-Doc...`). A dashboard item reads "New ACAN pairing · first sole-source to
this buyer". Another reads "Recent award". DND shows 5,059 chains and $36.97B, DFO
2,080 chains and $20.76B, and PSPC 4,510 chains and $11.82B.

## What makes it tick

Five jobs produce the visible product. The first is observed. The rest are inferred
from the surfaces and are consistent with the data shown.

1. **Acquire notices.** Tenders, amendments, awards, ACANs, and RFIs.
2. **Resolve chains.** Link notice, amendment, award, and contract history into one
   procurement that lives over time.
3. **Resolve entities.** Map supplier names to one supplier. Map issuer name
   variants to one organization.
4. **Roll up.** Spend, chain counts, exclusive and shared spend, closing windows.
5. **Signal.** Recent awards, first sole-source pairings, pre-qualified suppliers,
   anomalies.

The product layer on top is watchlist, saved views, a live feed, and search.

## Scorecard

The honest position. We are ahead on the record. We are behind on the market.

| Dimension | AURION | CivicSignal | Verdict |
| --- | --- | --- | --- |
| Procurement acquisition | CanadaBuys, PSPC | 33,801 tender and amendment identities replayed; 5,106 awards; 1.3M contract rows | Level |
| Chain object | 843 active, lifetime chains | Links exist, no chain product | Behind |
| Supplier entity pages | Yes | No | Behind |
| Organization spend rollup | $81.36B across 50 orgs | No | Behind |
| Procurement watchlist | Yes | Policy watchlist only | Behind |
| Saved views | Yes | No | Behind |
| Procurement signals | Award, sole-source, anomaly cards | No procurement rules | Behind |
| Lobbying | Claimed | Blocked at the publisher (403) | Behind |
| Freshness and UX | Data 2h old, live | Pre-alpha, 17 sources disabled | Behind |
| Change and corrections | Current state | Cursor journals, correction and removal events | Ahead |
| Citations and languages | Not shown | Official citation, English and French | Ahead |
| Policy context per record | None | Statutes, Hansard, committees, consultations, funding, GEDS | Ahead |
| Agent access | Website | Manifest, MCP, OpenAPI, metered keys | Ahead |
| Breadth of record | Procurement only | 113 publication families | Ahead |

We do not need to win every row. We need to make their rows look like columns in a
table we own.

## The mog: five axes they cannot follow without becoming us

**1. Context per record.**
Every tender and award links to the statute or regulation that enables it, the
committee study that preceded it, the Hansard exchange that explains it, the
consultation that shaped it, the funding program that pays for it, and the
organization chart that owns it. AURION shows a purchase. We show the reason.
Their answer to "why" is a link out. Ours is a record.

**2. Change per record.**
The amendment diff is the product. Closing date moved. Requirement rewritten.
Award value changed. Record removed and republished. We already run cursor journals
with correction and removal events. AURION shows the current state. We show the
edit history and the chain timeline.
This is the single feature a bid team will pay for, because the amendment is where
deals are won and lost.

**3. Proof per record.**
Official citation, exact record, both languages. Compliance and government
relations buyers cannot work from a dashboard with no citation. AURION shows a
number. We show the number and the document that establishes it.

**4. Agent access.**
AURION is a website behind a Google login. We have a discovery manifest, MCP tools,
OpenAPI, and metered workspace keys. Every agent that answers a procurement question
should call us, not scrape them. Distribution is the mog that compounds.

**5. Pre-RFP signals.**
AURION starts at the notice. We can start earlier: consultations, committee studies,
departmental plans, funding decisions, Gazettes, Ombud findings. "This buyer is
about to buy" is a better product than "this buyer is buying". They cannot produce
it from procurement data alone.

## The data side: mostly already built

The first read undersold this. The link graph is not a plan. It is a script.

| Piece | Where | State |
| --- | --- | --- |
| Chain links | `scripts/canadabuys-procurement-links.py` | Tender to award to history, with explicit statuses: matched, issuer-disagrees, outside-tender-inventory, missing. |
| Contract versions | same script | Reconciles the fiscal export against consolidated history. 87 of 88 differences are identical versions. One remains open. |
| Issuer identity | same script, FIN-15 findings | 16 name variants and three genuine conflicts. Needs one issuer identity, not a local alias table. |
| Money sources | FIN-15, FIN-16 | 5,106 award notices, 24,632 history rows, 1,336,147 proactive rows. They overlap. |
| Context match | `src/web/policy-file-feed.ts` | `term` and `study-link` match reasons, stem matching, and dismissal reasons: off-topic, term-ambiguity, wrong-subject. |
| Store | `migrations/` | No procurement tables yet. Records live in archives and coverage receipts. |

Two corrections from the local slice: AURION's 5,059 DND chains is a lifetime scope; our retained
replay has 4,795. And 0 of 688 DND award notices match consolidated contract history by contract
number, because the history names PSPC as issuer. The history layer needs a role-aware join before
the page can claim it.

So owning the frame is three joins, not three acquisitions:

1. **Identity join.** One issuer, one supplier. The statuses above are the work queue.
2. **Money join.** One canonical award value, deduplicated across award notices, contract
   history, and proactive disclosure. Do not sum the three. Choose one spine and say
   which one it is.
3. **Context join.** One relevance rule from a procurement record to a law, committee
   study, or Hansard exchange. Reuse the feed's match reasons and its dismissal
   reasons. Show the reason on every link.

The context join is the only one where a wrong link is worse than no link. Precision
beats recall. The dismissal record is training data. Publish the match reason beside
every related record.

The residual data work is small. The decisions are not: which money source is
canonical, and how much context precision is enough to ship.

## What parity requires

Parity is a retention requirement, not an acquisition requirement. We acquire users on
the change and the proof; we keep them by closing these rows. Do not build parity
first. It produces a worse AURION and burns the window.

These are the rows we lose today:

- A chain object with a stable identity and a timeline.
- A supplier page with resolved identity and award history.
- An organization spend rollup with exclusive and shared spend.
- A procurement watchlist with a closing-soon view and saved views.
- Signal cards with reasons, not scores.
- Daily freshness, shown.
- A lobbying route. REG-09 returns HTTP 403 today. AURION claims lobbying. Concede
  the axis or fix the route before the first sales call.

## The build order (set 2026-12-04)

The edit is the habit. The reason is the story. Build the habit first.

**0. Gate.** D-08 serving for FIN-13, FIN-14, and FIN-15. Issuer identity. A per-chain
value with its basis. No spend total. Nothing ships before this.

**1. Public, cited chain record.**
DND first. Change-first order: action verdict, latest change, field-level amendment
diff, amendment timeline, provenance, three roles (buyer, contracting authority, end
user), award and contract history, coverage and freshness. English and French
citations. A forwarded URL opens signed out.

**2. Watch, digest, organization watch, brief.**
A pursuit watch and an organization watch. The digest line carries the action and the
date. A dated cited brief is created behind the gate and published at a public URL.
This is the habit and the GR seat.

**3. Procurement-native reason (M2).**
ACAN justification, planned-procurement context, and identifier-linked funding.
Precision gate: 20/20 on a hand audit. No identifier, no link.

**4. Policy context (M2).**
Committee, Hansard, and statute. Two-key rule: match evidence plus official citation,
or no link. Show the reason. Dismissals are persistent.

**5. Open the agent surface.**
MCP tools for procurement lookup, chain history, and change polling. Publish them in
the manifest. Make the agent answer cite us.

**6. Widen.**
PSPC and DFO, then the remaining organizations. Supplier pages, spend rollups, signal
cards, and lobbying follow. By then the change and reason layers are the product, and
the procurement table is the commodity.

## The demo that proves the mog

Take one live AURION tender, "Cloud Based Command and Control (CBC2)" or a DND
award. Show what milestone 1 can prove:

- the page opens on the action verdict and the latest change;
- the amendment timeline with a field-level diff and the official amendment cited in
  English and French;
- buyer, contracting authority, and end user as three separate, cited roles;
- the award and contract history, with the value and its basis;
- a forwarded citation URL that opens for a colleague with no account;
- the DND organization watch and a dated cited brief.

Put it next to the AURION page. They show the notice, the stage, the value, and the
date. We show the edit, the consequence, and the proof. The "why" demo comes in M2,
when the reason layer is served and precise. The M1 test is simpler: the reader learns
in ninety seconds what would have taken a manual amendment diff.

## What would make me stop

- Procurement serving cannot hold daily freshness.
- Entity resolution cannot reach usable precision. Sixteen issuer variants and three
  real conflicts are open today.
- Lobbying stays blocked and the buyer requires it.
- The context links cannot be made with confidence, so the "why" is decoration.
- We ship a preview instead of a product. The mog is a serving build, not a
  positioning deck.

## Sources

- AURION: <https://aurion.ddc2.com/> (Dashboard, Procurements, Organizations,
  sign-in), reviewed 2026-12-04.
- `docs/PIPELINE-INVENTORY.md`: FIN-13, FIN-14, FIN-15, FIN-16, REG-09, GOV-18.
- `docs/MASTER.md`: live corpus, disabled sources, workspace preview state.
- `docs/PLAN.md`: CanadaBuys replay and serving evidence.
- `docs/SOURCE-CHANGE-FEEDS.md`: change event contract.
- `CONTEXT.md`: product language.
