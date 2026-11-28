# Discover a CivicSignal deployment

Give an agent the API base URL and configure its workspace API key as a secret. Discovery documents are anonymous GETs and consume zero workspace units. Authenticated retrieval uses `Authorization: Bearer <workspace API key>`.

## Public deployment

The public API serves version `0.1.0`. Its manifest lists the advertised HTTP routes and MCP tools. Read `coverageNote` for the verification boundary. Edition availability, language coverage, and freshness require authenticated retrieval. On November 28, 2026, anonymous checks verified the homepage, discovery documents, and both Markdown guides. The manifest’s MCP tool names matched the live `tools/list`, and an anonymous statute lookup returned `401 KEY_REQUIRED`. [Homepage](https://civicsignal.chesterhillsolutions.ca/) · [Live manifest](https://api.civicsignal.chesterhillsolutions.ca/.well-known/civicsignal.json) · [Agent instructions](https://api.civicsignal.chesterhillsolutions.ca/llms.txt) · [Agent guide](https://api.civicsignal.chesterhillsolutions.ca/docs/agents.md) · [Authentication guide](https://api.civicsignal.chesterhillsolutions.ca/auth.md)

The public documentation Worker adapts the legacy manifest and agent instructions and uses the serving API’s discovery documents on newer versions. The collection OpenAPI documents below describe the release candidate. [Documentation Worker](../services/api-guides/wrangler.jsonc) · [Public verification receipt](evidence/2026-11-28/public-discovery-cloudflare.json)

## HTTP source inventory in the release candidate

The `1.0.0-rc` Worker checks its configuration and serving data and reports each discoverable source in `sources[]`. Read `/.well-known/civicsignal.json` for the machine-readable contract or `/llms.txt` for the same sources and research questions in plain text. Use the `request` from an available edition on the same API origin. OpenAPI documents are anonymous and describe the collection contract, including operations that depend on preview configuration or serving data.

| Source | What the authenticated preview can retrieve | Reference |
| --- | --- | --- |
| Federal statutes and regulations | Exact provisions, observed corpus changes, topic search and statute briefs. Semantic search and BYOK chat depend on the configured backends. | [Candidate API routes](../README.md#release-candidate-api-contract) |
| House and Senate Hansard | Search and exact lookup of cited excerpts by chamber and language. | [Hansard API](HANSARD-API.md) |
| Canada Gazette | Part I and II regular and extra issue metadata search and lookup. The separately configured Part III citation preview looks up a statute year and chapter in the latest verified issue. | [Gazette API](GAZETTE-API.md#http-contract) · [Part III citation preview](GAZETTE-API.md#part-iii-citation-preview) |
| Gazette and Hansard change feeds | Observed additions, corrections and removals in Parts I and II and both chambers’ debates. | [Source change feeds](SOURCE-CHANGE-FEEDS.md) |
| Parliamentary catalogues | LEGISinfo bill metadata, both chambers’ Journals and their passages, recorded divisions and member positions in the published session. | [Parliamentary catalogues API](PARLIAMENT-CATALOGUE-API.md) |
| Bill and study briefs | S-5’s legislative history in 44-1 and the House ENVI freshwater study report and government response in 45-1. | [Bill brief](BILL-TRACE-API.md#http-contract) · [Study brief](BILL-TRACE-API.md#committee-study-action) |
| Committee corpus and calls for briefs | 45-1 House, Senate and joint committee meetings, records, passages and submissions. Discovery lists available House calls for briefs separately, including when only the call data is materialized. | [Committee API](COMMITTEES-API.md#routes) · [Calls for briefs](COMMITTEES-API.md#calls-for-briefs) |
| House written questions | Search questions and retrieve linked government replies, attachments and coverage by session and language. | [Written questions API](WRITTEN-QUESTIONS-PREVIEW.md#endpoints) |
| Federal consultations | Search and retrieve bilingual Open Dialogue catalogue records, dates, status, report links and observed revisions. | [Consultations API](CONSULTATIONS-API.md#routes) |
| NSERC College and Community Innovation and ESDC funding | Search program editions and retrieve cited eligibility, program terms and edition history. | [Funding API](FUNDING-PROGRAMS-API.md) |
| ECCC audits and evaluations | Search indexed report passages and retrieve cited editions and their observed versions. | [Departmental publications API](DEPARTMENTAL-PUBLICATIONS.md#http-preview) |
| Government Electronic Directory Services | Search people and organizations and retrieve contacts and the organization hierarchy from a published GEDS snapshot. | [GEDS API](GEDS-API.md) |

## Read source availability

For each source, `status` reports the result of the deployment’s check.

| Status | What the agent can do |
| --- | --- |
| `available` | Choose a published `editions[]` entry with the required language and scope. Send its example GET request to this API origin using the workspace key. |
| `disabled` | Skip this source on this deployment. |
| `empty` | The source check completed and found zero qualifying editions. Treat the source as a coverage gap. |
| `unavailable` | A required binding or readable publication is missing, or a publication is in progress. Recheck discovery later. |

An edition carries a scope such as a parliamentary session, Gazette part or catalogue. Its dates describe different events.

| Field | Meaning |
| --- | --- |
| `observedAt` | Latest recorded source observation or intake run for the scope. Individual records can have older observations. |
| `coverageThrough` | Cutoff recorded by the serving snapshot or historical study. |
| `publishedAt` | When the local edition was imported or materialized. |
| `latestRecordDate` | Newest dated record in the edition, such as a Hansard sitting or the date a written question was asked. |
| `revision` | Stored revision for the edition, when available. |

A missing date means the deployment lacks that timestamp. Use a collection’s coverage operation where available to inspect unresolved editions, missing attachments or metadata-only records. Retrieval on the release candidate requires `civicsignal.retrieve`. Its top-level `coverage` field describes the statute service. A successful empty search can occur within an available edition.

```sh
curl -fsS "$CIVICSIGNAL_URL/.well-known/civicsignal.json" |
  jq '{version, available: [.sources[]? | select(.status == "available") | {id, editions}]}'
```

## MCP

Use Streamable HTTP at `/mcp`. Configure the workspace key on the client, initialize the connection, then use `tools/list` for the callable names and input schemas. On the release candidate, initialization, listing and notifications require authentication and consume zero units. A successful retrieval tool call consumes one unit.

The public `0.1.0` server listed `brief_topic`, `statute_lookup`, `cite_provision`, and `debate_citations` on November 28. Listing confirmed the tool interface. Check authenticated results for source coverage.

The release candidate’s MCP tools focus on federal statutes and regulations. Parliamentary, Gazette and departmental preview retrieval uses HTTP.

| Tool | Returns |
| --- | --- |
| `cite_provision` | Exact section by Act or regulation title and provision label, with its official citation and recorded status. |
| `statute_changes` | Paginated metadata for observed additions, changes and removals, with official citations. |
| `statute_lookup` | Current federal corpus search with source citations. Requires semantic retrieval. |
| `brief_topic` | Cited federal statute brief with explicit coverage. Requires semantic retrieval. |

## Private scheduled archives

Cloudflare stages source archives and verification receipts for use by operators. The public API’s live source inventory determines which editions clients can query.

- The shared publications runner covers Annual Statutes, Charter Statements, Parliamentary Budget Officer publications, Auditor General reports, Finance Canada budgets and economic updates, HillNotes, public Orders in Council, Main and Supplementary Estimates, Public Accounts, Statistics Canada’s *The Daily*, and the Table of Public Statutes and Responsible Ministers. Each archive has its own edition boundary. [Collection scopes and run receipts](REFRESH.md#cloudflare-public-publication-archives)
- Separate private jobs archive House and Senate Order Papers and Notice Papers, House projected business, Library of Parliament legislative summaries, the Senate committee directory, Gazette Part III and commencement references, selected bill documents, and Journal-derived sessional-paper metadata. [Chamber agendas](REFRESH.md#cloudflare-chamber-agenda-archive) · [Library summaries](REFRESH.md#cloudflare-library-of-parliament-summary-archive) · [Senate directory](REFRESH.md#cloudflare-senate-committee-directory) · [Gazette](REFRESH.md#cloudflare-canada-gazette-refresh) · [Parliament](REFRESH.md#additional-private-weekly-cloudflare-refreshes)
- The federal institution coverage report, official institution titles and GC Service Inventory refreshes are also private. The report tracks source-specific coverage and links to verified outputs in R2. [Institution coverage runbook](REFRESH.md#institution-coverage-report)

## Jon’s apprenticeship question

“Who is asking for more apprenticeship training places, and which federal programs could fund that capacity?”

Select the entry with `id=apprenticeship` and the desired language under `researchQuestions`. The entry lists executable steps and any missing sources. Its status is `available` when both required source editions can be queried, `partial` when just one can be queried and `unavailable` when neither can. A successful search may return zero matches. Use the source citations from the results to support the answer.

```sh
curl -fsS "$CIVICSIGNAL_URL/.well-known/civicsignal.json" |
  jq '.researchQuestions[] | select(.id == "apprenticeship" and .language == "en")'
```

Against the acquired 45-1 committee and funding catalogues, the first search finds Polytechnics Canada’s submission to the House Finance Committee. The testimony search returns named speakers and citations from the House Human Resources Committee. Read each passage before attributing a position. The ESDC search finds the Union Training and Innovation Program infrastructure expansion call. Open the returned program ID with the same language to check eligibility, funding limits and closing date. An award or a change in waitlist length requires separate evidence. [Funding terms and bilingual acceptance case](FUNDING-PROGRAMS-API.md#verify-the-policy-questions)

The acceptance test sends anonymous discovery requests to the Worker, executes the advertised steps with an authenticated workspace key in both languages and checks the brief, testimony, official links and program terms. To run it against acquired data, set `CIVICSIGNAL_FUNDING_SQLITE` and `CIVICSIGNAL_COMMITTEES_D1` to the serving SQLite files and run `bun run test test/endpoints.test.ts`. The default suite also exercises an installation with French-only ESDC coverage, an unreadable committee corpus and disabled sources.
