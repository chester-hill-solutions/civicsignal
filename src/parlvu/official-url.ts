/**
 * Official ParlVu player links.
 *
 * Mirrors `scripts/lib/committee_publications.py:_official_player_url` so the
 * live shell accepts exactly the links the publications pipeline accepts.
 *
 * TODO(O1, RIGHTS-2): canonical live player URL form vs publications allowlist - product/rights to confirm.
 */
const PLAYER_QUERY_KEYS = new Set(['fk', 'globalstreamid', 'eventid', 'meetingid']);
const PLAYER_PATH_TOKENS = ['/harmony/', '/powerbrowser', '/player'];

/**
 * Returns the resolved player URL when it is an official ParlVu player link,
 * otherwise null. `base` mirrors Python's `urljoin` for relative inputs.
 */
export function officialPlayerUrl(raw: string | null | undefined, base?: string): string | null {
  if (!raw) return null;
  let resolved: string;
  try {
    resolved = new URL(raw, base).href;
  } catch {
    return null;
  }
  const url = new URL(resolved);
  const host = url.hostname.toLowerCase().replace(/\.+$/, '');
  if (url.protocol !== 'https:' || !host.endsWith('.parl.gc.ca') || url.username || url.password) return null;
  if (!host.includes('parlvu') && !host.includes('parl-vu')) return null;
  const path = url.pathname.toLowerCase();
  if (!PLAYER_PATH_TOKENS.some(token => path.includes(token))) return null;
  // Python's parse_qsl drops blank values, so `?fk=` does not count as a key.
  const hasPlayerKey = [...url.searchParams].some(([key, value]) => value !== '' && PLAYER_QUERY_KEYS.has(key.toLowerCase()));
  return hasPlayerKey ? resolved : null;
}
