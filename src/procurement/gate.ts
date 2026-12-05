export const procurementGateIntents = ['watch', 'alerts', 'organization-watch', 'brief-create'] as const;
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