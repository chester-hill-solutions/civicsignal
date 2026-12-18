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

export function FeatureDenied({ decision, title, language, level = 'h1' }: {
  decision: Extract<FeatureDecision, { allowed: false }> | { denial: DenialState };
  title: string;
  language: keyof typeof copy;
  /** Nested surfaces (a tab under the file layout) demote the title to h2. */
  level?: 'h1' | 'h2';
}) {
  const Title = level;
  return <section className="workspace-surface" aria-labelledby="feature-denied-title">
    <header className="workspace-surface-header"><div>
      <Title id="feature-denied-title">{title}</Title>
    </div></header>
    <div className="workspace-notice" role="alert"><p>{copy[language][decision.denial]}</p></div>
  </section>;
}
