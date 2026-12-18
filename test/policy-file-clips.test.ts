import { createElement } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import {
  clipAttribution,
  clipCitation,
  clipCitationMaxLength,
  clipCopyText,
  clipListCopy,
  clipSection,
} from '../src/web/policy-clip-citation';
import type { ClipRecord } from '../src/web/policy-clips.server';
// @ts-expect-error -- Vitest transforms TSX; the tooling tsconfig leaves JSX disabled.
import { clipCiteCopy, PolicyFileClips } from '../services/home/app/policy-file-clips';

const base = { title: 'HoC Sitting No. 180', eventDate: '2026-12-07', inMs: 1000, outMs: 65_000 } as const;
const officialUrl = 'https://parlavu.parl.gc.ca/en/player?stream=floor';

describe('clipSection', () => {
  it('zero-pads every part', () => {
    expect(clipSection(0, 1000)).toBe('00:00:00-00:00:01');
  });

  it('formats sub-minute marks', () => {
    expect(clipSection(500, 59_900)).toBe('00:00:00-00:00:59');
  });

  it('keeps multi-hour sittings', () => {
    expect(clipSection(3_661_000, 11_107_000)).toBe('01:01:01-03:05:07');
  });
});

describe('clipCitation', () => {
  it('writes the English citation', () => {
    expect(clipCitation({ ...base, language: 'en' }))
      .toBe('ParlVu - HoC Sitting No. 180 - 2026-12-07 - 00:00:01-00:01:05 - unofficial transcript');
  });

  it('writes the French citation', () => {
    expect(clipCitation({ ...base, language: 'fr' }))
      .toBe('ParlVu - HoC Sitting No. 180 - 2026-12-07 - 00:00:01-00:01:05 - transcription non officielle');
  });

  it('truncates to the 240-character design limit', () => {
    const citation = clipCitation({ ...base, title: 'A very long session title '.repeat(20), language: 'en' });
    expect(citation.length).toBeLessThanOrEqual(clipCitationMaxLength);
    expect(citation.endsWith('…')).toBe(true);
  });
});

describe('clipAttribution', () => {
  it('names the Commons and the unofficial transcript in both languages', () => {
    expect(clipAttribution('en')).toBe('House of Commons - unofficial transcript');
    expect(clipAttribution('fr')).toBe('Chambre des communes - transcription non officielle');
  });
});

describe('clipCopyText', () => {
  it('copies the citation, attribution, official link and caveat', () => {
    const copied = clipCopyText({ ...base, language: 'en', officialUrl });
    expect(copied).toContain(clipCitation({ ...base, language: 'en' }));
    expect(copied).toContain(clipAttribution('en'));
    expect(copied).toContain(officialUrl);
    expect(copied).toContain('Transcript may contain errors. It is not the official record.');
  });

  it('repeats the caveat in French', () => {
    const copied = clipCopyText({ ...base, language: 'fr', officialUrl });
    expect(copied).toContain('La transcription peut contenir des erreurs. Elle ne constitue pas le compte rendu officiel.');
  });
});

describe('clip list copy', () => {
  it('has the same keys in English and French', () => {
    expect(Object.keys(clipListCopy.fr).sort()).toEqual(Object.keys(clipListCopy.en).sort());
  });

  it('has no empty translation', () => {
    for (const language of ['en', 'fr'] as const) {
      for (const [key, value] of Object.entries(clipListCopy[language])) {
        if (typeof value === 'function') expect(value('Clip'), `${language}.${key}`).not.toBe('');
        else expect(value.trim(), `${language}.${key}`).not.toBe('');
      }
    }
  });
});
const clip: ClipRecord = {
  id: 'clip-1', sessionKey: '46229:2026-12-07', channel: 'HoC Sitting No. 180',
  officialUrl, inMs: 1000, outMs: 65_000, clockSource: 'stream', asrOffsetMs: 0,
  note: null, author: 'Analyst', createdAt: Date.parse('2026-12-07T21:30:00Z'),
  asrModel: null, asrVersion: null, confidenceFlag: null, transcriptAvailable: true,
  officialRecordUrl: null,
  excerpts: [{ id: 'excerpt-1', language: 'fr', track: 'fl', startMs: 1000, endMs: 65_000,
    text: 'Texte de l’extrait', asrModel: null, asrVersion: null, confidenceFlag: null }],
};

async function renderClipList(language: 'en' | 'fr', options: { canWrite?: boolean; canCiteToBrief?: boolean } = {}) {
  const path = '/workspaces/ws/files/file-1';
  const destination = language === 'fr' ? `${path}?lang=fr` : path;
  const handler = createStaticHandler([{ path, Component: () => createElement(PolicyFileClips, {
    language, clips: Promise.resolve({ state: 'ok' as const, clips: [clip] }),
    canWrite: options.canWrite ?? true, canCiteToBrief: options.canCiteToBrief ?? true, destination,
  }) }]);
  const context = await handler.query(new Request(`https://civicsignal.test${destination}`));
  if (context instanceof Response) throw new Error('Expected clip list route context');
  const stream = await renderToReadableStream(createElement(StaticRouterProvider, {
    router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
  }));
  await stream.allReady;
  return new Response(stream).text();
}

describe('clip list actions', () => {
  it('renders both cite actions with only structural intent fields', async () => {
    for (const language of ['en', 'fr'] as const) {
      const html = await renderClipList(language);
      const t = clipCiteCopy[language];
      expect(html).toContain(t.cite);
      expect(html).toContain(t.citeToBrief);
      expect(html).toContain('name="intent" value="cite-clip"');
      expect(html).toContain('name="intent" value="cite-clip-to-brief"');
      expect(html).toContain('name="clipId" value="clip-1"');
      // Spoken excerpt language wins for the citation language field.
      expect(html).toContain('name="language" value="fr"');
      expect(html).not.toMatch(/name="(?:citation|excerpt|title|sourceUrl|officialUrl|act|section|attribution)"/u);
      expect(html).toContain(`action="${language === 'fr' ? '/workspaces/ws/files/file-1?lang=fr' : '/workspaces/ws/files/file-1'}"`);
    }
  });

  it('hides cite-to-brief behind the brief gate and both actions from viewers', async () => {
    const gated = await renderClipList('en', { canCiteToBrief: false });
    expect(gated).toContain('value="cite-clip"');
    expect(gated).not.toContain('value="cite-clip-to-brief"');
    const viewer = await renderClipList('en', { canWrite: false });
    expect(viewer).not.toContain('value="cite-clip"');
    expect(viewer).not.toContain('value="cite-clip-to-brief"');
  });

  it('keeps the new copy keys in both languages', () => {
    expect(Object.keys(clipCiteCopy.fr).sort()).toEqual(Object.keys(clipCiteCopy.en).sort());
    expect(clipCiteCopy.en.citeToBrief).not.toBe('');
    expect(clipCiteCopy.fr.citeToBrief).not.toBe('');
  });
});
