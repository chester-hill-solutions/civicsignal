import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { briefEditorCopy } from '../services/home/app/brief-editor-copy';
import { policyBriefCopy } from '../services/home/app/policy-brief-copy';
import { savedBriefCopy } from '../services/home/app/saved-brief-copy';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import PolicyBriefShare, { ErrorBoundary as ShareErrorBoundary } from '../services/home/app/routes/policy-brief-share';

const source = (path: string) => readFileSync(new URL(`../services/home/app/${path}`, import.meta.url), 'utf8');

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

describe('briefings UX copy parity', () => {
  it('keeps every brief copy table in EN/FR parity, including new selection and retry strings', () => {
    expect(copyShape(savedBriefCopy.fr)).toEqual(copyShape(savedBriefCopy.en));
    expect(copyShape(policyBriefCopy.fr)).toEqual(copyShape(policyBriefCopy.en));
    expect(copyShape(briefEditorCopy.fr)).toEqual(copyShape(briefEditorCopy.en));
    for (const table of [savedBriefCopy, policyBriefCopy, briefEditorCopy]) {
      const english = copyStrings(table.en);
      const french = copyStrings(table.fr);
      expect(french).toHaveLength(english.length);
      for (const text of [...english, ...french]) expect(text.trim().length).toBeGreaterThan(0);
    }
    expect(savedBriefCopy.en.retry).not.toBe(savedBriefCopy.fr.retry);
    expect(savedBriefCopy.en.deliveryNotice).not.toBe(savedBriefCopy.fr.deliveryNotice);
    expect(savedBriefCopy.en.deliveryNotice).toContain('No email is sent');
    expect(savedBriefCopy.en.deliveryNotice).toContain('not notified');
    expect(savedBriefCopy.fr.deliveryNotice).toContain('Aucun courriel n’est envoyé');
    expect(policyBriefCopy.en.groupSelected(1, 3)).toBe('1 of 3 selected');
    expect(policyBriefCopy.fr.groupSelected(1, 3)).toBe('1 sur 3 sélectionné(s)');
    expect(policyBriefCopy.en.selectionSummary(1, 0, 2)).toContain('1 source');
    expect(policyBriefCopy.fr.selectionSummary(1, 0, 2)).toContain('vérifications');
    expect(briefEditorCopy.en.retry).not.toBe(briefEditorCopy.fr.retry);
  });

  it('keeps the new workspace briefings and recipient route copy in both languages', () => {
    const briefings = source('routes/workspace-briefings.tsx');
    for (const key of ['listLabel', 'savedSnapshot', 'firstPage', 'errorTitle', 'errorBody', 'retry']) {
      expect(briefings.match(new RegExp(`\\b${key}:`, 'g')) ?? [], key).toHaveLength(2);
    }
    expect(briefings).toContain("errorTitle: 'Briefings are temporarily unavailable'");
    expect(briefings).toContain("errorTitle: 'Les notes de breffage sont temporairement indisponibles'");
    const share = source('routes/policy-brief-share.tsx');
    for (const key of ['snapshotEmpty', 'correctionNeededNext', 'retry']) {
      expect(share.match(new RegExp(`\\b${key}:`, 'g')) ?? [], key).toHaveLength(2);
    }
    expect(share).toContain('reference: (number: number) => `Reference ${number}`');
    expect(share).toContain('reference: (number: number) => `Référence ${number}`');
    expect(share).toContain("snapshotEmpty: 'No shared sources, notes or checks are included in this snapshot.'");
    expect(share).toContain("snapshotEmpty: 'Aucune source, note ou vérification partagée n’est incluse dans cet instantané.'");
  });
});

describe('saved brief share manager UX', () => {
  const route = source('routes/policy-saved-brief.tsx');

  it('renders share and correction state as labelled status badges with distinct tones', () => {
    expect(route).toContain('<StatusBadge tone={tone}>{status}</StatusBadge>');
    expect(route).toContain("const tone = share.revokedAt !== null ? 'danger' : share.expiresAt <= now ? 'muted' : 'ok';");
    expect(route).toContain('<StatusBadge tone={correctionTone}>{t.correctionStates[share.correctionState]}</StatusBadge>');
    expect(route).toContain("share.correctionState === 'correction-needed' ? 'warn'");
  });

  it('discloses manual link delivery, labels the issued URL distinctly and focuses the issued region', () => {
    expect(route).toContain('role="region" aria-label={t.issuedLinkLabel}');
    expect(route).toContain('<p className="muted">{t.deliveryNotice}</p>');
    expect(route).toContain('useEffect(() => { containerRef.current?.focus(); }, []);');
    expect(route).toContain('label htmlFor={`${id}-issued-link`}>{t.issuedLinkLabel}</label>');
    expect(route).toContain('{copyResult !== null && <p role="status" className="policy-brief-save-feedback">');
    expect(route).not.toContain("copyResult === null ? ''");
    expect(savedBriefCopy.en.deliveryNotice).not.toMatch(/will receive|has been emailed|sent by email/i);
  });

  it('keeps share boundaries and per-link management behind quiet disclosures', () => {
    // The audience boundary stays in the DOM and still reacts to the audience
    // choice, but it no longer occupies the primary share canvas.
    expect(route).toContain('<details className="policy-brief-disclosure">');
    expect(route).toContain('<summary className="min-h-11">{t.shareBoundary}</summary>');
    expect(route).toContain("t.shareSnapshotInternal : t.shareSnapshotExternal");
    // Correction status and revocation share one disclosure and one reason hint.
    expect(route).toContain('<summary className="min-h-11">{t.manageShare}</summary>');
    expect(route.match(/t\.reasonRequired/g) ?? []).toHaveLength(1);
    expect(route).toContain('window.confirm(t.revokeConfirm)');
    expect(route).toContain('shares.setCorrection');
  });

  it('mounts row feedback only with a message, focuses it and reports failures as alerts', () => {
    expect(route).toContain('const resultMessage = shareRowMessage(t, result);');
    expect(route).toContain('if (resultMessage) resultRef.current?.focus();');
    expect(route).toContain('{resultMessage && <p ref={resultRef} tabIndex={-1} className="policy-brief-save-feedback" role={resultFailed ? \'alert\' : \'status\'}>{resultMessage}</p>}');
    expect(route).toContain("case 'forbidden': return t.manageForbidden;");
    expect(route).toContain('{reissue.state === \'idle\' && result && result.state !== \'reissued\' && <p role="alert" className="policy-brief-save-feedback">{t[result.state]}</p>}');
    expect(route).not.toContain('<p role="alert">{reissue.state === \'idle\'');
  });

  it('preserves revocation confirmation, reasoned correction semantics and capability checks', () => {
    expect(route).toContain('window.confirm(t.revokeConfirm)');
    expect(route).toContain('name="reason" required maxLength={500}');
    expect(route).toContain('shares.setCorrection');
    expect(route).toContain("'workspace.brief.publish.internal'");
    expect(route).toContain("'workspace.brief.publish.external'");
    expect(route).toContain('{ state: \'forbidden\' }');
  });
});

describe('saved brief list and workspace briefings states', () => {
  it('gives both streamed list errors an accessible retry action and labels the lists by heading', () => {
    const list = source('routes/policy-saved-briefs.tsx');
    expect(list).toContain('function ListReadError({ message, retry }: { message: string; retry: string })');
    expect(list).toContain('const busy = revalidator.state !== \'idle\';');
    expect(list).toContain('<div className="workspace-notice" role="alert">');
    expect(list).toContain('onPress={() => revalidator.revalidate()}>{retry}</Button>');
    expect(list).toContain('errorElement={<ListReadError message={t.authoredUnavailable} retry={t.retry} />}');
    expect(list).toContain('errorElement={<ListReadError message={t.snapshotsUnavailable} retry={t.retry} />}');
    expect(list.match(/<Suspense/g) ?? []).toHaveLength(2);
    expect(list.match(/fallback=/g) ?? []).toHaveLength(2);
    expect(list.match(/errorElement=/g) ?? []).toHaveLength(2);
    expect(list).toContain('aria-labelledby="authored-briefs-title"');
    expect(list).toContain('aria-labelledby="saved-snapshots-title"');
    expect(list).toMatch(/Button type="button" size="touch"/);
  });

  it('clarifies workspace briefings rows, recovers an empty page and offers a retry boundary', () => {
    const briefings = source('routes/workspace-briefings.tsx');
    expect(briefings).toContain('<ul className="workspace-editorial-list" aria-label={t.listLabel}>');
    expect(briefings).toContain('<StatusBadge tone="muted">{t.savedSnapshot}</StatusBadge>');
    expect(briefings).toContain('<p className="workspace-editorial-meta muted">{versions.counts(brief.sourceCount, brief.noteCount)}');
    expect(briefings).toContain('action={<Link to={localeHref(workspaceBriefingsHref(workspaceId), language)}>{t.firstPage}</Link>}');
    expect(briefings).toContain('export function ErrorBoundary()');
    expect(briefings).toContain('<h1 id="workspace-briefings-error-title">{t.errorTitle}</h1>');
    expect(briefings).toContain('<Link to={`${location.pathname}${location.search}`}>{t.retry}</Link>');
    expect(briefings).toContain('<WorkspaceEmpty');
    expect(briefings).toContain('<WorkspaceOnboardingNotice kind="briefings-empty" language={language} workspaceId={workspaceId}');
  });
});

describe('prepare brief selection clarity', () => {
  const route = source('routes/policy-brief.tsx');

  it('shows per-group selection counts and an announced selection summary', () => {
    expect(route).toContain('<p className="muted" id="brief-selection-summary" role="status" aria-live="polite">{t.selectionSummary(brief.references.length, brief.notes.length, brief.provisionChecks.length)}</p>');
    expect(route.match(/t\.groupSelected\(/g) ?? []).toHaveLength(4);
    expect(route).toContain('const selectedSourceCount = sources.filter(');
    expect(route).toContain('const selectedGazetteCount = gazette.filter(');
    expect(route).toContain('const selectedCheckCount = checks.filter(');
    expect(route).toContain('const selectedNoteCount = notes.filter(');
    for (const group of ['sources', 'gazette', 'checks', 'notes']) {
      expect(route).toMatch(new RegExp(`<legend>[^<]*(?:\\{[^}]+\\})?[^<]*<span className="muted">\\(\\{t\\.groupSelected\\(selected(?:Source|Gazette|Check|Note)Count,`));
    }
  });

  it('explains why the skeleton and authored entry controls are unavailable, keeping source and gazette readiness distinct', () => {
    expect(route).toContain('{sourceKeys.length === 0 && <p className="muted" id="brief-skeleton-source-hint">{t.skeletonNeedsSource}</p>}');
    expect(route).toContain("aria-describedby={sourceKeys.length === 0 ? 'brief-skeleton-source-hint' : undefined}");
    expect(route).toContain('{document === null && <p className="muted" role="alert">{t.startAuthoredBlocked}</p>}');
    expect(route).toContain("sourceKind === 'empty' ? t.blocked : sourceKind === 'gazette' ? t.selectGazette : t.selectSource");
    expect(route).toContain('name="selection" value={JSON.stringify(selection)}');
    expect(route).toContain('briefEditorDocumentForSave(seed)');
  });

  it('keeps explicit selection controls visible while moving help prose into quiet disclosures', () => {
    expect(route).toContain('<details className="policy-brief-disclosure">');
    expect(route).toContain('<summary className="min-h-11">{t.selectionHelp}</summary>');
    expect(route).toContain('<summary className="min-h-11">{t.skeletonHelp}</summary>');
    expect(route).toContain('<p className="muted">{t.skeletonHint}</p>');
    // Both selected items and the selection checkboxes stay on the primary canvas.
    expect(route).toContain('<label className="policy-brief-choice">');
    expect(route).toContain('<input type="checkbox" checked={checked} onChange={event => onChange(event.currentTarget.checked)} />');
    expect(route).toContain('t.groupSelected(selectedSourceCount, sources.length)');
  });
});

describe('brief editor read retry states', () => {
  const editor = source('brief-editor.tsx');

  it('offers a retry for each failed streamed read without adding another live region', () => {
    expect(editor).toContain('function ReadError({ message, retry }: { message: string; retry: string })');
    expect(editor).toContain('onPress={() => revalidator.revalidate()}>{retry}</Button>');
    expect(editor).toContain('errorElement={<ReadError message={t.railUnavailable} retry={t.retry} />}');
    expect(editor).toContain('errorElement={<ReadError message={t.referencesUnavailable} retry={t.retry} />}');
    expect(editor).toContain('errorElement={<ReadError message={t.versionsUnavailable} retry={t.retry} />}');
    expect(editor.slice(editor.indexOf('function ReadError'), editor.indexOf('function EditorRail')).match(/role="alert"/g) ?? []).toHaveLength(1);
    expect(editor.match(/role="status"/g) ?? []).toHaveLength(1);
    expect(editor.match(/aria-live="polite"/g) ?? []).toHaveLength(1);
    const readError = editor.slice(editor.indexOf('function ReadError'), editor.indexOf('function EditorRail'));
    expect(readError).toContain('<Button type="button" size="touch" variant="outline"');
  });
});

describe('recipient share view legibility and language', () => {
  function renderShare(loaderData: Record<string, unknown>, path = '/brief-share/token?lang=en') {
    return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] },
      createElement(PolicyBriefShare as unknown as (props: { loaderData: Record<string, unknown> }) => ReactElement | null, { loaderData })));
  }

  it('shows visible reference numbers and accessible reference labels on internal bullets', () => {
    const route = source('routes/policy-brief-share.tsx');
    expect(route).toContain('<p><span>[{reference.number}]</span> <strong lang={source.language}>{source.citation ?? source.title}</strong>');
    expect(route.match(/aria-label={t\.reference\(bullet\.reference\)}/g) ?? []).toHaveLength(2);
    const html = renderShare({ view: 'internal', expiresAt: Date.UTC(2027, 0, 1), snapshot: {
      title: 'Shared brief', language: 'fr', references: [{ number: 1, source: { citation: 'Loi sur la santé', language: 'fr' } }],
      provisionChecks: [], sections: [{ heading: 'Contexte', provenance: 'sourced', bullets: [{ text: 'Point', reference: 1, provenance: 'sourced' }] }], notes: [],
    } });
    expect(html).toContain('<span>[1]</span>');
    expect(html).toContain('aria-label="Reference 1"');
    expect(html).toContain('<h1 id="brief-share-title" lang="fr">Shared brief</h1>');
    // The redaction boundary is rendered once at the top, not repeated inside the snapshot.
    expect(html.match(/Only notes selected in this saved brief are included/gu) ?? []).toHaveLength(1);
    expect(html.match(/This is a fixed, view-only snapshot/gu) ?? []).toHaveLength(1);
  });

  it('keeps UI copy in the viewer language instead of the snapshot language', () => {
    const html = renderShare({ view: 'external', expiresAt: Date.UTC(2027, 0, 1), snapshot: {
      title: 'Shared snapshot', language: 'fr', references: [], provisionChecks: [],
    } }, '/brief-share/token?lang=en');
    expect(html).toContain('Only rights-cleared federal statute excerpts may appear below');
    expect(html.match(/Only rights-cleared federal statute excerpts may appear below/gu) ?? []).toHaveLength(1);
    expect(html).not.toContain('lang="fr"><p>Only rights-cleared');
    expect(html).toContain('No shared sources, notes or checks are included in this snapshot.');
  });

  it('renders internal notes and section text tagged in the snapshot language, with an explicit empty state', () => {
    const internal = renderShare({ view: 'internal', expiresAt: Date.UTC(2027, 0, 1), snapshot: {
      title: 'Shared brief', language: 'fr', references: [], provisionChecks: [],
      sections: [{ heading: 'Contexte', provenance: 'mixed', bullets: [{ text: 'Point mixte', reference: 1, provenance: 'mixed' }] }],
      notes: [{ body: 'Note interne' }],
    } });
    expect(internal).toContain('<h3 lang="fr">Contexte</h3>');
    expect(internal).toContain('<ul lang="fr">');
    expect(internal).toContain('<p lang="fr">Note interne</p>');
    expect(internal).not.toContain('No shared sources');
    const empty = renderShare({ view: 'internal', expiresAt: Date.UTC(2027, 0, 1), snapshot: {
      title: 'Empty brief', language: 'en', references: [], provisionChecks: [], sections: [], notes: [],
    } });
    expect(empty).toContain('No shared sources, notes or checks are included in this snapshot.');
  });

  it('shows a next step for correction-needed snapshots and a retry link in the error boundary', () => {
    const correction = renderShare({ view: 'correction-needed', expiresAt: Date.UTC(2027, 0, 1) },
      '/brief-share/token?lang=fr');
    expect(correction).toContain('Demandez à l’expéditeur un lien mis à jour une fois la correction résolue.');
    expect(correction).toContain('Une correction est requise');
    const boundary = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/brief-share/token?lang=en'] },
      createElement(ShareErrorBoundary as unknown as () => ReactElement | null)));
    expect(boundary).toContain('This snapshot is temporarily unavailable');
    expect(boundary).toContain('href="/brief-share/token?lang=en"');
    expect(boundary).toContain('Try again');
  });

  it('keeps recipient fixed-snapshot and external redaction boundaries intact', () => {
    const route = source('routes/policy-brief-share.tsx');
    expect(route).toContain('function externalSnapshotView(snapshot: Record<string, unknown>, fallbackLanguage');
    const externalProjection = route.slice(route.indexOf('function externalSnapshotView'), route.indexOf('function resolvedState'));
    expect(externalProjection).not.toContain("snapshot['skeleton']");
    expect(externalProjection).not.toContain("snapshot['notes']");
    expect(route).toContain('This is a fixed, view-only snapshot. It grants no access beyond its fixed contents.');
    expect(route).not.toContain('private notes');
  });
});
