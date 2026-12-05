import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Env } from '../src/types';
import { prepareWorkspaceRecord, WORKSPACE_RECORD_PATH } from '../src/routes/workspace-feed';
import { testD1 } from './helpers/d1';

describe('workspace record resolver', () => {
  it('rejects unknown keys and resolves only structural record kinds', async () => {
    const schema = readFileSync('preview/committees/migrations/0001_committee_preview.sql', 'utf8');
    const { db } = testD1({ schema });
    await db.prepare(`INSERT INTO cc_records(session,id,language,kind,chamber,committee_id,title,url,status,metadata_json)
      VALUES ('45-1','house-envi','en','committee','house','house-envi','Environment','https://example.org/envi','indexed','{}'),
             ('45-1','house-envi-study-1','en','study','house','house-envi','Cosmetics regulation','https://example.org/study','indexed','{}'),
             ('45-1','house-envi-evidence-1','en','evidence','house','house-envi','A witness','https://example.org/e','indexed','{}')`).run();
    const env = { COMMITTEE_CORPUS_PREVIEW: 'on', COMMITTEE_DB: db } as Env;
    const resolve = async (recordKey: string) => {
      const prepare = prepareWorkspaceRecord(new URL(`https://example.test${WORKSPACE_RECORD_PATH}?recordKey=${encodeURIComponent(recordKey)}`));
      if (!prepare) throw new Error('record route did not match');
      return (await prepare(env)()) as { record: { recordKey: string; source: string; kind: string; title: string } | null };
    };
    expect((await resolve('committee:house-envi-study-1:en')).record).toMatchObject({
      recordKey: 'committee:house-envi-study-1:en', source: 'committee', kind: 'study', title: 'Cosmetics regulation',
    });
    expect((await resolve('committee:house-envi-evidence-1:en')).record).toBeNull();
    expect((await resolve('hansard:not-a-committee-record')).record).toBeNull();
    expect(() => prepareWorkspaceRecord(new URL(`https://example.test${WORKSPACE_RECORD_PATH}?recordKey=x&limit=2`)))
      .toThrow(/Unsupported/);
  });
});
