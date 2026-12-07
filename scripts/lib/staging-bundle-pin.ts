/** The reviewed staging snapshot Worker module.
 *
 * Packet preparation and the tracked verifier both compare a packet's bundle
 * against this one pin. It is the module of the deployed staging Worker, not a
 * local build: the authenticated MP-02 deploy on 2026-12-07 read back 261869
 * bytes / 7f008014... for candidate.mjs
 * (docs/evidence/2026-12-06/mp02-auth-fresh-attempt.md).
 *
 * Refresh after a staging Worker deploy, in the same change that relies on the
 * new module: read the deployed version with
 * `cf workers versions get <version-id> --include modules`, decode the
 * candidate.mjs content_base64, and record its byte length and SHA-256 here.
 * Never edit this pin merely to admit a packet that does not carry the
 * deployed module.
 */
export const STAGING_SNAPSHOT_BUNDLE: Readonly<{ bytes: number; sha256: string }> = Object.freeze({
  bytes: 261869,
  sha256: '7f0080145a3ee3ae050d62aa04335f6053393123d37b7e0c4e4f476a45dda18c',
});
