import type { VaultStore } from "./vault.js";
/** Structural subset of Durable Object storage used by the ciphertext adapter. */
export interface VaultKeyValueStorage {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<boolean>;
    list<T>(options: {
        prefix: string;
    }): Promise<Map<string, T>>;
}
export declare function createKeyValueVaultStore(storage: VaultKeyValueStorage, prefix?: string): VaultStore;
