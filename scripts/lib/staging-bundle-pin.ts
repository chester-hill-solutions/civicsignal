/** The reviewed staging snapshot Worker module.
 *
 * Packet preparation and the tracked verifier both compare a packet's bundle
 * against this one pin. It is the module of the deployed staging Worker, not a
 * local build: the staging deploy of origin/main 3ad4037 on 2026-12-07 read
 * back 262020 bytes / 4d9fed5c... for candidate.mjs from version
 * fbf61fcf-f894-4dd7-8b2b-c7818f167da9 (deployment
 * 177c8ec0-b9c2-4978-a0b8-6cbcba9d50f9). That supersedes the MP-02 readback
 * of 261869 bytes / 7f008014...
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
  bytes: 262020,
  sha256: '4d9fed5c2cce4af73ae71b2b4e7de779c51fd4f6e9011dde49ed3344dbebe7fe',
});
