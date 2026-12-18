import { useId } from 'react';
import { Form } from 'react-router';
import {
  notificationEventClasses, UNCONFIGURED_QUALIFICATION_EXPECTATION,
  type Language, type NotificationPolicy, type QualificationExpectation, type QualificationSettingScope,
} from '../../../src/admin/settings';
import { Button } from '../components/ui/button';
import { DescriptionDetails, DescriptionItem, DescriptionList, DescriptionTerm } from '../components/ui/description-list';
import { Input } from '../components/ui/input';
import { NativeSelect } from '../components/ui/native-select';
import { Textarea } from '../components/ui/textarea';

export const policyCopy = {
  en: {
    notifications: 'Notification policy', qualification: 'Qualification expectations',
    openNotifications: 'Open notification policy', openQualification: 'Open exact qualification scope',
    scopeLegend: 'Exact qualification scope', sourceId: 'Source ID', jobId: 'Job ID', partition: 'Partition ID',
    language: 'Source language', en: 'English', fr: 'French', empty: 'None (null)',
    scopeHelp: 'Leave an ID blank to use an exact null value. Null does not mean all scopes. Suggestions come from the local registries; entered IDs identify configuration only.',
    notificationsHint: 'Platform policy only. Digests are preview-only; delivery and providers are disabled. The deadline horizon is fixed at seven days. Personal preferences stay user-owned.',
    qualificationHint: 'This saves an expectation for the exact scope. It does not change scheduling, freshness or qualification.',
    evidenceGap: 'Qualification evidence is missing: this portal has no independent official manifest, observed record IDs, or language-scoped schedule receipts for this scope. Narrative evidence is configuration only.',
    registryCron: 'Declared job cron (local registry, UTC)', noCron: 'No cron declared for this job.',
    registryHint: 'Job-level configuration; it does not establish that this source, partition or language has run.',
    noRegistryJob: 'No matching job in the local registry.',
    reviewed: 'This preview compares saved configuration for this scope. No operational outcome is calculated.',
    apply: 'Save reviewed configuration', success: 'Configuration saved and audited. It is visible on the next settings read.',
    notificationInvalid: 'Check the daily cap and quiet hours. Enter a positive whole-number cap or leave it blank. Enter both quiet-hour times and a supported time zone, or leave all three blank.',
    qualificationInvalid: 'For a configured expectation, fill in every expectation field. Check the five-field cron, time zone, threshold order and effective time with offset.',
    dailyCap: 'Daily cap', allowedUrgentEventClasses: 'Eligible urgent event classes', quietHours: 'Policy quiet hours',
    startLocalTime: 'Start (local time)', endLocalTime: 'End (local time)', timeZone: 'IANA time zone',
    deadlineHorizonDays: 'Deadline horizon (days)', digestMode: 'Digest mode', deliveryEnabled: 'Delivery', providerEnabled: 'Providers',
    'preview-only': 'Preview only', off: 'Disabled', on: 'Enabled', none: 'Not set',
    'meeting.moved': 'Meeting moved', 'meeting.cancelled': 'Meeting cancelled',
    'deadline.added': 'Deadline added', 'deadline.shortened': 'Deadline shortened',
    configurationStatus: 'Expectation status', configured: 'Configured', unconfigured: 'Unconfigured', 'not-monitored': 'Not monitored',
    expectedSchedule: 'Expected schedule (five-field cron)', graceMinutes: 'Grace period (minutes)',
    lateAfterMinutes: 'Late after (minutes)', gapAfterMinutes: 'Gap after (minutes)', owner: 'Owner',
    evidence: 'Narrative evidence', rationale: 'Rationale', effectiveAt: 'Expected effective time (ISO 8601 with offset)',
    quietHelp: 'Enter both times and a time zone such as America/Toronto, or leave all three blank.',
    capHelp: 'Enter a positive whole number or leave the cap unset.',
    clearExpectation: 'Saving this status clears the schedule and other expectation fields for this scope.',
    thresholdHelp: 'Use positive whole minutes. The late threshold must be at least the grace period; the gap threshold must be greater than the late threshold.',
    effectiveHelp: 'Include the offset, for example 2026-12-16T09:00:00-05:00.',
  },
  fr: {
    notifications: 'Politique de notification', qualification: 'Attentes de qualification',
    openNotifications: 'Ouvrir la politique de notification', openQualification: 'Ouvrir la portée exacte de qualification',
    scopeLegend: 'Portée exacte de qualification', sourceId: 'Identifiant de la source', jobId: 'Identifiant de la tâche',
    partition: 'Identifiant de la partition', language: 'Langue de la source', en: 'Anglais', fr: 'Français', empty: 'Aucune valeur (null)',
    scopeHelp: 'Laissez un identifiant vide pour utiliser la valeur exacte null. Cette valeur ne désigne pas toutes les portées. Les suggestions proviennent des registres locaux; les identifiants saisis désignent une configuration seulement.',
    notificationsHint: 'Politique de la plateforme seulement. Les résumés sont en aperçu uniquement; l’envoi et les fournisseurs sont désactivés. L’horizon des échéances est fixé à sept jours. Les préférences personnelles relèvent des utilisateurs.',
    qualificationHint: 'Cet enregistrement définit une attente pour la portée exacte. Il ne change ni la planification, ni l’état d’actualisation, ni la qualification.',
    evidenceGap: 'Preuves de qualification manquantes : ce portail ne dispose d’aucun manifeste officiel indépendant, d’aucun identifiant de dossier observé ni d’aucun reçu d’exécution planifiée par langue pour cette portée. Les éléments descriptifs font uniquement partie de la configuration.',
    registryCron: 'Cron déclaré de la tâche (registre local, UTC)', noCron: 'Aucun cron déclaré pour cette tâche.',
    registryHint: 'Configuration de la tâche : elle ne prouve aucune exécution pour cette source, cette partition ou cette langue.',
    noRegistryJob: 'Aucune tâche correspondante dans le registre local.',
    reviewed: 'Cet aperçu compare les paramètres enregistrés pour cette portée. Aucun effet opérationnel n’est calculé.',
    apply: 'Enregistrer la configuration vérifiée', success: 'Configuration enregistrée et consignée. Elle est visible à la prochaine lecture des paramètres.',
    notificationInvalid: 'Vérifiez le plafond quotidien et les heures de tranquillité. Saisissez un entier positif ou laissez le plafond vide. Saisissez les deux heures et un fuseau horaire valide, ou laissez les trois champs vides.',
    qualificationInvalid: 'Pour une attente configurée, remplissez tous les champs. Vérifiez le cron à cinq champs, le fuseau horaire, l’ordre des seuils et la date de prise d’effet avec décalage.',
    dailyCap: 'Plafond quotidien', allowedUrgentEventClasses: 'Catégories d’événements urgents admissibles',
    quietHours: 'Heures de tranquillité de la politique', startLocalTime: 'Début (heure locale)', endLocalTime: 'Fin (heure locale)',
    timeZone: 'Fuseau horaire IANA', deadlineHorizonDays: 'Horizon des échéances (jours)', digestMode: 'Mode de résumé',
    deliveryEnabled: 'Envoi', providerEnabled: 'Fournisseurs', 'preview-only': 'Aperçu uniquement',
    off: 'Désactivé', on: 'Activé', none: 'Non défini',
    'meeting.moved': 'Réunion déplacée', 'meeting.cancelled': 'Réunion annulée',
    'deadline.added': 'Échéance ajoutée', 'deadline.shortened': 'Échéance raccourcie',
    configurationStatus: 'État de l’attente', configured: 'Configuré', unconfigured: 'Non configuré', 'not-monitored': 'Non surveillé',
    expectedSchedule: 'Horaire attendu (cron à cinq champs)', graceMinutes: 'Délai de grâce (minutes)',
    lateAfterMinutes: 'Retard après (minutes)', gapAfterMinutes: 'Lacune après (minutes)', owner: 'Responsable',
    evidence: 'Éléments de preuve descriptifs', rationale: 'Justification',
    effectiveAt: 'Prise d’effet prévue (ISO 8601 avec décalage)',
    quietHelp: 'Saisissez les deux heures et un fuseau horaire comme America/Toronto, ou laissez les trois champs vides.',
    capHelp: 'Saisissez un entier positif ou laissez le plafond non défini.',
    clearExpectation: 'Enregistrer cet état efface l’horaire et les autres champs d’attente pour cette portée.',
    thresholdHelp: 'Saisissez des minutes en nombres entiers positifs. Le seuil de retard doit être au moins égal au délai de grâce; le seuil de lacune doit dépasser celui de retard.',
    effectiveHelp: 'Incluez le décalage, par exemple 2026-12-16T09:00:00-05:00.',
  },
} as const;

export function QualificationScopePicker({ language, scope, options, hidden }: {
  language: Language; scope?: QualificationSettingScope; options?: { sources: string[]; jobs: string[] }; hidden: React.ReactNode;
}) {
  const t = policyCopy[language];
  const id = useId();
  return <Form method="get" className="workspace-form" aria-label={t.openQualification}>
    {hidden}
    <input type="hidden" name="control" value="qualification" />
    <fieldset aria-describedby={`${id}-scope-help`}>
      <legend>{t.scopeLegend}</legend>
      <p id={`${id}-scope-help`}>{t.scopeHelp}</p>
      {(['sourceId', 'jobId', 'partition'] as const).map(field => {
        const choices = field === 'sourceId' ? options?.sources : field === 'jobId' ? options?.jobs : undefined;
        return <div key={field}>
          <label htmlFor={`${id}-${field}`}>{t[field]}</label>
          <Input id={`${id}-${field}`} name={field} list={choices ? `${id}-${field}-options` : undefined}
            defaultValue={scope?.[field] ?? ''} maxLength={200} size="touch" />
          {choices && <datalist id={`${id}-${field}-options`}>
            {choices.map(choice => <option key={choice} value={choice} />)}
          </datalist>}
        </div>;
      })}
      <label htmlFor={`${id}-language`}>{t.language}</label>
      <NativeSelect id={`${id}-language`} name="language" defaultValue={scope?.language ?? ''} size="touch">
        <option value="">{t.empty}</option>
        <option value="en">{t.en}</option><option value="fr">{t.fr}</option>
      </NativeSelect>
      <Button type="submit" variant="outline" size="touch">{t.openQualification}</Button>
    </fieldset>
  </Form>;
}

export function NotificationFields({ value, update, language }: {
  value: NotificationPolicy; update: (value: NotificationPolicy) => void; language: Language;
}) {
  const t = policyCopy[language];
  const id = useId();
  return <fieldset>
    <legend>{t.notifications}</legend>
    <fieldset>
      <legend>{t.allowedUrgentEventClasses}</legend>
      {notificationEventClasses.map(eventClass => <div key={eventClass}>
        <label htmlFor={`${id}-${eventClass}`}>{t[eventClass]}</label>
        <NativeSelect id={`${id}-${eventClass}`} size="touch" value={String(value.allowedUrgentEventClasses.includes(eventClass))}
          onChange={event => {
            const allowed = value.allowedUrgentEventClasses.filter(item => item !== eventClass);
            if (event.currentTarget.value === 'true') allowed.push(eventClass);
            update({ ...value, allowedUrgentEventClasses: allowed });
          }}>
          <option value="false">{t.off}</option><option value="true">{t.on}</option>
        </NativeSelect>
      </div>)}
    </fieldset>
    <label htmlFor={`${id}-cap`}>{t.dailyCap}</label>
    <p id={`${id}-cap-help`}>{t.capHelp}</p>
    <Input id={`${id}-cap`} size="touch" type="number" min={1} max={Number.MAX_SAFE_INTEGER}
      aria-describedby={`${id}-cap-help`} value={value.dailyCap ?? ''}
      onChange={event => update({ ...value, dailyCap: event.currentTarget.value === '' ? null : event.currentTarget.valueAsNumber })} />
    <fieldset aria-describedby={`${id}-quiet-help`}>
      <legend>{t.quietHours}</legend>
      <p id={`${id}-quiet-help`}>{t.quietHelp}</p>
      {(['startLocalTime', 'endLocalTime', 'timeZone'] as const).map(field => <div key={field}>
        <label htmlFor={`${id}-${field}`}>{t[field]}</label>
        <Input id={`${id}-${field}`} size="touch" type={field === 'timeZone' ? 'text' : 'time'} maxLength={100}
          value={value.quietHours[field] ?? ''}
          onChange={event => update({ ...value, quietHours: { ...value.quietHours, [field]: event.currentTarget.value || null } })} />
      </div>)}
    </fieldset>
  </fieldset>;
}

const statuses = ['configured', 'unconfigured', 'not-monitored'] as const;
const thresholds = ['graceMinutes', 'lateAfterMinutes', 'gapAfterMinutes'] as const;

export function qualificationCandidate(value: QualificationExpectation): QualificationExpectation {
  return value.configurationStatus === 'configured' ? value
    : { ...UNCONFIGURED_QUALIFICATION_EXPECTATION, configurationStatus: value.configurationStatus };
}

export function QualificationFields({ value, update, language }: {
  value: QualificationExpectation; update: (value: QualificationExpectation) => void; language: Language;
}) {
  const t = policyCopy[language];
  const id = useId();
  return <fieldset>
    <legend>{t.qualification}</legend>
    <label htmlFor={`${id}-status`}>{t.configurationStatus}</label>
    <NativeSelect id={`${id}-status`} size="touch" value={value.configurationStatus}
      onChange={event => {
        const status = statuses.find(status => status === event.currentTarget.value);
        if (status) update({ ...value, configurationStatus: status });
      }}>
      {statuses.map(status => <option key={status} value={status}>{t[status]}</option>)}
    </NativeSelect>
    {value.configurationStatus === 'configured' ? <>
      {(['expectedSchedule', 'timeZone', 'owner', 'effectiveAt'] as const).map(field => <div key={field}>
        <label htmlFor={`${id}-${field}`}>{t[field]}</label>
        {field === 'effectiveAt' && <p id={`${id}-effective-help`}>{t.effectiveHelp}</p>}
        <Input id={`${id}-${field}`} size="touch" required maxLength={field === 'owner' ? 200 : 100}
          aria-describedby={field === 'effectiveAt' ? `${id}-effective-help` : undefined}
          value={value[field] ?? ''} onChange={event => update({ ...value, [field]: event.currentTarget.value || null })} />
      </div>)}
      <p id={`${id}-threshold-help`}>{t.thresholdHelp}</p>
      {thresholds.map(field => <div key={field}>
        <label htmlFor={`${id}-${field}`}>{t[field]}</label>
        <Input id={`${id}-${field}`} size="touch" type="number" min={1} max={Number.MAX_SAFE_INTEGER} required
          aria-describedby={`${id}-threshold-help`} value={value[field] ?? ''}
          onChange={event => update({ ...value, [field]: event.currentTarget.value === '' ? null : event.currentTarget.valueAsNumber })} />
      </div>)}
      {(['evidence', 'rationale'] as const).map(field => <div key={field}>
        <label htmlFor={`${id}-${field}`}>{t[field]}</label>
        <Textarea id={`${id}-${field}`} required maxLength={2000} value={value[field] ?? ''}
          onChange={event => update({ ...value, [field]: event.currentTarget.value || null })} />
      </div>)}
    </> : <p>{t.clearExpectation}</p>}
  </fieldset>;
}

export function policyFieldLabel(field: string, language: Language) {
  const t = policyCopy[language];
  return field.split('.').map(part => Object.hasOwn(t, part) ? t[part as keyof typeof t] : part).join(' · ');
}

export function policyValue(field: string, value: unknown, language: Language): React.ReactNode {
  const t = policyCopy[language];
  if (value === null) return t.none;
  if (field === 'digestMode' && value === 'preview-only') return t[value];
  if (field === 'configurationStatus') {
    const status = statuses.find(status => status === value);
    if (status) return t[status];
  }
  if (field === 'allowedUrgentEventClasses' && Array.isArray(value)) {
    return value.map(item => {
      const eventClass = notificationEventClasses.find(eventClass => eventClass === item);
      return eventClass ? t[eventClass] : String(item);
    }).join(', ') || t.none;
  }
  if (field === 'quietHours' && value && typeof value === 'object') return <PolicySnapshot value={value} language={language} />;
  if (typeof value === 'boolean') return value ? t.on : t.off;
  return String(value);
}

export function PolicySnapshot({ value, language }: { value: object; language: Language }) {
  return <DescriptionList orientation="vertical">
    {Object.entries(value).map(([field, fieldValue]) => <DescriptionItem key={field}>
      <DescriptionTerm>{policyFieldLabel(field, language)}</DescriptionTerm>
      <DescriptionDetails className="whitespace-pre-wrap">{policyValue(field, fieldValue, language)}</DescriptionDetails>
    </DescriptionItem>)}
  </DescriptionList>;
}
