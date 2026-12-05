import type { DenialState, FeatureDecision } from './gates';

const copy = {
  en: {
    feature_unavailable: 'This feature is not available for this workspace.',
    plan_upgrade_required: 'This feature is not included in the current plan.',
    workspace_disabled: 'This workspace is disabled.',
    quota_exhausted: 'This workspace has reached its plan limit.',
  },
  fr: {
    feature_unavailable: 'Cette fonctionnalité n’est pas disponible dans cet espace.',
    plan_upgrade_required: 'Cette fonctionnalité ne fait pas partie du forfait actuel.',
    workspace_disabled: 'Cet espace est désactivé.',
    quota_exhausted: 'Cet espace a atteint la limite de son forfait.',
  },
} as const;

export function FeatureDenied({ decision, title, language }: {
  decision: Extract<FeatureDecision, { allowed: false }> | { denial: DenialState };
  title: string;
  language: keyof typeof copy;
}) {
  return <section className="workspace-surface" aria-labelledby="feature-denied-title">
    <header className="workspace-surface-header"><div>
      <h1 id="feature-denied-title">{title}</h1>
    </div></header>
    <div className="workspace-notice" role="alert"><p>{copy[language][decision.denial]}</p></div>
  </section>;
}
