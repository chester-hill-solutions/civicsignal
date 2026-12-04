import { createSearchParams } from '@chester-hill-solutions/search-params';
import { Link } from 'react-router';

const copy = {
  en: { pagination: 'Results pages', first: 'First page', previous: 'Previous page', next: 'Next page' },
  fr: { pagination: 'Pages de résultats', first: 'Première page', previous: 'Page précédente', next: 'Page suivante' },
};

export function WorkspaceLibraryPagination({ path, language, page, hasNext, filters = {} }: {
  path: string; language: keyof typeof copy; page: number; hasNext: boolean; filters?: Record<string, string | null>;
}) {
  if (page === 1 && !hasNext) return null;
  const t = copy[language];
  const href = (target: number) => {
    const params = createSearchParams({ ...filters, lang: language === 'fr' ? 'fr' : null, page: target > 1 ? target : null });
    const query = params.toString();
    return query ? `${path}?${query}` : path;
  };
  return <nav className="workspace-surface-controls" aria-label={t.pagination}>
    {page > 2 && <Link to={href(1)}>{t.first}</Link>}
    {page > 1 && <Link to={href(page - 1)} rel="prev">{t.previous}</Link>}
    {hasNext && <Link to={href(page + 1)} rel="next">{t.next}</Link>}
  </nav>;
}
