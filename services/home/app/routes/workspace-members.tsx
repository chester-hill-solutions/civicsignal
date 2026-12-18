import { useEffect, useId, useRef, useState } from 'react';
import { validateFormDataWithFieldErrors, EmailSchema } from '@chester-hill-solutions/validation';
import { data, Link, useFetcher } from 'react-router';
import { z } from 'zod';
import { AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle } from '../../components/ui/alert-dialog';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { WorkspaceAccessError, type WorkspaceMember } from '../../../../src/web/workspace-access.server';
import { createWorkspaceRoleManagement } from '../../../../src/web/workspace-role-management.server';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, requireFeature, workspaceGate } from '../middleware.server';
import { localeHref, useAppLanguage } from '../root';
import { workspaceHref, workspaceRolesCopy } from '../workspace-copy';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/workspace-members';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.members')];

const copy = {
  en: {
    members: 'Members', role: 'Workspace role', email: 'Verified email', addTitle: 'Add a member', add: 'Add member',
    edit: 'Change role', saved: 'Role updated.', added: 'Member added.', saving: 'Saving…', required: 'required',
    remove: 'Remove access', removed: 'Workspace access removed.', removing: 'Removing access…', cancel: 'Cancel',
    removeTitle: (name: string) => `Remove access for ${name}?`,
    removeDescription: (workspace: string) => `They’ll lose access to ${workspace}. Their notes and citations will stay in the workspace.`,
    accountHint: 'Use a colleague’s verified CivicSignal sign-in email.', rolesLink: 'Manage roles and capabilities',
    errors: {
      forbidden: 'You don’t have permission to make this change.', 'not-found': 'No matching verified account or workspace member was found.',
      'invalid-email': 'Enter a valid email address.', 'invalid-role': 'Choose an available workspace role.',
      'invalid-member': 'Reload the member list and try again.',
      'already-member': 'This person is already a member.', unavailable: 'Couldn’t save the change. Try again.',
    },
  },
  fr: {
    members: 'Membres', role: 'Rôle dans l’espace', email: 'Courriel vérifié', addTitle: 'Ajouter un membre', add: 'Ajouter le membre',
    edit: 'Modifier le rôle', saved: 'Rôle mis à jour.', added: 'Membre ajouté.', saving: 'Enregistrement…', required: 'obligatoire',
    remove: 'Retirer l’accès', removed: 'Accès à l’espace retiré.', removing: 'Retrait de l’accès…', cancel: 'Annuler',
    removeTitle: (name: string) => `Retirer l’accès à ${name} ?`,
    removeDescription: (workspace: string) => `Cette personne perdra l’accès à ${workspace}. Ses notes et ses références resteront dans l’espace.`,
    accountHint: 'Utilisez le courriel vérifié de votre collègue dans CivicSignal.', rolesLink: 'Gérer les rôles et les capacités',
    errors: {
      forbidden: 'Vous n’avez pas la permission d’effectuer ce changement.', 'not-found': 'Aucun compte vérifié ni membre correspondant trouvé.',
      'invalid-email': 'Saisissez une adresse courriel valide.', 'invalid-role': 'Choisissez un rôle disponible.',
      'invalid-member': 'Rechargez la liste des membres et réessayez.',
      'already-member': 'Cette personne est déjà membre.', unavailable: 'Impossible d’enregistrer le changement. Réessayez.',
    },
  },
};

type Language = keyof typeof copy;
type MembershipResult = { outcome: 'added' | 'saved' | 'removed' } | { error: keyof typeof copy.en.errors };
const membershipId = z.string().min(1).max(160);
const roleId = z.string().trim().min(1).max(200);
type RoleOption = { id: string; name: string };
const membershipForm = z.discriminatedUnion('intent', [
  z.object({ intent: z.literal('add'), email: z.string().trim().max(254).pipe(EmailSchema), role: roleId }),
  z.object({ intent: z.literal('role'), membershipId, role: roleId }),
  z.object({ intent: z.literal('remove'), membershipId }),
]);

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const denied = featureDenial(context, 'workspace.members');
  if (denied) return data({ denied, workspaceId: params.workspaceId }, { headers: workspaceGate(context).headers });
  const { user, headers, database, access } = await workspaceRequest(context.get(appEnv), request, url);
  const actor = { userId: user.id, workspaceId: params.workspaceId };
  try {
    const workspace = await access.requireWorkspace(actor, 'manage-members');
    const members = await access.listMembers(actor);
    const [serverRoles, canManageRoles] = await Promise.all([
      createWorkspaceRoleManagement(database).listRoles(actor),
      access.hasCapability(actor, 'workspace.roles.manage'),
    ]);
    return data({ workspace, members, viewerId: user.id, denied: null, canManageRoles,
      assignableRoles: serverRoles.map((role: RoleOption) => ({ id: role.id, name: role.name })) }, { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
}

export async function action({ context, params, request, url }: Route.ActionArgs) {
  requireFeature(context, 'workspace.members');
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const { user, headers, database, access } = await workspaceRequest(context.get(appEnv), request, url);
  const actor = { userId: user.id, workspaceId: params.workspaceId };
  try {
    await access.requireWorkspace(actor, 'manage-members');
    const parsed = await validateFormDataWithFieldErrors(membershipForm, await request.formData());
    if (!parsed.success) return data<MembershipResult>({
      error: Object.hasOwn(parsed.errors, 'email') ? 'invalid-email'
        : Object.hasOwn(parsed.errors, 'membershipId') ? 'invalid-member' : 'invalid-role',
    }, { status: 400, headers });
    if (parsed.data.intent !== 'remove') {
      const submittedRole = parsed.data.role;
      const serverRoles = await createWorkspaceRoleManagement(database).listRoles(actor);
      if (!serverRoles.some((role: RoleOption) => role.id === submittedRole)) {
        return data<MembershipResult>({ error: 'invalid-role' }, { status: 400, headers });
      }
    }
    if (parsed.data.intent === 'add') {
      await access.addMember({ ...actor, email: parsed.data.email, role: parsed.data.role });
      return data<MembershipResult>({ outcome: 'added' }, { headers });
    }
    if (parsed.data.intent === 'remove') {
      await access.removeMember({ ...actor, membershipId: parsed.data.membershipId });
      return data<MembershipResult>({ outcome: 'removed' }, { headers });
    }
    await access.changeMemberRole({ ...actor, membershipId: parsed.data.membershipId, role: parsed.data.role });
    return data<MembershipResult>({ outcome: 'saved' }, { headers });
  } catch (error) {
    if (error instanceof WorkspaceAccessError) return data<MembershipResult>({ error: error.code }, { status: error.status, headers });
    return data<MembershipResult>({ error: 'unavailable' }, { status: 503, headers });
  }
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta() { return [{ title: 'Members · CivicSignal' }]; }

function MembershipFeedback({ result, language }: { result?: MembershipResult; language: Language }) {
  const t = copy[language];
  return <p className="workspace-feedback" role="status">
    {result && ('error' in result ? t.errors[result.error] : t[result.outcome])}
  </p>;
}

function RoleOptions({ roles, language }: { roles: readonly RoleOption[]; language: Language }) {
  return roles.map((role: RoleOption) => <option key={role.id} value={role.id}>{workspaceRolesCopy[language][role.id] ?? role.name}</option>);
}

function AddMemberForm({ roles, language, destination }: { roles: readonly RoleOption[]; language: Language; destination: string }) {
  const fetcher = useFetcher<typeof action>();
  const id = useId();
  const t = copy[language];
  return <fetcher.Form className="workspace-form" method="post" action={destination} aria-labelledby={`${id}-heading`}>
    <h3 id={`${id}-heading`}>{t.addTitle}</h3>
    <input type="hidden" name="intent" value="add" />
    <label htmlFor={`${id}-email`}>{t.email} ({t.required})</label>
    <Input id={`${id}-email`} name="email" type="email" required maxLength={254} size="touch" aria-describedby={`${id}-hint`} />
    <p className="muted" id={`${id}-hint`}>{t.accountHint}</p>
    <label htmlFor={`${id}-role`}>{t.role}</label>
    <NativeSelect id={`${id}-role`} name="role" defaultValue={roles.some((role: RoleOption) => role.id === 'member') ? 'member' : roles[0]?.id} size="touch"><RoleOptions roles={roles} language={language} /></NativeSelect>
    <Button type="submit" size="touch" pending={fetcher.state !== 'idle'} pendingLabel={t.saving}>{t.add}</Button>
    <MembershipFeedback result={fetcher.data} language={language} />
  </fetcher.Form>;
}

function MemberRoleForm({ member, roles, language, destination }: {
  member: WorkspaceMember; roles: readonly RoleOption[]; language: Language; destination: string;
}) {
  const fetcher = useFetcher<typeof action>();
  const id = useId();
  const t = copy[language];
  return <fetcher.Form className="workspace-role-form" method="post" action={destination} aria-labelledby={`${id}-role-label`}>
    <input type="hidden" name="intent" value="role" />
    <input type="hidden" name="membershipId" value={member.membershipId} />
    <label id={`${id}-role-label`} className="sr-only" htmlFor={`${id}-role`}>{t.role} · {member.name}</label>
    <NativeSelect key={member.role} id={`${id}-role`} name="role" defaultValue={member.role} size="touch">
      <RoleOptions roles={roles} language={language} />
    </NativeSelect>
    <Button type="submit" variant="outline" size="touch" pending={fetcher.state !== 'idle'} pendingLabel={t.saving}>{t.edit}</Button>
    <MembershipFeedback result={fetcher.data} language={language} />
  </fetcher.Form>;
}

function RemoveMemberDialog({ member, workspaceName, language, destination, removal, dismiss }: {
  member: WorkspaceMember; workspaceName: string; language: Language; destination: string;
  removal: ReturnType<typeof useFetcher<typeof action>>; dismiss: () => void;
}) {
  const t = copy[language];
  return <AlertDialogContent isOpen onOpenChange={open => { if (!open) dismiss(); }}>
    <AlertDialogHeader>
      <AlertDialogTitle>{t.removeTitle(member.name)}</AlertDialogTitle>
      <AlertDialogDescription>{t.removeDescription(workspaceName)}</AlertDialogDescription>
    </AlertDialogHeader>
    <removal.Form method="post" action={destination} aria-label={t.remove}>
      <input type="hidden" name="intent" value="remove" />
      <input type="hidden" name="membershipId" value={member.membershipId} />
      <MembershipFeedback result={removal.data} language={language} />
      <AlertDialogFooter>
        <AlertDialogCancel type="button" size="touch" autoFocus>{t.cancel}</AlertDialogCancel>
        <Button type="submit" variant="destructive" size="touch" pending={removal.state !== 'idle'} pendingLabel={t.removing}>{t.remove}</Button>
      </AlertDialogFooter>
    </removal.Form>
  </AlertDialogContent>;
}

export default function WorkspaceMembers({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].members} language={language} />;
  const { workspace, members, viewerId, canManageRoles, assignableRoles: roles } = loaderData;
  const t = copy[language];
  const roleLabels = workspaceRolesCopy[language];
  const workspacePath = workspaceHref(workspace.id);
  const destination = localeHref(`${workspacePath}/members`, language);
  const removal = useFetcher<typeof action>();
  const [target, setTarget] = useState<WorkspaceMember>();
  const heading = useRef<HTMLHeadingElement>(null);
  const removed = removal.state === 'idle' && removal.data && 'outcome' in removal.data && removal.data.outcome === 'removed';
  useEffect(() => { if (removed) heading.current?.focus(); }, [removed]);
  return <section className="workspace-page" aria-labelledby="workspace-title">
    <header className="workspace-file-heading">
      <Link to={localeHref(workspacePath, language)}>{workspace.name}</Link>
      <h1 id="workspace-title" ref={heading} tabIndex={-1}>{t.members}</h1>
      {canManageRoles ? <p><Link to={localeHref(`${workspacePath}/roles`, language)}>{t.rolesLink}</Link></p> : null}
    </header>
    <div className="workspace-section">
      <AddMemberForm roles={roles} language={language} destination={destination} />
      <MembershipFeedback result={removed ? removal.data : undefined} language={language} />
      <ul className="workspace-list workspace-members">
        {members.map(member => <li key={member.membershipId}>
          <div><strong>{member.name}</strong><p className="muted">{member.email}</p></div>
          {member.userId !== viewerId && roles.some((role: RoleOption) => role.id === member.role) ? <div className="workspace-member-controls">
            <MemberRoleForm member={member} roles={roles} language={language} destination={destination} />
            <Button variant="ghost" size="touch" isDisabled={removal.state !== 'idle'}
              onPress={() => { removal.reset(); setTarget(member); }}>
              {t.remove}<span className="sr-only"> · {member.name}</span>
            </Button>
          </div> :
            <Badge variant="secondary">{roleLabels[member.role] ?? roles.find((role: RoleOption) => role.id === member.role)?.name ?? member.role}</Badge>}
        </li>)}
      </ul>
      {target && !removed && <RemoveMemberDialog member={target} workspaceName={workspace.name} language={language}
        destination={destination} removal={removal} dismiss={() => setTarget(undefined)} />}
    </div>
  </section>;
}
