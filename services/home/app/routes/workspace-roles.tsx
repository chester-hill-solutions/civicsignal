import { useId } from 'react';
import { validateFormDataWithFieldErrors } from '@chester-hill-solutions/validation';
import { data, Link, useFetcher, useSearchParams } from 'react-router';
import { z } from 'zod';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { createWorkspaceRoleManagement, WorkspaceRoleManagementError } from '../../../../src/web/workspace-role-management.server';
import { workspaceCapabilities } from '../../../../src/web/workspace-role-policy';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, requireFeature, workspaceGate } from '../middleware.server';
import { localeHref, useAppLanguage } from '../root';
import { workspaceHref, workspaceRolesCopy } from '../workspace-copy';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import '../pipeline-catalogue.css';
import type { Route } from './+types/workspace-roles';

// Role administration is a members-management surface, so it rides the existing
// workspace.members feature gate. The permission catalogue has no separate gate.
export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.members')];

const copy = {
  en: {
    heading: 'Roles and capabilities', roles: 'Roles', role: 'Role', scope: 'Scope', version: 'Version',
    builtIn: 'Built-in', custom: 'This workspace', select: 'View capabilities', saving: 'Saving…',
    membersLink: 'Back to members',
    capabilities: {
      'workspace.read': 'Read workspace content', 'workspace.policy.write': 'Edit policy files and notes',
      'workspace.members.manage': 'Manage members', 'workspace.roles.manage': 'Manage roles and capabilities',
      'workspace.brief.publish.internal': 'Share briefs with members', 'workspace.brief.publish.external': 'Publish briefs externally',
      'workspace.items.assign': 'Assign and resolve items', 'workspace.owner': 'Workspace ownership',
    },
    intro: 'Custom workspace roles grant only the capabilities a colleague needs. Built-in roles are fixed; custom roles belong to this workspace.',
    matrixTitle: (name: string) => `Capabilities for ${name}`,
    matrixEmpty: 'Choose a role to see its capabilities.', capability: 'Capability', allowed: 'Allowed',
    reason: 'Reason for the change', reasonHint: 'Recorded in the append-only audit log.', required: 'required',
    ownerLocked: 'The owner capability is reserved and cannot be granted to a custom role.',
    unheldLocked: 'You can only grant capabilities you hold yourself.',
    createTitle: 'Create a custom role', name: 'Role name', create: 'Create role', creating: 'Creating…',
    created: 'Role created with read access. Add capabilities below.', saved: 'Capability saved.', save: 'Save capability',
    auditTitle: 'Audit log for this role', auditEmpty: 'No changes recorded for this role yet.',
    auditHint: 'Entries are append-only: actor, reason and before/after values cannot be edited.',
    columns: { actor: 'Actor', action: 'Action', reason: 'Reason', before: 'Before', after: 'After', time: 'Time (UTC)' },
    actions: { 'role.created': 'Role created', 'capability.changed': 'Capability changed' },
    errors: {
      invalid: 'Enter a role name, a capability and a reason of up to 500 characters.',
      forbidden: 'You don’t have permission to make this change.',
      'not-found': 'That role or workspace was not found. Reload and try again.',
      conflict: 'A role with that name already exists.',
      'stale-version': 'This role changed since the page loaded. Reload and apply the change again.',
      unavailable: 'Couldn’t save the change. Try again.',
    },
  },
  fr: {
    heading: 'Rôles et capacités', roles: 'Rôles', role: 'Rôle', scope: 'Portée', version: 'Version',
    builtIn: 'Intégré', custom: 'Cet espace', select: 'Voir les capacités', saving: 'Enregistrement…',
    membersLink: 'Retour aux membres',
    capabilities: {
      'workspace.read': 'Lire le contenu de l’espace', 'workspace.policy.write': 'Modifier les dossiers et les notes',
      'workspace.members.manage': 'Gérer les membres', 'workspace.roles.manage': 'Gérer les rôles et les capacités',
      'workspace.brief.publish.internal': 'Partager des notes avec les membres', 'workspace.brief.publish.external': 'Publier des notes à l’externe',
      'workspace.items.assign': 'Attribuer et résoudre les éléments', 'workspace.owner': 'Propriété de l’espace',
    },
    intro: 'Les rôles personnalisés de l’espace accordent uniquement les capacités dont un collègue a besoin. Les rôles intégrés sont fixes; les rôles personnalisés appartiennent à cet espace.',
    matrixTitle: (name: string) => `Capacités de ${name}`,
    matrixEmpty: 'Choisissez un rôle pour afficher ses capacités.', capability: 'Capacité', allowed: 'Autorisée',
    reason: 'Motif du changement', reasonHint: 'Consigné dans le journal de vérification inaltérable.', required: 'obligatoire',
    ownerLocked: 'La capacité de propriétaire est réservée et ne peut pas être accordée à un rôle personnalisé.',
    unheldLocked: 'Vous ne pouvez accorder que les capacités que vous détenez vous-même.',
    createTitle: 'Créer un rôle personnalisé', name: 'Nom du rôle', create: 'Créer le rôle', creating: 'Création…',
    created: 'Rôle créé avec l’accès en lecture. Ajoutez des capacités ci-dessous.', saved: 'Capacité enregistrée.', save: 'Enregistrer la capacité',
    auditTitle: 'Journal de vérification de ce rôle', auditEmpty: 'Aucun changement consigné pour ce rôle.',
    auditHint: 'Les entrées sont inaltérables : l’auteur, le motif et les valeurs avant/après ne peuvent pas être modifiés.',
    columns: { actor: 'Auteur', action: 'Action', reason: 'Motif', before: 'Avant', after: 'Après', time: 'Heure (UTC)' },
    actions: { 'role.created': 'Rôle créé', 'capability.changed': 'Capacité modifiée' },
    errors: {
      invalid: 'Saisissez un nom de rôle, une capacité et un motif d’au plus 500 caractères.',
      forbidden: 'Vous n’avez pas la permission d’effectuer ce changement.',
      'not-found': 'Ce rôle ou cet espace est introuvable. Rechargez et réessayez.',
      conflict: 'Un rôle portant ce nom existe déjà.',
      'stale-version': 'Ce rôle a changé depuis le chargement de la page. Rechargez et appliquez de nouveau le changement.',
      unavailable: 'Impossible d’enregistrer le changement. Réessayez.',
    },
  },
};

type Language = keyof typeof copy;
type RoleRow = { id: string; name: string; workspaceId: string | null; rank: number; version: number };
type CapabilityRow = { id: string; name: string; allowed: boolean };
type AuditRow = {
  id: string; roleId: string; actorUserId: string; action: keyof typeof copy.en.actions;
  reason: string; before: unknown; after: unknown; version: number; createdAt: number;
};
type RolesResult = { outcome: 'created' | 'saved' } | { error: keyof typeof copy.en.errors };

const roleName = z.string().trim().min(1).max(80);
const reason = z.string().trim().min(1).max(500);
const rolesForm = z.discriminatedUnion('intent', [
  z.object({ intent: z.literal('create'), name: roleName, reason }),
  z.object({ intent: z.literal('capability'), roleId: z.string().trim().min(1).max(200),
    featureId: z.enum(workspaceCapabilities), allowed: z.literal('true').optional(),
    expectedVersion: z.coerce.number().int().min(1), reason }),
]);

const auditTime = {
  en: new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }),
  fr: new Intl.DateTimeFormat('fr-CA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }),
};

function auditTimeLabel(value: number, language: Language) {
  return auditTime[language].format(new Date(value));
}

function snapshotLabel(value: unknown) {
  return value === null || value === undefined ? '—' : JSON.stringify(value);
}

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const denied = featureDenial(context, 'workspace.members');
  if (denied) return data({ denied, workspaceId: params.workspaceId }, { headers: workspaceGate(context).headers });
  const { user, headers, database, access } = await workspaceRequest(context.get(appEnv), request, url);
  const actor = { userId: user.id, workspaceId: params.workspaceId };
  try {
    const workspace = await access.requireCapability(actor, 'workspace.roles.manage');
    const roles = createWorkspaceRoleManagement(database);
    const roleList = await roles.listRoles(actor);
    const requested = url.searchParams.get('role');
    const selected = roleList.find(role => role.id === requested)
      ?? roleList.find(role => role.workspaceId !== null) ?? roleList[0];
    const [capabilities, grantable, audit] = await Promise.all([
      selected ? roles.listRoleCapabilities(actor, selected.id) : [],
      roles.listRoleCapabilities(actor, workspace.role).then(rows => rows.filter(row => row.allowed).map(row => row.id)),
      roles.listAudit(actor, selected?.id),
    ]);
    return data({ denied: null, workspace, roles: roleList, selectedRoleId: selected?.id ?? null,
      capabilities, grantable, audit }, { headers });
  } catch (error) {
    if (error instanceof WorkspaceRoleManagementError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export async function action({ context, params, request, url }: Route.ActionArgs) {
  requireFeature(context, 'workspace.members');
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const { user, headers, database, access } = await workspaceRequest(context.get(appEnv), request, url);
  const actor = { userId: user.id, workspaceId: params.workspaceId };
  try {
    await access.requireCapability(actor, 'workspace.roles.manage');
    const parsed = await validateFormDataWithFieldErrors(rolesForm, await request.formData());
    if (!parsed.success) return data<RolesResult>({ error: 'invalid' }, { status: 400, headers });
    const roles = createWorkspaceRoleManagement(database);
    if (parsed.data.intent === 'create') {
      await roles.createRole(actor, { name: parsed.data.name, reason: parsed.data.reason });
      return data<RolesResult>({ outcome: 'created' }, { headers });
    }
    await roles.setCapability(actor, { roleId: parsed.data.roleId, featureId: parsed.data.featureId,
      allowed: parsed.data.allowed === 'true', expectedVersion: parsed.data.expectedVersion, reason: parsed.data.reason });
    return data<RolesResult>({ outcome: 'saved' }, { headers });
  } catch (error) {
    if (error instanceof WorkspaceRoleManagementError) return data<RolesResult>({ error: error.code }, { status: error.status, headers });
    if (error instanceof WorkspaceAccessError) {
      return data<RolesResult>({ error: error.status === 404 ? 'not-found' : 'forbidden' }, { status: error.status, headers });
    }
    return data<RolesResult>({ error: 'unavailable' }, { status: 503, headers });
  }
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta() { return [{ title: 'Roles · CivicSignal' }]; }

function RoleFeedback({ result, language }: { result?: RolesResult; language: Language }) {
  const t = copy[language];
  if (!result) return null;
  return <p className="workspace-feedback" role={'error' in result ? 'alert' : 'status'}>
    {'error' in result ? t.errors[result.error] : t[result.outcome]}
  </p>;
}

function capabilityLabel(id: string, language: Language) {
  const labels: Record<string, string> = copy[language].capabilities;
  return labels[id] ?? id;
}

function roleLabel(role: RoleRow, language: Language) {
  return workspaceRolesCopy[language][role.id] ?? role.name;
}

function CreateRoleForm({ language, destination }: { language: Language; destination: string }) {
  const fetcher = useFetcher<typeof action>();
  const id = useId();
  const t = copy[language];
  return <fetcher.Form className="workspace-form" method="post" action={destination} aria-labelledby={`${id}-heading`}>
    <h2 id={`${id}-heading`}>{t.createTitle}</h2>
    <input type="hidden" name="intent" value="create" />
    <label htmlFor={`${id}-name`}>{t.name} ({t.required})</label>
    <Input id={`${id}-name`} name="name" required maxLength={80} size="touch" />
    <label htmlFor={`${id}-reason`}>{t.reason} ({t.required})</label>
    <Input id={`${id}-reason`} name="reason" required maxLength={500} size="touch" aria-describedby={`${id}-hint`} />
    <p className="muted" id={`${id}-hint`}>{t.reasonHint}</p>
    <Button type="submit" size="touch" pending={fetcher.state !== 'idle'} pendingLabel={t.creating}>{t.create}</Button>
    <RoleFeedback result={fetcher.data} language={language} />
  </fetcher.Form>;
}

function CapabilityForm({ role, capability, grantable, language, destination }: {
  role: RoleRow; capability: CapabilityRow; grantable: boolean; language: Language; destination: string;
}) {
  const fetcher = useFetcher<typeof action>();
  const id = useId();
  const t = copy[language];
  const reserved = capability.id === 'workspace.owner';
  const locked = reserved || (!capability.allowed && !grantable);
  return <li>
    <fetcher.Form className="workspace-form" method="post" action={destination}>
      <input type="hidden" name="intent" value="capability" />
      <input type="hidden" name="roleId" value={role.id} />
      <input type="hidden" name="featureId" value={capability.id} />
      <input type="hidden" name="expectedVersion" value={role.version} />
      <div className="workspace-capability-toggle">
        <label htmlFor={`${id}-allowed`}><span>{capabilityLabel(capability.id, language)}</span> <code>{capability.id}</code></label>
        <input id={`${id}-allowed`} type="checkbox" name="allowed" value="true"
          defaultChecked={capability.allowed} disabled={locked} aria-describedby={`${id}-allowed-hint`} />
        <span className="sr-only" id={`${id}-allowed-hint`}>{t.allowed}</span>
      </div>
      {reserved ? <p className="muted">{t.ownerLocked}</p> : null}
      {!reserved && locked ? <p className="muted">{t.unheldLocked}</p> : null}
      <label htmlFor={`${id}-reason`}>{t.reason} ({t.required})</label>
      <Input id={`${id}-reason`} name="reason" required maxLength={500} size="touch" disabled={locked} />
      <Button type="submit" variant="outline" size="touch" isDisabled={locked}
        pending={fetcher.state !== 'idle'} pendingLabel={t.saving}>{t.save}</Button>
      <RoleFeedback result={fetcher.data} language={language} />
    </fetcher.Form>
  </li>;
}

function AuditTable({ audit, language }: { audit: AuditRow[]; language: Language }) {
  const t = copy[language];
  return <div className="workspace-section">
    <h2>{t.auditTitle}</h2>
    <p className="muted">{t.auditHint}</p>
    {audit.length ? <Table data-control-table aria-label={t.auditTitle}>
      <TableHeader><TableRow>
        <TableHead scope="col">{t.columns.actor}</TableHead>
        <TableHead scope="col">{t.columns.action}</TableHead>
        <TableHead scope="col">{t.columns.reason}</TableHead>
        <TableHead scope="col">{t.columns.before}</TableHead>
        <TableHead scope="col">{t.columns.after}</TableHead>
        <TableHead scope="col">{t.columns.time}</TableHead>
      </TableRow></TableHeader>
      <TableBody>
        {audit.map((row: AuditRow) => <TableRow key={row.id}>
          <TableCell data-label={t.columns.actor}>{row.actorUserId}</TableCell>
          <TableCell data-label={t.columns.action}>{t.actions[row.action]}</TableCell>
          <TableCell data-label={t.columns.reason}>{row.reason}</TableCell>
          <TableCell data-label={t.columns.before}><code>{snapshotLabel(row.before)}</code></TableCell>
          <TableCell data-label={t.columns.after}><code>{snapshotLabel(row.after)}</code></TableCell>
          <TableCell data-label={t.columns.time}>{auditTimeLabel(row.createdAt, language)}</TableCell>
        </TableRow>)}
      </TableBody>
    </Table> : <p className="muted">{t.auditEmpty}</p>}
  </div>;
}

export default function WorkspaceRoles({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].heading} language={language} />;
  const { workspace, roles, selectedRoleId, capabilities, grantable, audit } = loaderData;
  const t = copy[language];
  const [params] = useSearchParams();
  const workspacePath = workspaceHref(workspace.id);
  const destination = localeHref(`${workspacePath}/roles`, language);
  const selected = roles.find(role => role.id === selectedRoleId);
  const roleHref = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('role', id);
    return `?${next.toString()}`;
  };
  return <section className="workspace-page" aria-labelledby="workspace-roles-title">
    <header className="workspace-file-heading">
      <Link to={localeHref(workspacePath, language)}>{workspace.name}</Link>
      <h1 id="workspace-roles-title">{t.heading}</h1>
      <p className="muted">{t.intro}</p>
      <p><Link to={localeHref(`${workspacePath}/members`, language)}>{t.membersLink}</Link></p>
    </header>
    <div className="workspace-section">
      <Table data-control-table aria-label={t.roles}>
        <TableHeader><TableRow>
          <TableHead scope="col">{t.role}</TableHead>
          <TableHead scope="col">{t.scope}</TableHead>
          <TableHead scope="col">{t.version}</TableHead>
          <TableHead scope="col">{t.select}</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {roles.map((role: RoleRow) => <TableRow key={role.id} aria-current={role.id === selectedRoleId ? 'true' : undefined}>
            <TableCell data-label={t.role}>{roleLabel(role, language)} <code className="muted">{role.id}</code></TableCell>
            <TableCell data-label={t.scope}><Badge variant="secondary">{role.workspaceId === null ? t.builtIn : t.custom}</Badge></TableCell>
            <TableCell data-label={t.version}>{role.version}</TableCell>
            <TableCell data-label={t.select}><Link to={roleHref(role.id)}>{t.select}<span className="sr-only"> · {roleLabel(role, language)}</span></Link></TableCell>
          </TableRow>)}
        </TableBody>
      </Table>
    </div>
    <div className="workspace-section">
      <h2>{selected ? t.matrixTitle(roleLabel(selected, language)) : t.roles}</h2>
      {selected ? <ul className="workspace-list">
        {capabilities.map((capability: CapabilityRow) => <CapabilityForm key={capability.id} role={selected} capability={capability}
          grantable={grantable.includes(capability.id)} language={language} destination={destination} />)}
      </ul> : <p className="muted">{t.matrixEmpty}</p>}
    </div>
    <CreateRoleForm language={language} destination={destination} />
    <AuditTable audit={audit} language={language} />
  </section>;
}
