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
