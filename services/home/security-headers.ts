// Shared security headers for the Home worker entrypoints.
//
// The report-only CSP is preview-only: it requires a positive preview
// signal and fails closed whenever either the request host or APP_ORIGIN
// identifies the production custom domain.

export const PREVIEW_HOME_HOST = 'preview-home-member-gazette.chester-hill-solutions.workers.dev';
export const PRODUCTION_HOME_HOST = 'civicsignal.chesterhillsolutions.ca';
export const HOME_REPORT_ONLY_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";

function appOriginHost(appOrigin: string | undefined): string | null {
  if (!appOrigin) return null;
  try {
    return new URL(appOrigin).hostname;
  } catch {
    return null;
  }
}

export function isPreviewHome(url: URL, appOrigin?: string): boolean {
  const hosts: (string | null)[] = [url.hostname, appOriginHost(appOrigin)];
  return !hosts.includes(PRODUCTION_HOME_HOST) && hosts.includes(PREVIEW_HOME_HOST);
}

export function homeSecurityHeaders(url: URL, appOrigin?: string): Record<string, string> {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    // Preserve Origin on same-origin form submissions so Router and auth can verify it.
    'Referrer-Policy': 'same-origin',
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
    ...(isPreviewHome(url, appOrigin) ? { 'Content-Security-Policy-Report-Only': HOME_REPORT_ONLY_CSP } : {}),
  };
}
