# CivicSignal

CivicSignal is in pre-alpha. It is a civic data platform on Cloudflare: it retrieves cited Canadian federal statutes and regulations, archives federal publications, and follows parliamentary proceedings, in English and French.

There is exactly one public surface, [https://civicsignal.chesterhillsolutions.ca](https://civicsignal.chesterhillsolutions.ca). Everything else - pipelines, containers, archives, databases and the control plane - is private and reachable only through it or through Cloudflare's own tooling. [The surface record](docs/PUBLIC-SURFACE.md) lists what answers publicly and how that is enforced.

The platform runs on Cloudflare Workers, D1, R2, Workflows, Containers, Vectorize and Workers AI. The API provides workspace keys, shared usage limits, exact citations, semantic search, BYOK chat, and an observed change feed.
Clients should discover available HTTP sources and MCP tools from the deployed manifest. Routes, response fields, and tools can change between pre-alpha deployments.

## Project status

CivicSignal is pre-alpha and will stay pre-alpha until a release is stated. The v1 gates are not the current plan, but the defects behind them are still open and are listed plainly in [the master state](docs/MASTER.md#known-defects-and-open-risks). Do not read "deferred" as fixed.

Start with [the master state](docs/MASTER.md) for current status and the reconciled assessment.
Use [the master plan](docs/PLAN.md) for scope, priorities, and the active pipeline work order.
Use its [work order](docs/PLAN.md#immediate-work-order), [package checklist](docs/PLAN.md#phase-1-close-the-v1-release), and [decision register](docs/PLAN.md#decisions-still-required).
Read [the release evidence ledger](docs/V1-RELEASE.md) for requirement checks and dated outcomes.
Read [the operations procedure](docs/V1-OPERATIONS.md) before any remote migration or deployment.
Local tests do not establish production accuracy or performance.

## What it actually does today

- **Statutes and regulations.** Cited retrieval over the federal corpus, exact provisions, briefs, semantic search and a change feed, in English and French.
- **Federal publications.** 113 pipeline families archive official publications with immutable receipts and content-addressed originals. [The pipeline inventory](docs/PIPELINE-INVENTORY.md) records each family's real state, and [the refresh runbook](docs/REFRESH.md) explains how to operate them. A control plane now starts and observes the work for the families it owns instead of each family carrying its own trigger.
- **Parliamentary proceedings.** ParlVu live sessions are followed while the House sits, and machine transcripts (ASR) are produced from the floor, English and French audio. A sitting answer returns timestamped, attributable passages with links to the official player, labelled as a machine transcript until Hansard publishes the official record. Captions are public at `/{en|fr}/parlvu/{sessionId}` with WebVTT and JSON transcripts. [Live operations](docs/parlvu/05-live-operations.md) · [Sitting answer](docs/parlvu/07-sitting-answer.md)
- **Hydrometric data.** The HYDAT bulk lane keeps Environment and Climate Change Canada's water data and serves a station lookup and year-scoped daily series, with ECCC attribution under the Open Government Licence - Canada. Raw archive bytes are never emitted. [DAT-05 lane](docs/DAT-05-HYDAT-HOSTED.md)

Scheduled source archives and the federal institution coverage report are private Cloudflare work. The discovery manifest describes the serving deployment. [Private archive inventory](docs/AGENT-DISCOVERY.md#private-scheduled-archives)

## Validate a change

Use Bun 1.3.5, Node 24 or later, and Python 3.14. Run the full check locally before deploying.
`bun run validate` refuses other Bun versions; `CIVICSIGNAL_ALLOW_UNPINNED_BUN=1` is only for local exploration and prints a warning.

```sh
bash scripts/validate-workers-build.sh
```

Refresh the local source previews with `bun run refresh:consultations`, `bun run refresh:committee-calls` or `bun run refresh:daily`; each writes a receipt with additions, removals and field-level changes. [Refresh runbook](docs/REFRESH.md)

GitHub Actions runs TypeScript and API/MCP smoke tests against local fixtures. Use `bash scripts/validate-workers-build.sh` for full validation in Cloudflare Workers Builds or locally. Collection, publishing and hosted serving checks run in Cloudflare Workflows. [Basic CI](.github/workflows/basic-ci.yml) · [Validation and build commands](docs/V1-OPERATIONS.md#local-and-cloudflare-build-checks)

Nothing is done because it was deployed. [The verification standard](docs/VERIFICATION-STANDARD.md) says what counts as proof: a status code reproduced from outside, a receipt read back from storage, or a rendered state - never a workflow's own success message.

Vendored CHS packages include their runtime files and a pinned [file manifest](vendor/chs-manifest.json).
Run `bun run check:vendor` to check their fingerprints.

`bun run check:lint-ratchet` runs ESLint with the [Callcaster lint rules](house-rules/index.mjs) and compares findings against CivicSignal's [identity baseline](.ratchet-strap.json). Callcaster's console exemptions for tests, operational scripts, and services and its function-length exemption for tests apply here too. After removing violations, run `bun run tools:lint-ratchet:tighten` to remove their allowances. Set `RATCHET_BASE_SHA` to a reachable comparison commit to check baseline growth.

The manifest pins the CHS revision and complete source tree. The billing fix is
also retained as a hash-verified [source patch](vendor/patches/api-billing-0.1.2.patch)
over its recorded base, so refresh works from the original CHS checkout before
that isolated commit is available upstream:

```sh
CHS_REPO=/path/to/chs-corpus bun scripts/vendor-corpus.ts --verify-source
CHS_REPO=/path/to/chs-corpus bun scripts/vendor-corpus.ts
```

Source verification reconstructs the exact pinned Git tree without changing the
source checkout or vendored files. Refresh installs frozen build dependencies for
the five selected packages in a temporary checkout, builds all five, then replaces
the vendored output and records revision, source tree, base and patch fingerprints.
The local source patch is not a published upstream release. The workspace URL
and form utilities have a separate CHS source pin. Add `--workspace-utilities`
to either command to work with that pin.

## Deploying

Deploy the public surface only through the deploy script, from a clean checkout that contains `origin/main`:

```sh
scripts/deploy-cf.sh --execute --only home
```

It verifies the public surface after deploying and fails when the host disagrees. Direct `wrangler deploy` or `cf deploy` against the public host is forbidden: twice an older Home build shipped over the surface from a stale branch and silently reverted it. Services without a project manifest deploy through their own `wrangler deploy --config services/<service>/wrangler.jsonc`; `cf` is the house Cloudflare CLI elsewhere.

## HTTP and MCP

The CivicSignal homepage links to the public discovery manifest, agent instructions, and authentication guide. The manifest reports the deployed API version, HTTP sources, and available MCP tools. [Public homepage](https://civicsignal.chesterhillsolutions.ca/) · [Live manifest](https://civicsignal.chesterhillsolutions.ca/.well-known/civicsignal.json) · [Deployment and discovery guide](docs/AGENT-DISCOVERY.md#public-deployment)

The serving source builds a manifest `retrieval` object for the configured topic mode, policy, and reranker. It appears after the next serving deployment; the live manifest does not report it yet. Authenticated responses carry the per-request observation. [Retrieval policy](docs/AGENT-DISCOVERY.md#retrieval-policy)

The source inventory reports queryable editions, dates, example requests and collection OpenAPI documents. Search live `sources[]` for an `available` edition before using a preview. [HTTP source inventory](docs/AGENT-DISCOVERY.md#http-source-inventory)

### API contract

Each retrieval requires `Authorization: Bearer <workspace API key>` with capability `civicsignal.retrieve`.
A successful retrieval consumes one workspace unit. Validation and retrieval failures and MCP initialization, tool listing, and notifications consume zero units.
A lost usage acknowledgement can return `503/USAGE_UNAVAILABLE` with `uncertain:true` after the usage ledger commits a unit.
Retain `operationId` and `month` for [reconciliation](docs/V1-OPERATIONS.md#uncertain-usage-acknowledgements); a new request starts a new operation.
Keep workspace API keys in server code.

| Route | Behavior |
| --- | --- |
| `GET /health` | Process health; no corpus readiness claim |
| `GET /.well-known/civicsignal.json` | Queryable source editions, freshness, research questions, routes and tools |
| `GET /api/pipelines` | Dated federal publication pipeline IDs, priorities, and acquisition statuses |
| `GET /docs/pipelines.md` | Developer reference and the full federal pipeline inventory |
| `GET /llms.txt` | Agent instructions |
| `GET /api/statutes?topic=...&language=fr` | Semantic search over the current federal corpus |
| `GET /api/statutes?act=Canada%20Health%20Act&section=8&language=en` | Exact provision; no encoder required |
| `GET /api/brief?act=Canada%20Health%20Act&section=8` | Federal statute brief with explicit coverage states |
| `GET /api/changes?after=0&limit=50` | Observed additions, changes and removals; metadata and citations |
| `POST /api/chat` | Cited answers with the caller's generation key |
| `POST /api/match` | Nearest vectors under the published encoder contract; no answerability claim |
| `GET /api/parlvu/live` | Today's ParlVu sessions: metadata, status and official player links; never media URLs |
| `GET /api/parlvu/sitting/<date\|today\|yesterday>` | A sitting's answer: coverage, timestamped passages, machine-transcript labels, Hansard handoff |
| `GET /api/hydat/station/<id>` | HYDAT station record and series availability, with attribution |
| `GET /api/hydat/series/<id>?series=flow\|level&year=YYYY` | One year of daily values for one station and series |
| `/mcp` | Streamable HTTP with workspace-key authentication |

Search parameters accept `topic`, repeated `keyword`, `language`, `limit`, `act`, and `section`.
Supply `act` and `section` together. The HTTP limit is 1-50.
The only supported jurisdiction is `CA`. Use `/api/changes` for dated changes to federal statutes and regulations.
The change feed accepts `after`, `limit` (1-100), `since`, `until`, and `change`.
Its dates describe source revisions, not legal commencement dates.

Use the workspace key to initialize the MCP session and call `tools/list`. `list_publication_pipelines` filters and counts the dated CivicSignal inventory at zero workspace units. `cite_provision`, `statute_changes`, `statute_lookup`, and `brief_topic` are available when their corpus and backends are ready. Parliamentary, Gazette, and departmental previews use HTTP. [MCP guide](docs/AGENT-DISCOVERY.md#mcp)

BYOK chat also requires `X-CivicSignal-BYOK-Provider` and `X-CivicSignal-BYOK-Key`.
Supported providers are Anthropic, OpenAI, Google, and OpenCode Zen (`opencode-zen`).
The initial Zen adapter supports `claude-haiku-4-5` through the
[OpenCode Messages API](https://opencode.ai/v2/docs/console/api/inference).
The [paid model table](https://opencode.ai/v2/docs/console/models/) lists that model.
The generation key goes only to the selected provider.
The CivicSignal key authorizes corpus access separately.

For chat retrieval, an explicit `topic` takes precedence. For "And how long is it?", chat can use the previous user question when it identifies one subject. Semantic search sends both questions to its search providers in one query. Supply a topic when the conversation compares subjects or changes language. Chat uses the final question alone when it cannot identify suitable context.

The chat response keeps `answer` as text and lists retrieved material in `cited`.
That list does not establish factual support for each generated statement.
Independent answer-support acceptance remains open under [the chat evidence decision](docs/PLAN.md#decisions-still-required).

For nonempty material, answers must contain at least one retrieved HTTP(S) source link.
Every recognized destination must match a retrieved source link exactly.
Supported forms are bare URLs, inline Markdown links, and angle autolinks.
Reference-style links, HTML, images, nested links, and multiline code fall outside the supported format.
Unsupported or ambiguous link forms fail before successful usage consumption.
Simple inline code can surround a separate citation, but code text supplies no citation.

When retrieval returns no material, chat gives a fixed insufficient-evidence answer and skips generation.
This successful retrieval consumes one unit.
The response includes `generation: {"status":"skipped","reason":"no-retrieved-material"}`.
The `provider` and `model` fields identify the selection, even when chat skips generation.

## Captions and the parliamentary record

Machine transcripts are not quotations. They carry a Word Error Rate - around 10% on clean chamber audio in the December measurement - so every passage is labelled "Machine transcript - may contain errors" and rendered as prose, never as a blockquote. Hansard is the official record: when it publishes, the answer switches to it, with its citation, and the machine label disappears. Until then the answer says ParlVu is the only record so far, with the time it was checked. [Caption contract](docs/parlvu/06-captions.md) · [Rights and terms](docs/parlvu/02-rights-terms.md)

## Corpus and search checks

[The evaluation procedure](docs/V1-EVALUATION.md) describes held-out bilingual labels and measured serving-path checks.
[The snapshot procedure](docs/SNAPSHOT.md) describes immutable row parts, fingerprints, and recovery.
The [master plan](docs/PLAN.md) governs current work. The release ledger retains historical measurements and their limits.

The product applies each corpus policy through `@chester-hill-solutions/corpus` before it emits content.
Read [the licence register](docs/LICENCE-REGISTER.md) for source terms.
Results are not an official version of the law. Consult their linked official sources.
