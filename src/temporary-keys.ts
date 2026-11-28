export const TEMPORARY_KEY_PREFIX = 'sk_temp_';

export function isExpiredTemporaryKey(secret: string): boolean {
  if (!secret.startsWith(TEMPORARY_KEY_PREFIX)) return false;
  const expiry = /^sk_temp_(\d{13})_[A-Za-z0-9_-]+$/.exec(secret)?.[1];
  // The normal authorization check hashes the entire key, including this timestamp.
  return !expiry || Number(expiry) <= Date.now();
}
