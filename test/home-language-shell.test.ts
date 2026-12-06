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
});