import type { PolicyWatchStateKind } from '../../../src/web/policy-watch-state';
import { StatusBadge } from '../components/ui/status-badge';
import { watchResultCopy, watchResultMessage, watchStateLabels, watchStateReasons, type WatchLanguage,
  type WatchResultKind } from './watch-state-copy';
import { watchStateTone } from './workspace-state';

export { watchResultCopy, watchResultMessage, watchStateLabels, watchStateReasons };
export type { WatchLanguage, WatchResultKind };

/** The one paragraph a surface renders for a check-result state. */
export function WatchResultText({ state, language, className }: {
  state: WatchResultKind; language: WatchLanguage; className?: string;
}) {
  return <p className={className}>{watchResultMessage(language, state)}</p>;
}

export function WatchStateBadge({ state, language }: { state: PolicyWatchStateKind; language: WatchLanguage }) {
  return <StatusBadge tone={watchStateTone[state]}>{watchStateLabels[language][state]}</StatusBadge>;
}

/**
 * The UTC timestamp formatter for surfaces that already render UTC (the Canada
 * Gazette tab). The Watchlist keeps its America/Toronto formatter for now.
 */
export function watchCheckedTime(value: string, language: WatchLanguage) {
  const dateOnly = value.length === 10;
  const formatter = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', ...(dateOnly ? {} : { timeStyle: 'short' }), timeZone: 'UTC',
  });
  return `${formatter.format(new Date(value))}${dateOnly ? '' : ' UTC'}`;
}
