import { describe, expect, it, vi, beforeEach } from 'vitest';

const spans: Array<{ name: string; attributes: Record<string, unknown> }> = [];
let activeSpan: { spanContext?: () => { traceId: string } } | undefined;

vi.mock('cloudflare:workers', () => ({
  tracing: {
    enterSpan(name: string, fn: (span: unknown) => unknown) {
      const rec = { name, attributes: {} as Record<string, unknown> };
      spans.push(rec);
      const span = {
        setAttribute(key: string, value: unknown) { rec.attributes[key] = value; },
      };
      return fn(span);
    },
    getActiveSpan() { return activeSpan; },
  },
}));

const { withSpanAsync, withSpan, traceId } = await import('../services/consultations/telemetry');

beforeEach(() => {
  spans.length = 0;
  activeSpan = { spanContext: () => ({ traceId: '0'.repeat(32) }) };
});

describe('consultations telemetry', () => {
  it('withSpan sets attributes and returns fn result unchanged', () => {
    expect(withSpan('x', span => { span.setAttribute('k', 1); return 42; }, { a: 1, omitted: undefined })).toBe(42);
    expect(spans[0]?.name).toBe('x');
    expect(spans[0]?.attributes).toEqual({ a: 1, k: 1 });
  });

  it('withSpanAsync returns result unchanged + sets attributes', async () => {
    const out = await withSpanAsync('consultation.outcomes.acquire', async span => {
      span.setAttribute('editions', 193); return { ok: true };
    }, { attempts: 193 });
    expect(out).toEqual({ ok: true });
    expect(spans[0]?.name).toBe('consultation.outcomes.acquire');
    expect(spans[0]?.attributes).toMatchObject({ attempts: 193, editions: 193 });
  });

  it('withSpanAsync marks error + rethrows', async () => {
    await expect(withSpanAsync('consultation.outcomes.publish', async () => { throw new Error('boom'); }))
      .rejects.toThrow('boom');
    expect(spans[0]?.attributes).toMatchObject({ error: true, 'error.message': 'boom' });
  });

  it('traceId returns the active trace ID and omits the all-zero sentinel', () => {
    expect(traceId()).toBeUndefined();
    activeSpan = { spanContext: () => ({ traceId: 'a'.repeat(32) }) };
    expect(traceId()).toBe('a'.repeat(32));
  });

  it('traceId returns undefined when the active span or its context is unavailable', () => {
    activeSpan = undefined;
    expect(traceId()).toBeUndefined();
    activeSpan = {};
    expect(traceId()).toBeUndefined();
  });
});
