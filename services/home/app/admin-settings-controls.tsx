import { useEffect, useId, useRef, useState } from 'react';
import { Form, Link, useFetcher } from 'react-router';
import { lockedTemplateCapability, templateMeetsOwnerRequirements } from '../../../src/admin/rbac-template-policy';
import type { WorkspaceCapabilityMatrix } from '../../../src/admin/rbac-templates.server';
import type { FeatureGatePlatformSettings, WorkspaceFeatureGateOverrides } from '../../../src/admin/settings';
import { workspaceCapabilities, workspaceRoles } from '../../../src/web/workspace-role-policy';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { NativeSelect } from '../components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table';
import { Textarea } from '../components/ui/textarea';
import type { ControlLoaderData } from './admin-settings-controls.server';
import {
  NotificationFields, PolicySnapshot, QualificationFields, QualificationScopePicker,
  policyCopy, policyFieldLabel, policyValue, qualificationCandidate,
} from './admin-settings-policy-fields';
import { featureKeys, featureRegistry, type Plan } from './gates';
import { GazetteQualificationEvidence, gazetteEvidenceHeadingId } from './gazette-qualification-evidence';
import type { action } from './routes/admin-settings';

type Language = 'en' | 'fr';
type Ready = Extract<ControlLoaderData, { state: 'ready' }>;
type Selected = Ready['selected'];
const plans = Object.keys(featureRegistry['workspace.core'].plans) as Plan[];

const copy = {
  en: {
    heading: 'Feature gates and access templates', platform: 'Platform gate policy', workspace: 'Workspace gate overrides',
    template: 'Global built-in role template', open: 'Open platform policy', viewWorkspace: 'Open workspace overrides',
    viewTemplate: 'Open role template', workspaceId: 'Exact workspace ID', role: 'Built-in role',
    viewGazetteEvidence: 'View Gazette Part II evidence (English source)',
    scope: 'Scope', version: 'Version', currentVersion: 'Current version', expected: 'Reviewed version', reason: 'Reason (required)',
    seed: 'Using bootstrap settings until a change is saved for this scope.', stored: 'Using saved settings for this scope.',
    platformHint: 'Platform defaults apply across workspaces. Workspace overrides can select a plan or replace feature overrides. Kill switches, disablement and quota checks come first; allowlists precede feature overrides and plan entitlements. Workspace permissions still apply.',
    workspaceHint: 'Only this workspace’s override document changes. Platform kill switches, disablement, quota and allowlists still apply. Inherited values do not replace platform policy.',
    templateHint: 'This template is the global fallback for this built-in role. Explicit workspace permissions and custom roles remain in place. Ownership is exclusive to the owner role. Owner read, member management and role management are locked on so owners can recover access. Staff cannot edit or restore a template for a role they hold.',
    ownerRepair: 'The current template lacks required owner safeguards. The draft restores them. Preview and apply the repair to make it effective.',
    unsafeVersion: 'Cannot restore: lacks required owner safeguards',
    plan: 'Plan', disabled: 'Disable access', quota: 'Quota exhausted', killAll: 'Kill all features',
    featurePolicies: 'Individual feature policies', kill: 'Kill switch', override: 'Feature override',
    allowlist: 'Allowlisted workspace IDs (one exact ID per line)', entitlement: 'Plan entitlement',
    inherit: 'Inherit', registry: 'Use registry default', allow: 'Allow', deny: 'Deny', yes: 'Yes', no: 'No', locked: 'Locked',
    preview: 'Preview changes', previewing: 'Preparing preview… No changes have been made.',
    review: 'Reviewed changes', before: 'Before', after: 'After', field: 'Setting',
    raw: 'These are configuration changes. They do not show every workspace or member’s effective access.',
    example: 'Read-only example for this workspace', exampleHint: 'Assumes workspace read permission, with no write or member-management permissions. Uses platform policy version',
    noExampleChange: 'No read-only feature decisions change in this example.',
    apply: 'Apply · Takes effect on the next request', applying: 'Applying…', noChange: 'No changes to apply. Nothing was written.',
    success: 'Change saved and audited. It takes effect on the next request.',
    unchanged: 'No change was needed. No audit entry was added.',
    conflict: 'The reviewed settings are no longer current. Review the latest values and preview again.',
    invalid: 'Check the exact scope, settings and reason. If the review is no longer valid, preview again. No changes were made.',
    forbidden: 'This change is blocked by access or owner safeguards. No changes were made.',
    'not-found': 'The exact workspace or audited version was not found. No changes were made.',
    unavailable: 'Settings could not be loaded or the outcome could not be confirmed. Reload to check the current version.',
    loading: 'Loading operational settings… No changes have been made.',
    audit: 'Exact-scope audit history', none: 'No changes recorded for this scope.', actor: 'Actor', changed: 'Changed',
    restored: 'Restored', rollback: 'Restore audited version · Creates a new audit entry', restoring: 'Restoring…',
    pickVersion: 'Earlier audited version (required)', choose: 'Choose a version', chooseRole: 'Choose a role',
    rollbackHeading: 'Restore a previous version',
    rollbackHint: 'Review the selected snapshot before restoring. Other scopes and earlier audit entries are preserved.',
  },
  fr: {
    heading: 'Fonctionnalités et modèles d’accès', platform: 'Politique de la plateforme', workspace: 'Exceptions de l’espace de travail',
    template: 'Modèle global de rôle intégré', open: 'Ouvrir la politique de la plateforme', viewWorkspace: 'Ouvrir les exceptions de l’espace',
    viewTemplate: 'Ouvrir le modèle de rôle', workspaceId: 'Identifiant exact de l’espace de travail', role: 'Rôle intégré',
    viewGazetteEvidence: 'Voir les preuves de la Gazette, Partie II (source anglaise)',
    scope: 'Portée', version: 'Version', currentVersion: 'Version actuelle', expected: 'Version examinée', reason: 'Motif (obligatoire)',
    seed: 'Les paramètres initiaux s’appliquent tant qu’aucun changement n’est enregistré pour cette portée.', stored: 'Les paramètres enregistrés s’appliquent à cette portée.',
    platformHint: 'Les valeurs par défaut s’appliquent à tous les espaces. Les exceptions peuvent choisir un forfait ou remplacer les exceptions de fonctionnalités. L’arrêt, la désactivation et le quota priment; les listes d’autorisation précèdent les exceptions et les droits du forfait. Les permissions de l’espace s’appliquent toujours.',
    workspaceHint: 'Seules les exceptions de cet espace changent. L’arrêt, la désactivation, le quota et les listes d’autorisation de la plateforme s’appliquent toujours. Les valeurs héritées ne remplacent pas la politique de la plateforme.',
    templateHint: 'Ce modèle est la valeur globale de repli pour ce rôle intégré. Les permissions explicites et les rôles personnalisés restent en place. La propriété est réservée au rôle de propriétaire. La lecture et la gestion des membres et des rôles restent activées pour permettre aux propriétaires de rétablir les accès. Le personnel ne peut pas modifier ni restaurer le modèle d’un rôle qui lui est attribué.',
    ownerRepair: 'Il manque des protections obligatoires au modèle actuel. Le brouillon les rétablit. Prévisualisez et appliquez la correction pour la rendre effective.',
    unsafeVersion: 'Restauration impossible : protections du propriétaire manquantes',
    plan: 'Forfait', disabled: 'Désactiver l’accès', quota: 'Quota épuisé', killAll: 'Arrêter toutes les fonctionnalités',
    featurePolicies: 'Politique par fonctionnalité', kill: 'Arrêt', override: 'Exception de fonctionnalité',
    allowlist: 'Espaces autorisés (un identifiant exact par ligne)', entitlement: 'Droit du forfait',
    inherit: 'Hériter', registry: 'Utiliser la valeur du registre', allow: 'Autoriser', deny: 'Refuser', yes: 'Oui', no: 'Non', locked: 'Verrouillé',
    preview: 'Prévisualiser les changements', previewing: 'Préparation de l’aperçu… Aucune modification n’a été effectuée.',
    review: 'Changements examinés', before: 'Avant', after: 'Après', field: 'Paramètre',
    raw: 'Cet aperçu présente les changements de configuration. Il ne montre pas l’accès effectif de chaque espace ou membre.',
    example: 'Exemple en lecture seule pour cet espace', exampleHint: 'Suppose une permission de lecture, sans droit d’écriture ni de gestion des membres. Version de la politique de la plateforme utilisée :',
    noExampleChange: 'Aucune décision de lecture seule ne change dans cet exemple.',
    apply: 'Appliquer · En vigueur à la prochaine requête', applying: 'Application…', noChange: 'Aucun changement à appliquer. Rien n’a été enregistré.',
    success: 'Changement enregistré dans l’historique. Il prend effet à la prochaine requête.',
    unchanged: 'Aucun changement requis. Aucune entrée d’historique ajoutée.',
    conflict: 'Les paramètres examinés ne sont plus à jour. Consultez les valeurs actuelles et prévisualisez de nouveau.',
    invalid: 'Vérifiez la portée exacte, les paramètres et le motif. Si l’aperçu n’est plus valide, prévisualisez de nouveau. Aucune modification n’a été effectuée.',
    forbidden: 'Les règles d’accès ou de protection du propriétaire bloquent ce changement. Aucune modification n’a été effectuée.',
    'not-found': 'Espace exact ou version historique introuvable. Aucune modification n’a été effectuée.',
    unavailable: 'Impossible de charger les paramètres ou de confirmer le résultat. Rechargez pour vérifier la version actuelle.',
    loading: 'Chargement des paramètres opérationnels… Aucune modification n’a été effectuée.',
    audit: 'Historique de cette portée exacte', none: 'Aucun changement enregistré pour cette portée.', actor: 'Auteur', changed: 'Modifié',
    restored: 'Restauré', rollback: 'Restaurer une version · Crée une entrée d’historique', restoring: 'Restauration…',
    pickVersion: 'Version historique antérieure (obligatoire)', choose: 'Choisir une version', chooseRole: 'Choisir un rôle',
    rollbackHeading: 'Restaurer une version antérieure',
    rollbackHint: 'Examinez la configuration choisie avant de la restaurer. Les autres portées et les entrées antérieures sont préservées.',
  },
};

type Text = typeof copy[Language];

function BooleanChoice({ label, value, onChange, fallback, positive, negative, locked }: {
  label: string; value: boolean | undefined; onChange: (value: boolean | undefined) => void;
  fallback?: string; positive: string; negative: string; locked?: boolean;
}) {
  const id = useId();
  return <div>
    <label htmlFor={id}>{label}</label>
    <NativeSelect id={id} size="touch" value={value === undefined ? '' : String(value)} disabled={locked}
      onChange={event => onChange(event.currentTarget.value === '' ? undefined : event.currentTarget.value === 'true')}>
      {fallback && <option value="">{fallback}</option>}
      <option value="true">{positive}</option>
      <option value="false">{negative}</option>
    </NativeSelect>
  </div>;
}

function PlanChoice({ value, onChange, t, inherits }: {
  value: Plan | undefined; onChange: (plan: Plan | undefined) => void; t: Text; inherits?: boolean;
}) {
  const id = useId();
  return <div>
    <label htmlFor={id}>{t.plan}</label>
    <NativeSelect id={id} value={value ?? ''} size="touch"
      onChange={event => onChange(plans.find(plan => plan === event.currentTarget.value))}>
      {inherits && <option value="">{t.inherit}</option>}
      {plans.map(plan => <option key={plan}>{plan}</option>)}
    </NativeSelect>
  </div>;
}

function toggleKey<T>(keys: T[], key: T, enabled: boolean | undefined) {
  return enabled ? [...new Set([...keys, key])] : keys.filter(value => value !== key);
}

function WorkspaceFields({ value, update, t }: {
  value: WorkspaceFeatureGateOverrides; update: (next: WorkspaceFeatureGateOverrides) => void; t: Text;
}) {
  return <>
    <PlanChoice value={value.plan} onChange={plan => update({ ...value, plan })} t={t} inherits />
    <BooleanChoice label={t.disabled} value={value.disabled} onChange={disabled => update({ ...value, disabled })}
      fallback={t.inherit} positive={t.yes} negative={t.no} />
    <BooleanChoice label={t.quota} value={value.quotaExhausted} onChange={quotaExhausted => update({ ...value, quotaExhausted })}
      fallback={t.inherit} positive={t.yes} negative={t.no} />
    <details>
      <summary>{t.featurePolicies}</summary>
      {featureKeys.map(key => <BooleanChoice key={key} label={featureRegistry[key].label} value={value.features?.[key]}
        fallback={t.inherit} positive={t.allow} negative={t.deny} onChange={allowed => {
          const features = { ...value.features, [key]: allowed };
          if (allowed === undefined) delete features[key];
          update({ ...value, features: Object.keys(features).length ? features : undefined });
        }} />)}
    </details>
  </>;
}

function PlatformFields({ value, update, t }: {
  value: FeatureGatePlatformSettings; update: (next: FeatureGatePlatformSettings) => void; t: Text;
}) {
  const prefix = useId();
  return <>
    <PlanChoice value={value.plan} onChange={plan => update({ ...value, plan: plan ?? value.plan })} t={t} />
    <BooleanChoice label={t.disabled} value={value.disabled} onChange={disabled => update({ ...value, disabled: disabled === true })}
      positive={t.yes} negative={t.no} />
    <BooleanChoice label={t.quota} value={value.quotaExhausted} onChange={quota => update({ ...value, quotaExhausted: quota === true })}
      positive={t.yes} negative={t.no} />
    <BooleanChoice label={t.killAll} value={value.killSwitch.includes('all')}
      onChange={enabled => update({ ...value, killSwitch: toggleKey(value.killSwitch, 'all', enabled) })}
      positive={t.yes} negative={t.no} />
    <details>
      <summary>{t.featurePolicies}</summary>
      {featureKeys.map(key => <details key={key}>
        <summary>{featureRegistry[key].label} · {key}</summary>
        <BooleanChoice label={t.kill} value={value.killSwitch.includes(key)}
          onChange={enabled => update({ ...value, killSwitch: toggleKey(value.killSwitch, key, enabled) })}
          positive={t.yes} negative={t.no} />
        <BooleanChoice label={t.override} value={value.overrides[key]} fallback={t.inherit} positive={t.allow} negative={t.deny}
          onChange={allowed => {
            const overrides = { ...value.overrides };
            if (allowed === undefined) delete overrides[key];
            else overrides[key] = allowed;
            update({ ...value, overrides });
          }} />
        <label htmlFor={`${prefix}-${key}`}>{t.allowlist}</label>
        <Textarea id={`${prefix}-${key}`} rows={2} value={value.allowlist[key]?.join('\n') ?? ''}
          onChange={event => {
            const allowlist = { ...value.allowlist };
            const ids = event.currentTarget.value;
            if (ids === '') delete allowlist[key];
            else allowlist[key] = ids.split('\n');
            update({ ...value, allowlist });
          }} />
        {plans.map(plan => <BooleanChoice key={plan} label={`${t.entitlement} · ${plan}`}
          value={value.planEntitlements[key]?.[plan]} fallback={t.registry} positive={t.allow} negative={t.deny}
          onChange={allowed => {
            const entitlements = { ...value.planEntitlements[key] };
            if (allowed === undefined) delete entitlements[plan];
            else entitlements[plan] = allowed;
            const planEntitlements = { ...value.planEntitlements };
            if (Object.keys(entitlements).length === 0) delete planEntitlements[key];
            else planEntitlements[key] = entitlements;
            update({ ...value, planEntitlements });
          }} />)}
      </details>)}
    </details>
  </>;
}

function CandidateFields({ draft, update, t, language }: {
  draft: Selected; update: (draft: Selected) => void; t: Text; language: Language;
}) {
  if (draft.control === 'platform-gate') return <PlatformFields value={draft.value}
    update={value => update({ ...draft, value })} t={t} />;
  if (draft.control === 'workspace-gate') return <WorkspaceFields value={draft.value}
    update={value => update({ ...draft, value })} t={t} />;
  if (draft.control === 'notifications') return <NotificationFields value={draft.value}
    update={value => update({ ...draft, value })} language={language} />;
  if (draft.control === 'qualification') return <QualificationFields value={draft.value}
    update={value => update({ ...draft, value })} language={language} />;
  return <fieldset>
    <legend>{t.template} · {draft.scopeId}</legend>
    {workspaceCapabilities.map(capability => {
      const required = lockedTemplateCapability(draft.scopeId, capability);
      return <BooleanChoice key={capability} label={required === undefined ? capability : `${capability} · ${t.locked}`}
        value={draft.value[capability]} locked={required !== undefined} positive={t.allow} negative={t.deny}
        onChange={value => update({ ...draft, value: { ...draft.value, [capability]: value === true } })} />;
    })}
  </fieldset>;
}

function draftFor(selected: Selected): Selected {
  if (selected.control !== 'template') return selected;
  const value = { ...selected.value };
  for (const capability of workspaceCapabilities) {
    value[capability] = lockedTemplateCapability(selected.scopeId, capability) ?? value[capability];
  }
  return { ...selected, value };
}

function ScopeFields({ selected }: { selected: Selected }) {
  return <>
    <input type="hidden" name="intent" value="runtime-control" />
    <input type="hidden" name="control" value={selected.control} />
    <input type="hidden" name="scopeId" value={selected.scopeId} />
    <input type="hidden" name="expectedVersion" value={selected.version} />
  </>;
}

function snapshot(value: unknown) {
  return JSON.stringify(value, null, 2) ?? '—';
}

function DiffTable({ diff, t, label, policyLanguage }: {
  diff: { field: string; from: unknown; to: unknown }[]; t: Text; label: string; policyLanguage?: Language;
}) {
  return <Table data-control-table aria-label={label}>
    <TableHeader><TableRow>
      <TableHead scope="col">{t.field}</TableHead><TableHead scope="col">{t.before}</TableHead><TableHead scope="col">{t.after}</TableHead>
    </TableRow></TableHeader>
    <TableBody>{diff.map(change => <TableRow key={change.field}>
      <TableHead scope="row">{policyLanguage ? policyFieldLabel(change.field, policyLanguage) : change.field}</TableHead>
      {[change.from, change.to].map((value, index) => <TableCell key={index} data-label={index === 0 ? t.before : t.after}>{policyLanguage
        ? <div className="whitespace-pre-wrap break-words">{policyValue(change.field, value, policyLanguage)}</div>
        : <pre className="whitespace-pre-wrap break-all">{snapshot(value)}</pre>}</TableCell>)}
    </TableRow>)}</TableBody>
  </Table>;
}

function ControlEditor({ view, language, navigating }: { view: Ready; language: Language; navigating: boolean }) {
  const t = copy[language];
  const p = policyCopy[language];
  const id = useId();
  const selected = view.selected;
  const fetcher = useFetcher<typeof action>();
  const [draft, setDraft] = useState(() => draftFor(selected));
  const [editedAfterPreview, setEditedAfterPreview] = useState(false);
  const [restoreSelection, setRestoreSelection] = useState('');
  const errorSummary = useRef<HTMLParagraphElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const successSummary = useRef<HTMLParagraphElement>(null);
  const canRestore = (value: unknown) => selected.control !== 'template'
    || templateMeetsOwnerRequirements(selected.scopeId, value as WorkspaceCapabilityMatrix);
  const restore = view.restore.find(choice => choice.selection === restoreSelection && canRestore(choice.value));
  const result = fetcher.data;
  const pending = fetcher.state !== 'idle';
  const operation = fetcher.formData?.get('operation');
  const matchesScope = result && 'control' in result && result.control === selected.control && result.scopeId === selected.scopeId;
  const preview = !navigating && !pending && !editedAfterPreview && matchesScope
    && result.state === 'control-previewed' && result.expectedVersion === selected.version ? result : null;
  const editingDraft = draft.version === selected.version ? draft : draftFor(selected);
  const policy = selected.control === 'notifications' || selected.control === 'qualification';
  const candidate = editingDraft.control === 'qualification' ? qualificationCandidate(editingDraft.value) : editingDraft.value;
  const needsRepair = selected.control === 'template' && !templateMeetsOwnerRequirements(selected.scopeId, selected.value);
  const error = result?.state === 'control-error' || result?.state === 'error' ? t[result.code]
    : matchesScope && result.state === 'control-conflict' ? t.conflict : null;
  const inputHint = result?.state === 'control-error' && result.code === 'invalid'
    ? selected.control === 'notifications' ? p.notificationInvalid
      : selected.control === 'qualification' ? p.qualificationInvalid : null
    : null;
  useEffect(() => {
    if (!pending && error) errorSummary.current?.focus();
  }, [pending, error]);
  useEffect(() => {
    if (pending) return;
    if (preview) previewHeading.current?.focus();
    else if (matchesScope && result?.state === 'control-success') successSummary.current?.focus();
  }, [pending, preview, matchesScope, result]);
  const scope = selected.control === 'platform-gate' ? t.platform
    : selected.control === 'workspace-gate'
      ? `${t.workspace} · ${selected.workspaceName ? `${selected.workspaceName} · ` : ''}${selected.scopeId}`
      : selected.control === 'template' ? `${t.template} · ${selected.scopeId}` : p[selected.control];
  const exactScope = selected.control === 'qualification'
    ? (['sourceId', 'jobId', 'partition', 'language'] as const).map(field => {
      const value = field === 'language' && selected.qualificationScope.language !== null
        ? p[selected.qualificationScope.language] : selected.qualificationScope[field];
      return `${p[field]}: ${value ?? p.empty}`;
    }).join(' · ') : scope;
  const policyHint = selected.control === 'platform-gate' ? t.platformHint
    : selected.control === 'workspace-gate' ? t.workspaceHint : selected.control === 'template' ? t.templateHint
      : selected.control === 'notifications' ? p.notificationsHint : p.qualificationHint;
  const displaySnapshot = (value: unknown) => policy && value && typeof value === 'object'
    ? <PolicySnapshot value={value} language={language} /> : <pre className="overflow-x-auto">{snapshot(value)}</pre>;

  return <section aria-labelledby={`${id}-title`} aria-busy={pending || navigating}>
    <h3 id={`${id}-title`}>{scope}</h3>
    <p className="break-words">{t.scope}: {exactScope} · {t.currentVersion}: {selected.version}</p>
    <p>{policyHint}</p>
    {selected.control === 'qualification' && <>
      <p>{p.configurationStatus}: {p[selected.value.configurationStatus]}</p>
      {!view.gazetteEvidence && <p>{p.evidenceGap}</p>}
      {selected.declaredCrons === null ? <p>{p.noRegistryJob}</p> : <>
        <p>{p.registryCron}: {selected.declaredCrons.length ? <code>{selected.declaredCrons.join(' · ')}</code> : p.noCron}</p>
        <p>{p.registryHint}</p>
      </>}
      {view.gazetteEvidence && <GazetteQualificationEvidence summary={view.gazetteEvidence} language={language} />}
    </>}
    {needsRepair && <p role="status">{t.ownerRepair}</p>}
    {'persisted' in selected && <p>{selected.persisted ? t.stored : t.seed}</p>}
    <details><summary>{t.before} · {t.version} {selected.version}</summary>
      {displaySnapshot(selected.value)}
    </details>

    <fetcher.Form method="post" className="workspace-form" aria-labelledby={`${id}-title`}
      onSubmit={() => setEditedAfterPreview(false)} onChange={() => setEditedAfterPreview(true)}>
      <ScopeFields selected={selected} />
      <input type="hidden" name="candidate" value={JSON.stringify(candidate)} />
      <fieldset disabled={navigating || pending}>
        <CandidateFields key={selected.version} draft={editingDraft} update={setDraft} t={t} language={language} />
        <label htmlFor={`${id}-reason`}>{t.reason}</label>
        <Input key={selected.version} id={`${id}-reason`} name="reason" required maxLength={500} size="touch" />
        <Button type="submit" name="operation" value="preview" size="touch" variant="outline">{t.preview}</Button>
      </fieldset>
    </fetcher.Form>

    {pending && <p role="status">{operation === 'preview' ? t.previewing : operation === 'rollback' ? t.restoring : t.applying}</p>}
    {!pending && error && <p ref={errorSummary} role="alert" tabIndex={-1}>{error}{inputHint && ` ${inputHint}`}</p>}
    {!pending && matchesScope && result.state === 'control-success' && <p role="status" ref={successSummary} tabIndex={-1}>{result.changed
      ? (policy ? p.success : t.success) : t.unchanged}</p>}
    {preview && <section aria-labelledby={`${id}-preview`}>
      <h4 id={`${id}-preview`} ref={previewHeading} tabIndex={-1}>{t.review}</h4>
      <p role="status" className="break-words">{t.review} · {t.scope}: {exactScope} · {t.expected}: {preview.expectedVersion} · {t.reason}: {preview.reason}</p>
      <p>{policy ? p.reviewed : t.raw}</p>
      {preview.diff.length > 0 ? <DiffTable diff={preview.diff} t={t} label={t.review}
        policyLanguage={policy ? language : undefined} /> : <p>{t.noChange}</p>}
      {preview.example && <div>
        <h5>{t.example}</h5>
        <p>{t.exampleHint} {preview.example.platformVersion}. {t.plan}: {preview.example.plan.from} → {preview.example.plan.to}.</p>
        {preview.example.diff.length > 0 ? <DiffTable diff={preview.example.diff} t={t} label={t.example} /> : <p>{t.noExampleChange}</p>}
      </div>}
      {preview.diff.length > 0 && <fetcher.Form method="post" aria-labelledby={`${id}-preview`}>
        <ScopeFields selected={selected} />
        <input type="hidden" name="candidate" value={JSON.stringify(preview.candidate)} />
        <input type="hidden" name="reason" value={preview.reason} />
        <input type="hidden" name="receipt" value={preview.receipt} />
        <input type="hidden" name="expiresAt" value={preview.expiresAt} />
        <Button type="submit" name="operation" value="apply" size="touch">{policy ? p.apply : t.apply}</Button>
      </fetcher.Form>}
    </section>}

    <div aria-labelledby={`${id}-audit`}>
      <h4 id={`${id}-audit`}>{t.audit}</h4>
      {selected.audit.length === 0 ? <p>{t.none}</p> : <ul>
        {selected.audit.map(entry => <li key={entry.id}>
          <details>
            <summary>{t.version} {entry.version} · {entry.action.endsWith('rolled-back') ? t.restored : t.changed} · {t.actor}: {entry.actorUserId} · {' '}
              <time dateTime={new Date(entry.createdAt).toISOString()}>{new Intl.DateTimeFormat(language, {
                dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
              }).format(entry.createdAt)} UTC</time> · {entry.reason}</summary>
            <p>{t.before}</p>{displaySnapshot(entry.before)}
            <p>{t.after}</p>{displaySnapshot(entry.after)}
          </details>
        </li>)}
      </ul>}
      {view.restore.length > 0 && <fetcher.Form method="post" className="workspace-form" aria-labelledby={`${id}-restore-heading`}>
        <h5 id={`${id}-restore-heading`}>{t.rollbackHeading}</h5>
        <p>{t.rollbackHint}</p>
        <ScopeFields selected={selected} />
        <fieldset disabled={pending || navigating}>
          <label htmlFor={`${id}-restore`}>{t.pickVersion}</label>
          <NativeSelect id={`${id}-restore`} name="auditSelection" size="touch" value={restore?.selection ?? ''} required
            onChange={event => setRestoreSelection(event.currentTarget.value)}>
            <option value="">{t.choose}</option>
            {view.restore.map(choice => {
              const restorable = canRestore(choice.value);
              return <option key={choice.selection} value={choice.selection} disabled={!restorable}>
                {t.version} {choice.version}{!restorable && ` · ${t.unsafeVersion}`}
              </option>;
            })}
          </NativeSelect>
          {restore && <div aria-live="polite">
            {policy && <><p>{t.before} · {t.version} {selected.version}</p>{displaySnapshot(selected.value)}</>}
            <p>{policy ? `${t.after} ·` : `${t.before} →`} {t.version} {restore.version}</p>
            {displaySnapshot(restore.value)}
          </div>}
          <label htmlFor={`${id}-restore-reason`}>{t.reason}</label>
          <Input id={`${id}-restore-reason`} name="reason" required maxLength={500} size="touch" />
          <Button type="submit" name="operation" value="rollback" variant="outline" size="touch">{t.rollback}</Button>
        </fieldset>
      </fetcher.Form>}
    </div>
  </section>;
}

export function AdminSettingsControls({ view, lane, language, navigating }: {
  view: ControlLoaderData; lane: string; language: Language; navigating: boolean;
}) {
  const t = copy[language];
  const p = policyCopy[language];
  const id = useId();
  const errorAlert = useRef<HTMLParagraphElement>(null);
  const viewError = view.state === 'error' ? view.code : null;
  useEffect(() => { if (viewError && !navigating) errorAlert.current?.focus(); }, [viewError, navigating]);
  const scope = view.state === 'ready' ? view.selected.control : view.state === 'error' ? view.requestedControl : null;
  const scopeId = view.state === 'ready' ? view.selected.scopeId : view.state === 'error' ? view.requestedId : null;
  const hidden = <>
    <input type="hidden" name="lane" value={lane} />
    {language === 'fr' && <input type="hidden" name="lang" value="fr" />}
  </>;
  const qualificationScope = view.state === 'ready' && view.selected.control === 'qualification'
    ? view.selected.qualificationScope : undefined;
  const evidenceScopeId = view.qualificationOptions?.gazetteEvidenceScopeId;
  const viewHasExactGazetteEvidence = view.state === 'ready' && view.gazetteEvidence !== undefined;
  return <section aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{t.heading}</h2>
    <Form method="get" aria-label={t.open}>
      {hidden}
      <input type="hidden" name="control" value="platform-gate" />
      <input type="hidden" name="scopeId" value="" />
      <Button type="submit" variant="outline" size="touch">{t.open}</Button>
    </Form>
    <Form method="get" className="workspace-form" aria-label={t.viewWorkspace}>
      {hidden}
      <input type="hidden" name="control" value="workspace-gate" />
      <label htmlFor={`${id}-workspace`}>{t.workspaceId}</label>
      <Input key={scope === 'workspace-gate' ? scopeId : null} id={`${id}-workspace`} name="scopeId"
        defaultValue={scope === 'workspace-gate' ? scopeId ?? '' : ''} required maxLength={200} size="touch" />
      <Button type="submit" variant="outline" size="touch">{t.viewWorkspace}</Button>
    </Form>
    <Form method="get" className="workspace-form" aria-label={t.viewTemplate}>
      {hidden}
      <input type="hidden" name="control" value="template" />
      <label htmlFor={`${id}-role`}>{t.role}</label>
      <NativeSelect key={scope === 'template' ? scopeId : null} id={`${id}-role`} name="scopeId"
        defaultValue={scope === 'template' ? scopeId ?? '' : ''} size="touch" required>
        <option value="">{t.chooseRole}</option>
        {workspaceRoles.map(role => <option key={role}>{role}</option>)}
      </NativeSelect>
      <Button type="submit" variant="outline" size="touch">{t.viewTemplate}</Button>
    </Form>
    <section aria-labelledby={`${id}-policy-title`}>
      <h3 id={`${id}-policy-title`}>{p.notifications} · {p.qualification}</h3>
      <Form method="get" aria-label={p.openNotifications}>
        {hidden}
        <input type="hidden" name="control" value="notifications" />
        <input type="hidden" name="scopeId" value="" />
        <Button type="submit" variant="outline" size="touch">{p.openNotifications}</Button>
      </Form>
      {evidenceScopeId && !viewHasExactGazetteEvidence && <p>
        <Link reloadDocument to={{
          search: new URLSearchParams({ lane, lang: language, control: 'qualification', scopeId: evidenceScopeId }).toString(),
          hash: gazetteEvidenceHeadingId,
        }}>{t.viewGazetteEvidence}</Link>
      </p>}
      <QualificationScopePicker key={qualificationScope ? scopeId : null} language={language} scope={qualificationScope}
        options={view.qualificationOptions} hidden={hidden} />
    </section>
    {navigating && <p role="status">{t.loading}</p>}
    {view.state === 'error' && <p role="alert" ref={errorAlert} tabIndex={-1}>{t[view.code]}{scope && ` ${t.scope}: ${scope} · ${scopeId ?? '—'}`}</p>}
    {view.state === 'ready' && <ControlEditor key={JSON.stringify([scope, scopeId])} view={view} language={language} navigating={navigating} />}
  </section>;
}
