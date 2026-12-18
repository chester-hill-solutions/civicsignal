import { VaultError, VaultExpiredError, VaultFormatError, VaultKeyError } from "./errors.js";
import { CIPHERTEXT_VERSION, LEGACY_CIPHERTEXT_VERSION, decrypt, deriveWorkspaceKey, encrypt, keyFingerprint, parseCiphertext, parseMasterKey, } from "./encryption.js";
import { vaultStoreOperation } from "./store-span.js";
const DEFAULT_KEY_ID = "default";
function normalizeKeyring(masterKey) {
    const candidate = typeof masterKey === "string"
        ? { activeKeyId: DEFAULT_KEY_ID, keys: { [DEFAULT_KEY_ID]: masterKey } }
        : { activeKeyId: masterKey?.activeKeyId, keys: masterKey?.keys };
    if (!candidate.activeKeyId) {
        throw new VaultKeyError("Vault keyring needs an activeKeyId.");
    }
    if (!candidate.keys || typeof candidate.keys !== "object") {
        throw new VaultKeyError("Vault keyring needs a keys map of master keys.");
    }
    const keys = candidate.keys;
    for (const [id, hex] of Object.entries(keys)) {
        try {
            parseMasterKey(hex);
        }
        catch (error) {
            throw new VaultKeyError(`Master key "${id}" is invalid: ${error.message}`);
        }
    }
    if (!keys[candidate.activeKeyId]) {
        throw new VaultKeyError(`Vault keyring has no master key for the active key id "${candidate.activeKeyId}".`);
    }
    return { activeKeyId: candidate.activeKeyId, keys: { ...keys } };
}
/**
 * Per-workspace encrypted credential storage.
 *
 * Each workspace's secrets are encrypted with a key derived from the master
 * key and the workspace id, so one workspace's secrets cannot be read with
 * another workspace's key, and changing the master key invalidates every
 * secret written under the old one.
 */
export class Vault {
    store;
    keyring;
    vaultOptions;
    index = null;
    locks = new Map();
    constructor(store, masterKey, options = {}) {
        this.store = store;
        this.keyring = normalizeKeyring(masterKey);
        this.vaultOptions = options;
    }
    /** Id of the master key new secrets are encrypted with. */
    get activeKeyId() {
        return this.keyring.activeKeyId;
    }
    async getSecret(workspaceId, key) {
        const stored = await this.store.get(workspaceId, key);
        if (!stored)
            return null;
        const { version, keyRef } = parseCiphertext(stored);
        if (version === LEGACY_CIPHERTEXT_VERSION && this.vaultOptions.allowLegacyCiphertext === false) {
            throw new VaultFormatError("Stored secret uses the legacy v2 ciphertext format, which this vault refuses. Migrate it with reencryptSecret or re-enter the credential.");
        }
        const metadata = await this.metadataFor(workspaceId, key);
        this.assertNotExpired(metadata, key);
        const plaintext = await decrypt(stored, await this.workspaceKey(workspaceId, keyRef), this.contextFor(workspaceId, key));
        await this.recordUse(workspaceId, key, metadata);
        return plaintext;
    }
    async setSecret(workspaceId, key, value, options) {
        await this.withKeyLock(workspaceId, key, async () => {
            const activeRef = await this.refFor(this.keyring.activeKeyId);
            const encrypted = await encrypt(value, await this.workspaceKey(workspaceId, activeRef), activeRef, this.contextFor(workspaceId, key));
            await this.store.set(workspaceId, key, encrypted, options);
        });
    }
    async deleteSecret(workspaceId, key) {
        await this.store.delete(workspaceId, key);
    }
    async listSecrets(workspaceId) {
        const metadata = await this.store.listMetadata(workspaceId);
        return metadata.map(entry => entry.key);
    }
    /** Describes the secrets a workspace holds, without revealing any of them. */
    async listSecretMetadata(workspaceId) {
        return this.store.listMetadata(workspaceId);
    }
    /**
     * Re-encrypts one secret under the active master key.
     *
     * Returns false when the secret is missing or already under the active key.
     */
    async reencryptSecret(workspaceId, key) {
        return this.withKeyLock(workspaceId, key, async () => {
            const stored = await this.store.get(workspaceId, key);
            if (!stored)
                return false;
            const { version, keyRef } = parseCiphertext(stored);
            const activeRef = await this.refFor(this.keyring.activeKeyId);
            // Format upgrade counts as rotation: a v2 row under the active key is
            // still unauthenticated, so same-key legacy rows migrate to v3 here.
            if (version === CIPHERTEXT_VERSION && keyRef === activeRef)
                return false;
            const context = this.contextFor(workspaceId, key);
            const plaintext = await decrypt(stored, await this.workspaceKey(workspaceId, keyRef), context);
            const next = await encrypt(plaintext, await this.workspaceKey(workspaceId, activeRef), activeRef, context);
            if (this.store.compareAndSet) {
                // False means a concurrent writer replaced the row after our read;
                // their value wins and this rotation reports not migrated.
                return this.store.compareAndSet(workspaceId, key, stored, next);
            }
            await this.store.set(workspaceId, key, next);
            return true;
        });
    }
    /**
     * Re-encrypts every secret held for a workspace. Returns how many changed.
     * Every key is attempted; if any fail, migrated ones stay migrated and a
     * VaultError naming the failed key names (never values) is thrown.
     */
    async reencryptWorkspace(workspaceId) {
        const keys = await this.listSecrets(workspaceId);
        let migrated = 0;
        const failed = [];
        for (const key of keys) {
            try {
                if (await this.reencryptSecret(workspaceId, key))
                    migrated++;
            }
            catch {
                failed.push(key);
            }
        }
        if (failed.length > 0) {
            throw new VaultError("Failed to re-encrypt " + failed.length + " secret(s) for this workspace; " + migrated + " were migrated. Failed key names: " + failed.join(", ") + ".", "VAULT_ROTATION");
        }
        return migrated;
    }
    contextFor(workspaceId, key) {
        return { workspaceId, keyName: key };
    }
    async metadataFor(workspaceId, key) {
        if (this.store.getMetadata) {
            return this.store.getMetadata(workspaceId, key);
        }
        const metadata = await this.store.listMetadata(workspaceId, { prefix: key });
        return metadata.find(entry => entry.key === key) ?? null;
    }
    assertNotExpired(metadata, key) {
        if (!metadata || metadata.expiresAt === null)
            return;
        const expiresAt = Date.parse(metadata.expiresAt);
        const now = (this.vaultOptions.now?.() ?? new Date()).getTime();
        if (Number.isNaN(expiresAt) || expiresAt <= now) {
            throw new VaultExpiredError("Secret \"" + key + "\" has expired.");
        }
    }
    async recordUse(workspaceId, key, metadata) {
        if (!this.store.recordUse)
            return;
        const now = this.vaultOptions.now?.() ?? new Date();
        if (metadata?.lastUsedAt) {
            const last = Date.parse(metadata.lastUsedAt);
            if (!Number.isNaN(last) && now.getTime() - last < 60_000)
                return;
        }
        try {
            await this.store.recordUse(workspaceId, key, now.toISOString());
        }
        catch {
            // A failed metadata touch must not fail an otherwise good read.
        }
    }
    async withKeyLock(workspaceId, key, work) {
        const lockId = JSON.stringify([workspaceId, key]);
        const previous = this.locks.get(lockId) ?? Promise.resolve();
        let release;
        const current = new Promise(resolve => {
            release = resolve;
        });
        const chained = previous.then(() => current);
        this.locks.set(lockId, chained);
        await previous.catch(() => { });
        try {
            return await work();
        }
        finally {
            release();
            if (this.locks.get(lockId) === chained)
                this.locks.delete(lockId);
        }
    }
    async workspaceKey(workspaceId, keyRef) {
        const hex = (await this.keyIndex()).byRef.get(keyRef);
        if (!hex) {
            throw new VaultKeyError(`Secret was encrypted with master key ${keyRef}, which is not in the keyring. Add that master key to read it.`);
        }
        return deriveWorkspaceKey(hex, workspaceId);
    }
    /** The reference a secret written with the given key id carries. */
    async refFor(keyId) {
        const ref = (await this.keyIndex()).byId.get(keyId);
        if (!ref) {
            throw new VaultKeyError(`Vault keyring has no master key for "${keyId}".`);
        }
        return ref;
    }
    /**
     * The keyring's keys, indexed both by the id the operator gave them and by
     * the reference a secret carries. Built once, on first use.
     */
    async keyIndex() {
        if (!this.index) {
            const byId = new Map();
            const byRef = new Map();
            for (const [id, hex] of Object.entries(this.keyring.keys)) {
                const ref = await keyFingerprint(hex);
                byId.set(id, ref);
                byRef.set(ref, hex);
            }
            this.index = { byId, byRef };
        }
        return this.index;
    }
}
export function createInMemoryVaultStore() {
    const store = new Map();
    function operation(execute) {
        return vaultStoreOperation("vault.memory_store", execute);
    }
    return {
        get(workspaceId, key) {
            return operation(async () => store.get(workspaceId)?.get(key)?.value ?? null);
        },
        set(workspaceId, key, value, options) {
            return operation(async () => {
                if (!store.has(workspaceId))
                    store.set(workspaceId, new Map());
                const secrets = store.get(workspaceId);
                const existing = secrets.get(key);
                const now = new Date().toISOString();
                secrets.set(key, {
                    value,
                    createdAt: existing?.createdAt ?? now,
                    updatedAt: now,
                    lastUsedAt: existing?.lastUsedAt ?? null,
                    expiresAt: options?.expiresAt !== undefined ? options.expiresAt : (existing?.expiresAt ?? null),
                });
            });
        },
        getMetadata(workspaceId, key) {
            return operation(async () => {
                const entry = store.get(workspaceId)?.get(key);
                if (!entry)
                    return null;
                return {
                    key,
                    keyRef: parseCiphertext(entry.value).keyRef,
                    createdAt: entry.createdAt,
                    updatedAt: entry.updatedAt,
                    lastUsedAt: entry.lastUsedAt,
                    expiresAt: entry.expiresAt,
                };
            });
        },
        // No await between the expected-value check and the write inside this
        // synchronous section, so the swap is atomic on the JS event loop.
        compareAndSet(workspaceId, key, expectedValue, value) {
            return operation(async () => {
                const entry = store.get(workspaceId)?.get(key);
                if (!entry || entry.value !== expectedValue)
                    return false;
                entry.value = value;
                entry.updatedAt = new Date().toISOString();
                return true;
            });
        },
        recordUse(workspaceId, key, usedAt) {
            return operation(async () => {
                const entry = store.get(workspaceId)?.get(key);
                if (entry)
                    entry.lastUsedAt = usedAt;
            });
        },
        delete(workspaceId, key) {
            return operation(async () => {
                store.get(workspaceId)?.delete(key);
            });
        },
        listMetadata(workspaceId, options) {
            return operation(async () => Array.from(store.get(workspaceId)?.entries() ?? [])
                .filter(([key]) => options?.prefix === undefined || key.startsWith(options.prefix))
                .map(([key, entry]) => ({
                key,
                keyRef: parseCiphertext(entry.value).keyRef,
                createdAt: entry.createdAt,
                updatedAt: entry.updatedAt,
                lastUsedAt: entry.lastUsedAt,
                expiresAt: entry.expiresAt,
            })));
        },
    };
}
