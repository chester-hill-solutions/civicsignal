/**
 * Base64 and base64url codecs that behave the same on Workers, Node and Bun.
 *
 * The constant-time comparisons delegate to the platform node:crypto
 * timingSafeEqual, so they require Node, Bun, or a Workers runtime with
 * nodejs_compat enabled; the codecs themselves stay runtime-agnostic.
 */
export declare function toBase64(bytes: Uint8Array): string;
/**
 * Returns a view on its own ArrayBuffer, which is the shape the
 * WebCrypto BufferSource parameters accept.
 */
export declare function fromBase64(value: string): Uint8Array<ArrayBuffer>;
/**
 * Like fromBase64, but returns null instead of throwing on malformed
 * input, for callers that map a bad encoding to their own rejection
 * (a malformed webhook secret, a validation error) rather than an
 * exception.
 */
export declare function fromBase64OrNull(value: string): Uint8Array<ArrayBuffer> | null;
export declare function toBase64Url(bytes: Uint8Array): string;
export declare function fromBase64Url(value: string): Uint8Array<ArrayBuffer>;
/** Like fromBase64Url, but returns null on malformed input. */
export declare function fromBase64UrlOrNull(value: string): Uint8Array<ArrayBuffer> | null;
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
export declare function timingSafeEqual(left: Uint8Array, right: Uint8Array): boolean;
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
export declare function equalsConstantTime(left: string, right: string): boolean;
