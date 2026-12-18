import { data, Link, useNavigation, useSearchParams, type ShouldRevalidateFunctionArgs } from 'react-router';
import inventory from '../../../../src/routes/pipeline-inventory.json';
import { createAppAuth } from '../../../../src/web/auth.server';
import { Button } from '../../components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../components/ui/empty';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { StatusBadge, type StatusTone } from '../../components/ui/status-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
import { readAdminData } from '../admin-data.server';
import {
  inventoryEvidence, inventorySummary, familyNeedsAttention, registryFreshnessLabels, registryFreshnessStates,
  type FamilyEvidence, type RegistryFreshness,
} from '../admin-freshness';
import {
  LEDGER_PHASES, operationalFamilies, readPipelineLedger, readHeartbeat, type AttemptOutcome, type FamilyLedger,
  type HeartbeatRead, type LedgerAttempt, type LedgerRead, type PhaseTone,
} from '../../../../src/admin/pipeline-ledger';
import { appEnv } from '../env.server';
import '../pipeline-catalogue.css';
import type { Route } from './+types/admin-pipelines';

type InventoryStatus = keyof typeof inventory.byStatus;
type RowState = RegistryFreshness | 'unavailable';
type View = 'attention' | 'checked' | 'all';

const strings = {
  en: {
    title: 'Pipelines', description: 'Acquisition and verification of registered publication families.',
    heartbeat: 'Scheduler heartbeat', heartbeatNone: 'No heartbeat recorded', heartbeatMinutes: 'min old',
    heartbeatFresh: 'Fresh', heartbeatStale: 'Stale',
    asOf: 'Inventory as of', checkedAt: 'Checks read at', search: 'Search pipelines', placeholder: 'Enter an ID or name',
    name: 'Publication family', priority: 'Priority', status: 'Inventory status', allPriorities: 'All priorities', allStatuses: 'All statuses',
    freshness: 'Admin freshness', allFreshness: 'All freshness states', partialFilter: 'Partial scope',
    verified: 'Evidence', noDate: 'No verified date', retained: 'Retained last-good',
    ledger: 'Run ledger', ledgerUnavailable: 'Ledger unavailable', ledgerNoRow: 'No ledger row',
    extraFamilies: 'Operational families not in the public inventory',
    extraFamiliesDetail: 'Internal operational work read from the run ledger. The public inventory is a publication catalogue, so this group is not a gap in it. Search applies here; priority and inventory status apply to the public catalogue only.',
    operationalFamily: 'Operational family', notInPublicInventory: 'Not in the public inventory', noPublicEvidence: 'No public catalogue entry',
    verifiedData: 'Verified data', noVerifiedData: 'No verified data', servingCheck: 'Serving check', noServingCheck: 'No serving check',
    phases: 'Phases', ledgerDetail: 'Ledger detail', verdict: 'Verdict', nextAction: 'Next action', reasonCode: 'Reason code', backfill: 'Backfill',
    degradedPhases: 'Degraded phases',
    familyDegraded: 'Family degraded', yes: 'Yes', no: 'No', none: 'None',
    expected: 'Expected', owner: 'Owner', runbook: 'Runbook',
    backfillAllowed: 'Backfill allowed', backfillNotAllowed: 'Backfill not allowed',
    phaseNames: { workflow: 'Workflow', receipt: 'Receipt', coverage: 'Coverage', serving: 'Serving' },
    phaseTones: { ok: 'OK', degraded: 'Degraded', pending: 'Pending', unknown: 'Unknown' },
    ledgerOutcomes: { succeeded: 'Succeeded', degraded: 'Degraded', failed: 'Failed', running: 'Running', pending: 'Pending', observed: 'Observed', skipped: 'Skipped', unknown: 'Unknown' },
    source: 'Source', lastAttempt: 'Last attempt', checks: 'checks', oneCheck: 'check',
    outcomes: { complete: 'Complete', published: 'Published', degraded: 'Degraded', failed: 'Failed', running: 'Running', 'timed-out': 'Timed out', unknown: 'Outcome unknown' },
    attempts: { succeeded: 'Succeeded', degraded: 'Degraded', failed: 'Failed', retained: 'Retained last-good', running: 'Running', 'not-run': 'Not run', unknown: 'Unknown' },
    sources: { staging: 'Staging publications archive', production: 'Production serving', daily: 'Daily refresh archive', local: 'Local archive', none: 'No runner' },
    reasons: {
      'awaiting-first-run': 'Awaiting the first run', 'no-rule': 'No expectation rule for this cadence',
      'evidence-unavailable': 'Evidence unavailable', 'read-error': 'Evidence could not be read',
    },
    scopes: { statutes: 'Published statutes and regulations', consultations: 'Federal consultations catalogue', outcomes: 'Consultation outcomes',
      nserc: 'NSERC funding', esdc: 'ESDC funding', house: 'House committee calls' },
    shown: 'families shown', clear: 'Clear filters', empty: 'No matching pipelines', tryAgain: 'Change the search or filters to find a publication family.',
    namesLanguage: 'Family and scope names are in English in the register.',
    unknown: 'Unknown', notMonitored: 'Not monitored', localOnly: 'Local only', localNotScheduled: 'Local · not scheduled', noRunner: 'No runner in this service.',
    localNotReported: 'Local operator or replay · no receipt in Admin.', blocked: 'No runner · blocked.',
    partialScope: 'Partial scope', bounded: 'bounded family coverage', ofChecks: 'of',
    sourceNote: 'Checks read the staging publications archive; local families read their local archive. Production serving is checked separately.',
    unavailable: 'No live evidence', unavailableDetail: 'Admin could not read check evidence. This is not a not-monitored result.',
    retry: 'Retry', views: 'Coverage views', needsAttention: 'Needs attention', checked: 'Checked', all: 'All', pending: 'Refreshing check evidence…',
    coverage: 'Coverage', usable: 'Usable verdict', configured: 'Configured checks', total: 'families',
    summary: 'Freshness summary', group: 'Section', usableFilter: 'Usable verdict',
    statuses: { scheduled: 'Scheduled', scheduled_pending: 'Awaiting run evidence', local: 'Local', blocked: 'Blocked',
      manual: 'Manual', derived: 'Derived', missing: 'Missing collector', discovery: 'Discovery' },
  },
  fr: {
    title: 'Pipelines', description: 'Acquisition et vérification des familles de publications répertoriées.',
    heartbeat: 'Battement du contrôle des pipelines', heartbeatNone: 'Aucun battement enregistré', heartbeatMinutes: 'min',
    heartbeatFresh: 'À jour', heartbeatStale: 'Périmé',
    asOf: 'Inventaire au', checkedAt: 'Contrôles lus à', search: 'Rechercher des pipelines', placeholder: 'Saisir un identifiant ou un nom',
    name: 'Famille de publications', priority: 'Priorité', status: 'État dans l’inventaire', allPriorities: 'Toutes les priorités', allStatuses: 'Tous les états',
    freshness: 'Fraîcheur Admin', allFreshness: 'Tous les états de fraîcheur', partialFilter: 'Portée partielle',
    verified: 'Données probantes', noDate: 'Aucune date vérifiée', retained: 'Dernières données vérifiées conservées',
    ledger: 'Registre d’exécution', ledgerUnavailable: 'Registre indisponible', ledgerNoRow: 'Aucune ligne au registre',
    extraFamilies: 'Familles opérationnelles hors de l’inventaire public',
    extraFamiliesDetail: 'Travail opérationnel interne lu dans le registre d’exécution. L’inventaire public est un catalogue de publications : ce groupe ne signale donc pas un manque. La recherche s’applique ici; la priorité et l’état d’inventaire ne concernent que le catalogue public.',
    operationalFamily: 'Famille opérationnelle', notInPublicInventory: 'Hors de l’inventaire public', noPublicEvidence: 'Aucune entrée au catalogue public',
    verifiedData: 'Données vérifiées', noVerifiedData: 'Aucune donnée vérifiée', servingCheck: 'Contrôle de diffusion', noServingCheck: 'Aucun contrôle de diffusion',
    phases: 'Phases', ledgerDetail: 'Détail du registre', verdict: 'Verdict', nextAction: 'Prochaine action', reasonCode: 'Code de motif', backfill: 'Reprise',
    degradedPhases: 'Phases dégradées',
    familyDegraded: 'Famille dégradée', yes: 'Oui', no: 'Non', none: 'Aucun',
    expected: 'Prévue', owner: 'Propriétaire', runbook: 'Procédure',
    backfillAllowed: 'Reprise permise', backfillNotAllowed: 'Reprise non permise',
    phaseNames: { workflow: 'Exécution', receipt: 'Reçu', coverage: 'Couverture', serving: 'Diffusion' },
    phaseTones: { ok: 'OK', degraded: 'Dégradé', pending: 'En attente', unknown: 'Inconnu' },
    ledgerOutcomes: { succeeded: 'Réussie', degraded: 'Dégradée', failed: 'Échouée', running: 'En cours', pending: 'En attente', observed: 'Observée', skipped: 'Ignorée', unknown: 'Inconnue' },
    source: 'Source', lastAttempt: 'Dernière tentative', checks: 'contrôles', oneCheck: 'contrôle',
    outcomes: { complete: 'Terminé', published: 'Publié', degraded: 'Dégradé', failed: 'Échec', running: 'En cours', 'timed-out': 'Délai dépassé', unknown: 'Résultat inconnu' },
    attempts: { succeeded: 'Réussie', degraded: 'Dégradée', failed: 'Échouée', retained: 'Dernières données conservées', running: 'En cours', 'not-run': 'Non exécutée', unknown: 'Inconnue' },
    sources: { staging: 'Archive des publications en préproduction', production: 'Diffusion en production', daily: 'Archive de l’actualisation quotidienne', local: 'Archive locale', none: 'Aucun exécutant' },
    reasons: {
      'awaiting-first-run': 'En attente de la première exécution', 'no-rule': 'Aucune règle d’attente pour cette fréquence',
      'evidence-unavailable': 'Données probantes indisponibles', 'read-error': 'Les données probantes n’ont pas pu être lues',
    },
    scopes: { statutes: 'Lois et règlements publiés', consultations: 'Catalogue des consultations fédérales', outcomes: 'Résultats des consultations',
      nserc: 'Financement du CRSNG', esdc: 'Financement d’EDSC', house: 'Appels des comités de la Chambre' },
    shown: 'familles affichées', clear: 'Effacer les filtres', empty: 'Aucun pipeline correspondant', tryAgain: 'Modifiez la recherche ou les filtres pour trouver une famille de publications.',
    namesLanguage: 'Les noms des familles et des portées sont en anglais dans le registre.',
    unknown: 'Inconnu', notMonitored: 'Non surveillé', localOnly: 'Local seulement', localNotScheduled: 'Local · non planifié', noRunner: 'Aucun exécutant dans ce service.',
    localNotReported: 'Exploitant ou reprise local · aucun reçu dans Admin.', blocked: 'Aucun exécutant · bloqué.',
    partialScope: 'Portée partielle', bounded: 'couverture familiale limitée', ofChecks: 'sur',
    sourceNote: 'Les contrôles lisent l’archive des publications en préproduction; les familles locales lisent leur archive locale. La diffusion en production est vérifiée séparément.',
    unavailable: 'Aucune donnée probante en direct', unavailableDetail: 'Admin n’a pas pu lire les données probantes. Ce n’est pas un résultat « non surveillé ».',
    retry: 'Réessayer', views: 'Vues de couverture', needsAttention: 'À surveiller', checked: 'Vérifiés', all: 'Tous', pending: 'Actualisation des données probantes…',
    coverage: 'Couverture', usable: 'Verdict utilisable', configured: 'Contrôles configurés', total: 'familles',
    summary: 'Sommaire de la fraîcheur', group: 'Section', usableFilter: 'Verdict utilisable',
    statuses: { scheduled: 'Planifié', scheduled_pending: 'Exécution à vérifier', local: 'Local', blocked: 'Bloqué',
      manual: 'Manuel', derived: 'Dérivé', missing: 'Collecteur manquant', discovery: 'Repérage' },
  },
};

const tones: Record<InventoryStatus, StatusTone> = {
  scheduled: 'ok', scheduled_pending: 'warn', local: 'muted', blocked: 'danger',
  manual: 'action', derived: 'action', missing: 'warn', discovery: 'muted',
};
const freshnessTones: Record<RowState, StatusTone> = {
  current: 'ok', stale: 'warn', unknown: 'warn', unmonitored: 'muted', local: 'muted', unavailable: 'muted',
};
const ledgerTones: Record<AttemptOutcome, StatusTone> = {
  succeeded: 'ok', degraded: 'warn', failed: 'danger', running: 'action',
  pending: 'muted', observed: 'muted', skipped: 'muted', unknown: 'muted',
};
const phaseTones: Record<PhaseTone, StatusTone> = { ok: 'ok', degraded: 'warn', pending: 'muted', unknown: 'muted' };
const servingTones: Record<string, StatusTone> = {
  verified: 'ok', current: 'ok', stale: 'warn', unverified: 'warn', mismatch: 'danger', failed: 'danger',
};
const groups = ['PAR', 'LAW', 'FIN', 'REG', 'GOV', 'DAT'] as const;
const statuses = Object.keys(inventory.byStatus).filter(isInventoryStatus);
const priorities = Object.keys(inventory.byPriority);
const filterKeys = ['q', 'priority', 'status', 'view', 'freshness', 'lang'];

function isInventoryStatus(status: string): status is InventoryStatus {
  return Object.hasOwn(tones, status);
}

function stateFor(row: { id: string; status: string }, evidence: Partial<Record<string, FamilyEvidence>>, available: boolean): RowState {
  if (!available) return 'unavailable';
  return evidence[row.id]?.status ?? (row.status === 'local' ? 'local' : 'unmonitored');
}

function matchesRow(
  row: { id: string; name: string; priority: string; status: string }, evidence: Partial<Record<string, FamilyEvidence>>,
  available: boolean, filters: { view: View; freshness: string; priority: string; status: string; needle: string },
) {
  const observed = evidence[row.id];
  const state = stateFor(row, evidence, available);
  if (filters.view === 'attention' && !familyNeedsAttention(observed)) return false;
  if (filters.view === 'checked' && !observed) return false;
  if (filters.freshness === 'partial' ? !observed?.partial
    : filters.freshness === 'usable' ? state !== 'current' && state !== 'stale'
      : filters.freshness && state !== filters.freshness) return false;
  return (!filters.priority || row.priority === filters.priority) && (!filters.status || row.status === filters.status)
    && `${row.id} ${row.name}`.toLocaleLowerCase().includes(filters.needle);
}

function viewFrom(params: URLSearchParams, available: boolean): View {
  if (!available) return 'all';
  if (params.get('view') === 'checked') return 'checked';
  if (params.get('view') === 'all' || params.get('freshness')) return 'all';
  return 'attention';
}

function scopedLink(params: URLSearchParams, nextView: View | '', nextFreshness = '') {
  const next = new URLSearchParams(params);
  if (nextView) next.set('view', nextView); else next.delete('view');
  if (nextFreshness) next.set('freshness', nextFreshness); else next.delete('freshness');
  return { search: next.toString() };
}

export async function loader({ context, request, url }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const { headers } = await createAppAuth(env).requireStaff(request, url);
  const language = url.searchParams.get('lang') === 'fr' ? 'fr' : 'en';
  const now = Date.now();
  const checkedAt = new Date(now).toISOString();
  // The ledger is D1 and independent of the R2 archive reads: it still renders
  // when the archive evidence is unavailable. It never throws. The window is
  // relative to the request clock, passed in rather than read inside the query.
  const ledger = await readPipelineLedger(env.PIPELINE_LEDGER_DB, now);
  const heartbeat = await readHeartbeat(env.PIPELINE_LEDGER_DB, now);
  try {
    const { overview, serving, daily } = await readAdminData(env);
    const available = overview.mode === 'live';
    return data({ language, asOf: inventory.asOf, checkedAt: overview.checkedAt, available, error: false,
      pipelines: inventory.pipelines, evidence: inventoryEvidence(overview, serving, daily), ledger, heartbeat } as const, { headers });
  } catch {
    return data({ language, asOf: inventory.asOf, checkedAt, available: false, error: true,
      pipelines: inventory.pipelines, evidence: {} as Partial<Record<string, FamilyEvidence>>, ledger, heartbeat } as const, { headers });
  }
}

export function headers({ loaderHeaders }: Route.HeadersArgs) {
  return loaderHeaders;
}

export function shouldRevalidate({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  if (!formMethod && currentUrl.pathname === nextUrl.pathname) {
    const current = new URLSearchParams(currentUrl.search);
    const next = new URLSearchParams(nextUrl.search);
    for (const key of filterKeys) { current.delete(key); next.delete(key); }
    if (current.toString() === next.toString()) return false;
  }
  return defaultShouldRevalidate;
}

export function meta({ location }: Route.MetaArgs) {
  const french = new URLSearchParams(location.search).get('lang') === 'fr';
  return [
    { title: 'Pipelines · CivicSignal' },
    { name: 'description', content: french
      ? 'Registre Admin des familles de publications : source, verdict, portée et dernière tentative.'
      : 'Admin registry of publication families: source, verdict, scope and last attempt.' },
  ];
}

function ScopeChip({ evidence, language, t }: { evidence: FamilyEvidence; language: 'en' | 'fr'; t: typeof strings.en }) {
  if (!evidence.partial) return null;
  const detail = evidence.scope.covered < evidence.scope.total
    ? `${evidence.scope.covered} ${t.ofChecks} ${evidence.scope.total} ${t.checks}`
    : t.bounded;
  return <span data-catalogue="scope">{t.partialScope} ({detail})</span>;
}

function CheckList({ evidence, language, t, time }: {
  evidence: FamilyEvidence; language: 'en' | 'fr'; t: typeof strings.en;
  time: (value: string) => string;
}) {
  return <details data-catalogue="checks">
    <summary>{evidence.checks.length} {evidence.checks.length === 1 ? t.oneCheck : t.checks}</summary>
    <ul>
      {evidence.checks.map(check => <li key={check.scope}>
        <strong lang={language === 'fr' && check.label && check.label.en === check.label.fr ? 'en' : undefined}>{check.label?.[language] ?? check.label?.en ?? t.scopes[check.scope as keyof typeof t.scopes] ?? check.scope}</strong>
        <span>{registryFreshnessLabels[language][check.status]}</span>
        <span>{check.verifiedAt ? time(check.verifiedAt) : t.noDate}</span>
        {check.outcome && <span>{t.outcomes[check.outcome]}{check.publisherStatus ? ` · HTTP ${check.publisherStatus}` : ''}</span>}
        {check.attemptedAt && <span>{t.lastAttempt} {time(check.attemptedAt)}</span>}
        {check.retained && <span>{t.retained}</span>}
        {check.reason && <span>{t.reasons[check.reason]}</span>}
      </li>)}
    </ul>
  </details>;
}

type CatalogRow = typeof inventory.pipelines[number];
type LinkTo = (view: View | '', freshness?: string) => { search: string };

function Coverage({ available, summary, checkedAt, t, number, time, link }: {
  available: boolean; summary: ReturnType<typeof inventorySummary>; checkedAt: string; t: typeof strings.en;
  number: Intl.NumberFormat; time: Intl.DateTimeFormat; link: LinkTo;
}) {
  return <dl data-catalogue="coverage" aria-label={t.coverage}>
    {available ? <>
      <div><dt><Link to={link('checked')}>{t.configured}</Link></dt><dd>{number.format(summary.configured)} / {number.format(summary.total)}</dd></div>
      <div><dt><Link to={link('checked', 'usable')}>{t.usable}</Link></dt><dd>{number.format(summary.usable)} / {number.format(summary.total)}</dd></div>
      <div><dt><Link to={link('attention')}>{t.needsAttention}</Link></dt><dd>{number.format(summary.attention)}</dd></div>
    </> : <div><dt>{t.configured}</dt><dd>{t.unavailable}</dd></div>}
    <div><dt>{t.checkedAt}</dt><dd><time dateTime={checkedAt}>{time.format(new Date(checkedAt))}</time></dd></div>
  </dl>;
}

function ViewTabs({ view, summary, t, number, link }: {
  view: View; summary: ReturnType<typeof inventorySummary>; t: typeof strings.en; number: Intl.NumberFormat; link: LinkTo;
}) {
  return <nav data-catalogue="tabs" aria-label={t.views}>
    <Link to={link('attention')} aria-current={view === 'attention' ? 'page' : undefined}>{t.needsAttention} <span>{number.format(summary.attention)}</span></Link>
    <Link to={link('checked')} aria-current={view === 'checked' ? 'page' : undefined}>{t.checked} <span>{number.format(summary.configured)}</span></Link>
    <Link to={link('all')} aria-current={view === 'all' ? 'page' : undefined}>{t.all} <span>{number.format(summary.total)}</span></Link>
  </nav>;
}

function RowFreshness({ state, observed, language, t }: {
  state: RowState; observed: FamilyEvidence | undefined; language: 'en' | 'fr'; t: typeof strings.en;
}) {
  const muted = state === 'unmonitored' || state === 'local' || state === 'unavailable';
  const label = state === 'local' ? t.localOnly : state === 'unavailable' ? t.unavailable : t.notMonitored;
  return <TableCell data-label={t.freshness}>
    {muted ? <span data-catalogue="muted">{label}</span>
      : <StatusBadge tone={freshnessTones[state]} status={state}>{registryFreshnessLabels[language][state]}</StatusBadge>}
    {observed && <ScopeChip evidence={observed} language={language} t={t} />}
    {observed?.source === 'local' && <span data-catalogue="scope">{t.localNotScheduled}</span>}
    {state === 'unknown' && observed?.reason && <span data-catalogue="reason">{t.reasons[observed.reason]}</span>}
  </TableCell>;
}

function RowEvidence({ row, observed, available, language, t, formatTime }: {
  row: CatalogRow; observed: FamilyEvidence | undefined; available: boolean; language: 'en' | 'fr';
  t: typeof strings.en; formatTime: (value: string) => string;
}) {
  const missing = !available ? t.unavailableDetail : row.status === 'local' ? t.localNotReported : row.status === 'blocked' ? t.blocked : t.noRunner;
  return <TableCell data-label={t.verified}>
    {observed ? <>
      {observed.source !== 'staging' && <p data-catalogue="source">{t.source}: {t.sources[observed.source]}</p>}
      <p data-catalogue="attempt">{t.lastAttempt}: {t.attempts[observed.attempt]}{observed.retained ? ` · ${t.retained}` : ''}</p>
      {observed.checks.length > 0 && <CheckList evidence={observed} language={language} t={t} time={formatTime} />}
    </> : <span data-catalogue="muted">{missing}</span>}
  </TableCell>;
}

function AttemptPhases({ attempt, t }: { attempt: LedgerAttempt; t: typeof strings.en }) {
  return <ul data-catalogue="phases" aria-label={t.phases}>
    {LEDGER_PHASES.map(phase => {
      const reading = attempt.phases[phase];
      return <li key={phase}>
        <strong>{t.phaseNames[phase]}</strong>
        <StatusBadge tone={phaseTones[reading.tone]} status={reading.tone}>
          {reading.tone === 'unknown' ? t.phaseTones.unknown : reading.state}
        </StatusBadge>
      </li>;
    })}
  </ul>;
}

/** One returned occurrence: time in UTC and local, outcome, the four phases
 * kept separate, verdict and the operator action. */
function AttemptItem({ attempt, t }: { attempt: LedgerAttempt; t: typeof strings.en }) {
  const action = attempt.action;
  return <li>
    <span>
      <StatusBadge tone={ledgerTones[attempt.outcome]} status={attempt.outcome}>{t.ledgerOutcomes[attempt.outcome]}</StatusBadge>{' '}
      <span data-catalogue="scope">{attempt.collection}</span>
      {attempt.backfill && <span> · {t.backfill}</span>}
    </span>
    <span>
      <strong>{t.expected}</strong>{' '}
      <time dateTime={attempt.expectedAt}>{attempt.expectedAtUtc}</time>
      {' · '}{attempt.expectedAtLocal}
    </span>
    <AttemptPhases attempt={attempt} t={t} />
    <span><strong>{t.verdict}</strong> {attempt.verdict ?? t.none}</span>
    <span>
      <strong>{t.nextAction}</strong> {action.text}{' '}
      <span data-catalogue="scope">
        {t.owner}: {action.owner} · {t.runbook}: {action.runbook} · {action.backfillAllowed ? t.backfillAllowed : t.backfillNotAllowed}
      </span>
    </span>
    {attempt.reasonCode && <span><strong>{t.reasonCode}</strong> {attempt.reasonCode}</span>}
  </li>;
}

function RowLedger({ family, ledger, t, formatTime }: {
  family: FamilyLedger | undefined; ledger: LedgerRead; t: typeof strings.en; formatTime: (value: string) => string;
}) {
  if (!ledger.available) return <TableCell data-label={t.ledger}><span data-catalogue="muted">{t.ledgerUnavailable}</span></TableCell>;
  if (!family) return <TableCell data-label={t.ledger}><span data-catalogue="muted">{t.ledgerNoRow}</span></TableCell>;
  return <TableCell data-label={t.ledger}>
    <div data-catalogue="ledger">
      <p data-catalogue="attempt">
        <StatusBadge tone={family.familyDegraded ? 'warn' : 'ok'} status={family.familyDegraded ? 'degraded' : 'ok'}>
          {t.familyDegraded}: {family.familyDegraded ? t.yes : t.no}
        </StatusBadge>
      </p>
      <p data-catalogue="attempt">{t.verifiedData}: {family.lastVerified
        ? <time dateTime={family.lastVerified.expectedAt}>{formatTime(family.lastVerified.expectedAt)}</time>
        : t.noVerifiedData}
        {family.retained && <span data-catalogue="reason">{t.retained}</span>}
      </p>
      <p data-catalogue="attempt">{t.servingCheck}: {family.serving
        ? <><StatusBadge tone={servingTones[family.serving.state] ?? 'muted'} status={family.serving.state}>{family.serving.state}</StatusBadge>{' '}
          <time dateTime={family.serving.expectedAt}>{formatTime(family.serving.expectedAt)}</time></>
        : t.noServingCheck}
      </p>
      {family.degradedPhases.length > 0 && <p data-catalogue="reason">
        {t.degradedPhases}: {family.degradedPhases.map(phase => t.phaseNames[phase]).join(' · ')}
      </p>}
      <div data-catalogue="checks">
        <ul>
          {family.allAttempts.map(attempt => <AttemptItem key={`${attempt.job}-${attempt.expectedAt}`} attempt={attempt} t={t} />)}
        </ul>
      </div>
    </div>
  </TableCell>;
}

function PipelineRow({ row, observed, state, available, ledger, language, t, formatTime }: {
  row: CatalogRow; observed: FamilyEvidence | undefined; state: RowState; available: boolean; ledger: LedgerRead;
  language: 'en' | 'fr'; t: typeof strings.en; formatTime: (value: string) => string;
}) {
  return <TableRow>
    <TableHead scope="row">
      <span lang={language === 'fr' ? 'en' : undefined}>{row.name}</span>
      <code>{row.id}</code>
      <small>{row.priority} · {isInventoryStatus(row.status) ? t.statuses[row.status] : t.unknown}</small>
    </TableHead>
    <RowFreshness state={state} observed={observed} language={language} t={t} />
    <RowEvidence row={row} observed={observed} available={available} language={language} t={t} formatTime={formatTime} />
    <RowLedger family={ledger.families[row.id]} ledger={ledger} t={t} formatTime={formatTime} />
  </TableRow>;
}

/** The scheduler's own line: age and a stale badge in words, never colour alone. */
function HeartbeatLine({ heartbeat, t, number }: {
  /** Optional only for the development preview, which has no scheduler. */
  heartbeat?: HeartbeatRead; t: typeof strings.en; number: Intl.NumberFormat;
}) {
  const age = heartbeat?.ageMinutes ?? null;
  const stale = heartbeat?.stale ?? true;
  return <p data-catalogue="heartbeat">
    {t.heartbeat}: {age === null ? t.heartbeatNone : `${number.format(age)} ${t.heartbeatMinutes}`}{' '}
    <StatusBadge tone={stale ? 'warn' : 'ok'}>{stale ? t.heartbeatStale : t.heartbeatFresh}</StatusBadge>
    {heartbeat?.scriptName ? <span data-catalogue="scope"> · {heartbeat.scriptName}</span> : null}
  </p>;
}

type AdminPipelinesScreenProps = {
  language: 'en' | 'fr';
  asOf: string;
  checkedAt: string;
  available: boolean;
  pipelines: readonly CatalogRow[];
  evidence: Partial<Record<string, FamilyEvidence>>;
  ledger: LedgerRead;
  /** Optional only for the development preview, which has no scheduler. */
  heartbeat?: HeartbeatRead;
};

export function AdminPipelinesScreen({ language, asOf, checkedAt, available, pipelines, evidence, ledger, heartbeat }: AdminPipelinesScreenProps) {
  const t = strings[language];
  const locale = language === 'fr' ? 'fr-CA' : 'en-CA';
  const [params, setParams] = useSearchParams();
  const pending = useNavigation().state !== 'idle';
  const number = new Intl.NumberFormat(locale);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' });
  const time = new Intl.DateTimeFormat(locale, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Toronto', timeZoneName: 'short',
  });
  const formatTime = (value: string) => time.format(new Date(value));
  const query = params.get('q') ?? '';
  const priority = params.get('priority') ?? '';
  const status = params.get('status') ?? '';
  const freshness = params.get('freshness') ?? '';
  const view = viewFrom(params, available);
  const needle = query.trim().toLocaleLowerCase(locale);
  const summary = inventorySummary(pipelines, evidence);

  // A degraded family is the first thing an operator should see, without
  // giving up the existing group sections: stable sort, degraded first.
  const rows = pipelines.filter(row => matchesRow(row, evidence, available,
    { view, freshness, priority, status, needle }))
    .sort((left, right) => Number(Boolean(ledger.families[right.id]?.familyDegraded))
      - Number(Boolean(ledger.families[left.id]?.familyDegraded)));
  // Ledger families with no public-inventory row: operational work stays
  // visible without being forced into the public catalogue. Search matches the
  // family, job or collection; priority and inventory status are catalogue
  // filters and do not apply to this group.
  const extraFamilies = operationalFamilies(ledger.families, pipelines.map(row => row.id), needle);

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === 'freshness' && value) next.delete('view');
    setParams(next, { replace: true, preventScrollReset: true });
  }

  function clearFilters() {
    const next = new URLSearchParams();
    if (language === 'fr') next.set('lang', 'fr');
    setParams(next, { replace: true, preventScrollReset: true });
  }

  const buckets = new Map<string, typeof rows>();
  for (const row of rows) {
    const group = row.id.slice(0, 3);
    buckets.set(group, [...(buckets.get(group) ?? []), row]);
  }
  const groupDegraded = (groupRows: typeof rows) => groupRows.some(row => ledger.families[row.id]?.familyDegraded) ? 1 : 0;
  const orderedGroups = [...buckets.entries()].sort(([left, leftRows], [right, rightRows]) =>
    groupDegraded(rightRows) - groupDegraded(leftRows)
    || (groups as readonly string[]).indexOf(left) - (groups as readonly string[]).indexOf(right));
  const activeFilters = Boolean(query || priority || status || freshness || params.get('view'));
  const link: LinkTo = (nextView, nextFreshness) => scopedLink(params, nextView, nextFreshness);

  return (
    <section aria-labelledby="catalogue-title" data-catalogue="screen" aria-busy={pending}>
      <header className="page-head" data-catalogue="heading">
        <div>
          <h1 id="catalogue-title">{t.title}</h1>
          <p>{t.description}</p>
          {t.namesLanguage && <p>{t.namesLanguage}</p>}
        </div>
        <p>{t.asOf} <time dateTime={asOf}>{date.format(new Date(asOf))}</time></p>
      </header>
      <HeartbeatLine heartbeat={heartbeat} t={t} number={number} />
      <Coverage available={available} summary={summary} checkedAt={checkedAt} t={t} number={number} time={time} link={link} />
      {pending && <p role="status" data-catalogue="pending">{t.pending}</p>}
      {!available && <div role="alert" data-catalogue="banner">
        <p>{t.unavailableDetail}</p>
        <Link to={{ search: params.toString() }} reloadDocument>{t.retry}</Link>
      </div>}
      <div data-catalogue="panel">
        <ViewTabs view={view} summary={summary} t={t} number={number} link={link} />
        <div className="toolbar" data-catalogue="toolbar">
          <label data-catalogue="search">
            <span>{t.search}</span>
            <Input type="search" placeholder={t.placeholder} size="touch" value={query}
              onChange={event => setParam('q', event.currentTarget.value)} />
          </label>
          <label>
            <span id="catalogue-priority-label">{t.priority}</span>
            <NativeSelect aria-labelledby="catalogue-priority-label" size="touch" value={priority} onChange={event => setParam('priority', event.currentTarget.value)}>
              <option value="">{t.allPriorities}</option>
              {priorities.map(value => <option key={value} value={value}>{value}</option>)}
            </NativeSelect>
          </label>
          <label>
            <span id="catalogue-status-label">{t.status}</span>
            <NativeSelect aria-labelledby="catalogue-status-label" size="touch" value={status} onChange={event => setParam('status', event.currentTarget.value)}>
              <option value="">{t.allStatuses}</option>
              {statuses.map(value => <option key={value} value={value}>{t.statuses[value]}</option>)}
            </NativeSelect>
          </label>
          <label>
            <span id="catalogue-freshness-label">{t.freshness}</span>
            <NativeSelect aria-labelledby="catalogue-freshness-label" size="touch" value={freshness}
              onChange={event => setParam('freshness', event.target.value)}>
              <option value="">{t.allFreshness}</option>
              {registryFreshnessStates.map(value => <option key={value} value={value}>{registryFreshnessLabels[language][value]}</option>)}
              <option value="usable">{t.usableFilter}</option>
              <option value="partial">{t.partialFilter}</option>
            </NativeSelect>
          </label>
          {activeFilters && <Button variant="outline" size="touch" onPress={clearFilters}>{t.clear}</Button>}
        </div>
        <p data-catalogue="source-note">{t.sourceNote}</p>
        <p role="status" data-catalogue="count">{number.format(rows.length)} / {number.format(pipelines.length)} {t.shown}</p>
        {rows.length > 0 ? (
          <Table data-catalogue="table" aria-labelledby="catalogue-title">
            <TableHeader><TableRow>
              <TableHead scope="col">{t.name}</TableHead><TableHead scope="col">{t.freshness}</TableHead>
              <TableHead scope="col">{t.verified}</TableHead><TableHead scope="col">{t.ledger}</TableHead>
            </TableRow></TableHeader>
            {orderedGroups.map(([group, groupRows]) => <TableBody key={group}>
              <TableRow data-catalogue="group">
                <TableHead scope="colgroup" colSpan={4}>{group} <span>{number.format(groupRows.length)}</span></TableHead>
              </TableRow>
              {groupRows.map(row => <PipelineRow key={row.id} row={row} observed={evidence[row.id]}
                state={stateFor(row, evidence, available)} available={available} ledger={ledger}
                language={language} t={t} formatTime={formatTime} />)}

            </TableBody>)}
          </Table>
        ) : (
          <Empty>
            <EmptyHeader><EmptyTitle>{t.empty}</EmptyTitle><EmptyDescription>{t.tryAgain}</EmptyDescription></EmptyHeader>
            {activeFilters && <Button variant="outline" size="touch" onPress={clearFilters}>{t.clear}</Button>}
          </Empty>
        )}
        {extraFamilies.length > 0 && (
          <section data-catalogue="operational" aria-labelledby="operational-title">
            <h2 id="operational-title">{t.extraFamilies}</h2>
            <p data-catalogue="source-note">{t.extraFamiliesDetail}</p>
            <Table data-catalogue="operational-table" aria-labelledby="operational-title">
              <TableHeader><TableRow>
                <TableHead scope="col">{t.name}</TableHead><TableHead scope="col">{t.freshness}</TableHead>
                <TableHead scope="col">{t.verified}</TableHead><TableHead scope="col">{t.ledger}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {extraFamilies.map(({ id, family }) => <TableRow key={id}>
                  <TableHead scope="row">
                    <code>{id}</code>
                    <small>{t.operationalFamily}</small>
                  </TableHead>
                  <TableCell data-label={t.freshness}><span data-catalogue="muted">{t.notInPublicInventory}</span></TableCell>
                  <TableCell data-label={t.verified}><span data-catalogue="muted">{t.noPublicEvidence}</span></TableCell>
                  <RowLedger family={family} ledger={ledger} t={t} formatTime={formatTime} />
                </TableRow>)}
              </TableBody>
            </Table>
          </section>
        )}
      </div>
    </section>
  );
}

export default function AdminPipelines({ loaderData }: Route.ComponentProps) {
  const { language, asOf, checkedAt, available, pipelines, evidence, ledger, heartbeat } = loaderData;
  return <AdminPipelinesScreen language={language} asOf={asOf} checkedAt={checkedAt} available={available}
    pipelines={pipelines} evidence={evidence} ledger={ledger} heartbeat={heartbeat} />;
}
