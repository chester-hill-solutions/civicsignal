/**
 * The procurement D1 binding, in one place.
 *
 * PROCUREMENT_DB is the civicsignal D1 (the procurement read model shares it),
 * and every reader has to agree on what a missing or unmigrated store means.
 * Two accessors cover the two honest cases:
 *
 * - optionalProcurementStore: procurement is an extra on the surface (the
 *   ParlVu live index, the public entry redirect) and no binding simply means
 *   no procurement data, so the caller keeps its own fallback.
 * - procurementStore / withProcurementStore: the surface is the procurement
 *   product, so a missing binding is a named failure and D1's "no such table"
 *   is told apart from "not connected".
 */
import type { RouterContextProvider } from 'react-router';
import type { ProcurementDatabase } from '../../../src/procurement/store';
import { procurementStoreMessages, procurementStoreStateFromError } from '../../../src/procurement/workspace';
import { appEnv, type AppEnv } from './env.server';

type ProcurementContext = Readonly<RouterContextProvider>;

/** The procurement D1 binding, or null when this deployment has none. */
export function optionalProcurementStore(env: AppEnv): D1Database | null {
  return env.PROCUREMENT_DB ?? null;
}

/** The procurement D1 binding, or an explicit not-connected error the route boundary can name. */
export function procurementStore(context: ProcurementContext): ProcurementDatabase {
  const db = optionalProcurementStore(context.get(appEnv));
  if (!db) throw new Error(procurementStoreMessages.notConnected);
  return db;
}

/**
 * Run a procurement workspace read or write, normalising store failures.
 *
 * A missing binding stays "not connected"; D1's "no such table" becomes
 * "not migrated" so the surface can say which fact is true instead of showing
 * a raw 503 or a generic workspace error. The failure is thrown as a 503
 * Response (the route ErrorBoundary renders the surface); redirects and
 * unknown errors pass through untouched.
 */
export async function withProcurementStore<T>(
  context: ProcurementContext,
  run: (db: ProcurementDatabase) => Promise<T>,
): Promise<T> {
  try {
    return await run(procurementStore(context));
  } catch (error) {
    const state = procurementStoreStateFromError(error);
    if (!state) throw error;
    throw new Response(state === 'not-migrated' ? procurementStoreMessages.notMigrated : procurementStoreMessages.notConnected, {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': 'private, no-store' },
    });
  }
}
