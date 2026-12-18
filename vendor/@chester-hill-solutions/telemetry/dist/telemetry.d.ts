import { type Span } from "@opentelemetry/api";
/**
 * Span helpers bound to one tracer.
 *
 * Telemetry never changes the outcome of the operation it observes: a missing
 * SDK, an exhausted exporter or a broken tracer leaves the work behaving as it
 * would alone. Every helper swallows its own failures.
 */
export interface Telemetry {
    startSpan(name: string): Span | undefined;
    finishSpan(span: Span | undefined, failed: boolean): void;
    /**
     * Runs `work` inside one span and ends it whatever happens.
     *
     * `failed` marks a handled failure: a returned result that means the
     * operation did not succeed. A thrown error always marks the span failed,
     * and the error itself is preserved.
     */
    withSpan<T>(name: string, work: () => Promise<T>, failed?: (value: T) => boolean): Promise<T>;
    /**
     * Runs async `work` inside one active span. The work runs exactly once and
     * the span is ended exactly once with its status set exactly once, whatever
     * the tracer, `setStatus` or `end` do; work errors are preserved.
     */
    withActiveSpanAsync<T>(name: string, work: () => Promise<T>): Promise<T>;
}
/** Runs synchronous `work` inside an active span and ends it whatever happens. */
export declare function withActiveSpan<T>(tracerName: string, name: string, work: () => T): T;
/**
 * Runs async `work` inside one active span, guaranteeing an exactly-once
 * span lifecycle: `work` is invoked exactly once (even if the tracer throws
 * before or after invoking its callback, or never invokes it), the span
 * status is set exactly once (OK, or ERROR when the work fails), and the
 * span is ended exactly once. A throwing tracer, `setStatus` or `end`
 * never changes the outcome: results and work errors are preserved.
 */
export declare function withActiveSpanAsync<T>(tracerName: string, name: string, work: () => Promise<T>): Promise<T>;
export declare function createTelemetry(tracerName: string): Telemetry;
