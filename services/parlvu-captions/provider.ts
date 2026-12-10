/**
 * The ASR seam. Capture, storage and the surface never name a vendor; they
 * call `AsrProvider`.
 *
 * Workers AI is the shipped provider. Cohere Transcribe 2 was evaluated on
 * 2026-12-09 (docs/parlvu/06-captions.md): its endpoint takes multipart files
 * in flac/mp3/ogg/wav only, so raw HLS AAC segments would need a transcoder,
 * and it has no streaming or per-segment endpoint. Workers AI accepts the
 * segment bytes as they arrive. The interface keeps the swap cheap.
 */

export interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export interface AsrUtterance {
  startSec: number;
  endSec: number;
  text: string;
}

export interface TranscriptionResult {
  text: string;
  language: string | null;
  languageProbability: number | null;
  durationSec: number | null;
  /** Speech after the model's own VAD. Billing is per submitted audio minute. */
  speechSec: number | null;
  utterances: AsrUtterance[];
  avgLogprob: number | null;
  noSpeechProb: number | null;
  neurons: number | null;
}

export interface AsrProvider {
  /** Stable id recorded on every stored segment. */
  readonly id: string;
  transcribe(audio: Uint8Array): Promise<TranscriptionResult>;
}

export class AsrError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'AsrError';
    this.status = status;
  }
}

export const WORKERS_AI_WHISPER = '@cf/openai/whisper-large-v3-turbo';

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Base64 for a byte array, chunked so a large segment cannot blow the stack. */
export function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

function utterancesOf(segments: unknown[]): AsrUtterance[] {
  const out: AsrUtterance[] = [];
  for (const entry of segments) {
    const raw = object(entry);
    if (!raw) continue;
    const start = number(raw.start);
    const end = number(raw.end);
    const content = text(raw.text).trim();
    if (start === null || end === null || end <= start || !content) continue;
    out.push({ startSec: start, endSec: end, text: content });
  }
  return out;
}

export function workersAiAsr(ai: AiBinding, model = WORKERS_AI_WHISPER): AsrProvider {
  return {
    id: model,
    async transcribe(audio: Uint8Array): Promise<TranscriptionResult> {
      let response: unknown;
      let lastError = 'Workers AI call failed';
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          response = await ai.run(model, { audio: base64(audio), vad_filter: true });
          break;
        } catch (error) {
          lastError = error instanceof Error ? error.message : lastError;
          // Platform 5xx and throttling are transient; a 4xx is not retried.
          if (attempt < 3 && !/\b(400|401|403|404|413|422)\b/u.test(lastError)) {
            await new Promise((resolve) => setTimeout(resolve, 750 * attempt * attempt));
            continue;
          }
          throw new AsrError(lastError, /\b429\b/u.test(lastError) ? 429 : 0);
        }
      }
      const result = object(response);
      if (!result) throw new AsrError('Workers AI returned no result');
      const info = object(result.transcription_info);
      const usage = object(result.usage);
      const segments = Array.isArray(result.segments) ? result.segments : [];
      const utterances = utterancesOf(segments);
      const logprobs = segments
        .map((entry) => number(object(entry)?.avg_logprob))
        .filter((value): value is number => value !== null);
      const noSpeech = segments
        .map((entry) => number(object(entry)?.no_speech_prob))
        .filter((value): value is number => value !== null);
      const json = JSON.stringify(result);
      return {
        text: text(result.text).trim(),
        language: typeof info?.language === 'string' ? info.language : null,
        languageProbability: number(info?.language_probability),
        durationSec: number(info?.duration),
        speechSec: number(info?.duration_after_vad),
        utterances,
        avgLogprob: logprobs.length ? logprobs.reduce((a, b) => a + b, 0) / logprobs.length : null,
        noSpeechProb: noSpeech.length ? Math.max(...noSpeech) : null,
        neurons: number(usage?.neurons) ?? (/neurons/u.test(json) ? number(JSON.parse(json).usage?.neurons) : null),
      };
    },
  };
}