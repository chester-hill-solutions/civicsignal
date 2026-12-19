import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { BriefCorrectionReview } from '../services/home/app/brief-correction-review';
import { policyFileEventHistoryCursor } from '../src/web/policy-file-events.server';
import { savedBriefCopy } from '../services/home/app/saved-brief-copy';

const filePath = '/workspaces/workspace/files/file';
const savedPath = `${filePath}/briefs/saved`;
const original = {
  position: 1, nativeId: 'gazette-notice', language: 'fr' as const, citation: 'Avis original',
  metadataFingerprint: 'a'.repeat(64), revisionId: 'a'.repeat(64), eventKind: 'added' as const,
  revisionBasis: 'source-feed-metadata-fingerprint-v1', sourceUrl: null,
  historyCursor: policyFileEventHistoryCursor('workspace', 'file', 1, 22),
};
const candidate = {
  position: 62, nativeId: 'gazette-erratum', language: 'fr' as const, publicationDate: '2026-12-10',
  historyCursor: policyFileEventHistoryCursor('workspace', 'file', 62, 22),
};
const correction = { ...original, ...candidate, citation: 'Erratum officiel', eventKind: 'corrected' as const,
  metadataFingerprint: 'b'.repeat(64), revisionId: 'b'.repeat(64) };
const before = { canAttest: true, citedEvents: [original], corrections: [], needsCorrection: false };

async function render(language: 'en' | 'fr', review = before as NonNullable<Parameters<typeof BriefCorrectionReview>[0]>['review'],
  actionResult?: Parameters<typeof BriefCorrectionReview>[0]['actionResult']) {
  const suffix = language === 'fr' ? '?lang=fr' : '';
  const destination = `${savedPath}${suffix}`;
  const handler = createStaticHandler([{
    path: savedPath,
    element: createElement(BriefCorrectionReview, { review, language, candidates: [candidate], fileHref: `${filePath}${suffix}`, destination, actionResult }),
  }]);
  const context = await handler.query(new Request(`https://local.test${destination}`));
  if (context instanceof Response) throw context;
  return renderToStaticMarkup(createElement(StaticRouterProvider, {
    router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
  }));
}

describe('saved-brief Gazette correction review', () => {
  it.each(['en', 'fr'] as const)('renders explicit unlinked choices and required fields in %s', async language => {
    const html = await render(language);
    expect(html).toContain(language === 'en' ? 'Unlinked Gazette correction events' : 'Événements de correction non liés de la Gazette');
    expect(html).toContain(language === 'en' ? 'does not connect it to a citation' : 'ne le lie à aucune référence');
    expect(html).toContain(language === 'en' ? 'Independ' : 'indépendante');
    expect(html.match(/<option value="" disabled="" selected="">/gu)).toHaveLength(2);
    for (const name of ['oldPosition', 'correctionPosition', 'proofUrl', 'reason']) {
      expect(html).toMatch(new RegExp(`<[^>]*(?:name="${name}"[^>]*required=""|required=""[^>]*name="${name}")[^>]*>`));
    }
    expect(html).not.toContain(language === 'en' ? 'Reviewer-attested correction trace' : 'Trace des corrections attestées');
    expect(html).toContain(`action="${savedPath}${language === 'fr' ? '?lang=fr' : ''}"`);
  });

  it.each(['en', 'fr'] as const)('renders cursor-backed exact trace and accessible localized feedback in %s', async language => {
    const proofUrl = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-12-10/html/erratum-eng.html';
    const review = { ...before, canAttest: false, citedEvents: [], needsCorrection: true, corrections: [{
      oldEvent: original, newEvent: correction, proofUrl, reason: 'Official erratum quotes clause 3.',
      attestedAt: Date.parse('2026-12-16T15:17:00Z'),
    }] };
    const html = await render(language, review, { intent: 'attest-correction', state: 'attested' });
    expect(html).toContain(language === 'en' ? 'The Gazette feed does not establish this relationship.' : 'Le fil de la Gazette n’établit pas ce lien.');
    expect(html).toContain(`href="${proofUrl}" rel="noreferrer"`);
    expect(html).toContain('Official erratum quotes clause 3.');
    expect(html).toContain('<time dateTime="2026-12-16T15:17:00.000Z">');
    expect(html).not.toContain('name="proofUrl"');
    expect(html).toMatch(language === 'en' ? /role="status">Correction attestation recorded\./ : /role="status">Attestation de correction enregistrée\./);
    for (const event of [original, correction]) {
      const href = new RegExp(`href="([^"]*#policy-file-event-${event.position})"`, 'u').exec(html)?.[1];
      const url = new URL(href?.replaceAll('&amp;', '&') ?? '', 'https://local.test');
      expect(url.pathname).toBe(filePath);
      expect(url.searchParams.get('lang')).toBe(language === 'fr' ? 'fr' : null);
      expect(JSON.parse(url.searchParams.get('historyCursor') ?? '')).toEqual(event.historyCursor);
    }
    const invalid = await render(language, before, { intent: 'attest-correction', state: 'invalid' });
    expect(invalid).toMatch(language === 'en' ? /role="alert">The attestation was not recorded/ : /role="alert">L’attestation n’a pas été enregistrée/);
    const saved = await render(language, { ...review, canAttest: true }, { intent: 'save-correction', state: 'saved' });
    expect(saved).toContain('value="save-correction"');
    expect(saved).toContain('name="oldPosition" value="1"');
    expect(saved).toContain('name="correctionPosition" value="62"');
    expect(saved).toMatch(language === 'en' ? /role="status">Correction saved to the file\./ : /role="status">Correction enregistrée dans le dossier\./);
    expect(html).not.toContain('value="save-correction"');
  });

  it('keeps the plain-language review scope behind a quiet disclosure and the trace boundary visible', () => {
    const source = readFileSync(new URL('../services/home/app/brief-correction-review.tsx', import.meta.url), 'utf8');
    expect(source).toContain('<summary className="min-h-11">{t.scope}</summary>');
    expect(source.indexOf('{t.limit}')).toBeGreaterThan(source.indexOf('{t.scope}'));
    // Attestation is secondary: its form and candidate lists stay available behind the form-title disclosure.
    expect(source).toContain('<summary className="min-h-11"><span id={`${id}-attest`}>{t.formTitle}</span></summary>');
    expect(source.indexOf('{t.formTitle}')).toBeLessThan(source.indexOf('name="intent" value="attest-correction"'));
    expect(source).toContain('<p>{t.boundary}</p>');
    expect(savedBriefCopy.en.review.scope).not.toBe(savedBriefCopy.fr.review.scope);
  });
});
