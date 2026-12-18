import { describe, expect, it, vi } from 'vitest';
import { clipListCopy } from '../src/web/policy-clip-citation';
import { liveCopy } from '../services/home/app/calendar-live';
import { markCopy } from '../services/home/app/parlvu-marks';
import { liveOverviewCopy } from '../services/home/app/workspace-copy';

// docs/parlvu/04 section 11.5: every ParlVu copy object has identical EN/FR
// keys. .tsx modules are imported through Vite (the tooling tsconfig has no
// JSX), the same pattern as test/parlvu-transcript-announcements.test.ts.
type CopyValue = unknown;

interface CopyPair { en: CopyValue; fr: CopyValue }

const transcript = (await vi.importActual('../services/home/app/parlvu-transcript.tsx')) as { transcriptCopy: CopyPair };
const liveRoute = (await vi.importActual('../services/home/app/routes/workspace-live.tsx')) as { copy: CopyPair };
const clips = (await vi.importActual('../services/home/app/policy-file-clips.tsx')) as { clipCiteCopy: CopyPair };
const evidence = (await vi.importActual('../services/home/app/policy-file-evidence.tsx')) as { copy: CopyPair };

interface CopyObject {
  name: string;
  en: CopyValue;
  fr: CopyValue;
}

// Every ParlVu copy object in the repo. Each one is checked; nothing is skipped.
const objects: CopyObject[] = [
  { name: 'transcriptCopy (services/home/app/parlvu-transcript.tsx)', en: transcript.transcriptCopy.en, fr: transcript.transcriptCopy.fr },
  { name: 'markCopy (services/home/app/parlvu-marks.ts)', en: markCopy.en, fr: markCopy.fr },
  { name: 'clipListCopy (src/web/policy-clip-citation.ts)', en: clipListCopy.en, fr: clipListCopy.fr },
  { name: 'clipCiteCopy (services/home/app/policy-file-clips.tsx)', en: clips.clipCiteCopy.en, fr: clips.clipCiteCopy.fr },
  { name: 'liveOverviewCopy (services/home/app/workspace-copy.ts)', en: liveOverviewCopy.en, fr: liveOverviewCopy.fr },
  { name: 'copy (services/home/app/routes/workspace-live.tsx)', en: liveRoute.copy.en, fr: liveRoute.copy.fr },
  { name: 'liveCopy (services/home/app/calendar-live.ts)', en: liveCopy.en, fr: liveCopy.fr },
  { name: 'copy (services/home/app/policy-file-evidence.tsx)', en: evidence.copy.en, fr: evidence.copy.fr },
];

function typeName(value: CopyValue): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * Recursive EN/FR parity: the same keys at every level, the same value kind,
 * and functions with the same arity. Returns every problem, never the first,
 * so one failure lists the whole gap.
 */
function parityProblems(en: CopyValue, fr: CopyValue, path: string): string[] {
  if (typeof en === 'function' || typeof fr === 'function') {
    if (typeof en !== 'function' || typeof fr !== 'function') {
      return [`${path}: EN is ${typeName(en)} but FR is ${typeName(fr)}`];
    }
    return en.length === fr.length
      ? []
      : [`${path}: function arity differs (EN ${en.length}, FR ${fr.length})`];
  }
  if (typeName(en) !== typeName(fr)) return [`${path}: EN is ${typeName(en)} but FR is ${typeName(fr)}`];
  if (Array.isArray(en) && Array.isArray(fr)) {
    if (en.length !== fr.length) return [`${path}: array length differs (EN ${en.length}, FR ${fr.length})`];
    return en.flatMap((value, index) => parityProblems(value, fr[index], `${path}[${index}]`));
  }
  if (en !== null && typeof en === 'object' && fr !== null && typeof fr === 'object') {
    const enRecord = en as Record<string, CopyValue>;
    const frRecord = fr as Record<string, CopyValue>;
    const enKeys = Object.keys(enRecord).sort();
    const frKeys = Object.keys(frRecord).sort();
    const problems = [
      ...enKeys.filter((key) => !frKeys.includes(key)).map((key) => `${path}.${key}: missing in FR`),
      ...frKeys.filter((key) => !enKeys.includes(key)).map((key) => `${path}.${key}: extra in FR`),
    ];
    for (const key of enKeys) {
      if (frKeys.includes(key)) problems.push(...parityProblems(enRecord[key], frRecord[key], `${path}.${key}`));
    }
    return problems;
  }
  return [];
}

describe('ParlVu EN/FR copy parity', () => {
  it('checks the full list of copy objects', () => {
    expect(objects.map((entry) => entry.name)).toHaveLength(8);
    for (const entry of objects) {
      expect(typeName(entry.en), entry.name).toBe('object');
      expect(typeName(entry.fr), entry.name).toBe('object');
    }
  });

  it.each(objects)('$name has identical EN and FR keys', ({ name, en, fr }) => {
    expect(parityProblems(en, fr, name)).toEqual([]);
  });

  it('detects a missing key, an extra key and a different function arity', () => {
    expect(parityProblems({ a: 'x' }, { b: 'x' }, 'copy')).toEqual([
      'copy.a: missing in FR',
      'copy.b: extra in FR',
    ]);
    expect(parityProblems({ nested: { a: 'x' } }, { nested: {} }, 'copy'))
      .toEqual(['copy.nested.a: missing in FR']);
    expect(parityProblems({ f: (value: string) => value }, { f: () => '' }, 'copy'))
      .toEqual(['copy.f: function arity differs (EN 1, FR 0)']);
  });
});
