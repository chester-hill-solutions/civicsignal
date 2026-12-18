import { withActiveSpanAsync } from "@chester-hill-solutions/telemetry";
import { createNoopAuditSink, isNoopAuditSink, } from "./audit.js";
import { VaultAccessError, VaultAuditError, VaultError, VaultExpiredError, VaultNotFoundError } from "./errors.js";
import { createSecretPolicy, } from "./policy.js";
import { Vault } from "./vault.js";
export function createVault(store, masterKey, options = {}) {
    const vault = new Vault(store, masterKey, {
        now: options.now,
        allowLegacyCiphertext: options.allowLegacyCiphertext,
    });
    const auditStrictness = options.auditStrictness ?? "strict";
    if (auditStrictness !== "strict" && auditStrictness !== "best-effort") {
        throw new VaultAuditError(`Unknown vault auditStrictness; expected "strict" or "best-effort".`);
    }
    if (options.production === true &&
        (options.audit === undefined || isNoopAuditSink(options.audit))) {
        throw new VaultAuditError("Production-shaped vault requires an audit sink: pass a non-noop " +
            "audit sink to createVault. The default audit sink is a noop for " +
            "development and tests only and is never substituted silently here.");
    }
    const audit = options.audit ?? createNoopAuditSink();
    const matchesPrefix = (key, prefix) => prefix === undefined || key.startsWith(prefix);
    async function recordAudit(action, outcome, workspaceId, key, operationError) {
        // The event carries the key name, workspace and outcome only: never a
        // secret value, so a sink failure cannot leak one either.
        const event = {
            action,
            outcome,
            workspaceId,
            key,
            at: new Date().toISOString(),
            ...(options.subject === undefined ? {} : { subject: options.subject }),
            ...(options.requestId === undefined ? {} : { requestId: options.requestId }),
        };
        try {
            await audit.record(event);
        }
        catch (error) {
            if (auditStrictness === "best-effort")
                return;
            throw new VaultAuditError(`Vault audit sink failed for ${action} on key "${key}".`, { cause: error, operationError });
        }
    }
    // Span lifecycle (work once, status once, end once) is owned by the
    // telemetry helper; this wrapper only keeps the historical span name.
    function operation(execute) {
        return withActiveSpanAsync("@chester-hill-solutions/vault", "vault.read", execute);
    }
    const getSecret = async (workspaceId, key) => {
        try {
            const value = await operation(() => vault.getSecret(workspaceId, key));
            await recordAudit("secret.read", value === null ? "error" : "ok", workspaceId, key);
            return value;
        }
        catch (error) {
            if (error instanceof VaultAuditError)
                throw error;
            await recordAudit("secret.read", "error", workspaceId, key, error);
            throw error;
        }
    };
    const reencryptSecret = async (workspaceId, key) => {
        try {
            const reencrypted = await vault.reencryptSecret(workspaceId, key);
            if (reencrypted)
                await recordAudit("secret.rotate", "ok", workspaceId, key);
            return reencrypted;
        }
        catch (error) {
            if (error instanceof VaultAuditError)
                throw error;
            await recordAudit("secret.rotate", "error", workspaceId, key, error);
            throw error;
        }
    };
    function scope({ workspaceId, grants, }) {
        const policy = createSecretPolicy(grants);
        const policyGrants = policy.describe();
        const hasReadGrant = policyGrants.some(({ actions }) => actions.includes("read"));
        function matchingPrefix(key) {
            let winner;
            for (const { prefix } of policyGrants) {
                if ((key === prefix || key.startsWith(`${prefix}:`)) &&
                    (winner === undefined || prefix.length > winner.length)) {
                    winner = prefix;
                }
            }
            return winner ?? "";
        }
        async function requireAllowed(key, action) {
            if (policy.allows(key, action))
                return;
            const prefix = matchingPrefix(key);
            const denied = Object.assign(new VaultAccessError(`Access denied for prefix "${prefix}" and action "${action}".`), { prefix, action });
            await recordAudit("secret.denied", "denied", workspaceId, key, denied);
            throw denied;
        }
        return {
            async getSecret(key) {
                await requireAllowed(key, "read");
                return getSecret(workspaceId, key);
            },
            async has(key) {
                await requireAllowed(key, "read");
                try {
                    return (await getSecret(workspaceId, key)) !== null;
                }
                catch (error) {
                    if (error instanceof VaultExpiredError)
                        return false;
                    throw error;
                }
            },
            async getSecretOrThrow(key) {
                await requireAllowed(key, "read");
                const value = await getSecret(workspaceId, key);
                if (value === null) {
                    throw new VaultNotFoundError(`Secret "${key}" was not found.`);
                }
                return value;
            },
            async setSecret(key, value, secretOptions) {
                await requireAllowed(key, "write");
                await vaultSecrets.setSecret(workspaceId, key, value, secretOptions);
            },
            async deleteSecret(key) {
                await requireAllowed(key, "delete");
                await vaultSecrets.deleteSecret(workspaceId, key);
            },
            async listSecrets(options) {
                if (!hasReadGrant)
                    return [];
                const keys = await vaultSecrets.listSecrets(workspaceId, options);
                return keys.filter(key => policy.allows(key, "read"));
            },
            async listSecretMetadata(options) {
                if (!hasReadGrant)
                    return [];
                const metadata = await vaultSecrets.listSecretMetadata(workspaceId, options);
                return metadata.filter(entry => policy.allows(entry.key, "read"));
            },
            async rotate(key) {
                await requireAllowed(key, "rotate");
                return reencryptSecret(workspaceId, key);
            },
        };
    }
    const vaultSecrets = {
        get activeKeyId() {
            return vault.activeKeyId;
        },
        scope,
        getSecret,
        async setSecret(workspaceId, key, value, secretOptions) {
            try {
                await vault.setSecret(workspaceId, key, value, secretOptions);
                await recordAudit("secret.write", "ok", workspaceId, key);
            }
            catch (error) {
                if (error instanceof VaultAuditError)
                    throw error;
                await recordAudit("secret.write", "error", workspaceId, key, error);
                throw error;
            }
        },
        async deleteSecret(workspaceId, key) {
            try {
                await vault.deleteSecret(workspaceId, key);
                await recordAudit("secret.delete", "ok", workspaceId, key);
            }
            catch (error) {
                if (error instanceof VaultAuditError)
                    throw error;
                await recordAudit("secret.delete", "error", workspaceId, key, error);
                throw error;
            }
        },
        listSecrets(workspaceId, options) {
            return operation(async () => {
                const metadata = await store.listMetadata(workspaceId, options);
                // The store filters to avoid a full query; retain a guard for custom stores.
                return metadata
                    .filter(entry => matchesPrefix(entry.key, options?.prefix))
                    .map(entry => entry.key);
            });
        },
        listSecretMetadata(workspaceId, options) {
            return operation(async () => {
                const metadata = await store.listMetadata(workspaceId, options);
                return metadata.filter(entry => matchesPrefix(entry.key, options?.prefix));
            });
        },
        async has(workspaceId, key) {
            try {
                return (await getSecret(workspaceId, key)) !== null;
            }
            catch (error) {
                if (error instanceof VaultExpiredError)
                    return false;
                throw error;
            }
        },
        async getSecretOrThrow(workspaceId, key) {
            const value = await getSecret(workspaceId, key);
            if (value === null) {
                throw new VaultNotFoundError(`Secret "${key}" was not found.`);
            }
            return value;
        },
        reencryptSecret,
        async reencryptWorkspace(workspaceId) {
            const metadata = await store.listMetadata(workspaceId);
            let reencrypted = 0;
            const failed = [];
            for (const { key } of metadata) {
                try {
                    if (await reencryptSecret(workspaceId, key))
                        reencrypted++;
                }
                catch (error) {
                    // An audit failure is not a per-key rotation failure: surface it
                    // as itself instead of folding it into the rotation summary.
                    if (error instanceof VaultAuditError)
                        throw error;
                    failed.push(key);
                }
            }
            if (failed.length > 0) {
                throw new VaultError("Failed to re-encrypt " + failed.length + " secret(s) for this workspace; " + reencrypted + " were migrated. Failed key names: " + failed.join(", ") + ".", "VAULT_ROTATION");
            }
            return reencrypted;
        },
    };
    return vaultSecrets;
}
