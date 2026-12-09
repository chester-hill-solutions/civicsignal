import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  briefCheckKey, briefCitationCopy, briefCitationDisplay, briefKeyText, briefSourceKey,
  classifyBriefCitation, numberBriefCitations, parseBriefKey, resolveBriefCitations,
  type BriefCitationDocumentLike, type BriefCitationLoader, type BriefCitationSnapshot,
} from '../src/web/brief-citation';

const watchId = '46f1fa12-ec1d-4c52-81fb-f790f59af509';
const checkedAt = '2026-12-03T18:00:05Z';
const newerCheckedAt = '2026-12-04T18:00:05Z';
const sourceUrl = 'https://laws-lois.justice.gc.ca/eng/acts/C-6/section-8.html';
const statute = { sourceId: 'act-eng-fixture', language: 'en' as const, citation: 'Canada Health Act, s. 8', sourceUrl };
const snapshot: BriefCitationSnapshot = { citation: statute.citation, sourceUrl, language: 'en', origin: 'official',
  observedAt: '2026-12-03T18:00:00Z' };

describe('brief citation keys', () => {
  it('builds the one canonical source and check key shape', () => {
    expect(briefSourceKey(statute)).toBe('[false,"act-eng-fixture","en"]');
    expect(briefSourceKey({ ...statute, language: 'fr', gazette: { part: 'II' } })).toBe('[true,"act-eng-fixture","fr"]');
    expect(briefSourceKey({ ...statute, gazette: null })).toBe('[false,"act-eng-fixture","en"]');
    expect(briefCheckKey({ id: watchId, lastCheck: { checkedAt } })).toBe('["' + watchId + '","' + checkedAt + '"]');
    expect(briefKeyText([false, 'act-eng-fixture', 'en'])).toBe(briefSourceKey(statute));
    expect(briefKeyText([watchId, checkedAt])).toBe(briefCheckKey({ id: watchId, lastCheck: { checkedAt } }));
  });

  it('parses only the canonical serialization and rejects malformed keys', () => {
    expect(parseBriefKey(briefSourceKey(statute))).toEqual({ kind: 'source', text: briefSourceKey(statute),
      sourceKey: [false, 'act-eng-fixture', 'en'] });
    expect(parseBriefKey(briefCheckKey({ id: watchId, lastCheck: { checkedAt } }))).toMatchObject({ kind: 'check',
      checkKey: [watchId, checkedAt] });
    for (const malformed of ['not json', '[false,"act-1","de"]', '[false,"act-1"]', '[false,"act-1","en","extra"]',
      '[false, "act-1", "en"]', '[true,1,"en"]', '["not-a-uuid","2026-12-03T18:00:05Z"]', '{"kind":"source"}', '']) {
      expect(parseBriefKey(malformed)).toBeNull();
    }
  });
});

describe('brief citation numbering', () => {
  it('numbers unique keys in first-appearance order and never renumbers a repeat', () => {
    expect([...numberBriefCitations(['b', 'a', 'b', 'c', 'a'])]).toEqual([['b', 1], ['a', 2], ['c', 3]]);
    expect(numberBriefCitations([]).size).toBe(0);
  });
});

describe('brief citation classification', () => {
  it('separates ok, drift and broken from the snapshot and the cited check', () => {
    expect(classifyBriefCitation(snapshot, snapshot)).toBe('ok');
    expect(classifyBriefCitation(snapshot, { ...snapshot, citation: 'Canada Health Act, s. 8.1' })).toBe('drift');
    expect(classifyBriefCitation(snapshot, { ...snapshot, sourceUrl: sourceUrl + '?revised' })).toBe('drift');
    expect(classifyBriefCitation(snapshot, { ...snapshot, language: 'fr' })).toBe('drift');
    expect(classifyBriefCitation(snapshot, { ...snapshot, observedAt: '2026-12-04T18:00:00Z' })).toBe('drift');
    expect(classifyBriefCitation(snapshot, null)).toBe('broken');
    expect(classifyBriefCitation(null, snapshot)).toBe('broken');
    expect(classifyBriefCitation(snapshot, snapshot, { citedAt: checkedAt, liveAt: checkedAt })).toBe('ok');
    expect(classifyBriefCitation(snapshot, snapshot, { citedAt: checkedAt, liveAt: newerCheckedAt })).toBe('drift');
    expect(classifyBriefCitation(snapshot, snapshot, { citedAt: checkedAt, liveAt: null })).toBe('broken');
  });
});

describe('brief citation display', () => {
  it('always carries the official link, language and origin, and the caveat only when it applies', () => {
    expect(briefCitationDisplay({ snapshot })).toMatchObject({ citation: statute.citation, sourceUrl, language: 'en',
      origin: 'official', official: true, caveat: null, observedAt: snapshot.observedAt });
    const unofficial = briefCitationDisplay({ snapshot: { ...snapshot, origin: 'unofficial-transcript' } });
    expect(unofficial).toMatchObject({ official: false, caveat: 'unofficial-transcript' });
    expect(briefCitationCopy.en['unofficial-transcript']).toBeTruthy();
    expect(briefCitationCopy.fr['unofficial-transcript']).toBeTruthy();
    const live: BriefCitationSnapshot = { ...snapshot, citation: 'Live label', sourceUrl: sourceUrl + '?live' };
    expect(briefCitationDisplay({ snapshot, live })).toMatchObject({ citation: 'Live label', sourceUrl: live.sourceUrl,
      snapshot, live });
  });
});

describe('brief citation resolution', () => {
  it('walks once, batches each kind, numbers by first appearance and keeps broken keys numbered', async () => {
    const sourceKeys: string[][] = [];
    const checkKeys: string[][] = [];
    const loader: BriefCitationLoader = {
      sources: async keys => {
        sourceKeys.push(keys.map(briefKeyText));
        return [
          { sourceKey: [false, 'act-1', 'en'], ...snapshot },
          { sourceKey: [true, 'gaz-1', 'fr'], ...snapshot, citation: 'Gazette label', language: 'fr' },
        ];
      },
      checks: async keys => {
        checkKeys.push(keys.map(briefKeyText));
        return [{ watchId, checkedAt: newerCheckedAt, citation: statute.citation, sourceUrl, language: 'en' }];
      },
    };
    const document: BriefCitationDocumentLike = { blocks: [{ content: [
      { type: 'text', text: 'Lead ' },
      { type: 'citation', sourceKey: [false, 'act-1', 'en'], snapshot },
      { type: 'text', text: ' again ' },
      { type: 'citation', sourceKey: [false, 'act-1', 'en'], snapshot },
      { type: 'citation', sourceKey: [true, 'gaz-1', 'fr'], snapshot: { ...snapshot, language: 'fr' },
        checkKey: [watchId, checkedAt] },
      { type: 'citation', sourceKey: [false, 'gone', 'en'], snapshot: { ...snapshot, citation: 'Gone source' } },
    ] }] };
    const resolved = await resolveBriefCitations(document, loader);
    expect(sourceKeys).toEqual([['[false,"act-1","en"]', '[true,"gaz-1","fr"]', '[false,"gone","en"]']]);
    expect(checkKeys).toEqual([['["' + watchId + '","' + checkedAt + '"]']]);
    expect(resolved.references.map(reference => [reference.number, reference.key, reference.status])).toEqual([
      [1, '[false,"act-1","en"]', 'ok'],
      [2, '[true,"gaz-1","fr"]', 'drift'],
      [3, '[false,"gone","en"]', 'broken'],
    ]);
    expect(resolved.byKey.get('[false,"gone","en"]')?.number).toBe(3);
    expect(resolved.references[1]?.checkKeys).toEqual(['["' + watchId + '","' + checkedAt + '"]']);
    expect(resolved.checks).toEqual([{ key: '["' + watchId + '","' + checkedAt + '"]', watchId, citedAt: checkedAt,
      status: 'drift', live: expect.objectContaining({ watchId, checkedAt: newerCheckedAt }) }]);
  });

  it('classifies a malformed stored key as broken without calling the loader', async () => {
    let calls = 0;
    const resolved = await resolveBriefCitations({ blocks: [{ content: [
      { type: 'citation', sourceKey: 'not-a-key', snapshot },
    ] }] }, { sources: async () => { calls += 1; return []; } });
    expect(calls).toBe(0);
    expect(resolved.references[0]).toMatchObject({ key: 'not-a-key', sourceKey: null, number: 1, status: 'broken' });
  });
});

describe('brief citation ownership', () => {
  const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
  const keyDefinitionPatterns = [
    /JSON\.stringify\(\s*\[\s*Boolean\(/u,
    /JSON\.stringify\(\s*\[[^\]]*checkedAt/u,
    /\bfunction\s+(?!resolve)[A-Za-z]*SourceKey\s*\(/u,
    /\bfunction\s+(?!resolve)[A-Za-z]*CheckKey\s*\(/u,
  ];

  function sourceFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      const path = join(directory, entry.name);
      return entry.isDirectory() ? sourceFiles(path) : /\.(?:ts|tsx)$/u.test(entry.name) ? [path] : [];
    });
  }

  it('defines source and check keys only in brief-citation.ts', () => {
    const allowed = join(repositoryRoot, 'src/web/brief-citation.ts');
    const files = [...sourceFiles(join(repositoryRoot, 'src')), ...sourceFiles(join(repositoryRoot, 'services/home/app'))];
    const offenders = files.filter(file => file !== allowed).flatMap(file => {
      const content = readFileSync(file, 'utf8');
      return keyDefinitionPatterns.filter(pattern => pattern.test(content))
        .map(pattern => relative(repositoryRoot, file) + ' matches ' + String(pattern));
    });
    expect(offenders).toEqual([]);
  });

  it('detects a planted local key helper and the canonical definition', () => {
    expect(keyDefinitionPatterns.some(pattern =>
      pattern.test("function localSourceKey(x) { return JSON.stringify([Boolean(x.g), x.id, x.language]); }"))).toBe(true);
    expect(keyDefinitionPatterns.some(pattern =>
      pattern.test("function localCheckKey(x) { return JSON.stringify([x.id, x.lastCheck.checkedAt]); }"))).toBe(true);
    expect(keyDefinitionPatterns.some(pattern =>
      pattern.test(readFileSync(join(repositoryRoot, 'src/web/brief-citation.ts'), 'utf8')))).toBe(true);
  });
});
