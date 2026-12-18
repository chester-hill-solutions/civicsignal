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
import {
  cancelInvitationForWorkspace, inviteMember, InvitationError, limitInvitationAction, listInvitations,
  resendInvitationForWorkspace, type InvitationErrorCode, type PendingInvitation,
} from '../../../../src/web/invitations.server';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, requireFeature, resolvedWorkspace, workspaceGate } from '../middleware.server';
import { localeHref, useAppLanguage } from '../root';
import { workspaceRolesCopy } from '../workspace-copy';
import { workspaceHref } from '../workspace-paths';
import { workspaceReadError } from '../workspace.server';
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
    inviteTitle: 'Invite a member', inviteEmail: 'Email to invite', invite: 'Create invitation', inviting: 'Creating…',
    inviteHint: 'They receive a one-time link. No account is created until they accept.',
    inviteLink: 'Invitation link', linkOnce: 'Copy this link now. It is shown only once.',
    copyLink: 'Copy invitation link', linkCopied: 'Link copied.', linkCopyFailed: 'Select the link and copy it manually.',
    membersList: 'Current members', roleHint: 'The role sets what this person can do in this workspace.',
    pending: 'Pending invitations', noPending: 'No pending invitations.',
    expires: (date: string) => `Expires ${date}`, resend: 'New link', resendHint: 'The previous link stops working.',
    cancelInvite: 'Cancel invitation', invited: 'Invitation created.', 'invite-resent': 'New link created.', 'invite-canceled': 'Invitation canceled.',
    errors: {
      forbidden: 'You don’t have permission to make this change.', 'not-found': 'No matching verified account or workspace member was found.',
      'invalid-email': 'Enter a valid email address.', 'invalid-role': 'Choose an available workspace role.',
      'invalid-member': 'Reload the member list and try again.',
      'already-member': 'This person is already a member.', unavailable: 'Couldn’t save the change. Try again.',
      invalid: 'This invitation is no longer valid.', expired: 'This invitation has expired.',
      consumed: 'This invitation was already used or canceled.',
      'wrong-email': 'This invitation belongs to another email address.',
      'existing-account': 'An account already exists for this email. Add them as a member instead.',
      'invalid-name': 'Enter a name.', 'invalid-password': 'Use a password of 8 to 128 characters.',
      limited: 'Too many invitation changes. Try again later.',
    },
  },
  fr: {
    members: 'Membres', role: 'Rôle dans l’espace', email: 'Courriel vérifié', addTitle: 'Ajouter un membre', add: 'Ajouter le membre',
    edit: 'Modifier le rôle', saved: 'Rôle mis à jour.', added: 'Membre ajouté.', saving: 'Enregistrement…', required: 'obligatoire',
    remove: 'Retirer l’accès', removed: 'Accès à l’espace retiré.', removing: 'Retrait de l’accès…', cancel: 'Annuler',
    removeTitle: (name: string) => `Retirer l’accès à ${name} ?`,
    removeDescription: (workspace: string) => `Cette personne perdra l’accès à ${workspace}. Ses notes et ses références resteront dans l’espace.`,
    accountHint: 'Utilisez le courriel vérifié de votre collègue dans CivicSignal.', rolesLink: 'Gérer les rôles et les capacités',
    inviteTitle: 'Inviter un membre', inviteEmail: 'Courriel à inviter', invite: 'Créer l’invitation', inviting: 'Création…',
    inviteHint: 'La personne reçoit un lien à usage unique. Aucun compte n’est créé avant son acceptation.',
    inviteLink: 'Lien d’invitation', linkOnce: 'Copiez ce lien maintenant. Il n’est affiché qu’une fois.',
    copyLink: 'Copier le lien d’invitation', linkCopied: 'Lien copié.', linkCopyFailed: 'Sélectionnez le lien et copiez-le manuellement.',
    membersList: 'Membres actuels', roleHint: 'Le rôle détermine ce que cette personne peut faire dans cet espace.',
    pending: 'Invitations en attente', noPending: 'Aucune invitation en attente.',
    expires: (date: string) => `Expire le ${date}`, resend: 'Nouveau lien', resendHint: 'L’ancien lien cessera de fonctionner.',
    cancelInvite: 'Annuler l’invitation', invited: 'Invitation créée.', 'invite-resent': 'Nouveau lien créé.', 'invite-canceled': 'Invitation annulée.',
    errors: {
      forbidden: 'Vous n’avez pas la permission d’effectuer ce changement.', 'not-found': 'Aucun compte vérifié ni membre correspondant trouvé.',
      'invalid-email': 'Saisissez une adresse courriel valide.', 'invalid-role': 'Choisissez un rôle disponible.',
      'invalid-member': 'Rechargez la liste des membres et réessayez.',
      'already-member': 'Cette personne est déjà membre.', unavailable: 'Impossible d’enregistrer le changement. Réessayez.',
      invalid: 'Cette invitation n’est plus valide.', expired: 'Cette invitation a expiré.',
      consumed: 'Cette invitation a déjà été utilisée ou annulée.',
      'wrong-email': 'Cette invitation appartient à une autre adresse courriel.',
      'existing-account': 'Un compte existe déjà pour ce courriel. Ajoutez-le plutôt comme membre.',
      'invalid-name': 'Saisissez un nom.', 'invalid-password': 'Utilisez un mot de passe de 8 à 128 caractères.',
      limited: 'Trop de changements d’invitation. Réessayez plus tard.',
    },
  },
};

type Language = keyof typeof copy;
type MembershipResult =
  | { outcome: 'added' | 'saved' | 'removed' | 'invite-canceled' }
  | { outcome: 'invited' | 'invite-resent'; link: string }
  | { error: keyof typeof copy.en.errors };
const membershipId = z.string().min(1).max(160);
const roleId = z.string().trim().min(1).max(200);
type RoleOption = { id: string; name: string };
const membershipForm = z.discriminatedUnion('intent', [
  z.object({ intent: z.literal('add'), email: z.string().trim().max(254).pipe(EmailSchema), role: roleId }),
  z.object({ intent: z.literal('role'), membershipId, role: roleId }),
  z.object({ intent: z.literal('remove'), membershipId }),
  z.object({ intent: z.literal('invite'), email: z.string().trim().max(254).pipe(EmailSchema), role: roleId }),
  z.object({ intent: z.literal('resend-invite'), invitationId: membershipId }),
  z.object({ intent: z.literal('cancel-invite'), invitationId: membershipId }),
]);

function invitationLink(origin: string, rawToken: string): string {
  return `${origin.replace(/\/$/u, '')}/accept-invite?token=${encodeURIComponent(rawToken)}`;
}

function invitationErrorCode(code: InvitationErrorCode): keyof typeof copy.en.errors {
  return code in copy.en.errors ? code as keyof typeof copy.en.errors : 'unavailable';
}

/**
 * Gate invitation mutations: the external path must be on, and one manager or
 * workspace cannot mint links without bound. Null means the intent may run.
 */
async function guardInvitationIntent(intent: string, input: {
  passwordAuth: boolean; database: D1Database; workspaceId: string; managerId: string; headers: Headers;
}): Promise<{ result: MembershipResult; status: number } | null> {
  if (intent !== 'invite' && intent !== 'resend-invite' && intent !== 'cancel-invite') return null;
  if (!input.passwordAuth) return { result: { error: 'unavailable' }, status: 503 };
  const retryAfter = await limitInvitationAction(input.database, { workspaceId: input.workspaceId, managerId: input.managerId });
  if (retryAfter === null) return null;
  input.headers.set('Retry-After', String(retryAfter));
  return { result: { error: 'limited' }, status: 429 };
}

export async function loader({ context }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const { headers, database, access } = gate;
  const denied = featureDenial(context, 'workspace.members');
  if (denied) return data({ denied, workspaceId: gate.workspaceId }, { headers });
  const env = context.get(appEnv);
  const workspace = resolvedWorkspace(gate);
  // The gate carries the manager decision the layout already resolved; the
  // member statements keep their own in-query manager predicate.
  if (!workspace.canManageMembers) throw new Response(null, { status: 403, headers });
  const actor = { userId: gate.userId, workspaceId: gate.workspaceId };
  try {
    const members = await access.listMembers(actor, workspace);
    const invitations = await listInvitations(database, workspace.id);
    const [serverRoles, canManageRoles] = await Promise.all([
      createWorkspaceRoleManagement(database).listRoles(actor),
      access.hasCapability(actor, 'workspace.roles.manage'),
    ]);
    return data({ workspace, members, invitations, viewerId: gate.userId, denied: null,
      passwordAuth: env.APP_PASSWORD_AUTH?.trim().toLowerCase() === 'on', canManageRoles,
      assignableRoles: serverRoles.map((role: RoleOption) => ({ id: role.id, name: role.name })) }, { headers });
  } catch (error) {
    if (error instanceof InvitationError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export async function action({ context, request, url }: Route.ActionArgs) {
  requireFeature(context, 'workspace.members');
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const env = context.get(appEnv);
  const gate = workspaceGate(context);
  // A copy: this action sets Retry-After, and revalidation loaders in the same
  // request share the gate headers.
  const headers = new Headers(gate.headers);
  const database = gate.database;
  const access = gate.access;
  const actor = { userId: gate.userId, workspaceId: gate.workspaceId };
  const origin = env.APP_ORIGIN?.trim() || url.origin;
  try {
    const workspace = await access.requireWorkspace(actor, 'manage-members');
    const parsed = await validateFormDataWithFieldErrors(membershipForm, await request.formData());
    if (!parsed.success) return data<MembershipResult>({
      error: Object.hasOwn(parsed.errors, 'email') ? 'invalid-email'
        : Object.hasOwn(parsed.errors, 'membershipId') ? 'invalid-member' : 'invalid-role',
    }, { status: 400, headers });
    if ('role' in parsed.data) {
      const submittedRole = parsed.data.role;
      const serverRoles = await createWorkspaceRoleManagement(database).listRoles(actor);
      if (!serverRoles.some((role: RoleOption) => role.id === submittedRole)) {
        return data<MembershipResult>({ error: 'invalid-role' }, { status: 400, headers });
      }
    }
    const guarded = await guardInvitationIntent(parsed.data.intent, {
      passwordAuth: env.APP_PASSWORD_AUTH?.trim().toLowerCase() === 'on',
      database, workspaceId: workspace.id, managerId: gate.userId, headers,
    });
    if (guarded) return data<MembershipResult>(guarded.result, { status: guarded.status, headers });
    if (parsed.data.intent === 'add') {
      await access.addMember({ ...actor, email: parsed.data.email, role: parsed.data.role });
      return data<MembershipResult>({ outcome: 'added' }, { headers });
    }
    if (parsed.data.intent === 'remove') {
      await access.removeMember({ ...actor, membershipId: parsed.data.membershipId });
      return data<MembershipResult>({ outcome: 'removed' }, { headers });
    }
    if (parsed.data.intent === 'invite') {
      const { rawToken } = await inviteMember(database, { workspaceId: workspace.id, managerRole: workspace.role,
        invitedByUserId: gate.userId, email: parsed.data.email, role: parsed.data.role });
      return data<MembershipResult>({ outcome: 'invited', link: invitationLink(origin, rawToken) }, { headers });
    }
    if (parsed.data.intent === 'cancel-invite') {
      await cancelInvitationForWorkspace(database, workspace.id, parsed.data.invitationId);
      return data<MembershipResult>({ outcome: 'invite-canceled' }, { headers });
    }
    if (parsed.data.intent === 'resend-invite') {
      const { rawToken } = await resendInvitationForWorkspace(database, workspace.id, parsed.data.invitationId);
      return data<MembershipResult>({ outcome: 'invite-resent', link: invitationLink(origin, rawToken) }, { headers });
    }
    await access.changeMemberRole({ ...actor, membershipId: parsed.data.membershipId, role: parsed.data.role });
    return data<MembershipResult>({ outcome: 'saved' }, { headers });
  } catch (error) {
    if (error instanceof WorkspaceAccessError) return data<MembershipResult>({ error: error.code }, { status: error.status, headers });
    if (error instanceof InvitationError) return data<MembershipResult>({ error: invitationErrorCode(error.code) }, { status: error.status, headers });
    return data<MembershipResult>({ error: 'unavailable' }, { status: 503, headers });
  }
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta() { return [{ title: 'Members · CivicSignal' }]; }

function MembershipFeedback({ result, language }: { result?: MembershipResult; language: Language }) {
  const t = copy[language];
  if (!result) return null;
  return <p className="workspace-feedback" role="status">
    {'error' in result ? t.errors[result.error] : t[result.outcome]}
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
    <NativeSelect id={`${id}-role`} name="role" defaultValue={roles.some((role: RoleOption) => role.id === 'member') ? 'member' : roles[0]?.id} size="touch" aria-describedby={`${id}-role-hint`}><RoleOptions roles={roles} language={language} /></NativeSelect>
    <p className="muted" id={`${id}-role-hint`}>{t.roleHint}</p>
    <Button type="submit" size="touch" pending={fetcher.state !== 'idle'} pendingLabel={t.saving}>{t.add}</Button>
    <MembershipFeedback result={fetcher.data} language={language} />
  </fetcher.Form>;
}

function InviteLink({ link, language }: { link: string; language: Language }) {
  const t = copy[language];
  const [notice, setNotice] = useState<'copied' | 'failed' | null>(null);
  return <div className="workspace-invite-link" role="status">
    <p>{t.linkOnce}</p>
    <Input readOnly value={link} aria-label={t.inviteLink} size="touch" onFocus={event => event.currentTarget.select()} />
    <div className="workspace-member-controls">
      <Button type="button" variant="outline" size="touch" onPress={async () => {
        try { await navigator.clipboard.writeText(link); setNotice('copied'); }
        catch { setNotice('failed'); }
      }}>{t.copyLink}</Button>
      {notice && <span className="muted">{notice === 'copied' ? t.linkCopied : t.linkCopyFailed}</span>}
    </div>
  </div>;
}

function InviteMemberForm({ roles, language, destination }: { roles: readonly RoleOption[]; language: Language; destination: string }) {
  const fetcher = useFetcher<typeof action>();
  const id = useId();
  const t = copy[language];
  const link = fetcher.data && 'link' in fetcher.data ? fetcher.data.link : null;
  return <fetcher.Form className="workspace-form" method="post" action={destination} aria-labelledby={`${id}-heading`}>
    <h3 id={`${id}-heading`}>{t.inviteTitle}</h3>
    <input type="hidden" name="intent" value="invite" />
    <label htmlFor={`${id}-email`}>{t.inviteEmail} ({t.required})</label>
    <Input id={`${id}-email`} name="email" type="email" required maxLength={254} size="touch" aria-describedby={`${id}-hint`} />
    <p className="muted" id={`${id}-hint`}>{t.inviteHint}</p>
    <label htmlFor={`${id}-role`}>{t.role}</label>
    <NativeSelect id={`${id}-role`} name="role" defaultValue={roles.some((role: RoleOption) => role.id === 'member') ? 'member' : roles[0]?.id} size="touch" aria-describedby={`${id}-role-hint`}><RoleOptions roles={roles} language={language} /></NativeSelect>
    <p className="muted" id={`${id}-role-hint`}>{t.roleHint}</p>
    <Button type="submit" size="touch" pending={fetcher.state !== 'idle'} pendingLabel={t.inviting}>{t.invite}</Button>
    <MembershipFeedback result={fetcher.data} language={language} />
    {link && <InviteLink link={link} language={language} />}
  </fetcher.Form>;
}

function InvitationAction({ intent, invitationId, label, variant, language, destination }: {
  intent: 'resend-invite' | 'cancel-invite'; invitationId: string; label: string;
  variant: 'outline' | 'ghost'; language: Language; destination: string;
}) {
  const fetcher = useFetcher<typeof action>();
  const t = copy[language];
  const link = fetcher.data && 'link' in fetcher.data ? fetcher.data.link : null;
  return <>
    <fetcher.Form method="post" action={destination}>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="invitationId" value={invitationId} />
      <Button type="submit" variant={variant} size="touch" pending={fetcher.state !== 'idle'}>{label}</Button>
    </fetcher.Form>
    <MembershipFeedback result={fetcher.data} language={language} />
    {link && <><p className="muted">{t.resendHint}</p><InviteLink link={link} language={language} /></>}
  </>;
}

function PendingInvitationRow({ invitation, language, destination }: {
  invitation: PendingInvitation; language: Language; destination: string;
}) {
  const t = copy[language];
  const role = workspaceRolesCopy[language][invitation.roleId] ?? invitation.roleId;
  const expires = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', { dateStyle: 'medium', timeZone: 'UTC' })
    .format(new Date(invitation.expiresAt));
  return <li>
    <div><strong>{invitation.email}</strong><p className="muted">{role} · {t.expires(expires)}</p></div>
    <div className="workspace-member-controls">
      <InvitationAction intent="resend-invite" invitationId={invitation.id} label={t.resend} variant="outline"
        language={language} destination={destination} />
      <InvitationAction intent="cancel-invite" invitationId={invitation.id} label={t.cancelInvite} variant="ghost"
        language={language} destination={destination} />
    </div>
  </li>;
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
  const { workspace, members, invitations, viewerId, passwordAuth, canManageRoles, assignableRoles: roles } = loaderData;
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
      {passwordAuth && <InviteMemberForm roles={roles} language={language} destination={destination} />}
      <MembershipFeedback result={removed ? removal.data : undefined} language={language} />
      <h2>{t.membersList}</h2>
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
      {passwordAuth && <>
        <h2>{t.pending}</h2>
        {invitations.length === 0 ? <p className="muted">{t.noPending}</p>
          : <ul className="workspace-list workspace-members">
            {invitations.map(invitation => <PendingInvitationRow key={invitation.id} invitation={invitation}
              language={language} destination={destination} />)}
          </ul>}
      </>}
      {target && !removed && <RemoveMemberDialog member={target} workspaceName={workspace.name} language={language}
        destination={destination} removal={removal} dismiss={() => setTarget(undefined)} />}
    </div>
  </section>;
}
