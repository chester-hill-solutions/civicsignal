import { describe, expect, it } from 'vitest';
import { languageFromParams, languageFromPath, localeHref } from '../services/home/app/language-path';

describe('home app EN/FR shell', () => {
  it('reads the language from /en or /fr before the query string', () => {
    expect(languageFromPath('/fr/record/pchain%3Aw0107-275641', new URLSearchParams('lang=en'))).toBe('fr');
    expect(languageFromPath('/en/record/pchain%3Aw0107-275641', new URLSearchParams('lang=fr'))).toBe('en');
  });

  it('keeps ?lang for legacy and non-localized paths', () => {
    expect(languageFromParams(new URLSearchParams('lang=fr'))).toBe('fr');
    expect(languageFromPath('/docs', new URLSearchParams('lang=fr'))).toBe('fr');
    expect(languageFromPath('/docs', new URLSearchParams())).toBe('en');
  });

  it('switches the locale segment in place and preserves the rest of the URL', () => {
    expect(localeHref('/en/record/pchain%3Aw0107-275641', 'fr')).toBe('/fr/record/pchain%3Aw0107-275641');
    expect(localeHref('/fr/record/pchain%3Aw0107-275641', 'en')).toBe('/en/record/pchain%3Aw0107-275641');
    expect(localeHref('/en/brief/abc', 'fr')).toBe('/fr/brief/abc');
    expect(localeHref('/docs', 'fr')).toBe('/docs?lang=fr');
    expect(localeHref('/docs', 'en')).toBe('/docs');
  });

  it('switches the ParlVu segment and keeps its query parameters', () => {
    expect(localeHref('/en/parlvu/46266:2026-12-09?track=fr', 'fr')).toBe('/fr/parlvu/46266:2026-12-09?track=fr');
    expect(localeHref('/fr/parlvu/46266:2026-12-09?track=fr', 'en')).toBe('/en/parlvu/46266:2026-12-09?track=fr');
  });

  it('keeps the hash and drops a stale lang beside a canonical segment', () => {
    expect(localeHref('/en/record/pchain%3Aw0107-275641?format=json#changes', 'fr'))
      .toBe('/fr/record/pchain%3Aw0107-275641?format=json#changes');
    expect(localeHref('/en/parlvu/46266:2026-12-09?lang=fr&track=fr', 'fr')).toBe('/fr/parlvu/46266:2026-12-09?track=fr');
  });

  it('sets or removes ?lang on paths without a locale segment, keeping other parameters', () => {
    expect(localeHref('/docs?q=privacy#errors', 'fr')).toBe('/docs?q=privacy&lang=fr#errors');
    expect(localeHref('/docs?q=privacy&lang=fr#errors', 'en')).toBe('/docs?q=privacy#errors');
    expect(localeHref('/?utm=uat', 'fr')).toBe('/?utm=uat&lang=fr');
    expect(localeHref('/?lang=fr', 'en')).toBe('/');
  });
});