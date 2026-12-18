import { describe, expect, it } from 'vitest';
import homepage from '../services/home/worker';

const origin = 'https://civicsignal.test';

function fetch(path: string, method = 'GET'): Promise<Response> {
  return Promise.resolve(homepage.fetch(new Request(origin + path, { method })));
}

describe('landing page locale', () => {
  it('stays English by default', async () => {
    const html = await (await fetch('/')).text();
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('Canadian policy research, with sources.');
    expect(html).toContain('Skip to main content');
    expect(html).toContain('Get access');
    expect(html).toContain('href="https://civicsignal.test/auth.md#get-access"');
    expect(html).not.toContain('La recherche sur les politiques canadiennes');
  });

  it('renders French for ?lang=fr and keeps every link and section', async () => {
    const html = await (await fetch('/?lang=fr')).text();
    expect(html).toContain('<html lang="fr">');
    expect(html).toContain('<title>CivicSignal | Démarrage pour agents</title>');
    for (const french of [
      'Aller au contenu principal',
      'Recherche sur les politiques canadiennes',
      'La recherche sur les politiques canadiennes, avec sources.',
      'Ressources pour agents',
      'Instructions pour agents',
      'Capacités du service (JSON)',
      'Obtenir l’accès',
      'Documentation pour développeurs',
      'Approvisionnement',
      'Connexion',
      'Connecter un agent',
      'Découvrir les sources en HTTP',
    ]) expect(html).toContain(french);
    expect(html).not.toContain('Skip to main content');

    // Code samples, route paths, API identifiers and the Authorization header stay English.
    expect(html).toContain('Authorization: Bearer &lt;workspace API key&gt;');
    expect(html).toContain('curl "https://civicsignal.test/.well-known/civicsignal.json"');
    expect(html).toContain('<code>https://civicsignal.test/mcp</code>');
    expect(html).toContain('<code>tools/list</code>');

    // Every existing link is preserved.
    for (const href of [
      'href="https://civicsignal.test/llms.txt"',
      'href="https://civicsignal.test/.well-known/civicsignal.json"',
      'href="https://civicsignal.test/auth.md"',
      'href="https://civicsignal.test/auth.md#get-access"',
      'href="/docs"',
      'href="/procurement"',
      'href="/sign-in"',
      'href="#connect"',
      'href="#http-example"',
    ]) expect(html).toContain(href);
  });

  it('answers HEAD with the same headers and no body', async () => {
    const response = await fetch('/?lang=fr', 'HEAD');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(await response.text()).toBe('');
  });
});
