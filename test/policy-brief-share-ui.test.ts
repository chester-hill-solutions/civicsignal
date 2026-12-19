import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { savedBriefCopy, savedBriefSharePath } from '../services/home/app/saved-brief-copy';

const route = readFileSync(new URL('../services/home/app/routes/policy-saved-brief.tsx', import.meta.url), 'utf8');
const core = readFileSync(new URL('../src/web/policy-brief-share.server.ts', import.meta.url), 'utf8');
const recipientRoute = readFileSync(new URL('../services/home/app/routes/policy-brief-share.tsx', import.meta.url), 'utf8');

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return `fn:${value.length}`;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

describe('saved brief share management UI contract', () => {
  it('keeps the saved-snapshot audience, lifetime, privacy and bilingual controls aligned', () => {
    expect(copyShape(savedBriefCopy.fr)).toEqual(copyShape(savedBriefCopy.en));
    expect(savedBriefCopy.en.shareSnapshotInternal).toContain('only notes explicitly selected');
    expect(savedBriefCopy.en.shareSnapshotInternal).toContain('mixed sections are labeled');
    expect(savedBriefCopy.en.shareSnapshotInternal).toContain('notes are labeled “Note-derived”');
    expect(savedBriefCopy.en.shareSnapshotInternal).toContain('excerpts appear only when the rights snapshot confirms an open policy');
    expect(savedBriefCopy.en.shareSnapshotExternal).toContain('public citations, metadata, and the as-of date');
    expect(savedBriefCopy.en.shareSnapshotExternal).toContain('A federal statute excerpt appears only when the rights snapshot confirms statutes-canada open redistribution');
    expect(savedBriefCopy.en.shareSnapshotExternal).toContain('required notices, and an exact source anchor');
    expect(savedBriefCopy.en.shareSnapshotExternal).toContain('No saved-brief narrative, notes, note-derived bullets');
    expect(savedBriefCopy.fr.shareSnapshotInternal).toContain('notes expressément sélectionnées');
    expect(savedBriefCopy.fr.shareSnapshotInternal).toContain('sections mixtes sont étiquetées');
    expect(savedBriefCopy.fr.shareSnapshotInternal).toContain('les notes « Dérivé de notes »');
    expect(savedBriefCopy.fr.shareSnapshotInternal).toContain('droits confirme une politique de redistribution ouverte');
    expect(savedBriefCopy.fr.shareSnapshotExternal).toContain('partagent les citations et métadonnées publiques');
    expect(savedBriefCopy.fr.shareSnapshotExternal).toContain('Un extrait de loi fédérale paraît uniquement si l’instantané confirme la redistribution ouverte de statutes-canada');
    expect(savedBriefCopy.fr.shareSnapshotExternal).toContain('avis requis et une ancre exacte');
    expect(savedBriefCopy.fr.shareSnapshotExternal).toContain('Aucun texte narratif de la note enregistrée, note, puce dérivée de notes');
    expect(route).toContain('t.shareSnapshotInternal : t.shareSnapshotExternal');
    expect(route).toContain("event.currentTarget.value === 'internal'");
    expect(route).toContain('name="audience"');
    expect(route).toContain('name="lifetimeDays"');
    expect(route).toContain('<option value="7">');
    expect(route).toContain('<option value="30">');
    expect(route).toContain('days === 7 || days === 30');
    // The shared boundary stays available in a disclosure; existing links keep
    // their actions in a per-link management disclosure.
    expect(route).toContain('<summary className="min-h-11">{t.shareBoundary}</summary>');
    expect(route).toContain('<summary className="min-h-11">{t.manageShare}</summary>');
    // Replacement is a secondary workflow, opened automatically when a result arrives.
    expect(route).toContain('<details className="workspace-section policy-brief-disclosure" open={Boolean(result)}>');
    expect(route).toContain('<summary className="min-h-11" id={`${id}-title`}>{t.title}</summary>');
    expect(savedBriefCopy.en.shareBoundary).toBeTruthy();
    expect(savedBriefCopy.fr.shareBoundary).not.toBe(savedBriefCopy.en.shareBoundary);
    expect(savedBriefCopy.en.manageShare).not.toBe(savedBriefCopy.fr.manageShare);
  });

  it('uses the separate M16 path and shows only a just-issued token for copying', () => {
    expect(savedBriefSharePath('opaque_token')).toBe('/brief-share/opaque_token');
    expect(savedBriefSharePath('a/b')).toBe('/brief-share/a%2Fb');
    expect(savedBriefSharePath('opaque_token', 'fr')).toBe('/brief-share/opaque_token?lang=fr');
    expect(route).toContain("publish.data?.state === 'published'");
    expect(route).toContain('savedBriefSharePath(issued.token, briefLanguage)');
    expect(route).toContain("sharesApi.list({ workspaceId: workspace.id, userId }, { fileId: file.id, briefId: brief.id })");
    expect(core).toContain('// Metadata only: never the token or token_hash.');
    expect(route).not.toContain('policyFileShareHref');
    expect(route).not.toContain('token_hash');
  });

  it('keeps management authenticated, capability-checked and limited to safe action results', () => {
    expect(route).toContain("requireFeature(context, 'workspace.brief')");
    expect(route).toContain('workspaceRequest(context.get(appEnv), request, url)');
    expect(route).toContain("'workspace.brief.publish.internal'");
    expect(route).toContain("'workspace.brief.publish.external'");
    expect(route).toContain("'workspace.policy.write'");
    expect(route).toContain("result.set('Cache-Control', 'private, no-store')");
    expect(route).toContain("{ state: 'forbidden' }");
    expect(route).toContain("{ state: 'unavailable' }");
    expect(route).not.toContain('error.message');
  });

  it('surfaces past state, correction status, reasoned revocation and immutable revision limits', () => {
    for (const state of ['current', 'correction-needed', 'superseded']) {
      expect(route).toContain(`'${state}'`);
    }
    expect(route).toContain('share.revokedAt !== null || share.expiresAt <= now');
    expect(route).toContain('name="reason" required maxLength={500}');
    expect(route).toContain('window.confirm(t.revokeConfirm)');
    expect(route).toContain('shares.setCorrection');
    expect(route).toContain('policyBriefHref(workspaceId, file.id)');
    expect(route).toContain('revision=${encodeURIComponent(brief.id)}');
    expect(route).toContain('<Link to={revisionHref}>{t.openRevision}</Link>');
    expect(route).not.toContain('shares.createRevision');
    expect(savedBriefCopy.en.revisionHint).toContain('original brief and its share links stay unchanged');
    expect(savedBriefCopy.fr.revisionHint).toContain('note originale et ses liens de partage restent inchangés');
  });

  it('classifies before authentication and gates internal resolution in the required order', () => {
    expect(savedBriefSharePath('opaque_token')).toBe('/brief-share/opaque_token');
    const classifyAt = recipientRoute.indexOf('await shares.classify(token)');
    const authAt = recipientRoute.indexOf('await workspaceRequest(env, request, url)');
    const authorizeAt = recipientRoute.indexOf('await shares.authorizeInternal(token, { userId: session.user.id })');
    const workspaceAt = recipientRoute.indexOf('await session.access.requireWorkspace({ userId: session.user.id, workspaceId: authorized.workspaceId })');
    const gateAt = recipientRoute.indexOf('const gate = await resolveRuntimeGate(session.database, env, {');
    const featureCheckAt = recipientRoute.indexOf("if (!gate.features['workspace.brief'].allowed)");
    const resolveAt = recipientRoute.indexOf('await shares.resolve(token, { userId: session.user.id })');
    const correctionAt = recipientRoute.indexOf('await shares.correctionNotice(token, { userId: session.user.id })');
    expect([classifyAt, authAt, authorizeAt, workspaceAt, gateAt, featureCheckAt, resolveAt, correctionAt]
      .every(position => position >= 0)).toBe(true);
    expect(classifyAt).toBeLessThan(authAt);
    expect(authAt).toBeLessThan(authorizeAt);
    expect(authorizeAt).toBeLessThan(workspaceAt);
    expect(workspaceAt).toBeLessThan(gateAt);
    expect(gateAt).toBeLessThan(featureCheckAt);
    expect(featureCheckAt).toBeLessThan(resolveAt);
    expect(featureCheckAt).toBeLessThan(correctionAt);
    expect(recipientRoute).toContain('session.database');
    expect(recipientRoute).toContain('role: workspace.role');
    expect(recipientRoute).toContain('canWritePolicy: workspace.canWritePolicy');
    expect(recipientRoute).toContain('canManageMembers: workspace.canManageMembers');
    expect(recipientRoute).not.toContain('workspaceFeatureAllowed');
    const externalBranch = recipientRoute.slice(recipientRoute.indexOf("if (audience === 'external')"), recipientRoute.indexOf('let session;'));
    expect(externalBranch).toContain('await shares.resolve(token)');
    expect(externalBranch).not.toContain('workspaceRequest');
    expect(externalBranch).not.toContain('authorizeInternal');
  });

  it('sets no-store/noindex headers and robots metadata for every recipient response', () => {
    expect(recipientRoute).toContain("'Cache-Control': 'private, no-store'");
    expect(recipientRoute).toContain("'X-Robots-Tag': 'noindex, nofollow'");
    expect(recipientRoute).toContain("{ name: 'robots', content: 'noindex, nofollow' }");
    expect(recipientRoute).toContain('export function headers()');
  });

  it('preserves sign-in redirects and uses audience-neutral fixed-content copy', () => {
    expect(recipientRoute).toContain('function isRedirectResponse(error: unknown)');
    expect(recipientRoute).toContain('[302, 303, 307, 308].includes(error.status)');
    expect(recipientRoute.match(/if \(isRedirectResponse\(error\)\) throw error;/gu)).toHaveLength(2);
    expect(recipientRoute).toContain('This is a fixed, view-only snapshot. It grants no access beyond its fixed contents.');
    expect(recipientRoute).toContain('Il s’agit d’un instantané fixe en lecture seule. Il ne donne aucun accès au-delà de son contenu fixe.');
    expect(recipientRoute).not.toContain('private notes');
    expect(recipientRoute).not.toContain('notes privées');
  });

  it('renders internal provenance separately and limits external output to citation metadata', () => {
    for (const state of ['invalid', 'unavailable', 'not-entitled', 'feature-disabled', 'expired', 'revoked',
      'correction-needed', 'superseded', 'internal', 'external']) {
      expect(recipientRoute).toContain(`'${state}'`);
    }
    expect(recipientRoute).toContain('await shares.correctionNotice(token)');
    expect(recipientRoute).toContain('await shares.correctionNotice(token, { userId: session.user.id })');
    expect(recipientRoute).toContain("note['provenance'] !== 'note-derived'");
    expect(recipientRoute).toContain("bullet['provenance'] !== provenance");
    expect(recipientRoute).toContain('reference.source.excerpt');
    expect(recipientRoute).toContain('excerptReferences.has(reference)');
    expect(recipientRoute).toContain('{t.selectedNotes} · {t.noteDerived}');
    expect(recipientRoute).not.toContain('data<RecipientView>(resolved.snapshot');
    const externalProjection = recipientRoute.slice(recipientRoute.indexOf('function externalSnapshotView'),
      recipientRoute.indexOf('function resolvedState'));
    expect(externalProjection).not.toContain("snapshot['skeleton']");
    expect(externalProjection).not.toContain("snapshot['notes']");
    const externalRenderer = recipientRoute.slice(recipientRoute.indexOf('function ExternalSnapshot'),
      recipientRoute.indexOf('function InternalSnapshot'));
    expect(externalRenderer).not.toContain('snapshot.sections');
    expect(externalRenderer).not.toContain('snapshot.notes');
    expect(externalRenderer).not.toContain('{t.externalBody}');
    expect(externalRenderer).toContain('snapshot.references');
    expect(externalRenderer).toContain('snapshot.provisionChecks');
    const internalRenderer = recipientRoute.slice(recipientRoute.indexOf('function InternalSnapshot'),
      recipientRoute.indexOf('export default function PolicyBriefShare'));
    expect(internalRenderer).not.toContain('{t.internalBody}');
    expect(internalRenderer).toContain('snapshot.sections');
    expect(internalRenderer).toContain('snapshot.notes');
    expect(recipientRoute).not.toContain('data<RecipientView>({ workspaceId:');
    expect(recipientRoute).not.toContain('data<RecipientView>({ fileId:');
    expect(recipientRoute).not.toContain('token_hash');
    expect(recipientRoute).not.toContain('tokenHash');
    expect(recipientRoute).not.toContain('<fetcher.Form');
  });

  it('preserves mixed section provenance and labels it separately from sourced material and notes', () => {
    expect(recipientRoute).toContain("type SectionProvenance = 'sourced' | 'mixed'");
    expect(recipientRoute).toContain("section.provenance === 'sourced'");
    expect(recipientRoute).toContain("section.provenance === 'mixed'");
    expect(recipientRoute).toContain('{t.sourcedMaterial}');
    expect(recipientRoute).toContain('{t.mixedPrepared}');
    expect(recipientRoute).toContain('{t.selectedNotes} · {t.noteDerived}');
    expect(recipientRoute).toContain('Prepared with selected notes and sources');
    expect(recipientRoute).toContain('Préparé avec des notes sélectionnées et des sources');
  });

  it('projects excerpts only after the complete federal open-policy rights and anchor checks', () => {
    const validator = recipientRoute.slice(recipientRoute.indexOf('function rightsExcerpt'),
      recipientRoute.indexOf('function snapshotMetadata'));
    for (const condition of [
      "source['source'] !== 'statute'",
      "rights?.['corpusId'] !== STATUTES_CANADA.id",
      "rights['redistribution'] !== 'open'",
      "rights['excerptProvenance'] !== 'licensed-source-excerpt'",
      'attribution !== canonicalAttribution',
      'licenceUrl !== STATUTES_CANADA.licenceUrl',
      '!officialSourceUrl || officialSourceUrl !== sourceOfficialUrl',
      'excerptMaxChars > 4000',
      'excerpt.length > excerptMaxChars',
      '!notices.some(notice => /not\\s+',
      '!notices.some(notice => /due diligence/',
      'anchors.length !== 1',
      "anchor['kind'] !== 'statute-section'",
      'end - start !== excerpt.length',
    ]) expect(validator).toContain(condition);
    expect(recipientRoute).toContain('excerpt: rightsExcerpt(source)');
    expect(recipientRoute).toContain("entry['provenance'] !== 'sourced'");
    expect(recipientRoute).toContain('attributionFor(STATUTES_CANADA)');
    expect(recipientRoute).not.toContain("excerpt: textField(source['excerpt'])");
    expect(recipientRoute).not.toContain('rightsSnapshot: rights');
    expect(recipientRoute).toContain('{t.permittedExcerpt}</strong>');
    expect(recipientRoute).toContain('source.excerpt.corpusId');
    expect(recipientRoute).toContain('source.excerpt.redistribution');
    expect(recipientRoute).toContain('source.excerpt.excerptProvenance');
    expect(recipientRoute).toContain('source.excerpt.excerptMaxChars');
    expect(recipientRoute).toContain('source.excerpt.conditions.map');
    expect(recipientRoute).toContain('source.excerpt.notices.map');
    expect(recipientRoute).toContain('source.excerpt.licenceUrl');
    expect(recipientRoute).toContain('source.excerpt.officialSourceUrl');
    expect(recipientRoute).toContain('source.excerpt.anchor.section');
  });

  it('fails closed for missing, unknown, cite-only and metadata-only rights and shows the complete permitted citation', () => {
    const validator = recipientRoute.slice(recipientRoute.indexOf('function rightsExcerpt'),
      recipientRoute.indexOf('function snapshotMetadata'));
    for (const rejection of [
      "source['source'] !== 'statute'",
      "rights?.['corpusId'] !== STATUTES_CANADA.id",
      "rights['redistribution'] !== 'open'",
      "rights['excerptProvenance'] !== 'licensed-source-excerpt'",
      'attribution !== canonicalAttribution',
      'licenceUrl !== STATUTES_CANADA.licenceUrl',
      '!officialSourceUrl || officialSourceUrl !== sourceOfficialUrl',
      'excerpt.length > excerptMaxChars',
      String.raw`!notices.some(notice => /not\s+`,
      '!notices.some(notice => /due diligence/',
      'anchors.length !== 1',
      "anchor['kind'] !== 'statute-section'",
      'end - start !== excerpt.length',
    ]) expect(validator).toContain(rejection);

    expect(recipientRoute).toContain("excerpt: rightsExcerpt(source)");
    expect(recipientRoute).toContain('attributionFor(STATUTES_CANADA)');
    expect(recipientRoute).toContain('<blockquote cite={source.excerpt.officialSourceUrl}>');
    expect(recipientRoute).toContain('source.excerpt.attribution');
    expect(recipientRoute).toContain('source.excerpt.licenceUrl');
    expect(recipientRoute).toContain('source.excerpt.officialSourceUrl');
    expect(recipientRoute).toContain('source.excerpt.conditions.map');
    expect(recipientRoute).toContain('source.excerpt.notices.map');
    expect(recipientRoute).toContain('source.excerpt.anchor.section');
    expect(recipientRoute).toContain('source.excerpt.asOf');
    expect(recipientRoute).not.toContain('rightsSnapshot: rights');
  });
});
