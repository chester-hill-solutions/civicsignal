import { parseCiphertext } from "./encryption.js";
import { vaultStoreOperation } from "./store-span.js";
export function createKeyValueVaultStore(storage, prefix = "vault:") {
    const recordKey = (workspaceId, key) => JSON.stringify([prefix, workspaceId, key]);
    const workspacePrefix = (workspaceId) => `${JSON.stringify([prefix, workspaceId]).slice(0, -1)},`;
    function operation(execute) {
        return vaultStoreOperation("vault.key_value", execute);
    }
    return {
        get(workspaceId, key) {
            return operation(async () => {
                const entry = await storage.get(recordKey(workspaceId, key));
                return entry?.encryptedValue ?? null;
            });
        },
        set(workspaceId, key, encryptedValue, options) {
            return operation(async () => {
                const name = recordKey(workspaceId, key);
                const existing = await storage.get(name);
                const now = new Date().toISOString();
                await storage.put(name, {
                    key,
                    encryptedValue,
                    createdAt: existing?.createdAt ?? now,
                    updatedAt: now,
                    lastUsedAt: existing?.lastUsedAt ?? null,
                    expiresAt: options?.expiresAt !== undefined ? options.expiresAt : (existing?.expiresAt ?? null),
                });
            });
        },
        getMetadata(workspaceId, key) {
            return operation(async () => {
                const entry = await storage.get(recordKey(workspaceId, key));
                if (!entry)
                    return null;
                return {
                    key: entry.key,
                    keyRef: parseCiphertext(entry.encryptedValue).keyRef,
                    createdAt: entry.createdAt,
                    updatedAt: entry.updatedAt,
                    lastUsedAt: entry.lastUsedAt ?? null,
                    expiresAt: entry.expiresAt ?? null,
                };
            });
        },
        // No compareAndSet here: the VaultKeyValueStorage port exposes no
        // transaction or CAS primitive, so Vault falls back to its per-key lock
        // (which cannot exclude other instances sharing this backend).
        recordUse(workspaceId, key, usedAt) {
            return operation(async () => {
                const name = recordKey(workspaceId, key);
                const existing = await storage.get(name);
                if (!existing)
                    return;
                await storage.put(name, { ...existing, lastUsedAt: usedAt });
            });
        },
        delete(workspaceId, key) {
            return operation(async () => { await storage.delete(recordKey(workspaceId, key)); });
        },
        listMetadata(workspaceId, options) {
            return operation(async () => {
                const entries = await storage.list({ prefix: workspacePrefix(workspaceId) });
                return Array.from(entries.values())
                    .filter(entry => options?.prefix === undefined || entry.key.startsWith(options.prefix))
                    .map(entry => ({
                    key: entry.key,
                    keyRef: parseCiphertext(entry.encryptedValue).keyRef,
                    createdAt: entry.createdAt,
                    updatedAt: entry.updatedAt,
                    lastUsedAt: entry.lastUsedAt ?? null,
                    expiresAt: entry.expiresAt ?? null,
                }));
            });
        },
    };
}
