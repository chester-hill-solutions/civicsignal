import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { policyBriefSourceKey } from '../src/web/brief-citation';
import { markCopy, reduceMarkSave, saveEventFor } from '../services/home/app/parlvu-marks';

const panelSource = readFileSync(new URL('../services/home/app/parlvu-marks-panel.tsx', import.meta.url), 'utf8');
const liveRouteSource = readFileSync(new URL('../services/home/app/routes/workspace-live.tsx', import.meta.url), 'utf8');
const fileRouteSource = readFileSync(new URL('../services/home/app/routes/policy-file.tsx', import.meta.url), 'utf8');
const fileClipsSource = readFileSync(new URL('../services/home/app/policy-file-clips.tsx', import.meta.url), 'utf8');
const liveCssSource = readFileSync(new URL('../services/home/app/workspace-live.css', import.meta.url), 'utf8');

type BriefSelectionModule = {
  initialBriefSelection: (input: {
    sources: readonly Record<string, unknown>[]; gazette: readonly Record<string, unknown>[];
    notes: readonly Record<string, unknown>[]; checks: readonly Record<string, unknown>[];
    snapshot: null; addSourceKey?: string | null;
  }) => { sourceKeys: string[]; noteIds: string[]; checkKeys: string[] };
};
const briefRoute = await vi.importActual('../services/home/app/routes/policy-brief') as BriefSelectionModule;

const clipEvidence = {
  source: 'statute' as const, sourceId: 'parlvu:clip:clip-1', language: 'en' as const,
  revisionId: 'legacy-fingerprint', revisionBasis: 'legacy-metadata-fingerprint-v1' as const,
  citation: 'ParlVu - HoC Sitting No. 181 - 2026-12-07 - 00:00:10-00:00:20 - unofficial transcript',
  sourceUrl: 'https://senparlvu.parl.gc.ca/harmony/en/powerbrowser?fk=123',
  officialUrl: 'https://senparlvu.parl.gc.ca/harmony/en/powerbrowser?fk=123',
  attribution: 'House of Commons - unofficial transcript', excerpt: null, anchors: null,
};

describe('one-action clip to brief wiring', () => {
  it('offers the saved-clip action after saved and duplicate results', () => {
    const saved = reduceMarkSave({ status: 'submitting' },
      saveEventFor({ state: 'saved', fileId: 'file-1', fileTitle: 'Housing', clipId: 'clip-1' }));
    expect(saved).toEqual({ status: 'saved', fileId: 'file-1', fileTitle: 'Housing', clipId: 'clip-1' });
    const duplicate = reduceMarkSave({ status: 'submitting' },
      saveEventFor({ state: 'duplicate', fileId: 'file-1', fileTitle: 'Housing', clipId: 'clip-2' }));
    expect(duplicate).toEqual({ status: 'duplicate', fileId: 'file-1', fileTitle: 'Housing', clipId: 'clip-2' });

    expect(panelSource).toContain("(save.status === 'saved' || save.status === 'duplicate') && canCiteToBrief");
    expect(panelSource).toContain('value="cite-clip-to-brief"');
    expect(panelSource).toContain('name="clipId" value={clipId}');
    expect(panelSource).toContain('name="fileId" value={fileId}');
    expect(panelSource).toContain('name="language" value={uiLanguage}');
    expect(panelSource).not.toMatch(/name="(?:citation|excerpt|title|sourceUrl|officialUrl)"/u);
    expect(panelSource).toContain("role={failed ? 'alert' : 'status'}");
    expect(panelSource).toContain('t.citeInvalid');
    expect(panelSource).toContain('t.citeForbidden');
    expect(panelSource).toContain('t.citeUnavailable');
    expect(liveCssSource).toContain('.parlvu-mark-cite');
  });

  it('renders the cite-to-brief action outside the save form, never nested', () => {
    const panelStart = panelSource.indexOf('function ClipSaveForm');
    const panelEnd = panelSource.indexOf('export function ParlvuMarkPanel');
    expect(panelStart).toBeGreaterThan(-1);
    expect(panelEnd).toBeGreaterThan(panelStart);
    const saveForm = panelSource.slice(panelStart, panelEnd);
    const close = saveForm.indexOf('</fetcher.Form>');
    expect(saveForm.match(/<fetcher\.Form\b/g)).toHaveLength(1);
    expect(close).toBeGreaterThan(-1);
    expect(saveForm.indexOf('<CiteClipToBriefAction')).toBeGreaterThan(close);
    expect(saveForm).toContain('return <>');
    // The action lives in its own form component, mounted only after a saved/duplicate result.
    const actionForm = panelSource.slice(
      panelSource.indexOf('function CiteClipToBriefAction'),
      panelStart,
    );
    expect(actionForm.match(/<fetcher\.Form\b/g)).toHaveLength(1);
    expect(actionForm).toContain('</fetcher.Form>');
  });

  it('routes both panels through the same citation, saved-source and redirect machinery', () => {
    expect(liveRouteSource).toContain("form.get('intent') === 'cite-clip-to-brief'");
    expect(liveRouteSource).toContain('citeClipWithSourceKey(actor, clipId, language)');
    expect(liveRouteSource).toContain('resolveAddToBrief(actor, sourceKey)');
    expect(liveRouteSource).toContain("destination.searchParams.set('add', canonical)");
    expect(liveRouteSource).toContain('return redirect(`${destination.pathname}${destination.search}`, { status: 303, headers })');
    expect(liveRouteSource).toContain('denialStatus(decision.denial)');
    expect(liveRouteSource).toContain("featureState(context, key)");
    expect(liveRouteSource).not.toMatch(/destination\.origin|request\.headers\.get\('host'\)/u);

    expect(fileRouteSource).toContain("if (options.intent === 'cite-clip-to-brief') return citeClip({ ...options, toBrief: true })");
    expect(fileRouteSource).toContain('requireFeature(context, \'workspace.file_feed\')');
    expect(fileRouteSource).toContain('requireFeature(context, \'workspace.brief\')');
    expect(fileRouteSource).toContain('citeClipWithSourceKey(actor, clipId, language)');
    expect(fileRouteSource).toContain('resolveAddToBrief(actor, sourceKey)');
    expect(fileRouteSource).toContain("{ status: 303, headers }");
    expect(fileRouteSource).toContain("destination.searchParams.set('add', canonical)");

    expect(fileClipsSource).toContain('value="cite-clip"');
    expect(fileClipsSource).toContain('value="cite-clip-to-brief"');
    expect(fileClipsSource).not.toMatch(/name="(?:citation|excerpt|title|sourceUrl|officialUrl)"/u);
  });

  it('keeps EN and FR copy for the new actions in parity', () => {
    for (const language of ['en', 'fr'] as const) {
      for (const key of ['citeAndBrief', 'citingAndBrief', 'citeInvalid', 'citeForbidden', 'citeUnavailable'] as const) {
        expect(markCopy[language].save[key].trim(), `${language}.save.${key}`).not.toBe('');
      }
    }
  });

  it('selects exactly the cited clip source key on a new brief', () => {
    const addSourceKey = policyBriefSourceKey(clipEvidence as never);
    const selection = briefRoute.initialBriefSelection({
      sources: [clipEvidence], gazette: [], notes: [], checks: [], snapshot: null, addSourceKey,
    });
    expect(selection).toEqual({ sourceKeys: [addSourceKey], noteIds: [], checkKeys: [] });
    expect(selection.sourceKeys).toHaveLength(1);
  });
});
