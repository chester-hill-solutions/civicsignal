import { fromBase64 as decodeBase64, toBase64 } from "@chester-hill-solutions/encoding";
import { withActiveSpanAsync } from "@chester-hill-solutions/telemetry";
import { VaultFormatError, VaultKeyError } from "./errors.js";
export { VaultKeyError } from "./errors.js";
const ALGORITHM = "AES-GCM";
const KEY_LENGTH = 256;
const IV_LENGTH = 12;
const HKDF_SALT = "chester-hill-solutions/vault";
const HKDF_INFO_PREFIX = "workspace:";
const MASTER_KEY_HEX_LENGTH = 64;
const MASTER_KEY_PATTERN = /^[0-9a-fA-F]{64}$/;
const KEY_REF_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
/** Current ciphertext format version. Bump when the derivation or framing changes. */
export const CIPHERTEXT_VERSION = "v3";
/**
 * Legacy format whose ciphertexts carry no AAD. Still readable (see
 * decrypt) so existing vaults can be migrated with reencryptWorkspace,
 * but never written.
 */
export const LEGACY_CIPHERTEXT_VERSION = "v2";
function aadFor(version, keyRef, context) {
    // JSON-tuple framing (the same shape key-value storage uses for record
    // keys) so punctuation in a workspace id or key name cannot cross a field
    // boundary. Absent context is encoded as null, distinct from "".
    return new TextEncoder().encode(JSON.stringify([
        "chester-hill-solutions/vault",
        version,
        keyRef,
        context?.workspaceId ?? null,
        context?.keyName ?? null,
    ]));
}
/**
 * Parses a master key from hex into raw bytes.
 *
 * The master key must be exactly 64 hex characters (32 bytes). Anything else
 * is rejected rather than silently coerced, so a truncated or mistyped key
 * fails at startup instead of producing ciphertext nobody can read.
 */
export function parseMasterKey(masterKeyHex) {
    if (masterKeyHex === undefined) {
        throw new VaultKeyError("A 64-hex master key must be passed to Vault / createVault, e.g. from the host's secret manager.");
    }
    const hex = typeof masterKeyHex === "string" ? masterKeyHex.trim() : "";
    if (!MASTER_KEY_PATTERN.test(hex)) {
        throw new VaultKeyError(`Master key must be ${MASTER_KEY_HEX_LENGTH} hex characters (32 bytes), e.g. the output of \`openssl rand -hex 32\``);
    }
    const bytes = new Uint8Array(MASTER_KEY_HEX_LENGTH / 2);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
}
function masterKeyBytes(masterKeyHex) {
    return parseMasterKey(masterKeyHex);
}
function fromBase64(value) {
    try {
        return decodeBase64(value);
    }
    catch {
        throw new VaultKeyError("Stored secret is malformed: the payload is not valid base64.");
    }
}
/**
 * Derives the per-workspace AES-256-GCM key from the master key.
 *
 * The master key is the HKDF input keying material, so the derived key
 * changes whenever the master key changes. The workspace id only separates
 * one workspace's key from another's.
 */
export async function deriveWorkspaceKey(masterKeyHex, workspaceId) {
    const encoder = new TextEncoder();
    const hkdfKey = await crypto.subtle.importKey("raw", masterKeyBytes(masterKeyHex), { name: "HKDF" }, false, ["deriveBits"]);
    const derivedBits = await crypto.subtle.deriveBits({
        name: "HKDF",
        salt: encoder.encode(HKDF_SALT),
        info: encoder.encode(`${HKDF_INFO_PREFIX}${workspaceId}`),
        hash: "SHA-256",
    }, hkdfKey, KEY_LENGTH);
    return crypto.subtle.importKey("raw", new Uint8Array(derivedBits), { name: ALGORITHM }, false, ["encrypt", "decrypt"]);
}
/**
 * A short fingerprint of the master key material.
 *
 * Stored in the ciphertext so a secret names the key that wrote it. Labels in
 * a keyring are for humans and can be renamed freely; the fingerprint cannot
 * drift, so a secret written before a rotation stays readable after it.
 */
export async function keyFingerprint(masterKeyHex) {
    const digest = await crypto.subtle.digest("SHA-256", parseMasterKey(masterKeyHex));
    return Array.from(new Uint8Array(digest).slice(0, 8))
        .map(byte => byte.toString(16).padStart(2, "0"))
        .join("");
}
/**
 * Splits a stored secret into its format version, key reference, and payload.
 *
 * Secrets written before the v2 format carry no version marker and cannot be
 * read back; they are rejected with an actionable message rather than an
 * opaque crypto failure.
 */
export function parseCiphertext(value) {
    const match = /^v(\d+):/.exec(value);
    if (!match) {
        throw new VaultFormatError("Stored secret uses the pre-v2 ciphertext format and cannot be decrypted. Re-enter the credential to store it again.");
    }
    const version = `v${match[1]}`;
    if (version !== CIPHERTEXT_VERSION && version !== LEGACY_CIPHERTEXT_VERSION) {
        throw new VaultFormatError(`Unsupported secret format ${version}; this vault reads ${LEGACY_CIPHERTEXT_VERSION} and ${CIPHERTEXT_VERSION} only.`);
    }
    const rest = value.slice(match[0].length);
    const separator = rest.indexOf(":");
    if (separator === -1)
        throw new VaultFormatError("Stored secret is malformed.");
    const keyRef = rest.slice(0, separator);
    const payload = rest.slice(separator + 1);
    if (!KEY_REF_PATTERN.test(keyRef))
        throw new VaultFormatError("Stored secret is malformed.");
    if (!payload)
        throw new VaultFormatError("Stored secret is malformed.");
    return { version, keyRef, payload };
}
/**
 * Encrypts a plaintext into a tagged v3 ciphertext.
 *
 * The AES-GCM AAD binds the format version, key reference and, when
 * context is given, the workspace id and secret key name, so a ciphertext
 * transplanted under another name or workspace fails to decrypt.
 */
export async function encrypt(plaintext, key, keyRef, context) {
    // Instrumentation only: no span attributes (never secret values); the
    // helper ends the span exactly once and marks failures ERROR.
    return withActiveSpanAsync("@chester-hill-solutions/vault", "encrypt", async () => {
        if (typeof keyRef !== "string" || !KEY_REF_PATTERN.test(keyRef)) {
            throw new VaultKeyError(`Key reference "${String(keyRef)}" is not allowed; use letters, digits, dot, underscore or dash.`);
        }
        const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
        const encrypted = await crypto.subtle.encrypt({ name: ALGORITHM, iv, additionalData: aadFor(CIPHERTEXT_VERSION, keyRef, context) }, key, new TextEncoder().encode(plaintext));
        const combined = new Uint8Array(iv.length + encrypted.byteLength);
        combined.set(iv);
        combined.set(new Uint8Array(encrypted), iv.length);
        return `${CIPHERTEXT_VERSION}:${keyRef}:${toBase64(combined)}`;
    });
}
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
export async function decrypt(ciphertext, key, context) {
    return withActiveSpanAsync("@chester-hill-solutions/vault", "decrypt", async () => {
        const { version, keyRef, payload } = parseCiphertext(ciphertext);
        const combined = fromBase64(payload);
        const iv = combined.subarray(0, IV_LENGTH);
        const data = combined.subarray(IV_LENGTH);
        try {
            const decrypted = await crypto.subtle.decrypt(version === LEGACY_CIPHERTEXT_VERSION
                ? { name: ALGORITHM, iv }
                : { name: ALGORITHM, iv, additionalData: aadFor(version, keyRef, context) }, key, data);
            return new TextDecoder().decode(decrypted);
        }
        catch {
            throw new VaultKeyError("Failed to decrypt secret: the master key for this workspace is wrong, or the stored value was altered.");
        }
    });
}
