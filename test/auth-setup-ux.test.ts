import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { setupCopy } from '../services/home/app/policy-setup-copy';
import { signInCopy, signInSurface } from '../services/home/app/sign-in-copy';

const source = (path: string) => readFileSync(new URL(`../services/home/app/${path}`, import.meta.url), 'utf8');
const appCss = source('app.css');
const setupCss = source('policy-setup.css');

type CopyBlock = Record<string, unknown>;

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return `fn:${value.length}`;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

function copyStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(copyStrings);
  return [];
}

const acceptInvite = await vi.importActual('../services/home/app/routes/accept-invite.tsx') as { copy: { en: CopyBlock; fr: CopyBlock } };
const resetPassword = await vi.importActual('../services/home/app/routes/reset-password.tsx') as { copy: { en: CopyBlock; fr: CopyBlock } };
const workspaces = await vi.importActual('../services/home/app/routes/workspaces.tsx') as { copy: { en: CopyBlock; fr: CopyBlock } };
const workspaceFiles = await vi.importActual('../services/home/app/routes/workspace-files.tsx') as { copy: { en: CopyBlock; fr: CopyBlock } };

const COPY_BLOCKS: [string, { en: CopyBlock; fr: CopyBlock }][] = [
  ['accept-invite', acceptInvite.copy],
  ['reset-password', resetPassword.copy],
  ['workspaces', workspaces.copy],
  ['workspace-files', workspaceFiles.copy],
  ['policy-setup', setupCopy as unknown as { en: CopyBlock; fr: CopyBlock }],
];

describe('auth and setup copy parity', () => {
  it.each(COPY_BLOCKS)('%s keeps EN and FR keys, function arity and non-empty strings in parity', (_name, block) => {
    expect(copyShape(block.fr)).toEqual(copyShape(block.en));
    for (const text of [...copyStrings(block.en), ...copyStrings(block.fr)]) {
      expect(text.trim().length).toBeGreaterThan(0);
    }
  });

  it('keeps auth and setup copy free of all-clear, hosted, legal-effect and fake-data claims', () => {
    const all = JSON.stringify([...COPY_BLOCKS.map(([, block]) => block),
      signInCopy({ french: false, surface: 'workspace', passwordAuth: true, continueTo: '/accept-invite?token=abc' }),
      signInCopy({ french: true, surface: 'workspace', passwordAuth: true, continueTo: '/accept-invite?token=abc' })]);
    expect(all).not.toMatch(/all[- ]clear|legal effect|effet juridique|hosted|hébergé|example|demo|fake|mock|lorem/iu);
  });

  it('explains the continue target in static localized copy without echoing the raw URL', () => {
    const inviteEn = signInCopy({ french: false, surface: 'workspace', passwordAuth: true, continueTo: '/accept-invite?token=secret-token' });
    const inviteFr = signInCopy({ french: true, surface: 'workspace', passwordAuth: true, continueTo: '/accept-invite?token=secret-token' });
    expect(inviteEn.continueNotice).toContain('workspace invitation');
    expect(inviteFr.continueNotice).toContain('invitation');
    expect(inviteEn.continueNotice).not.toContain('secret-token');
    expect(inviteFr.continueNotice).not.toContain('secret-token');
    expect(signInCopy({ french: false, surface: 'workspace', passwordAuth: true, continueTo: '/procurement?intent=watch' }).continueNotice)
      .toContain('watch request');
    expect(signInCopy({ french: false, surface: 'workspace', passwordAuth: true, continueTo: '/workspaces/team' }).continueNotice).toBeNull();
    expect(signInCopy({ french: false, surface: 'workspace', passwordAuth: false }).passwordHeading).toBeNull();
    expect(signInCopy({ french: false, surface: 'workspace', passwordAuth: true }).passwordHeading).toBe('Preview account');
    expect(signInCopy({ french: true, surface: 'workspace', passwordAuth: true }).passwordHeading).toBe('Compte d’aperçu');
  });
});

describe('sign-in recovery and focus', () => {
  const route = source('routes/sign-in.tsx');
  it('focuses one conditional alert region with role=alert and keeps labels/autocomplete', () => {
    expect(route).toContain('const alertRef = useRef<HTMLDivElement>(null);');
    expect(route).toContain('if (!alertKey) return;');
    expect(route).toContain('inner = requestAnimationFrame(() => alertRef.current?.focus());');
    expect(route).toContain('{alerts.length > 0 && <div className="auth-alert" role="alert" tabIndex={-1} ref={alertRef}>');
    expect(route).toContain('autoComplete="username"');
    expect(route).toContain('autoComplete="current-password"');
    expect(route).toContain('aria-labelledby="password-sign-in-heading"');
    expect(route).toContain('{copy.continueNotice && <p className="muted">{copy.continueNotice}</p>}');
  });

  it('keeps the forgot-password recovery link localized', () => {
    expect(route).toContain("localeHref('/reset-password', language)");
    expect(route).toContain('to={localeHref(\'/reset-password\', language)}');
  });
});

describe('accept-invite recovery states', () => {
  const route = source('routes/accept-invite.tsx');
  it('maps unavailable errors separately and focuses action errors', () => {
    expect(route).toContain(": error === 'unavailable' ? t.unavailable");
    expect(route).toContain('return <p className="auth-alert" role="alert" tabIndex={-1} ref={alertRef}>{message}</p>;');
    expect(route).toContain('if (error) alertRef.current?.focus();');
  });

  it('lands post-invite redirects and the open-workspace link on the workspace Feed with locale intact', () => {
    expect(route).not.toContain("import { workspaceHref } from '../workspace-paths';");
    expect(route).toContain("import { workspaceFeedHref } from '../workspace-copy';");
    expect(route).toContain("Location: localeHref(workspaceFeedHref(accepted.workspaceId), language)");
    expect(route).toContain("Location: localeHref(workspaceFeedHref(redeemed.workspaceId), language)");
    expect(route).toContain('to={localeHref(workspaceFeedHref(workspaceId), language)}>{t.openWorkspace}</Link>');
    expect(route).toContain("openWorkspace: 'Open Feed'");
    expect(route).toContain("openWorkspace: 'Ouvrir le fil'");
  });

  it('offers recovery links and localized sign-in continue paths instead of dead ends', () => {
    expect(route).toContain("case 'invalid': return <div className=\"auth-recovery\">");
    expect(route).toContain("case 'expired': return <div className=\"auth-recovery\">");
    expect(route).toContain("case 'unverified': return <div className=\"auth-recovery\">");
    expect(route).toContain("localeHref('/sign-in', language)");
    expect(route).toContain("const signInHref = localeHref(`/sign-in?continue=${encodeURIComponent(invitePath)}`, language);");
    expect(route).toContain('to={signInHref}');
    expect(route).toContain('autoComplete="name"');
    expect(route).toContain('autoComplete="new-password"');
  });
});

describe('reset-password recovery and field errors', () => {
  const route = source('routes/reset-password.tsx');
  it('reports invalid email input and focuses alerts conditionally', () => {
    expect(route).toContain("{ state: 'emailInvalid' }");
    expect(route).toContain('if (alertText) alertRef.current?.focus();');
    expect(route).toContain('{alertText && <p id="reset-error" className="auth-alert" role="alert" tabIndex={-1} ref={alertRef}>{alertText}</p>}');
    expect(route).toContain('{statusText && <p className="auth-status" role="status">{statusText}</p>}');
  });

  it('associates password guidance and errors with the fields and offers recovery links', () => {
    expect(route).toContain('id="reset-password-hint"');
    expect(route).toContain("aria-invalid={state === 'short' || undefined}");
    expect(route).toContain("aria-invalid={state === 'mismatch' || undefined}");
    expect(route).toContain("aria-describedby={`reset-password-hint${state === 'short' ? ' reset-error' : ''}`}");
    expect(route).toContain("const resetStates: ReadonlySet<ResetState> = new Set(['request', 'limited', 'short', 'mismatch']);");
    expect(route).toContain('const showResetForm = loaderData.confirm && resetStates.has(state);');
    expect(route).toContain("state === 'invalid' && <p><Link to={localeHref('/reset-password', language)}>{t.requestAgain}</Link></p>");
    expect(route).toContain('to={localeHref(\'/sign-in\', language)}');
    expect(route).toContain('autoComplete="new-password"');
  });
});

describe('workspaces list hierarchy', () => {
  const route = source('routes/workspaces.tsx');
  it('localizes meta, heading context and accessible list labels', () => {
    expect(route).toContain("metaTitle: 'Workspaces · CivicSignal'");
    expect(route).toContain("metaTitle: 'Espaces de travail · CivicSignal'");
    expect(route).toContain('const language = languageFromParams(new URLSearchParams(location.search));');
    expect(route).toContain('<p>{t.lead}</p>');
    expect(route).toContain('aria-label={t.listLabel}');
    expect(route).toContain('className="workspace-list workspaces-list"');
  });

  it('keeps the single-workspace redirect pointed at the workspace Feed with auth headers', () => {
    expect(route).toContain('if (workspaces.length === 1 && workspace)');
    expect(route).toContain('throw redirect(localeHref(workspaceFeedHref(workspace.id), language), { headers });');
    expect(route).toContain(`<Link to={localeHref(workspaceFeedHref(workspace.id), language)}>{workspace.name}</Link>`);
    expect(route).toContain("lead: 'Choose a workspace to open its Feed.'");
    expect(route).toContain("lead: 'Choisissez un espace de travail pour ouvrir son fil.'");
  });

  it('gives workspace links a touch target and focus outline', () => {
    expect(appCss).toContain('.workspaces-list a { display: inline-flex; align-items: center; min-block-size: 2.75rem;');
    expect(appCss).toContain('.workspaces-list a:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }');
  });
});

describe('workspace files draft and empty hierarchy', () => {
  const route = source('routes/workspace-files.tsx');
  it('mounts discard status only when announcing and offers a reload recovery for failures', () => {
    expect(route).not.toContain('<span role="status" className="workspace-draft-meta">');
    expect(route).toContain("{result && 'discarded' in result && (result.discarded");
    expect(route).toContain('<span className="workspace-draft-feedback" role="status">{t.discarded}</span>');
    expect(route).toContain('<span className="workspace-draft-feedback" role="alert">');
    expect(route).toContain("t.discardFailed}{' '}<Link to={destination} reloadDocument>{t.reload}</Link>");
  });

  it('separates drafts and shared files with headings and keeps existing draft semantics', () => {
    expect(route).toContain('<section className="workspace-files-drafts" aria-labelledby="workspace-drafts-title">');
    expect(route).toContain('<h2 id="workspace-drafts-title">{t.drafts}</h2>');
    expect(route).toContain('<h2 id="workspace-shared-title">{t.sharedFiles}</h2>');
    expect(route).toContain('<ul className="workspace-draft-list">');
    expect(route).toContain('<li className="workspace-draft-strip">');
    expect(route).toContain('value="discard-draft"');
    expect(route).toContain('name="draftId" value={draft.id}');
    expect(route).toContain('onClick={event => { if (!window.confirm(t.discardConfirm)) event.preventDefault(); }}');
  });

  it('keeps the draft strip wrapping on narrow screens without a fixed height', () => {
    expect(appCss).toContain('.workspace-draft-strip { block-size: auto; min-block-size: 96px;');
    expect(appCss).toContain('.workspace-draft-actions { inline-size: 100%; justify-content: flex-start; flex-wrap: wrap; }');
    expect(appCss).toContain('.workspace-draft-feedback { flex-basis: 100%; }');
    expect(appCss).toContain('.workspace-draft-feedback a { display: inline-flex; align-items: center; min-block-size: 2.75rem;');
  });
});

describe('policy setup field errors, autosave states and touch CSS', () => {
  const route = source('routes/workspace-policy-setup.tsx');
  it('summarizes invalid fields with jump links and keeps focus on the alert', () => {
    expect(route).toContain('function issueLabel(t: SetupCopy, issue: SetupIssue)');
    expect(route).toContain('function focusField(id: string)');
    expect(route).toContain('onClick={event => { event.preventDefault(); focusField(issueTargets[issue]); }}');
    expect(route).toContain('<div className="policy-setup-error-summary">');
    expect(route).toContain('{result.error === \'invalid\' && result.issues && result.issues.length > 0 &&');
    expect(route).toContain('if (result) alert.current?.focus();');
  });

  it('marks autosave status for saving vs saved while mounting only with its message', () => {
    expect(route).toContain("data-state={status === 'saved' ? 'saved' : 'saving'}");
    expect(route).toContain('data-state={status === \'saved\' ? \'saved\' : \'saving\'}');
    expect(setupCss).toContain('.policy-setup-status[data-state=\'saving\']');
    expect(setupCss).toContain('.policy-setup-status[data-state=\'saved\']');
  });

  it('keeps error summary and recovery links readable on mobile', () => {
    expect(setupCss).toContain('.policy-setup-status > a {');
    expect(setupCss).toContain('min-block-size: 3rem;');
    expect(setupCss).toContain('overflow-wrap: anywhere;');
    expect(setupCss).toContain('.policy-setup-error-summary a {');
    expect(setupCss).toContain('min-block-size: 2.75rem;');
    expect(setupCss).toContain('border-color: color-mix(in oklab, var(--ui-success-text) 30%, var(--border));');
  });

  it('labels the review summary and keeps auth panel wrapping/touch styles', () => {
    expect(source('policy-setup-summary.tsx')).toContain('aria-label={t.summaryTitle}');
    expect(appCss).toContain('.auth-panel { max-inline-size: 29rem; margin: clamp(2rem, 8vw, 6rem) auto; padding: 1rem; overflow-wrap: anywhere; }');
    expect(appCss).toContain('.auth-panel .auth-alert:focus { outline: 2px solid var(--ring); outline-offset: 2px; }');
    expect(appCss).toContain('.auth-panel form [data-slot=\'button\'] { max-inline-size: 100%; white-space: normal; }');
    expect(appCss).toContain('.auth-panel a { display: inline-flex; align-items: center; min-block-size: 2.75rem;');
  });
});
