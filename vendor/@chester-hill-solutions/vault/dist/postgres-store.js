import { and, eq, sql } from "drizzle-orm";
import { pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { parseCiphertext } from "./encryption.js";
import { vaultStoreOperation } from "./store-span.js";
export const vaultSecrets = pgTable("vault_secret", {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    key: text("key").notNull(),
    encryptedValue: text("encrypted_value").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
}, 
// The upsert below targets (workspace_id, key). Without this constraint Postgres
// rejects the write with "ON CONFLICT DO UPDATE requires a unique index".
(table) => [uniqueIndex("vault_secret_workspace_key_unique").on(table.workspaceId, table.key)]);
function escapeLikePrefix(prefix) {
    return `${prefix.replace(/[\\%_]/g, "\\$&")}%`;
}
export function createPostgresVaultStore(db) {
    function operation(execute) {
        return vaultStoreOperation("vault.postgres_store", execute);
    }
    return {
        get(workspaceId, key) {
            return operation(async () => {
                const [row] = await db
                    .select({ encryptedValue: vaultSecrets.encryptedValue })
                    .from(vaultSecrets)
                    .where(and(eq(vaultSecrets.workspaceId, workspaceId), eq(vaultSecrets.key, key)))
                    .limit(1);
                return row?.encryptedValue ?? null;
            });
        },
        set(workspaceId, key, value, options) {
            return operation(async () => {
                const id = crypto.randomUUID();
                const expiresAt = options?.expiresAt === null
                    ? null
                    : options?.expiresAt !== undefined
                        ? new Date(options.expiresAt)
                        : undefined;
                await db
                    .insert(vaultSecrets)
                    .values({
                    id,
                    workspaceId,
                    key,
                    encryptedValue: value,
                    // Null clears a stored expiry; undefined leaves the column alone
                    // on the conflict path (insert default applies on first write).
                    ...(options?.expiresAt !== undefined ? { expiresAt } : {}),
                })
                    .onConflictDoUpdate({
                    target: [vaultSecrets.workspaceId, vaultSecrets.key],
                    set: {
                        encryptedValue: value,
                        updatedAt: new Date(),
                        ...(options?.expiresAt !== undefined ? { expiresAt } : {}),
                    },
                });
            });
        },
        getMetadata(workspaceId, key) {
            return operation(async () => {
                const [row] = await db
                    .select({
                    key: vaultSecrets.key,
                    encryptedValue: vaultSecrets.encryptedValue,
                    createdAt: vaultSecrets.createdAt,
                    updatedAt: vaultSecrets.updatedAt,
                    lastUsedAt: vaultSecrets.lastUsedAt,
                    expiresAt: vaultSecrets.expiresAt,
                })
                    .from(vaultSecrets)
                    .where(and(eq(vaultSecrets.workspaceId, workspaceId), eq(vaultSecrets.key, key)))
                    .limit(1);
                if (!row)
                    return null;
                return {
                    key: row.key,
                    keyRef: parseCiphertext(row.encryptedValue).keyRef,
                    createdAt: new Date(row.createdAt).toISOString(),
                    updatedAt: new Date(row.updatedAt).toISOString(),
                    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
                    expiresAt: row.expiresAt?.toISOString() ?? null,
                };
            });
        },
        compareAndSet(workspaceId, key, expectedValue, value) {
            return operation(async () => {
                const updated = await db
                    .update(vaultSecrets)
                    .set({ encryptedValue: value, updatedAt: new Date() })
                    .where(and(eq(vaultSecrets.workspaceId, workspaceId), eq(vaultSecrets.key, key), eq(vaultSecrets.encryptedValue, expectedValue)))
                    .returning({ id: vaultSecrets.id });
                return updated.length === 1;
            });
        },
        recordUse(workspaceId, key, usedAt) {
            return operation(async () => {
                await db
                    .update(vaultSecrets)
                    .set({ lastUsedAt: new Date(usedAt) })
                    .where(and(eq(vaultSecrets.workspaceId, workspaceId), eq(vaultSecrets.key, key)));
            });
        },
        delete(workspaceId, key) {
            return operation(async () => {
                await db
                    .delete(vaultSecrets)
                    .where(and(eq(vaultSecrets.workspaceId, workspaceId), eq(vaultSecrets.key, key)));
            });
        },
        listMetadata(workspaceId, options) {
            return operation(async () => {
                const rows = await db
                    .select({
                    key: vaultSecrets.key,
                    encryptedValue: vaultSecrets.encryptedValue,
                    createdAt: vaultSecrets.createdAt,
                    updatedAt: vaultSecrets.updatedAt,
                    lastUsedAt: vaultSecrets.lastUsedAt,
                    expiresAt: vaultSecrets.expiresAt,
                })
                    .from(vaultSecrets)
                    .where(options?.prefix === undefined
                    ? eq(vaultSecrets.workspaceId, workspaceId)
                    : and(eq(vaultSecrets.workspaceId, workspaceId), sql `${vaultSecrets.key} LIKE ${escapeLikePrefix(options.prefix)} ESCAPE '\\'`));
                return rows.map((row) => ({
                    key: row.key,
                    keyRef: parseCiphertext(row.encryptedValue).keyRef,
                    createdAt: new Date(row.createdAt).toISOString(),
                    updatedAt: new Date(row.updatedAt).toISOString(),
                    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
                    expiresAt: row.expiresAt?.toISOString() ?? null,
                }));
            });
        },
    };
}
