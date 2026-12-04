import { z } from 'zod';

const officialStatutesOrigin = 'https://laws-lois.justice.gc.ca';
const domain = 'civicsignal-policy-file-evidence-v1';
const maxProofAgeMs = 30 * 60_000;
export const maxEvidenceProofLength = 16_384;
const encoder = new TextEncoder();

export function isOfficialStatutesUrl(value: string) {
  try {
    const url = new URL(value);
    return url.origin === officialStatutesOrigin && !url.username && !url.password;
  } catch {
    return false;
  }
}

const sourceEvidence = z.object({
  sourceId: z.string().min(1).max(240), act: z.string().min(1).max(200), section: z.string().min(1).max(60),
  language: z.enum(['en', 'fr']), citation: z.string().min(1).max(240),
  sourceUrl: z.string().max(1500).refine(isOfficialStatutesUrl), attribution: z.string().min(1).max(500),
  excerpt: z.string().max(1800).nullable(),
});
const identity = z.string().min(1).max(160);
const evidenceReceipt = z.object({
  workspaceId: identity, fileId: identity, userId: identity,
  issuedAt: z.number().int().nonnegative().max(4_102_444_800_000), evidence: sourceEvidence,
});
type EvidenceActor = Pick<z.infer<typeof evidenceReceipt>, 'workspaceId' | 'fileId' | 'userId'>;
export type PolicySourceEvidence = z.infer<typeof sourceEvidence>;
export type SavedPolicyEvidence = PolicySourceEvidence & { observedAt: string; savedAt: number; author: string | null };
export type EvidenceProofOptions = { evidenceSecret?: string; evidenceClock?: () => number };

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}

function decode(value: string) {
  return Uint8Array.from(atob(value.replace(/-/gu, '+').replace(/_/gu, '/')), char => char.charCodeAt(0));
}

async function deriveSigningKey(secret: string) {
  const base = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: encoder.encode(domain) },
    base, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export function createEvidenceProofs({ evidenceSecret, evidenceClock = Date.now }: EvidenceProofOptions = {}) {
  const secret = evidenceSecret?.trim();
  let cachedKey: Promise<CryptoKey> | undefined;
  const key = () => secret && secret.length >= 32 ? cachedKey ??= deriveSigningKey(secret) : null;

  async function issue(actor: EvidenceActor, evidence: PolicySourceEvidence): Promise<string | null> {
    try {
      const receipt = evidenceReceipt.safeParse({ ...actor, issuedAt: evidenceClock(), evidence });
      if (!receipt.success) return null;
      const signingKey = await key();
      if (!signingKey) return null;
      const payload = encode(encoder.encode(JSON.stringify(receipt.data)));
      const signature = await crypto.subtle.sign('HMAC', signingKey, encoder.encode(payload));
      const proof = `${payload}.${encode(new Uint8Array(signature))}`;
      return proof.length <= maxEvidenceProofLength ? proof : null;
    } catch {
      return null;
    }
  }

  async function verify(actor: EvidenceActor, proof: string) {
    if (proof.length > maxEvidenceProofLength || !/^[\w-]+\.[\w-]{43}$/u.test(proof)) return null;
    try {
      const signingKey = await key();
      if (!signingKey) return null;
      const [payload, signature] = proof.split('.');
      const encodedSignature = decode(signature);
      if (encode(encodedSignature) !== signature ||
          !await crypto.subtle.verify('HMAC', signingKey, encodedSignature, encoder.encode(payload))) return null;
      const receipt = evidenceReceipt.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(decode(payload))));
      if (!receipt.success) return null;
      const { workspaceId, fileId, userId, issuedAt, evidence } = receipt.data;
      const age = evidenceClock() - issuedAt;
      if (workspaceId !== actor.workspaceId || fileId !== actor.fileId || userId !== actor.userId ||
          !Number.isFinite(age) || age < 0 || age > maxProofAgeMs) return null;
      return { ...evidence, observedAt: new Date(issuedAt).toISOString() };
    } catch {
      return null;
    }
  }

  return { issue, verify };
}
