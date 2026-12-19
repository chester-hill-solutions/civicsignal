import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { briefEditorCopy } from '../services/home/app/brief-editor-copy';
import { loadBriefEditor, type BriefEditorRail, type BriefEditorReads } from '../services/home/app/brief-editor-loader.server';
import type { BriefAccess } from '../src/web/brief-access.server';
import { briefCitationCopy, type BriefCitationResolution } from '../src/web/brief-citation';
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

  it('fails when a key exists in one language only', () => {
    const keys = (value: unknown, prefix = ''): string[] => {
      if (!value || typeof value !== 'object') return [prefix];
      return Object.entries(value).flatMap(([key, nested]) => keys(nested, prefix ? `${prefix}.${key}` : key));
    };
    expect(keys(briefEditorCopy.fr).sort()).toEqual(keys(briefEditorCopy.en).sort());
  });

  it('translates every plain string: identical EN/FR only for words both languages spell the same', () => {
    // Words that are genuinely identical in English and French.
    const shared = new Set(['Note', 'Sources', 'Sections', 'Citations']);
    const leaves = (value: unknown, prefix = ''): Array<[string, unknown]> => {
      if (!value || typeof value !== 'object') return [[prefix, value]];
      return Object.entries(value).flatMap(([key, nested]) => leaves(nested, prefix ? `${prefix}.${key}` : key));
    };
    const french = new Map(leaves(briefEditorCopy.fr));
    for (const [key, value] of leaves(briefEditorCopy.en)) {
      if (typeof value !== 'string') continue;
      if (value === french.get(key)) expect(shared.has(value), `${key} is not translated`).toBe(true);
    }
  });

  it('leaves no English-only words in the French table', () => {
    const englishOnly = /\b(the|your|this|and|with|nothing|save|draft|reload|changes|before|while|editing)\b/i;
    for (const text of copyStrings(briefEditorCopy.fr)) expect(text, text).not.toMatch(englishOnly);
  });
});

describe('brief editor Section 11 copy audit', () => {
  // The design's approved table (docs/design/2026-12-07-brief-authoring-surface.md
  // Section 11), row by row, for every state this editor implements.
  it('implements the approved EN/FR copy verbatim', () => {
    const rows: Array<[state: string, actual: string, approved: string]> = [
      ['empty editor EN', briefEditorCopy.en.empty, 'This brief is empty. Add a heading, or ask AI to draft from your sources.'],
      ['empty editor FR', briefEditorCopy.fr.empty, 'Cette note de breffage est vide. Ajoutez un titre ou demandez à l’IA de préparer un brouillon à partir de vos sources.'],
      ['drafting EN', briefEditorCopy.en.drafting, 'Unsaved changes.'],
      ['drafting FR', briefEditorCopy.fr.drafting, 'Modifications non enregistrées.'],
      ['saving EN', briefEditorCopy.en.saving, 'Saving…'],
      ['saving FR', briefEditorCopy.fr.saving, 'Enregistrement…'],
      ['saved draft EN', briefEditorCopy.en.savedDraft, 'Draft saved.'],
      ['saved draft FR', briefEditorCopy.fr.savedDraft, 'Brouillon enregistré.'],
      ['saved final EN', briefEditorCopy.en.savedFinal, 'Brief saved as final.'],
      ['saved final FR', briefEditorCopy.fr.savedFinal, 'Note de breffage enregistrée comme finale.'],
      ['AI running EN', briefEditorCopy.en.aiRunning, 'AI is drafting a proposal…'],
      ['AI running FR', briefEditorCopy.fr.aiRunning, 'L’IA prépare une proposition…'],
      ['AI proposal ready EN', briefEditorCopy.en.proposalReady, 'AI proposal ready. Review each block.'],
      ['AI proposal ready FR', briefEditorCopy.fr.proposalReady, 'Proposition de l’IA prête. Vérifiez chaque bloc.'],
      ['conflict EN', briefEditorCopy.en.conflict, 'This brief changed while you were editing. Your text is still here. Copy it, or reload the saved version.'],
      ['conflict FR', briefEditorCopy.fr.conflict, 'Cette note a changé pendant votre rédaction. Votre texte est conservé. Copiez-le ou rechargez la version enregistrée.'],
      ['conflict action copy EN', briefEditorCopy.en.copyMine, 'Copy my text'],
      ['conflict action copy FR', briefEditorCopy.fr.copyMine, 'Copier mon texte'],
      ['conflict action reload EN', briefEditorCopy.en.reloadSaved, 'Reload saved version'],
      ['conflict action reload FR', briefEditorCopy.fr.reloadSaved, 'Recharger la version enregistrée'],
      ['unverified marker EN', briefEditorCopy.en.unverified, 'Unverified - no source yet.'],
      ['unverified marker FR', briefEditorCopy.fr.unverified, 'Non vérifié - aucune source pour l’instant.'],
      ['broken citation chip EN', briefEditorCopy.en.brokenChip, 'Source unavailable'],
      ['broken citation chip FR', briefEditorCopy.fr.brokenChip, 'Source indisponible'],
      ['broken citation detail EN', briefEditorCopy.en.brokenDetail, 'This citation no longer resolves. Remove it or relink it before saving as final.'],
      ['broken citation detail FR', briefEditorCopy.fr.brokenDetail, 'Cette citation ne se résout plus. Retirez-la ou reliez-la avant d’enregistrer comme finale.'],
      ['drift EN', briefEditorCopy.en.drift, 'The source has changed since this was cited.'],
      ['drift FR', briefEditorCopy.fr.drift, 'La source a changé depuis cette citation.'],
      ['read-only EN', briefEditorCopy.en.readOnly, 'Only authors and editors can edit this brief.'],
      ['read-only FR', briefEditorCopy.fr.readOnly, 'Seuls les auteurs et les réviseurs peuvent modifier cette note.'],
      ['accept EN', briefEditorCopy.en.proposalAccept, 'Accept'],
      ['accept FR', briefEditorCopy.fr.proposalAccept, 'Accepter'],
      ['reject EN', briefEditorCopy.en.proposalReject, 'Reject'],
      ['reject FR', briefEditorCopy.fr.proposalReject, 'Rejeter'],
      ['accept all EN', briefEditorCopy.en.proposalAcceptAll, 'Accept all'],
      ['accept all FR', briefEditorCopy.fr.proposalAcceptAll, 'Tout accepter'],
      ['cite EN', briefEditorCopy.en.cite, 'Cite'],
      ['cite FR', briefEditorCopy.fr.cite, 'Citer'],
      ['add note EN', briefEditorCopy.en.addNote, 'Add note'],
      ['add note FR', briefEditorCopy.fr.addNote, 'Ajouter une note'],
      ['stale proposal EN', briefEditorCopy.en.proposalStale, 'This proposal was made from an older version. It can’t be applied; regenerate it.'],
      ['stale proposal FR', briefEditorCopy.fr.proposalStale, 'Cette proposition provient d’une version antérieure. Elle ne peut pas être appliquée ; générez-la de nouveau.'],
      ['AI unavailable fallback EN', briefEditorCopy.en.proposalFallback, 'AI is unavailable right now. A grouped outline is shown instead.'],
      ['AI unavailable fallback FR', briefEditorCopy.fr.proposalFallback, 'L’IA est indisponible pour le moment. Une structure regroupée est affichée à la place.'],
      ['official source link EN', briefEditorCopy.en.openOfficial, 'Open official source'],
      ['official source link FR', briefEditorCopy.fr.openOfficial, 'Ouvrir la source officielle'],
      ['unofficial transcript caveat EN', briefCitationCopy.en['unofficial-transcript'], 'Unofficial transcript - the official record is authoritative.'],
      ['unofficial transcript caveat FR', briefCitationCopy.fr['unofficial-transcript'], 'Transcription non officielle - le compte rendu officiel fait foi.'],
    ];
    for (const [state, actual, approved] of rows) expect(actual, state).toBe(approved);
  });

  it('records the reviewed deviations instead of silently drifting', () => {
    // D12 (CoS ruling 2026-12-07) also blocks a final save on unverified
    // markers, so the approved sentence is extended, never replaced.
    expect(briefEditorCopy.en.finalBlocked.startsWith('Can’t save as final while a citation is broken')).toBe(true);
    expect(briefEditorCopy.fr.finalBlocked.startsWith('Impossible d’enregistrer comme finale tant qu’une citation est brisée')).toBe(true);
    // "Add source" has no v1 control: a source already saved to the file is
    // attached with Cite from the rail; Add note is the only separate action.
    expect(briefEditorCopy.en.cite).toBe('Cite');
    expect(briefEditorCopy.en.addNote).toBe('Add note');
  });
});

describe('brief editor route contract', () => {
  const routes = source('routes.ts');
  const route = source('routes/policy-brief-editor.tsx');
  const editor = source('brief-editor.tsx');
  const workspacePaths = source('workspace-paths.ts');

  it('registers the editor as an /edit child of the saved brief, inside the policy-file layout', () => {
    expect(routes).toContain("route('briefs/:briefId/edit', 'routes/policy-brief-editor.tsx')");
    const layoutStart = routes.indexOf("route('files/:fileId', 'routes/policy-file-layout.tsx', [");
    expect(layoutStart).toBeGreaterThan(-1);
    const layoutBlock = routes.slice(layoutStart, routes.indexOf(']),', layoutStart));
    expect(layoutBlock).toContain("route('briefs/:briefId/edit', 'routes/policy-brief-editor.tsx')");
  });

  it('adds the href helper next to the other brief hrefs', () => {
    expect(workspacePaths).toContain('export const briefEditorHref');
    expect(workspacePaths).toContain('savedBriefHref(workspaceId, fileId, briefId)');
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
  const state = source('brief-editor-state.ts');

  it('saves explicitly: one save submit path and no autosave trigger', () => {
    expect(editor.match(/saveFetcher\.submit/g)).toHaveLength(1);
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

  it('wires the proposal panel into the aiRunning seam with every review event', () => {
    for (const event of ['proposal-started', 'proposal-received', 'proposal-failed',
      'proposal-block-accepted', 'proposal-block-rejected', 'proposal-dismissed']) {
      expect(editor).toContain(`'${event}'`);
    }
    expect(editor).toContain('<ProposalPanel');
    expect(editor).toContain('briefProposalStale');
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

  it('renders a viewer no write controls: no save, proposal modes, block edits or note add', () => {
    expect(editor).toContain('{!readOnly && <SaveControls');
    expect(editor).toContain('{!readOnly && <ProposalPanel');
    expect(editor).toContain('readOnly={readOnly}');
    expect(editor).toContain('editable={!readOnly}');
    expect(editor).toContain('if (readOnly || saveFetcher.state');
    // The read branch renders ReadBlock only: no editor inputs, no add/move/remove.
    const readBranch = editor.slice(editor.indexOf('? <div className="grid gap-3" lang={briefLanguage}>'),
      editor.indexOf(': <ol className="grid gap-3">'));
    expect(readBranch).toContain('<ReadBlock');
    for (const writeControl of ['BlockEditor', 'onRemove', 'onMove', 'onTypeChange', 'addBlock', 'citation-removed']) {
      expect(readBranch).not.toContain(writeControl);
    }
  });

  it('keeps the read surfaces a viewer needs: status chips, references, unverified markers and final-guard reasons', () => {
    expect(editor).toContain('<ReferenceList');
    expect(editor).toContain('<FinalGuardSummary');
    expect(editor).toContain('editable={false}');
    expect(editor).toContain('data-unverified-run');
    expect(editor).toContain('{t.unverified} {run.text}');
    expect(editor).toContain('t.citationStatus[status]');
    expect(editor).toContain('t.openOfficial');
    expect(editor).toContain('briefCitationCopy[language][display.caveat]');
    // Removing a citation is the chip's only control, and it is writer-only.
    expect(editor).toMatch(/{editable && onRemove && <Button[^>]*onPress={onRemove}/);
  });

  it('renders citations through the canonical display module and numbering owner', () => {
    expect(editor).toContain('briefCitationDisplay({ snapshot: run.snapshot');
    expect(editor).toContain('briefCitationNumbers(state.document, state.citationResolution)');
    expect(state).toContain('numberBriefCitations(briefEditorCitationKeys(document))');
    expect(editor).not.toMatch(/JSON\.stringify\(\[Boolean/);
  });

  it('keeps the document primary and moves secondary editor chrome into quiet disclosures', () => {
    // The instructional scaffold paragraph and duplicate language pill are gone.
    expect(editor).not.toContain('<p className="workspace-surface-description">{t.description}</p>');
    expect(editor).not.toContain('<StatusBadge tone="muted">');
    expect(editor.match(/<StatusBadge status=\{brief\.status\}>/g) ?? []).toHaveLength(1);
    // Title, version, saved time and brief language share one quiet metadata line.
    expect(editor).toContain('{brief.title} · {t.version(brief.currentVersion)} ·{\' \'}');
    expect(editor).toContain('{t.briefLanguage}: {t.languages[brief.language]}');
    // Version history is a native disclosure with a 44px summary.
    expect(editor).toContain('<details className="workspace-section policy-brief-disclosure">');
    expect(editor).toContain('<summary className="min-h-11">{t.versions}</summary>');
    // Source rail groups are quiet fieldsets, not nested cards.
    expect(editor).not.toContain('<fieldset className="workspace-section policy-brief-picks">');
    expect(editor.match(/<fieldset className="policy-brief-picks">/g) ?? []).toHaveLength(4);
  });
});

describe('brief citation integrity surface', () => {
  const editor = source('brief-editor.tsx');
  const state = source('brief-editor-state.ts');
  const route = source('routes/policy-brief-editor.tsx');

  it('feeds the streamed resolution into editor state and renders its numbers', () => {
    expect(editor).toContain('deferred.citations.then');
    expect(editor).toContain("type: 'citations-resolved'");
    expect(editor).toContain('briefCitationNumbers(state.document, state.citationResolution)');
    expect(state).toContain('briefFinalBlockers(state.document, state.citationResolution)');
  });

  it('blocks a final save on a broken citation or an unverified marker (D12)', () => {
    expect(state).toContain("blockers.push('broken-citation')");
    expect(state).toContain("blockers.push('unverified')");
    expect(editor).toContain('{blockers.length > 0 &&');
    expect(editor).toContain('t.finalBlockers[blocker]');
    expect(editor).toContain('aria-describedby={blockers.length > 0');
  });

  it('maps a final-blocked 409 to its own action state and keeps conflict for a stale version', () => {
    expect(route).toContain('finalSaveBlocked(error)');
    expect(route).toContain("code === 'final-blocked'");
    expect(route).toContain("'final-blocked' as const");
    expect(route).toContain("error.status === 409 ? 'conflict' as const");
    expect(editor).toContain("response.state === 'final-blocked'");
    expect(editor).toContain("type: 'save-blocked'");
  });

  it('renders chip status in words, the official link and the transcript caveat', () => {
    for (const token of ['t.citationStatus[status]', 't.openOfficial',
      'briefCitationCopy[language][display.caveat]', 'display.snapshot.citation']) {
      expect(editor).toContain(token);
    }
    expect(editor).toContain('min-h-11');
    // Never colour-only: the status word is inside the summary's name.
    expect(editor).toMatch(/<summary[^>]*>[\s\S]*t\.citationStatus\[status\]/);
  });

  it('renders a labelled reference list with number, status, official link and caveat', () => {
    expect(editor).toContain('aria-labelledby="brief-references-title"');
    expect(editor).toContain('[{reference.number}]');
    expect(editor).toContain('t.citationStatus[reference.status]');
    expect(editor).toContain('briefCitationCopy[language][display.caveat]');
  });

  it('labels unverified runs distinctly in edit and read views', () => {
    expect(editor).toContain('data-unverified-run');
    expect(editor).toContain('{t.unverified} {run.text}');
  });

  it('keeps EN/FR parity for every new string', () => {
    const en = briefEditorCopy.en;
    const fr = briefEditorCopy.fr;
    expect(fr.finalBlocked).not.toBe(en.finalBlocked);
    expect(Object.keys(fr.finalBlockers).sort()).toEqual(Object.keys(en.finalBlockers).sort());
    expect(fr.finalBlockTitle).toBeTruthy();
    expect(fr.announcements.finalBlocked).toBeTruthy();
    expect(fr.snapshotLabel('X')).not.toBe(en.snapshotLabel('X'));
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

describe('brief proposal panel contract', () => {
  const editor = source('brief-editor.tsx');
  const state = source('brief-editor-state.ts');
  const route = source('routes/policy-brief-editor.tsx');

  it('renders mode buttons only for a writer whose AI gate allows them', () => {
    expect(editor).toContain("state.proposalAccess === 'allowed'");
    expect(editor).toContain('briefProposalModes.map');
    expect(editor).toContain('t.proposalModes[mode]');
    // Both denial surfaces are rendered, and the route exposes the gate decision.
    expect(editor).toContain('t.proposalLocked');
    expect(editor).toContain('t.proposalBudget');
    expect(route).toContain("featureState(context, 'workspace.brief_ai')");
    expect(route).toContain('briefAiDenial: briefAi.allowed ? null : briefAi.denial');
  });

  it('sends the rail selection with the generate request and explains an empty one', () => {
    expect(editor).toContain('briefProposalSelection(rail)');
    expect(editor).toContain('sourceKeys: JSON.stringify(selection.sourceKeys)');
    expect(editor).toContain('noteIds: JSON.stringify(selection.noteIds)');
    expect(editor).toContain('checkKeys: JSON.stringify(selection.checkKeys)');
    expect(editor).not.toContain("sourceKeys: '[]'");
    expect(editor).toContain('t.proposalSelectionEmpty');
    expect(editor).toContain('t.proposalSelectionSummary');
  });

  it('maps a quota denial to the budget copy with a 429 and other denials to locked', () => {
    expect(route).toContain("error.status === 429 ? 'quota' : 'locked'");
    expect(route).toContain('{ status: denied.status, headers }');
    expect(briefEditorCopy.en.proposalBudget).toMatch(/budget/i);
    expect(briefEditorCopy.fr.proposalBudget).toMatch(/budget/i);
  });

  it('keeps the AI budget amount out of code and copy (D8)', () => {
    for (const text of [briefEditorCopy.en.proposalBudget, briefEditorCopy.fr.proposalBudget,
      briefEditorCopy.en.proposalLocked, briefEditorCopy.fr.proposalLocked]) {
      expect(text).not.toMatch(/[$€£]|\d/);
    }
  });

  it('applies accepted blocks to editor state only: no submit in the accept path', () => {
    const acceptPath = editor.slice(editor.indexOf('function accept('), editor.indexOf('function reject('));
    expect(acceptPath).toContain("type: 'proposal-block-accepted'");
    expect(acceptPath).not.toContain('submit');
    // The module that performs the merge is pure: no fetcher, no fetch, no I/O.
    expect(state).not.toMatch(/fetcher|\.submit\(|fetch\(/);
  });

  it('sends one reject decision with an operation id and replays it', () => {
    expect(editor).toContain('decisionRequest.current');
    expect(editor).toContain("intent: 'proposal-decide'");
    expect(editor.match(/proposalFetcher\.submit/g)).toHaveLength(1);
    expect(editor.match(/decisionFetcher\.submit/g)).toHaveLength(1);
  });

  it('shows a stale proposal read-only with a regenerate action', () => {
    expect(editor).toContain('{stale &&');
    expect(editor).toContain('t.proposalRegenerate');
    expect(editor).toContain('isDisabled={stale');
  });

  it('labels a deterministic generation with the AI-unavailable pattern and a typed rewrite message', () => {
    expect(editor).toContain("proposal.generationMode === 'deterministic'");
    expect(editor).toContain('t.proposalFallback');
    expect(editor).toContain("proposal.mode === 'rewrite' ? t.proposalRewriteUnavailable");
  });

  it('is a labelled, focus-managed, keyboard-reachable sheet with 44px targets', () => {
    expect(editor).toContain('aria-labelledby="brief-proposal-title"');
    expect(editor).toContain('<h3 id="brief-proposal-title">');
    expect(editor).toContain('tabIndex={-1}');
    expect(editor).toContain("event.key === 'Escape'");
    expect(editor).toContain('modeButtons.current.get(mode)?.focus()');
    expect(editor).toContain('fixed inset-0 z-50');
    expect(editor).toContain('lg:static');
    expect(editor).toContain('size="touch"');
  });

  it('calls the merged repository methods for both proposal intents', () => {
    expect(route).toContain("intent === 'proposal-generate' || intent === 'proposal-decide'");
    expect(route).toContain('createPolicyBriefs(database, { ai: env.AI }).generate(actor, parsed.data)');
    expect(route).toContain('createPolicyBriefs(database).decide(actor, parsed.data)');
    expect(route).toContain("requireFeature(context, 'workspace.brief_ai')");
    expect(route.match(/\.save\(/g) ?? []).toHaveLength(1);
  });
});
