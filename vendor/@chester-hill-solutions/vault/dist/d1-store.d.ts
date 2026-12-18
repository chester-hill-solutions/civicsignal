import type { VaultStore } from "./vault.js";
/**
 * The slice of the Cloudflare D1 binding this adapter uses.
 *
 * Declared rather than imported from `@cloudflare/workers-types`, so the
 * package stays runtime-neutral and a real `D1Database` satisfies it
 * structurally. `cms-store-d1` documents the same reasoning: a cast from a test
 * double to a production type is how a green suite stops meaning anything.
 */
export interface D1ResultLike<T = Record<string, unknown>> {
    success: true;
    meta: {
        changes: number;
    };
    results: T[];
}
export interface D1StatementLike {
    bind(...values: unknown[]): D1StatementLike;
    first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
    run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
    all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
}
export interface D1DatabaseLike {
    prepare(query: string): D1StatementLike;
}
/**
 * D1/SQLite schema for the vault.
 *
 * Timestamps are ISO text written by the adapter. The defaults exist so a row
 * inserted by a migration or an operator is still readable; the unique
 * constraint is what the upsert targets.
 */
export declare const VAULT_D1_DDL = "\nCREATE TABLE IF NOT EXISTS \"vault_secret\" (\n  \"id\" text PRIMARY KEY NOT NULL,\n  \"workspace_id\" text NOT NULL,\n  \"key\" text NOT NULL,\n  \"encrypted_value\" text NOT NULL,\n  \"created_at\" text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),\n  \"updated_at\" text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),\n  \"last_used_at\" text,\n  \"expires_at\" text,\n  CONSTRAINT \"vault_secret_workspace_key_unique\" UNIQUE(\"workspace_id\", \"key\")\n);\n";
/**
 * Ciphertext storage for Cloudflare D1.
 *
 * Implements the same `VaultStore` contract as the Postgres and key-value
 * adapters: it stores and returns ciphertext exactly as given and never sees a
 * plaintext secret. The `vault.d1_store` span carries no attributes.
 */
export declare function createD1VaultStore(db: D1DatabaseLike): VaultStore;
