const noopSinks = new WeakSet();
export function createNoopAuditSink() {
    const sink = { record: () => { } };
    noopSinks.add(sink);
    return sink;
}
/** Whether `sink` is a sink made by `createNoopAuditSink` in this process. */
export function isNoopAuditSink(sink) {
    return noopSinks.has(sink);
}
export function createMemoryAuditSink() {
    const events = [];
    return {
        events,
        record(event) {
            if (event === null || typeof event !== "object") {
                throw new TypeError("Vault audit event must be an object.");
            }
            events.push(event);
        },
    };
}
