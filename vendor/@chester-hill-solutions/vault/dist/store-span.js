import { withActiveSpanAsync } from "@chester-hill-solutions/telemetry";
/**
 * Run one store operation under its own vault span.
 *
 * Shared by every storage adapter so the "work happens once" property, and the
 * rule that telemetry can never change a storage outcome, are written once —
 * in the telemetry helper, which guarantees the span is ended exactly once
 * with its status set exactly once. Span names are unchanged.
 */
export function vaultStoreOperation(spanName, execute) {
    return withActiveSpanAsync("@chester-hill-solutions/vault", spanName, execute);
}
