import { timingSafeEqual as platformTimingSafeEqual } from "node:crypto";
/**
 * Base64 and base64url codecs that behave the same on Workers, Node and Bun.
 *
 * The constant-time comparisons delegate to the platform node:crypto
 * timingSafeEqual, so they require Node, Bun, or a Workers runtime with
 * nodejs_compat enabled; the codecs themselves stay runtime-agnostic.
 */
export function toBase64(bytes) {
    let binary = "";
    for (let index = 0; index < bytes.length; index += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return btoa(binary);
}
/**
 * Returns a view on its own ArrayBuffer, which is the shape the
 * WebCrypto BufferSource parameters accept.
 */
export function fromBase64(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
}
/**
 * Like fromBase64, but returns null instead of throwing on malformed
 * input, for callers that map a bad encoding to their own rejection
 * (a malformed webhook secret, a validation error) rather than an
 * exception.
 */
export function fromBase64OrNull(value) {
    try {
        return fromBase64(value);
    }
    catch {
        return null;
    }
}
export function toBase64Url(bytes) {
    return toBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
export function fromBase64Url(value) {
    const padded = value.replaceAll("-", "+").replaceAll("_", "/");
    return fromBase64(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));
}
/** Like fromBase64Url, but returns null on malformed input. */
export function fromBase64UrlOrNull(value) {
    try {
        return fromBase64Url(value);
    }
    catch {
        return null;
    }
}
/**
 * Compares two byte strings in constant time (for equal-length inputs),
 * delegating to the platform node:crypto timingSafeEqual, never a
 * hand-rolled XOR loop.
 *
 * Differing byte lengths return false rather than throwing: the
 * platform function throws ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH on a
 * length mismatch, which would turn a rejected secret into a 500. Only
 * the length leaks, matching the platform contract.
 */
export function timingSafeEqual(left, right) {
    if (left.byteLength !== right.byteLength)
        return false;
    return platformTimingSafeEqual(left, right);
}
const utf8 = new TextEncoder();
/**
 * Compares two strings without leaking where they differ, by comparing
 * their UTF-8 encodings with timingSafeEqual.
 *
 * Byte length is compared first (inside timingSafeEqual), which leaks
 * only the encoded length of the expected value. Intended for ASCII
 * secrets (tokens, signatures, digests) where the UTF-8 encoding is
 * exact; TextEncoder replaces lone surrogates with U+FFFD, so strings
 * containing them are compared by their replacement sequences.
 */
export function equalsConstantTime(left, right) {
    return timingSafeEqual(utf8.encode(left), utf8.encode(right));
}
