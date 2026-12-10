import type { CalendarWeek } from '../../../src/web/workspace-calendar';
import type { CalendarLive, LiveSession } from './calendar-live';
import { localeHref } from './language-path';
import { policyFileHref, policyFileSettingsHref, policyWatchHref, policyGazetteHref, savedBriefsHref,
  workspaceBriefingsHref, workspaceCalendarHref, workspaceFilesHref, workspaceHref, workspaceKeysHref,
  workspaceProcurementHref, workspaceSourcesHref, workspaceWatchlistHref } from './workspace-paths';

export const workspaceRolesCopy = {
  en: { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' },
  fr: { owner: 'Propriétaire', admin: 'Administrateur', member: 'Membre', viewer: 'Lecteur' },
};

export type WorkspaceDestination =
  | 'overview' | 'calendar' | 'files' | 'watchlist' | 'records' | 'sources' | 'briefings' | 'procurement' | 'members' | 'keys';

/**
 * The workspace rail in reading order. Pure so the destination set (including
 * procurement) is pinned by a test without rendering React.
 *
 * Keys is a manager surface and appears only when the viewer manages the
 * workspace and the deployment enables key management (WORKSPACE_API_KEYS=on).
 */
export function workspaceDestinations(workspaceId: string,
  options: { canManageMembers?: boolean; canManageKeys?: boolean } = {}) {
  const path = workspaceHref(workspaceId);
  return [
    { key: 'overview' as const, href: path },
    { key: 'calendar' as const, href: workspaceCalendarHref(workspaceId) },
    { key: 'files' as const, href: workspaceFilesHref(workspaceId) },
    { key: 'watchlist' as const, href: workspaceWatchlistHref(workspaceId) },
    // 'records' is no longer a destination: /records redirects to /sources. The
    // WorkspaceDestination member stays because the rail icon map is keyed by it.
    { key: 'sources' as const, href: workspaceSourcesHref(workspaceId) },
    { key: 'briefings' as const, href: workspaceBriefingsHref(workspaceId) },
    { key: 'procurement' as const, href: workspaceProcurementHref(workspaceId) },
    ...(options.canManageMembers ? [{ key: 'members' as const, href: `${path}/members` }] : []),
    ...(options.canManageMembers && options.canManageKeys ? [{ key: 'keys' as const, href: workspaceKeysHref(workspaceId) }] : []),
  ];
}

export type PolicyFileTabKey = 'file' | 'briefs' | 'watch' | 'gazette' | 'settings';

/**
 * The policy-file tab rail in reading order. Settings is configuration, so it
 * is last and only offered to writers; everything else is a reading surface.
 * Hrefs go through localeHref so they follow the shell's language handling.
 */
export function policyFileTabs(workspaceId: string, fileId: string, language: 'en' | 'fr',
  options: { canWritePolicy?: boolean } = {}) {
  const href = (path: string) => localeHref(path, language);
  return [
    { key: 'file' as const, href: href(policyFileHref(workspaceId, fileId)) },
    { key: 'briefs' as const, href: href(savedBriefsHref(workspaceId, fileId)) },
    { key: 'watch' as const, href: href(policyWatchHref(workspaceId, fileId)) },
    { key: 'gazette' as const, href: href(policyGazetteHref(workspaceId, fileId)) },
    ...(options.canWritePolicy
      ? [{ key: 'settings' as const, href: href(policyFileSettingsHref(workspaceId, fileId)) }]
      : []),
  ];
}

/**
 * Brief paths that do not live under the Briefs tab href: the authored-brief
 * start page is /brief, a sibling of /briefs, so a prefix match cannot see it.
 */
function isBriefPath(pathname: string, briefsHref: string) {
  const filePath = briefsHref.replace(/\/briefs$/, '');
  return pathname === `${filePath}/brief` || pathname.startsWith(`${filePath}/brief/`);
}

/**
 * The file tab is the index, so it matches exactly; every other tab owns its
 * child paths too (a saved brief is still under Saved briefs). The Briefs tab
 * also owns the brief start page and the brief editor, which are not children
 * of its href.
 */
export function policyFileTabActive(pathname: string, tab: { key: PolicyFileTabKey; href: string }) {
  // French may live in ?lang=fr rather than a path segment; pathname never has it.
  const href = tab.href.split('?')[0] ?? tab.href;
  if (tab.key === 'file') return pathname === href;
  if (tab.key === 'briefs') return pathname === href || pathname.startsWith(`${href}/`) || isBriefPath(pathname, href);
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * The Live surface href. The session id is a query value, so URLSearchParams
 * encodes it exactly once; the workspace id goes through workspaceHref.
 */
export function workspaceLiveHref(workspaceId: string, sessionId?: string, language: 'en' | 'fr' = 'en') {
  const query = new URLSearchParams();
  if (sessionId) query.set('session', sessionId);
  if (language === 'fr') query.set('lang', 'fr');
  const search = query.toString();
  return `${workspaceHref(workspaceId)}/live${search ? `?${search}` : ''}`;
}

/**
 * The first session the Overview "Live now" entry may link to. The API's
 * `live` flag already means a fresh page signal, so a stale or adjourned row
 * never matches; an unavailable read is never turned into an empty list.
 */
export function liveNowSession(live: CalendarLive): LiveSession | null {
  return live.state === 'ready' ? live.sessions.find(session => session.live) ?? null : null;
}

/** Bilingual copy for the Overview live entry; hidden whenever no session is live. */
export const liveOverviewCopy = {
  en: {
    liveNow: 'Live now',
    detail: 'A sitting is in progress. Follow it in the live surface.',
    watch: 'Watch the live proceedings',
    loading: 'Checking for live proceedings…',
  },
  fr: {
    liveNow: 'En direct',
    detail: 'Une séance est en cours. Suivez-la dans la surface en direct.',
    watch: 'Regarder la séance en direct',
    loading: 'Vérification des séances en direct…',
  },
} as const;

/**
 * The next date the published House calendar marks as sitting, scanning week
 * by week from the week containing today and bounded to `weeks` so a quiet or
 * unsupported year returns null instead of scanning forever. The reader is
 * injected because this module is shared with the client shell and must not
 * pull the calendar data into every page.
 */
export function nextSittingDate(read: (week?: string) => CalendarWeek, weeks = 26): string | null {
  let calendar = read();
  const { today } = calendar;
  for (let scanned = 0; scanned < weeks; scanned += 1) {
    const day = calendar.days.find(entry => entry.date >= today && entry.house === 'scheduled');
    if (day) return day.date;
    if (!calendar.next) return null;
    calendar = read(calendar.next);
  }
  return null;
}
