/**
 * The vault secret table's DDL.
 *
 * Published rather than kept in a test helper, because every consumer otherwise has
 * to copy it by hand - and a hand-copied schema drifts from the drizzle definition
 * in `postgres-store.ts`, which fails at the first write rather than at install.
 * The unique constraint on (workspace_id, key) is what the upsert depends on.
 */
export declare const VAULT_DDL = "\nCREATE TABLE IF NOT EXISTS \"vault_secret\" (\n  \"id\" text PRIMARY KEY NOT NULL,\n  \"workspace_id\" text NOT NULL,\n  \"key\" text NOT NULL,\n  \"encrypted_value\" text NOT NULL,\n  \"created_at\" timestamp with time zone DEFAULT now() NOT NULL,\n  \"updated_at\" timestamp with time zone DEFAULT now() NOT NULL,\n  \"last_used_at\" timestamp with time zone,\n  \"expires_at\" timestamp with time zone,\n  CONSTRAINT \"vault_secret_workspace_key_unique\" UNIQUE(\"workspace_id\", \"key\")\n);\n";
