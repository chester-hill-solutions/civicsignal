-- CHS auth-d1 WORKSPACE_INVITATION_DDL for email-first workspace invitations.
-- Only the SHA-256 token hash is stored, and a pending invite is unique per workspace/email.
CREATE TABLE IF NOT EXISTS "workspace_invitation" (
  "id" text PRIMARY KEY NOT NULL,
  "workspace_id" text NOT NULL REFERENCES "workspace"("id") ON DELETE CASCADE,
  "email" text NOT NULL,
  "role_id" text NOT NULL,
  "invited_by_user_id" text NOT NULL,
  "token_hash" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "expires_at" integer NOT NULL,
  "accepted_at" integer,
  "accepted_by_user_id" text,
  "created_at" integer NOT NULL DEFAULT (unixepoch() * 1000),
  "updated_at" integer NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE UNIQUE INDEX IF NOT EXISTS "workspace_invitation_pending_email_idx"
  ON "workspace_invitation" ("workspace_id", "email")
  WHERE "status" = 'pending';

-- D1-backed fixed-window auth counters. Durable across Worker isolates, unlike
-- better-auth's per-isolate memory limiter. Keys are opaque digests, never raw
-- emails or invite tokens.
CREATE TABLE IF NOT EXISTS auth_rate_limit (
  bucket TEXT NOT NULL,
  key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, key, window_start)
);

CREATE INDEX IF NOT EXISTS auth_rate_limit_window_idx ON auth_rate_limit (window_start);
