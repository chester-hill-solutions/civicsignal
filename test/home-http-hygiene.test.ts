import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, UNSAFE_ErrorResponseImpl } from 'react-router';
import { describe, expect, it } from 'vitest';
import { ErrorBoundary } from '../services/home/app/root';
import { errorPageCopy } from '../services/home/app/error-page-copy';

describe('error page', () => {
  it('titles and explains a 404 in both languages', () => {
    expect(errorPageCopy(404, false, '/missing')).toEqual({
      title: 'Page not found · CivicSignal',
      heading: 'Page not found',
      reason: 'This address does not match a page on CivicSignal.',
    });
    expect(errorPageCopy(404, true, '/fr/missing')).toEqual({
      title: 'Page introuvable · CivicSignal',
      heading: 'Page introuvable',
      reason: 'Cette adresse ne correspond à aucune page de CivicSignal.',
    });
  });

  it('keeps the 403 surface headings and the 503 heading', () => {
    expect(errorPageCopy(403, false, '/workspaces/example').heading).toBe('Workspace access required');
    expect(errorPageCopy(403, true, '/workspaces/example').heading).toBe('Accès à l’espace de travail requis');
    expect(errorPageCopy(403, false, '/admin').heading).toBe('Staff access required');
    expect(errorPageCopy(403, true, '/admin').heading).toBe('Accès réservé au personnel');
    expect(errorPageCopy(503, false, '/admin').heading).toBe('Admin is temporarily unavailable');
    expect(errorPageCopy(503, true, '/admin').heading).toBe('Administration temporairement indisponible');
    for (const [status, path] of [[403, '/admin'], [503, '/admin']] as const) {
      expect(errorPageCopy(status, false, path).reason).toBeNull();
    }
  });

  it('renders the 404 title, heading, reason and back link', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/fr/missing'] },
      createElement(ErrorBoundary, { error: new UNSAFE_ErrorResponseImpl(404, 'Not Found', undefined) })));
    expect(html).toContain('<title>Page introuvable · CivicSignal</title>');
    expect(html).toContain('<h1>Page introuvable</h1>');
    expect(html).toContain('<p>Cette adresse ne correspond à aucune page de CivicSignal.</p>');
    expect(html).toContain('<a href="/">Retour</a>');
  });
});
