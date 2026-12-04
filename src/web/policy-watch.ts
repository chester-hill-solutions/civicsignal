import { z } from 'zod';
import { isExactStatuteSourceId } from '../corpora/provision-lookup';

export const watchCheckLimit = 20;
export const watchPeriods = ['1', '7', '30'] as const;
export const watchCheckForm = z.object({ watchId: z.uuid(), days: z.enum(watchPeriods) });
export const watchFollowForm = z.object({ sourceId: z.string().min(1).max(240), language: z.enum(['en', 'fr']) });
export const watchUnfollowForm = z.object({ watchId: z.uuid() });

export function canFollowProvision({ sourceId, language }: z.infer<typeof watchFollowForm>) {
  return isExactStatuteSourceId(sourceId, language);
}

export function watchWindow(days: z.infer<typeof watchCheckForm>['days'], now: number) {
  return { since: new Date(now - Number(days) * 86_400_000).toISOString(), until: new Date(now).toISOString() };
}

const changesScope = watchFollowForm;
const changesWindow = z.object({ since: z.iso.datetime(), until: z.iso.datetime() });
const changesCoverage = z.object({
  status: z.literal('observed-only'), revision: z.string().regex(/^[a-f0-9]{7,64}$/u),
  asOf: z.iso.date(), lastRunAt: z.iso.datetime({ offset: true }),
});
const change = z.object({
  id: z.number().int().positive(), rowId: z.string().min(1).max(240), change: z.enum(['added', 'changed', 'removed']),
  occurredAt: z.union([z.iso.date(), z.iso.datetime({ offset: true })]), recordedAt: z.iso.datetime({ offset: true }),
  sourceUrl: z.string().max(1500).nullable(),
});

export const watchChangeResponse = z.object({ scope: changesScope, recordedWindow: changesWindow,
  coverage: changesCoverage, items: z.array(change).max(watchCheckLimit), hasMore: z.boolean(), count: z.number().int().nonnegative(),
});

export const savedWatchCheck = watchChangeResponse.omit({ count: true, hasMore: true }).extend({ checkedAt: z.iso.datetime() });

export type SavedWatchCheck = z.infer<typeof savedWatchCheck>;
export type WatchedProvision = z.infer<typeof watchFollowForm> & {
  id: string; citation: string; sourceUrl: string; followedAt: number; lastCheck: SavedWatchCheck | null;
};

export type CompletedProvisionCheck = WatchedProvision & { lastCheck: SavedWatchCheck };

export function isCompletedProvisionCheck(watch: WatchedProvision): watch is CompletedProvisionCheck {
  return watch.lastCheck !== null;
}

export function publicationPredatesWatchWindow(check: SavedWatchCheck) {
  return Date.parse(check.coverage.lastRunAt) < Date.parse(check.recordedWindow.since);
}

export function sameWatchScope(left: z.infer<typeof changesScope>, right: z.infer<typeof changesScope>) {
  return left.sourceId === right.sourceId && left.language === right.language;
}
