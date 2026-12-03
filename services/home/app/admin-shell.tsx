import { BookOpen, LayoutDashboard, Layers } from 'lucide-react';
import { NavLink } from 'react-router';
import { CivicSignalShell, localeHref, useAppLanguage } from './root';

const strings = {
  en: { nav: 'Admin', overview: 'Overview', pipelines: 'Pipelines', docs: 'API Docs' },
  fr: { nav: 'Administration', overview: 'Vue d’ensemble', pipelines: 'Pipelines', docs: 'Documentation API' },
};

export function AdminShell({ children, preview = false }: { children: React.ReactNode; preview?: boolean }) {
  const language = useAppLanguage();
  const t = strings[language];

  return (
    <CivicSignalShell section="admin" signOut={!preview}>
      <div className="admin-layout">
        <nav className="admin-rail" aria-label={t.nav}>
          <NavLink to={localeHref(preview ? '/admin/preview' : '/admin', language)} end>
            <LayoutDashboard aria-hidden="true" />{t.overview}
          </NavLink>
          <NavLink to={localeHref('/admin/pipelines', language)}>
            <Layers aria-hidden="true" />{t.pipelines}
          </NavLink>
          <NavLink to={localeHref('/docs', language)}>
            <BookOpen aria-hidden="true" />{t.docs}
          </NavLink>
        </nav>
        <div className="admin-content">{children}</div>
      </div>
    </CivicSignalShell>
  );
}
