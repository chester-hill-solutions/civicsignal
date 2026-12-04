import { useId, useRef, useState, type Ref } from 'react';
import { validateFormData } from '@chester-hill-solutions/validation';
import { data, Link, useFetcher, type ShouldRevalidateFunctionArgs } from 'react-router';
import { readRequestBytes, RequestInputError } from '../../../../src/http';
import { createPolicyFiles, PolicyFileError, policyNoteForm } from '../../../../src/web/policy-files.server';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { appEnv, type AppEnv } from '../env.server';
import { localeHref, useAppLanguage } from '../root';
import { policyFileHref, workspaceHref } from '../workspace-copy';
import { WorkspaceStatuteLookup, type CitationFields, type LookupResponse } from '../workspace-statute-lookup';
import { statuteLookupForm, workspaceStatuteLookup } from '../workspace-statute.server';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-file';

const copy = {
  en: {
    notes: 'Shared notes', empty: 'No notes yet.', write: 'Add a note', note: 'Note (required)', citation: 'Citation', source: 'Source URL',
    sourceHint: 'To cite a source, enter both its citation and its HTTPS link.', add: 'Save note', saving: 'Saving…', saved: 'Note saved.',
    invalid: 'Enter a note and complete both citation fields if you include a source.', forbidden: 'Your role can read this file.',
    unavailable: 'Couldn’t save the note. Try again.', resubmit: 'Reload the file and try again.', former: 'Former user',
  },
  fr: {
    notes: 'Notes partagées', empty: 'Aucune note pour le moment.', write: 'Ajouter une note', note: 'Note (obligatoire)', citation: 'Référence', source: 'Adresse de la source',
    sourceHint: 'Pour citer une source, indiquez sa référence et son lien HTTPS.', add: 'Enregistrer la note', saving: 'Enregistrement…', saved: 'Note enregistrée.',
    invalid: 'Saisissez une note et remplissez les deux champs de référence si vous ajoutez une source.', forbidden: 'Votre rôle permet de consulter ce dossier.',
    unavailable: 'Impossible d’enregistrer la note. Réessayez.', resubmit: 'Rechargez le dossier et réessayez.', former: 'Ancien compte',
  },
};

type Language = keyof typeof copy;
type NoteResult = { outcome: 'saved' } | { error: 'invalid' | 'forbidden' | 'unavailable' | 'resubmit' };
type NotePrefill = { operationId: string; key: string; fields: CitationFields };

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const { user, headers, database } = await workspaceRequest(env, request, url);
  try {
    const record = await createPolicyFiles(database).read({ userId: user.id, workspaceId: params.workspaceId, fileId: params.fileId });
    const lookupAvailable = record.workspace.canWritePolicy && Boolean(workspaceStatuteLookup(env, params.workspaceId));
    return data({ ...record, lookupAvailable, operationId: crypto.randomUUID() }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

async function policyFormData(request: Request) {
  const bytes = await readRequestBytes(request, 64 * 1024, 'Use a policy file form.');
  const type = request.headers.get('Content-Type');
  if (!type) throw new RequestInputError('Use a policy file form.');
  try { return await new Response(bytes, { headers: { 'Content-Type': type } }).formData(); }
  catch { throw new RequestInputError('Use a policy file form.'); }
}

async function runLookup(env: AppEnv, files: ReturnType<typeof createPolicyFiles>, actor: {
  userId: string; workspaceId: string; fileId: string;
}, form: FormData, headers: Headers) {
  try {
    await files.requireLookupAccess(actor);
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
  const parsed = await validateFormData(statuteLookupForm, form);
  if (!parsed.success) return data<LookupResponse>({ lookup: { state: 'invalid' } }, { status: 400, headers });
  const lookup = workspaceStatuteLookup(env, actor.workspaceId);
  if (!lookup) return data<LookupResponse>({ lookup: { state: 'unavailable' } }, { status: 503, headers });
  return data<LookupResponse>({ lookup: await lookup(parsed.data) }, { headers });
}

export async function action({ context, request, url, params }: Route.ActionArgs) {
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const env = context.get(appEnv);
  const { user, headers, database } = await workspaceRequest(env, request, url);
  const actor = { userId: user.id, workspaceId: params.workspaceId, fileId: params.fileId };
  const files = createPolicyFiles(database);
  let form: FormData;
  try { form = await policyFormData(request); }
  catch (error) {
    const status = error instanceof RequestInputError ? error.status : 400;
    return data<NoteResult>({ error: 'invalid' }, { status, headers });
  }
  if (form.get('intent') === 'lookup') return runLookup(env, files, actor, form, headers);
  try {
    const parsed = await validateFormData(policyNoteForm, form);
    if (!parsed.success) return data<NoteResult>({ error: 'invalid' }, { status: 400, headers });
    await files.addNote({ ...actor, ...parsed.data });
    return data<NoteResult>({ outcome: 'saved' }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) {
      if (error.code === 'not-found') throw new Response(null, { status: 404, headers });
      return data<NoteResult>({ error: error.code === 'invalid' ? 'invalid' : 'resubmit' }, { status: error.status, headers });
    }
    if (error instanceof WorkspaceAccessError && error.status === 403) {
      return data<NoteResult>({ error: 'forbidden' }, { status: 403, headers });
    }
    if (error instanceof WorkspaceAccessError && error.status === 404) throw new Response(null, { status: 404, headers });
    return data<NoteResult>({ error: 'unavailable' }, { status: 503, headers });
  }
}

export function shouldRevalidate({ formData, currentUrl, nextUrl, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  // A lookup changes no notes. Keep the operation ID and any unsaved note text in place.
  if (formData?.get('intent') === 'lookup' && currentUrl.href === nextUrl.href) return false;
  return defaultShouldRevalidate;
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta() { return [{ title: 'Policy file · CivicSignal' }]; }

function NoteForm({ language, operationId, destination, prefill, bodyRef }: {
  language: Language; operationId: string; destination: string; prefill: NotePrefill | null; bodyRef: Ref<HTMLTextAreaElement>;
}) {
  const t = copy[language];
  const id = useId();
  const fetcher = useFetcher<NoteResult>();
  const result = fetcher.data;
  return <fetcher.Form className="workspace-form" method="post" action={destination} aria-labelledby={`${id}-heading`}>
    <h3 id={`${id}-heading`}>{t.write}</h3>
    <input type="hidden" name="operationId" value={operationId} />
    <div className="workspace-note-fields" key={operationId}>
      <label htmlFor={`${id}-note`}>{t.note}</label>
      <Textarea ref={bodyRef} id={`${id}-note`} name="body" required maxLength={4000} rows={4} />
      <p className="muted" id={`${id}-source-hint`}>{t.sourceHint}</p>
      <div className="workspace-note-fields" key={prefill?.key ?? operationId}>
        <label htmlFor={`${id}-citation`}>{t.citation}</label>
        <Input id={`${id}-citation`} name="citation" maxLength={240} size="touch" aria-describedby={`${id}-source-hint`}
          defaultValue={prefill?.fields.citation} />
        <label htmlFor={`${id}-url`}>{t.source}</label>
        <Input id={`${id}-url`} name="sourceUrl" type="url" maxLength={1500} size="touch" aria-describedby={`${id}-source-hint`}
          defaultValue={prefill?.fields.sourceUrl} />
      </div>
    </div>
    <Button type="submit" size="touch" pending={fetcher.state !== 'idle'} pendingLabel={t.saving}>{t.add}</Button>
    <p role="status">{result && ('error' in result ? t[result.error] : t.saved)}</p>
  </fetcher.Form>;
}

export default function PolicyFile({ loaderData: { workspace, file, notes, lookupAvailable, operationId } }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  const [prefill, setPrefill] = useState<NotePrefill | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const destination = localeHref(policyFileHref(workspace.id, file.id), language);
  const time = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  });
  return <section className="workspace-page" aria-labelledby="policy-file-title">
    <header className="workspace-file-heading">
      <Link to={localeHref(workspaceHref(workspace.id), language)}>{workspace.name}</Link>
      <h1 id="policy-file-title">{file.title}</h1>
    </header>
    {lookupAvailable && <WorkspaceStatuteLookup language={language} destination={destination} onCite={fields => {
      setPrefill({ operationId, key: crypto.randomUUID(), fields });
      bodyRef.current?.focus();
    }} />}
    <section className="workspace-section" aria-labelledby="policy-notes-title">
      <h2 id="policy-notes-title">{t.notes}</h2>
      {notes.length ? <ol className="workspace-list policy-notes">
        {notes.map(note => <li key={note.id}>
          <p><strong>{note.author ?? t.former}</strong> <time dateTime={new Date(note.createdAt).toISOString()}>{time.format(note.createdAt)}</time></p>
          <p className="policy-note-body">{note.body}</p>
          {note.sourceUrl && note.citation && <p><a href={note.sourceUrl}>{note.citation}</a></p>}
        </li>)}
      </ol> : <p className="muted">{t.empty}</p>}
      {workspace.canWritePolicy && <NoteForm language={language} operationId={operationId} destination={destination}
        prefill={prefill?.operationId === operationId ? prefill : null} bodyRef={bodyRef} />}
    </section>
  </section>;
}
