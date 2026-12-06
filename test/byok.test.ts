import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatByok, GENERATION_VALIDATION_CODES, GenerationValidationError, isByokProvider, isGenerationValidationCode, OPENCODE_ZEN_MODEL, OPENCODE_ZEN_LIMITS, PROVIDERS } from '../src/byok';
import { errorResponse } from '../src/http';
import type { Env } from '../src/types';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('BYOK upstream requests', () => {
  it.each(['anthropic','openai','google','opencode-zen'] as const)('preserves %s endpoint/auth/body/default model in one bounded POST',async provider=>{
    const key='fixture-generation-key',messages=[{role:'user',content:'A question'}],system='Use citations.';
    const answer='A cited answer.',reply=provider==='openai'?{choices:[{message:{content:answer}}]}:provider==='google'?{candidates:[{content:{parts:[{text:answer}]}}]}:{content:[{type:'text',text:answer}]};
    const send=vi.fn(async()=>Response.json(reply));vi.stubGlobal('fetch',send);
    const result=await chatByok({provider,apiKey:key,system,messages,maxTokens:128});
    const [url,init]=send.mock.calls[0] as unknown as [string,RequestInit];
    const models={anthropic:'claude-sonnet-4-5',openai:'gpt-4.1-mini',google:'gemini-2.5-flash','opencode-zen':'claude-haiku-4-5'};
    const endpoints={anthropic:'https://api.anthropic.com/v1/messages',openai:'https://api.openai.com/v1/chat/completions',google:'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent','opencode-zen':'https://opencode.ai/inference/anthropic/v1/messages'};
    expect(url).toBe(endpoints[provider]);expect(init.method).toBe('POST');expect(init.redirect).toBe('manual');expect(send).toHaveBeenCalledTimes(1);
    const headers=new Headers(init.headers);
    expect(headers.get(provider==='anthropic'?'x-api-key':provider==='google'?'x-goog-api-key':'authorization')).toBe(provider==='openai'||provider==='opencode-zen'?'Bearer '+key:key);
    if(provider==='anthropic')expect(headers.get('anthropic-version')).toBe('2023-06-01');
    const body=JSON.parse(String(init.body));
    expect(body).toEqual(provider==='google'?{systemInstruction:{parts:[{text:system}]},generationConfig:{maxOutputTokens:128},contents:[{role:'user',parts:[{text:'A question'}]}]}:
      provider==='openai'?{model:models[provider],max_tokens:128,messages:[{role:'system',content:system},...messages]}:{model:models[provider],max_tokens:128,system,messages});
    expect(result).toEqual({answer,provider,model:models[provider],cited:0});expect(JSON.stringify(result)).not.toContain(key);
  });
  it('authenticates a Google request with the supplied key in the header', async () => {
    const send = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'A cited answer.' }] } }] })));
    vi.stubGlobal('fetch', send);
    const result = await chatByok({ provider: 'google', apiKey: 'caller-generation-key', system: 'Use citations.', messages: [{ role: 'user', content: 'A question' }], maxTokens: 300 });
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
    expect(new Headers(init.headers).get('x-goog-api-key')).toBe('caller-generation-key');
    expect(JSON.parse(String(init.body)).generationConfig.maxOutputTokens).toBe(300);
    expect(String(init.body)).not.toContain('caller-generation-key');
    expect(result.answer).toBe('A cited answer.');
    expect(JSON.stringify(result)).not.toContain('caller-generation-key');
  });

  it('does not leak a key echoed by an upstream failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('caller-generation-key', { status: 401 })));
    await expect(chatByok({ provider: 'google', apiKey: 'caller-generation-key', system: '', messages: [{ role: 'user', content: 'A question' }] }))
      .rejects.toMatchObject({ name: 'GenerationFailureError', provider: 'google', phase: 'upstream-http', upstreamStatus: 401 });
  });

  it('accepts only actual provider names', () => {
    expect(isByokProvider('google')).toBe(true);
    expect(isByokProvider('constructor')).toBe(false);
    expect(isByokProvider('__proto__')).toBe(false);
  });
});

describe('OpenCode Zen Messages adapter', () => {
  const input = { provider: 'opencode-zen' as const, apiKey: 'caller-generation-key', system: 'Use the retrieved citation.',
    messages: [{ role: 'user', content: 'Name the cited statute.' }], maxTokens: 128 };
  it('uses the fixed paid model, bearer header, shared serializer/parser and requested128 bound', async () => {
    const send = vi.fn(async () => Response.json({ content: [{ type: 'text', text: ' A cited answer. ' }] }));
    vi.stubGlobal('fetch', send);
    const result = await chatByok(input);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://opencode.ai/inference/anthropic/v1/messages');
    expect(init.method).toBe('POST'); expect(init.redirect).toBe('manual');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer caller-generation-key');
    expect(new Headers(init.headers).has('x-api-key')).toBe(false);
    expect(JSON.parse(String(init.body))).toEqual({ model: OPENCODE_ZEN_MODEL, max_tokens: 128,
      system: input.system, messages: input.messages });
    expect(PROVIDERS['opencode-zen'].body).toBe(PROVIDERS.anthropic.body);
    expect(PROVIDERS['opencode-zen'].parse).toBe(PROVIDERS.anthropic.parse);
    expect(result).toEqual({ answer: 'A cited answer.', model: OPENCODE_ZEN_MODEL, provider: 'opencode-zen', cited: 0 });
    expect(JSON.stringify(result)).not.toContain(input.apiKey);expect(String(init.body)).not.toContain(input.apiKey);
  });
  it('rejects an unsupported API-family model without sending or falling back', async () => {
    const send = vi.fn();vi.stubGlobal('fetch', send);
    await expect(chatByok({ ...input, model: 'gpt-4.1-mini' })).rejects.toThrow('supports only');
    expect(send).not.toHaveBeenCalled();
  });
  it('keeps the product output-token schema separate from the128-token smoke', async () => {
    const send = vi.fn(async () => Response.json({ content: [{ type: 'text', text: 'A valid answer.' }] }));vi.stubGlobal('fetch', send);
    await chatByok({ ...input, maxTokens: 4096 });
    expect(JSON.parse(String((send.mock.calls[0] as unknown as [string, RequestInit])[1].body)).max_tokens).toBe(4096);
  });
  it.each([302, 401, 503])('refuses status%s once without returning an echoed key', async (status) => {
    const send = vi.fn(async () => new Response(input.apiKey, { status }));vi.stubGlobal('fetch', send);
    await expect(chatByok(input)).rejects.toMatchObject({ name: 'GenerationFailureError', provider: 'opencode-zen', phase: 'upstream-http', upstreamStatus: status });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it.each(['invalid-json', 'transport'])('sanitizes%s failures that contain the key', async (kind) => {
    vi.stubGlobal('fetch', vi.fn(async () => { if (kind === 'transport') throw Error(input.apiKey);return new Response(input.apiKey); }));
    await expect(chatByok(input)).rejects.toMatchObject({ phase: kind === 'transport' ? 'transport' : 'response-parse' });
  });
  it('caps the response before parsing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x'.repeat(OPENCODE_ZEN_LIMITS.responseBytes + 1))));
    await expect(chatByok(input)).rejects.toMatchObject({ phase: 'response-body', upstreamStatus: 200 });
  });
  it('refuses a successful provider response that echoes the generation key', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ content: [{ type: 'text', text: input.apiKey }] })));
    await expect(chatByok(input)).rejects.toMatchObject({ phase: 'response-validation', upstreamStatus: 200 });
  });
  it.each(['fetch', 'body', 'cleanup'])('bounds stalled%s without another send', async (kind) => {
    vi.useFakeTimers();let cancelled = 0;
    const send = vi.fn(async (_url: string, init: RequestInit) => {
      if (kind === 'fetch') return new Promise<Response>(() => {});
      return new Response(new ReadableStream<Uint8Array>({ start() {}, cancel() { cancelled++;if (kind === 'cleanup') return new Promise<void>(() => {}); } }), { status: kind === 'cleanup' ? 503 : 200 });
    });
    vi.stubGlobal('fetch', send);
    const request = expect(chatByok(input)).rejects.toMatchObject({ phase: kind === 'cleanup' ? 'upstream-http' : 'timeout',
      ...(kind === 'cleanup' ? { upstreamStatus: 503 } : kind === 'body' ? { upstreamStatus: 200 } : {}) });
    await vi.advanceTimersByTimeAsync(OPENCODE_ZEN_LIMITS.timeoutMs + 1);await request;
    expect(send).toHaveBeenCalledTimes(1);expect((send.mock.calls[0]![1].signal as AbortSignal).aborted).toBe(true);
    if (kind !== 'fetch') expect(cancelled).toBe(1);
  });
  it('checks elapsed time during immediately fulfilled empty chunks', async () => {
    let clock = 0;vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const send = vi.fn(async () => new Response(new ReadableStream<Uint8Array>({ pull(c) { clock += 10_000;c.enqueue(new Uint8Array()); } }, { highWaterMark: 0 })));
    vi.stubGlobal('fetch', send);
    await expect(chatByok(input)).rejects.toMatchObject({ phase: 'timeout' });expect(send).toHaveBeenCalledTimes(1);
  });
  it('disposes an immediately fulfilled response received past the monotonic deadline', async () => {
    let clock = 0,cancelled = 0;vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const send = vi.fn(async () => { clock = OPENCODE_ZEN_LIMITS.timeoutMs + 1;return new Response(new ReadableStream({ cancel() { cancelled++; } })); });
    vi.stubGlobal('fetch', send);
    await expect(chatByok(input)).rejects.toMatchObject({ phase: 'timeout' });expect(cancelled).toBe(1);expect(send).toHaveBeenCalledTimes(1);
  });
  it('keeps the shared parser inside the same absolute deadline', async () => {
    let clock = 0;vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const parse = PROVIDERS['opencode-zen'].parse;
    vi.spyOn(PROVIDERS['opencode-zen'], 'parse').mockImplementation((body) => { const result = parse(body);clock = OPENCODE_ZEN_LIMITS.timeoutMs + 1;return result; });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ content: [{ type: 'text', text: 'A cited answer.' }] })));
    await expect(chatByok(input)).rejects.toMatchObject({ phase: 'timeout' });
  });
  it('disposes a late response after the sole timed-out fetch', async () => {
    vi.useFakeTimers();let resolve!: (value: Response) => void,cancelled = 0;
    const send = vi.fn(() => new Promise<Response>((done) => { resolve = done; }));vi.stubGlobal('fetch', send);
    const request = expect(chatByok(input)).rejects.toMatchObject({ phase: 'timeout' });
    await vi.advanceTimersByTimeAsync(OPENCODE_ZEN_LIMITS.timeoutMs + 1);await request;
    resolve(new Response(new ReadableStream({ cancel() { cancelled++; } })));
    await vi.advanceTimersByTimeAsync(1);expect(cancelled).toBe(1);expect(send).toHaveBeenCalledTimes(1);
  });
});


describe('answer validation inside the one provider exchange', () => {
  const providers = ['anthropic', 'openai', 'google', 'opencode-zen'] as const;
  function reply(provider: typeof providers[number], answer: string) {
    return provider === 'openai' ? { choices: [{ message: { content: answer } }] } :
      provider === 'google' ? { candidates: [{ content: { parts: [{ text: answer }] } }] } :
      { content: [{ type: 'text', text: answer }] };
  }
  it.each(providers)('turns a %s validation exception into safe actual-200 metadata with one send', async (provider) => {
    const secret = 'fixture-validation-detail-must-stay-private';
    const send = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(reply(provider, 'A nonempty answer.')));
    vi.stubGlobal('fetch', send);
    const validateAnswer = vi.fn(() => { throw new Error(secret); });
    const pending = chatByok({ provider, apiKey: 'fixture-only-key', system: 'Keep the prompt unchanged.',
      messages: [{ role: 'user', content: 'A fixture question.' }], maxTokens: 128, validateAnswer });
    await expect(pending).rejects.toMatchObject({ name: 'GenerationFailureError', provider, phase: 'response-validation', upstreamStatus: 200 });
    await expect(pending).rejects.not.toThrow(secret);
    expect(validateAnswer).toHaveBeenCalledTimes(1); expect(validateAnswer).toHaveBeenCalledWith('A nonempty answer.');
    expect(send).toHaveBeenCalledTimes(1);
    const [, init] = send.mock.calls[0]!;
    expect(init?.redirect).toBe('manual');
    expect(String(init?.body)).not.toContain('validateAnswer');
  });
  it.each(['', 'fixture-only-key'])('checks empty text and key echo before the callback: %j', async (answer) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(reply('anthropic', answer))));
    const validateAnswer = vi.fn();
    await expect(chatByok({ provider: 'anthropic', apiKey: 'fixture-only-key', system: '',
      messages: [{ role: 'user', content: 'Question' }], validateAnswer })).rejects.toMatchObject({ phase: 'response-validation', upstreamStatus: 200 });
    expect(validateAnswer).not.toHaveBeenCalled();
  });
  it('refuses callback deadline overrun without another provider send', async () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const send = vi.fn(async () => Response.json(reply('google', 'A nonempty answer.')));
    vi.stubGlobal('fetch', send);
    await expect(chatByok({ provider: 'google', apiKey: 'fixture-only-key', system: '',
      messages: [{ role: 'user', content: 'Question' }],
      validateAnswer() { clock = OPENCODE_ZEN_LIMITS.timeoutMs + 1; },
    })).rejects.toMatchObject({ phase: 'timeout', upstreamStatus: 200 });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('closed diagnostic validation codes', () => {
  async function failureOf(promise: Promise<unknown>) {
    try { await promise; } catch (error) { return error; }
    throw new Error('expected the generation call to fail');
  }
  it('exposes only the closed code list, with key echo folded into prohibited-content', () => {
    expect(GENERATION_VALIDATION_CODES).toEqual([
      'provider-shape', 'empty-answer', 'prohibited-content', 'no-links',
      'destination-mismatch', 'malformed-markdown', 'unsupported-destination', 'citation-invalid',
    ]);
    expect(isGenerationValidationCode('provider-shape')).toBe(true);
    expect(isGenerationValidationCode('key-echo')).toBe(false);
    expect(isGenerationValidationCode('https://private.invalid/act/1')).toBe(false);
    expect(isGenerationValidationCode(undefined)).toBe(false);
  });
  it('maps a bad provider choices shape and non-string content to provider-shape with no leak', async () => {
    const key = 'fixture-provider-shape-key', secret = 'fixture-private-provider-detail';
    for (const reply of [{ choices: [{ message: { content: { private: secret } } }] }, {}, { choices: 'nope' }]) {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json(reply)));
      const error = await failureOf(chatByok({ provider: 'openai', apiKey: key, system: '',
        messages: [{ role: 'user', content: 'Question' }] }));
      expect(error).toMatchObject({ name: 'GenerationFailureError', provider: 'openai',
        phase: 'response-validation', upstreamStatus: 200, validationCode: 'provider-shape' });
      expect((error as Error).message).toBe('The generation call failed.');
      expect(JSON.stringify(error)).not.toContain(secret);
      expect(JSON.stringify(error)).not.toContain(key);
      expect((error as { cause?: unknown }).cause).toBeUndefined();
      vi.unstubAllGlobals();
    }
  });
  it('maps whitespace-only content to empty-answer before the callback, with no code on success', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ content: [{ type: 'text', text: ' \n\t ' }] })));
    const validateAnswer = vi.fn();
    const error = await failureOf(chatByok({ provider: 'anthropic', apiKey: 'fixture-only-key', system: '',
      messages: [{ role: 'user', content: 'Question' }], validateAnswer }));
    expect(error).toMatchObject({ phase: 'response-validation', upstreamStatus: 200, validationCode: 'empty-answer' });
    expect(validateAnswer).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ content: [{ type: 'text', text: 'A cited answer.' }] })));
    const result = await chatByok({ provider: 'anthropic', apiKey: 'fixture-only-key', system: '',
      messages: [{ role: 'user', content: 'Question' }] });
    expect(result).toEqual({ answer: 'A cited answer.', provider: 'anthropic', model: 'claude-sonnet-4-5', cited: 0 });
    expect(result).not.toHaveProperty('validationCode');
  });
  it('maps content containing the caller key to prohibited-content and never serializes the key', async () => {
    const key = 'fixture-prohibited-key-must-not-leak';
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ candidates: [{ content: { parts: [{ text: 'echo ' + key }] } }] })));
    const validateAnswer = vi.fn();
    const error = await failureOf(chatByok({ provider: 'google', apiKey: key, system: '',
      messages: [{ role: 'user', content: 'Question' }], validateAnswer }));
    expect(error).toMatchObject({ name: 'GenerationFailureError', provider: 'google',
      phase: 'response-validation', upstreamStatus: 200, validationCode: 'prohibited-content' });
    expect(JSON.stringify(error)).not.toContain(key);
    expect((error as Error).message).not.toContain(key);
    expect(validateAnswer).not.toHaveBeenCalled();
  });
  it('preserves a branch-selected citation code and falls back to citation-invalid for unknown validation errors', async () => {
    const secret = 'fixture-validation-secret-detail', url = 'https://unretrieved.invalid/private';
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ content: [{ type: 'text', text: 'A cited answer ' + url }] })));
    const coded = await failureOf(chatByok({ provider: 'anthropic', apiKey: 'fixture-only-key', system: '',
      messages: [{ role: 'user', content: 'Question' }],
      validateAnswer() { throw new GenerationValidationError('destination-mismatch'); } }));
    expect(coded).toMatchObject({ phase: 'response-validation', upstreamStatus: 200, validationCode: 'destination-mismatch' });
    expect(JSON.stringify(coded)).not.toContain(url);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ content: [{ type: 'text', text: 'A cited answer ' + url }] })));
    const generic = await failureOf(chatByok({ provider: 'anthropic', apiKey: 'fixture-only-key', system: '',
      messages: [{ role: 'user', content: 'Question' }],
      validateAnswer() { throw new Error(secret + ' ' + url); } }));
    expect(generic).toMatchObject({ phase: 'response-validation', upstreamStatus: 200, validationCode: 'citation-invalid' });
    expect(JSON.stringify(generic)).not.toContain(secret);
    expect(JSON.stringify(generic)).not.toContain(url);
    expect((generic as { cause?: unknown }).cause).toBeUndefined();
  });
  it('carries no validation code on a non-validation failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('fixture-private-detail', { status: 401 })));
    const error = await failureOf(chatByok({ provider: 'openai', apiKey: 'fixture-only-key', system: '',
      messages: [{ role: 'user', content: 'Question' }] }));
    expect(error).toMatchObject({ phase: 'upstream-http', upstreamStatus: 401 });
    expect((error as { validationCode?: unknown }).validationCode).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain('validationCode');
  });
});

describe('generation failure envelope allowlist for validationCode', () => {
  it('keeps only existing fields plus a closed validationCode on validation failures', async () => {
    const generation = { provider: 'google' as const, phase: 'response-validation' as const, upstreamStatus: 200,
      validationCode: 'empty-answer' as const, cause: 'private-cause', answer: 'private-answer', url: 'https://private.invalid/x' };
    const response = errorResponse('UPSTREAM_UNAVAILABLE', 'The request could not complete. Retry later.', {} as Env, null, 'request-1', 502, [], generation);
    const body = await response.json() as Record<string, unknown>;
    expect(response.status).toBe(502);
    expect(body).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', error: 'The request could not complete. Retry later.' });
    expect(body.generation).toEqual({ provider: 'google', phase: 'response-validation', upstreamStatus: 200, validationCode: 'empty-answer' });
    expect(JSON.stringify(body)).not.toContain('private-');
  });
  it.each(['key-echo', 'private-reason', 'https://private.invalid/x'])('drops the non-enum validationCode %s', async (validationCode) => {
    const generation = JSON.parse(JSON.stringify({ provider: 'google', phase: 'response-validation', upstreamStatus: 200, validationCode }));
    const response = errorResponse('UPSTREAM_UNAVAILABLE', 'safe', {} as Env, null, 'request-1', 502, [], generation);
    expect((await response.json() as Record<string, unknown>).generation)
      .toEqual({ provider: 'google', phase: 'response-validation', upstreamStatus: 200 });
  });
  it('drops a validationCode carried on a non-validation phase', async () => {
    const generation = JSON.parse(JSON.stringify({ provider: 'anthropic', phase: 'transport', validationCode: 'empty-answer' }));
    const response = errorResponse('UPSTREAM_UNAVAILABLE', 'safe', {} as Env, null, 'request-1', 502, [], generation);
    expect((await response.json() as Record<string, unknown>).generation).toEqual({ provider: 'anthropic', phase: 'transport' });
  });
});
