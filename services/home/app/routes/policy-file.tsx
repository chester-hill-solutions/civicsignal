import { useId } from 'react';
import { validateFormData } from '@chester-hill-solutions/validation';
import { data, Link, useFetcher } from 'react-router';
import { createPolicyFiles, PolicyFileError, policyNoteForm } from '../../../../src/web/policy-files.server';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { appEnv } from '../env.server';
import { localeHref, useAppLanguage } from '../root';
import { policyFileHref, workspaceHref } from '../workspace-copy';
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

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const { user, headers, database } = await workspaceRequest(context.get(appEnv), request, url);
  try {
    const record = await createPolicyFiles(database).read({ userId: user.id, workspaceId: params.workspaceId, fileId: params.fileId });
    return data({ ...record, operationId: crypto.randomUUID() }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export async function action({ context, request, url, params }: Route.ActionArgs) {
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const { user, headers, database } = await workspaceRequest(context.get(appEnv), request, url);
  try {
    const parsed = await validateFormData(policyNoteForm, await request.formData());
    if (!parsed.success) return data<NoteResult>({ error: 'invalid' }, { status: 400, headers });
    await createPolicyFiles(database).addNote({ userId: user.id, workspaceId: params.workspaceId, fileId: params.fileId, ...parsed.data });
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

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta() { return [{ title: 'Policy file · CivicSignal' }]; }

function NoteForm({ language, operationId, destination }: { language: Language; operationId: string; destination: string }) {
  const t = copy[language];
  const id = useId();
  const fetcher = useFetcher<typeof action>();
  const result = fetcher.data;
  return <fetcher.Form className="workspace-form" method="post" action={destination} aria-labelledby={`${id}-heading`}>
    <h3 id={`${id}-heading`}>{t.write}</h3>
    <input type="hidden" name="operationId" value={operationId} />
    <div className="workspace-note-fields" key={operationId}>
      <label htmlFor={`${id}-note`}>{t.note}</label>
      <Textarea id={`${id}-note`} name="body" required maxLength={4000} rows={4} />
      <p className="muted" id={`${id}-source-hint`}>{t.sourceHint}</p>
      <label htmlFor={`${id}-citation`}>{t.citation}</label>
      <Input id={`${id}-citation`} name="citation" maxLength={240} size="touch" aria-describedby={`${id}-source-hint`} />
      <label htmlFor={`${id}-url`}>{t.source}</label>
      <Input id={`${id}-url`} name="sourceUrl" type="url" maxLength={1500} size="touch" aria-describedby={`${id}-source-hint`} />
    </div>
    <Button type="submit" size="touch" pending={fetcher.state !== 'idle'} pendingLabel={t.saving}>{t.add}</Button>
    <p role="status">{result && ('error' in result ? t[result.error] : t.saved)}</p>
  </fetcher.Form>;
}

export default function PolicyFile({ loaderData: { workspace, file, notes, operationId } }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  const time = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  });
  return <section className="workspace-page" aria-labelledby="policy-file-title">
    <header className="workspace-file-heading">
      <Link to={localeHref(workspaceHref(workspace.id), language)}>{workspace.name}</Link>
      <h1 id="policy-file-title">{file.title}</h1>
    </header>
    <section className="workspace-section" aria-labelledby="policy-notes-title">
      <h2 id="policy-notes-title">{t.notes}</h2>
      {notes.length ? <ol className="workspace-list policy-notes">
        {notes.map(note => <li key={note.id}>
          <p><strong>{note.author ?? t.former}</strong> <time dateTime={new Date(note.createdAt).toISOString()}>{time.format(note.createdAt)}</time></p>
          <p className="policy-note-body">{note.body}</p>
          {note.sourceUrl && note.citation && <p><a href={note.sourceUrl}>{note.citation}</a></p>}
        </li>)}
      </ol> : <p className="muted">{t.empty}</p>}
      {workspace.canWritePolicy && <NoteForm language={language} operationId={operationId}
        destination={localeHref(policyFileHref(workspace.id, file.id), language)} />}
    </section>
  </section>;
}
