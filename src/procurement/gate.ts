export const procurementGateIntents = ['watch', 'alerts', 'organization-watch', 'brief-create', 'ledger'] as const;
export type ProcurementGateIntent = typeof procurementGateIntents[number];

export function safeProcurementReturnTo(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  if (/[\u0000-\u001f]/u.test(value)) return null;
  return value;
}

export function procurementGateHref(intent: ProcurementGateIntent, returnTo: string): string {
  const safe = safeProcurementReturnTo(returnTo) ?? '/';
  return `/procurement?intent=${encodeURIComponent(intent)}&returnTo=${encodeURIComponent(safe)}`;
}

export function procurementWorkspaceHref(workspaceId: string, intent: ProcurementGateIntent): string {
  const base = `/workspaces/${encodeURIComponent(workspaceId)}/procurement`;
  if (intent === 'alerts') return `${base}/alerts`;
  if (intent === 'organization-watch') return `${base}/organization`;
  if (intent === 'brief-create') return `${base}/briefs/new`;
  return base;
}

/**
 * The record (with its anchor) a procurement gate is holding, when `value`
 * is a procurement entry URL. Sign-in uses it for "Not now": declining the
 * account returns the reader to the citation they came from, not to the
 * gate, which would immediately ask them to sign in again.
 */
export function procurementGateReturnTarget(value: string | null | undefined): string | null {
  const safe = safeProcurementReturnTo(value);
  if (!safe) return null;
  const url = new URL(safe, 'https://civicsignal.invalid');
  if (url.pathname !== '/procurement') return null;
  return safeProcurementReturnTo(url.searchParams.get('returnTo'));
}
