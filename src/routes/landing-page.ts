import { securityHeaders } from '../security-headers';
import { AGENT_GUIDE, AUTH_GUIDE } from './agent-guides';

interface LandingOptions {
  apiOrigin?: string;
  discovery?: { instructions: string; capabilities: string };
  availableSources?: { path?: string; label: string }[];
  mcpTools?: string[];
  /** The page language. French is served for ?lang=fr; English is the default. */
  language?: LandingLanguage;
}

type LandingLanguage = 'en' | 'fr';

/**
 * The landing page copy. English is the deployed default; French is served for
 * ?lang=fr on the Home surface. Code samples, route paths, API identifiers and
 * the Authorization header stay in English in both languages.
 */
const landingCopy = {
  en: {
    htmlLang: 'en',
    metaDescription: 'Discover which Canadian policy sources you can query, their coverage dates and example research questions.',
    title: 'CivicSignal | Agent quickstart',
    skip: 'Skip to main content',
    tagline: 'Canadian policy research',
    onThisPage: 'On this page',
    navConnect: 'Connect an agent',
    navExample: 'HTTP example',
    navSources: 'Available HTTP sources',
    heading: 'Canadian policy research, with sources.',
    intro: 'Find the HTTP routes and MCP tools advertised on your deployment. Use the returned citations to verify the source and date of a record.',
    resources: 'Agent resources',
    agentInstructions: 'Agent instructions',
    liveCapabilities: 'Live capabilities (JSON)',
    apiGuide: 'API and MCP guide',
    getAccess: 'Get access',
    developerDocs: 'Developer documentation',
    procurement: 'Procurement',
    signIn: 'Sign in',
    connectTitle: 'Connect an agent',
    readCapabilities: 'Read live capabilities. Where editions are listed, choose one and follow its example request.',
    configureKey: (authGuide: string) => `Configure <code>Authorization: Bearer &lt;workspace API key&gt;</code> in your agent’s secret store. See the <a href="${authGuide}">authentication guide</a> for key requirements.`,
    connectMcp: (origin: string) => `For MCP, connect to <code>${origin}/mcp</code> using Streamable HTTP. Initialize the session, then discover tools with <code>tools/list</code>.`,
    mcpTools: (tools: string) => `Available MCP tools include ${tools}.`,
    exampleTitle: 'Discover sources over HTTP',
    exampleText: 'Check <code>endpoints</code> and <code>mcp.tools</code> for the advertised interface. If the response includes <code>sources</code>, it also lists queryable editions and their dates.',
    sourcesTitle: 'Available HTTP sources',
    sourcesText: 'Use live capabilities for edition-specific requests. Retrieval requires a workspace key.',
  },
  fr: {
    htmlLang: 'fr',
    metaDescription: 'Découvrez les sources de politiques canadiennes interrogeables, leurs dates de couverture et des exemples de questions de recherche.',
    title: 'CivicSignal | Démarrage pour agents',
    skip: 'Aller au contenu principal',
    tagline: 'Recherche sur les politiques canadiennes',
    onThisPage: 'Sur cette page',
    navConnect: 'Connecter un agent',
    navExample: 'Exemple HTTP',
    navSources: 'Sources HTTP disponibles',
    heading: 'La recherche sur les politiques canadiennes, avec sources.',
    intro: 'Trouvez les routes HTTP et les outils MCP annoncés sur votre déploiement. Utilisez les citations renvoyées pour vérifier la source et la date d’un résultat.',
    resources: 'Ressources pour agents',
    agentInstructions: 'Instructions pour agents',
    liveCapabilities: 'Capacités du service (JSON)',
    apiGuide: 'Guide de l’API et de MCP',
    getAccess: 'Obtenir l’accès',
    developerDocs: 'Documentation pour développeurs',
    procurement: 'Approvisionnement',
    signIn: 'Connexion',
    connectTitle: 'Connecter un agent',
    readCapabilities: 'Consultez les capacités du service. Lorsque des éditions sont listées, choisissez-en une et suivez sa requête d’exemple.',
    configureKey: (authGuide: string) => `Configurez <code>Authorization: Bearer &lt;workspace API key&gt;</code> dans le coffre de secrets de votre agent. Consultez le <a href="${authGuide}">guide d’authentification</a> pour les exigences de clé.`,
    connectMcp: (origin: string) => `Pour MCP, connectez-vous à <code>${origin}/mcp</code> avec Streamable HTTP. Initialisez la session, puis découvrez les outils avec <code>tools/list</code>.`,
    mcpTools: (tools: string) => `Les outils MCP disponibles incluent ${tools}.`,
    exampleTitle: 'Découvrir les sources en HTTP',
    exampleText: 'Vérifiez <code>endpoints</code> et <code>mcp.tools</code> pour l’interface annoncée. Si la réponse contient <code>sources</code>, elle liste aussi les éditions interrogeables et leurs dates.',
    sourcesTitle: 'Sources HTTP disponibles',
    sourcesText: 'Utilisez les capacités du service pour les requêtes propres à une édition. La recherche exige une clé d’espace de travail.',
  },
} as const;

function renderLanding({ apiOrigin, discovery, availableSources = [], mcpTools = [], language = 'en' }: LandingOptions): string {
  const copy = landingCopy[language];
  const hasSources = availableSources.length > 0;
  return `<!doctype html>
<html lang="${copy.htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#85CED1">
  <meta name="description" content="${copy.metaDescription}">
  ${discovery ? `<link rel="help" href="${discovery.instructions}">` : ''}
  <title>${copy.title}</title>
  <style>
    :root {
      color-scheme: light;
      --aqua: #85ced1;
      --panel: #f6f6f6;
      --accent: #ae3229;
      --paper: #fcfcfc;
      --white: #fff;
      --ink: #1e2427;
      --muted: #566262;
      --action: #0f555a;
      --action-hover: #146e75;
      --link: #17787f;
      --focus: #1e8a91;
      --line: #dedfdf;
      --inset: #f6f6f6;
      --heading: "Instrument Sans", system-ui, sans-serif;
      --body: "Noto Sans", system-ui, sans-serif;
      --mono: "Noto Sans Mono", ui-monospace, monospace;
      font: 100%/1.6 var(--body);
      background: var(--paper);
      color: var(--ink);
    }
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; }
    .shell { max-inline-size: 74rem; margin-inline: auto; padding-inline: clamp(1rem, 4vw, 2.75rem); }
    .skip {
      position: absolute; z-index: 1; inset-block-start: .5rem; inset-inline-start: .5rem;
      padding: .55rem .85rem; background: var(--white); transform: translateY(-150%);
    }
    .skip:focus { transform: none; }
    .masthead { background: var(--panel); border-block-end: 1px solid var(--line); }
    .masthead-inner, .identity, .masthead nav {
      display: flex; align-items: center; flex-wrap: wrap; gap: .25rem 1rem;
    }
    .masthead-inner { justify-content: space-between; padding-block: .65rem; }
    .identity { gap: .25rem .85rem; }
    .wordmark {
      display: inline-flex; align-items: center; gap: .65rem; min-block-size: 2.75rem;
      color: var(--ink); font: 900 1.55rem/1 Lato, system-ui, sans-serif;
      letter-spacing: -.038em; text-decoration: none;
    }
    .mark {
      display: grid; place-items: center; flex: none; inline-size: 2.1rem;
      aspect-ratio: 1; background: var(--aqua); color: var(--ink);
    }
    .bars { display: grid; gap: .16rem; inline-size: 62%; transform: skewY(-17deg); }
    .bars span { block-size: .16rem; background: currentColor; }
    .bars span:first-child { inline-size: 47%; justify-self: end; }
    .bars span:nth-child(2) { inline-size: 74%; justify-self: center; }
    .tagline {
      border-inline-start: 1px solid var(--line); margin: 0; padding-inline-start: .85rem;
      color: var(--muted); font-size: .875rem;
    }
    a { color: var(--link); font-weight: 650; text-underline-offset: .18em; }
    a:hover { text-decoration-thickness: .12em; }
    a:focus-visible { outline: 3px solid var(--focus); outline-offset: 3px; }
    .masthead nav a {
      display: inline-flex; align-items: center; min-block-size: 2.75rem;
      color: var(--action); font-size: .875rem;
    }
    .layout {
      display: grid;
      grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr);
      padding-block-end: clamp(2rem, 5vw, 3.5rem);
    }
    .intro, .connect, .example, .preview { min-inline-size: 0; padding-block: clamp(1.5rem, 4vw, 2.8rem); }
    .intro, .example { padding-inline-end: clamp(1.5rem, 4.25vw, 3.4rem); }
    .connect, .preview {
      background: var(--inset); border-inline-start: 1px solid var(--line);
      padding-inline: clamp(1.25rem, 3vw, 2.35rem);
    }
    .example, .preview { border-block-start: 1px solid var(--line); }
    .example:last-child { grid-column: 1 / -1; padding-inline-end: 0; }
    h1, h2 { font-family: var(--heading); font-weight: 750; margin: 0; }
    h1 {
      max-inline-size: 17ch; font-size: clamp(2.2rem, 1.45rem + 3.4vw, 4rem);
      line-height: 1.04; letter-spacing: -.04em;
    }
    h2 { font-size: clamp(1.3rem, 1.14rem + .5vw, 1.65rem); line-height: 1.2; letter-spacing: -.026em; }
    p { max-inline-size: 62ch; margin-block: .75rem 0; color: var(--muted); }
    .intro p { font-size: clamp(1rem, .92rem + .35vw, 1.16rem); margin-block-start: 1rem; }
    .actions { display: flex; flex-wrap: wrap; gap: .6rem; margin-block-start: 1.35rem; }
    .action {
      display: inline-flex; align-items: center; justify-content: center; min-block-size: 2.75rem;
      padding: .45rem .9rem; border: 1px solid var(--action); border-radius: .4rem; text-decoration: none;
    }
    .primary { background: var(--action); color: var(--white); }
    .primary:hover { background: var(--action-hover); }
    .secondary { color: var(--ink); }
    .secondary:hover { background: var(--inset); }
    .connect ol { margin-block: .8rem 0; padding-inline-start: 1.25rem; }
    .connect li + li { margin-block-start: .55rem; }
    .connect li::marker { font-weight: 700; color: var(--accent); }
    code { font: .9em var(--mono); overflow-wrap: anywhere; }
    pre {
      margin-block: .9rem 0; padding: .85rem 1rem; background: var(--inset);
      border: 1px solid var(--line); border-radius: .4rem; white-space: pre-wrap;
    }
    .resource-list { list-style: none; margin-block: .8rem 0; padding: 0; border-block-start: 1px solid var(--line); }
    .resource-list li { border-block-end: 1px solid var(--line); }
    .resource-list a { display: flex; align-items: center; min-block-size: 2.75rem; padding-block: .3rem; }
    @media (max-width: 49rem) {
      .layout { grid-template-columns: minmax(0, 1fr); }
      .intro, .example { padding-inline-end: 0; }
      .connect, .preview {
        border-inline-start: 0; border-block-start: 1px solid var(--line);
        padding-inline: 0; background: transparent;
      }
    }
    @media (max-width: 29rem) {
      .tagline { border-inline-start: 0; padding-inline-start: 0; }
      .masthead nav { column-gap: .85rem; }
    }
  </style>
</head>
<body>
  <a class="skip" href="#content">${copy.skip}</a>
  <header class="masthead">
    <div class="shell masthead-inner">
      <div class="identity">
        <a class="wordmark" href="/">
          <span class="mark" aria-hidden="true"><span class="bars"><span></span><span></span><span></span></span></span>
          CivicSignal
        </a>
        <p class="tagline">${copy.tagline}</p>
      </div>
      <nav aria-label="${copy.onThisPage}">
        <a href="#connect">${copy.navConnect}</a>
        <a href="#http-example">${copy.navExample}</a>
        ${hasSources ? `<a href="#sources">${copy.navSources}</a>` : ''}
      </nav>
    </div>
  </header>
  <main class="shell layout" id="content">
    <section class="intro" aria-labelledby="page-title">
      <h1 id="page-title">${copy.heading}</h1>
      <p>${copy.intro}</p>
      ${discovery ? `
      <nav class="actions" aria-label="${copy.resources}">
        <a class="action primary" href="${discovery.instructions}">${copy.agentInstructions}</a>
        <a class="action secondary" href="${discovery.capabilities}">${copy.liveCapabilities}</a>
        <a class="action secondary" href="${apiOrigin ?? ''}${AGENT_GUIDE}">${copy.apiGuide}</a>
        <a class="action secondary" href="${apiOrigin ?? ''}${AUTH_GUIDE}#get-access">${copy.getAccess}</a>
        <a class="action secondary" href="/docs">${copy.developerDocs}</a>
        <a class="action secondary" href="/procurement">${copy.procurement}</a>
        <a class="action secondary" href="/sign-in">${copy.signIn}</a>
      </nav>` : ''}
    </section>

    <section class="connect" aria-labelledby="connect">
      <h2 id="connect">${copy.connectTitle}</h2>
      <ol>
        ${discovery ? `<li>${copy.readCapabilities}</li>` : ''}
        <li>${copy.configureKey(`${apiOrigin ?? ''}${AUTH_GUIDE}`)}</li>
        <li>${copy.connectMcp(apiOrigin ?? '')}</li>
      </ol>
      ${mcpTools.length ? `<p>${copy.mcpTools(mcpTools.map(name => `<code>${name}</code>`).join(', '))}</p>` : ''}
    </section>

    <section class="example" aria-labelledby="http-example">
      <h2 id="http-example">${copy.exampleTitle}</h2>
      <pre><code>curl "${apiOrigin ?? '$CIVICSIGNAL_URL'}/.well-known/civicsignal.json"</code></pre>
      <p>${copy.exampleText}</p>
    </section>${hasSources ? `
    <section class="preview">
      <h2 id="sources">${copy.sourcesTitle}</h2>
      <p>${copy.sourcesText}</p>
      <ul class="resource-list" role="list">
        ${availableSources.map(({ path, label }) => {
          // Capability labels come from the English manifest; mark them so a French page announces the switch.
          const sourceLabel = language === 'fr' ? `<span lang="en">${label}</span>` : label;
          return path ? `<li><a href="${path}">${sourceLabel} OpenAPI</a></li>` : `<li>${sourceLabel}</li>`;
        }).join('\n        ')}
      </ul>
    </section>` : ''}
  </main>
</body>
</html>`;
}

export function landingPageResponse(correlationId: string, options: LandingOptions): Response {
  return new Response(renderLanding(options), {
    headers: {
      ...securityHeaders(),
      'Cache-Control': 'public, max-age=300',
      'Content-Type': 'text/html; charset=UTF-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      ...(options.discovery && { Link: `<${options.discovery.instructions}>; rel="help"` }),
      'X-Correlation-ID': correlationId,
    },
  });
}
