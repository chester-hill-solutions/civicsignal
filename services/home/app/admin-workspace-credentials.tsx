import { useEffect, useId, useRef } from 'react';
import { Form, useFetcher } from 'react-router';
import type { WorkspaceCredentialStatus, WorkspaceCredentialWorkspace } from '../../../src/admin/workspace-credentials.server';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { NativeSelect } from '../components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table';
import type { action } from './routes/admin-settings';

type Language = 'en' | 'fr';

export type CredentialLoaderData = {
  available: boolean;
  workspaces: WorkspaceCredentialWorkspace[];
  selectedId: string | null;
  status: WorkspaceCredentialStatus | null;
  error: 'invalid' | 'not-found' | 'unavailable' | null;
};

const copy = {
  en: {
    heading: 'Workspace retrieval credentials',
    intro: 'Issue, replace or revoke the server-side retrieval key for one workspace. The raw key is stored encrypted in the vault and is never shown here.',
    boundary: 'Only metadata and audit history are displayed. A replacement keeps the old key working until the new key is stored and cut over.',
    storageUnavailable: 'Credential storage is unavailable in this deployment. No change can be applied.',
    forbidden: 'You do not have permission to change retrieval credentials.',
    workspace: 'Workspace', chooseWorkspace: 'Choose a workspace', view: 'View credentials',
    noWorkspaces: 'No workspaces are available.',
    status: 'Status', unconfigured: 'Not configured', active: 'Active', revoked: 'Revoked',
    version: 'Version', prefix: 'Key prefix', keyId: 'Key ID', updatedBy: 'Last updated by', updatedAt: 'Last updated',
    reason: 'Last reason', vaultUpdated: 'Vault updated', vaultUsed: 'Last used',
    secretLabel: 'Encrypted secret', secretPresent: 'Present', secretMissing: 'Missing',
    issueHint: 'A new server-generated API key will be created, stored encrypted, and the previous active key will be revoked after cutover.',
    issue: 'Issue credential', replace: 'Replace credential', revokingHeading: 'Revoke credential',
    revokeHint: 'Revocation removes the encrypted secret and deactivates the active API key for this workspace.',
    revoke: 'Revoke credential', reasonLabel: 'Reason (required)',
    preview: 'Preview action', previewing: 'Preparing preview…', applying: 'Applying…',
    previewHeading: 'Reviewed credential action', applyIssue: 'Apply issue/replace', applyRevoke: 'Apply revocation',
    successIssue: 'Credential issued and stored encrypted. Metadata and audit history are updated.',
    successReplace: 'Credential replaced. The previous key was revoked after cutover.',
    successRevoke: 'Credential revoked. The encrypted secret was removed.',
    conflict: 'The credential changed since this page loaded. Review the current version and preview again.',
    invalid: 'Check the workspace, version and reason. No change was made.',
    'not-found': 'The workspace or active credential was not found. Reload and try again.',
    'unavailable': 'Credential storage or key service is unavailable. No change was confirmed; try again.',
    auditHeading: 'Credential audit history', auditEmpty: 'No credential actions recorded.',
    action: 'Action', actor: 'Actor', time: 'Time (UTC)', versionColumn: 'Version', reasonColumn: 'Reason',
    actions: { 'credential.issued': 'Issued', 'credential.replaced': 'Replaced', 'credential.revoked': 'Revoked' },
    none: 'No credential is configured for this workspace.',
  },
  fr: {
    heading: 'Identifiants de récupération des espaces',
    intro: 'Émettez, remplacez ou révoquez la clé de récupération côté serveur d’un espace. La clé brute est chiffrée dans le coffre et n’est jamais affichée ici.',
    boundary: 'Seuls les métadonnées et l’historique sont affichés. Un remplacement maintient l’ancienne clé jusqu’à ce que la nouvelle soit enregistrée et mise en service.',
    storageUnavailable: 'Le stockage des identifiants est indisponible dans ce déploiement. Aucune modification ne peut être appliquée.',
    forbidden: 'Vous n’avez pas la permission de modifier les identifiants de récupération.',
    workspace: 'Espace de travail', chooseWorkspace: 'Choisir un espace', view: 'Voir les identifiants',
    noWorkspaces: 'Aucun espace de travail disponible.',
    status: 'Statut', unconfigured: 'Non configuré', active: 'Actif', revoked: 'Révoqué',
    version: 'Version', prefix: 'Préfixe de clé', keyId: 'ID de clé', updatedBy: 'Dernière modification par', updatedAt: 'Dernière modification',
    reason: 'Dernier motif', vaultUpdated: 'Coffre mis à jour', vaultUsed: 'Dernière utilisation',
    secretLabel: 'Secret chiffré', secretPresent: 'Présent', secretMissing: 'Absent',
    issueHint: 'Une nouvelle clé API générée côté serveur sera créée, chiffrée, puis l’ancienne clé active sera révoquée après bascule.',
    issue: 'Émettre l’identifiant', replace: 'Remplacer l’identifiant', revokingHeading: 'Révoquer l’identifiant',
    revokeHint: 'La révocation supprime le secret chiffré et désactive la clé API active de cet espace.',
    revoke: 'Révoquer l’identifiant', reasonLabel: 'Motif (obligatoire)',
    preview: 'Prévisualiser l’action', previewing: 'Préparation de l’aperçu…', applying: 'Application…',
    previewHeading: 'Action sur l’identifiant examinée', applyIssue: 'Appliquer l’émission/le remplacement', applyRevoke: 'Appliquer la révocation',
    successIssue: 'Identifiant émis et chiffré. Les métadonnées et l’historique sont mis à jour.',
    successReplace: 'Identifiant remplacé. L’ancienne clé a été révoquée après bascule.',
    successRevoke: 'Identifiant révoqué. Le secret chiffré a été supprimé.',
    conflict: 'L’identifiant a changé depuis le chargement de la page. Vérifiez la version actuelle et prévisualisez de nouveau.',
    invalid: 'Vérifiez l’espace, la version et le motif. Aucune modification n’a été effectuée.',
    'not-found': 'L’espace ou l’identifiant actif est introuvable. Rechargez et réessayez.',
    'unavailable': 'Le stockage ou le service de clés est indisponible. Aucune modification n’est confirmée; réessayez.',
    auditHeading: 'Historique des identifiants', auditEmpty: 'Aucune action sur un identifiant.',
    action: 'Action', actor: 'Auteur', time: 'Heure (UTC)', versionColumn: 'Version', reasonColumn: 'Motif',
    actions: { 'credential.issued': 'Émis', 'credential.replaced': 'Remplacé', 'credential.revoked': 'Révoqué' },
    none: 'Aucun identifiant n’est configuré pour cet espace.',
  },
} as const;

function timeLabel(language: Language, value: number | string | null) {
  if (value === null) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
  }).format(date);
}

export function AdminWorkspaceCredentials({ data, lane, language, navigating }: {
  data: CredentialLoaderData; lane: string; language: Language; navigating: boolean;
}) {
  const t = copy[language];
  const id = useId();
  const fetcher = useFetcher<typeof action>();
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const successMessage = useRef<HTMLParagraphElement>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const status = data.status;
  const pending = fetcher.state !== 'idle';
  const result = fetcher.data;
  useEffect(() => {
    if (fetcher.state !== 'idle' || !result) return;
    if (result.state === 'credential-previewed') previewHeading.current?.focus();
    else if (result.state === 'credential-success') successMessage.current?.focus();
    else if (result.state === 'credential-conflict' || result.state === 'credential-error') errorMessage.current?.focus();
  }, [fetcher.state, result]);
  const preview = status && result && result.state === 'credential-previewed'
    && result.workspaceId === status.workspaceId && result.expectedVersion === status.version ? result : null;
  const success = status && result && result.state === 'credential-success'
    && result.workspaceId === status.workspaceId ? result : null;
  const error = result?.state === 'credential-conflict' ? t.conflict
    : result?.state === 'credential-error' ? t[result.code] : null;
  const hidden = <>
    <input type="hidden" name="intent" value="workspace-credentials" />
    <input type="hidden" name="workspaceId" value={status?.workspaceId ?? ''} />
    <input type="hidden" name="expectedVersion" value={status?.version ?? 0} />
  </>;
  const workspaceSelectId = id + '-workspace';
  const issueTitleId = id + '-issue-title';
  const revokeTitleId = id + '-revoke-title';
  const previewTitleId = id + '-preview';
  const auditId = id + '-audit';

  return <section aria-labelledby={id + '-title'} aria-busy={pending || navigating}>
    <h2 id={id + '-title'}>{t.heading}</h2>
    <p>{t.intro}</p>
    <p>{t.boundary}</p>
    {!data.available && <p role="alert" className="workspace-notice">{t.storageUnavailable}</p>}
    <Form method="get" className="workspace-form" aria-label={t.workspace}>
      <input type="hidden" name="lane" value={lane} />
      {language === 'fr' && <input type="hidden" name="lang" value="fr" />}
      <label htmlFor={workspaceSelectId}>{t.workspace}</label>
      <NativeSelect key={data.selectedId ?? ''} id={workspaceSelectId} name="credentialWorkspace"
        defaultValue={data.selectedId ?? ''} size="touch">
        {data.workspaces.length === 0 && <option value="">{t.chooseWorkspace}</option>}
        {data.workspaces.map(workspace => <option key={workspace.id} value={workspace.id}>{workspace.name} · {workspace.id}</option>)}
      </NativeSelect>
      <Button type="submit" variant="outline" size="touch">{t.view}</Button>
    </Form>
    {data.workspaces.length === 0 && <p>{t.noWorkspaces}</p>}
    {data.error && <p role="alert">{t[data.error]}</p>}
    {status && <>
      <h3>{status.workspaceName} · {status.workspaceId}</h3>
      <p>{t.status}: {t[status.status]} · {t.version}: {status.version}</p>
      {status.status === 'unconfigured' ? <p>{t.none}</p> : <dl>
        {status.displayPrefix && <><dt>{t.prefix}</dt><dd><code>{status.displayPrefix}</code></dd></>}
        {status.apiKeyId && <><dt>{t.keyId}</dt><dd><code>{status.apiKeyId}</code></dd></>}
        {status.updatedBy && <><dt>{t.updatedBy}</dt><dd>{status.updatedBy}</dd></>}
        {status.updatedAt !== null && <><dt>{t.updatedAt}</dt><dd><time dateTime={new Date(status.updatedAt).toISOString()}>{timeLabel(language, status.updatedAt)}</time></dd></>}
        {status.reason && <><dt>{t.reason}</dt><dd>{status.reason}</dd></>}
        <dt>{t.secretLabel}</dt><dd>{status.secretPresent ? t.secretPresent : t.secretMissing}</dd>
        {status.vaultUpdatedAt && <><dt>{t.vaultUpdated}</dt><dd><time dateTime={status.vaultUpdatedAt}>{timeLabel(language, status.vaultUpdatedAt)}</time></dd></>}
        {status.vaultLastUsedAt && <><dt>{t.vaultUsed}</dt><dd><time dateTime={status.vaultLastUsedAt}>{timeLabel(language, status.vaultLastUsedAt)}</time></dd></>}
      </dl>}
      {data.available && <>
        <fetcher.Form method="post" className="workspace-form" aria-labelledby={issueTitleId}>
          {hidden}
          <input type="hidden" name="credentialAction" value="issue" />
          <fieldset disabled={pending || navigating}>
            <h4 id={issueTitleId}>{status.status === 'active' ? t.replace : t.issue}</h4>
            <p>{t.issueHint}</p>
            <label htmlFor={id + '-issue-reason'}>{t.reasonLabel}</label>
            <Input id={id + '-issue-reason'} name="reason" required maxLength={500} size="touch" />
            <Button type="submit" name="operation" value="preview" variant="outline" size="touch" pending={pending} pendingLabel={t.previewing}>{t.preview}</Button>
          </fieldset>
        </fetcher.Form>
        {status.status === 'active' && <fetcher.Form method="post" className="workspace-form" aria-labelledby={revokeTitleId}>
          {hidden}
          <input type="hidden" name="credentialAction" value="revoke" />
          <fieldset disabled={pending || navigating}>
            <h4 id={revokeTitleId}>{t.revokingHeading}</h4>
            <p>{t.revokeHint}</p>
            <label htmlFor={id + '-revoke-reason'}>{t.reasonLabel}</label>
            <Input id={id + '-revoke-reason'} name="reason" required maxLength={500} size="touch" />
            <Button type="submit" name="operation" value="preview" variant="outline" size="touch" pending={pending} pendingLabel={t.previewing}>{t.revoke}</Button>
          </fieldset>
        </fetcher.Form>}
      </>}
      {preview && <section aria-labelledby={previewTitleId}>
        <h4 id={previewTitleId} ref={previewHeading} tabIndex={-1}>{t.previewHeading}</h4>
        <p role="status">{t.workspace}: {status.workspaceId} · {t.version}: {preview.expectedVersion} · {t.reason}: {preview.reason}</p>
        <fetcher.Form method="post" aria-labelledby={previewTitleId}>
          {hidden}
          <input type="hidden" name="credentialAction" value={preview.action} />
          <input type="hidden" name="reason" value={preview.reason} />
          <input type="hidden" name="operation" value="apply" />
          <input type="hidden" name="receipt" value={preview.receipt} />
          <input type="hidden" name="expiresAt" value={preview.expiresAt} />
          <Button type="submit" size="touch" pending={pending} pendingLabel={t.applying}>{preview.action === 'issue' ? t.applyIssue : t.applyRevoke}</Button>
        </fetcher.Form>
      </section>}
      {success && <p role="status" className="workspace-notice" ref={successMessage} tabIndex={-1}>{success.outcome === 'credential.revoked' ? t.successRevoke : success.outcome === 'credential.replaced' ? t.successReplace : t.successIssue}</p>}
      {error && <p role="alert" className="workspace-notice" ref={errorMessage} tabIndex={-1}>{error}</p>}
      {data.available && <section aria-labelledby={auditId}>
        <h4 id={auditId}>{t.auditHeading}</h4>
        {status.audit.length === 0 ? <p>{t.auditEmpty}</p> : <Table data-control-table aria-label={t.auditHeading}>
          <TableHeader><TableRow>
            <TableHead scope="col">{t.versionColumn}</TableHead><TableHead scope="col">{t.action}</TableHead>
            <TableHead scope="col">{t.actor}</TableHead><TableHead scope="col">{t.reasonColumn}</TableHead>
            <TableHead scope="col">{t.prefix}</TableHead><TableHead scope="col">{t.time}</TableHead>
          </TableRow></TableHeader>
          <TableBody>{status.audit.map(entry => <TableRow key={entry.id}>
            <TableHead scope="row">{entry.version}</TableHead>
            <TableCell data-label={t.action}>{t.actions[entry.action]}</TableCell><TableCell data-label={t.actor}>{entry.actorUserId}</TableCell>
            <TableCell data-label={t.reasonColumn}>{entry.reason}</TableCell><TableCell data-label={t.prefix}><code>{entry.displayPrefix}</code></TableCell>
            <TableCell data-label={t.time}><time dateTime={new Date(entry.createdAt).toISOString()}>{timeLabel(language, entry.createdAt)}</time></TableCell>
          </TableRow>)}</TableBody>
        </Table>}
      </section>}
    </>}
  </section>;
}
