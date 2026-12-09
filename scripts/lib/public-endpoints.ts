/**
 * Public endpoints for operator scripts.
 *
 * CivicSignal has exactly one public surface (docs/PUBLIC-SURFACE.md). The API
 * is served there, through the Home Worker's `CIVICSIGNAL_API` binding, so a
 * script calls it like any other client.
 *
 * The encoder has no public address at all: it is reached only by service
 * binding from the API and pipeline workers. A script that needs an embedding
 * must be given a private endpoint explicitly — a local `cf dev` in
 * services/encoder, or a tunnel the operator controls.
 */
export const PUBLIC_ORIGIN = 'https://civicsignal.chesterhillsolutions.ca';

const encoderHint = 'The encoder has no public address. Set ENCODER_URL to a private endpoint '
  + '(for example ENCODER_URL=http://127.0.0.1:8787 for a local `cf dev` in services/encoder).';

/** A full encoder URL for one of its routes, from the operator's private endpoint. */
export function encoderEndpoint(path: '/embed' | '/embed-query'): string {
  const base = (process.env.CIVICSIGNAL_ENCODER_URL ?? process.env.ENCODER_URL ?? '').trim();
  if (!base) throw new Error(encoderHint);
  return `${base.replace(/\/+$/u, '')}${path}`;
}