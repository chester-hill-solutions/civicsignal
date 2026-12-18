import { createContext } from 'react-router';
import type { createAppAuth } from '../../../src/web/auth.server';
import type { BriefAiRunner } from '../../../src/web/policy-brief-skeleton.server';

export type AppEnv = Parameters<typeof createAppAuth>[0] & {
  STAGING_PUBLICATIONS?: R2Bucket;
  STAGING_DAILY_REPORTS?: R2Bucket;
  STAGING_CONSULTATION_REPORTS?: R2Bucket;
  /** Capture service's own D1 (caption_run / caption_segment); read-only here. */
  CAPTIONS_DB?: D1Database;
  STAGING_PUBLICATIONS_ACCOUNT_ID?: string;
  STAGING_PUBLICATIONS_METADATA_TOKEN?: string;
  CIVICSIGNAL_API?: Fetcher;
  VAULT_MASTER_KEY?: string;
  FREE_MONTHLY_ALLOWANCE?: string;
  /** DAT-05 HYDAT serving Worker. Private: a service binding, never a public URL. */
  DAT_05?: Fetcher;
  AI?: { run: BriefAiRunner };
  /** Procurement read model; shares the civicsignal D1 and lifecycle. */
  PROCUREMENT_DB?: D1Database;
  /** The API's auth store (civicsignal-api-auth): workspace keys, billing, key audit. */
  API_AUTH_DB?: D1Database;
  /** Pipeline-control run ledger (D1). Admin reads it; it never writes it. */
  PIPELINE_LEDGER_DB?: D1Database;
  /** Local/preview API origin. When set, bypasses the production service binding. */
  CIVICSIGNAL_API_URL?: string;
  WORKSPACE_STATUTE_LOOKUP_ID?: string;
  WORKSPACE_STATUTE_LOOKUP_KEY?: string;
  /** JSON object keyed by workspace ID: { "workspace-id": { "id": "workspace-id", "key": "server API key" } }. */
  WORKSPACE_API_CREDENTIALS?: string;
  /** Commercial gate configuration. All optional; defaults are the free plan. */
  WORKSPACE_GATE_PLAN?: string;
  WORKSPACE_GATE_KILL?: string;
  WORKSPACE_GATE_ALLOW?: string;
  WORKSPACE_GATE_OVERRIDES?: string;
  /** Enables the workspace ParlVu live shell when set to on. */
  PARLVU_PREVIEW?: string;
  /** Enables self-serve workspace API key management when set to on. */
  WORKSPACE_API_KEYS?: string;
};

export const appEnv = createContext<AppEnv>();
