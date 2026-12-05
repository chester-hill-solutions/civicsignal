import { createSearchParams, getOptionalStringParam } from '@chester-hill-solutions/search-params';
import { ArrowLeft, ArrowRight, ExternalLink } from 'lucide-react';
import { data, Link } from 'react-router';
import { readWorkspaceCalendar, type CalendarWeek } from '../../../../src/web/workspace-calendar';
import { Button, buttonVariants } from '../../components/ui/button';
import { appEnv } from '../env.server';
import { languageFromParams, useAppLanguage } from '../root';
import { workspaceCalendarHref } from '../workspace-copy';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspace-calendar';

const copy = {
  en: {
    title: 'Calendar', description: 'Plan your week around the published House of Commons schedule.',
    weeks: 'Week navigation', previous: 'Previous week', current: 'This week', next: 'Next week',
    days: 'Days of the week', today: 'Today', commons: 'House of Commons', senate: 'Senate',
    scheduled: 'Scheduled sitting', tabling: 'Adjournment tabling day', 'not-scheduled': 'No sitting listed', unavailable: 'Outside verified coverage',
    coverage: 'Schedule sources', checked: 'Snapshot verified', datesMayChange: 'Published dates may change.',
    commonsUnavailable: 'This week falls outside the verified House calendar years.',
    commonsPartial: 'The verified House schedule covers part of this week.',
    senateCoverage: 'Senate dates are available in its official calendar.',
    houseCalendar: 'Official House calendar', senateCalendar: 'Official Senate calendar',
  },
  fr: {
    title: 'Calendrier', description: 'Planifiez votre semaine selon le calendrier publié de la Chambre des communes.',
    weeks: 'Navigation par semaine', previous: 'Semaine précédente', current: 'Cette semaine', next: 'Semaine suivante',
    days: 'Jours de la semaine', today: 'Aujourd’hui', commons: 'Chambre des communes', senate: 'Sénat',
    scheduled: 'Séance prévue', tabling: 'Jour de dépôt pendant l’ajournement', 'not-scheduled': 'Aucune séance indiquée', unavailable: 'Hors de la période vérifiée',
    coverage: 'Sources du calendrier', checked: 'Copie vérifiée le', datesMayChange: 'Les dates publiées peuvent changer.',
    commonsUnavailable: 'Cette semaine ne fait pas partie des années vérifiées pour la Chambre.',
    commonsPartial: 'Le calendrier vérifié de la Chambre couvre une partie de cette semaine.',
    senateCoverage: 'Les dates de séance du Sénat sont disponibles dans son calendrier officiel.',
    houseCalendar: 'Calendrier officiel de la Chambre', senateCalendar: 'Calendrier officiel du Sénat',
  },
};

type Language = keyof typeof copy;

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const { user, headers, access } = await workspaceRequest(context.get(appEnv), request, url);
  try {
    await access.requireWorkspace({ userId: user.id, workspaceId: params.workspaceId });
    const language = languageFromParams(url.searchParams);
    const week = readWorkspaceCalendar({ week: getOptionalStringParam(url.searchParams, 'week'), language });
    return data({ week, workspaceId: params.workspaceId }, { headers });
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
            {event && source ? <a href={source.url} target="_blank" rel="noopener noreferrer" aria-label={`${label} · ${fullDate.format(date)} · ${t.houseCalendar}`}>{label}</a> : <span>{label}</span>}
            {event && <p>{t.commons}</p>}
          </li>
        </ul>
      </li>;
    })}
  </ol>;
}

function CalendarCoverage({ week, language }: { week: CalendarWeek; language: Language }) {
  const t = copy[language];
  const formatter = dateFormat(language, { dateStyle: 'medium' });
  const covered = week.houseSources.length > 0;
  const partial = covered && week.days.some(day => day.house === 'unavailable');
  return <section className="workspace-calendar-coverage" aria-labelledby="calendar-sources-title">
    <h2 id="calendar-sources-title">{t.coverage}</h2>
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
  </section>;
}

export default function WorkspaceCalendar({ loaderData: { week, workspaceId } }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  return <section className="workspace-surface" aria-labelledby="workspace-calendar-title">
    <header className="workspace-surface-header">
      <div><h1 id="workspace-calendar-title">{t.title}</h1><p className="workspace-surface-description">{t.description}</p></div>
      <CalendarWeekNav path={workspaceCalendarHref(workspaceId)} language={language} week={week} />
    </header>
    <CalendarDays week={week} language={language} />
    <CalendarCoverage week={week} language={language} />
  </section>;
}
