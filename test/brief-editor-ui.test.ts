import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { briefEditorCopy } from '../services/home/app/brief-editor-copy';
import { loadBriefEditor, type BriefEditorRail, type BriefEditorReads } from '../services/home/app/brief-editor-loader.server';
import type { BriefAccess } from '../src/web/brief-access.server';
import type { BriefCitationResolution } from '../src/web/brief-citation';
import { validateBriefDocument } from '../src/web/brief-document';
import type { PolicyBrief, PolicyBriefVersionSummary } from '../src/web/policy-briefs.server';

const source = (path: string) => readFileSync(new URL(`../services/home/app/${path}`, import.meta.url), 'utf8');

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return `fn:${value.length}`;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

function copyStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(copyStrings);
  return [];
}

describe('brief editor copy', () => {
  it('keeps EN and FR in parity: same keys, same types, same function arity', () => {
    expect(copyShape(briefEditorCopy.fr)).toEqual(copyShape(briefEditorCopy.en));
  });

  it('has a non-empty string for every leaf in both languages', () => {
    const english = copyStrings(briefEditorCopy.en);
    const french = copyStrings(briefEditorCopy.fr);
    expect(french).toHaveLength(english.length);
    for (const text of [...english, ...french]) expect(text.trim().length).toBeGreaterThan(0);
  });
});

describe('brief editor route contract', () => {
  const routes = source('routes.ts');
  const route = source('routes/policy-brief-editor.tsx');
  const editor = source('brief-editor.tsx');
  const workspaceCopy = source('workspace-copy.ts');

  it('registers the editor as an /edit child of the saved brief, inside the policy-file layout', () => {
    expect(routes).toContain("route('briefs/:briefId/edit', 'routes/policy-brief-editor.tsx')");
    const layoutStart = routes.indexOf("route('files/:fileId', 'routes/policy-file-layout.tsx', [");
    expect(layoutStart).toBeGreaterThan(-1);
    const layoutBlock = routes.slice(layoutStart, routes.indexOf(']),', layoutStart));
    expect(layoutBlock).toContain("route('briefs/:briefId/edit', 'routes/policy-brief-editor.tsx')");
  });

  it('adds the href helper next to the other brief hrefs', () => {
    expect(workspaceCopy).toContain('export const briefEditorHref');
    expect(workspaceCopy).toContain('savedBriefHref(workspaceId, fileId, briefId)');
  });

  it('carries the brief feature middleware and delegates permissions to the access helper', () => {
    expect(route).toContain("featureMiddleware('workspace.brief')");
    expect(route).toContain('createBriefAccess(database)');
    for (const forbidden of ['role_id', 'canWritePolicy', 'requireWorkspaceRole']) {
      expect(route).not.toContain(forbidden);
    }
  });

  it('demotes a denial under the layout h1 and owns no h1', () => {
    expect(route).toMatch(/<FeatureDenied[^>]*level="h2"/);
    expect(route).not.toMatch(/<h1[\s>]/);
  });

  it('assembles the loader through the exported streaming function', () => {
    expect(route).toContain('loadBriefEditor(actor, params.briefId');
    expect(route).not.toContain('await editor.deferred');
    expect(route).not.toContain('await briefs.versions');
    expect(route).not.toContain('await files.readWatches');
  });
});

describe('brief editor UI contract', () => {
  const editor = source('brief-editor.tsx');

  it('saves explicitly: one submit path and no autosave trigger', () => {
    expect(editor.match(/fetcher\.submit/g)).toHaveLength(1);
    for (const forbidden of ['setInterval', 'setTimeout', 'onBlur=', 'debounce']) {
      expect(editor).not.toContain(forbidden);
    }
    expect(editor).toContain('expectedVersion');
    expect(editor).toContain('expectedFingerprint');
    expect(editor).toContain('operationId');
  });

  it('warns about unsaved text on unload but never saves there', () => {
    expect(editor).toContain("window.addEventListener('beforeunload', warn)");
    expect(editor).toMatch(/function warn\(event: BeforeUnloadEvent\) \{ event\.preventDefault\(\); \}/);
  });

  it('has no AI trigger in S2: the aiRunning state is not dispatched from the UI', () => {
    expect(editor).not.toContain("type: 'ai-started'");
    expect(editor).not.toContain('brief_ai');
    expect(editor).not.toMatch(/Draft with AI|AI draft/i);
  });

  it('streams every secondary read through Suspense and Await with a fallback and an error UI', () => {
    for (const key of ['deferred.rail', 'deferred.citations', 'deferred.versions']) {
      expect(editor).toContain(`<Await resolve={${key}}`);
    }
    expect(editor.match(/<Suspense/g) ?? []).toHaveLength(3);
    expect(editor.match(/fallback=/g) ?? []).toHaveLength(3);
    expect(editor.match(/errorElement=/g) ?? []).toHaveLength(3);
  });

  it('announces save and conflict state and keeps 44px targets and keyboard reordering', () => {
    expect(editor).toContain('aria-live="polite"');
    expect(editor).toContain('role="status"');
    expect(editor).toContain('role="alert"');
    expect(editor).toContain('size="touch"');
    expect(editor).toContain('size="icon-touch"');
    expect(editor).toContain('event.altKey');
    expect(editor).toContain("event.key.toLowerCase() === 's'");
  });

  it('renders read-only when the access helper denies write or the head is final', () => {
    expect(editor).toContain("const readOnly = !access.canWrite || brief.status === 'final';");
    expect(editor).toContain('readOnly');
  });

  it('renders citations through the canonical display module', () => {
    expect(editor).toContain('briefCitationDisplay({ snapshot: run.snapshot');
    expect(editor).toContain('numberBriefCitations(briefEditorCitationKeys(document))');
    expect(editor).not.toMatch(/JSON\.stringify\(\[Boolean/);
  });
});

describe('brief editor loader streaming', () => {
  const briefId = '00000000-0000-4000-8000-000000000123';
  const document = validateBriefDocument({ schemaVersion: 1, blocks: [
    { type: 'paragraph', id: '00000000-0000-4000-8000-000000000001', content: [{ type: 'text', text: 'Loaded text.' }] },
  ] });
  const brief: PolicyBrief = { id: briefId, title: 'A brief', language: 'en', status: 'draft', author: 'Avery',
    updatedAt: 1_000, currentVersion: 3, createdAt: 500,
    version: { version: 3, schemaVersion: 1, author: 'Avery', createdAt: 1_000, parentVersion: 2, document } };
  const access: BriefAccess = { workspace: { id: 'ws', name: 'Workspace', role: 'member' },
    file: { id: 'file', title: 'File' }, canRead: true, canWrite: true, canReadDrafts: true, canReadFinalOnly: false };
  const actor = { workspaceId: 'ws', fileId: 'file', userId: 'user' };

  function pending<T>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
  }

  it('first paint: awaits access and the brief only, and returns the secondary reads pending', async () => {
    const versions = pending<PolicyBriefVersionSummary[]>();
    const citations = pending<BriefCitationResolution>();
    const rail = pending<BriefEditorRail>();
    let briefLoaded = false;
    let railStartedAfterBrief = false;
    const reads: BriefEditorReads = {
      access: async () => access,
      brief: async () => { briefLoaded = true; return brief; },
      versions: () => versions.promise,
      citations: (_actor, loaded) => { expect(loaded).toBe(document); return citations.promise; },
      rail: () => { railStartedAfterBrief = briefLoaded; return rail.promise; },
    };
    const data = await loadBriefEditor(actor, briefId, reads);
    expect(data.access).toBe(access);
    expect(data.brief).toBe(brief);
    expect(data.deferred.versions).toBe(versions.promise);
    expect(data.deferred.citations).toBe(citations.promise);
    expect(data.deferred.rail).toBe(rail.promise);
    expect(railStartedAfterBrief).toBe(true);
    let settled = false;
    void data.deferred.versions.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    versions.resolve([]);
    await expect(data.deferred.versions).resolves.toEqual([]);
  });

  it('does not resolve while a critical read is pending', async () => {
    const never = new Promise<PolicyBrief>(() => {});
    const load = loadBriefEditor(actor, briefId, {
      access: async () => access,
      brief: () => never,
      versions: async () => [],
      citations: async () => ({ references: [], byKey: new Map(), checks: [] }),
      rail: async () => ({ evidence: [], notes: [], gazette: [], checks: [] }),
    });
    let done = false;
    void load.then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
  });
});
