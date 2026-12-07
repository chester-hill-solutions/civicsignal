import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import type { AppLanguage } from './language-path';

/** Warn this long before the real session expiry. */
export const SESSION_WARNING_WINDOW_MS = 30 * 60 * 1000;

export type SessionExpiryState = 'ok' | 'warning' | 'expired' | 'unknown';

/**
 * Decide what the workspace shell should say about the session. The expiry is
 * the server's real value (epoch milliseconds); a missing or malformed value is
 * unknown and shows nothing, and the state is only ever derived from it and the
 * current clock - never from page-load time.
 */
export function sessionExpiryState(
  expiresAt: number | null | undefined,
  now: number,
  warningWindowMs = SESSION_WARNING_WINDOW_MS,
): SessionExpiryState {
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return 'unknown';
  if (!Number.isFinite(now)) return 'unknown';
  if (expiresAt <= now) return 'expired';
  if (expiresAt - now <= warningWindowMs) return 'warning';
  return 'ok';
}

const copy = {
  en: {
    warning: 'Your session ends soon. Sign in again to keep working without losing this page.',
    expired: 'Your session has ended. Sign in again to continue.',
    signIn: 'Sign in again',
  },
  fr: {
    warning: 'Votre session se termine bientôt. Reconnectez-vous pour continuer sans perdre cette page.',
    expired: 'Votre session est terminée. Reconnectez-vous pour continuer.',
    signIn: 'Se reconnecter',
  },
} as const;

export function SessionExpiry({ expiresAt, language }: { expiresAt: number | null; language: AppLanguage }) {
  const { pathname, search, hash } = useLocation();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  // The server cannot know the reader's clock, so the notice is client-only:
  // no banner is rendered when the expiry is unknown.
  const state = now === null ? 'unknown' : sessionExpiryState(expiresAt, now);
  if (state !== 'warning' && state !== 'expired') return null;
  const t = copy[language];
  const continueTo = `${pathname}${search}${hash}`;
  return <div className="workspace-notice session-expiry" role="status">
    <p>{state === 'expired' ? t.expired : t.warning}</p>
    <a href={`/sign-in?continue=${encodeURIComponent(continueTo)}`}>{t.signIn}</a>
  </div>;
}
