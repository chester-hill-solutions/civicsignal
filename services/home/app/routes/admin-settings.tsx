import { useEffect, useId, useRef, useState } from 'react';
import {
  data,
  Form,
  useFetcher,
  useLoaderData,
  useNavigation,
  useRevalidator,
  type ActionFunctionArgs,
  type HeadersArgs,
  type LoaderFunctionArgs,
  type ShouldRevalidateFunctionArgs,
} from 'react-router';
import { briefShareDefaultsSchema, DEFAULT_RUNTIME_SETTINGS, sourceLaneSchema, validateRuntimeSettings } from '../../../../src/admin/settings';
import {
  createRuntimeSettings,
  RuntimeSettingsError,
  type SourceLane,
} from '../../../../src/admin/settings.server';
import { createAppAuth } from '../../../../src/web/auth.server';
import { Button } from '../../components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../components/ui/empty';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
import type { AppEnv } from '../env.server';
import { appEnv } from '../env.server';
import { useAppLanguage } from '../root';
import { AdminSettingsControls } from '../admin-settings-controls';
import {
  changeAdminSettingsControl, gazetteQualificationEvidenceReader, loadAdminSettingsControl, previewKey,
  type ControlActionData, type ControlLoaderData,
} from '../admin-settings-controls.server';
import { AdminWorkspaceCredentials, type CredentialLoaderData } from '../admin-workspace-credentials';
import '../pipeline-catalogue.css';
import type { Route } from './+types/admin-settings';
import {
  issueWorkspaceRetrievalCredential, listCredentialWorkspaces, readWorkspaceCredentialState,
  revokeWorkspaceRetrievalCredential, WorkspaceCredentialError,
} from '../../../../src/admin/workspace-credentials.server';

type Language = 'en' | 'fr';
type PreviewDiff = { laneId: string; field: string; from: unknown; to: unknown };
type SettingsService = ReturnType<typeof createRuntimeSettings>;
type ServiceAudit = Awaited<ReturnType<SettingsService['listAudit']>>[number];
type PublicAudit = Omit<ServiceAudit, 'before' | 'after'> & {
  before: SourceLane | null;
  after: SourceLane | null;
};

const briefDefaultsIdentity = { group: 'brief-sharing', scope: { type: 'platform' }, key: 'defaults' } as const;
type BriefDefaults = Awaited<ReturnType<typeof readBriefDefaults>>;

type LoaderData =
  | { state: 'ready'; language: Language; lanes: SourceLane[]; lane: SourceLane; defaultLane: SourceLane; version: number; audit: PublicAudit[]; briefDefaults: BriefDefaults | null; control: ControlLoaderData; credentials: CredentialLoaderData }
  | { state: 'empty' | 'unavailable'; language: Language };

type CredentialAction = 'issue' | 'revoke';
type ActionData =
  | { state: 'previewed'; laneId: string; candidate: SourceLane; expectedVersion: number; diff: PreviewDiff[] }
  | { state: 'brief-previewed'; lifetimeDays: 7 | 30; current: 7 | 30; expectedVersion: number; reason: string }
  | { state: 'credential-previewed'; action: CredentialAction; workspaceId: string; expectedVersion: number; reason: string; expiresAt: number; receipt: string }
  | { state: 'credential-success'; action: CredentialAction; outcome: 'credential.issued' | 'credential.replaced' | 'credential.revoked'; workspaceId: string; version: number; changed: true }
  | { state: 'credential-conflict' }
  | { state: 'credential-error'; code: 'invalid' | 'forbidden' | 'not-found' | 'unavailable' }
  | { state: 'success'; operation: 'apply' | 'rollback'; changed: boolean; version: number }
  | { state: 'conflict' }
  | { state: 'error'; code: 'invalid' | 'forbidden' | 'not-found' | 'unavailable' }
  | ControlActionData;

const copy = {
  en: {
    heading: 'Operational settings', laneHeading: 'Source-lane settings',
    intro: 'Set source-lane enablement, pause, cadence, grace and languages.',
    briefHeading: 'Brief sharing defaults', briefIntro: 'Default expiry for new brief links in workspaces without an override. Existing links keep their expiry.',
    briefLifetime: 'Default link expiry', days: 'days', briefInvalid: 'Select a link expiry or an audit version and provide a reason.',
    boundary: 'Cadence and grace are monitoring expectations; they do not change worker schedules. This page does not start or deploy pipelines.',
    lane: 'Source lane', viewLane: 'View lane',
    enabled: 'Enabled', paused: 'Paused', cadence: 'Expected cadence (minutes)', grace: 'Grace period (minutes)', languages: 'Languages',
    english: 'English', french: 'French', languageHint: 'Select at least one language.',
    reason: 'Reason for this change', reasonHint: 'Recorded with the actor and before/after values in the append-only audit history.',
    preview: 'Preview changes', previewing: 'Preparing preview…', apply: 'Apply settings', applying: 'Applying…',
    previewHeading: 'Effective preview', noChanges: 'No settings differ from the current effective values.',
    from: 'Current', to: 'Proposed', field: 'Setting',
    fields: { enabled: 'Enabled', paused: 'Paused', cadenceMinutes: 'Cadence', graceMinutes: 'Grace period', languages: 'Languages' },
    yes: 'Yes', no: 'No', minutes: 'min',
    saving: 'Saving settings…', saved: 'Settings saved and recorded in the audit history.', unchanged: 'No change was needed; no audit entry was added.',
    conflict: 'These settings changed since you loaded this page. The current values are shown; review them and preview again.',
    invalid: 'Check the cadence, grace period, languages and reason. Cadence must be at least 5 minutes; grace cannot be negative.',
    forbidden: 'You do not have permission to change these settings.',
    notFound: 'That source lane or audit version is no longer available. Reload the page.',
    unavailable: 'Settings are temporarily unavailable. No change was confirmed; try again.',
    loading: 'Loading source-lane settings…', empty: 'No source lanes are configured.',
    loadError: 'Source-lane settings could not be loaded. This does not indicate that a lane is monitored or healthy.',
    retry: 'Try again', retrying: 'Reloading…',
    auditHeading: 'Audit history', auditHint: 'Entries are append-only. Rollback adds a new audit entry and does not erase prior changes.',
    auditEmpty: 'No changes have been recorded for this lane.',
    actor: 'Actor', auditAction: 'Action', auditReason: 'Reason', version: 'Version', currentVersion: 'Current settings version', time: 'Time (UTC)', before: 'Before', after: 'After', rollback: 'Restore this version',
    actions: { 'setting.changed': 'Settings changed', 'setting.rolled-back': 'Settings rolled back' },
    rollbackReason: 'Reason for rollback', restoreDefault: 'Restore default values (version 1)',
    defaultVersion: 'Default values · version 1',
  },
  fr: {
    heading: 'Paramètres opérationnels', laneHeading: 'Paramètres des voies de source',
    intro: 'Réglez l’activation, la pause, la fréquence, le délai de grâce et les langues des voies de source.',
    briefHeading: 'Paramètres par défaut du partage de notes', briefIntro: 'Expiration par défaut des nouveaux liens dans les espaces sans exception. Les liens existants conservent leur échéance.',
    briefLifetime: 'Expiration par défaut des liens', days: 'jours', briefInvalid: 'Sélectionnez une échéance ou une version et fournissez un motif.',
    boundary: 'La fréquence et le délai de grâce sont des attentes de surveillance; ils ne changent pas les horaires des travailleurs. Cette page ne lance ni ne déploie de pipelines.',
    lane: 'Voie de source', viewLane: 'Afficher la voie',
    enabled: 'Activée', paused: 'En pause', cadence: 'Fréquence prévue (minutes)', grace: 'Délai de grâce (minutes)', languages: 'Langues',
    english: 'Anglais', french: 'Français', languageHint: 'Sélectionnez au moins une langue.',
    reason: 'Motif du changement', reasonHint: 'Consigné avec l’auteur et les valeurs avant/après dans l’historique inaltérable.',
    preview: 'Prévisualiser les changements', previewing: 'Préparation de l’aperçu…', apply: 'Appliquer les paramètres', applying: 'Application…',
    previewHeading: 'Aperçu effectif', noChanges: 'Aucun paramètre ne diffère des valeurs effectives actuelles.',
    from: 'Actuel', to: 'Proposé', field: 'Paramètre',
    fields: { enabled: 'Activée', paused: 'En pause', cadenceMinutes: 'Fréquence', graceMinutes: 'Délai de grâce', languages: 'Langues' },
    yes: 'Oui', no: 'Non', minutes: 'min',
    saving: 'Enregistrement des paramètres…', saved: 'Paramètres enregistrés et consignés dans l’historique.', unchanged: 'Aucun changement requis; aucune entrée de vérification ajoutée.',
    conflict: 'Ces paramètres ont changé depuis le chargement de la page. Les valeurs actuelles sont affichées; vérifiez-les et prévisualisez de nouveau.',
    invalid: 'Vérifiez la fréquence, le délai de grâce, les langues et le motif. La fréquence doit être d’au moins 5 minutes; le délai de grâce ne peut être négatif.',
    forbidden: 'Vous n’avez pas la permission de modifier ces paramètres.',
    notFound: 'Cette voie de source ou cette version de vérification n’est plus disponible. Rechargez la page.',
    unavailable: 'Les paramètres sont temporairement indisponibles. Aucun changement n’a été confirmé; réessayez.',
    loading: 'Chargement des paramètres des voies de source…', empty: 'Aucune voie de source configurée.',
    loadError: 'Impossible de charger les paramètres des voies de source. Cela ne signifie pas qu’une voie est surveillée ou en bon état.',
    retry: 'Réessayer', retrying: 'Rechargement…',
    auditHeading: 'Historique de vérification', auditHint: 'Les entrées sont inaltérables. Un retour arrière ajoute une nouvelle entrée sans effacer les changements antérieurs.',
    auditEmpty: 'Aucun changement consigné pour cette voie.',
    actor: 'Auteur', auditAction: 'Action', auditReason: 'Motif', version: 'Version', currentVersion: 'Version actuelle des paramètres', time: 'Heure (UTC)', before: 'Avant', after: 'Après', rollback: 'Restaurer cette version',
    actions: { 'setting.changed': 'Paramètres modifiés', 'setting.rolled-back': 'Paramètres restaurés' },
    rollbackReason: 'Motif du retour arrière', restoreDefault: 'Restaurer les valeurs par défaut (version 1)',
    defaultVersion: 'Valeurs par défaut · version 1',
  },
};

const auditTime = {
  en: new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }),
  fr: new Intl.DateTimeFormat('fr-CA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }),
};

function safeLane(value: unknown): SourceLane | null {
  const parsed = sourceLaneSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function publicAudit(row: ServiceAudit): PublicAudit {
  return { ...row, before: safeLane(row.before), after: safeLane(row.after) };
}

function languageFromUrl(url: URL): Language {
  return url.searchParams.get('lang') === 'fr' ? 'fr' : 'en';
}

function settingsDatabase(env: AppEnv) {
  if (!env.APP_AUTH_DB) throw new RuntimeSettingsError('unavailable');
  return env.APP_AUTH_DB;
}

function maximumVersion(audit: readonly Pick<ServiceAudit, 'version'>[]): number {
  return audit.reduce((latest, row) => Math.max(latest, row.version), 1);
}

async function latestVersion(settings: SettingsService, laneId: string): Promise<number> {
  return maximumVersion(await settings.listAudit({ key: laneId }));
}

async function readBriefDefaults(settings: SettingsService) {
  const [document, audit] = await Promise.all([
    settings.getDocument(briefDefaultsIdentity),
    settings.listDocumentAudit(briefDefaultsIdentity),
  ]);
  const history = audit.flatMap(entry => {
    const before = briefShareDefaultsSchema.safeParse(entry.before);
    const after = briefShareDefaultsSchema.safeParse(entry.after);
    return before.success && after.success ? [{
      id: entry.id, version: entry.version, actorUserId: entry.actorUserId, reason: entry.reason,
      action: entry.action, createdAt: entry.createdAt, before: before.data.lifetimeDays, after: after.data.lifetimeDays,
    }] : [];
  });
  return { lifetimeDays: document.value.lifetimeDays, version: document.version, history };
}

async function loadCredentialPanel(env: AppEnv, url: URL): Promise<CredentialLoaderData> {
  const available = Boolean(env.APP_AUTH_DB && env.API_AUTH_DB && env.VAULT_MASTER_KEY);
  const requested = url.searchParams.get('credentialWorkspace');
  try {
    const workspaces = await listCredentialWorkspaces(env);
    const selectedId = requested !== null && requested !== '' ? requested : workspaces[0]?.id ?? null;
    if (selectedId === null) return { available, workspaces, selectedId: null, status: null, error: null };
    const status = await readWorkspaceCredentialState(env, selectedId);
    return { available, workspaces, selectedId: status.workspaceId, status, error: null };
  } catch (error) {
    const code = error instanceof WorkspaceCredentialError ? error.code : 'unavailable';
    return { available, workspaces: [], selectedId: requested,
      status: null, error: code === 'not-found' ? 'not-found' : code === 'invalid' ? 'invalid' : 'unavailable' };
  }
}

export async function loader({ context, request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const env = context.get(appEnv);
  const { headers } = await createAppAuth(env).requireStaff(request, url);
  const language = languageFromUrl(url);

  try {
    const database = settingsDatabase(env);
    const settings = createRuntimeSettings(database);
    const validated = validateRuntimeSettings(await settings.getEffective());
    if (!validated.valid) return data<LoaderData>({ state: 'unavailable', language }, { status: 503, headers });
    const lanes = validated.settings.sourceLanes;
    if (!lanes.length) return data<LoaderData>({ state: 'empty', language }, { headers });

    const selected = lanes.find(lane => lane.id === url.searchParams.get('lane')) ?? lanes[0];
    const [auditRows, briefDefaults, control, credentials] = await Promise.all([
      settings.listAudit({ key: selected.id }),
      readBriefDefaults(settings).catch(() => null),
      loadAdminSettingsControl(database, settings, env, url.searchParams, context.get(gazetteQualificationEvidenceReader)),
      loadCredentialPanel(env, url),
    ]);
    const defaultLaneValue = DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(lane => lane.id === selected.id);
    const defaultLane = defaultLaneValue ? safeLane(defaultLaneValue) : null;
    if (!defaultLane) return data<LoaderData>({ state: 'unavailable', language }, { status: 503, headers });

    return data<LoaderData>({
      state: 'ready', language, lanes, lane: selected, defaultLane,
      version: maximumVersion(auditRows),
      audit: auditRows.map(publicAudit),
      briefDefaults,
      control,
      credentials,
    }, { headers });
  } catch (error) {
    const status = error instanceof RuntimeSettingsError ? error.status : 503;
    return data<LoaderData>({ state: 'unavailable', language }, { status, headers });
  }
}

function actionError(error: unknown, headers: Headers) {
  if (error instanceof RuntimeSettingsError) {
    if (error.code === 'stale-version' || error.code === 'conflict') {
      return data<ActionData>({ state: 'conflict' }, { status: error.status, headers });
    }
    return data<ActionData>({ state: 'error', code: error.code }, { status: error.status, headers });
  }
  return data<ActionData>({ state: 'error', code: 'unavailable' }, { status: 503, headers });
}

async function changeBriefDefaults(settings: SettingsService, actor: string, form: FormData, headers: Headers) {
  const expectedVersion = Number(form.get('expectedVersion'));
  const reason = form.get('reason');
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1
    || typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new RuntimeSettingsError('invalid');
  const operation = form.get('operation');
  if (operation === 'rollback') {
    const result = await settings.rollbackDocument(actor, briefDefaultsIdentity, {
      expectedVersion, reason, toVersion: Number(form.get('toVersion')),
    });
    return data<ActionData>({ state: 'success', operation, ...result }, { headers });
  }
  const candidate = briefShareDefaultsSchema.safeParse({ lifetimeDays: Number(form.get('lifetimeDays')) });
  if (!candidate.success) throw new RuntimeSettingsError('invalid');
  if (operation === 'apply') {
    const result = await settings.applyDocument(actor, briefDefaultsIdentity, candidate.data, { expectedVersion, reason });
    return data<ActionData>({ state: 'success', operation, ...result }, { headers });
  }
  if (operation !== 'preview') throw new RuntimeSettingsError('invalid');
  const preview = await settings.previewDocument(briefDefaultsIdentity, candidate.data);
  if (!preview.valid) throw new RuntimeSettingsError('invalid');
  if (preview.version !== expectedVersion) throw new RuntimeSettingsError('stale-version');
  return data<ActionData>({
    state: 'brief-previewed', expectedVersion, reason, lifetimeDays: preview.candidate.lifetimeDays, current: preview.current.lifetimeDays,
  }, { headers });
}

async function changeWorkspaceCredential(env: AppEnv, actor: string, form: FormData, headers: Headers) {
  try {
    const action = form.get('credentialAction');
    const workspaceId = form.get('workspaceId');
    const operation = form.get('operation');
    const expectedVersion = Number(form.get('expectedVersion'));
    const reason = form.get('reason');
    if ((action !== 'issue' && action !== 'revoke') || (operation !== 'preview' && operation !== 'apply')
      || typeof workspaceId !== 'string' || !workspaceId.trim() || workspaceId.length > 200
      || typeof reason !== 'string' || !reason.trim() || reason.length > 500
      || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      throw new WorkspaceCredentialError('invalid');
    }
    const trimmedReason = reason.trim();
    const encoder = new TextEncoder();
    const signedFields = (expiresAt: number) => encoder.encode(JSON.stringify({
      kind: 'workspace-credential', actor, workspaceId, action, expectedVersion, reason: trimmedReason, expiresAt,
    }));
    if (operation === 'preview') {
      const status = await readWorkspaceCredentialState(env, workspaceId);
      if (status.version !== expectedVersion) throw new WorkspaceCredentialError('stale-version');
      if (action === 'revoke' && status.status !== 'active') throw new WorkspaceCredentialError('not-found');
      const expiresAt = Date.now() + 15 * 60_000;
      const key = await previewKey(env);
      const receipt = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, signedFields(expiresAt)))));
      return data<ActionData>({
        state: 'credential-previewed', action, workspaceId, expectedVersion, reason: trimmedReason, expiresAt, receipt,
      }, { headers });
    }
    const receipt = form.get('receipt');
    const expiresAt = Number(form.get('expiresAt'));
    if (typeof receipt !== 'string' || !/^[A-Za-z0-9+/]{43}=$/u.test(receipt)
      || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) throw new WorkspaceCredentialError('invalid');
    const key = await previewKey(env);
    const signature = Uint8Array.from(atob(receipt), character => character.charCodeAt(0));
    if (!await crypto.subtle.verify('HMAC', key, signature, signedFields(expiresAt))) {
      throw new WorkspaceCredentialError('invalid');
    }
    const result = action === 'issue'
      ? await issueWorkspaceRetrievalCredential(env, actor, { workspaceId, reason: trimmedReason, expectedVersion })
      : await revokeWorkspaceRetrievalCredential(env, actor, { workspaceId, reason: trimmedReason, expectedVersion });
    const outcome = action === 'issue' ? result.action : 'credential.revoked';
    return data<ActionData>({
      state: 'credential-success', action, outcome, workspaceId, version: result.version, changed: true,
    }, { headers });
  } catch (error) {
    if (error instanceof WorkspaceCredentialError) {
      if (error.code === 'stale-version') return data<ActionData>({ state: 'credential-conflict' }, { status: 409, headers });
      return data<ActionData>({ state: 'credential-error', code: error.code }, { status: error.status, headers });
    }
    return data<ActionData>({ state: 'credential-error', code: 'unavailable' }, { status: 503, headers });
  }
}

export async function action({ context, request }: ActionFunctionArgs) {
  const url = new URL(request.url);
  const env = context.get(appEnv);
  const { user, headers } = await createAppAuth(env).requireStaff(request, url);
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  if (request.headers.get('Origin') !== url.origin) {
    return data<ActionData>({ state: 'error', code: 'forbidden' }, { status: 403, headers });
  }

  try {
    const database = settingsDatabase(env);
    const settings = createRuntimeSettings(database);
    const form = await request.formData();
    const intent = form.get('intent');
    if (intent === 'workspace-credentials') return await changeWorkspaceCredential(env, user.id, form, headers);
    if (intent === 'runtime-control') {
      const { result, status } = await changeAdminSettingsControl(database, settings, env, user.id, form);
      return data<ActionData>(result, { status, headers });
    }
    if (intent === 'brief-defaults') return await changeBriefDefaults(settings, user.id, form, headers);
    const laneId = form.get('laneId');
    if (typeof laneId !== 'string' || !laneId) throw new RuntimeSettingsError('invalid');

    if (intent === 'rollback') {
      if (!DEFAULT_RUNTIME_SETTINGS.sourceLanes.some(lane => lane.id === laneId)) {
        throw new RuntimeSettingsError('not-found');
      }
      const toVersion = Number(form.get('toVersion'));
      const expectedVersion = Number(form.get('expectedVersion'));
      const reason = form.get('reason');
      if (!Number.isInteger(expectedVersion) || expectedVersion < 1 || typeof reason !== 'string') {
        throw new RuntimeSettingsError('invalid');
      }
      const result = await settings.rollback(user.id, { key: laneId, toVersion, expectedVersion, reason });
      return data<ActionData>({ state: 'success', operation: 'rollback', ...result }, { headers });
    }

    if (intent !== 'preview' && intent !== 'apply') throw new RuntimeSettingsError('invalid');
    const effective = await settings.getEffective();
    const validated = validateRuntimeSettings(effective);
    if (!validated.valid) throw new RuntimeSettingsError('unavailable');
    const currentLane = validated.settings.sourceLanes.find(lane => lane.id === laneId);
    if (!currentLane) throw new RuntimeSettingsError('not-found');

    const expectedVersion = Number(form.get('expectedVersion'));
    const reason = form.get('reason');
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1 || typeof reason !== 'string') {
      throw new RuntimeSettingsError('invalid');
    }

    const candidate: SourceLane = {
      id: currentLane.id,
      enabled: form.get('enabled') === 'true',
      paused: form.get('paused') === 'true',
      cadenceMinutes: Number(form.get('cadenceMinutes')),
      graceMinutes: Number(form.get('graceMinutes')),
      languages: form.getAll('language').filter((value): value is string => typeof value === 'string') as SourceLane['languages'],
    };
    const patch = { sourceLanes: [candidate] };

    if (intent === 'preview') {
      if (await latestVersion(settings, laneId) !== expectedVersion) {
        return data<ActionData>({ state: 'conflict' }, { status: 409, headers });
      }
      const result = await settings.preview(patch);
      if (!result.valid) throw new RuntimeSettingsError('invalid');
      return data<ActionData>({
        state: 'previewed', laneId, candidate, expectedVersion, diff: result.diff,
      }, { headers });
    }

    // Revalidate the effective patch server-side immediately before apply;
    // service.apply then enforces the expected version atomically.
    const preview = await settings.preview(patch);
    if (!preview.valid) throw new RuntimeSettingsError('invalid');
    const result = await settings.apply(user.id, patch, { expectedVersion, reason });
    return data<ActionData>({ state: 'success', operation: 'apply', ...result }, { headers });
  } catch (error) {
    return actionError(error, headers);
  }
}

export function headers({ loaderHeaders, actionHeaders }: HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  const french = new URLSearchParams(location.search).get('lang') === 'fr';
  return [{ title: (french ? 'Paramètres opérationnels' : 'Operational settings') + ' · CivicSignal' }];
}

export function shouldRevalidate({ actionResult, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  const result = actionResult as ActionData | undefined;
  if (result?.state === 'control-conflict') return true;
  if (result?.state === 'credential-conflict') return true;
  if (result?.state === 'previewed' || result?.state === 'brief-previewed' || result?.state === 'error'
    || result?.state === 'control-previewed' || result?.state === 'control-error'
    || result?.state === 'credential-previewed' || result?.state === 'credential-error') return false;
  return defaultShouldRevalidate;
}

function fieldLabel(field: string, language: Language): string {
  const fields = copy[language].fields as Record<string, string>;
  return fields[field] ?? field;
}

function valueLabel(field: string, value: unknown, language: Language): string {
  const t = copy[language];
  if (field === 'enabled' || field === 'paused') return value === true ? t.yes : value === false ? t.no : '—';
  if (field === 'cadenceMinutes' || field === 'graceMinutes') return typeof value === 'number' ? `${value} ${t.minutes}` : '—';
  if (field === 'languages' && Array.isArray(value)) {
    return value.filter((languageValue): languageValue is Language => languageValue === 'en' || languageValue === 'fr')
      .map(languageValue => languageValue === 'en' ? t.english : t.french).join(', ') || '—';
  }
  return '—';
}

function sameLanguages(left: SourceLane['languages'], right: SourceLane['languages']): boolean {
  return left.length === right.length && left.every(language => right.includes(language));
}

function snapshotSummary(value: SourceLane | null, language: Language): string {
  if (!value) return '—';
  const t = copy[language];
  return [
    `${t.enabled}: ${valueLabel('enabled', value.enabled, language)}`,
    `${t.paused}: ${valueLabel('paused', value.paused, language)}`,
    `${t.cadence}: ${valueLabel('cadenceMinutes', value.cadenceMinutes, language)}`,
    `${t.grace}: ${valueLabel('graceMinutes', value.graceMinutes, language)}`,
    `${t.languages}: ${valueLabel('languages', value.languages, language)}`,
  ].join(' · ');
}

function actionMessage(result: ActionData | undefined, language: Language): { role: 'status' | 'alert'; text: string } | null {
  if (!result) return null;
  const t = copy[language];
  if (result.state === 'success') {
    return { role: 'status', text: result.changed ? t.saved : t.unchanged };
  }
  if (result.state === 'conflict') return { role: 'alert', text: t.conflict };
  if (result.state === 'error') {
    const text = result.code === 'not-found' ? t.notFound : t[result.code];
    return { role: 'alert', text };
  }
  return null;
}

function BriefDefaultsEditor({ settings, language }: { settings: BriefDefaults | null; language: Language }) {
  const t = copy[language];
  const ids = useId();
  const fetcher = useFetcher<typeof action>();
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const pending = fetcher.state !== 'idle';
  const result = fetcher.data;
  const message = result?.state === 'error' && result.code === 'invalid'
    ? { role: 'alert', text: t.briefInvalid }
    : actionMessage(result, language);
  const title = `${ids}-title`;
  useEffect(() => {
    if (fetcher.state !== 'idle' || !result) return;
    if (result.state === 'brief-previewed') previewHeading.current?.focus();
    else if (result.state === 'success' || result.state === 'conflict' || result.state === 'error') feedback.current?.focus();
  }, [fetcher.state, result]);

  return <section aria-labelledby={title}>
    <h2 id={title}>{t.briefHeading}</h2>
    <p>{t.briefIntro}</p>
    {settings ? <>
      <p>{t.currentVersion}: {settings.version}</p>
      <fetcher.Form key={settings.version} method="post" className="workspace-form" aria-labelledby={title}>
        <input type="hidden" name="intent" value="brief-defaults" />
        <input type="hidden" name="expectedVersion" value={settings.version} />
        <fieldset>
          <legend>{t.briefLifetime}</legend>
          {([7, 30] as const).map(days => <div key={days}>
            <input id={`${ids}-days-${days}`} type="radio" name="lifetimeDays" value={days}
              defaultChecked={days === settings.lifetimeDays} required />
            <label htmlFor={`${ids}-days-${days}`}>{days} {t.days}</label>
          </div>)}
        </fieldset>
        <label htmlFor={`${ids}-reason`}>{t.reason} <span aria-hidden="true">*</span></label>
        <Input id={`${ids}-reason`} name="reason" required maxLength={500} size="touch" />
        <Button type="submit" name="operation" value="preview" variant="outline" size="touch"
          pending={pending} pendingLabel={t.previewing}>{t.preview}</Button>
      </fetcher.Form>
      {result?.state === 'brief-previewed' && result.expectedVersion === settings.version &&
        <section aria-labelledby={`${ids}-preview`}>
          <h3 id={`${ids}-preview`} ref={previewHeading} tabIndex={-1}>{t.previewHeading}</h3>
          <p role="status">{result.current === result.lifetimeDays ? t.noChanges
            : `${result.current} ${t.days} → ${result.lifetimeDays} ${t.days} · ${t.reason}: ${result.reason}`}</p>
          {result.current !== result.lifetimeDays && <fetcher.Form method="post" aria-labelledby={`${ids}-preview`}>
            <input type="hidden" name="intent" value="brief-defaults" />
            <input type="hidden" name="expectedVersion" value={result.expectedVersion} />
            <input type="hidden" name="lifetimeDays" value={result.lifetimeDays} />
            <input type="hidden" name="reason" value={result.reason} />
            <Button type="submit" name="operation" value="apply" size="touch"
              pending={pending} pendingLabel={t.applying}>{t.apply}</Button>
          </fetcher.Form>}
        </section>}
      {message && <p role={message.role} className="workspace-notice" ref={feedback} tabIndex={-1}>{message.text}</p>}
      {settings.history.length > 0 && <details>
        <summary>{t.auditHeading}</summary>
        <ul>{settings.history.map(entry => <li key={entry.id}>
          {t.version} {entry.version} · {t.actions[entry.action]} · {entry.before} → {entry.after} {t.days} · {entry.actorUserId} · {' '}
          <time dateTime={new Date(entry.createdAt).toISOString()}>{auditTime[language].format(entry.createdAt)}</time> · {entry.reason}
        </li>)}</ul>
        {settings.version > 1 && <fetcher.Form method="post" className="workspace-form">
          <input type="hidden" name="intent" value="brief-defaults" />
          <input type="hidden" name="expectedVersion" value={settings.version} />
          <label htmlFor={`${ids}-restore`}>{t.version}</label>
          <NativeSelect id={`${ids}-restore`} name="toVersion" size="touch">
            <option value="1">{t.defaultVersion}</option>
            {settings.history.filter(entry => entry.version < settings.version).map(entry =>
              <option key={entry.id} value={entry.version}>{entry.version} · {entry.after} {t.days}</option>)}
          </NativeSelect>
          <label htmlFor={`${ids}-rollback`}>{t.rollbackReason} <span aria-hidden="true">*</span></label>
          <Input id={`${ids}-rollback`} name="reason" required maxLength={500} size="touch" />
          <Button type="submit" name="operation" value="rollback" variant="outline" size="touch"
            pending={pending} pendingLabel={t.saving}>{t.rollback}</Button>
        </fetcher.Form>}
      </details>}
    </> : <p role="alert">{t.unavailable}</p>}
  </section>;
}

export default function AdminSettings() {
  const loaderData = useLoaderData<typeof loader>();
  const language = useAppLanguage();
  const t = copy[language];
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const fetcher = useFetcher<typeof action>();
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const ids = useId();
  const fallbackLane = DEFAULT_RUNTIME_SETTINGS.sourceLanes.find(lane => lane.id === 'gazette.refresh')!;
  const [draft, setDraft] = useState<SourceLane>(loaderData.state === 'ready' ? loaderData.lane : fallbackLane);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (loaderData.state === 'ready') {
      setDraft(loaderData.lane);
      setReason('');
    }
  }, [loaderData]);
  const message = actionMessage(fetcher.data, language);
  useEffect(() => {
    if (fetcher.state !== 'idle' || !fetcher.data) return;
    if (fetcher.data.state === 'previewed') previewHeading.current?.focus();
    else if (fetcher.data.state === 'success' || fetcher.data.state === 'conflict' || fetcher.data.state === 'error') feedback.current?.focus();
  }, [fetcher.state, fetcher.data]);

  if (loaderData.state !== 'ready') {
    return <section aria-labelledby="admin-settings-title">
      <header className="page-head"><div><h1 id="admin-settings-title">{t.heading}</h1><p>{t.intro}</p></div></header>
      {loaderData.state === 'empty' ? <Empty><EmptyHeader><EmptyTitle>{t.empty}</EmptyTitle></EmptyHeader></Empty>
        : <div role="alert" className="workspace-notice">
            <p>{t.loadError}</p>
            <Button type="button" variant="outline" size="touch" pending={revalidator.state !== 'idle'}
              pendingLabel={t.retrying} onPress={() => revalidator.revalidate()}>{t.retry}</Button>
          </div>}
    </section>;
  }

  const { lane, lanes, defaultLane, version, audit } = loaderData;
  const laneId = lane.id;
  const previewResult = fetcher.data?.state === 'previewed' && fetcher.data.laneId === laneId
    && fetcher.data.expectedVersion === version ? fetcher.data : null;
  const previewMatches = Boolean(previewResult &&
    previewResult.candidate.enabled === draft.enabled && previewResult.candidate.paused === draft.paused &&
    previewResult.candidate.cadenceMinutes === draft.cadenceMinutes && previewResult.candidate.graceMinutes === draft.graceMinutes &&
    sameLanguages(previewResult.candidate.languages, draft.languages));
  const pending = fetcher.state !== 'idle';
  const auditEntries = audit.filter(entry => entry.after !== null);
  const priorVersions = auditEntries.filter(entry => entry.version < version);
  const needsDefaultRollback = version > 1 && snapshotSummary(lane, language) !== snapshotSummary(defaultLane, language);

  return <section aria-labelledby="admin-settings-title" aria-busy={navigation.state !== 'idle' || pending}>
    <header className="page-head">
      <div>
        <h1 id="admin-settings-title">{t.heading}</h1>
        <h2>{t.laneHeading}</h2>
        <p>{t.intro}</p>
        <p>{t.boundary}</p>
      </div>
    </header>

    {navigation.state !== 'idle' && <p role="status">{t.loading}</p>}
    <Form method="get" className="workspace-form" aria-label={t.viewLane}>
      {language === 'fr' && <input type="hidden" name="lang" value="fr" />}
      <label htmlFor={`${ids}-lane`}>{t.lane}</label>
      <NativeSelect id={`${ids}-lane`} name="lane" defaultValue={lane.id} size="touch">
        {lanes.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}
      </NativeSelect>
      <Button type="submit" variant="outline" size="touch">{t.viewLane}</Button>
    </Form>

    <section aria-labelledby={`${ids}-editor-title`}>
      <h2 id={`${ids}-editor-title`}>{lane.id}</h2>
      <p>{t.currentVersion}: {version}</p>
      <fetcher.Form method="post" className="workspace-form" aria-busy={pending}>
        <input type="hidden" name="laneId" value={lane.id} />
        <input type="hidden" name="expectedVersion" value={version} />

        <fieldset>
          <legend>{t.enabled} / {t.paused}</legend>
          <label htmlFor={`${ids}-enabled`}>
            <input id={`${ids}-enabled`} name="enabled" type="checkbox" value="true" checked={draft.enabled}
              onChange={event => setDraft(current => ({ ...current, enabled: event.currentTarget.checked }))} /> {t.enabled}
          </label>
          <label htmlFor={`${ids}-paused`}>
            <input id={`${ids}-paused`} name="paused" type="checkbox" value="true" checked={draft.paused}
              onChange={event => setDraft(current => ({ ...current, paused: event.currentTarget.checked }))} /> {t.paused}
          </label>
        </fieldset>

        <label htmlFor={`${ids}-cadence`}>{t.cadence}</label>
        <Input id={`${ids}-cadence`} name="cadenceMinutes" type="number" min={5} step={1} required size="touch"
          value={draft.cadenceMinutes} onChange={event => setDraft(current => ({ ...current, cadenceMinutes: Number(event.currentTarget.value) }))} />

        <label htmlFor={`${ids}-grace`}>{t.grace}</label>
        <Input id={`${ids}-grace`} name="graceMinutes" type="number" min={0} step={1} required size="touch"
          value={draft.graceMinutes} onChange={event => setDraft(current => ({ ...current, graceMinutes: Number(event.currentTarget.value) }))} />

        <fieldset aria-describedby={`${ids}-language-hint`}>
          <legend>{t.languages}</legend>
          <label htmlFor={`${ids}-english`}>
            <input id={`${ids}-english`} name="language" type="checkbox" value="en"
              checked={draft.languages.includes('en')}
              onChange={event => setDraft(current => ({ ...current,
                languages: event.currentTarget.checked
                  ? [...new Set([...current.languages, 'en' as const])]
                  : current.languages.filter(item => item !== 'en'),
              }))} /> {t.english}
          </label>
          <label htmlFor={`${ids}-french`}>
            <input id={`${ids}-french`} name="language" type="checkbox" value="fr"
              checked={draft.languages.includes('fr')}
              onChange={event => setDraft(current => ({ ...current,
                languages: event.currentTarget.checked
                  ? [...new Set([...current.languages, 'fr' as const])]
                  : current.languages.filter(item => item !== 'fr'),
              }))} /> {t.french}
          </label>
          <p id={`${ids}-language-hint`} className="muted">{t.languageHint}</p>
        </fieldset>

        <label htmlFor={`${ids}-reason`}>{t.reason} <span aria-hidden="true">*</span></label>
        <Input id={`${ids}-reason`} name="reason" required maxLength={500} size="touch"
          aria-describedby={`${ids}-reason-hint`} value={reason} onChange={event => setReason(event.currentTarget.value)} />
        <p className="muted" id={`${ids}-reason-hint`}>{t.reasonHint}</p>

        <div className="flex flex-wrap gap-3">
          <Button type="submit" name="intent" value="preview" variant="outline" size="touch"
            pending={pending} pendingLabel={t.previewing}>{t.preview}</Button>
          {previewMatches && previewResult && previewResult.diff.length > 0 &&
            <Button type="submit" name="intent" value="apply" size="touch" pending={pending} pendingLabel={t.applying}>
              {t.apply}
            </Button>}
        </div>
      </fetcher.Form>

      {previewResult && previewMatches && <section aria-labelledby={`${ids}-preview-title`}>
        <p role="status" className="sr-only">{t.previewHeading}</p>
        <h3 id={`${ids}-preview-title`} ref={previewHeading} tabIndex={-1}>{t.previewHeading}</h3>
        {previewResult.diff.length ? <Table aria-label={t.previewHeading}>
          <TableHeader><TableRow>
            <TableHead scope="col">{t.field}</TableHead><TableHead scope="col">{t.from}</TableHead><TableHead scope="col">{t.to}</TableHead>
          </TableRow></TableHeader>
          <TableBody>{previewResult.diff.map((change, index) => <TableRow key={`${change.laneId}-${change.field}-${index}`}>
            <TableHead scope="row">{fieldLabel(change.field, language)}</TableHead>
            <TableCell>{valueLabel(change.field, change.from, language)}</TableCell>
            <TableCell>{valueLabel(change.field, change.to, language)}</TableCell>
          </TableRow>)}</TableBody>
        </Table> : <p>{t.noChanges}</p>}
      </section>}

      {message && <p role={message.role} className="workspace-notice" ref={feedback} tabIndex={-1}>{message.text}</p>}
    </section>

    <section aria-labelledby={`${ids}-audit-title`}>
      <h2 id={`${ids}-audit-title`}>{t.auditHeading}</h2>
      <p className="muted">{t.auditHint}</p>
      {audit.length ? <Table data-control-table aria-label={t.auditHeading}>
        <TableHeader><TableRow>
          <TableHead scope="col">{t.version}</TableHead><TableHead scope="col">{t.actor}</TableHead><TableHead scope="col">{t.auditAction}</TableHead>
          <TableHead scope="col">{t.auditReason}</TableHead><TableHead scope="col">{t.time}</TableHead>
          <TableHead scope="col">{t.before} → {t.after}</TableHead><TableHead scope="col">{t.rollback}</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {audit.map(entry => <TableRow key={entry.id}>
            <TableHead scope="row">{entry.version}</TableHead>
            <TableCell data-label={t.actor}>{entry.actorUserId}</TableCell>
            <TableCell data-label={t.auditAction}>{t.actions[entry.action]}</TableCell>
            <TableCell data-label={t.auditReason}>{entry.reason}</TableCell>
            <TableCell data-label={t.time}><time dateTime={new Date(entry.createdAt).toISOString()}>{auditTime[language].format(new Date(entry.createdAt))}</time></TableCell>
            <TableCell data-label={`${t.before} → ${t.after}`}>{snapshotSummary(entry.before, language)} → {snapshotSummary(entry.after, language)}</TableCell>
            <TableCell data-label={t.rollback}>{entry.version < version && entry.after !== null && <fetcher.Form method="post" className="workspace-form">
              <input type="hidden" name="intent" value="rollback" />
              <input type="hidden" name="laneId" value={lane.id} />
              <input type="hidden" name="toVersion" value={entry.version} />
              <input type="hidden" name="expectedVersion" value={version} />
              <label htmlFor={`${ids}-rollback-${entry.id}`}>{t.rollbackReason}</label>
              <Input id={`${ids}-rollback-${entry.id}`} name="reason" required maxLength={500} size="touch" />
              <Button type="submit" variant="outline" size="touch" pending={pending} pendingLabel={t.saving}>{t.rollback}</Button>
            </fetcher.Form>}</TableCell>
          </TableRow>)}
          {needsDefaultRollback && <TableRow>
            <TableHead scope="row">{t.defaultVersion}</TableHead>
            <TableCell data-label={t.actor}>—</TableCell><TableCell data-label={t.auditAction}>—</TableCell>
            <TableCell data-label={t.auditReason}>—</TableCell><TableCell data-label={t.time}>—</TableCell>
            <TableCell data-label={`${t.before} → ${t.after}`}>{snapshotSummary(defaultLane, language)}</TableCell>
            <TableCell data-label={t.rollback}><fetcher.Form method="post" className="workspace-form">
              <input type="hidden" name="intent" value="rollback" />
              <input type="hidden" name="laneId" value={lane.id} />
              <input type="hidden" name="toVersion" value="1" />
              <input type="hidden" name="expectedVersion" value={version} />
              <label htmlFor={`${ids}-rollback-default`}>{t.rollbackReason}</label>
              <Input id={`${ids}-rollback-default`} name="reason" required maxLength={500} size="touch" />
              <Button type="submit" variant="outline" size="touch" pending={pending} pendingLabel={t.saving}>{t.restoreDefault}</Button>
            </fetcher.Form></TableCell>
          </TableRow>}
        </TableBody>
      </Table> : <p>{t.auditEmpty}</p>}
    </section>
    <BriefDefaultsEditor settings={loaderData.briefDefaults} language={language} />
    <AdminSettingsControls view={loaderData.control} lane={laneId} language={language} navigating={navigation.state !== 'idle'} />
    <AdminWorkspaceCredentials key={loaderData.credentials.selectedId ?? 'none'} data={loaderData.credentials}
      lane={laneId} language={language} navigating={navigation.state !== 'idle'} />
  </section>;
}
