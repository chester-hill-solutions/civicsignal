import { parseCiphertext } from "./encryption.js";
import { vaultStoreOperation } from "./store-span.js";
/**
 * D1/SQLite schema for the vault.
 *
 * Timestamps are ISO text written by the adapter. The defaults exist so a row
 * inserted by a migration or an operator is still readable; the unique
 * constraint is what the upsert targets.
 */
export const VAULT_D1_DDL = `
CREATE TABLE IF NOT EXISTS "vault_secret" (
  "id" text PRIMARY KEY NOT NULL,
  "workspace_id" text NOT NULL,
  "key" text NOT NULL,
  "encrypted_value" text NOT NULL,
  "created_at" text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "last_used_at" text,
  "expires_at" text,
  CONSTRAINT "vault_secret_workspace_key_unique" UNIQUE("workspace_id", "key")
);
`;
const SELECT_METADATA = 'SELECT "key", "encrypted_value", "created_at", "updated_at", "last_used_at", "expires_at" FROM "vault_secret"';
function escapeLikePrefix(prefix) {
    return `${prefix.replace(/[\\%_]/g, "\\$&")}%`;
}
/** Accept both the DDL's ISO text and SQLite's `YYYY-MM-DD HH:MM:SS` text. */
function toIso(value) {
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)
        ? `${value.replace(" ", "T")}Z`
        : value;
    return new Date(normalized).toISOString();
}
/**
 * Ciphertext storage for Cloudflare D1.
 *
 * Implements the same `VaultStore` contract as the Postgres and key-value
 * adapters: it stores and returns ciphertext exactly as given and never sees a
 * plaintext secret. The `vault.d1_store` span carries no attributes.
 */
export function createD1VaultStore(db) {
    function operation(execute) {
        return vaultStoreOperation("vault.d1_store", execute);
    }
    return {
        get(workspaceId, key) {
            return operation(async () => {
                const row = await db
                    .prepare('SELECT "encrypted_value" FROM "vault_secret" WHERE "workspace_id" = ? AND "key" = ? LIMIT 1')
                    .bind(workspaceId, key)
                    .first();
                return row?.encrypted_value ?? null;
            });
        },
        set(workspaceId, key, encryptedValue, options) {
            return operation(async () => {
                const now = new Date().toISOString();
                if (options?.expiresAt !== undefined) {
                    await db
                        .prepare(`INSERT INTO "vault_secret"
                 ("id", "workspace_id", "key", "encrypted_value", "created_at", "updated_at", "expires_at")
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT ("workspace_id", "key") DO UPDATE SET
                 "encrypted_value" = excluded."encrypted_value",
                 "updated_at" = excluded."updated_at",
                 "expires_at" = excluded."expires_at"`)
                        .bind(crypto.randomUUID(), workspaceId, key, encryptedValue, now, now, options.expiresAt)
                        .run();
                    return;
                }
                await db
                    .prepare(`INSERT INTO "vault_secret"
               ("id", "workspace_id", "key", "encrypted_value", "created_at", "updated_at")
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT ("workspace_id", "key") DO UPDATE SET
               "encrypted_value" = excluded."encrypted_value",
               "updated_at" = excluded."updated_at"`)
                    .bind(crypto.randomUUID(), workspaceId, key, encryptedValue, now, now)
                    .run();
            });
        },
        getMetadata(workspaceId, key) {
            return operation(async () => {
                const row = await db
                    .prepare(`${SELECT_METADATA} WHERE "workspace_id" = ? AND "key" = ? LIMIT 1`)
                    .bind(workspaceId, key)
                    .first();
                if (!row)
                    return null;
                return {
                    key: row.key,
                    keyRef: parseCiphertext(row.encrypted_value).keyRef,
                    createdAt: toIso(row.created_at),
                    updatedAt: toIso(row.updated_at),
                    lastUsedAt: row.last_used_at ? toIso(row.last_used_at) : null,
                    expiresAt: row.expires_at ? toIso(row.expires_at) : null,
                };
            });
        },
        compareAndSet(workspaceId, key, expectedValue, encryptedValue) {
            return operation(async () => {
                const now = new Date().toISOString();
                const result = await db
                    .prepare(`UPDATE "vault_secret" SET "encrypted_value" = ?, "updated_at" = ?
             WHERE "workspace_id" = ? AND "key" = ? AND "encrypted_value" = ?`)
                    .bind(encryptedValue, now, workspaceId, key, expectedValue)
                    .run();
                return result.meta.changes === 1;
            });
        },
        recordUse(workspaceId, key, usedAt) {
            return operation(async () => {
                await db
                    .prepare('UPDATE "vault_secret" SET "last_used_at" = ? WHERE "workspace_id" = ? AND "key" = ?')
                    .bind(usedAt, workspaceId, key)
                    .run();
            });
        },
        delete(workspaceId, key) {
            return operation(async () => {
                await db
                    .prepare('DELETE FROM "vault_secret" WHERE "workspace_id" = ? AND "key" = ?')
                    .bind(workspaceId, key)
                    .run();
            });
        },
        listMetadata(workspaceId, options) {
            return operation(async () => {
                const statement = options?.prefix === undefined
                    ? db
                        .prepare(`${SELECT_METADATA} WHERE "workspace_id" = ? ORDER BY "key"`)
                        .bind(workspaceId)
                    : db
                        .prepare(`${SELECT_METADATA} WHERE "workspace_id" = ? AND "key" LIKE ? ESCAPE '\\' ORDER BY "key"`)
                        .bind(workspaceId, escapeLikePrefix(options.prefix));
                const rows = await statement.all();
                return rows.results.map((row) => ({
                    key: row.key,
                    keyRef: parseCiphertext(row.encrypted_value).keyRef,
                    createdAt: toIso(row.created_at),
                    updatedAt: toIso(row.updated_at),
                    lastUsedAt: row.last_used_at ? toIso(row.last_used_at) : null,
                    expiresAt: row.expires_at ? toIso(row.expires_at) : null,
                }));
            });
        },
    };
}
