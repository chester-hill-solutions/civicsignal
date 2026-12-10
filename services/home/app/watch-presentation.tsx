import type { PolicyWatchStateKind } from '../../../src/web/policy-watch-state';
import { StatusBadge } from '../components/ui/status-badge';
import { watchStateLabels, watchStateReasons, type WatchLanguage } from './watch-state-copy';
import { watchStateTone } from './workspace-state';

export { watchStateLabels, watchStateReasons };
export type { WatchLanguage };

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
