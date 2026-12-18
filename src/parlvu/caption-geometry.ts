/**
 * ParlVu caption geometry: HLS media playlists, segment alignment on the player
 * timeline, and WebVTT.
 *
 * Pure: no network, clock or storage, so every rule is testable. The capture
 * service owns the fetch, ASR call and storage; this module owns the arithmetic
 * that decides where a cue sits.
 *
 * Timeline contract (docs/parlvu/06-captions.md):
 * - The archive playlist starts with the publisher's pre-roll (`PreRoll` on the
 *   stream, 30 s for event 46203), so player time is source time minus pre-roll.
 * - Player 0 is `mediaStartTime` from the player page.
 * - Every cue is clamped to its segment and never overlaps the previous cue.
 */

export type CaptionTrack = 'fl' | 'en' | 'fr';
export type CaptionLanguage = 'en' | 'fr' | 'und';

export interface MediaSegment {
  /** EXT-X-MEDIA-SEQUENCE value for this segment. */
  sequence: number;
  /** URI exactly as the playlist gives it (relative or absolute). */
  uri: string;
  durationMs: number;
}

export interface MediaPlaylist {
  targetDurationMs: number;
  mediaSequence: number;
  segments: MediaSegment[];
}

const EXTINF = /^#EXTINF:\s*([0-9]+(?:\.[0-9]+)?)/;
const TARGET = /^#EXT-X-TARGETDURATION:\s*([0-9]+)/;
const SEQUENCE = /^#EXT-X-MEDIA-SEQUENCE:\s*([0-9]+)/;

/** Parses an HLS media playlist. Throws on a playlist with no segments. */
export function parseMediaPlaylist(text: string): MediaPlaylist {
  const lines = text.split(/\r?\n/u);
  let targetDurationMs = 0;
  let mediaSequence = 0;
  const segments: MediaSegment[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    if (!line) continue;
    const target = TARGET.exec(line);
    if (target) { targetDurationMs = Math.round(Number(target[1]) * 1000); continue; }
    const sequence = SEQUENCE.exec(line);
    if (sequence) { mediaSequence = Number(sequence[1]); continue; }
    const extinf = EXTINF.exec(line);
    if (!extinf) continue;
    const uri = lines[index + 1]?.trim() ?? '';
    if (!uri || uri.startsWith('#')) throw new Error('HLS segment is missing its URI.');
    segments.push({
      sequence: mediaSequence + segments.length,
      uri,
      durationMs: Math.round(Number(extinf[1]) * 1000),
    });
    index++;
  }
  if (segments.length === 0) throw new Error('HLS playlist has no segments.');
  return {
    targetDurationMs: targetDurationMs || segments[0].durationMs,
    mediaSequence,
    segments,
  };
}

/**
 * The first variant URI of an HLS master playlist, or null for a media
 * playlist. ParlVu's audio stream URL is a master that points at
 * chunklist.m3u8; the capture follows exactly one level.
 */
export function variantPlaylistUri(text: string): string | null {
  const lines = text.split(/\r?\n/u);
  for (let index = 0; index < lines.length; index++) {
    if (!lines[index].trim().startsWith('#EXT-X-STREAM-INF')) continue;
    for (let next = index + 1; next < lines.length; next++) {
      const uri = lines[next].trim();
      if (!uri || uri.startsWith('#')) continue;
      return uri;
    }
  }
  return null;
}

/** Resolves a playlist URI against the playlist URL (absolute URIs pass through). */
export function resolvePlaylistUri(playlistUrl: string, uri: string): string {
  return new URL(uri, playlistUrl).toString();
}

export interface CaptureAnchor {
  /** Last committed media sequence. */
  sequence: number;
  /** Source-time end of that segment, measured from playlist 0 (pre-roll included). */
  endMs: number;
}

export interface PlannedSegment extends MediaSegment {
  /** Source time from playlist start, pre-roll included. */
  sourceStartMs: number;
  sourceEndMs: number;
  /** Player time; the value a subtitle file uses. */
  startMs: number;
  endMs: number;
  /** True when the plan could not know the exact position and estimated it. */
  estimated: boolean;
  /** Entirely inside the publisher pre-roll; not part of the event. */
  preRollOnly: boolean;
}

export interface PlanOptions {
  /** Capture only sequences greater than this. */
  afterSequence: number;
  /** End of `afterSequence`, or null on the first run. */
  anchor: CaptureAnchor | null;
  preRollMs: number;
  limit: number;
  /**
   * Wall-clock source position of the live edge, from `mediaStartTime` to now.
   * Only used to place the first run of a sliding live window; a playlist that
   * starts at sequence 0 is placed from its own durations.
   */
  liveEdgeMs?: number;
}

export interface CapturePlan {
  segments: PlannedSegment[];
  /** Sequence to pass as `afterSequence` next time (last planned). */
  nextAfterSequence: number;
  /** Sequences between the anchor and the first planned one that slid out. */
  skipped: number;
}

/**
 * Places the next segments on both clocks. Forward only: a sequence at or
 * below `afterSequence` is never planned, so a re-run cannot duplicate audio.
 */
export function planCapture(playlist: MediaPlaylist, options: PlanOptions): CapturePlan {
  const { afterSequence, anchor, preRollMs, limit, liveEdgeMs } = options;
  const pending = playlist.segments.filter((segment) => segment.sequence > afterSequence);
  if (pending.length === 0) {
    return { segments: [], nextAfterSequence: afterSequence, skipped: 0 };
  }
  const first = pending[0];
  const skipped = Math.max(0, first.sequence - afterSequence - 1);

  let position: number;
  let estimated = false;
  if (anchor && anchor.sequence === afterSequence) {
    position = anchor.endMs;
    if (skipped > 0) {
      position += skipped * playlist.targetDurationMs;
      estimated = true;
    }
  } else if (anchor && afterSequence < playlist.mediaSequence) {
    // The anchor slid out of the window; estimate from the target duration.
    position = Math.max(0, anchor.endMs + (first.sequence - anchor.sequence) * playlist.targetDurationMs);
    estimated = true;
  } else if (playlist.mediaSequence === 0 && !anchor) {
    // A VOD playlist (and a live DVR window that starts at zero) is placed from
    // its own durations, even when resuming without a stored anchor.
    position = playlist.segments
      .filter((segment) => segment.sequence < first.sequence)
      .reduce((total, segment) => total + segment.durationMs, 0);
  } else if (liveEdgeMs !== undefined) {
    // First run on a sliding live window: anchor the end of the window to the
    // wall clock, then walk back through the durations we can see.
    position = liveEdgeMs;
    for (let index = pending.length - 1; index >= 0; index--) position -= pending[index].durationMs;
    estimated = true;
  } else {
    position = 0;
    estimated = true;
  }

  const segments: PlannedSegment[] = [];
  for (const segment of pending.slice(0, limit)) {
    const sourceStartMs = position;
    const sourceEndMs = sourceStartMs + segment.durationMs;
    segments.push({
      ...segment,
      sourceStartMs,
      sourceEndMs,
      startMs: Math.max(0, sourceStartMs - preRollMs),
      endMs: sourceEndMs - preRollMs,
      estimated,
      preRollOnly: sourceEndMs <= preRollMs,
    });
    position = sourceEndMs;
  }
  return {
    segments,
    nextAfterSequence: segments.at(-1)?.sequence ?? afterSequence,
    skipped,
  };
}

export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface AsrUtterance {
  startSec: number;
  endSec: number;
  text: string;
}

/**
 * Turns one segment's ASR utterances into cues on the player timeline. The
 * utterances are relative to the segment; they are clamped to it so a model
 * that overruns cannot claim the next segment's audio.
 */
export function cuesForSegment(segment: Pick<PlannedSegment, 'startMs' | 'endMs'>, utterances: AsrUtterance[]): Cue[] {
  const cues: Cue[] = [];
  for (const utterance of utterances) {
    const text = utterance.text.trim();
    if (!text) continue;
    const startMs = Math.max(segment.startMs, Math.min(segment.endMs, segment.startMs + Math.round(utterance.startSec * 1000)));
    const endMs = Math.max(startMs, Math.min(segment.endMs, segment.startMs + Math.round(utterance.endSec * 1000)));
    if (endMs <= startMs) continue;
    cues.push({ startMs, endMs, text });
  }
  return cues;
}

/** Sorts, removes overlaps and drops empty cues. */
export function normalizeCues(cues: Cue[]): Cue[] {
  const sorted = cues
    .filter((cue) => cue.text.trim() && cue.endMs > cue.startMs)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const out: Cue[] = [];
  for (const cue of sorted) {
    const previous = out.at(-1);
    if (previous && cue.startMs < previous.endMs) {
      // Keep the text and move the start to the previous end; a zero-length
      // remainder is dropped rather than emitted as a flash.
      if (previous.endMs >= cue.endMs) {
        previous.text = `${previous.text} ${cue.text}`.trim();
        continue;
      }
      cue.startMs = previous.endMs;
    }
    out.push(cue);
  }
  return out;
}

function timestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3_600_000);
  const minutes = Math.floor((clamped % 3_600_000) / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const millis = clamped % 1000;
  const pad = (value: number, width = 2) => String(value).padStart(width, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${pad(millis, 3)}`;
}

export interface VttOptions {
  track: CaptionTrack;
  language: CaptionLanguage;
  title?: string;
  /** Machine transcription is never the official record. */
  generatedAt?: string;
}

const TRACK_LABEL: Record<CaptionTrack, string> = {
  fl: 'Floor',
  en: 'English interpretation',
  fr: 'French interpretation',
};

/** Renders WebVTT. The header states the provenance on every file. */
export function vttFromCues(cues: Cue[], options: VttOptions): string {
  const lines = [
    'WEBVTT',
    '',
    `NOTE ParlVu ${TRACK_LABEL[options.track]} - machine transcription, ${options.language === 'und' ? 'language undetermined' : options.language} - unofficial, not the record`,
  ];
  if (options.title) lines.push(`NOTE Event: ${options.title}`);
  if (options.generatedAt) lines.push(`NOTE Generated: ${options.generatedAt}`);
  lines.push('');
  for (const cue of normalizeCues(cues)) {
    lines.push(`${timestamp(cue.startMs)} --> ${timestamp(cue.endMs)}`, cue.text, '');
  }
  return `${lines.join('\n')}\n`;
}

/** Language of one transcript, from the ASR's own detection. */
export function captionLanguage(detected: string | null, probability: number | null): CaptionLanguage {
  if (detected !== 'en' && detected !== 'fr') return 'und';
  if (probability !== null && probability < 0.5) return 'und';
  return detected;
}

export interface TrackIdentity {
  track: CaptionTrack;
  /** Interpretation tracks are a translator, not the member's own voice. */
  interpretation: boolean;
  label: string;
}

export function trackIdentity(track: CaptionTrack): TrackIdentity {
  return {
    track,
    interpretation: track !== 'fl',
    label: TRACK_LABEL[track],
  };
}