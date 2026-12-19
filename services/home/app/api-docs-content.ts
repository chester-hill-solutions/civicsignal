/**
 * The API is served on the Home origin (docs/PUBLIC-SURFACE.md); there is no
 * separate public API host, so this is the only base URL the documentation
 * may show.
 */
export const apiOrigin = 'https://civicsignal.chesterhillsolutions.ca';
export const capabilitiesPath = '/.well-known/civicsignal.json';
export const authGuidePath = '/auth.md';
export const agentGuidePath = '/docs/agents.md';

export type DocsLanguage = 'en' | 'fr';
type Localized = Record<DocsLanguage, string>;
type Method = 'GET' | 'POST';

export interface DocsEndpoint {
  id: string;
  method: Method;
  path: string;
  name: Localized;
  description: Localized;
  openApi?: string;
}

function endpoint(id: string, method: Method, path: string, name: Localized,
  detail: Localized & { openApi?: string }): DocsEndpoint {
  const { openApi, ...description } = detail;
  return { id, method, path, name, description, openApi };
}

export const discoveryEndpoints = [
  endpoint('capabilities', 'GET', capabilitiesPath,
    { en: 'Capabilities manifest', fr: 'Manifeste des capacités' },
    { en: 'Check the deployed version, active routes and tools, queryable editions, coverage dates, and example requests.',
      fr: 'Consultez la version déployée, les routes et outils actifs, les éditions interrogeables, leurs dates et les exemples de requêtes.' }),
  endpoint('pipeline-inventory', 'GET', '/api/pipelines',
    { en: 'Pipeline inventory', fr: 'Inventaire des pipelines' },
    { en: 'Read the dated registry of publication families, stable IDs, priorities, and acquisition status.',
      fr: 'Consultez le registre daté des familles de publications, de leurs identifiants stables, de leurs priorités et de leur état de collecte.' }),
  endpoint('agent-instructions', 'GET', '/llms.txt',
    { en: 'Agent instructions', fr: 'Instructions pour agents' },
    { en: 'Find machine-readable pointers to the available HTTP and MCP surfaces.',
      fr: 'Trouvez les liens lisibles par machine vers les interfaces HTTP et MCP disponibles.' }),
  endpoint('health', 'GET', '/health',
    { en: 'Process health', fr: 'État du service' },
    { en: 'Check whether the API process responds. Use the manifest for corpus readiness.',
      fr: 'Vérifiez si le service répond. Consultez le manifeste pour connaître la disponibilité des corpus.' }),
];

export const statuteEndpoints = [
  endpoint('statutes', 'GET', '/api/statutes',
    { en: 'Exact provision or topic search', fr: 'Disposition précise ou recherche par sujet' },
    { en: 'Supply both act and section for an exact citation, or topic for semantic search where available. The HTTP limit is 1–50.',
      fr: 'Indiquez act et section pour une citation exacte, ou topic pour une recherche sémantique si elle est disponible. La limite HTTP va de 1 à 50.' }),
  endpoint('brief', 'GET', '/api/brief',
    { en: 'Statute brief', fr: 'Synthèse législative' },
    { en: 'Get a cited federal statute brief with explicit coverage states.',
      fr: 'Obtenez une synthèse de la législation fédérale, accompagnée de citations et d’indications sur la couverture.' }),
  endpoint('changes', 'GET', '/api/changes',
    { en: 'Observed statute changes', fr: 'Modifications législatives observées' },
    { en: 'Page through addition, change, and removal metadata. For one provision, supply workspace, sourceId, language, recordedSince, and recordedUntil. Use UTC timestamps at most 30 days apart. The scoped response identifies the published snapshot and recorded window.',
      fr: 'Parcourez les métadonnées des ajouts, modifications et retraits. Pour une disposition, indiquez workspace, sourceId, language, recordedSince et recordedUntil. Utilisez des dates UTC séparées d’au plus 30 jours. La réponse précise la version publiée et la période d’enregistrement.' }),
  endpoint('chat', 'POST', '/api/chat',
    { en: 'Cited chat', fr: 'Conversation avec citations' },
    { en: 'Retrieve federal statutes and generate a cited answer with your own provider key. Supply X-CivicSignal-BYOK-Key and select the provider with X-CivicSignal-BYOK-Provider.',
      fr: 'Recherchez dans les lois fédérales et générez une réponse citée avec votre propre clé de fournisseur. Transmettez X-CivicSignal-BYOK-Key et sélectionnez le fournisseur avec X-CivicSignal-BYOK-Provider.' }),
  endpoint('vector-matches', 'POST', '/api/match',
    { en: 'Nearest vector matches', fr: 'Correspondances vectorielles' },
    { en: 'Send a 768-dimension vector matching the encoder contract in the capabilities manifest. The matches measure similarity.',
      fr: 'Envoyez un vecteur à 768 dimensions conforme au contrat d’encodage du manifeste. Les résultats mesurent la similarité.' }),
];

export const publicationEndpoints = [
  endpoint('parliament', 'GET', '/api/parliament/{collection}',
    { en: 'Parliamentary catalogues', fr: 'Catalogues parlementaires' },
    { en: 'Browse bills, votes, journals, and roll calls. Use the specification for supported collection paths.',
      fr: 'Parcourez les projets de loi, votes, journaux et votes par appel nominal. La spécification indique les chemins des collections prises en charge.', openApi: '/api/parliament/openapi.json' }),
  endpoint('bill-brief', 'GET', '/api/bills/{parliament}/{session}/{number}/brief',
    { en: 'Bill trace brief', fr: 'Synthèse du parcours d’un projet de loi' },
    { en: 'Retrieve a cited brief about a bill’s parliamentary progress for a supported session and bill number.',
      fr: 'Consultez une synthèse citée du parcours parlementaire d’un projet de loi pour une session et un numéro pris en charge.', openApi: '/api/bills/openapi.json' }),
  endpoint('committees', 'GET', '/api/committees/search',
    { en: 'Committee records', fr: 'Documents des comités' },
    { en: 'Search committee records and passages. The specification also describes coverage, record lookup, and calls for briefs.',
      fr: 'Recherchez des documents et passages de comités. La spécification décrit aussi la couverture, l’accès par identifiant et les appels de mémoires.', openApi: '/api/committees/openapi.json' }),
  endpoint('written-questions', 'GET', '/api/written-questions',
    { en: 'House written questions', fr: 'Questions écrites de la Chambre' },
    { en: 'Search written questions and replies. Read the specification for question lookup, reply passages, and coverage.',
      fr: 'Recherchez des questions écrites et des réponses. La spécification décrit l’accès aux questions, les passages des réponses et la couverture.', openApi: '/api/written-questions/openapi.json' }),
  endpoint('debates-house', 'GET', '/api/debates/house',
    { en: 'House Hansard', fr: 'Débats de la Chambre' },
    { en: 'Search House transcripts by literal phrase and edition language.',
      fr: 'Recherchez une expression exacte dans les transcriptions de la Chambre selon la langue de l’édition.', openApi: '/api/debates/openapi.json' }),
  endpoint('debates-senate', 'GET', '/api/debates/senate',
    { en: 'Senate Hansard', fr: 'Débats du Sénat' },
    { en: 'Search Senate transcripts by literal phrase and edition language.',
      fr: 'Recherchez une expression exacte dans les transcriptions du Sénat selon la langue de l’édition.', openApi: '/api/debates/openapi.json' }),
  endpoint('gazette', 'GET', '/api/gazette',
    { en: 'Canada Gazette', fr: 'Gazette du Canada' },
    { en: 'Search Gazette metadata. The specification covers record lookup, corrections, changes, and Part III citations.',
      fr: 'Recherchez dans les métadonnées de la Gazette. La spécification couvre les notices, les corrections, les changements et les citations de la partie III.', openApi: '/api/gazette/openapi.json' }),
  endpoint('consultations', 'GET', '/api/consultations',
    { en: 'Federal consultations', fr: 'Consultations fédérales' },
    { en: 'Search published consultation notices, including participation dates and official source links where available.',
      fr: 'Recherchez les avis de consultation publiés, avec les dates de participation et les liens officiels lorsqu’ils sont disponibles.', openApi: '/api/consultations/openapi.json' }),
  endpoint('funding', 'GET', '/api/funding-programs',
    { en: 'Funding programs', fr: 'Programmes de financement' },
    { en: 'Search materialized NSERC and ESDC sources. Select a source and edition language.',
      fr: 'Recherchez dans les sources indexées du CRSNG et d’EDSC. Sélectionnez une source et la langue de l’édition.', openApi: '/api/funding-programs/openapi.json' }),
  endpoint('departmental-publications', 'GET', '/api/departmental-publications',
    { en: 'Departmental publications', fr: 'Publications ministérielles' },
    { en: 'Search indexed ECCC audit and evaluation passages and follow citations back to the published editions.',
      fr: 'Recherchez dans les passages indexés d’audits et d’évaluations d’ECCC et suivez les citations vers les éditions publiées.', openApi: '/api/departmental-publications/openapi.json' }),
  endpoint('organizations', 'GET', '/api/organizations',
    { en: 'Federal organizations', fr: 'Organisations fédérales' },
    { en: 'Search the observed federal directory and use the GEDS specification for organizational hierarchy.',
      fr: 'Recherchez dans le répertoire fédéral observé. La spécification du SAGE décrit la hiérarchie des organisations.', openApi: '/api/geds/openapi.json' }),
  endpoint('people', 'GET', '/api/people',
    { en: 'Federal directory people', fr: 'Personnes du répertoire fédéral' },
    { en: 'Search published federal directory listings and check source coverage.',
      fr: 'Recherchez dans les fiches publiées du répertoire fédéral et vérifiez la couverture des sources.', openApi: '/api/geds/openapi.json' }),
];

export const mcpEndpoint = endpoint('mcp-transport', 'POST', '/mcp',
  { en: 'MCP messages', fr: 'Messages MCP' },
  { en: 'Connect with Streamable HTTP. Use the workspace key for initialization, discovery, and retrieval.',
    fr: 'Connectez-vous en HTTP avec diffusion en continu. Utilisez la clé de l’espace de travail pour l’initialisation, la découverte et la recherche.' });

export const allEndpoints = [...discoveryEndpoints, ...statuteEndpoints, ...publicationEndpoints, mcpEndpoint];

export const errors: { status: number; codes: string; action: Localized }[] = [
  { status: 400, codes: 'INVALID_ARGUMENT', action: { en: 'Check the request fields and accepted values.', fr: 'Vérifiez les champs de la requête et les valeurs acceptées.' } },
  { status: 401, codes: 'KEY_REQUIRED, KEY_INVALID', action: { en: 'Send a valid, active workspace key in the Bearer header.', fr: 'Transmettez une clé d’espace de travail valide et active dans l’en-tête Bearer.' } },
  { status: 403, codes: 'WRONG_KEY_KIND, CAPABILITY_REQUIRED, WORKSPACE_DISABLED', action: { en: 'A public browser key (pk_) is rejected: use a workspace key. Check the key type, retrieval capability, and workspace access.', fr: 'Une clé publique de navigateur (pk_) est refusée : utilisez une clé d’espace de travail. Vérifiez le type de clé, la capacité de recherche et l’accès à l’espace de travail.' } },
  { status: 404, codes: 'NOT_FOUND', action: { en: 'Check the route or identifier. Some lookup contracts return a null item instead.', fr: 'Vérifiez la route ou l’identifiant. Certaines routes de consultation renvoient plutôt un résultat nul.' } },
  { status: 405, codes: 'METHOD_NOT_ALLOWED', action: { en: 'Use the method documented for the route.', fr: 'Utilisez la méthode indiquée pour cette route.' } },
  { status: 413, codes: 'INVALID_ARGUMENT', action: { en: 'Reduce the size of the JSON request body.', fr: 'Réduisez la taille du corps JSON de la requête.' } },
  { status: 429, codes: 'FUSE_EXCEEDED', action: { en: 'The workspace has reached its monthly allowance.', fr: 'L’espace de travail a atteint son quota mensuel.' } },
  { status: 501, codes: 'UNSUPPORTED_COVERAGE', action: { en: 'Choose a supported source, edition, or scope from the capabilities manifest.', fr: 'Choisissez une source, une édition ou une portée prise en charge dans le manifeste des capacités.' } },
  { status: 502, codes: 'UPSTREAM_UNAVAILABLE', action: { en: 'An upstream operation could not complete. Retry later.', fr: 'Une opération en amont a échoué. Réessayez plus tard.' } },
  { status: 503, codes: 'AUTH_UNAVAILABLE, RETRIEVAL_UNAVAILABLE, USAGE_UNAVAILABLE', action: { en: 'Check service availability. If uncertain is true for USAGE_UNAVAILABLE, keep operationId and month for reconciliation before starting a new operation.',
    fr: 'Vérifiez la disponibilité du service. Si uncertain vaut true pour USAGE_UNAVAILABLE, conservez operationId et month pour le rapprochement avant de lancer une nouvelle opération.' } },
];

const curl = 'curl --fail-with-body --silent --show-error';
const bearer = '  -H "Authorization: Bearer $CIVICSIGNAL_API_KEY"';
export const discoveryExample = `${curl} \\\n  '${apiOrigin}${capabilitiesPath}'`;
export const statuteExample = `${curl} \\\n${bearer} \\\n  '${apiOrigin}/api/statutes?act=Canada%20Health%20Act&section=8&language=en'`;
export const frenchStatuteExample = `${curl} \\\n${bearer} \\\n  '${apiOrigin}/api/statutes?act=Loi%20canadienne%20sur%20la%20sant%C3%A9&section=8&language=fr'`;
export const changesExample = `${curl} \\\n${bearer} \\\n  '${apiOrigin}/api/changes?after=0&limit=20'`;
export const mcpExample = `${curl} \\\n${bearer} \\\n  -H 'Content-Type: application/json' \\\n  -H 'Accept: application/json, text/event-stream' \\\n  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"example-client","version":"1.0"}}}' \\\n  '${apiOrigin}/mcp'`;


export interface DocsProductSurfaceTopic {
  heading: string;
  body: string;
}

export interface DocsProductSurface {
  heading: string;
  intro: string;
  topics: DocsProductSurfaceTopic[];
  boundariesHeading: string;
  boundaries: string[];
}

/**
 * Product-surface truth for the /docs page. This is deliberately separate from
 * the HTTP/MCP endpoint catalogue so endpoint search and anchors keep their
 * existing contract. Keep EN/FR shapes identical and never turn a planned or
 * migration-gated capability into a hosted-deployment claim.
 */
export const productSurface: Record<DocsLanguage, DocsProductSurface> = {
  en: {
    heading: 'Product surfaces and current limits',
    intro: 'This page documents the public HTTP and MCP API. The workspace, policy-file, feed, procurement and live-clip surfaces below describe what the application currently provides in this source tree, not availability in a hosted environment.',
    topics: [
      {
        heading: 'Routes and language',
        body: 'Workspace routes use `/workspaces/:workspaceId/...` and carry French as `?lang=fr`, not a `/:lang/workspaces/...` prefix. Public localized routes are `/:lang/record/:chainId`, `/:lang/brief/:briefId` and `/:lang/parlvu/:sessionId`. The public catalogue is `/procurement`, sign-in is `/sign-in?continue=...` (safe same-origin `continue` targets only), and this page is `/docs`.',
      },
      {
        heading: 'Post-login landing',
        body: 'After sign-in, a user with exactly one readable workspace lands directly on that workspace’s Feed at `/workspaces/:workspaceId/feed` (preserving `?lang=fr`), the primary workspace screen in this source tree; workspace-list selections and invitation acceptance also open the Feed. Users with several or zero readable workspaces stay on `/workspaces`; a denied workspace is never selected. An explicit safe `continue` target, an admin route, a procurement gate or a URL fragment is preserved instead of the default landing. The personal Inbox remains available at `/workspaces/:workspaceId` as a secondary destination.',
      },
      {
        heading: 'Policy file setup',
        body: 'Setup autosaves a draft while you edit when drafts are available, with an explicit Save and review/Confirm as decisions before a file is created. Saved drafts can be resumed or discarded from Policy files > Drafts. A conflict or unavailable autosave is shown and does not discard what you entered.',
      },
      {
        heading: 'Cross-file Feed',
        body: 'The cross-file Feed at `/workspaces/:workspaceId/feed` is the primary workspace screen and default landing surface in this source tree. It presents one continuous cross-file stream of rich cards automatically sorted newest source-reported date first: the source-reported publication, event, deadline, note or followed date (`meta.date`/`dateISO`) is the only truthful ordering key, undated records follow dated records, and ties break deterministically by relevance, exact raw date, title, file title, file id and record key. No stored pipeline or check timestamp exists or is invented; per-file eligible rows sort before the 50-row file selection, combined rows sort before the global 60-row cap and truncation, and API worker source budgets sort groups date-first so newer records are not dropped; filters, EN/FR language and refresh preserve the order. Each flattened card is one container with a compact meta row (source badge, file link, language, coverage state, source-reported date, deadline when stated, why each row matched and one No official link label when absent) plus a More details disclosure for additional metadata and rights notice, an excerpt only when the server provides non-metadata content, an official link and an action bar with one primary action per card (Open reader or the title) and quieter secondary/tertiary actions; the stream shows the explicit indication Newest first · source-reported date. Copy is plain desk language in English and French, with compact hero counts in the stream header rather than a large preview-bounds card or repeated top partial banner, source-family quick chips that set the source filter, a compact Filters disclosure retaining every existing filter, a flattened quiet Your files rail (status dot and word once, last check and count, with extra facts under File details) and a secondary full coverage/source×language matrix section. One authoritative coverage, boundary and no-all-clear note sits in a footer next to that secondary coverage section, while exceptional partial, failed or preview-unavailable states appear inline next to the affected files. Feed check-state resilience keeps the durable `policy_file_feed_observation` outcome and last success when a live-preview failure is transient (timeout, abort, network error, HTTP 408/429/5xx or malformed/invalid response): one bounded retry (at most two attempts total) is allowed for transient transport/timeout/HTTP 408/429/5xx failures but not for other non-200 statuses or malformed 200 responses, and only a definitive parsed response writes outcome and last-success, generation-guarded; a valid 200 response with explicit failed coverage and no available coverage remains a definitive `failed`. An optional read-time `previewUnavailable` signal preserves the prior durable outcome and last success, shows “Preview unavailable — last check …” honestly and never implies an all-clear; legacy hosted `outcome=failed` rows from earlier transient failures are not bulk-reset and update truthfully on the next valid preview read. The cross-file Feed explains why each row matched (for example a watch term, question match, structural link or saved/tracked record), names the file, source, language, dates and any source-stated deadline, and supports row actions: flags, dismiss with undo, and proof-gated Save to file / Add to brief only where the server supplies evidence proof. Rows without server proof are read-only for structured save, with copy citation, an official source link and the reader available. Opening a row opens the reader in place so filters, scroll position, URL and focus are preserved. Existing fields, actions, proofs, D-08 metadata-only rules, legal and coverage boundaries, keyboard/focus/ARIA, 44px targets and 320px layout are preserved. The preview is bounded to 12 policy files, 60 rows and 20 rows per file; it is not an all-clear and truncation is shown.',
      },
      {
        heading: 'Source × language coverage matrix',
        body: 'The S9 source×language coverage matrix in existing file feed and cross-file Feed coverage responses now exposes optional per-language coverage cells (`languages.en` and `languages.fr`). Cell states use the closed vocabulary `checked`, `partial`, `failed`, `unavailable`, `not-checked`, `not-configured`, `not-connected`, `not-retained` and `unknown`, with closed structured reason codes and no raw operator prose in structured cell data. A cell is `checked` only when the API producer explicitly reports that source and language as covered or checked; every other state stops an all-clear. Aggregate source state is never copied into language cells. Producers that cannot distinguish languages (committees, Hansard and similar) emit explicit `not-retained` or `unknown` with `producer-language-not-reported` rather than duplicating aggregate coverage; bounded or metadata-only producers (bills, funding, consultations, Gazette and similar) emit honest `partial` or limited states; local evidence and note cells and unconnected publication or written-question cells emit explicit `not-retained`, `not-connected` or `unknown` as implemented. The matrix is a per-file live-preview and observation layer from the feed coverage response; durable Gazette lane checks remain in the existing Inbox and Watchlist surfaces and are not merged into those cells. No durable per-language snapshot, migration or backfill exists, and workspace cross-file rollup uses conservative mixed truth rather than strongest-state-only. The interface localizes state labels and reason codes in English and French and renders accessible source × language tables in the file Feed and cross-file Feed coverage sections. The existing preview bounds (12 policy files, 60 rows and 20 rows per file) and no-all-clear boundaries remain. No source-rights expansion is claimed.',
      },
      {
        heading: 'Procurement',
        body: 'Workspace Procurement has a Find a chain link to the public `/procurement` catalogue with a safe `from` return context. Watch returns to the exact record anchor with a signed-in saved-watch confirmation; cookie-bearing HTML responses are `private, no-store`, while anonymous HTML and JSON stay publicly cached and never include viewer state. The workspace procurement brief builder searches and paginates all published chains on the server, keeps watched and added chains selectable on every page, preserves hidden selections across search and page changes, enforces 3–10 chains, and the resulting public brief remains observation-dated.',
      },
      {
        heading: 'Live clips',
        body: 'A saved or duplicate clip can be cited and added to a brief in one action (`cite-clip-to-brief`) from both the live panel and the file clip list; the existing Cite this clip action remains. The action submits only the clip reference and language (plus the file id from the live panel); the server derives the citation, excerpt and rights from the stored clip, with no rights or excerpt expansion.',
      },
      {
        heading: 'Consultations catalogue metadata',
        body: 'Federal consultations catalogue metadata rows in the file feed and cross-file Feed support proof-gated Save to file / Add to brief in this source tree under the signed D-08 metadata-only scope. Each row carries the prescribed Open Government Licence – Canada attribution, OGL licence link, portal dataset link, observed date and non-endorsement notice. Metadata is limited to the composite consultation ID, owner organisation/registration, language edition title, issuer/department label, status code/label, published start/end dates, verified official HTTPS profile URL or the gap-flagged portal dataset fallback, observation timestamp and revision metadata. Descriptions, rationale, target audiences, outcome reports or report links, participation notices, submissions, notice text, excerpts and body text are not emitted, stored or included in proofs. Funding evidence, publications, written questions and other S4 source types remain read-only and deferred. Hosted use requires an operator to apply additive migration `services/home/auth-migrations/0029_policy_file_consultation_evidence.sql` and redeploy the API worker and Home; migration 0029 is required before consultation evidence can be saved in a hosted environment, and until then these actions are not available there.',
      },
      {
        heading: 'Team assignment and workflow',
        body: 'Policy-file event workflow controls — assignment, backup, due date, resolve and reopen — are delivered in this source tree through the additive migration `services/home/auth-migrations/0028_policy_file_event_workflow.sql`. Hosted use requires an operator to apply migration 0028; until it is applied, these controls are not available in a hosted environment. Personal unread/review state remains per-user and independent of shared assignment and resolution. History is append-only. Viewers are read-only; owners, admins and members who can edit the file can assign readable workspace members. Losing workspace membership is shown clearly and preserves history.',
      },
    ],
    boundariesHeading: 'Remaining boundaries',
    boundaries: [
      'Digest preview is preview-only; scheduled digest delivery and email sending are not implemented. Urgent alerts and notification delivery are not implemented and remain blocked.',
      'The workspace Home Inbox read is a durable, cursor-paged cross-file Inbox in this source tree (M05 Stage 1) over the existing policy_file_event and policy_file_event_read_receipt tables: default page size 20 (max 50), newest-first keyset cursor bound to the workspace, URL-backed page state, truthful nextCursor continuation metadata, and exact unread totals and per-file counts across pages. Paging writes no read receipts and marks nothing read; reads write nothing by themselves. Home Inbox also offers a personal Mark shown read action over the exact captured visible set: it names the exact shown count, submits the exact shown event identities and positions for the current page (max 50), and the server validates them against readable files and events before storing a server-time captured review snapshot; events arriving afterward or not shown stay unread. Filtered, partial or cursor pages never imply a whole-file clear and no whole-file clear-all is offered. Undo restores those reviewed changes to unread for that member unless covered by an earlier permanent legacy read receipt. One member’s review never clears another member’s Inbox; personal unread/review remains separate from shared assignment, backup, due and resolve workflow (migration 0028) and there is no shared Reviewed baseline. Legacy receipt and file-history mark-page-read behavior is preserved; history readAt and digest preview reflect active review state. The review snapshot is delivered through additive migration services/home/auth-migrations/0030_policy_file_event_review.sql (append-only policy_file_event_read_review, policy_file_event_read_review_event and policy_file_event_read_review_undo tables; the existing append-only policy_file_event_read_receipt table is untouched). Hosted use requires an operator to apply migration 0030 (plus existing 0028/0029 status); in environments without 0030 the Inbox still reads with legacy semantics and reports review actions temporarily unavailable (reviewAvailable: false). M05 remains partial and not complete: durable cross-file Feed read, paging and read history are not built (the cross-file Feed stays a bounded live preview: 12 files, 60 rows, 20 per file), durable source cursors and complete monitoring/replay guarantees across lanes are not built (source lanes and observations exist; Gazette manual checks are single-page and always incomplete by construction; other sources remain preview-only), and explicit filtered/selected-set truth for the Feed is not built; the full M05 acceptance scenario (257 matching revisions across three lanes and both languages, interrupt page 3, replay twice, insert an older item, correct one, exact identities with zero lost or duplicated matches, unfinished lanes never complete) is not yet proven end-to-end. M15 Stage 1 is delivered in this source tree: the Policy-file Evidence section presents all synchronously loaded typed saved evidence families (statutes, Gazette, committees, Hansard, bills, consultations/source evidence) in one accessible grouped list with source-type and language filters (URL query parameters evidenceType and evidenceLang, client-side replaceState); streamed saved clips are embedded as a grouped section inside the same evidence landmark, and notes remain a separate interpretation section. Saved state, author, time, revision id and basis, language, official links, attribution and excerpt disclosures are preserved; bills and consultations remain metadata-only under D-08 with no invented excerpt or description; existing statute follow/unfollow, cite-to-note, cite and prepare-brief actions and proofs are unchanged; streamed clip loading, unavailable and empty states are preserved; no duplicate store or API is added. Filtering is client-side over saved evidence, and clips without transcript excerpts do not match a specific language filter; empty and filtered-empty copy is truthful. The bounded revision comparison Stage 1 is delivered in this source tree: timeline and history comparison render word/segment-level <del>/<ins> for changed string values (bounded LCS; very long strings fall back to a focusable bounded scrollable full value), keep field-level path labels and semantic <del>/<ins> for added, removed or changed non-string values, tag compared values with source language where known, preserve source, native ID, official citation and revision context, and stack responsively side-by-side down to 320px. When a side is missing, or both sides are null for meaningful event kinds, it shows an explicit comparison unavailable state with the official source link instead of inferring; added and published events with both sides null use not available in this event; it never infers from payload and makes no legal-effect claims. Full unified timeline and full revision comparison remain bounded (comparison only where before and after are retained; no full timeline). Feed check-state resilience adds one bounded retry for transient live-preview failures, preserves the prior durable observation outcome and last success on transient failure with an optional read-time `previewUnavailable` signal, and writes outcome and last success only from a definitive parsed response; it requires no migration and does not bulk-reset legacy hosted `outcome=failed` rows, which update truthfully on the next valid preview read, and it does not make the Feed preview durable or complete.',
      'S4 proof expansion for funding evidence, publications, written questions and other source types is not built and remains deferred; consultations catalogue metadata-only proof is available only under the signed D-08 scope with no descriptions, reports, notices, submissions or excerpts.',
      'S9 Stage 1 is additive live-preview API and UI only, exposing optional per-language coverage cells and localized accessible source × language tables in this source tree with no migration, backfill or persisted coverage snapshot; S9 Stage 2 persistence for durable per-language snapshots is not built and remains deferred.',
      'No new data or legal-effect claims are made; existing procurement V5.3/FIN-15/FIN-16 rules and public scope are unchanged.',
      'External brief delivery by email is not implemented; share links must be copied manually. Gazette manual checks remain a dark feature that reports unavailability where gated off.',
      'This documentation describes the source tree and does not assert that these surfaces are available in a hosted environment.',
    ],
  },
  fr: {
    heading: 'Surfaces produit et limites actuelles',
    intro: 'Cette page documente l’API HTTP et MCP publique. Les surfaces espace de travail, dossier, flux, approvisionnement et extraits en direct ci-dessous décrivent ce que l’application fournit actuellement dans cet arbre source, et non sa disponibilité dans un environnement hébergé.',
    topics: [
      {
        heading: 'Routes et langue',
        body: 'Les routes d’espace de travail utilisent `/workspaces/:workspaceId/...` et portent le français avec `?lang=fr`, et non un préfixe `/:lang/workspaces/...`. Les routes publiques localisées sont `/:lang/record/:chainId`, `/:lang/brief/:briefId` et `/:lang/parlvu/:sessionId`. Le catalogue public est `/procurement`, la connexion est `/sign-in?continue=...` (cibles `continue` sécurisées sur la même origine seulement) et cette page est `/docs`.',
      },
      {
        heading: 'Atterrissage après connexion',
        body: 'Après connexion, une personne ayant exactement un espace de travail lisible arrive directement sur le fil de cet espace à `/workspaces/:workspaceId/feed` (en conservant `?lang=fr`), l’écran principal de l’espace de travail dans cet arbre source; la sélection dans la liste des espaces et l’acceptation d’une invitation ouvrent aussi le fil. Les personnes ayant plusieurs espaces lisibles ou aucun restent sur `/workspaces`; un espace refusé n’est jamais choisi. Une cible `continue` sûre explicite, une route d’administration, une porte d’approvisionnement ou un fragment d’URL sont conservés au lieu de l’atterrissage par défaut. La boîte de réception personnelle demeure disponible à `/workspaces/:workspaceId` comme destination secondaire.',
      },
      {
        heading: 'Configuration d’un dossier',
        body: 'La configuration enregistre automatiquement un brouillon pendant la saisie lorsque les brouillons sont disponibles, avec un enregistrement explicite et la vérification puis la confirmation comme décisions avant qu’un dossier soit créé. Les brouillons enregistrés peuvent être repris ou supprimés depuis Dossiers > Brouillons. Un conflit ou une sauvegarde automatique indisponible est signalé et n’efface pas les saisies.',
      },
      {
        heading: 'Flux inter-dossiers',
        body: 'Le flux inter-dossiers à `/workspaces/:workspaceId/feed` est l’écran principal de l’espace de travail et la surface d’atterrissage par défaut dans cet arbre source. Il présente un flux continu inter-dossiers de cartes riches trié automatiquement du plus récent au plus ancien selon la date déclarée par la source : la date de publication, d’événement, d’échéance, de note ou de suivi déclarée par la source (`meta.date`/`dateISO`) est la seule clé de tri fidèle, les documents sans date suivent les documents datés et les égalités sont départagées de façon déterministe par pertinence, date brute exacte, titre, titre du dossier, identifiant du dossier et clé de document. Aucun horodatage de pipeline ou de vérification n’est stocké ni inventé; les lignes admissibles par dossier sont triées avant la sélection de 50 lignes par dossier, les lignes combinées sont triées avant le plafond global de 60 lignes et la troncature, et les budgets de sources du travailleur API trient aussi les groupes par date afin que les documents plus récents ne soient pas perdus; les filtres, la langue EN/FR et l’actualisation conservent l’ordre. Chaque carte aplatie forme un seul conteneur avec une ligne de métadonnées compacte (étiquette de source, lien du dossier, langue, état de couverture, date déclarée par la source, échéance lorsqu’elle est indiquée, pourquoi chaque ligne correspond et un seul libellé Aucun lien officiel lorsqu’il manque) plus un panneau Plus de détails pour les métadonnées additionnelles et l’avis sur les droits, un extrait uniquement lorsque le serveur fournit un contenu non limité aux métadonnées, un lien officiel et une barre d’actions avec une seule action principale par carte (Ouvrir le lecteur ou le titre) et des actions secondaires/tertiaires discrètes; le fil affiche l’indication explicite Plus récent d’abord · date déclarée par la source. Les libellés sont en langage clair de bureau en anglais et en français, avec des compteurs compacts dans l’en-tête du fil plutôt qu’une grande carte des limites de l’aperçu ou un bandeau partiel répété en haut, des puces rapides par famille de source qui règlent le filtre de source, un panneau compact Filtres conservant tous les filtres existants, un rail Vos dossiers aplati et discret (point d’état et mot une seule fois, dernière vérification et compteur, le reste sous Détails du dossier) et une section secondaire complète de couverture et de matrice source × langue. Une seule note faisant autorité sur la couverture, les limites et l’absence de confirmation d’absence de changements se trouve dans un pied de page près de cette section secondaire de couverture, tandis que les états exceptionnels partiels, en échec ou d’aperçu indisponible apparaissent en ligne à côté des dossiers concernés. La résilience des vérifications du fil conserve l’issue durable de `policy_file_feed_observation` et la dernière réussite lorsqu’un échec de l’aperçu en direct est transitoire (délai dépassé, abandon, erreur réseau, HTTP 408/429/5xx ou réponse malformée/invalide) : un seul nouvel essai borné (au plus deux tentatives au total) est permis pour les échecs transitoires de transport/délai/HTTP 408/429/5xx, mais pas pour les autres statuts non-200 ni les réponses 200 malformées, et seule une réponse analysée définitive écrit l’issue et la dernière réussite, avec garde de génération; une réponse 200 valide avec une couverture explicitement en échec et aucune couverture disponible demeure un `failed` définitif. Un signal facultatif `previewUnavailable` lu au moment de la requête conserve l’issue durable antérieure et la dernière réussite, affiche honnêtement « Aperçu indisponible — dernière vérification … » et n’implique jamais une confirmation d’absence de changements; les lignes hébergées héritées `outcome=failed` issues d’anciens échecs transitoires ne sont pas réinitialisées en masse et se mettent à jour fidèlement à la prochaine lecture valide de l’aperçu. Le flux inter-dossiers explique pourquoi chaque ligne correspond (par exemple un terme surveillé, une correspondance avec la question, un lien structurel ou un élément enregistré/suivi), indique le dossier, la source, la langue, les dates et tout délai fourni par la source, et propose des actions de ligne : drapeaux, rejet avec annulation, et Enregistrer dans le dossier / Ajouter à la note seulement lorsqu’une preuve serveur existe. Les lignes sans preuve serveur sont en lecture seule pour l’enregistrement structuré, avec copie de citation, lien officiel et lecteur disponibles. L’ouverture d’une ligne affiche le lecteur sur place afin de conserver les filtres, la position de défilement, l’URL et le focus. Les champs, actions, preuves, règles D-08 limitées aux métadonnées, frontières juridiques et de couverture, navigation clavier/focus/ARIA, cibles de 44 px et mise en page à 320 px sont préservés. L’aperçu est limité à 12 dossiers, 60 lignes et 20 lignes par dossier; ce n’est pas une confirmation d’absence de changements et les troncatures sont affichées.',
      },
      {
        heading: 'Matrice de couverture source × langue',
        body: 'Les réponses de couverture du fil d’un dossier et du fil inter-dossiers exposent désormais des cellules de couverture facultatives par langue (`languages.en` et `languages.fr`). Les états des cellules utilisent le vocabulaire fermé `checked`, `partial`, `failed`, `unavailable`, `not-checked`, `not-configured`, `not-connected`, `not-retained` et `unknown`, avec des codes de motif structurés fermés et sans texte libre d’opérateur dans les données structurées des cellules. Une cellule n’est `checked` que lorsque le producteur d’API déclare explicitement que cette source et cette langue sont couvertes ou vérifiées; tout autre état empêche une confirmation d’absence de changements. L’état agrégé d’une source n’est jamais recopié dans les cellules par langue. Les producteurs incapables de distinguer les langues (comités, Hansard et sources similaires) émettent explicitement `not-retained` ou `unknown` avec `producer-language-not-reported` plutôt que de dupliquer la couverture agrégée; les producteurs bornés ou limités aux métadonnées (projets de loi, financement, consultations, Gazette et sources similaires) émettent des états `partial` ou limités honnêtes; les cellules de preuve locale et de note ainsi que les cellules non connectées des publications ou questions écrites émettent explicitement `not-retained`, `not-connected` ou `unknown` selon la mise en œuvre. La matrice est une couche d’aperçu en direct et d’observation par dossier issue de la réponse de couverture du fil; les vérifications durables des voies de la Gazette restent dans les surfaces existantes de la boîte de réception et de la liste de suivi et ne sont pas fusionnées dans ces cellules. Aucun instantané durable par langue, aucune migration et aucun rattrapage n’existent, et le cumul inter-dossiers de l’espace de travail utilise une vérité conservatrice mitigée plutôt que le seul état le plus fort. L’interface localise les libellés d’état et les codes de motif en anglais et en français et affiche des tableaux accessibles source × langue dans les sections de couverture du fil du dossier et du fil inter-dossiers. Les limites existantes de l’aperçu (12 dossiers, 60 lignes et 20 lignes par dossier) et les frontières de non-confirmation d’absence de changements restent en place. Aucune extension des droits sur les sources n’est revendiquée.',
      },
      {
        heading: 'Approvisionnement',
        body: 'L’approvisionnement de l’espace de travail propose un lien Trouver une chaîne vers le catalogue public `/procurement` avec un contexte de retour `from` sécurisé. Le suivi ramène à l’ancre exacte du dossier avec une confirmation d’enregistrement pour la personne connectée; les réponses HTML portant un cookie sont `private, no-store`, tandis que le HTML anonyme et le JSON restent en cache public et n’incluent jamais l’état du lecteur. Le constructeur de notes de l’espace de travail recherche et pagine côté serveur toutes les chaînes publiées, garde les chaînes suivies et ajoutées sélectionnables sur chaque page, conserve les sélections masquées entre recherches et pages, impose 3 à 10 chaînes, et la note publique produite reste datée selon l’observation.',
      },
      {
        heading: 'Extraits en direct',
        body: 'Un extrait enregistré ou en double peut être cité et ajouté à une note en une seule action (`cite-clip-to-brief`) depuis le panneau en direct et la liste d’extraits du dossier; l’action existante Citer cet extrait reste disponible. L’action ne transmet que la référence de l’extrait et la langue (ainsi que l’identifiant du dossier depuis le panneau en direct); le serveur dérive la citation, l’extrait et les droits depuis l’extrait enregistré, sans étendre les droits ni les extraits.',
      },
      {
        heading: 'Métadonnées du catalogue des consultations',
        body: 'Les lignes de métadonnées du catalogue fédéral des consultations dans le fil du dossier et le fil inter-dossiers offrent Enregistrer dans le dossier / Ajouter à la note de breffage uniquement lorsqu’une preuve serveur existe, dans cet arbre source, selon la portée signée D-08 limitée aux métadonnées. Chaque ligne porte l’attribution prescrite de la Licence du gouvernement ouvert – Canada, le lien de la licence, le lien de l’ensemble de données du portail, la date d’observation et l’avis de non-approbation. Les métadonnées se limitent à l’identifiant composite de consultation, l’organisation propriétaire et le numéro d’enregistrement, le titre de l’édition linguistique, le libellé de l’émetteur ou du ministère, le code et le libellé d’état, les dates de début et de fin publiées, l’URL HTTPS officielle vérifiée du profil ou le repli sur l’ensemble de données du portail signalé par un indicateur de lacune, l’horodatage d’observation et les métadonnées de révision. Les descriptions, la raison d’être, le public cible, les rapports de résultats ou leurs liens, les avis de participation, les mémoires, le texte des avis, les extraits et le corps du texte ne sont pas émis, enregistrés ni inclus dans les preuves. L’extension des preuves pour le financement, les publications, les questions écrites et les autres types de sources S4 restent en lecture seule et reportés. L’utilisation hébergée exige qu’un opérateur applique la migration additive `services/home/auth-migrations/0029_policy_file_consultation_evidence.sql` et redéploie le travailleur API et Home; la migration 0029 est requise avant d’enregistrer des preuves de consultation dans un environnement hébergé, et tant qu’elle n’est pas appliquée, ces actions n’y sont pas disponibles.',
      },
      {
        heading: 'Attribution et flux de travail d’équipe',
        body: 'Les contrôles de flux de travail des événements de dossier — attribution, suppléant, échéance, résolution et réouverture — sont livrés dans cet arbre source au moyen de la migration additive `services/home/auth-migrations/0028_policy_file_event_workflow.sql`. L’utilisation hébergée exige qu’un opérateur applique la migration 0028; tant qu’elle n’est pas appliquée, ces contrôles ne sont pas disponibles dans un environnement hébergé. L’état non lu/examiné personnel reste propre à chaque utilisateur et indépendant de l’attribution et de la résolution partagées. L’historique est en ajout seul. Les lecteurs sont en lecture seule; les propriétaires, administrateurs et membres pouvant modifier le dossier peuvent attribuer des membres lisibles de l’espace de travail. La perte d’appartenance est signalée clairement et l’historique est conservé.',
      },
    ],
    boundariesHeading: 'Limites restantes',
    boundaries: [
      'L’aperçu du résumé est uniquement un aperçu; l’envoi planifié du résumé et l’envoi de courriels ne sont pas implémentés. Les alertes urgentes et la livraison de notifications ne sont pas implémentées et restent bloquées.',
      'La lecture de la boîte de réception d’accueil de l’espace de travail est une boîte de réception inter-dossiers durable et paginée par curseur dans cet arbre source (M05 phase 1) sur les tables existantes policy_file_event et policy_file_event_read_receipt : taille de page par défaut 20 (max 50), curseur keyset du plus récent au plus ancien lié à l’espace de travail, état de page porté par l’URL, métadonnées de continuation nextCursor exactes, et totaux exacts des éléments non lus et par dossier sur toutes les pages. La pagination n’écrit aucun accusé de lecture et ne marque rien comme lu; les lectures n’écrivent rien par elles-mêmes. L’accueil propose aussi une action personnelle Mark shown read sur l’ensemble visible exact capturé : elle indique le nombre exact affiché, transmet les identités et positions exactes des événements affichés pour la page courante (max 50), et le serveur les valide par rapport aux dossiers et événements lisibles avant d’enregistrer un instantané d’examen capturé à l’heure serveur; les événements arrivés après ou non affichés restent non lus. Les pages filtrées, partielles ou à curseur n’impliquent jamais un effacement du dossier entier et aucun effacement complet n’est proposé. Annuler rétablit ces modifications examinées comme non lues pour ce membre, sauf si un accusé de lecture hérité permanent antérieur les couvre. L’examen d’un membre n’efface jamais la boîte de réception d’un autre membre; l’état non lu/examiné personnel reste distinct du flux de travail partagé d’attribution, de suppléant, d’échéance et de résolution (migration 0028) et il n’existe aucune référence partagée « Examiné ». Le comportement des accusés hérités et du marquage page-lue de l’historique est conservé; readAt de l’historique et l’aperçu du résumé reflètent l’état d’examen actif. L’instantané d’examen est livré par la migration additive services/home/auth-migrations/0030_policy_file_event_review.sql (tables en ajout seul policy_file_event_read_review, policy_file_event_read_review_event et policy_file_event_read_review_undo; la table existante en ajout seul policy_file_event_read_receipt reste intacte). L’utilisation hébergée exige qu’un opérateur applique la migration 0030 (en plus de l’état des migrations 0028/0029 existantes); dans les environnements sans 0030, la boîte de réception reste lisible avec la sémantique héritée et signale les actions d’examen temporairement indisponibles (reviewAvailable: false). M05 reste partielle et non complète : la lecture, la pagination et l’historique de lecture durables du flux inter-dossiers ne sont pas construits (le flux inter-dossiers reste un aperçu en direct borné : 12 dossiers, 60 lignes, 20 par dossier), les curseurs sources durables et les garanties complètes de surveillance et de rejeu entre les voies ne sont pas construits (les voies sources et les observations existent; la vérification manuelle de la Gazette porte sur une seule page et est toujours incomplète par construction; les autres sources restent en aperçu seulement), et la vérité explicite sur les ensembles filtrés/sélectionnés du flux n’est pas construite; le scénario d’acceptation complet M05 (257 révisions correspondantes sur trois voies et les deux langues, interruption page 3, rejeu deux fois, insertion d’un élément plus ancien, correction d’un élément, identités exactes sans correspondance perdue ni dupliquée, les voies inachevées ne se terminent jamais) n’est pas encore prouvé de bout en bout. La phase 1 M15 est livrée dans cet arbre source : la section Preuves du dossier présente toutes les familles de preuves enregistrées typées chargées de manière synchrone (lois, Gazette, comités, Hansard, projets de loi, consultations/preuves sources) dans une liste groupée accessible avec filtres par type de source et par langue (paramètres d’URL evidenceType et evidenceLang, replaceState côté client); les extraits enregistrés diffusés sont intégrés comme section groupée dans le même repère de preuves, et les notes restent une section d’interprétation distincte. L’état enregistré, l’auteur, l’heure, l’identifiant et la base de révision, la langue, les liens officiels, l’attribution et les divulgations d’extraits sont conservés; les projets de loi et les consultations restent limités aux métadonnées en vertu de D-08, sans extrait ni description inventés; le suivi/arrêt du suivi des lois existant, les actions citer-vers-note, citer et préparer-une-note ainsi que leurs preuves restent inchangés; les états de chargement, d’indisponibilité et de vide des extraits diffusés sont conservés; aucun magasin ni API en double n’est ajouté. Le filtrage s’effectue côté client sur les preuves enregistrées, et les extraits sans extrait de transcription ne correspondent pas à un filtre de langue précis; les textes d’état vides et filtrés vides sont exacts. La phase 1 bornée de comparaison des révisions est livrée dans cet arbre source : la comparaison de la chronologie et de l’historique affiche des <del>/<ins> au niveau des mots/segments pour les valeurs de chaîne modifiées (LCS borné; les chaînes très longues basculent vers la valeur complète défilable bornée et focalisable), conserve les libellés de chemin par champ et des <del>/<ins> sémantiques pour les valeurs non-chaîne ajoutées, retirées ou modifiées, étiquette les valeurs comparées avec la langue source lorsqu’elle est connue, préserve la source, l’identifiant natif, la citation officielle et le contexte de révision, et empile de façon réactive le côte à côte jusqu’à 320 px. Lorsqu’un côté manque, ou que les deux côtés sont nuls pour des types d’événement significatifs, elle affiche explicitement l’état comparaison indisponible avec le lien vers la source officielle plutôt que d’inférer; les événements ajoutés et publiés avec les deux côtés nuls utilisent « non disponible dans cet événement »; elle n’infère jamais à partir de la charge utile et ne fait aucune affirmation d’effet juridique. La chronologie unifiée complète et la comparaison complète des révisions restent bornées (comparaison uniquement lorsque l’avant et l’après sont conservés; pas de chronologie complète). La résilience des vérifications du fil ajoute un seul nouvel essai borné pour les échecs transitoires de l’aperçu en direct, conserve l’issue et la dernière réussite durables antérieures lors d’un échec transitoire avec un signal facultatif `previewUnavailable` lu à la requête, et n’écrit l’issue et la dernière réussite qu’à partir d’une réponse analysée définitive; elle n’exige aucune migration et ne réinitialise pas en masse les lignes hébergées héritées `outcome=failed`, qui se mettent à jour fidèlement à la prochaine lecture valide de l’aperçu, et elle ne rend pas l’aperçu du fil durable ni complet.',
      'L’extension des preuves S4 pour les données de financement, les publications, les questions écrites et les autres types de sources n’est pas construite et reste reportée; la preuve des métadonnées du catalogue des consultations est offerte uniquement dans le cadre signé D-08, sans descriptions, rapports, avis, mémoires ni extraits.',
      'La phase 1 S9 est uniquement un ajout d’aperçu en direct d’API et d’interface, exposant des cellules de couverture facultatives par langue et des tableaux source × langue localisés et accessibles dans cet arbre source, sans migration, rattrapage ni instantané de couverture persisté; la phase 2 S9 de persistance des instantanés durables par langue n’est pas construite et reste reportée.',
      'Aucune nouvelle affirmation sur les données ou les effets juridiques n’est faite; les règles existantes V5.3/FIN-15/FIN-16 de l’approvisionnement et la portée publique sont inchangées.',
      'L’envoi externe des notes par courriel n’est pas implémenté; les liens de partage doivent être copiés manuellement. Les vérifications manuelles de la Gazette restent une fonctionnalité masquée qui signale son indisponibilité lorsqu’elle est désactivée.',
      'Cette documentation décrit l’arbre source et n’affirme pas la disponibilité de ces surfaces dans un environnement hébergé.',
    ],
  },
};