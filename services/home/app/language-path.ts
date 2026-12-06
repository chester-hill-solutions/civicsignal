import { getStringParam } from '@chester-hill-solutions/search-params';

export type AppLanguage = 'en' | 'fr';

/** Legacy query-string language, kept for server redirects and non-localized paths. */
export function languageFromParams(params: URLSearchParams): AppLanguage {
  return getStringParam(params, 'lang', { trim: false }) === 'fr' ? 'fr' : 'en';
}

/** The shell's language: an explicit /en or /fr segment wins over ?lang. */
export function languageFromPath(pathname: string, params: URLSearchParams): AppLanguage {
  const segment = pathname.split('/')[1];
  if (segment === 'fr' || segment === 'en') return segment;
  return languageFromParams(params);
}

/** Switch the locale in place when the path is localized; otherwise use ?lang. */
export function localeHref(pathname: string, language: AppLanguage): string {
  if (/^\/(en|fr)(\/|$)/.test(pathname)) {
    return pathname.replace(/^\/(en|fr)/, language === 'fr' ? '/fr' : '/en');
  }
  return language === 'fr' ? `${pathname}?lang=fr` : pathname;
}