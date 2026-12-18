/**
 * One-time secret intake.
 *
 * An agent that needs a credential it should never see asks a human through a
 * short-lived page. The page is a capability URL: the id and the form token are
 * both unguessable, the link expires, and a successful submission writes the
 * value through `SecretWriter`. The caller receives a receipt with the key
 * name, never the value, so the plaintext stays out of prompts, logs and model
 * context.
 *
 * This module is transport-free: it takes a standard `Request` and returns a
 * standard `Response`, so the same behaviour runs on Workers, Bun and Node.
 * Exposing the page is the host's job; see `@chester-hill-solutions/vault/request` in
 * consumers that add a tunnel or a hosted route.
 */
/** Plaintext write access. The intake never reads a value back. */
export interface SecretWriter {
    setSecret(workspaceId: string, key: string, value: string): Promise<void>;
}
export type SecretRequestAuditAction = "submitted" | "denied" | "failed";
export interface SecretRequestAuditEvent {
    action: SecretRequestAuditAction;
    outcome: "ok" | "denied" | "error";
    requestId: string;
    workspaceId: string;
    key: string;
    at: string;
}
/** Best-effort lifecycle notification. It must never receive a value. */
export type SecretRequestAudit = (event: SecretRequestAuditEvent) => void;
export type SecretIntakeStage = "pending" | "received" | "cancelled" | "expired";
export interface SecretIntakeRequest {
    /** Vault workspace that receives the secret. */
    workspaceId: string;
    /** Vault key the secret is stored under. */
    key: string;
    /** Human-facing description of what is being requested. */
    label: string;
    /** Optional guidance, such as where to find the value. */
    hint?: string;
    /** Link lifetime. Defaults to ten minutes and is bounded to one minute–one hour. */
    ttlMs?: number;
}
export interface SecretIntakeTicket {
    id: string;
    /** Path the host should mount, beginning with the configured prefix. */
    path: string;
    expiresAt: string;
}
export interface SecretIntakeReceipt {
    id: string;
    workspaceId: string;
    key: string;
    receivedAt: string;
}
export interface SecretIntakeResult {
    stage: SecretIntakeStage;
    receipt?: SecretIntakeReceipt;
}
export interface SecretIntakeOptions {
    /** Write-only access. The intake cannot read a value back. */
    write: SecretWriter;
    audit?: SecretRequestAudit;
    /** Defaults to `/secret`; no trailing slash. */
    pathPrefix?: string;
    /** Defaults to `Vault`; shown on the page so the human knows who is asking. */
    appName?: string;
    /** Defaults to ten minutes. Clamped to 60s–1h. */
    ttlMs?: number;
    /** Defaults to 8 KiB per submission. */
    maxValueBytes?: number;
    /** Defaults to 16 concurrent requests. */
    maxPending?: number;
    /** Defaults to 8 failed submissions before the link is burned. */
    maxAttempts?: number;
    now?: () => number;
    randomBytes?: (size: number) => Uint8Array;
}
export interface SecretIntake {
    request(input: SecretIntakeRequest): SecretIntakeTicket;
    handle(request: Request): Promise<Response>;
    result(id: string): SecretIntakeResult | undefined;
    cancel(id: string): boolean;
    pending(): number;
}
export declare function createSecretIntake(options: SecretIntakeOptions): SecretIntake;
