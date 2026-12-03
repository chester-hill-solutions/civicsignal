import { tracing, type Span } from 'cloudflare:workers';

type Attributes = Record<string, string | number | boolean | undefined>;

/**
 * Run work inside a named span. Tracing is opt-in through
 * `observability.traces` in wrangler.jsonc; when it is off the callback still
 * runs and nothing is recorded. Spans make the phase open at a
 * `Worker exceeded memory limit` termination observable; they do not measure
 * memory, and outputs are unchanged.
 */
export function withSpan<T>(name: string, fn: (span: Span) => T, attributes?: Attributes): T {
  return tracing.enterSpan(name, (span) => {
    if (attributes) span.setAttributes(attributes);
    return fn(span);
  });
}

/** Async span: callback error is marked and rethrown; result is unchanged. */
export async function withSpanAsync<T>(name: string, fn: (span: Span) => Promise<T>, attributes?: Attributes): Promise<T> {
  return tracing.enterSpan(name, async (span) => {
    if (attributes) span.setAttributes(attributes);
    try {
      return await fn(span);
    } catch (error) {
      span.setAttribute('error', true);
      span.setAttribute('error.message', error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500));
      throw error;
    }
  });
}

export function traceId(): string | undefined {
  const id = tracing.getActiveSpan()?.spanContext().traceId;
  return id && !/^0+$/u.test(id) ? id : undefined;
}
