import { signInSurface } from './sign-in-copy';

export interface ErrorPageCopy {
  /** The document title, so an error page is identifiable in a tab or screen reader. */
  title: string;
  /** The page heading, unchanged from the pre-title error page. */
  heading: string;
  /** One short explanation, or null where the heading already says it. */
  reason: string | null;
}

function forbidden(pathname: string): [string, string] {
  return signInSurface(pathname) === 'workspace'
    ? ['Workspace access required', 'Accès à l’espace de travail requis']
    : ['Staff access required', 'Accès réservé au personnel'];
}

/**
 * The error page's title, heading and reason in the page language.
 *
 * 403 and 503 keep their existing heading and sign-in link; only the title is
 * added. 404 states why the page is missing, because any mistyped or retired
 * public address reaches it.
 */
export function errorPageCopy(status: number, french: boolean, pathname: string): ErrorPageCopy {
  const messages: Record<number, { heading: [string, string]; reason?: [string, string] }> = {
    403: { heading: forbidden(pathname) },
    404: {
      heading: ['Page not found', 'Page introuvable'],
      reason: ['This address does not match a page on CivicSignal.', 'Cette adresse ne correspond à aucune page de CivicSignal.'],
    },
    503: { heading: ['Admin is temporarily unavailable', 'Administration temporairement indisponible'] },
  };
  const message = messages[status] ?? messages[503];
  const heading = message.heading[french ? 1 : 0];
  return {
    title: `${heading} · CivicSignal`,
    heading,
    reason: message.reason ? message.reason[french ? 1 : 0] : null,
  };
}
