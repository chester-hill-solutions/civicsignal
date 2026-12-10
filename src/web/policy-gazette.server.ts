import { createPolicyFiles, PolicyFileError } from './policy-files.server';
import { allowedWorkspaceMember } from './workspace-permissions';
import type { ResolvedWorkspace } from './workspace-access.server';
import { textSha256 } from '../corpora/text-store';
import { parseGazetteRecordId } from '../corpora/gazette';
import { gazetteLanguages, gazetteLiveSaveForm, gazettePage, isOfficialGazetteUrl, type GazetteLanguage, type GazettePage, type GazetteReference, type GazetteWatch } from './policy-gazette';

type FileActor = { userId: string; workspaceId: string; fileId: string };
type LaneActor = FileActor & { language: GazetteLanguage; version: string };
type LaneRow = Omit<GazetteWatch, 'page'> & { latestPage: string | null };
type ReferenceRow = Omit<GazetteReference, 'gazette'> & GazetteReference['gazette'];
type Lease = LaneActor & { leaseId: string };
const readable = allowedWorkspaceMember('workspace.read');
const writable = `${readable} AND ${allowedWorkspaceMember('workspace.policy.write')}`;
const actorArgs = ({ workspaceId, userId, fileId }: FileActor) => [workspaceId, userId, fileId] as const;

function readPage(raw: string | null, row: Pick<LaneRow, 'term' | 'language'>) {
  if (!raw) return null;
  try {
    const result = gazettePage.safeParse(JSON.parse(raw));
    return result.success && result.data.language === row.language && result.data.term === row.term ? result.data : null;
  } catch {
    return null;
  }
}

export function createPolicyGazette(database: D1Database) {
  const files = createPolicyFiles(database);

  async function references(actor: FileActor, eventKeys?: readonly string[]): Promise<GazetteReference[]> {
    const rows = await database.prepare(`SELECT event_key AS sourceId, language, label AS citation, source_url AS sourceUrl,
        part, kind, publication_date AS publicationDate, observed_at AS observedAt
      FROM policy_file_gazette_reference WHERE workspace_id = ?1 AND file_id = ?3 AND ${readable}
      ${eventKeys ? 'AND event_key IN (SELECT value FROM json_each(?4))' : ''}
      ORDER BY saved_at DESC, event_key`).bind(...actorArgs(actor), ...(eventKeys ? [JSON.stringify(eventKeys)] : [])).all<ReferenceRow>();
    return rows.results.map(({ part, kind, publicationDate, observedAt, ...source }) => ({
      ...source, gazette: { part, kind, publicationDate, observedAt },
    }));
  }

  async function read(actor: FileActor, resolved?: ResolvedWorkspace) {
    const record = await files.readFile(actor, resolved);
    const [lanes, saved] = await Promise.all([
      database.prepare(`SELECT language, term, version, page_id AS pageId, latest_page AS latestPage
        FROM policy_file_gazette_watch WHERE workspace_id = ?1 AND file_id = ?3 AND ${readable}
        ORDER BY language`).bind(...actorArgs(actor)).all<LaneRow>(), references(actor),
    ]);
    return { ...record, watches: lanes.results.map(({ latestPage, ...row }) => ({ ...row, page: readPage(latestPage, row) })),
      savedKeys: saved.map(source => source.sourceId) };
  }

  async function saveTerms(actor: FileActor, terms: Partial<Record<GazetteLanguage, string>>) {
    await files.requireLookupAccess(actor);
    const provided = gazetteLanguages.flatMap(language => {
      const value = terms[language];
      return value ? [{ language, term: value }] : [];
    });
    if (!provided.length) throw new PolicyFileError('invalid');
    await database.batch(provided.map(({ language, term }) => database.prepare(`INSERT INTO policy_file_gazette_watch(workspace_id,file_id,language,term,version)
      SELECT workspace_id,id,?4,?5,?6 FROM policy_file WHERE workspace_id = ?1 AND id = ?3 AND ${writable}
      ON CONFLICT(workspace_id,file_id,language) DO UPDATE SET term = excluded.term, version = excluded.version,
        cursor = NULL, page_id = NULL, latest_page = NULL, lease_id = NULL, lease_until = NULL
      WHERE policy_file_gazette_watch.term <> excluded.term`)
      .bind(...actorArgs(actor), language, term, crypto.randomUUID())));
    await files.requireLookupAccess(actor);
  }

  async function acquire(actor: LaneActor, now: number) {
    await files.requireLookupAccess(actor);
    const leaseId = crypto.randomUUID();
    const lane = await database.prepare(`UPDATE policy_file_gazette_watch SET lease_id = ?7, lease_until = ?8
      WHERE workspace_id = ?1 AND file_id = ?3 AND language = ?4 AND version = ?5
        AND (lease_until IS NULL OR lease_until <= ?6) AND ${writable}
      RETURNING term, cursor, latest_page AS latestPage`)
      .bind(...actorArgs(actor), actor.language, actor.version, now, leaseId, now + 60_000)
      .first<{ term: string; cursor: string | null; latestPage: string | null }>();
    if (!lane) return null;
    const previous = readPage(lane.latestPage, { term: lane.term, language: actor.language });
    return { leaseId, term: lane.term, cursor: lane.cursor,
      baseline: lane.cursor === null || Boolean(previous?.baseline && previous.hasMore),
      needsBaseline: lane.cursor !== null && !previous };
  }

  async function finish(actor: Lease, cursor: string, page: GazettePage) {
    const result = await database.prepare(`UPDATE policy_file_gazette_watch
      SET cursor = ?7, page_id = ?6, latest_page = ?8, lease_id = NULL, lease_until = NULL
      WHERE workspace_id = ?1 AND file_id = ?3 AND language = ?4 AND version = ?5 AND lease_id = ?6 AND ${writable}`)
      .bind(...actorArgs(actor), actor.language, actor.version, actor.leaseId, cursor, JSON.stringify(page)).run();
    return result.meta.changes > 0;
  }

  async function release(actor: Lease) {
    // Only the server-created lease can release itself, including after the writer is demoted.
    await database.prepare(`UPDATE policy_file_gazette_watch SET lease_id = NULL, lease_until = NULL
      WHERE workspace_id = ?1 AND file_id = ?2 AND language = ?3 AND version = ?4 AND lease_id = ?5`)
      .bind(actor.workspaceId, actor.fileId, actor.language, actor.version, actor.leaseId).run();
  }

  async function reset(actor: LaneActor, now: number) {
    await files.requireLookupAccess(actor);
    const result = await database.prepare(`UPDATE policy_file_gazette_watch SET version = ?6,
        cursor = NULL, page_id = NULL, latest_page = NULL, lease_id = NULL, lease_until = NULL
      WHERE workspace_id = ?1 AND file_id = ?3 AND language = ?4 AND version = ?5
        AND (lease_until IS NULL OR lease_until <= ?7) AND ${writable}`)
      .bind(...actorArgs(actor), actor.language, actor.version, crypto.randomUUID(), now).run();
    return result.meta.changes > 0;
  }

  async function saveReference(actor: LaneActor & { pageId: string; eventKey: string }) {
    await files.requireLookupAccess(actor);
    const lane = await database.prepare(`SELECT term, latest_page AS latestPage FROM policy_file_gazette_watch
      WHERE workspace_id = ?1 AND file_id = ?3 AND language = ?4 AND version = ?5 AND page_id = ?6 AND ${writable}`)
      .bind(...actorArgs(actor), actor.language, actor.version, actor.pageId).first<{ term: string; latestPage: string }>();
    const event = lane && readPage(lane.latestPage, { term: lane.term, language: actor.language })?.events.find(item => item.eventKey === actor.eventKey);
    if (!event) throw new PolicyFileError('already-submitted');

    const inserted = await database.prepare(`INSERT INTO policy_file_gazette_reference(
      workspace_id,file_id,event_key,language,label,source_url,part,kind,publication_date,observed_at)
      SELECT workspace_id,file_id,?7,language,?8,?9,?10,?11,?12,?13 FROM policy_file_gazette_watch
      WHERE workspace_id = ?1 AND file_id = ?3 AND language = ?4 AND version = ?5 AND page_id = ?6 AND ${writable}
      ON CONFLICT(workspace_id,file_id,event_key) DO NOTHING RETURNING event_key`)
      .bind(...actorArgs(actor), actor.language, actor.version, actor.pageId, event.eventKey, event.label, event.citationUrl,
        event.part, event.kind, event.publicationDate, event.observedAt).first<{ event_key: string }>();
    if (inserted) return;
    await files.requireLookupAccess(actor);
    const saved = await database.prepare(`SELECT event_key FROM policy_file_gazette_reference
      WHERE workspace_id = ?1 AND file_id = ?3 AND event_key = ?4 AND ${writable}`)
      .bind(...actorArgs(actor), event.eventKey).first<{ event_key: string }>();
    if (!saved) throw new PolicyFileError('already-submitted');
  }

  /**
   * Save a live regular Parts I–II feed record as a saved reference.
   * The event key is derived deterministically from the record identity,
   * so saving twice (or saving a record already saved through the Gazette
   * lane under the same identity) cannot create a duplicate reference.
   */
  async function saveLiveReference(actor: FileActor, input: unknown) {
    await files.requireLookupAccess(actor);
    const parsed = gazetteLiveSaveForm.safeParse(input);
    if (!parsed.success) throw new PolicyFileError('invalid');
    const { recordId, title, citationUrl, part, publicationDate } = parsed.data;
    const key = parseGazetteRecordId(recordId);
    if (!key || key.part !== part || key.issueDate !== publicationDate || !isOfficialGazetteUrl(citationUrl)) {
      throw new PolicyFileError('invalid');
    }
    const eventKey = await textSha256(Uint8Array.from(new TextEncoder().encode(
      JSON.stringify([key.language, recordId, citationUrl, title]))));
    const inserted = await database.prepare(`INSERT INTO policy_file_gazette_reference(
        workspace_id, file_id, event_key, language, label, source_url, part, kind, publication_date, observed_at)
      SELECT ?1, ?3, ?4, ?5, ?6, ?7, ?8, 'added', ?9, ?10 FROM policy_file
      WHERE workspace_id = ?1 AND id = ?3 AND ${writable}
      ON CONFLICT(workspace_id, file_id, event_key) DO NOTHING RETURNING event_key`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, eventKey, key.language, title, citationUrl, part,
        publicationDate, new Date().toISOString()).first<{ event_key: string }>();
    if (inserted) return 'saved' as const;
    await files.requireLookupAccess(actor);
    const prior = await database.prepare(`SELECT event_key FROM policy_file_gazette_reference
      WHERE workspace_id = ?1 AND file_id = ?3 AND event_key = ?4 AND ${writable}`)
      .bind(actor.workspaceId, actor.userId, actor.fileId, eventKey).first<{ event_key: string }>();
    if (!prior) throw new PolicyFileError('not-found');
    return 'already-saved' as const;
  }

  return { read, references, saveTerms, acquire, finish, release, reset, saveReference, saveLiveReference };
}
