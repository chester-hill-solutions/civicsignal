export type VaultAuditAction = "secret.read" | "secret.write" | "secret.delete" | "secret.rotate" | "secret.denied";
export type VaultAuditOutcome = "ok" | "denied" | "error";
export interface VaultAuditEvent {
    action: VaultAuditAction;
    outcome: VaultAuditOutcome;
    workspaceId: string;
    key: string;
    at: string;
    subject?: string;
    requestId?: string;
}
export interface VaultAuditSink {
    record(event: VaultAuditEvent): void | Promise<void>;
}
/**
 * How audit-sink failures are handled by `createVault`.
 *
 * - `"strict"` (the default): a sync throw or async rejection from the sink
 *   surfaces as `VaultAuditError` instead of the operation result.
 * - `"best-effort"`: sink failures are swallowed, as before strictness
 *   existed; the operation outcome is unchanged.
 */
export type VaultAuditStrictness = "strict" | "best-effort";
export declare function createNoopAuditSink(): VaultAuditSink;
/** Whether `sink` is a sink made by `createNoopAuditSink` in this process. */
export declare function isNoopAuditSink(sink: VaultAuditSink): boolean;
export declare function createMemoryAuditSink(): VaultAuditSink & {
    events: VaultAuditEvent[];
};
