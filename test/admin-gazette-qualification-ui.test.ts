import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
// @ts-expect-error The tooling TypeScript config has no JSX; Vitest transforms the editor, checked by typecheck:app.
import { AdminSettingsControls } from '../services/home/app/admin-settings-controls';
import type { ControlLoaderData } from '../services/home/app/admin-settings-controls.server';
import { GAZETTE_QUALIFICATION_SCOPE, projectGazetteQualificationEvidence } from '../src/admin/gazette-qualification-evidence';
import { qualificationExpectationKey } from '../src/admin/qualification';
import { UNCONFIGURED_QUALIFICATION_EXPECTATION } from '../src/admin/settings';

const origin = 'https://civic.example';
const path = '/admin/settings';
const scopeId = qualificationExpectationKey(GAZETTE_QUALIFICATION_SCOPE);
const lane = 'gazette-part-ii';
const qualificationOptions = { sources: [lane], jobs: ['gazette.refresh'], gazetteEvidenceScopeId: scopeId };

async function render(view: ControlLoaderData, language: 'en' | 'fr') {
  const handler = createStaticHandler([{
    path, Component: () => createElement(AdminSettingsControls, { view, language, lane, navigating: false }),
  }]);
  const context = await handler.query(new Request(`${origin}${path}?lang=${language}`));
  if (context instanceof Response) throw new Error('Expected static settings route context');
  return renderToStaticMarkup(createElement(StaticRouterProvider, {
    router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
  }));
}

describe('Gazette evidence in the qualification picker and editor', () => {
  it.each([
    ['en', 'View Gazette Part II evidence (English source)'],
    ['fr', 'Voir les preuves de la Gazette, Partie II (source anglaise)'],
  ] as const)('offers a localized %s shortcut from the existing picker to the exact English scope', async (language, label) => {
    const html = await render({ state: 'unselected', qualificationOptions }, language);
    const href = [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([^<]+)<\/a>/gu)].find(match => match[2] === label)?.[1];
    if (!href) throw new Error(`Shortcut not found: ${label}`);
    const target = new URL(href.replaceAll('&amp;', '&'), origin);
    expect(target.pathname).toBe(path);
    expect(target.hash).toBe('#gazette-qualification-evidence');
    expect(Object.fromEntries(target.searchParams)).toEqual({ lane, lang: language, control: 'qualification', scopeId });
    expect(html).toContain('name="sourceId"');
    expect(html).toContain('name="partition"');
  });

  it.each([
    ['en', 'Gazette Part II qualification evidence', 'Evidence unavailable', 'Local replay receipt matching this scope and issue'],
    ['fr', 'Preuves de qualification de la Gazette, Partie II', 'Preuves indisponibles', 'Reçu de réexécution locale pour cette portée et ce numéro'],
  ] as const)('presents the unavailable %s readback separately from settings changes', async (language, heading, status, receipt) => {
    const html = await render({
      state: 'ready', restore: [], qualificationOptions, gazetteEvidence: await projectGazetteQualificationEvidence(),
      selected: {
        control: 'qualification', scopeId, qualificationScope: GAZETTE_QUALIFICATION_SCOPE,
        value: UNCONFIGURED_QUALIFICATION_EXPECTATION, persisted: false, version: 1, audit: [], declaredCrons: ['0 16 * * SAT'],
      },
    }, language);
    const match = html.match(/<section\b[^>]*><h4 id="gazette-qualification-evidence"[^>]*>(.*?)<\/section>/u);
    expect(match?.[1]).toContain(`${heading}</h4>`);
    expect(match?.[1]).toContain(`role="status">${status}</p>`);
    expect(match?.[1]).toContain(receipt);
    expect(match?.[1]).not.toMatch(/<(?:form|button|time|input|dl)\b/u);
    expect(html).toContain('<code>0 16 * * SAT</code>');
    expect(html).toMatch(/<button\b(?=[^>]*\bname="operation")(?=[^>]*\bvalue="preview")[^>]*>/u);
  });
});
