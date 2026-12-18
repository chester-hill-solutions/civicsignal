import { describe, expect, it } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/types';

const origin = 'https://civicsignal.test';
const ctx = {
  waitUntil() {}, passThroughOnException() {}, props: {},
  get tracing(): never { throw new Error('A 401 never needs tracing.'); },
} as unknown as ExecutionContext;

function request(headers: Record<string, string> = {}): Promise<Response> {
  return worker.fetch(new Request(`${origin}/api/statutes`, { headers }), {} as Env, ctx);
}

describe('API 401 message language', () => {
  it('answers KEY_REQUIRED in French for Accept-Language fr, keeping the envelope', async () => {
    const french = await request({ 'Accept-Language': 'fr-CA,fr;q=0.9' });
    expect(french.status).toBe(401);
    expect(french.headers.get('WWW-Authenticate')).toBe('Bearer realm="CivicSignal"');
    const body = await french.json() as { error: string; code: string; correlationId: string; timestamp: number };
    expect(body.error).toBe('Une clé API Bearer est requise.');
    expect(body.code).toBe('KEY_REQUIRED');
    expect(body.correlationId).toMatch(/^req_/);
    expect(Number.isInteger(body.timestamp)).toBe(true);

    const english = await request();
    expect(english.status).toBe(401);
    expect((await english.json() as { error: string }).error).toBe('A Bearer API key is required.');
  });

  it('treats anything but fr or fr-* as English', async () => {
    for (const header of ['en-US,en;q=0.9,fr;q=0.8', 'es', 'de-DE', '']) {
      const response = await request(header ? { 'Accept-Language': header } : {});
      expect((await response.json() as { error: string }).error, header).toBe('A Bearer API key is required.');
    }
  });

  it('localizes KEY_INVALID for French only', async () => {
    const french = await request({ Authorization: 'Basic abc', 'Accept-Language': 'fr' });
    expect(french.status).toBe(401);
    expect(await french.json()).toMatchObject({ code: 'KEY_INVALID', error: 'La clé API est invalide, expirée ou révoquée.' });

    const english = await request({ Authorization: 'Basic abc' });
    expect(await english.json()).toMatchObject({ code: 'KEY_INVALID', error: 'The authorization header is invalid.' });
  });

  it('leaves 403 and 503 messages English', async () => {
    const forbidden = await request({ Authorization: 'Bearer pk_public', 'Accept-Language': 'fr' });
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toMatchObject({ code: 'WRONG_KEY_KIND', error: 'A public browser key cannot authorize this route.' });

    const unavailable = await request({ Authorization: 'Bearer sk_missing', 'Accept-Language': 'fr' });
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({ code: 'AUTH_UNAVAILABLE', error: 'Authorization is unavailable.' });
  });
});
