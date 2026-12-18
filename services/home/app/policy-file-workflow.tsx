import { useId, type ReactNode } from 'react';
import { useFetcher, type FetcherWithComponents } from 'react-router';
import type {
  PolicyEventWorkflowState,
  PolicyWorkflowHistoryEntry,
  PolicyWorkflowMember,
  PolicyWorkflowPerson,
} from '../../../src/web/policy-file-workflow.server';
import { StatusBadge } from '../components/ui/status-badge';
import { formatDate, formatDateTime } from './policy-file-feed-copy';
import type { PolicyWorkflowActionResult } from './policy-file-workflow-actions.server';

export type WorkflowLanguage = 'en' | 'fr';

export const workflowCopy = {
  en: {
    heading: 'Shared assignment and resolution',
    boundary: 'Shared with members who can read this file. Separate from your personal unread state.',
    unavailable: 'Shared assignment is temporarily unavailable.',
    owner: 'Owner',
    backup: 'Backup',
    dueDate: 'Due date',
    noDueDate: 'No due date',
    noBackup: 'No backup',
    status: 'Status',
    statusOpen: 'Open',
    statusResolved: 'Resolved',
    unassigned: 'Unassigned',
    formerMember: 'Former member — no longer has access',
    outcome: 'Resolution outcome',
    resolvedBy: 'Resolved by',
    resolvedAt: 'Resolved at',
    historyHeading: 'Shared workflow history',
    historyEmpty: 'No shared workflow changes are recorded yet.',
    historyTruncated: 'Older shared workflow changes are not shown.',
    historyActions: { assign: 'Assigned', resolve: 'Resolved', reopen: 'Reopened' },
    historyActor: (name: string) => 'by ' + name,
    assignSummary: 'Assign owner and due date',
    assignFormLabel: (context: string) => 'Assign owner for ' + context,
    ownerField: 'Owner (required)',
    ownerPlaceholder: 'Choose an owner',
    backupField: 'Backup (optional)',
    backupNone: 'No backup',
    dueField: 'Due date (optional)',
    dueHint: 'Leave empty if no due date is set. A due date is set by your team only; it is not a legal deadline.',
    assignSubmit: 'Save assignment',
    noAssignableMembers: 'No eligible member can be assigned in this workspace.',
    resolveSummary: 'Resolve event',
    resolveFormLabel: (context: string) => 'Resolve event ' + context,
    outcomeField: 'Resolution outcome (required)',
    outcomeHint: 'Describe the outcome or reason. No more than 1000 characters. This does not change the event text or anyone’s unread state.',
    resolveSubmit: 'Mark resolved',
    reopenSummary: 'Reopen event',
    reopenFormLabel: (context: string) => 'Reopen event ' + context,
    reopenHint: 'Reopening keeps earlier resolutions in the shared history. It does not change the event text or anyone’s unread state.',
    reopenSubmit: 'Reopen event',
    saving: 'Saving shared workflow change…',
    saved: 'Shared workflow updated.',
    invalid: 'Couldn’t save this shared workflow change. Check the required fields and try again.',
    forbidden: 'Your role can view this file but can’t change shared assignment.',
    unavailableAction: 'Shared workflow is temporarily unavailable. Try again later.',
  },
  fr: {
    heading: 'Attribution et résolution partagées',
    boundary: 'Partagé avec les membres qui peuvent consulter ce dossier. Distinct de votre état non lu personnel.',
    unavailable: 'L’attribution partagée est temporairement indisponible.',
    owner: 'Responsable',
    backup: 'Suppléant',
    dueDate: 'Échéance',
    noDueDate: 'Aucune échéance',
    noBackup: 'Aucun suppléant',
    status: 'Statut',
    statusOpen: 'Ouvert',
    statusResolved: 'Résolu',
    unassigned: 'Non attribué',
    formerMember: 'Ancien membre — n’a plus accès',
    outcome: 'Résultat de la résolution',
    resolvedBy: 'Résolu par',
    resolvedAt: 'Résolu le',
    historyHeading: 'Historique partagé du flux',
    historyEmpty: 'Aucune modification partagée du flux n’est enregistrée pour le moment.',
    historyTruncated: 'Les modifications partagées antérieures ne sont pas affichées.',
    historyActions: { assign: 'Attribué', resolve: 'Résolu', reopen: 'Rouvert' },
    historyActor: (name: string) => 'par ' + name,
    assignSummary: 'Attribuer un responsable et une échéance',
    assignFormLabel: (context: string) => 'Attribuer un responsable pour ' + context,
    ownerField: 'Responsable (obligatoire)',
    ownerPlaceholder: 'Choisir un responsable',
    backupField: 'Suppléant (optionnel)',
    backupNone: 'Aucun suppléant',
    dueField: 'Échéance (optionnelle)',
    dueHint: 'Laissez vide si aucune échéance n’est fixée. Une échéance est fixée par votre équipe seulement; ce n’est pas un délai juridique.',
    assignSubmit: 'Enregistrer l’attribution',
    noAssignableMembers: 'Aucun membre admissible ne peut être attribué dans cet espace de travail.',
    resolveSummary: 'Résoudre l’événement',
    resolveFormLabel: (context: string) => 'Résoudre l’événement ' + context,
    outcomeField: 'Résultat de la résolution (obligatoire)',
    outcomeHint: 'Décrivez le résultat ou le motif. Maximum 1000 caractères. Cela ne modifie pas le texte de l’événement ni l’état non lu de qui que ce soit.',
    resolveSubmit: 'Marquer comme résolu',
    reopenSummary: 'Rouvrir l’événement',
    reopenFormLabel: (context: string) => 'Rouvrir l’événement ' + context,
    reopenHint: 'La réouverture conserve les résolutions antérieures dans l’historique partagé. Cela ne modifie pas le texte de l’événement ni l’état non lu de qui que ce soit.',
    reopenSubmit: 'Rouvrir l’événement',
    saving: 'Enregistrement de la modification partagée…',
    saved: 'Flux partagé mis à jour.',
    invalid: 'Impossible d’enregistrer cette modification partagée du flux. Vérifiez les champs obligatoires et réessayez.',
    forbidden: 'Votre rôle permet de consulter ce dossier, mais pas de modifier l’attribution partagée.',
    unavailableAction: 'Le flux partagé est temporairement indisponible. Réessayez plus tard.',
  },
} as const;

type WorkflowText = (typeof workflowCopy)[WorkflowLanguage];
type WorkflowFetcher = FetcherWithComponents<PolicyWorkflowActionResult>;

export type PolicyFileWorkflowProps = {
  language: WorkflowLanguage;
  available: boolean;
  state: PolicyEventWorkflowState | null;
  fileId: string;
  eventId: string;
  position: number;
  eventLabel: string;
  canWrite: boolean;
  assignableMembers: readonly PolicyWorkflowMember[];
  destination: string;
};

function personLabel(person: PolicyWorkflowPerson, t: WorkflowText) {
  return person.eligible ? person.name : person.name + ' · ' + t.formerMember;
}

function sortedHistory(state: PolicyEventWorkflowState | null): PolicyWorkflowHistoryEntry[] {
  if (!state) return [];
  return [...state.history].sort((left, right) => right.sequence - left.sequence);
}

function historyEntryDetails(entry: PolicyWorkflowHistoryEntry, t: WorkflowText, language: WorkflowLanguage) {
  const parts: string[] = [];
  if (entry.assignee) parts.push(t.owner + ': ' + personLabel(entry.assignee, t));
  if (entry.backup) parts.push(t.backup + ': ' + personLabel(entry.backup, t));
  if (entry.dueDate) parts.push(t.dueDate + ': ' + formatDate(entry.dueDate, language));
  if (entry.outcome) parts.push(t.outcome + ': ' + entry.outcome);
  return parts;
}

function WorkflowHiddenFields({ intent, fileId, eventId, position }: {
  intent: string; fileId: string; eventId: string; position: number;
}) {
  return <>
    <input type="hidden" name="intent" value={intent} />
    <input type="hidden" name="fileId" value={fileId} />
    <input type="hidden" name="eventId" value={eventId} />
    <input type="hidden" name="position" value={String(position)} />
  </>;
}

function WorkflowSummary({ state, status, owner, backup, language, t }: {
  state: PolicyEventWorkflowState | null;
  status: 'open' | 'resolved';
  owner: PolicyWorkflowPerson | null;
  backup: PolicyWorkflowPerson | null;
  language: WorkflowLanguage;
  t: WorkflowText;
}) {
  return <dl className="policy-workflow-summary">
    <div>
      <dt>{t.owner}</dt>
      <dd>{owner ? personLabel(owner, t) : t.unassigned}</dd>
    </div>
    <div>
      <dt>{t.backup}</dt>
      <dd>{backup ? personLabel(backup, t) : t.noBackup}</dd>
    </div>
    <div>
      <dt>{t.dueDate}</dt>
      <dd>{state?.dueDate ? <time dateTime={state.dueDate}>{formatDate(state.dueDate, language)}</time> : t.noDueDate}</dd>
    </div>
    <div>
      <dt>{t.status}</dt>
      <dd><StatusBadge tone={status === 'resolved' ? 'ok' : 'warn'}>
        {status === 'resolved' ? t.statusResolved : t.statusOpen}
      </StatusBadge></dd>
    </div>
  </dl>;
}

function WorkflowResolution({ resolved, language, t }: {
  resolved: NonNullable<PolicyEventWorkflowState['resolved']>;
  language: WorkflowLanguage;
  t: WorkflowText;
}) {
  return <div className="policy-workflow-resolution">
    <p><strong>{t.outcome}:</strong> <span>{resolved.outcome}</span></p>
    <p>
      {t.resolvedBy} {resolved.actor.name}{' · '}{t.resolvedAt}{' '}
      <time dateTime={resolved.createdAt}>{formatDateTime(resolved.createdAt, language)}</time>
    </p>
  </div>;
}

function WorkflowHistory({ history, truncated, language, t }: {
  history: readonly PolicyWorkflowHistoryEntry[];
  truncated: boolean;
  language: WorkflowLanguage;
  t: WorkflowText;
}) {
  return <div className="policy-workflow-history">
    <p className="policy-workflow-subheading">{t.historyHeading}</p>
    <ol className="policy-workflow-history-list" role="list">
      {history.map(entry => {
        const details = historyEntryDetails(entry, t, language);
        return <li key={entry.sequence}>
          <p>
            <strong>{t.historyActions[entry.action]}</strong>{' · '}
            {t.historyActor(entry.actor.name)}{' · '}
            <time dateTime={entry.createdAt}>{formatDateTime(entry.createdAt, language)}</time>
          </p>
          {details.length > 0 && <p className="policy-workflow-history-detail">{details.join(' · ')}</p>}
        </li>;
      })}
    </ol>
    {truncated && <p className="policy-workflow-history-note">{t.historyTruncated}</p>}
  </div>;
}

function WorkflowAssignForm({ fetcher, submitting, destination, fileId, eventId, position, eventLabel,
  state, members, t }: {
  fetcher: WorkflowFetcher; submitting: boolean; destination: string; fileId: string; eventId: string;
  position: number; eventLabel: string; state: PolicyEventWorkflowState | null;
  members: readonly PolicyWorkflowMember[]; t: WorkflowText;
}) {
  const id = useId();
  const currentAssignee = state?.assignee?.eligible ? state.assignee.userId : '';
  const currentBackup = state?.backup?.eligible ? state.backup.userId : '';
  return <fetcher.Form method="post" action={destination} className="policy-workflow-form" aria-label={t.assignFormLabel(eventLabel)}>
    <WorkflowHiddenFields intent="assign-event" fileId={fileId} eventId={eventId} position={position} />
    {members.length === 0 && <p className="policy-workflow-note">{t.noAssignableMembers}</p>}
    <div className="policy-workflow-field">
      <label htmlFor={id + '-assignee'}>{t.ownerField}</label>
      <select id={id + '-assignee'} name="assigneeUserId" required defaultValue={currentAssignee} disabled={submitting}>
        <option value="" disabled>{t.ownerPlaceholder}</option>
        {members.map(member => <option key={member.userId} value={member.userId}>{member.name}</option>)}
      </select>
    </div>
    <div className="policy-workflow-field">
      <label htmlFor={id + '-backup'}>{t.backupField}</label>
      <select id={id + '-backup'} name="backupUserId" defaultValue={currentBackup} disabled={submitting}>
        <option value="">{t.backupNone}</option>
        {members.map(member => <option key={member.userId} value={member.userId}>{member.name}</option>)}
      </select>
    </div>
    <div className="policy-workflow-field">
      <label htmlFor={id + '-due'}>{t.dueField}</label>
      <input id={id + '-due'} name="dueDate" type="date" defaultValue={state?.dueDate ?? ''}
        disabled={submitting} aria-describedby={id + '-due-hint'} />
      <p id={id + '-due-hint'} className="policy-workflow-hint">{t.dueHint}</p>
    </div>
    <button type="submit" className="policy-workflow-button" disabled={submitting}>
      {submitting ? t.saving : t.assignSubmit}
    </button>
  </fetcher.Form>;
}

function WorkflowResolveForm({ fetcher, submitting, destination, fileId, eventId, position, eventLabel, t }: {
  fetcher: WorkflowFetcher; submitting: boolean; destination: string; fileId: string; eventId: string;
  position: number; eventLabel: string; t: WorkflowText;
}) {
  const id = useId();
  return <fetcher.Form method="post" action={destination} className="policy-workflow-form" aria-label={t.resolveFormLabel(eventLabel)}>
    <WorkflowHiddenFields intent="resolve-event" fileId={fileId} eventId={eventId} position={position} />
    <div className="policy-workflow-field">
      <label htmlFor={id + '-outcome'}>{t.outcomeField}</label>
      <textarea id={id + '-outcome'} name="outcome" required maxLength={1000} rows={3}
        disabled={submitting} aria-describedby={id + '-outcome-hint'} />
      <p id={id + '-outcome-hint'} className="policy-workflow-hint">{t.outcomeHint}</p>
    </div>
    <button type="submit" className="policy-workflow-button" disabled={submitting}>
      {submitting ? t.saving : t.resolveSubmit}
    </button>
  </fetcher.Form>;
}

function WorkflowReopenForm({ fetcher, submitting, destination, fileId, eventId, position, eventLabel, t }: {
  fetcher: WorkflowFetcher; submitting: boolean; destination: string; fileId: string; eventId: string;
  position: number; eventLabel: string; t: WorkflowText;
}) {
  return <fetcher.Form method="post" action={destination} className="policy-workflow-form" aria-label={t.reopenFormLabel(eventLabel)}>
    <WorkflowHiddenFields intent="reopen-event" fileId={fileId} eventId={eventId} position={position} />
    <p className="policy-workflow-hint">{t.reopenHint}</p>
    <button type="submit" className="policy-workflow-button" disabled={submitting}>
      {submitting ? t.saving : t.reopenSubmit}
    </button>
  </fetcher.Form>;
}

function workflowAnnouncement(submitting: boolean, result: PolicyWorkflowActionResult | undefined, t: WorkflowText): ReactNode {
  if (submitting) return <p className="policy-workflow-status" role="status" aria-live="polite">{t.saving}</p>;
  if (!result) return null;
  if (result.state === 'saved') return <p className="policy-workflow-status" role="status">{t.saved}</p>;
  const message = result.state === 'invalid' ? t.invalid : result.state === 'forbidden' ? t.forbidden : t.unavailableAction;
  return <p className="policy-workflow-error" role="alert">{message}</p>;
}

/**
 * Shared reader/editor workflow block for an event in either the workspace
 * inbox or durable file history. Read state is rendered by the caller and is
 * never mutated here; assignment/resolution posts only structural fields.
 */
export function PolicyFileWorkflow({ language, available, state, fileId, eventId, position,
  eventLabel, canWrite, assignableMembers, destination }: PolicyFileWorkflowProps) {
  const t = workflowCopy[language];
  const fetcher = useFetcher<PolicyWorkflowActionResult>();
  const submitting = fetcher.state !== 'idle';
  const result = fetcher.data;
  if (!available) {
    return <section className="policy-workflow" aria-label={t.heading + ': ' + eventLabel}>
      <p className="policy-workflow-heading">{t.heading}</p>
      <p className="policy-workflow-unavailable-note">{t.unavailable}</p>
    </section>;
  }

  const status = state?.status ?? 'open';
  const owner = state?.assignee ?? null;
  const backup = state?.backup ?? null;
  const history = sortedHistory(state);
  return <section className="policy-workflow" aria-label={t.heading + ': ' + eventLabel}>
    <p className="policy-workflow-heading">{t.heading}</p>
    <p className="policy-workflow-boundary">{t.boundary}</p>
    <WorkflowSummary state={state} status={status} owner={owner} backup={backup} language={language} t={t} />
    {status === 'resolved' && state?.resolved
      && <WorkflowResolution resolved={state.resolved} language={language} t={t} />}
    {history.length > 0 && <WorkflowHistory history={history} truncated={state?.historyTruncated ?? false}
      language={language} t={t} />}
    {canWrite && (status === 'resolved'
      ? <details className="policy-workflow-controls">
        <summary>{t.reopenSummary} — {eventLabel}</summary>
        <WorkflowReopenForm fetcher={fetcher} submitting={submitting} destination={destination}
          fileId={fileId} eventId={eventId} position={position} eventLabel={eventLabel} t={t} />
      </details>
      : <>
        <details className="policy-workflow-controls">
          <summary>{t.assignSummary} — {eventLabel}</summary>
          <WorkflowAssignForm fetcher={fetcher} submitting={submitting} destination={destination}
            fileId={fileId} eventId={eventId} position={position} eventLabel={eventLabel}
            state={state} members={assignableMembers} t={t} />
        </details>
        <details className="policy-workflow-controls">
          <summary>{t.resolveSummary} — {eventLabel}</summary>
          <WorkflowResolveForm fetcher={fetcher} submitting={submitting} destination={destination}
            fileId={fileId} eventId={eventId} position={position} eventLabel={eventLabel} t={t} />
        </details>
      </>)}
    {workflowAnnouncement(submitting, result, t)}
  </section>;
}
