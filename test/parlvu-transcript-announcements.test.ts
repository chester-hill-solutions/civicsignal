import { describe, expect, it, vi } from 'vitest';

// The panel is a .tsx module and the tooling tsconfig cannot typecheck JSX from
// a .ts test, so import it at runtime through Vite without a static specifier,
// the same pattern as test/parlvu-workspace.test.ts.
interface StorageStub {
  data: Map<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

type TranscriptModule = {
  transcriptCopy: Record<'en' | 'fr', Record<string, unknown>>;
  transcriptLagSeconds: (args: { nowMs: number; lastSegmentEndMs: number | null; stale: boolean; live: boolean }) => number | null;
  transcriptLagFor: (read: { state: string; transcript?: { segments: Array<{ endMs: number }>; coverage: { publishedThroughMs: number } } }, session: { stale: boolean; live: boolean }, nowMs: number, timelineStartMs: number | null) => number | null;
  readAnnouncePreference: (storage: StorageStub | null) => boolean;
  writeAnnouncePreference: (storage: StorageStub | null, announce: boolean) => void;
  announcementLive: (announce: boolean) => 'off' | 'polite';
  segmentLang: (track: 'en' | 'fr' | 'fl') => 'en' | 'fr' | undefined;
  TRANSCRIPT_ANNOUNCE_STORAGE_KEY: string;
};

const transcript = await vi.importActual('../services/home/app/parlvu-transcript.tsx') as TranscriptModule;

function storage(initial: Record<string, string> = {}): StorageStub {
  return {
    data: new Map(Object.entries(initial)),
    getItem(key) { return this.data.get(key) ?? null; },
    setItem(key, value) { this.data.set(key, value); },
  };
}

const liveSession = { live: true, stale: false };

describe('transcript lag indicator', () => {
  it('is hidden below the ten second threshold', () => {
    expect(transcript.transcriptLagSeconds({ ...liveSession, nowMs: 100_000, lastSegmentEndMs: 90_600 })).toBeNull();
  });

  it('shows the rounded lag at and above the threshold', () => {
    expect(transcript.transcriptLagSeconds({ ...liveSession, nowMs: 100_000, lastSegmentEndMs: 90_000 })).toBe(10);
    expect(transcript.transcriptLagSeconds({ ...liveSession, nowMs: 100_000, lastSegmentEndMs: 87_400 })).toBe(13);
  });

  it('clamps a future segment end to zero instead of going negative', () => {
    expect(transcript.transcriptLagSeconds({ ...liveSession, nowMs: 100_000, lastSegmentEndMs: 105_000 })).toBeNull();
  });

  it('is hidden when the session is stale or not live', () => {
    expect(transcript.transcriptLagSeconds({ live: true, stale: true, nowMs: 100_000, lastSegmentEndMs: 10_000 })).toBeNull();
    expect(transcript.transcriptLagSeconds({ live: false, stale: false, nowMs: 100_000, lastSegmentEndMs: 10_000 })).toBeNull();
  });

  it('is hidden when the data is missing', () => {
    expect(transcript.transcriptLagSeconds({ ...liveSession, nowMs: 100_000, lastSegmentEndMs: null })).toBeNull();
    expect(transcript.transcriptLagSeconds({ ...liveSession, nowMs: Number.NaN, lastSegmentEndMs: 10_000 })).toBeNull();
  });

  it('prefers the last segment end and falls back to the coverage edge', () => {
    const ready = (segments: Array<{ endMs: number }>, publishedThroughMs: number) => ({
      state: 'ready',
      transcript: { segments, coverage: { publishedThroughMs } },
    });
    // nowMs is wall clock; the player timeline starts at 1_000_000, so the
    // player-clock now is 100_000 in each case.
    expect(transcript.transcriptLagFor(ready([{ endMs: 60_000 }, { endMs: 80_000 }], 95_000), liveSession, 1_100_000, 1_000_000)).toBe(20);
    expect(transcript.transcriptLagFor(ready([], 85_000), liveSession, 1_100_000, 1_000_000)).toBe(15);
    expect(transcript.transcriptLagFor({ state: 'pending' }, liveSession, 1_100_000, 1_000_000)).toBeNull();
    expect(transcript.transcriptLagFor(ready([{ endMs: 80_000 }], 95_000), liveSession, 1_100_000, null)).toBeNull();
  });
});

describe('announcement preference', () => {
  it('is off by default', () => {
    expect(transcript.readAnnouncePreference(storage())).toBe(false);
    expect(transcript.readAnnouncePreference(null)).toBe(false);
  });

  it('persists the toggle in the injected storage', () => {
    const stub = storage();
    transcript.writeAnnouncePreference(stub, true);
    expect(stub.getItem(transcript.TRANSCRIPT_ANNOUNCE_STORAGE_KEY)).toBe('on');
    expect(transcript.readAnnouncePreference(stub)).toBe(true);
    transcript.writeAnnouncePreference(stub, false);
    expect(transcript.readAnnouncePreference(stub)).toBe(false);
  });

  it('treats a malformed stored value as off', () => {
    for (const value of ['', 'yes', 'ON', 'true', '1']) {
      expect(transcript.readAnnouncePreference(storage({ [transcript.TRANSCRIPT_ANNOUNCE_STORAGE_KEY]: value }))).toBe(false);
    }
  });

  it('survives storage that throws', () => {
    const blocked: StorageStub = {
      data: new Map(),
      getItem() { throw new Error('blocked'); },
      setItem() { throw new Error('blocked'); },
    };
    expect(transcript.readAnnouncePreference(blocked)).toBe(false);
    expect(() => transcript.writeAnnouncePreference(blocked, true)).not.toThrow();
  });
});

describe('announcement aria-live', () => {
  it('derives the list live region from the preference', () => {
    expect(transcript.announcementLive(false)).toBe('off');
    expect(transcript.announcementLive(true)).toBe('polite');
  });
});

describe('segment lang', () => {
  it('maps the official languages and leaves Floor undetermined', () => {
    expect(transcript.segmentLang('en')).toBe('en');
    expect(transcript.segmentLang('fr')).toBe('fr');
    expect(transcript.segmentLang('fl')).toBeUndefined();
  });
});

describe('transcript copy', () => {
  it('has identical keys in English and French', () => {
    expect(shape(transcript.transcriptCopy.fr)).toEqual(shape(transcript.transcriptCopy.en));
  });
});

function shape(value: unknown): unknown {
  if (typeof value === 'function') return 'function';
  if (Array.isArray(value)) return value.map(shape);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, child]) => [key, shape(child)]));
  }
  return typeof value;
}
