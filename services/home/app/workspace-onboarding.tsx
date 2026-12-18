import { useId } from 'react';
import { Link } from 'react-router';
import { buttonVariants } from '../components/ui/button';
import { localeHref, type AppLanguage } from './language-path';
import { setupCopy } from './policy-setup-copy';
import { policyCriteriaEditHref, policySetupHref, workspaceMonitoringCopy } from './workspace-copy';

export type WorkspaceOnboardingNoticeKind = 'first-run' | 'no-criteria' | 'no-events' | 'files-empty' | 'briefings-empty';

type Props = {
  kind: WorkspaceOnboardingNoticeKind;
  language: AppLanguage;
  workspaceId: string;
  canWrite: boolean;
  /** First readable file, used for existing per-file monitoring criteria actions. */
  firstFileId?: string;
  /** Optional secondary navigation kept from the surface's existing empty state. */
  secondary?: { href: string; label: string };
};

type NoticeAction = { href: string; label: string };

function noticeCopy(kind: WorkspaceOnboardingNoticeKind, language: AppLanguage) {
  const m = workspaceMonitoringCopy[language];
  if (kind === 'first-run') return { title: m.firstRunTitle, body: m.firstRunBody };
  if (kind === 'no-criteria') return { title: m.noCriteriaTitle, body: m.noCriteriaBody };
  if (kind === 'no-events') return { title: m.noEventsTitle, body: m.noEventsBody };
  if (kind === 'files-empty') return { title: m.filesEmptyTitle, body: m.filesEmptyBody };
  return { title: m.briefingsEmptyTitle, body: m.briefingsEmptyBody };
}

function noticeAction(kind: WorkspaceOnboardingNoticeKind, language: AppLanguage, workspaceId: string,
  firstFileId: string | undefined): NoticeAction | null {
  const m = workspaceMonitoringCopy[language];
  if (kind === 'first-run' || kind === 'briefings-empty') {
    return { href: localeHref(policySetupHref(workspaceId), language), label: setupCopy[language].setupLink };
  }
  if (kind === 'no-criteria' || kind === 'no-events') {
    if (!firstFileId) return { href: localeHref(policySetupHref(workspaceId), language), label: setupCopy[language].setupLink };
    return {
      href: policyCriteriaEditHref(workspaceId, firstFileId, language),
      label: kind === 'no-criteria' ? m.criteriaCta : m.reviewSetupCta,
    };
  }
  // The Files page keeps one primary setup action in its header.
  return null;
}

export function WorkspaceOnboardingNotice({ kind, language, workspaceId, canWrite, firstFileId, secondary }: Props) {
  const id = useId();
  const bodyId = id + '-body';
  const t = workspaceMonitoringCopy[language];
  const { title, body } = noticeCopy(kind, language);
  const action = noticeAction(kind, language, workspaceId, firstFileId);
  return <section className="workspace-onboarding" data-kind={kind} aria-labelledby={id}>
    <h2 id={id}>{title}</h2>
    <p id={bodyId}>{body}</p>
    <div className="workspace-onboarding-boundaries">
      <p className="workspace-onboarding-meta">{t.scopeBody}</p>
      <p className="workspace-onboarding-meta">{t.quietBoundary}</p>
    </div>
    {kind === 'files-empty'
      ? canWrite
        ? <p className="workspace-onboarding-meta">{t.filesWriterHint}</p>
        : <p className="workspace-onboarding-readonly">{t.viewerReadOnly}</p>
      : canWrite && action
        ? <Link to={action.href} data-slot="button" aria-describedby={bodyId}
          className={buttonVariants({ size: 'touch', className: 'workspace-onboarding-action whitespace-normal' })}>{action.label}</Link>
        : <p className="workspace-onboarding-readonly">{t.viewerReadOnly}</p>}
    {secondary && <p className="workspace-onboarding-secondary"><Link to={secondary.href} aria-describedby={bodyId}>{secondary.label}</Link></p>}
  </section>;
}
