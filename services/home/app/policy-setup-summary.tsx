import { derivePolicyWatchStates, type PolicyWatchLane } from '../../../src/web/policy-watch-state';
import type { PolicySetupDraft } from '../../../src/web/policy-setup';
import { StatusBadge } from '../components/ui/status-badge';
import { watchStateTone } from './workspace-state';
import { setupCopy, type SetupLanguage } from './policy-setup-copy';

const languages = ['en', 'fr'] as const;

type SummaryState = { stage: 'review'; gazetteAvailable: boolean }
  | { stage: 'confirmed'; createdLocales: SetupLanguage[]; lanes?: readonly PolicyWatchLane[]; checksAvailable?: boolean };

function eligibleLocales(draft: PolicySetupDraft, gazetteAvailable: boolean): SetupLanguage[] {
  if (!gazetteAvailable) return [];
  return languages.filter(language => {
    const term = language === 'en' ? draft.termEn : draft.termFr;
    const exclusions = language === 'en' ? draft.exclusionsEn : draft.exclusionsFr;
    return Boolean(term) && exclusions.length === 0;
  });
}

export function PolicySetupSummary({ draft, language, state }: { draft: PolicySetupDraft; language: SetupLanguage; state: SummaryState }) {
  const t = setupCopy[language];
  const lanes = state.stage === 'confirmed' ? state.lanes ?? [] : [];
  const created = state.stage === 'confirmed' ? state.createdLocales : eligibleLocales(draft, state.gazetteAvailable);
  const watchStates = derivePolicyWatchStates(draft, created, lanes).map(watch =>
    state.stage === 'confirmed' && state.checksAvailable === false && watch.kind === 'watching'
      ? { ...watch, kind: 'saved-not-watching' as const } : watch);
  const byLanguage = new Map(watchStates.map(watch => [watch.language, watch]));
  return <dl className="policy-setup-summary" aria-label={t.summaryTitle}>
    {state.stage === 'review' && <div><dt>{t.title}</dt><dd>{draft.title}</dd></div>}
    <div><dt>{t.question}</dt><dd>{draft.question}</dd></div>
    {languages.map(locale => {
      const term = locale === 'en' ? draft.termEn : draft.termFr;
      const exclusions = locale === 'en' ? draft.exclusionsEn : draft.exclusionsFr;
      const watch = byLanguage.get(locale);
      return term && <div key={locale}>
        <dt>{t[locale]}</dt>
        <dd>
          <div className="policy-setup-watch-line">
            <span className="policy-setup-term" lang={locale}>{term}</span>
            {watch && <StatusBadge tone={watchStateTone[watch.kind]}>{t.watchStates[watch.kind]}</StatusBadge>}
          </div>
          {exclusions.length > 0 && <p className="policy-setup-exclusions-line muted">
            {t.exclusions}: <span lang={locale}>{exclusions.join(', ')}</span>
          </p>}
        </dd>
      </div>;
    })}
  </dl>;
}
