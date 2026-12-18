export const procurementGateIntents = ['watch', 'alerts', 'organization-watch', 'brief-create'] as const;
export type ProcurementGateIntent = typeof procurementGateIntents[number];

/** The official federal procurement source, used when no record target is held. */
export const canadaBuysUrl = 'https://canadabuys.canada.ca/';

export function safeProcurementReturnTo(value: string | null | undefined): string | null {
  if (!value) return null;
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  if (/[\u0000-\u001f]/u.test(value)) return null;
  return value;
}

/**
 * Keep the reader's language on an internal procurement link.
 *
 * The workspace paths are not localized by an /en or /fr segment, so a French
 * reader only stays French when every link we build carries ?lang=fr. External
 * links are returned untouched: another site owns its own language.
 */
export function procurementLangHref(href: string, lang: 'en' | 'fr'): string {
  if (lang !== 'fr' || !href.startsWith('/')) return href;
  const url = new URL(href, 'https://civicsignal.invalid');
  url.searchParams.set('lang', 'fr');
  return url.pathname + url.search + url.hash;
}

export type ProcurementWorkspaceView = 'watch' | 'alerts' | 'organization' | 'brief';

/**
 * A workspace procurement view href that preserves language and return target.
 * view=watch is the ledger home; the other three are the gated actions.
 */
export function procurementWorkspaceViewHref(
  workspaceId: string,
  view: ProcurementWorkspaceView,
  options: { lang?: 'en' | 'fr'; returnTo?: string | null; add?: string | null } = {},
): string {
  const base = `/workspaces/${encodeURIComponent(workspaceId)}/procurement`;
  const path = view === 'alerts' ? `${base}/alerts`
    : view === 'organization' ? `${base}/organization`
      : view === 'brief' ? `${base}/briefs/new` : base;
  const query = new URLSearchParams();
  if (options.lang === 'fr') query.set('lang', 'fr');
  const returnTo = safeProcurementReturnTo(options.returnTo);
  if (returnTo) query.set('returnTo', returnTo);
  // Only the brief builder consumes a preselected chain; other views ignore it.
  const add = view === 'brief' ? options.add?.trim() : '';
  if (add) query.set('add', add);
  return path + (query.size ? `?${query.toString()}` : '');
}

/**
 * The brief builder URL with one chain preselected. The builder owns the
 * selection semantics; this only encodes the chain, language and return target.
 */
export function procurementBriefAddHref(
  workspaceId: string,
  chainId: string,
  options: { lang?: 'en' | 'fr'; returnTo?: string | null } = {},
): string {
  return procurementWorkspaceViewHref(workspaceId, 'brief', { ...options, add: chainId });
}

/**
 * A safe return target for the public catalogue: only a workspace procurement
 * path. The catalogue reads it as context, never as the signed-in gate intent.
 */
export function safeProcurementCatalogueFrom(value: string | null | undefined): string | null {
  const safe = safeProcurementReturnTo(value);
  if (!safe) return null;
  const url = new URL(safe, 'https://civicsignal.invalid');
  return procurementWorkspaceIdFromPath(url.pathname) ? safe : null;
}

/**
 * The public catalogue link from a workspace watch view. It carries the
 * reader's language and a safe workspace return context under `from`, a
 * parameter that never triggers the signed-in intent/returnTo gate.
 */
export function procurementCatalogueHref(
  options: { lang?: 'en' | 'fr'; from?: string | null } = {},
): string {
  const query = new URLSearchParams();
  if (options.lang === 'fr') query.set('lang', 'fr');
  const from = safeProcurementCatalogueFrom(options.from);
  if (from) query.set('from', from);
  return '/procurement' + (query.size ? `?${query.toString()}` : '');
}

export function procurementGateHref(intent: ProcurementGateIntent, returnTo: string): string {
  const safe = safeProcurementReturnTo(returnTo) ?? '/';
  return `/procurement?intent=${encodeURIComponent(intent)}&returnTo=${encodeURIComponent(safe)}`;
}

export function procurementWorkspaceHref(workspaceId: string, intent: ProcurementGateIntent): string {
  return procurementWorkspaceViewHref(workspaceId,
    intent === 'alerts' ? 'alerts'
      : intent === 'organization-watch' ? 'organization'
        : intent === 'brief-create' ? 'brief' : 'watch');
}

/** The workspace id in a procurement workspace path, if the path is one. */
export function procurementWorkspaceIdFromPath(pathname: string): string | null {
  const match = /^\/workspaces\/([^/]+)\/procurement(?:\/|$)/u.exec(pathname);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export type ProcurementSourceLink = { href: string; kind: 'record' | 'canadabuys' };

/**
 * Is this the record target the reader came from?
 *
 * The gate also hands out returnTo='/' and workspace paths, so a safe internal
 * path is not enough: only the public record routes (/en/record/... and
 * /fr/record/...) are a record. The same-origin check comes first.
 */
export function isProcurementRecordTarget(value: string | null | undefined): value is string {
  const safe = safeProcurementReturnTo(value);
  return Boolean(safe && /^\/(?:en|fr)\/record\//u.test(safe));
}

/**
 * Where "the official source" goes: back to the record the reader came from
 * when the watch holds one, otherwise CanadaBuys. The surface says which.
 */
export function procurementSourceLink(returnTo: string | null | undefined): ProcurementSourceLink {
  return isProcurementRecordTarget(returnTo)
    ? { href: returnTo, kind: 'record' }
    : { href: canadaBuysUrl, kind: 'canadabuys' };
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
