// Shared security headers for the Home worker entrypoints.

// Invite and reset URLs carry a one-time token in the query string. A
// same-origin referrer would copy it into our own request logs, so those
// pages send no referrer at all.
const TOKEN_PATHS = new Set(['/accept-invite', '/reset-password']);

export function homeSecurityHeaders(url: URL): Record<string, string> {
  const path = url.pathname.replace(/\/+$/u, '') || '/';
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    // Preserve Origin on same-origin form submissions so Router and auth can verify it,
    // except on pages whose URL holds a bearer token.
    'Referrer-Policy': TOKEN_PATHS.has(path) ? 'no-referrer' : 'same-origin',
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  };
}
