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
