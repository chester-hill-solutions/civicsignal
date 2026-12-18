import { describe, expect, it } from 'vitest';
import {
  clipAttribution,
  clipCitation,
  clipCitationMaxLength,
  clipCopyText,
  clipListCopy,
  clipSection,
} from '../src/web/policy-clip-citation';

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