import type { PolicySetupDraft } from '../../../src/web/policy-setup';
import { setupCopy, type SetupLanguage } from './policy-setup-copy';

const languages = ['en', 'fr'] as const;

type SummaryState = { stage: 'review'; gazetteAvailable: boolean } | { stage: 'confirmed'; createdLocales: SetupLanguage[] };

function watchHandoff(state: SummaryState, locale: SetupLanguage, exclusions: string[], copy: typeof setupCopy[SetupLanguage]) {
  if (state.stage === 'confirmed') return state.createdLocales.includes(locale) ? copy.addedGazette : copy.retainedGazette;
  if (exclusions.length) return copy.exclusionsGazette;
  return state.gazetteAvailable ? copy.willAddGazette : copy.proposedGazette;
}

export function PolicySetupSummary({ draft, language, state }: { draft: PolicySetupDraft; language: SetupLanguage; state: SummaryState }) {
  const t = setupCopy[language];
  const lanes = {
    en: { term: draft.termEn, exclusions: draft.exclusionsEn },
    fr: { term: draft.termFr, exclusions: draft.exclusionsFr },
  };
  return <dl className="policy-setup-summary">
    {state.stage === 'review' && <div><dt>{t.title}</dt><dd>{draft.title}</dd></div>}
    <div><dt>{t.question}</dt><dd>{draft.question}</dd></div>
    {languages.map(locale => {
      const { term, exclusions } = lanes[locale];
      return term && <div key={locale}>
        <dt>{t[locale]}</dt>
        <dd>
          <span lang={locale}>{term}</span>
          {exclusions.length > 0 && <>
            <p className="muted">{t.exclusions}</p>
            <ul className="policy-setup-exclusions" aria-label={t.exclusions}>
              {exclusions.map((phrase, index) => <li lang={locale} key={index}>{phrase}</li>)}
            </ul>
          </>}
          <p className="muted">{watchHandoff(state, locale, exclusions, t)}</p>
        </dd>
      </div>;
    })}
  </dl>;
}
