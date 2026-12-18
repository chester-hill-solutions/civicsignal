import { validateFormDataWithFieldErrors } from '@chester-hill-solutions/validation';
import { useEffect, useId, useRef, useState } from 'react';
import { data, Link, useFetcher } from 'react-router';
import { z } from 'zod';
import {
  AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../components/ui/empty';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { appEnv, type AppEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, requireFeature, workspaceGate } from '../middleware.server';
import { localeHref, useAppLanguage } from '../root';
import { workspaceHref } from '../workspace-paths';
import { workspaceReadError } from '../workspace.server';
import { DEFAULT_ROTATE_OVERLAP_HOURS, MAX_ROTATE_OVERLAP_HOURS } from '../workspace-keys';
import {
  KeyStoreError, listWorkspaceKeys,
  mintWorkspaceKey, revokeWorkspaceKey, rotateWorkspaceKey, type KeyErrorCode, type KeyReveal, type KeySummary,
} from '../workspace-keys.server';
import '../pipeline-catalogue.css';
import type { Route } from './+types/workspace-keys';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.api_keys')];

const copy = {
  en: {
    keys: 'API keys',
    lead: 'Keys let a server or an agent call the CivicSignal API for this workspace.',
    securityNote: 'The full key is shown once when created or rotated. After that, only its prefix is listed.',
    name: 'Key name', required: 'required', kind: 'Key type', server: 'Server', temporary: 'Temporary',
    expires: 'Expires', mintTitle: 'Create a key', mint: 'Create key', minting: 'Creating…',
    tableTitle: 'Keys', actions: 'Actions',
    emptyTitle: 'No keys yet',
    empty: 'Create a key when a server or an agent needs to call the API for this workspace.',
    colName: 'Name', colPrefix: 'Prefix', colKind: 'Type', colStatus: 'Status', colCreated: 'Created',
    colExpires: 'Expires', colLastUsed: 'Last used', never: 'Never', notUsed: 'Not yet used',
    status: { active: 'Active', expired: 'Expired', revoked: 'Revoked' },
    kinds: { server: 'Server', temporary: 'Temporary', legacy: 'Legacy' },
    revoke: 'Revoke', revoking: 'Revoking…',
    revokeTitle: (name: string) => `Revoke ${name}?`,
    revokeDescription: 'Requests with this key stop working immediately. This cannot be undone.',
    rotate: 'Rotate', rotating: 'Rotating…',
    rotateTitle: (name: string) => `Rotate ${name}?`,
    rotateDescription: 'A replacement key with the same name is created. The old key keeps working until the overlap ends.',
    overlap: 'Old key overlap', overlapHint: 'Choose how long the old key keeps working. 0 revokes it immediately.',
    hours: (hours: number) => hours === 0 ? 'Immediately' : hours === 1 ? '1 hour' : `${hours} hours`,
    revealTitle: 'Your new key',
    revealOnce: 'Copy this key now. It cannot be shown again.',
    revealAck: 'I have stored the key', copy: 'Copy', copied: 'Copied', copyFailed: 'Select the key and copy it manually.',
    oldExpires: (date: string) => `The old key stops working on ${date}.`,
    minted: 'Key created.', rotated: 'Key rotated.', revoked: 'Key revoked.', cancel: 'Cancel',
    errors: {
      forbidden: 'You don’t have permission to manage this workspace’s keys.',
      'not-found': 'That key was not found.',
      'workspace-disabled': 'This workspace is disabled.',
      'invalid-name': 'Enter a key name of 1 to 200 printable characters.',
      'invalid-expiry': 'Choose a valid expiry between 1 hour and 30 days from now.',
      'invalid-key': 'That key can’t be used for this action.',
      'key-limit': 'This workspace already has 10 active keys. Revoke one before creating another.',
      limited: 'Too many key changes. Try again later.',
      unavailable: 'Couldn’t manage keys right now. Try again.',
    } satisfies Record<KeyResultError, string>,
  },
  fr: {
    keys: 'Clés API',
    lead: 'Les clés permettent à un serveur ou à un agent d’appeler l’API CivicSignal pour cet espace de travail.',
    securityNote: 'La clé complète n’est affichée qu’une fois à la création ou au renouvellement. Ensuite, seul son préfixe est indiqué.',
    name: 'Nom de la clé', required: 'obligatoire', kind: 'Type de clé', server: 'Serveur', temporary: 'Temporaire',
    expires: 'Expiration', mintTitle: 'Créer une clé', mint: 'Créer la clé', minting: 'Création…',
    tableTitle: 'Clés', actions: 'Actions',
    emptyTitle: 'Aucune clé pour l’instant',
    empty: 'Créez une clé lorsqu’un serveur ou un agent doit appeler l’API pour cet espace de travail.',
    colName: 'Nom', colPrefix: 'Préfixe', colKind: 'Type', colStatus: 'État', colCreated: 'Créée',
    colExpires: 'Expire', colLastUsed: 'Dernière utilisation', never: 'Jamais', notUsed: 'Pas encore utilisée',
    status: { active: 'Active', expired: 'Expirée', revoked: 'Révoquée' },
    kinds: { server: 'Serveur', temporary: 'Temporaire', legacy: 'Héritée' },
    revoke: 'Révoquer', revoking: 'Révocation…',
    revokeTitle: (name: string) => `Révoquer ${name} ?`,
    revokeDescription: 'Les requêtes avec cette clé cesseront immédiatement de fonctionner. Cette action est irréversible.',
    rotate: 'Renouveler', rotating: 'Renouvellement…',
    rotateTitle: (name: string) => `Renouveler ${name} ?`,
    rotateDescription: 'Une clé de remplacement portant le même nom sera créée. L’ancienne clé continuera de fonctionner jusqu’à la fin du chevauchement.',
    overlap: 'Chevauchement de l’ancienne clé', overlapHint: 'Choisissez combien de temps l’ancienne clé reste valide. 0 la révoque immédiatement.',
    hours: (hours: number) => hours === 0 ? 'Immédiatement' : hours === 1 ? '1 heure' : `${hours} heures`,
    revealTitle: 'Votre nouvelle clé',
    revealOnce: 'Copiez cette clé maintenant. Elle ne pourra plus être affichée.',
    revealAck: 'J’ai enregistré la clé', copy: 'Copier', copied: 'Copié', copyFailed: 'Sélectionnez la clé et copiez-la manuellement.',
    oldExpires: (date: string) => `L’ancienne clé cessera de fonctionner le ${date}.`,
    minted: 'Clé créée.', rotated: 'Clé renouvelée.', revoked: 'Clé révoquée.', cancel: 'Annuler',
    errors: {
      forbidden: 'Vous n’avez pas la permission de gérer les clés de cet espace.',
      'not-found': 'Cette clé est introuvable.',
      'workspace-disabled': 'Cet espace de travail est désactivé.',
      'invalid-name': 'Saisissez un nom de clé de 1 à 200 caractères imprimables.',
      'invalid-expiry': 'Choisissez une expiration valide entre 1 heure et 30 jours.',
      'invalid-key': 'Cette clé ne peut pas être utilisée pour cette action.',
      'key-limit': 'Cet espace a déjà 10 clés actives. Révoquez-en une avant d’en créer une autre.',
      limited: 'Trop de modifications de clés. Réessayez plus tard.',
      unavailable: 'Impossible de gérer les clés pour le moment. Réessayez.',
    } satisfies Record<KeyResultError, string>,
  },
};

type Language = keyof typeof copy;

/** The store's codes plus the route-level role denial. */
type KeyResultError = KeyErrorCode | 'forbidden';
type KeyResult =
  | { outcome: 'minted' | 'rotated'; key: KeyReveal; oldKeyExpiresAt?: number }
  | { outcome: 'revoked'; keyId: string }
  | { error: KeyResultError };

const keyId = z.string().trim().min(1).max(200);
const epochMs = z.preprocess(value => {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const trimmed = value.trim();
  const parsed = /^\d+$/u.test(trimmed) ? Number(trimmed) : Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : value;
}, z.number().int().positive().optional());
const keyForm = z.discriminatedUnion('intent', [
  z.object({ intent: z.literal('mint'), name: z.string().trim().min(1).max(200),
    kind: z.enum(['server', 'temporary']), expiresAt: epochMs }),
  z.object({ intent: z.literal('revoke'), keyId }),
  z.object({ intent: z.literal('rotate'), keyId, overlapHours: z.coerce.number().int().min(0).max(MAX_ROTATE_OVERLAP_HOURS) }),
]);

function storeFor(env: AppEnv, database: D1Database) {
  // Keys live in the API's auth store; rate-limit counters and the key audit
  // trail live in Home's app auth store.
  return env.API_AUTH_DB ? { keys: env.API_AUTH_DB, app: database } : null;
}

function validationError(errors: Record<string, string[]>): KeyResultError {
  if (errors.expiresAt || errors.overlapHours) return 'invalid-expiry';
  if (errors.keyId || errors.intent || errors.kind) return 'invalid-key';
  return 'invalid-name';
}

export async function loader({ context }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  // Rollout flag first: off means 404 before authentication or any store read.
  if (env.WORKSPACE_API_KEYS !== 'on') throw new Response(null, { status: 404 });
  const gate = workspaceGate(context);
  const denied = featureDenial(context, 'workspace.api_keys');
  if (denied) return data({ denied, workspaceId: gate.workspaceId }, { headers: gate.headers });
  const { headers, database, access } = gate;
  let workspace;
  try {
    workspace = await access.requireWorkspace({ userId: gate.userId, workspaceId: gate.workspaceId }, 'manage-members');
  } catch (error) {
    return workspaceReadError(error, headers);
  }
  const store = storeFor(env, database);
  if (!store) throw new Response(null, { status: 503, headers });
  try {
    const keys = await listWorkspaceKeys(store, workspace.id);
    return data({ workspace, role: workspace.role, keys, denied: null }, { headers });
  } catch (error) {
    if (error instanceof KeyStoreError) throw new Response(null, { status: error.status, headers });
    throw error;
  }
}

export async function action({ context, request }: Route.ActionArgs) {
  const env = context.get(appEnv);
  if (env.WORKSPACE_API_KEYS !== 'on') throw new Response(null, { status: 404 });
  requireFeature(context, 'workspace.api_keys');
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const gate = workspaceGate(context);
  const { headers, database, access } = gate;
  const store = storeFor(env, database);
  if (!store) return data<KeyResult>({ error: 'unavailable' }, { status: 503, headers });
  let workspace;
  try {
    workspace = await access.requireWorkspace({ userId: gate.userId, workspaceId: gate.workspaceId }, 'manage-members');
  } catch (error) {
    if (error instanceof WorkspaceAccessError) {
      const code: KeyResultError = error.code === 'forbidden' || error.code === 'not-found' ? error.code : 'unavailable';
      return data<KeyResult>({ error: code }, { status: error.status, headers });
    }
    return data<KeyResult>({ error: 'unavailable' }, { status: 503, headers });
  }
  try {
    const parsed = await validateFormDataWithFieldErrors(keyForm, await request.formData());
    if (!parsed.success) return data<KeyResult>({ error: validationError(parsed.errors) }, { status: 400, headers });
    const actor = { workspaceId: workspace.id, actorUserId: gate.userId, sourceIp: request.headers.get('cf-connecting-ip') ?? null };
    if (parsed.data.intent === 'mint') {
      const key = await mintWorkspaceKey(store, { ...actor, name: parsed.data.name, kind: parsed.data.kind, expiresAt: parsed.data.expiresAt ?? null });
      return data<KeyResult>({ outcome: 'minted', key }, { headers });
    }
    if (parsed.data.intent === 'revoke') {
      const revoked = await revokeWorkspaceKey(store, { ...actor, keyId: parsed.data.keyId });
      return data<KeyResult>({ outcome: 'revoked', keyId: revoked.keyId }, { headers });
    }
    const { key, oldKeyExpiresAt } = await rotateWorkspaceKey(store, { ...actor, keyId: parsed.data.keyId, overlapHours: parsed.data.overlapHours });
    return data<KeyResult>({ outcome: 'rotated', key, oldKeyExpiresAt }, { headers });
  } catch (error) {
    if (error instanceof KeyStoreError) {
      const errorHeaders = new Headers(headers);
      if (error.status === 429 && error.retryAfterSeconds !== undefined) errorHeaders.set('Retry-After', String(error.retryAfterSeconds));
      return data<KeyResult>({ error: error.code }, { status: error.status, headers: errorHeaders });
    }
    return data<KeyResult>({ error: 'unavailable' }, { status: 503, headers });
  }
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta() { return [{ title: 'API keys · CivicSignal' }]; }

function formatDate(value: number, language: Language): string {
  return new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC', timeZoneName: 'short',
  }).format(new Date(value));
}

function KeyFeedback({ result, language }: { result?: KeyResult; language: Language }) {
  const t = copy[language];
  if (!result) return null;
  if ('error' in result) return <p className="workspace-feedback" role="alert">{t.errors[result.error]}</p>;
  const message = result.outcome === 'minted' ? t.minted : result.outcome === 'rotated' ? t.rotated : t.revoked;
  return <p className="workspace-feedback" role="status">{message}</p>;
}

function CopyKey({ value, language }: { value: string; language: Language }) {
  const t = copy[language];
  const [notice, setNotice] = useState<'copied' | 'failed' | null>(null);
  return <>
    <Button type="button" variant="outline" size="touch" onPress={async () => {
      try { await navigator.clipboard.writeText(value); setNotice('copied'); }
      catch { setNotice('failed'); }
    }}>{t.copy}</Button>
    {notice && <span className="muted" role="status">{notice === 'copied' ? t.copied : t.copyFailed}</span>}
  </>;
}

function KeyRevealPanel({ reveal, oldKeyExpiresAt, language, onDismiss }: {
  reveal: KeyReveal; oldKeyExpiresAt?: number; language: Language; onDismiss: () => void;
}) {
  const t = copy[language];
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <section className="workspace-notice" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`} ref={heading} tabIndex={-1}>{t.revealTitle}</h3>
    <p id={`${id}-once`}>{t.revealOnce}</p>
    <Input readOnly value={reveal.rawKey} aria-label={t.revealTitle} aria-describedby={`${id}-once`} size="touch" onFocus={event => event.currentTarget.select()} />
    {oldKeyExpiresAt !== undefined && <p className="muted">{t.oldExpires(formatDate(oldKeyExpiresAt, language))}</p>}
    <div className="workspace-member-controls">
      <CopyKey value={reveal.rawKey} language={language} />
      <Button type="button" size="touch" onPress={onDismiss}>{t.revealAck}</Button>
    </div>
  </section>;
}

function MintKeyForm({ language, destination }: { language: Language; destination: string }) {
  const fetcher = useFetcher<typeof action>();
  const id = useId();
  const t = copy[language];
  const [kind, setKind] = useState<'server' | 'temporary'>('server');
  const [expiresAt, setExpiresAt] = useState('');
  const [dismissed, setDismissed] = useState<string>();
  const result = fetcher.data;
  const reveal = result && 'outcome' in result && (result.outcome === 'minted' || result.outcome === 'rotated') ? result.key : null;
  const shown = reveal && reveal.id !== dismissed ? reveal : null;
  return <fetcher.Form className="workspace-form" method="post" action={destination} aria-labelledby={`${id}-heading`}>
    <h3 id={`${id}-heading`}>{t.mintTitle}</h3>
    <input type="hidden" name="intent" value="mint" />
    <label htmlFor={`${id}-name`}>{t.name} ({t.required})</label>
    <Input id={`${id}-name`} name="name" required maxLength={200} size="touch" />
    <label htmlFor={`${id}-kind`}>{t.kind}</label>
    <NativeSelect id={`${id}-kind`} name="kind" size="touch" value={kind}
      onChange={event => setKind(event.currentTarget.value === 'temporary' ? 'temporary' : 'server')}>
      <option value="server">{t.server}</option>
      <option value="temporary">{t.temporary}</option>
    </NativeSelect>
    {kind === 'temporary' && <>
      <label htmlFor={`${id}-expires`}>{t.expires}</label>
      <Input id={`${id}-expires`} type="datetime-local" size="touch" onChange={event => {
        const value = event.currentTarget.value;
        setExpiresAt(value ? String(new Date(value).getTime()) : '');
      }} />
      <input type="hidden" name="expiresAt" value={expiresAt} />
    </>}
    <Button type="submit" size="touch" pending={fetcher.state !== 'idle'} pendingLabel={t.minting}>{t.mint}</Button>
    <KeyFeedback result={result} language={language} />
    {shown && <KeyRevealPanel key={shown.id} reveal={shown} language={language} onDismiss={() => setDismissed(shown.id)} />}
  </fetcher.Form>;
}

function RotateKeyDialog({ target, language, destination, rotation, dismiss }: {
  target: KeySummary; language: Language; destination: string;
  rotation: ReturnType<typeof useFetcher<typeof action>>; dismiss: () => void;
}) {
  const id = useId();
  const t = copy[language];
  const [overlap, setOverlap] = useState(String(DEFAULT_ROTATE_OVERLAP_HOURS));
  const result = rotation.data;
  const rotated = result && 'outcome' in result && result.outcome === 'rotated' ? result : null;
  const overlaps = [...new Set([0, 1, 6, 12, DEFAULT_ROTATE_OVERLAP_HOURS, 48, MAX_ROTATE_OVERLAP_HOURS])].sort((a, b) => a - b);
  return <AlertDialogContent isOpen onOpenChange={open => { if (!open) dismiss(); }}>
    <AlertDialogHeader>
      <AlertDialogTitle>{t.rotateTitle(target.name)}</AlertDialogTitle>
      <AlertDialogDescription>{t.rotateDescription}</AlertDialogDescription>
    </AlertDialogHeader>
    {rotated ? <KeyRevealPanel key={rotated.key.id} reveal={rotated.key} oldKeyExpiresAt={rotated.oldKeyExpiresAt} language={language} onDismiss={dismiss} /> :
      <rotation.Form method="post" action={destination} aria-label={t.rotate}>
        <input type="hidden" name="intent" value="rotate" />
        <input type="hidden" name="keyId" value={target.id} />
        <label htmlFor={`${id}-overlap`}>{t.overlap}</label>
        <NativeSelect id={`${id}-overlap`} name="overlapHours" size="touch" value={overlap}
          onChange={event => setOverlap(event.currentTarget.value)}>
          {overlaps.map(hours => <option key={hours} value={hours}>{t.hours(hours)}</option>)}
        </NativeSelect>
        <p className="muted">{t.overlapHint}</p>
        <KeyFeedback result={result} language={language} />
        <AlertDialogFooter>
          <AlertDialogCancel type="button" size="touch" autoFocus>{t.cancel}</AlertDialogCancel>
          <Button type="submit" size="touch" pending={rotation.state !== 'idle'} pendingLabel={t.rotating}>{t.rotate}</Button>
        </AlertDialogFooter>
      </rotation.Form>}
  </AlertDialogContent>;
}

function RevokeKeyDialog({ target, language, destination, revocation, dismiss }: {
  target: KeySummary; language: Language; destination: string;
  revocation: ReturnType<typeof useFetcher<typeof action>>; dismiss: () => void;
}) {
  const t = copy[language];
  return <AlertDialogContent isOpen onOpenChange={open => { if (!open) dismiss(); }}>
    <AlertDialogHeader>
      <AlertDialogTitle>{t.revokeTitle(target.name)}</AlertDialogTitle>
      <AlertDialogDescription>{t.revokeDescription}</AlertDialogDescription>
    </AlertDialogHeader>
    <revocation.Form method="post" action={destination} aria-label={t.revoke}>
      <input type="hidden" name="intent" value="revoke" />
      <input type="hidden" name="keyId" value={target.id} />
      <KeyFeedback result={revocation.data} language={language} />
      <AlertDialogFooter>
        <AlertDialogCancel type="button" size="touch" autoFocus>{t.cancel}</AlertDialogCancel>
        <Button type="submit" variant="destructive" size="touch" pending={revocation.state !== 'idle'} pendingLabel={t.revoking}>{t.revoke}</Button>
      </AlertDialogFooter>
    </revocation.Form>
  </AlertDialogContent>;
}

export default function WorkspaceKeys({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].keys} language={language} />;
  const { workspace, keys } = loaderData;
  const t = copy[language];
  const workspacePath = workspaceHref(workspace.id);
  const destination = localeHref(`${workspacePath}/keys`, language);
  const revocation = useFetcher<typeof action>();
  const rotation = useFetcher<typeof action>();
  const [revokeTarget, setRevokeTarget] = useState<KeySummary>();
  const [rotateTarget, setRotateTarget] = useState<KeySummary>();
  const revoked = revocation.state === 'idle' && revocation.data && 'outcome' in revocation.data && revocation.data.outcome === 'revoked';
  return <section className="workspace-page" aria-labelledby="workspace-title">
    <header className="workspace-file-heading">
      <Link to={localeHref(workspacePath, language)}>{workspace.name}</Link>
      <h1 id="workspace-title">{t.keys}</h1>
      <p className="muted">{t.lead}</p>
      <p className="muted">{t.securityNote}</p>
    </header>
    <div className="workspace-section">
      <MintKeyForm language={language} destination={destination} />
      <h2>{t.tableTitle}</h2>
      {keys.length === 0
        ? <Empty><EmptyHeader><EmptyTitle>{t.emptyTitle}</EmptyTitle><EmptyDescription>{t.empty}</EmptyDescription></EmptyHeader></Empty>
        : <Table data-control-table aria-label={t.tableTitle}>
          <TableHeader><TableRow>
            <TableHead scope="col">{t.colName}</TableHead>
            <TableHead scope="col">{t.colPrefix}</TableHead>
            <TableHead scope="col">{t.colKind}</TableHead>
            <TableHead scope="col">{t.colStatus}</TableHead>
            <TableHead scope="col">{t.colCreated}</TableHead>
            <TableHead scope="col">{t.colExpires}</TableHead>
            <TableHead scope="col">{t.colLastUsed}</TableHead>
            <TableHead scope="col"><span className="sr-only">{t.actions}</span></TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {keys.map(key => <TableRow key={key.id}>
              <TableHead scope="row">{key.name}</TableHead>
              <TableCell data-label={t.colPrefix}><code>{key.displayPrefix}</code></TableCell>
              <TableCell data-label={t.colKind}>{t.kinds[key.kind]}</TableCell>
              <TableCell data-label={t.colStatus}>
                <Badge variant={key.status === 'active' ? 'ok' : key.status === 'expired' ? 'warn' : 'muted'}>
                  {t.status[key.status]}
                </Badge>
              </TableCell>
              <TableCell data-label={t.colCreated}>{formatDate(key.createdAt, language)}</TableCell>
              <TableCell data-label={t.colExpires}>{key.expiresAt === null ? t.never : formatDate(key.expiresAt, language)}</TableCell>
              <TableCell data-label={t.colLastUsed}>{key.lastUsedAt === null ? t.notUsed : formatDate(key.lastUsedAt, language)}</TableCell>
              <TableCell data-label={t.actions}>
                {key.status !== 'revoked' && <div className="workspace-member-controls">
                  {key.kind === 'server' && key.status === 'active' && <Button variant="outline" size="touch"
                    onPress={() => { rotation.reset(); setRotateTarget(key); }}>
                    {t.rotate}<span className="sr-only"> · {key.name}</span>
                  </Button>}
                  <Button variant="ghost" size="touch" isDisabled={revocation.state !== 'idle'}
                    onPress={() => { revocation.reset(); setRevokeTarget(key); }}>
                    {t.revoke}<span className="sr-only"> · {key.name}</span>
                  </Button>
                </div>}
              </TableCell>
            </TableRow>)}
          </TableBody>
        </Table>}
      <KeyFeedback result={revoked ? revocation.data : undefined} language={language} />
      {revokeTarget && !revoked && <RevokeKeyDialog target={revokeTarget} language={language} destination={destination}
        revocation={revocation} dismiss={() => { setRevokeTarget(undefined); revocation.reset(); }} />}
      {rotateTarget && <RotateKeyDialog target={rotateTarget} language={language} destination={destination}
        rotation={rotation} dismiss={() => { setRotateTarget(undefined); rotation.reset(); }} />}
    </div>
  </section>;
}