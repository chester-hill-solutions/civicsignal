import type { ProcurementDatabase } from './store';

/**
 * Durable procurement action log.
 *
 * watch, unwatch and review are recorded with the workspace, the user, the
 * entity and a UTC timestamp at second resolution. The Reviewed baseline is
 * the latest review event, so the UI can show the second the ledger was
 * reviewed instead of only the date.
 *
 * entityId is the chain id for watch/unwatch. A review applies to the whole
 * workspace ledger, so its entity is the workspace id (the migration CHECK
 * enforces that pairing).
 */
export type ProcurementEventAction = 'watch' | 'unwatch' | 'review';
export type ProcurementEventActor = { workspaceId: string; userId: string };

/** Truncate an ISO instant to UTC seconds: 2026-12-05T10:11:12.345Z -> 2026-12-05T10:11:12Z. */
export function toEventTimestamp(now: string): string {
  const at = Date.parse(now);
  if (!Number.isFinite(at)) throw new Error(`Invalid event timestamp: ${now}`);
  return new Date(at).toISOString().replace(/\.\d{3}Z$/u, 'Z');
}

export async function recordProcurementEvent(
  db: ProcurementDatabase, actor: ProcurementEventActor,
  action: ProcurementEventAction, entityId: string, now: string,
): Promise<string> {
  const occurredAt = toEventTimestamp(now);
  await db.prepare(`INSERT INTO procurement_events
    (workspace_id, user_id, action, entity_id, occurred_at) VALUES (?, ?, ?, ?, ?)`)
    .bind(actor.workspaceId, actor.userId, action, entityId, occurredAt).run();
  return occurredAt;
}

/** The Reviewed baseline: the latest review event for this workspace and user. */
export async function readReviewBaseline(db: ProcurementDatabase, actor: ProcurementEventActor): Promise<string | null> {
  const row = await db.prepare(`SELECT occurred_at FROM procurement_events
    WHERE workspace_id=? AND user_id=? AND action='review'
    ORDER BY occurred_at DESC, event_id DESC LIMIT 1`)
    .bind(actor.workspaceId, actor.userId).first<{ occurred_at: string }>();
  return row?.occurred_at ?? null;
}
