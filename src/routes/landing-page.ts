import { securityHeaders } from '../security-headers';
import { AGENT_GUIDE, AUTH_GUIDE } from './agent-guides';

interface LandingOptions {
  apiOrigin?: string;
  discovery?: { instructions: string; capabilities: string };
  availableSources?: { path?: string; label: string }[];
  mcpTools?: string[];
}

function renderLanding({ apiOrigin, discovery, availableSources = [], mcpTools = [] }: LandingOptions): string {
  const hasSources = availableSources.length > 0;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#85CED1">
  <meta name="description" content="Discover which Canadian policy sources you can query, their coverage dates and example research questions.">
  ${discovery ? `<link rel="help" href="${discovery.instructions}">` : ''}
  <title>CivicSignal | Agent quickstart</title>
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
  <a class="skip" href="#content">Skip to main content</a>
  <header class="masthead">
    <div class="shell masthead-inner">
      <div class="identity">
        <a class="wordmark" href="/">
          <span class="mark" aria-hidden="true"><span class="bars"><span></span><span></span><span></span></span></span>
          CivicSignal
        </a>
        <p class="tagline">Canadian policy research</p>
      </div>
      <nav aria-label="On this page">
        <a href="#connect">Connect an agent</a>
        <a href="#http-example">HTTP example</a>
        ${hasSources ? '<a href="#sources">Available HTTP sources</a>' : ''}
      </nav>
    </div>
  </header>
  <main class="shell layout" id="content">
    <section class="intro" aria-labelledby="page-title">
      <h1 id="page-title">Canadian policy research, with sources.</h1>
      <p>Find the HTTP routes and MCP tools advertised on your deployment. Use the returned citations to verify the source and date of a record.</p>
      ${discovery ? `
      <nav class="actions" aria-label="Agent resources">
        <a class="action primary" href="${discovery.instructions}">Agent instructions</a>
        <a class="action secondary" href="${discovery.capabilities}">Live capabilities (JSON)</a>
        <a class="action secondary" href="${apiOrigin ?? ''}${AGENT_GUIDE}">API and MCP guide</a>
        <a class="action secondary" href="/docs">Developer documentation</a>
        <a class="action secondary" href="/procurement">Procurement</a>
        <a class="action secondary" href="/sign-in">Sign in</a>
      </nav>` : ''}
    </section>

    <section class="connect" aria-labelledby="connect">
      <h2 id="connect">Connect an agent</h2>
      <ol>
        ${discovery ? '<li>Read live capabilities. Where editions are listed, choose one and follow its example request.</li>' : ''}
        <li>Configure <code>Authorization: Bearer &lt;workspace API key&gt;</code> in your agent’s secret store. See the <a href="${apiOrigin ?? ''}${AUTH_GUIDE}">authentication guide</a> for key requirements.</li>
        <li>For MCP, connect to <code>${apiOrigin ?? ''}/mcp</code> using Streamable HTTP. Initialize the session, then discover tools with <code>tools/list</code>.</li>
      </ol>
      ${mcpTools.length ? `<p>Available MCP tools include ${mcpTools.map(name => `<code>${name}</code>`).join(', ')}.</p>` : ''}
    </section>

    <section class="example" aria-labelledby="http-example">
      <h2 id="http-example">Discover sources over HTTP</h2>
      <pre><code>curl "${apiOrigin ?? '$CIVICSIGNAL_URL'}/.well-known/civicsignal.json"</code></pre>
      <p>Check <code>endpoints</code> and <code>mcp.tools</code> for the advertised interface. If the response includes <code>sources</code>, it also lists queryable editions and their dates.</p>
    </section>${hasSources ? `
    <section class="preview">
      <h2 id="sources">Available HTTP sources</h2>
      <p>Use live capabilities for edition-specific requests. Retrieval requires a workspace key.</p>
      <ul class="resource-list" role="list">
        ${availableSources.map(({ path, label }) => path ? `<li><a href="${path}">${label} OpenAPI</a></li>` : `<li>${label}</li>`).join('\n        ')}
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
      'Content-Type': 'text/html; charset=UTF-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      ...(options.discovery && { Link: `<${options.discovery.instructions}>; rel="help"` }),
      'X-Correlation-ID': correlationId,
    },
  });
}
