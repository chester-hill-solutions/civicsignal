/**
 * role="status" regions: mounted only when they announce something.
 *
 * A status region that mounts empty on an idle screen adds a landmark to the
 * page with nothing in it. Each site below is pinned either as CONDITIONAL (the
 * region mounts with its message) or KEPT (the region is always present because
 * its content is always meaningful). Async results are conditional too: the
 * fetcher re-renders the same parent with the result, so the region appears in
 * the same render as the text it announces.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const CONDITIONAL: [string, string, string][] = [
  ['policy-gazette-view.tsx terms saved', 'services/home/app/policy-gazette-view.tsx',
    '{!busy && fetcher.data && <p role="status">{t[fetcher.data.state]}</p>}'],
  ['policy-gazette-view.tsx check lane', 'services/home/app/policy-gazette-view.tsx',
    '{result && <p role="status">{t[result.state]}'],
  ['policy-gazette-view.tsx save reference', 'services/home/app/policy-gazette-view.tsx',
    '{!busy && fetcher.data && <p role="status">{t[fetcher.data.state]}</p>}'],
  ['policy-saved-brief.tsx copy', 'services/home/app/routes/policy-saved-brief.tsx',
    '{copied !== null && <p className="policy-brief-save-feedback" role="status">'],
  ['policy-watch.tsx check', 'services/home/app/routes/policy-watch.tsx',
    "{result && <p role={alert ? 'alert' : 'status'}>{t[result.state]}"],
  ['workspace-keys.tsx copy key', 'services/home/app/routes/workspace-keys.tsx',
    '{notice && <span className="muted" role="status">'],
  ['policy-brief.tsx save', 'services/home/app/routes/policy-brief.tsx',
    '<BriefSaveStatus pending={pending} feedback={feedback} />'],
  ['policy-brief.tsx copy', 'services/home/app/routes/policy-brief.tsx',
    '{copyState !== undefined && <p className="policy-brief-save-feedback" role="status">'],
  ['docs.tsx copy sample', 'services/home/app/routes/docs.tsx',
    '{notice && <p data-docs-part="copy-status" role="status">'],
  ['docs.tsx search count', 'services/home/app/routes/docs.tsx',
    '{terms.length > 0 && <p className="sr-only" role="status">'],
  ['policy-file-evidence.tsx follow', 'services/home/app/policy-file-evidence.tsx',
    '{!busy && fetcher.data && <p className="workspace-save-feedback" role="status">'],
  ['workspace-source-records.tsx lookup', 'services/home/app/routes/workspace-source-records.tsx',
    "{state && <p className=\"workspace-record-status\" role={alert ? 'alert' : 'status'}>"],
  ['workspace-source-records.tsx save', 'services/home/app/routes/workspace-source-records.tsx',
    '{error && <p className="workspace-record-status" role="alert">'],
  ['workspace-source-records.tsx copy', 'services/home/app/routes/workspace-source-records.tsx',
    "{copied !== null && <p className=\"workspace-record-status\" role={copied ? 'status' : 'alert'}>"],
  ['workspace-policy-setup.tsx edit busy', 'services/home/app/routes/workspace-policy-setup.tsx',
    '{busy && <span role="status" className="muted">{t.busy}</span>}'],
  ['workspace-policy-setup.tsx autosave', 'services/home/app/routes/workspace-policy-setup.tsx',
    "{statusText && <p className=\"policy-setup-status\" role=\"status\" data-state={status === 'saved' ? 'saved' : 'saving'}>{statusText}</p>}"],
  ['workspace-policy-setup.tsx resume', 'services/home/app/routes/workspace-policy-setup.tsx',
    '!reviewing && (setup.showSaved || setup.saved) && <p className="policy-setup-status" role="status">'],
  ['workspace-statute-lookup.tsx save', 'services/home/app/workspace-statute-lookup.tsx',
    '{status && <p className="workspace-save-feedback" role="status">'],
  ['workspace-statute-lookup.tsx lookup', 'services/home/app/workspace-statute-lookup.tsx',
    '{result && <p role="status">{t[result.state]}'],
  ['workspace-home.tsx panel loading', 'services/home/app/routes/workspace-home.tsx',
    'return <div className="workspace-home-panel-loading" role="status" aria-live="polite">'],
  ['workspace-home.tsx review announcement', 'services/home/app/routes/workspace-home.tsx',
    '{announced && <p className="sr-only" role="status">{t.markedReviewed}</p>}'],
  ['workspace-watchlist.tsx loading', 'services/home/app/routes/workspace-watchlist.tsx',
    '{loading && <p className="workspace-watchlist-loading" role="status">{t.loading}</p>}'],
];

const KEPT: [string, string, string][] = [
  ['workspace-keys.tsx key feedback', 'services/home/app/routes/workspace-keys.tsx',
    'return <p className="workspace-feedback" role="status">{message}</p>;'],
  ['policy-brief.tsx copy readiness', 'services/home/app/routes/policy-brief.tsx',
    '<div id="brief-copy-readiness" className="workspace-notice" role="status">'],
  ['policy-brief.tsx skeleton failure', 'services/home/app/routes/policy-brief.tsx',
    '{failed && <p className="muted" role="status">{t.skeletonFailed}</p>}'],
  ['workspace-members.tsx membership feedback', 'services/home/app/routes/workspace-members.tsx',
    '<p className="workspace-feedback" role="status">'],
  ['workspace-members.tsx invite link', 'services/home/app/routes/workspace-members.tsx',
    '<div className="workspace-invite-link" role="status">'],
];

describe('status regions', () => {
  for (const [name, path, contract] of CONDITIONAL) {
    it(`${name}: mounts only with its message`, () => {
      expect(source(path)).toContain(contract);
    });
  }

  for (const [name, path, contract] of KEPT) {
    it(`${name}: always-content region is kept`, () => {
      expect(source(path)).toContain(contract);
    });
  }

  it('workspace-members.tsx renders its feedback region only when there is a result', () => {
    const members = source('services/home/app/routes/workspace-members.tsx');
    expect(members).toContain('if (!result) return null;');
    expect(members).toMatch(/if \(!result\) return null;\s*return <p className="workspace-feedback" role="status">/);
  });

  it('no changed status site keeps an idle-empty fallback', () => {
    const retired: [string, string][] = [
      ['services/home/app/policy-gazette-view.tsx', "{!busy && fetcher.data && t[fetcher.data.state]}"],
      ['services/home/app/policy-gazette-view.tsx', "{result && t[result.state]}"],
      ['services/home/app/routes/policy-saved-brief.tsx', "{copied === true ? t.copied : copied === false ? t.manual : ''}"],
      ['services/home/app/routes/policy-watch.tsx', "{result && t[result.state]}"],
      ['services/home/app/routes/workspace-keys.tsx', "{notice === 'copied' ? t.copied : notice === 'failed' ? t.copyFailed : ''}"],
      ['services/home/app/routes/policy-brief.tsx', "{pending ? '' : feedback}"],
      ['services/home/app/routes/policy-brief.tsx', "{copyState === true ? t.copied : copyState === false ? t.manual : ''}"],
      ['services/home/app/routes/docs.tsx', "{notice ? t[notice] : ''}"],
      ['services/home/app/policy-file-evidence.tsx', "{!busy && fetcher.data && t[fetcher.data.state]}"],
      ['services/home/app/routes/workspace-source-records.tsx', "{copied === true ? t.copied : copied === false ? t.copyManual : ''}"],
      ['services/home/app/routes/workspace-policy-setup.tsx', "{busy && t.busy}"],
      ['services/home/app/workspace-statute-lookup.tsx', "{result && t[result.state]}"],
      ['services/home/app/routes/workspace-home.tsx', "<p className=\"sr-only\" aria-live=\"polite\">{announced ? t.markedReviewed : ''}</p>"],
      ['services/home/app/routes/workspace-home.tsx', "{announced ? t.markedReviewed : ''}"],
    ];
    for (const [path, expression] of retired) {
      expect(source(path), `${path} ${expression}`).not.toContain(expression);
    }
  });

  it('keeps the daily surfaces free of idle-empty status and alert regions', () => {
    const home = source('services/home/app/routes/workspace-home.tsx');
    const watchlist = source('services/home/app/routes/workspace-watchlist.tsx');
    const digest = source('services/home/app/workspace-digest-preview.tsx');
    expect(home).not.toMatch(/role="status"[^>]*>\s*<\/p>/u);
    expect(watchlist).not.toMatch(/role="status"[^>]*>\s*<\/p>/u);
    expect(digest).not.toContain('role="status"');
    expect(home).toContain('{announced && <p className="sr-only" role="status">{t.markedReviewed}</p>}');
    expect(watchlist).toContain('{loading && <p className="workspace-watchlist-loading" role="status">{t.loading}</p>}');
    expect(watchlist).toContain('{!gazetteAvailable && <div className="workspace-notice" role="status"><p>{t.capabilityUnavailable}</p></div>}');
    expect(home).toContain('role="alert"');
    expect(watchlist).toContain('role="alert"');
    expect(digest).toContain('role="alert"');
    expect(home).not.toContain('<p role="alert"></p>');
    expect(watchlist).not.toContain('<p role="alert"></p>');
    expect(digest).not.toContain('<p role="alert"></p>');
  });
});
