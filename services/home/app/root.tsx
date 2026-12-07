import { useEffect, useRef, useSyncExternalStore } from 'react';
import { updateSearchParams } from '@chester-hill-solutions/search-params';
import { isRouteErrorResponse, Link, Links, Meta, Outlet, Scripts, ScrollRestoration, useLocation } from 'react-router';
import { languageFromPath, localeHref, type AppLanguage } from './language-path';
import { signInSurface } from './sign-in-copy';
import { AppShell } from '../components/ui/app-shell';
import { Button } from '../components/ui/button';
import { UiI18nProvider } from '../components/ui/i18n';
import './app.css';

export { languageFromParams, localeHref } from './language-path';

export function useAppLanguage(): AppLanguage {
  const location = useLocation();
  return languageFromPath(location.pathname, new URLSearchParams(location.search));
}

function subscribeToHash(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

export function useLocationHash() {
  // The server never receives URL fragments. Start with the same snapshot on both sides of hydration.
  return useSyncExternalStore(subscribeToHash, () => window.location.hash, () => '');
}

export function Layout({ children }: { children: React.ReactNode }) {
  const language = useAppLanguage();
  return (
    <html lang={language}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#85ced1" />
        <Meta />
        <Links />
      </head>
      <body>
        <UiI18nProvider locale={language === 'fr' ? 'fr-CA' : 'en-CA'}
          messages={language === 'fr' ? { primaryNavigation: 'Navigation principale', skipToContent: 'Aller au contenu' } : undefined}>
          {children}
        </UiI18nProvider>
        <ScrollRestoration /><Scripts />
      </body>
    </html>
  );
}

export function CivicSignalShell({ children, section, signOut = false }: {
  children: React.ReactNode; section?: 'admin' | 'docs' | 'workspaces'; signOut?: boolean;
}) {
  const { pathname, search } = useLocation();
  const hash = useLocationHash();
  const language = useAppLanguage();
  const routeKey = `${pathname}${search}`;
  const previousRoute = useRef(routeKey);
  useEffect(() => {
    if (previousRoute.current === routeKey) return;
    previousRoute.current = routeKey;
    const frame = requestAnimationFrame(() => {
      const heading = document.querySelector<HTMLElement>('#main-content h1');
      if (!heading) return;
      if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
      heading.focus({ preventScroll: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [routeKey]);
  const isFrench = language === 'fr';
  const query = updateSearchParams(new URLSearchParams(search), { lang: isFrench ? 'en' : 'fr' });
  const localePath = `${pathname}?${query}${hash}`;
  const localeProps = { className: 'locale', lang: isFrench ? 'en' : 'fr', 'aria-label': isFrench ? 'English' : 'Français' };
  const nav = section === 'admin' ? { href: localeHref('/admin', language), label: 'Admin' }
    : section === 'docs' ? { href: localeHref('/docs', language), label: isFrench ? 'Documentation API' : 'API Docs' }
      : section === 'workspaces' ? { href: localeHref('/workspaces', language), label: isFrench ? 'Espaces de travail' : 'Workspaces' } : null;
  return (
    <div className="civic-shell"><AppShell
      brand={<a className="lockup" href={section === 'workspaces' ? localeHref('/workspaces', language) : '/'}><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>CivicSignal</a>}
      nav={nav ? [{ ...nav, active: section !== 'workspaces' || pathname === '/workspaces' }] : undefined}
      actions={<>
        {section === 'workspaces' ? <Link {...localeProps} to={localePath} preventScrollReset>{isFrench ? 'EN' : 'FR'}</Link>
          : <a {...localeProps} href={localePath}>{isFrench ? 'EN' : 'FR'}</a>}
        {signOut && <form action="/api/auth/sign-out" method="post"><Button type="submit" variant="ghost">{isFrench ? 'Déconnexion' : 'Sign out'}</Button></form>}
      </>}
    >{children}</AppShell></div>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const status = isRouteErrorResponse(error) ? error.status : 500;
  const isFrench = useAppLanguage() === 'fr';
  const { pathname } = useLocation();
  const forbidden: [string, string] = signInSurface(pathname) === 'workspace'
    ? ['Workspace access required', 'Accès à l’espace de travail requis']
    : ['Staff access required', 'Accès réservé au personnel'];
  const messages: Record<number, [string, string]> = {
    403: forbidden,
    404: ['Page not found', 'Page introuvable'],
    503: ['Admin is temporarily unavailable', 'Administration temporairement indisponible'],
  };
  const heading = (messages[status] ?? messages[503])[isFrench ? 1 : 0];
  return <CivicSignalShell><section className="auth-panel"><h1>{heading}</h1><a href={status === 404 ? '/' : '/sign-in'}>{isFrench ? 'Retour' : 'Go back'}</a></section></CivicSignalShell>;
}
