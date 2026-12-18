export { VaultKeyError } from "./errors.js";
/** Current ciphertext format version. Bump when the derivation or framing changes. */
export declare const CIPHERTEXT_VERSION = "v3";
/**
 * Legacy format whose ciphertexts carry no AAD. Still readable (see
 * decrypt) so existing vaults can be migrated with reencryptWorkspace,
 * but never written.
 */
export declare const LEGACY_CIPHERTEXT_VERSION = "v2";
/**
 * Context a ciphertext is bound to through AES-GCM AAD (v3 only).
 *
 * Vault always supplies both fields. Direct callers of encrypt/decrypt
 * must supply the same context to both, or the decrypt fails.
 */
export interface CiphertextContext {
    workspaceId: string;
    keyName: string;
}
/**
 * Parses a master key from hex into raw bytes.
 *
 * The master key must be exactly 64 hex characters (32 bytes). Anything else
 * is rejected rather than silently coerced, so a truncated or mistyped key
 * fails at startup instead of producing ciphertext nobody can read.
 */
export declare function parseMasterKey(masterKeyHex?: string): Uint8Array<ArrayBuffer>;
/**
 * Derives the per-workspace AES-256-GCM key from the master key.
 *
 * The master key is the HKDF input keying material, so the derived key
 * changes whenever the master key changes. The workspace id only separates
 * one workspace's key from another's.
 */
export declare function deriveWorkspaceKey(masterKeyHex: string, workspaceId: string): Promise<CryptoKey>;
/**
 * A short fingerprint of the master key material.
 *
 * Stored in the ciphertext so a secret names the key that wrote it. Labels in
 * a keyring are for humans and can be renamed freely; the fingerprint cannot
 * drift, so a secret written before a rotation stays readable after it.
 */
export declare function keyFingerprint(masterKeyHex: string): Promise<string>;
export interface ParsedCiphertext {
    version: string;
    keyRef: string;
    payload: string;
}
/**
 * Splits a stored secret into its format version, key reference, and payload.
 *
 * Secrets written before the v2 format carry no version marker and cannot be
 * read back; they are rejected with an actionable message rather than an
 * opaque crypto failure.
 */
export declare function parseCiphertext(value: string): ParsedCiphertext;
/**
 * Encrypts a plaintext into a tagged v3 ciphertext.
 *
 * The AES-GCM AAD binds the format version, key reference and, when
 * context is given, the workspace id and secret key name, so a ciphertext
 * transplanted under another name or workspace fails to decrypt.
 */
export declare function encrypt(plaintext: string, key: CryptoKey, keyRef: string, context?: CiphertextContext): Promise<string>;
/**
 * Decrypts a v3 ciphertext (or a legacy v2 one).
 *
 * v3 ciphertexts verify the AAD for context; omitting the context used at
 * encryption time fails closed. Legacy v2 ciphertexts carry no AAD and
 * decrypt exactly as before — readable so a vault can be migrated, but
 * interchangeable between key names until migrated. Callers that must fail
 * closed on legacy rows should refuse v2 first, as Vault does when
 * configured with allowLegacyCiphertext: false.
 */
export declare function decrypt(ciphertext: string, key: CryptoKey, context?: CiphertextContext): Promise<string>;
