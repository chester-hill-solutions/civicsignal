import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseListEvents, parsePlayerPage } from '../src/parlvu/parse';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/parlvu/${name}`, import.meta.url), 'utf8');
const live = fixture('player-live.html');
const archive = fixture('player-archive.html');
const list = fixture('list.json');

describe('player page (E2 live)', () => {
  it('reads the identity, title, start time and live status', () => {
    const page = parsePlayerPage(live);
    expect(page).toMatchObject({
      contentEntityId: '46229',
      title: 'HoC Sitting No. 180',
      meetingStatus: 1,
      status: 'live',
      mediaStartTime: '2026-12-07T11:00:56',
      mediaEndTime: null,
      venueId: '174',
    });
    expect(page?.ceLanguages.map((language) => language.language)).toEqual(['fl', 'en', 'fr']);
  });

  it('normalizes audio and video streams across fl, en and fr', () => {
    const streams = parsePlayerPage(live)?.availableStreams ?? [];
    expect(new Set(streams.map((stream) => stream.language))).toEqual(new Set(['fl', 'en', 'fr']));
    expect(streams.some((stream) => stream.kind === 'audio' && stream.audioOnly)).toBe(true);
    expect(streams.some((stream) => stream.kind === 'video' && !stream.audioOnly)).toBe(true);
    expect(streams).toContainEqual(expect.objectContaining({
      language: 'en', kind: 'audio', audioOnly: true, isLive: true, tag: 'English Audio',
    }));
    // The fixture's `&amp;` is decoded to a plain query separator.
    expect(streams.find((stream) => stream.tag === 'English Audio')?.url)
      .toContain('Playlist.m3u8?DVR&ContentEntity=46229');
  });

  it('drops non-https stream URLs', () => {
    const streams = parsePlayerPage(live)?.availableStreams ?? [];
    expect(streams.every((stream) => stream.url.startsWith('https://'))).toBe(true);
    expect(streams.some((stream) => stream.tag === 'Insecure Audio')).toBe(false);
  });
});

describe('player page (E8 archive)', () => {
  it('reads an adjourned page with an end time and no live streams', () => {
    const page = parsePlayerPage(archive);
    expect(page).toMatchObject({
      contentEntityId: '46203',
      title: 'HoC Sitting No. 179',
      meetingStatus: -1,
      status: 'adjourned',
      mediaStartTime: '2026-12-04T10:00:34',
      mediaEndTime: '2026-12-04T13:27:25',
    });
    expect(page?.availableStreams.length).toBeGreaterThan(0);
    expect(page?.availableStreams.every((stream) => !stream.isLive)).toBe(true);
  });
});

describe('player page status rules', () => {
  it('is unknown without a live stream even when the meeting status is 1', () => {
    const page = parsePlayerPage(live.replaceAll('"IsLive":true', '"IsLive":false'));
    expect(page?.status).toBe('unknown');
  });

  it('returns null for malformed HTML or a page without an entity id', () => {
    expect(parsePlayerPage('<html><body>not a player</body></html>')).toBeNull();
    expect(parsePlayerPage(live.replace('var contentEntityId = 46229;', ''))).toBeNull();
  });
});

describe('list API (E7)', () => {
  it('reads the event identity and metadata', () => {
    expect(parseListEvents(list)).toEqual([
      {
        id: '46229',
        title: 'HoC Sitting No. 180',
        scheduledStart: '2026-12-07T11:00:00',
        actualStart: '2026-12-07T11:00:56',
        actualEnd: null,
        statusDesc: 'Live',
        location: 'West Block - Chamber',
        committeeId: null,
        categoryId: '523',
        foreignKey: '13721525',
      },
    ]);
  });

  it('returns an empty list for malformed JSON', () => {
    expect(parseListEvents('{not json')).toEqual([]);
  });
});