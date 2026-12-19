import { useContext } from 'react';
import { createSearchParams, getOptionalStringParam } from '@chester-hill-solutions/search-params';
import { ArrowLeft, ArrowRight, ExternalLink } from 'lucide-react';
import { data, isRouteErrorResponse, Link, useLocation, UNSAFE_DataRouterNavigationContext } from 'react-router';
import { parlvuPublicPagePath } from '../../../../src/parlvu/captions';
import { authorizeWorkspace } from '../../../../src/web/workspace-access.server';
import { readWorkspaceCalendar, type CalendarWeek } from '../../../../src/web/workspace-calendar';
import { Button, buttonVariants } from '../../components/ui/button';
import { houseSittingOn, liveCopy, liveState, type CalendarLive, type LiveSession } from '../calendar-live';
import { loadCalendarLive } from '../calendar-live.server';
import { appEnv } from '../env.server';
import { resolvedWorkspace, workspaceGate } from '../middleware.server';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { workspaceCalendarHref } from '../workspace-paths';
import { workspaceReadError } from '../workspace.server';
import type { Route } from './+types/workspace-calendar';

export const copy = {
  en: {
    title: 'Calendar',
    loading: 'Loading calendar…', unavailableTitle: 'Calendar unavailable',
    loadError: 'The calendar could not load. Published dates and live information are unchanged. Try again.',
    deniedTitle: 'Workspace unavailable', denied: 'This workspace or page is not available to your account.',
    backToWorkspaces: 'Your workspaces', retry: 'Retry',
    weeks: 'Week navigation', previous: 'Previous week', current: 'This week', next: 'Next week',
    days: 'Days of the week', today: 'Today', commons: 'House of Commons', senate: 'Senate',
    scheduled: 'Scheduled sitting', tabling: 'Adjournment tabling day', 'not-scheduled': 'No sitting listed', unavailable: 'Outside verified coverage',
    coverage: 'Schedule sources', checked: 'Snapshot verified', datesMayChange: 'Published dates may change.',
    commonsUnavailable: 'This week falls outside the verified House calendar years.',
    commonsPartial: 'The verified House schedule covers part of this week.',
    senateCoverage: 'Senate dates are available in its official calendar.',
    houseCalendar: 'Official House calendar', senateCalendar: 'Official Senate calendar',
    live: liveCopy.en,
  },
  fr: {
    title: 'Calendrier',
    loading: 'Chargement du calendrier…', unavailableTitle: 'Calendrier indisponible',
    loadError: 'Le calendrier n’a pas pu être chargé. Les dates publiées et les renseignements en direct sont inchangés. Réessayez.',
    deniedTitle: 'Espace de travail inaccessible', denied: 'Cet espace de travail ou cette page n’est pas accessible avec votre compte.',
    backToWorkspaces: 'Vos espaces de travail', retry: 'Réessayer',
    weeks: 'Navigation par semaine', previous: 'Semaine précédente', current: 'Cette semaine', next: 'Semaine suivante',
    days: 'Jours de la semaine', today: 'Aujourd’hui', commons: 'Chambre des communes', senate: 'Sénat',
    scheduled: 'Séance prévue', tabling: 'Jour de dépôt pendant l’ajournement', 'not-scheduled': 'Aucune séance indiquée', unavailable: 'Hors de la période vérifiée',
    coverage: 'Sources du calendrier', checked: 'Copie vérifiée le', datesMayChange: 'Les dates publiées peuvent changer.',
    commonsUnavailable: 'Cette semaine ne fait pas partie des années vérifiées pour la Chambre.',
    commonsPartial: 'Le calendrier vérifié de la Chambre couvre une partie de cette semaine.',
    senateCoverage: 'Les dates de séance du Sénat sont disponibles dans son calendrier officiel.',
    houseCalendar: 'Calendrier officiel de la Chambre', senateCalendar: 'Calendrier officiel du Sénat',
    live: liveCopy.fr,
  },
};

type Language = keyof typeof copy;

export async function loader({ context, url }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const gate = workspaceGate(context);
  const { headers, access } = gate;
  try {
    await authorizeWorkspace(access, { userId: gate.userId, workspaceId: gate.workspaceId }, resolvedWorkspace(gate));
    const language = languageFromParams(url.searchParams);
    const week = readWorkspaceCalendar({ week: getOptionalStringParam(url.searchParams, 'week'), language });
    const live = await loadCalendarLive(env);
    return data({ week, workspaceId: gate.workspaceId, live }, { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].title} · CivicSignal` }];
}

const locale = { en: 'en-CA', fr: 'fr-CA' };
const utcDate = (iso: string) => new Date(`${iso}T00:00:00Z`);

function dateFormat(language: Language, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(locale[language], { ...options, timeZone: 'UTC' });
}

function CalendarWeekNav({ path, language, week }: { path: string; language: Language; week: CalendarWeek }) {
  const t = copy[language];
  const range = dateFormat(language, { dateStyle: 'medium' }).formatRange(utcDate(week.start), utcDate(week.end));
  const href = (start: string | null) => {
    const query = createSearchParams({ lang: language === 'fr' ? 'fr' : null, week: start }).toString();
    return query ? `${path}?${query}` : path;
  };
  const arrowClass = buttonVariants({ variant: 'outline', size: 'icon-touch' });
  return <div className="workspace-calendar-week">
    <p className="workspace-calendar-range" role="status"><strong>{range}</strong></p>
    <nav className="workspace-calendar-nav" aria-label={t.weeks}>
      {week.previous ? <Link to={href(week.previous)} data-slot="button" className={arrowClass} aria-label={t.previous}>
        <ArrowLeft aria-hidden="true" />
      </Link> : <Button variant="outline" size="icon-touch" isDisabled aria-label={t.previous}><ArrowLeft aria-hidden="true" /></Button>}
      <Link to={href(null)} data-slot="button" className={buttonVariants({ variant: 'outline', size: 'touch' })}>{t.current}</Link>
      {week.next ? <Link to={href(week.next)} data-slot="button" className={arrowClass} aria-label={t.next}>
        <ArrowRight aria-hidden="true" />
      </Link> : <Button variant="outline" size="icon-touch" isDisabled aria-label={t.next}><ArrowRight aria-hidden="true" /></Button>}
    </nav>
  </div>;
}

function CalendarDays({ week, language }: { week: CalendarWeek; language: Language }) {
  const t = copy[language];
  const weekday = dateFormat(language, { weekday: 'long' });
  const fullDate = dateFormat(language, { dateStyle: 'full' });
  const dayNumber = dateFormat(language, { day: 'numeric' });
  return <ol className="workspace-calendar-grid" aria-label={t.days}>
    {week.days.map(day => {
      const date = utcDate(day.date);
      const today = day.date === week.today;
      const label = t[day.house];
      const source = week.houseSources.find(item => String(item.year) === day.date.slice(0, 4));
      const event = day.house === 'scheduled' || day.house === 'tabling';
      return <li key={day.date} className="workspace-calendar-day" data-today={today || undefined}>
        <h2 className="workspace-calendar-date">
          <time dateTime={day.date} aria-label={fullDate.format(date)} aria-current={today ? 'date' : undefined}>
            <span>{weekday.format(date)}</span><strong>{dayNumber.format(date)}</strong>
          </time>
          {today && <span className="workspace-calendar-today">{t.today}</span>}
        </h2>
        <ul className="workspace-calendar-sittings">
          <li className="workspace-calendar-sitting" data-chamber="commons" data-status={day.house === 'scheduled' ? 'sitting' : day.house}>
            <p className="workspace-calendar-status">{label}</p>
            {event && (source
              ? <a href={source.url} target="_blank" rel="noopener noreferrer" aria-label={`${label} · ${fullDate.format(date)} · ${t.houseCalendar}`}>
                  {t.commons}<ExternalLink aria-hidden="true" size={12} />
                </a>
              : <p className="workspace-calendar-chamber">{t.commons}</p>)}
          </li>
        </ul>
      </li>;
    })}
  </ol>;
}

const timeFormats = {
  en: new Intl.DateTimeFormat('en-CA', { timeStyle: 'short', timeZone: 'UTC' }),
  fr: new Intl.DateTimeFormat('fr-CA', { timeStyle: 'short', timeZone: 'UTC' }),
};

/** The freshness stamp is a real instant, so it is shown in Ottawa time. */
const checkedFormats = {
  en: new Intl.DateTimeFormat('en-CA', { timeStyle: 'short', timeZone: 'America/Toronto' }),
  fr: new Intl.DateTimeFormat('fr-CA', { timeStyle: 'short', timeZone: 'America/Toronto' }),
};

/** ParlVu times are Ottawa wall-clock strings without an offset; show the clock as written. */
function wallClock(value: string): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/u.exec(value);
  return match ? new Date(`${match[1]}T${match[2]}:00Z`) : null;
}

function timeText(language: Language, value: string): string {
  const date = wallClock(value);
  return date ? timeFormats[language].format(date) : value;
}

function LiveTime({ label, value, language }: { label: string; value: string | null; language: Language }) {
  const t = copy[language].live;
  return <div>
    <dt>{label}</dt>
    <dd>{value ? <time dateTime={value}>{timeText(language, value)}</time> : t.notListed}</dd>
  </div>;
}

/**
 * The persistent source strip: what is authoritative right now, and when the
 * ParlVu signal was last checked. Hansard replaces ParlVu as the authority.
 */
function SessionSource({ session, language }: { session: LiveSession; language: Language }) {
  const t = copy[language].live;
  const state = liveState(session);
  const date = dateFormat(language, { dateStyle: 'medium' });
  const checked = new Date(session.lastSeenAt);
  if (state === 'live') return null;
  return <p className="workspace-calendar-live-source" data-state={state}>
    {state === 'ended-awaiting-hansard' && <>
      {t.state.onlyRecord} · {t.checked} <time dateTime={checked.toISOString()}>{checkedFormats[language].format(checked)}</time>
    </>}
    {state === 'unknown' && <>
      {t.state.feed} · {t.checked} <time dateTime={checked.toISOString()}>{checkedFormats[language].format(checked)}</time>
    </>}
    {state === 'hansard-published' && session.hansard && <>
      {t.state.published} <time dateTime={session.hansard.sittingDate}>{date.format(utcDate(session.hansard.sittingDate))}</time> · {t.state.official}
    </>}
  </p>;
}

export function LiveProceedings({ live, language, scheduledToday, retryHref }: {
  live: CalendarLive; language: Language; scheduledToday: boolean; retryHref?: string;
}) {
  const t = copy[language].live;
  return <section className="workspace-calendar-live" aria-labelledby="calendar-live-title">
    <header className="workspace-calendar-live-header">
      <h2 id="calendar-live-title">{t.title}</h2>
      <p id="calendar-live-timezone" className="workspace-calendar-live-timezone">{t.source} {t.timezone}</p>
    </header>
    {live.state === 'unavailable'
      ? <div className="workspace-calendar-live-state">
          <p>{t.unavailable}</p>
          {retryHref && <a href={retryHref} aria-label={t.retryLive}>{t.retry}</a>}
        </div>
      : live.sessions.length === 0
        ? <p className="workspace-calendar-live-state">{scheduledToday ? t.emptyScheduled : t.empty}</p>
        : <ul className="workspace-calendar-live-list">
          {live.sessions.map(session => {
            const state = liveState(session);
            return <li key={session.id} className="workspace-calendar-live-item" data-status={state}>
              <div className="workspace-calendar-live-head">
                <h3>{session.title}</h3>
                <p className="workspace-calendar-live-status" data-status={state}>{t.stateLabel[state]}</p>
              </div>
              <p className="workspace-calendar-live-venue">{session.venue ?? t.venueUnknown}</p>
              <dl className="workspace-calendar-live-times" aria-describedby="calendar-live-timezone">
                <LiveTime label={t.scheduledStart} value={session.scheduledStartAt} language={language} />
                {session.actualStartAt && <LiveTime label={t.actualStart} value={session.actualStartAt} language={language} />}
                {session.actualEndAt && <LiveTime label={t.actualEnd} value={session.actualEndAt} language={language} />}
              </dl>
              <SessionSource session={session} language={language} />
              <div className="workspace-calendar-live-links">
                <a href={session.playerUrl} target="_blank" rel="noopener noreferrer"
                  aria-label={`${t.openEvent}: ${session.title}`}>
                  {t.watch}<ExternalLink aria-hidden="true" size={13} />
                </a>
                <a href={parlvuPublicPagePath(session.id, language)} aria-label={`${t.captions}: ${session.title}`}>
                  {t.captions}
                </a>
                {session.hansard && <a href={session.hansard.citationUrl} target="_blank" rel="noopener noreferrer">
                  {t.hansardOpen}<ExternalLink aria-hidden="true" size={13} />
                </a>}
              </div>
            </li>;
          })}
        </ul>}
  </section>;
}

function CalendarCoverage({ week, language }: { week: CalendarWeek; language: Language }) {
  const t = copy[language];
  const formatter = dateFormat(language, { dateStyle: 'medium' });
  const covered = week.houseSources.length > 0;
  const partial = covered && week.days.some(day => day.house === 'unavailable');
  return <details className="workspace-calendar-coverage">
    <summary>{t.coverage}</summary>
    <ul>
      <li>
        <h3>{t.commons}</h3>
        <p>{covered ? (partial ? `${t.commonsPartial} ${t.datesMayChange}` : t.datesMayChange) : t.commonsUnavailable}</p>
        {covered ? week.houseSources.map(source => <div key={source.year}>
          <a href={source.url} target="_blank" rel="noopener noreferrer">{t.houseCalendar} {source.year}<ExternalLink aria-hidden="true" size={13} /></a>
          <p>{t.checked} <time dateTime={source.verifiedAt.slice(0, 10)}>{formatter.format(utcDate(source.verifiedAt.slice(0, 10)))}</time></p>
        </div>) : <a href={week.houseIndexUrl} target="_blank" rel="noopener noreferrer">{t.houseCalendar}<ExternalLink aria-hidden="true" size={13} /></a>}
      </li>
      <li>
        <h3>{t.senate}</h3>
        <p>{t.senateCoverage}</p>
        <a href={week.senateSource.url} target="_blank" rel="noopener noreferrer">{t.senateCalendar}<ExternalLink aria-hidden="true" size={13} /></a>
      </li>
    </ul>
  </details>;
}

export default function WorkspaceCalendar({ loaderData: { week, workspaceId, live } }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  const location = useLocation();
  const navigation = useContext(UNSAFE_DataRouterNavigationContext)?.navigation;
  const loading = navigation?.state === 'loading' || navigation?.state === 'submitting';
  const scheduledToday = houseSittingOn(week.days, week.today);
  return <section className="workspace-surface" aria-labelledby="workspace-calendar-title" aria-busy={loading || undefined}>
    <header className="workspace-surface-header workspace-calendar-header">
      <h1 id="workspace-calendar-title">{t.title}</h1>
      <CalendarWeekNav path={workspaceCalendarHref(workspaceId)} language={language} week={week} />
    </header>
    {loading && <p className="workspace-calendar-loading" role="status">{t.loading}</p>}
    <CalendarDays week={week} language={language} />
    {week.today >= week.start && week.today <= week.end && <LiveProceedings live={live} language={language}
      scheduledToday={scheduledToday} retryHref={location.pathname + location.search} />}
    <CalendarCoverage week={week} language={language} />
  </section>;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const language = useAppLanguage();
  const location = useLocation();
  const t = copy[language];
  const denied = isRouteErrorResponse(error) && [403, 404].includes(error.status);
  if (denied) {
    return <section className="workspace-surface workspace-surface-error" role="alert" aria-labelledby="calendar-error-title">
      <h1 id="calendar-error-title">{t.deniedTitle}</h1>
      <p>{t.denied}</p>
      <Link to={localeHref('/workspaces', language)}>{t.backToWorkspaces}</Link>
    </section>;
  }
  return <section className="workspace-surface workspace-surface-error" role="alert" aria-labelledby="calendar-error-title">
    <h1 id="calendar-error-title">{t.unavailableTitle}</h1>
    <p>{t.loadError}</p>
    <a href={location.pathname + location.search}>{t.retry}</a>
  </section>;
}
