import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { workspaceGateContext } from '../services/home/app/middleware.server';
import { runPolicyFileSettingsIntent } from '../services/home/app/policy-file-intents.server';

const source = (path: string) => readFileSync(new URL(`../services/home/app/${path}`, import.meta.url), 'utf8');

/** Top-level key sets of an EN/FR copy object, read from source so the test never imports TSX. */
function copyKeys(sourceText: string, declaration: string) {
  const start = sourceText.indexOf(declaration);
  if (start < 0) throw new Error(`${declaration} not found`);
  const ends = ['\n};', '\n} as const;'].map(marker => sourceText.indexOf(marker, start)).filter(index => index > start);
  if (!ends.length) throw new Error(`${declaration} has no closing line`);
  const block = sourceText.slice(start, Math.min(...ends));
  const french = block.indexOf('\n  fr: {');
  if (french < 0) throw new Error(`${declaration} has no fr block`);
  const keys = (part: string) => [...part.matchAll(/^ {4}(\w+):/gm)].map(match => match[1]).sort();
  return { en: keys(block.slice(0, french)), fr: keys(block.slice(french)) };
}

describe('policy-file settings copy parity', () => {
  it('keeps identical EN and FR key sets for every touched copy object', () => {
    const fileRoute = source('routes/policy-file.tsx');
    const settingsRoute = source('routes/policy-file-settings.tsx');
    for (const { sourceText, declaration } of [
      { sourceText: fileRoute, declaration: 'const copy = {' },
      { sourceText: settingsRoute, declaration: 'const copy = {' },
      { sourceText: settingsRoute, declaration: 'const shareCopy = {' },
    ]) {
      const keys = copyKeys(sourceText, declaration);
      expect(keys.en.length).toBeGreaterThan(0);
      expect(keys.fr).toEqual(keys.en);
    }
  });
});

describe('policy-file settings IA contract', () => {
  const routeSource = source('routes/policy-file.tsx');
  const settingsSource = source('routes/policy-file-settings.tsx');
  const routesSource = source('routes.ts');
  const feedSource = source('policy-file-feed.tsx');

  it('registers settings as a child of the file layout route', () => {
    const layout = routesSource.indexOf("route('files/:fileId', 'routes/policy-file-layout.tsx', [");
    expect(layout).toBeGreaterThan(-1);
    const layoutBlock = routesSource.slice(layout, routesSource.indexOf(']),', layout));
    expect(layoutBlock).toContain("route('settings', 'routes/policy-file-settings.tsx')");
    expect(routesSource).not.toMatch(/route\('files\/:fileId\//);
  });

  it('renders watch setup, linked records and shares only on the settings route', () => {
    expect(settingsSource).toContain('id="watch-setup-title"');
    expect(settingsSource).toContain('id="linked-records-title"');
    expect(settingsSource).toContain('id="shares-title"');
    expect(settingsSource).toContain('<PolicySetupSummary');
    expect(settingsSource).toContain('<PolicyFileStructuralLinks');
    expect(settingsSource).toContain('<PolicyFileShares');
    expect(routeSource).not.toContain('PolicyFileSettings');
    expect(routeSource).not.toContain('PolicyFileStructuralLinks');
    expect(routeSource).not.toContain('PolicyFileShares');
    expect(routeSource).not.toContain('id="file-settings-');
    expect(settingsSource).toContain('createPolicyFileStructuralLinks(database).list');
    expect(settingsSource).toContain('createPolicyFileShares(database).list');
    expect(routeSource).not.toContain('createPolicyFileStructuralLinks');
    expect(routeSource).not.toContain('createPolicyFileShares');
  });

  it('keeps the settings route out of the tab bar', () => {
    expect(settingsSource).not.toContain('policy-file-tabs');
  });

  it('keeps Settings in the tab rail, writer-gated, instead of the header actions', () => {
    const layoutSource = source('routes/policy-file-layout.tsx');
    expect(layoutSource.match(/policy-file-tabs/g)).toHaveLength(1);
    expect(layoutSource).toContain('policyFileTabs(workspace.id, file.id, language, { canWritePolicy: workspace.canWritePolicy })');
    expect(layoutSource).not.toContain('t.fileSettings');
    expect(routeSource).not.toContain('t.fileSettings');
    expect(routeSource).toContain('policyFileSettingsHref(workspace.id, file.id)');
  });

  it('gives the layout header one primary action and the empty state none', () => {
    const layoutSource = source('routes/policy-file-layout.tsx');
    expect(layoutSource).toContain('function primaryAction(');
    expect(layoutSource).toContain('if (!workspace.canWritePolicy) return null;');
    expect(layoutSource).toContain('if (!setup) return <Link');
    expect(layoutSource).toContain('if (briefReady) return <Link');
    expect(layoutSource).toContain('if (!isIndex) return null;');
    // State vocabulary unified 2026-12-10: NewFileEmpty composes WorkspaceEmpty.
    expect(feedSource).toMatch(/function NewFileEmpty[\s\S]*?No actions here[\s\S]*?<WorkspaceEmpty/);
    expect(feedSource).not.toContain('policy-file-empty-actions');
    expect(feedSource).not.toContain('openProvisionFinder');
    expect(feedSource).not.toContain('requestNoteForm');
  });

  it('moves configuration intents out of the file action', () => {
    for (const intent of ['create-share', 'revoke-share', 'link-search', 'attach-link', 'detach-link']) {
      expect(routeSource).not.toContain(`'${intent}'`);
    }
    const intentsSource = source('policy-file-intents.server.ts');
    for (const intent of ['create-share', 'revoke-share', 'link-search', 'attach-link', 'detach-link']) {
      expect(intentsSource).toContain(`case '${intent}'`);
    }
  });

  it('keeps the settings action POST-only and answers an unknown intent with 400', () => {
    expect(settingsSource).toContain("if (request.method !== 'POST')");
    expect(settingsSource).toContain("Allow: 'POST'");
    expect(settingsSource).toContain('if (!result) return data({ error: \'invalid\' as const }, { status: 400, headers });');
  });
});

describe('policy-file settings intent dispatcher', () => {
  const context = { get: (key: unknown) => key === workspaceGateContext
    ? { features: { 'workspace.file_feed': { allowed: true } } } : undefined } as never;
  const actor = { userId: 'owner', workspaceId: 'workspace-a', fileId: 'file' };
  const headers = new Headers();

  it('returns null for an intent that belongs to another surface', async () => {
    for (const intent of ['lookup', 'save-evidence', 'follow', 'flag']) {
      await expect(runPolicyFileSettingsIntent({ context, env: {} as never, actor,
        form: new FormData(), intent, database: {} as never, headers })).resolves.toBeNull();
    }
  });

  it('dispatches attach-link validation before any D1 or API access', async () => {
    for (const recordKey of ['', 'r'.repeat(301)]) {
      const form = new FormData();
      form.set('recordKey', recordKey);
      const result = await runPolicyFileSettingsIntent({ context, env: {} as never, actor, form, intent: 'attach-link',
        database: {} as never, headers });
      expect(result).not.toBeNull();
      expect(result).toMatchObject({ data: { state: 'invalid' }, init: { status: 400 } });
    }
  });

  it('dispatches detach-link validation before any D1 access', async () => {
    const detachForm = (fields: Record<string, string>) => {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) form.set(key, value);
      return form;
    };
    for (const form of [
      detachForm({}),
      detachForm({ source: 'hansard', recordKey: 'committee:house-envi-study-1:en' }),
      detachForm({ source: 'committee' }),
      detachForm({ source: 'committee', recordKey: 'r'.repeat(301) }),
    ]) {
      const result = await runPolicyFileSettingsIntent({ context, env: {} as never, actor, form,
        intent: 'detach-link', database: {} as never, headers });
      expect(result).not.toBeNull();
      expect(result).toMatchObject({ data: { state: 'invalid' }, init: { status: 400 } });
    }
  });

  it('dispatches revoke-share validation before any D1 access', async () => {
    const result = await runPolicyFileSettingsIntent({ context, env: {} as never, actor, form: new FormData(),
      intent: 'revoke-share', database: {} as never, headers });
    expect(result).not.toBeNull();
    expect(result).toMatchObject({ data: { state: 'invalid' }, init: { status: 400 } });
  });

  // create-share is not exercised behaviourally: create() calls
  // requireLookupAccess before validating the duration, so it cannot run
  // without D1. The source-contract test above keeps its dispatcher case pinned.

  it('still searches linkable records through the moved handler', async () => {
    const record = { recordKey: 'committee:house-envi-study-1:en', source: 'committee', kind: 'study',
      title: 'Cosmetics regulation', meta: { type: 'Study', language: 'en', date: '2026-11-18' },
      matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
      reader: { path: '', contentState: 'metadata-only' } };
    const env = {
      CIVICSIGNAL_API: { fetch: async () => Response.json({ records: [record],
        coverage: [], hiddenExclusionCount: 0, checkedAt: null }) },
      WORKSPACE_STATUTE_LOOKUP_ID: 'workspace-a', WORKSPACE_STATUTE_LOOKUP_KEY: 'local-test-key',
    } as never;
    const form = new FormData();
    form.set('linkQuery', 'cosmetics');
    form.set('language', 'en');
    const result = await runPolicyFileSettingsIntent({ context, env, actor, form, intent: 'link-search',
      database: {} as never, headers });
    expect(result).toMatchObject({ data: { state: 'ok',
      candidates: [expect.objectContaining({ recordKey: 'committee:house-envi-study-1:en' })] } });
  });
});
