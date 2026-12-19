import { ArrowUpRight, Check, Copy, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { MetaFunction } from 'react-router';
import { Badge } from '../../components/ui/badge';
import { Button, LinkButton } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
import {
  agentGuidePath, allEndpoints, apiOrigin, authGuidePath, capabilitiesPath, changesExample,
  discoveryEndpoints, discoveryExample, errors, frenchStatuteExample, mcpEndpoint, mcpExample,
  productSurface, publicationEndpoints, statuteEndpoints, statuteExample, type DocsEndpoint, type DocsLanguage,
} from '../api-docs-content';
import { CivicSignalShell, useAppLanguage, useLocationHash } from '../root';
import '../api-docs.css';

const strings = {
  en: {
    pageTitle: 'API documentation', lead: 'Retrieve cited Canadian federal information over HTTP or connect an agent with MCP.',
    navigation: 'API documentation sections', search: 'Find an endpoint', placeholder: 'Method, path, or keyword', clear: 'Clear search',
    results: 'Endpoint search results', matches: 'matching endpoints', noResults: 'No endpoints match. Try a route, method, or source name.',
    authentication: 'Authentication and quickstart', product: 'Product surfaces and limits', discovery: 'Discovery', statutes: 'Statutes and regulations',
    publications: 'Publication APIs', mcp: 'MCP', errors: 'Errors and usage',
    apiOrigin: 'API base URL', liveCapabilities: 'Live capabilities', authGuide: 'Authentication guide', agentGuide: 'Agent guide',
    auth: 'Configure a workspace API key with the retrieval capability in your server’s secret store. Send the key in the Bearer header. Public browser keys are rejected. Workspace owners and admins can mint, rotate and revoke keys in their workspace when self-serve keys are enabled.',
    authExample: 'Set CIVICSIGNAL_API_KEY in your shell environment before running the example.',
    citation: 'Look up section 8 of the Canada Health Act in English. Use the returned source URL to verify the citation and provision status.',
    copy: 'Copy', copied: 'Copied', copyFailed: 'Copy unavailable. Select the example and copy it manually.',
    citationExample: 'Exact citation request', discoveryExample: 'Capabilities request', changesExample: 'Change feed request', mcpExample: 'MCP initialization request',
    discoveryText: 'Discovery requests are public and use zero workspace units. The capabilities manifest describes what this deployment can query. The pipeline inventory records acquisition coverage.',
    statutesText: 'A workspace key is required. Exact citations use the current federal corpus. Check the live manifest for semantic search and other backend-dependent routes.',
    publicationsText: 'These HTTP routes use a workspace key. In the capabilities manifest, choose an edition from a source marked available and use the example request for that edition. OpenAPI documents are public.',
    mcpText: 'Configure an MCP client with the URL below, Streamable HTTP, and the same Bearer header on every request.',
    mcpSequence: 'Initialize, send notifications/initialized, then call tools/list for the callable names and input schemas. Follow the protocol version negotiated at initialization.',
    mcpInventory: 'Use list_publication_pipelines to filter or count the dated inventory. Statute tools appear when their required corpus and backends are ready.',
    mcpUrl: 'MCP server URL', schema: 'OpenAPI', http: 'HTTP status', errorCode: 'Code', errorAction: 'What to do',
    usage: 'A successful retrieval, including an empty result, consumes one workspace unit. Discovery, the pipeline inventory, MCP initialization, tool listing, notifications, and failed retrievals use zero units.',
    reconciliation: 'For support or reconciliation, retain the correlationId and any operationId and month returned by the response.',
  },
  fr: {
    pageTitle: 'Documentation de l’API', lead: 'Accédez à de l’information fédérale canadienne citée par HTTP ou connectez un agent avec MCP.',
    navigation: 'Sections de la documentation de l’API', search: 'Rechercher une route', placeholder: 'Méthode, chemin ou mot-clé', clear: 'Effacer la recherche',
    results: 'Résultats de recherche de routes', matches: 'routes correspondantes', noResults: 'Aucune route trouvée. Essayez un chemin, une méthode ou le nom d’une source.',
    authentication: 'Authentification et démarrage', product: 'Surfaces produit et limites', discovery: 'Découverte', statutes: 'Lois et règlements',
    publications: 'API de publications', mcp: 'MCP', errors: 'Erreurs et utilisation',
    apiOrigin: 'URL de base de l’API', liveCapabilities: 'Capacités du service', authGuide: 'Guide d’authentification', agentGuide: 'Guide pour agents',
    auth: 'Configurez une clé API d’espace de travail dotée de la capacité de recherche dans le coffre de secrets de votre serveur. Transmettez cette clé dans l’en-tête Bearer. Les clés publiques de navigateur sont refusées. Les propriétaires et administrateurs de l’espace peuvent créer, renouveler et révoquer des clés lorsque la gestion autonome est activée.',
    authExample: 'Définissez CIVICSIGNAL_API_KEY dans votre environnement de terminal avant d’exécuter l’exemple.',
    citation: 'Consultez l’article 8 de la Loi canadienne sur la santé en français. Vérifiez la citation et l’état de la disposition à l’aide du lien vers la source.',
    copy: 'Copier', copied: 'Copié', copyFailed: 'Copie indisponible. Sélectionnez l’exemple et copiez-le manuellement.',
    citationExample: 'Requête de citation exacte', discoveryExample: 'Requête du manifeste', changesExample: 'Requête du flux de modifications', mcpExample: 'Requête d’initialisation MCP',
    discoveryText: 'Les requêtes de découverte sont publiques et n’utilisent aucune unité. Le manifeste indique les données interrogeables sur ce déploiement. L’inventaire des pipelines décrit la couverture de collecte.',
    statutesText: 'Une clé d’espace de travail est requise. Les citations exactes utilisent le corpus fédéral actuel. Consultez le manifeste pour connaître la disponibilité de la recherche sémantique et des autres routes qui dépendent des services de recherche.',
    publicationsText: 'Ces routes HTTP utilisent une clé d’espace de travail. Dans le manifeste, choisissez une édition d’une source marquée comme disponible et utilisez son exemple de requête. Les documents OpenAPI sont publics.',
    mcpText: 'Configurez votre client MCP avec l’URL ci-dessous, le transport HTTP avec diffusion en continu et le même en-tête Bearer à chaque requête.',
    mcpSequence: 'Initialisez la connexion, envoyez notifications/initialized, puis appelez tools/list pour connaître les outils et leurs schémas d’entrée. Utilisez la version du protocole négociée à l’initialisation.',
    mcpInventory: 'Utilisez list_publication_pipelines pour filtrer ou compter les entrées de l’inventaire daté. Les outils législatifs s’affichent lorsque le corpus et les services requis sont disponibles.',
    mcpUrl: 'URL du serveur MCP', schema: 'OpenAPI', http: 'État HTTP', errorCode: 'Code', errorAction: 'Marche à suivre',
    usage: 'Une recherche réussie, même sans résultat, consomme une unité. La découverte, l’inventaire des pipelines, l’initialisation MCP, la liste des outils, les notifications et les recherches échouées ne consomment aucune unité.',
    reconciliation: 'Pour obtenir de l’aide ou rapprocher l’utilisation, conservez correlationId ainsi que operationId et month s’ils sont renvoyés.',
  },
};

const sections = ['authentication', 'product', 'discovery', 'statutes', 'publications', 'mcp', 'errors'] as const;
const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export const meta: MetaFunction = ({ location }) => {
  const french = new URLSearchParams(location.search).get('lang') === 'fr';
  const t = strings[french ? 'fr' : 'en'];
  return [{ title: `${t.pageTitle} · CivicSignal` }, { name: 'description', content: t.lead }];
};

function CodeSample({ label, value, language }: { label: string; value: string; language: DocsLanguage }) {
  const t = strings[language];
  const [notice, setNotice] = useState<'copied' | 'copyFailed' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(value);
      setNotice('copied');
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setNotice(null), 2600);
    } catch {
      setNotice('copyFailed');
    }
  }

  return (
    <figure data-docs-part="sample">
      <figcaption>
        <span>{label}</span>
        <Button type="button" size="touch" variant="outline" onPress={copy} aria-label={`${t.copy} · ${label}`}>
          {notice === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{t.copy}
        </Button>
      </figcaption>
      <pre tabIndex={0} role="region" aria-label={label}><code>{value}</code></pre>
      {notice && <p data-docs-part="copy-status" role="status">{t[notice]}</p>}
    </figure>
  );
}

function docsUrl(path: string) { return `${apiOrigin}${path}`; }

function EndpointList({ endpoints, language, summary = false }: {
  endpoints: DocsEndpoint[]; language: DocsLanguage; summary?: boolean;
}) {
  return (
    <ul data-docs-part="endpoints">
      {endpoints.map(endpoint => (
        <li key={endpoint.id} id={summary ? undefined : `endpoint-${endpoint.id}`}>
          <div data-docs-part="endpoint-heading">
            <Badge variant="outline" data-docs-part="method" data-method={endpoint.method}>{endpoint.method}</Badge>
            {summary ? <a href={`#endpoint-${endpoint.id}`}><code>{endpoint.path}</code></a> : <code>{endpoint.path}</code>}
            {endpoint.openApi && !summary && (
              <a data-docs-part="schema" href={docsUrl(endpoint.openApi)} aria-label={`${strings[language].schema} · ${endpoint.name[language]}`}>
                {strings[language].schema}<ArrowUpRight aria-hidden="true" />
              </a>
            )}
          </div>
          <p>{summary ? endpoint.name[language] : endpoint.description[language]}</p>
        </li>
      ))}
    </ul>
  );
}

function HttpErrors({ language }: { language: DocsLanguage }) {
  const t = strings[language];
  return (
    <Table aria-labelledby="docs-errors-title" data-docs-part="error-table">
      <TableHeader><TableRow>
        <TableHead scope="col">{t.http}</TableHead>
        <TableHead scope="col">{t.errorCode}</TableHead>
        <TableHead scope="col">{t.errorAction}</TableHead>
      </TableRow></TableHeader>
      <TableBody>{errors.map(error => <TableRow key={error.status}>
        <TableHead scope="row">{error.status}</TableHead>
        <TableCell>{error.codes.split(', ').map(code => <code key={code}>{code}</code>)}</TableCell>
        <TableCell>{error.action[language]}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
  );
}

export default function ApiDocs() {
  const language = useAppLanguage();
  const hash = useLocationHash();
  const t = strings[language];
  const surface = productSurface[language];
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const terms = normalize(query.trim()).split(/\s+/u).filter(Boolean);
  const results = terms.length ? allEndpoints.filter(endpoint => {
    const haystack = normalize([endpoint.method, endpoint.path, endpoint.name[language], endpoint.description[language]].join(' '));
    return terms.every(term => haystack.includes(term));
  }) : [];

  return (
    <CivicSignalShell section="docs">
      <div data-api-docs>
        <aside data-docs-part="rail">
          <div data-docs-part="search" role="search" aria-label={t.search}>
            <label htmlFor="api-docs-search">{t.search}</label>
            <div data-docs-part="search-field">
              <Search aria-hidden="true" />
              <Input ref={searchInput} id="api-docs-search" size="touch" type="search" placeholder={t.placeholder} value={query}
                onChange={event => setQuery(event.currentTarget.value)} aria-controls="docs-search-results" />
            </div>
            {terms.length > 0 && <Button type="button" variant="outline" size="touch" onPress={() => {
              setQuery('');
              searchInput.current?.focus();
            }}>{t.clear}</Button>}
          </div>
          <nav aria-label={t.navigation}>
            <ul>{sections.map(section => <li key={section}>
              <a href={`#${section}`} aria-current={hash === `#${section}` ? 'location' : undefined}>{t[section]}</a>
            </li>)}</ul>
          </nav>
        </aside>
        <article data-docs-part="article" aria-labelledby="docs-page-title">
          <header data-docs-part="heading">
            <div><h1 id="docs-page-title">{t.pageTitle}</h1><p>{t.lead}</p></div>
            <LinkButton href={docsUrl(capabilitiesPath)} variant="outline" size="touch">{t.liveCapabilities}<ArrowUpRight aria-hidden="true" /></LinkButton>
          </header>
          <div id="docs-search-results">
            {terms.length > 0 && <p className="sr-only" role="status">{`${results.length} ${t.matches}`}</p>}
            {terms.length > 0 && <section data-docs-part="results" data-empty={results.length === 0 ? 'true' : undefined} aria-labelledby="docs-search-heading">
              <div data-docs-part="results-head">
                <h2 id="docs-search-heading">{t.results}</h2>
                {results.length > 0 && <p data-docs-part="results-count">{`${results.length} ${t.matches}`}</p>}
              </div>
              {results.length > 0
                ? <EndpointList endpoints={results} language={language} summary />
                : <div data-docs-part="results-empty"><Search aria-hidden="true" /><p>{t.noResults}</p></div>}
            </section>}
          </div>
          <section data-docs-part="section" id="authentication" aria-labelledby="docs-authentication-title">
            <h2 id="docs-authentication-title">{t.authentication}</h2>
            <dl data-docs-part="address"><dt>{t.apiOrigin}</dt><dd><code>{apiOrigin}</code></dd></dl>
            <p>{t.auth} <code>civicsignal.retrieve</code></p>
            <p>{t.authExample} {t.citation}</p>
            <CodeSample language={language} label={t.citationExample} value={language === 'fr' ? frenchStatuteExample : statuteExample} />
            <a data-docs-part="guide" href={docsUrl(authGuidePath)}>{t.authGuide}<ArrowUpRight aria-hidden="true" /></a>
          </section>
          <section data-docs-part="section" id="product" aria-labelledby="docs-product-title">
            <h2 id="docs-product-title">{surface.heading}</h2>
            <p>{surface.intro}</p>
            {surface.topics.map((topic, index) => <section key={topic.heading} data-docs-part="surface-topic"
              aria-labelledby={`docs-product-topic-${index}`}>
              <h3 id={`docs-product-topic-${index}`}>{topic.heading}</h3>
              <p>{topic.body}</p>
            </section>)}
            <div data-docs-part="surface-boundaries" aria-labelledby="docs-product-boundaries">
              <h3 id="docs-product-boundaries">{surface.boundariesHeading}</h3>
              <ul role="list">{surface.boundaries.map(boundary => <li key={boundary}>{boundary}</li>)}</ul>
            </div>
          </section>
          <section data-docs-part="section" id="discovery" aria-labelledby="docs-discovery-title">
            <h2 id="docs-discovery-title">{t.discovery}</h2><p>{t.discoveryText}</p>
            <EndpointList endpoints={discoveryEndpoints} language={language} />
            <CodeSample language={language} label={t.discoveryExample} value={discoveryExample} />
            <a data-docs-part="guide" href={docsUrl('/docs/pipelines.md')}>{language === 'fr' ? 'Guide de l’inventaire' : 'Inventory guide'}<ArrowUpRight aria-hidden="true" /></a>
          </section>
          <section data-docs-part="section" id="statutes" aria-labelledby="docs-statutes-title">
            <h2 id="docs-statutes-title">{t.statutes}</h2><p>{t.statutesText}</p>
            <EndpointList endpoints={statuteEndpoints} language={language} />
            <CodeSample language={language} label={t.changesExample} value={changesExample} />
          </section>
          <section data-docs-part="section" id="publications" aria-labelledby="docs-publications-title">
            <h2 id="docs-publications-title">{t.publications}</h2><p>{t.publicationsText}</p>
            <EndpointList endpoints={publicationEndpoints} language={language} />
          </section>
          <section data-docs-part="section" id="mcp" aria-labelledby="docs-mcp-title">
            <h2 id="docs-mcp-title">{t.mcp}</h2><p>{t.mcpText}</p>
            <dl data-docs-part="address"><dt>{t.mcpUrl}</dt><dd><code>{docsUrl(mcpEndpoint.path)}</code></dd></dl>
            <EndpointList endpoints={[mcpEndpoint]} language={language} />
            <p>{t.mcpSequence}</p><p>{t.mcpInventory}</p>
            <CodeSample language={language} label={t.mcpExample} value={mcpExample} />
            <a data-docs-part="guide" href={docsUrl(agentGuidePath)}>{t.agentGuide}<ArrowUpRight aria-hidden="true" /></a>
          </section>
          <section data-docs-part="section" id="errors" aria-labelledby="docs-errors-title">
            <h2 id="docs-errors-title">{t.errors}</h2><p>{t.usage}</p>
            <HttpErrors language={language} />
            <p>{t.reconciliation}</p>
          </section>
        </article>
      </div>
    </CivicSignalShell>
  );
}
