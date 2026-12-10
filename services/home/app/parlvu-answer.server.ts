/**
 * Reads the sitting answer through the workspace API binding.
 *
 * The browser never holds the API key: the Home resource route calls this and
 * forwards only the answer, its ETag and the checked-at stamp. A missing
 * binding, a 501, a 400, a timeout or a malformed body is "unavailable"; an
 * empty answer is only empty when the API actually returned one.
 */
import { readJsonBody } from '../../../src/http';
import { isSittingAnswer, type SittingAnswer } from './parlvu-answer';
import { workspaceApiRequest, type WorkspaceApiEnv } from './workspace-api.server';

export type SittingLoad =
  | { status: 'ok'; answer: SittingAnswer; etag: string | null }
  | { status: 'not-modified'; etag: string | null }
  | { status: 'unavailable' };

export interface SittingLoadOptions {
  /** today, yesterday or YYYY-MM-DD. */
  date: string;
  wait?: number;
  etag?: string | null;
}

export async function loadSittingAnswer(
  env: WorkspaceApiEnv,
  workspaceId: string,
  options: SittingLoadOptions,
): Promise<SittingLoad> {
  const request = workspaceApiRequest(env, workspaceId);
  if (!request) return { status: 'unavailable' };
  const query: Record<string, string | number> = {};
  if (options.wait && options.wait > 0) query.wait = options.wait;
  const headers: Record<string, string> = {};
  if (options.etag) headers['If-None-Match'] = options.etag;
  try {
    const response = await request(
      `/api/parlvu/sitting/${encodeURIComponent(options.date)}`,
      query,
      { headers, timeoutMs: options.wait ? 30_000 : 12_000 },
    );
    const etag = response.headers.get('etag');
    if (response.status === 304) {
      await response.body?.cancel().catch(() => {});
      return { status: 'not-modified', etag };
    }
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      return { status: 'unavailable' };
    }
    const body = await readJsonBody(response, 512 * 1024);
    if (!isSittingAnswer(body)) return { status: 'unavailable' };
    return { status: 'ok', answer: body, etag };
  } catch {
    return { status: 'unavailable' };
  }
}
