import { type VaultAuditSink, type VaultAuditStrictness } from "./audit.js";
import { type SecretGrant } from "./policy.js";
import type { SecretLister, SecretMetadata, SetSecretOptions, SecretStore, VaultKeyring, VaultOptions, VaultStore } from "./vault.js";
export type VaultSecretMetadata = SecretMetadata;
export interface VaultSecrets extends SecretStore, SecretLister {
    readonly activeKeyId: string;
    scope(options: {
        workspaceId: string;
        grants: readonly SecretGrant[];
    }): ScopedVault;
    has(workspaceId: string, key: string): Promise<boolean>;
    getSecretOrThrow(workspaceId: string, key: string): Promise<string>;
    listSecrets(workspaceId: string, options?: {
        prefix?: string;
    }): Promise<string[]>;
    listSecretMetadata(workspaceId: string, options?: {
        prefix?: string;
    }): Promise<VaultSecretMetadata[]>;
    reencryptSecret(workspaceId: string, key: string): Promise<boolean>;
    reencryptWorkspace(workspaceId: string): Promise<number>;
}
export interface ScopedVault {
    getSecret(key: string): Promise<string | null>;
    has(key: string): Promise<boolean>;
    getSecretOrThrow(key: string): Promise<string>;
    setSecret(key: string, value: string, options?: SetSecretOptions): Promise<void>;
    deleteSecret(key: string): Promise<void>;
    listSecrets(options?: {
        prefix?: string;
    }): Promise<string[]>;
    listSecretMetadata(options?: {
        prefix?: string;
    }): Promise<VaultSecretMetadata[]>;
    rotate(key: string): Promise<boolean>;
}
export interface CreateVaultOptions {
    audit?: VaultAuditSink;
    /**
     * How audit-sink failures surface. Defaults to `"strict"`: a sync throw or
     * async rejection from the sink rejects the operation with
     * `VaultAuditError` (its `cause` is the sink failure; when the operation
     * also failed, that error is preserved as `operationError`). Set
     * `"best-effort"` to swallow sink failures and keep the old behaviour.
     * The sink is awaited either way, so a record is written before the
     * operation returns.
     */
    auditStrictness?: VaultAuditStrictness;
    /**
     * Mark this vault production-shaped. Construction then fails closed with
     * `VaultAuditError` unless a non-noop `audit` sink is supplied: the
     * default sink is a noop, which is for development and tests only and is
     * never silently substituted in production-shaped config.
     */
    production?: boolean;
    subject?: string;
    requestId?: string;
    /** Clock forwarded to Vault (expiry checks, lastUsedAt). */
    now?: VaultOptions["now"];
    /** Whether legacy v2 ciphertexts may be read. Defaults to true; see VaultOptions. */
    allowLegacyCiphertext?: boolean;
}
export declare function createVault(store: VaultStore, masterKey: string | VaultKeyring, options?: CreateVaultOptions): VaultSecrets;
