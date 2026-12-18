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

/**
 * Switch the locale in place when the path is localized; otherwise use ?lang.
 *
 * The argument is a full href (`pathname?search#hash`) so the header link can
 * keep every other query parameter and the fragment. A localized path is
 * canonical through its /en or /fr segment, so a leftover `lang` parameter is
 * dropped rather than kept beside the segment.
 */
export function localeHref(href: string, language: AppLanguage): string {
  const hashIndex = href.indexOf('#');
  const hash = hashIndex === -1 ? '' : href.slice(hashIndex);
  const beforeHash = hashIndex === -1 ? href : href.slice(0, hashIndex);
  const queryIndex = beforeHash.indexOf('?');
  const pathname = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex);
  const params = new URLSearchParams(queryIndex === -1 ? '' : beforeHash.slice(queryIndex + 1));
  if (/^\/(en|fr)(\/|$)/.test(pathname)) {
    params.delete('lang');
    const localized = pathname.replace(/^\/(en|fr)/, language === 'fr' ? '/fr' : '/en');
    const query = params.toString();
    return `${localized}${query ? `?${query}` : ''}${hash}`;
  }
  if (language === 'fr') params.set('lang', 'fr');
  else params.delete('lang');
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ''}${hash}`;
}
