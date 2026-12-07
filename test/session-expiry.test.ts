import { describe, expect, it, vi } from 'vitest';

type SessionExpiryModule = {
  SESSION_WARNING_WINDOW_MS: number;
  sessionExpiryState: (expiresAt: number | null | undefined, now: number, warningWindowMs?: number) => string;
};

// The helper lives beside the client component in a .tsx module and the tooling
// tsconfig cannot typecheck JSX from a .ts test, so import it at runtime through
// Vite without a static specifier (same pattern as test/parlvu-workspace.test.ts).
const { SESSION_WARNING_WINDOW_MS, sessionExpiryState } =
  await vi.importActual('../services/home/app/session-expiry.tsx') as SessionExpiryModule;

const now = Date.UTC(2026, 11, 7, 22, 0, 0);
const minute = 60 * 1000;

describe('session expiry state', () => {
  it('warns for the half hour before the real expiry', () => {
    expect(SESSION_WARNING_WINDOW_MS).toBe(30 * minute);
    expect(sessionExpiryState(now + 31 * minute, now)).toBe('ok');
    expect(sessionExpiryState(now + 30 * minute, now)).toBe('warning');
    expect(sessionExpiryState(now + 5 * minute, now)).toBe('warning');
    expect(sessionExpiryState(now + 1, now)).toBe('warning');
  });

  it('is expired at and after the expiry', () => {
    expect(sessionExpiryState(now, now)).toBe('expired');
    expect(sessionExpiryState(now - minute, now)).toBe('expired');
  });

  it('is unknown when the expiry was not read', () => {
    expect(sessionExpiryState(null, now)).toBe('unknown');
    expect(sessionExpiryState(undefined, now)).toBe('unknown');
    expect(sessionExpiryState(Number.NaN, now)).toBe('unknown');
    expect(sessionExpiryState(Number.POSITIVE_INFINITY, now)).toBe('unknown');
  });

  it('is unknown when the clock is not usable', () => {
    expect(sessionExpiryState(now + minute, Number.NaN)).toBe('unknown');
  });

  it('honours a custom warning window', () => {
    expect(sessionExpiryState(now + 10 * minute, now, 5 * minute)).toBe('ok');
    expect(sessionExpiryState(now + 5 * minute, now, 5 * minute)).toBe('warning');
  });
});
