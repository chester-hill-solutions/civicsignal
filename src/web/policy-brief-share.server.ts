import { textSha256 } from '../corpora/text-store';
import { hansardCitation, hansardPolicy, hansardSpeechIdentity } from '../corpora/hansard';
import { isGazetteCitationForIssue, parseGazetteRecordId } from '../corpora/gazette';
import { isGazetteExtraCitationForIssue, parseGazetteExtraRecordId } from '../corpora/gazette-extra';
import { parseGazetteSupplementRecordId } from '../corpora/gazette-supplement';
import { isExactStatuteSourceId } from '../corpora/provision-lookup';
import { CANADA_GAZETTE, policyFor, STATUTES_CANADA } from '../corpora/policies';
import { attributionFor, truncate, type CorpusPolicy, type Redistribution } from '@chester-hill-solutions/corpus';
import { policyBriefFingerprint, policyBriefSourceKey } from './policy-brief';
import { briefCorrectionReplacementComplete, briefNeedsCorrection } from './policy-brief-corrections.server';
import { allowedPolicyFileMember, createPolicyFiles, PolicyFileError } from './policy-files.server';
import { createWorkspaceAccess, WorkspaceAccessError } from './workspace-access.server';
import type { WorkspaceCapability } from './workspace-role-policy';

type Actor = { workspaceId: string; userId: string };
type RecipientActor = { userId: string };
type Audience = 'internal' | 'external';
type CorrectionState = 'current' | 'correction-needed' | 'superseded';
type ShareOptions = { now?: () => number };
type BriefKey = { fileId: string; briefId: string };
type BriefRow = { id: string; title: string; language: 'en' | 'fr'; snapshotJson: string };
type ShareRow = {
  id: string; workspaceId: string; fileId: string; briefId: string; audience: Audience;
  createdAt: number; expiresAt: number; revokedAt: number | null;
  correctionState: CorrectionState; supersededAt: number | null; version: number;
};
type ShareTarget = Pick<ShareRow, 'id' | 'workspaceId' | 'fileId' | 'briefId' | 'audience'>;
type AccessOutcome = 'view' | 'denied-expired' | 'denied-revoked' | 'denied-unknown';

export type PublishedPolicyBriefShare = { shareId: string; token: string; expiresAt: number };
export type ResolvedPolicyBriefShare = {
  snapshot: Record<string, unknown>; language: 'en' | 'fr'; expiresAt: number; correctionState: CorrectionState;
};
export type PolicyBriefShareMetadata = Omit<ShareRow, 'workspaceId' | 'fileId' | 'briefId'> & {
  reissuedFromShareId: string | null;
};
export type PolicyBriefShareAudience = Audience;
export type PolicyBriefReissueOption = { shareId: string; audience: Audience; createdAt: number; expiresAt: number };

const dayMs = 24 * 60 * 60 * 1000;
const fixedLifetimes = new Set([7, 30]);
const correctionStates: readonly CorrectionState[] = ['current', 'correction-needed', 'superseded'];
const maxShareExcerptChars = 4000;
const redistributions = new Set<Redistribution>(['open', 'cite-only', 'metadata-only']);

function effectiveCorrectionState(atSql: string) {
  // Only the frozen recipient projection can inform an automatic notice.
  // The saved brief can contain references this share never exposed.
  return `CASE
    WHEN share.correction_state <> 'current' OR share.revoked_at IS NOT NULL OR share.expires_at <= ${atSql}
      THEN share.correction_state
    WHEN ${briefNeedsCorrection('share.snapshot_json', 'share.workspace_id', 'share.file_id')}
      THEN 'correction-needed'
    ELSE share.correction_state
  END`;
}

function publishCapability(audience: Audience): WorkspaceCapability {
  return audience === 'external' ? 'workspace.brief.publish.external' : 'workspace.brief.publish.internal';
}

function allowedPublisher(audienceSql: string) {
  return `EXISTS (
    SELECT 1 FROM workspace_member AS member
    WHERE member.workspace_id = ?1 AND member.user_id = ?2
      AND COALESCE((
        SELECT permission.allowed FROM workspace_feature_permission AS permission
        WHERE permission.role_id = member.role_id
          AND (permission.workspace_id = member.workspace_id OR permission.workspace_id IS NULL)
          AND permission.feature_id = CASE ${audienceSql}
            WHEN 'internal' THEN '${publishCapability('internal')}'
            WHEN 'external' THEN '${publishCapability('external')}'
          END
        ORDER BY permission.workspace_id IS NULL LIMIT 1
      ), 0) = 1
  )`;
}

function expectedRecipientAccessFailure(error: unknown) {
  return (error instanceof PolicyFileError && error.code === 'not-found')
    || (error instanceof WorkspaceAccessError && (error.code === 'not-found' || error.code === 'forbidden'));
}

function validReason(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 500;
}

function shareToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

async function tokenHash(token: string): Promise<string> {
  return textSha256(Uint8Array.from(new TextEncoder().encode(token)));
}

/** A URL may leave the workspace only when it is public, uncredentialed https. */
function publicHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase().replace(/\.$/u, '');
    const localSuffixes = ['.example', '.internal', '.invalid', '.local', '.localhost', '.test'];
    const localHost = hostname === 'localhost' || !hostname.includes('.')
      || localSuffixes.some(suffix => hostname.endsWith(suffix));
    const ipLiteral = hostname.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/u.test(hostname);
    return url.protocol === 'https:' && !url.username && !url.password && !localHost && !ipLiteral ? url.href : null;
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function publicText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function publicTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

function publicAnchor(value: unknown): Record<string, unknown> | null {
  const anchor = record(value);
  if (!anchor || typeof anchor['sourceId'] !== 'string') return null;
  const start = anchor['start'];
  const end = anchor['end'];
  if (typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0
    || typeof end !== 'number' || !Number.isSafeInteger(end) || end <= start) return null;
  if (anchor['kind'] === 'statute-section' && typeof anchor['section'] === 'string') {
    return { kind: 'statute-section', sourceId: anchor['sourceId'], section: anchor['section'], start, end };
  }
  if (anchor['kind'] === 'hansard-intervention') {
    return { kind: 'hansard-intervention', sourceId: anchor['sourceId'], start, end };
  }
  if (anchor['kind'] === 'committee-passage' && typeof anchor['position'] === 'number'
    && Number.isSafeInteger(anchor['position']) && anchor['position'] >= 0
    && (anchor['location'] === null || typeof anchor['location'] === 'string')) {
    return { kind: 'committee-passage', sourceId: anchor['sourceId'], position: anchor['position'],
      location: anchor['location'], start, end };
  }
  return null;
}

type ShareRightsSnapshot = {
  corpusId: string | null;
  redistribution: Redistribution | 'unknown';
  attribution: string | null;
  licenceUrl: string | null;
  officialSourceUrl: string;
  conditions: string[];
  asOf: string;
  excerptMaxChars: number;
  notices: string[];
  excerptProvenance?: 'licensed-source-excerpt';
};

function trustedPolicyId(source: Record<string, unknown>): string | null {
  // Resolve only from canonical saved identities. Link validation below is
  // deliberately separate and never grants a corpus policy by domain.
  const sourceKind = source['source'];
  const sourceId = publicText(source['sourceId']);
  const language = source['language'];
  if (!sourceId || (language !== 'en' && language !== 'fr')) return null;

  // The saved-evidence writer persists statutes-canada rows and this exact
  // federal LIMS ID contract. STATUTES_ONTARIO is registered, but there is no
  // trusted Ontario saved-evidence identity path here, so Ontario stays unknown.
  if (sourceKind === 'statute' && isExactStatuteSourceId(sourceId, language)) return STATUTES_CANADA.id;
  if (sourceKind === 'hansard') {
    const identity = hansardSpeechIdentity(sourceId);
    if (!identity || identity.language !== language
      || (source['chamber'] !== undefined && source['chamber'] !== identity.chamber)) return null;
    return hansardPolicy(identity.chamber).id;
  }
  if (sourceKind === 'gazette') {
    const regular = parseGazetteRecordId(sourceId);
    const extra = parseGazetteExtraRecordId(sourceId);
    const supplement = parseGazetteSupplementRecordId(sourceId);
    if (regular?.language === language || extra?.language === language || supplement?.language === language) {
      return CANADA_GAZETTE.id;
    }
  }
  // Committee excerpts have no confirmed redistribution policy. Unknown IDs
  // and unsupported families remain unlicensed rather than inheriting rights
  // from their source label or a saved rights-shaped field.
  return null;
}

function canonicalPolicy(policyId: string | null): CorpusPolicy | null {
  if (!policyId) return null;
  const policy = policyFor(policyId);
  if (!policy || policy.id !== policyId || !publicText(policy.publisher) || !publicText(policy.licence)
    || !publicText(policy.attribution) || !publicHttpsUrl(policy.licenceUrl)
    || !Array.isArray(policy.conditions) || policy.conditions.length === 0
    || !policy.conditions.every(condition => typeof condition === 'string' && condition.trim().length > 0)
    || !redistributions.has(policy.redistribution) || !Number.isSafeInteger(policy.excerptMaxChars)
    || policy.excerptMaxChars < 0 || policy.requireSourceLink !== true
    || typeof policy.allowFullText !== 'boolean') return null;
  return policy;
}

function requiredStatuteNotices(policy: CorpusPolicy) {
  return policy.conditions.filter(condition => /not\s+(?:an?\s+)?official version|due diligence/iu.test(condition));
}

function hasRequiredStatuteNotices(notices: readonly string[]) {
  return notices.some(notice => /not\s+(?:an?\s+)?official version/iu.test(notice))
    && notices.some(notice => /due diligence/iu.test(notice));
}

function permitsInternalExcerpt(policy: CorpusPolicy) {
  // CorpusPolicy has no internal-permission field. An open policy's explicit
  // allowFullText flag is the only structured permission available here;
  // cite-only text stays citation-only for internal shares too.
  return policy.redistribution === 'open' && policy.allowFullText;
}

function isOfficialUrlForSource(source: Record<string, unknown>, policyId: string | null, value: string): boolean {
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password) return false;

  switch (source['source']) {
    case 'statute': {
      if (url.origin === 'https://laws-lois.justice.gc.ca' && (!policyId || policyId === STATUTES_CANADA.id)) {
        const language = source['language'];
        const match = typeof source['sourceId'] === 'string'
          ? /^(acts|regulations)-(en|fr)-\d+$/u.exec(source['sourceId']) : null;
        if (match && match[2] !== language) return false;
        const documentKind = match?.[1];
        if (language === 'en') return url.pathname.startsWith(documentKind === 'regulations'
          ? '/eng/regulations/' : '/eng/acts/') || (!documentKind && url.pathname.startsWith('/eng/regulations/'));
        if (language === 'fr') return url.pathname.startsWith(documentKind === 'regulations'
          ? '/fr/reglements/' : '/fr/lois/') || (!documentKind && url.pathname.startsWith('/fr/reglements/'));
        return false;
      }
      return !policyId
        && url.hostname === 'www.ontario.ca' && url.pathname.startsWith('/laws/');
    }
    case 'hansard': {
      const identity = typeof source['sourceId'] === 'string' ? hansardSpeechIdentity(source['sourceId']) : undefined;
      if (identity) return Boolean(hansardCitation(value, identity.chamber));
      return ['ourcommons.ca', 'www.ourcommons.ca', 'sencanada.ca', 'www.sencanada.ca'].includes(url.hostname);
    }
    case 'gazette': {
      const sourceId = typeof source['sourceId'] === 'string' ? source['sourceId'] : '';
      const language = source['language'];
      const regular = parseGazetteRecordId(sourceId);
      const extra = parseGazetteExtraRecordId(sourceId);
      const supplement = parseGazetteSupplementRecordId(sourceId);
      if (regular) return regular.language === language && isGazetteCitationForIssue(value, regular);
      if (extra) return extra.language === language && isGazetteExtraCitationForIssue(value, extra);
      if (supplement) {
        const languageCode = supplement.language === 'en' ? 'eng' : 'fra';
        return supplement.language === language && url.origin === 'https://gazette.gc.ca'
          && url.pathname.startsWith(`/rp-pr/p2/${supplement.issueDate.slice(0, 4)}/${supplement.issueDate}/`)
          && url.pathname.endsWith(`-${languageCode}.html`);
      }
      return url.hostname === 'gazette.gc.ca' || url.hostname === 'www.gazette.gc.ca';
    }
    case 'committee':
      return ['ourcommons.ca', 'www.ourcommons.ca', 'sencanada.ca', 'www.sencanada.ca',
        'parl.ca', 'www.parl.ca', 'lop.parl.ca'].includes(url.hostname);
    default:
      return false;
  }
}

function officialSourceUrl(source: Record<string, unknown>, policyId: string | null): string | null {
  for (const field of ['officialUrl', 'sourceUrl'] as const) {
    const candidate = publicHttpsUrl(source[field]);
    if (candidate && isOfficialUrlForSource(source, policyId, candidate)) return candidate;
  }
  return null;
}

function sourceAnchors(source: Record<string, unknown>, sourceId: string) {
  if (!Array.isArray(source['anchors'])) return [];
  return source['anchors'].flatMap(anchorValue => {
    const anchor = record(anchorValue);
    if (!anchor || anchor['sourceId'] !== sourceId) return [];
    const projected = publicAnchor(anchor);
    if (!projected) return [];
    if (projected['kind'] === 'statute-section'
      && typeof source['section'] === 'string' && projected['section'] !== source['section']) return [];
    return [projected];
  });
}

/** Preserve an original span only when it exactly describes the unchanged excerpt. */
function exactExcerptAnchors(source: Record<string, unknown>, sourceId: string, excerpt: string) {
  const anchors = sourceAnchors(source, sourceId);
  if (anchors.length !== 1) return [];
  const anchor = anchors[0];
  if (!anchor || typeof anchor['start'] !== 'number' || typeof anchor['end'] !== 'number'
    || anchor['end'] - anchor['start'] !== excerpt.length) return [];
  if (source['source'] === 'statute' && anchor['kind'] === 'statute-section'
    && typeof source['section'] === 'string' && anchor['section'] === source['section']) return anchors;
  if (source['source'] === 'hansard' && anchor['kind'] === 'hansard-intervention') return anchors;
  return [];
}

function publicSource(source: Record<string, unknown>, audience: Audience, asOf: number) {
  const sourceKind = source['source'];
  const sourceId = publicText(source['sourceId']);
  const language = source['language'];
  if (!['statute', 'committee', 'hansard', 'gazette'].includes(sourceKind as string)
    || !sourceId || (language !== 'en' && language !== 'fr')) return null;

  const policyId = trustedPolicyId(source);
  const policy = canonicalPolicy(policyId);
  const officialUrl = officialSourceUrl(source, policy?.id ?? null);
  if (!officialUrl) return null;
  const excerptMaxChars = policy ? Math.min(policy.excerptMaxChars, maxShareExcerptChars) : 0;
  const policyNotices = policy ? requiredStatuteNotices(policy) : [];
  const externalTextAllowed = audience === 'external' && sourceKind === 'statute'
    && policy?.id === STATUTES_CANADA.id && policy.redistribution === 'open'
    && policy.allowFullText && excerptMaxChars > 0 && hasRequiredStatuteNotices(policyNotices);
  const internalTextAllowed = audience === 'internal' && policy !== null
    && permitsInternalExcerpt(policy) && excerptMaxChars > 0;
  const citation = publicText(source['citation']);
  const rawExcerpt = publicText(source['excerpt']);
  const anchors = (externalTextAllowed || internalTextAllowed) && citation && rawExcerpt
    && rawExcerpt.length <= excerptMaxChars
    ? exactExcerptAnchors(source, sourceId, rawExcerpt) : [];
  const excerpt = anchors.length === 1 ? rawExcerpt : null;
  const canonicalAttribution = policy ? attributionFor(policy) : null;
  const rightsSnapshot: ShareRightsSnapshot = {
    corpusId: policy?.id ?? null,
    redistribution: policy?.redistribution ?? 'unknown',
    attribution: canonicalAttribution,
    licenceUrl: policy ? publicHttpsUrl(policy.licenceUrl) : null,
    officialSourceUrl: officialUrl,
    conditions: policy ? [...policy.conditions] : [],
    asOf: new Date(asOf).toISOString(),
    excerptMaxChars,
    notices: policyNotices,
    ...(excerpt ? { excerptProvenance: 'licensed-source-excerpt' as const } : {}),
  };
  const picked: Record<string, unknown> = { source: sourceKind, sourceId, language, officialUrl, sourceUrl: officialUrl,
    rightsSnapshot };
  for (const field of ['revisionId', 'revisionBasis', 'citation',
    'observedAt', 'act', 'section', 'title', 'sourceDate', 'kind'] as const) {
    const value = publicText(source[field]);
    if (value) picked[field] = value;
  }
  if (canonicalAttribution) picked['attribution'] = canonicalAttribution;
  if (excerpt) picked['excerpt'] = excerpt;
  if (excerpt) picked['anchors'] = anchors;
  const gazette = record(source['gazette']);
  if (gazette && (gazette['part'] === 'I' || gazette['part'] === 'II')
    && ['added', 'corrected', 'removed'].includes(gazette['kind'] as string)) {
    const publicationDate = publicText(gazette['publicationDate']);
    const observedAt = publicText(gazette['observedAt']);
    if (publicationDate && observedAt) picked['gazette'] = {
      part: gazette['part'], kind: gazette['kind'], publicationDate, observedAt,
    };
  }
  const sourceEvent = record(source['sourceEvent']);
  if (sourceEvent && typeof sourceEvent['position'] === 'number' && Number.isSafeInteger(sourceEvent['position'])
    && sourceEvent['position'] > 0 && typeof sourceEvent['nativeId'] === 'string'
    && sourceEvent['nativeId'].length > 0 && typeof sourceEvent['metadataFingerprint'] === 'string'
    && /^[a-f0-9]{64}$/u.test(sourceEvent['metadataFingerprint'])
    && ['added', 'corrected', 'removed'].includes(sourceEvent['eventKind'] as string)) {
    picked['sourceEvent'] = {
      position: sourceEvent['position'], nativeId: sourceEvent['nativeId'],
      metadataFingerprint: sourceEvent['metadataFingerprint'], eventKind: sourceEvent['eventKind'],
    };
  }
  return picked;
}

function selectedNotes(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap(entry => {
    const note = record(record(entry)?.['note']);
    const body = publicText(note?.['body']);
    if (!note || !body) return [];
    return [{
      body,
      author: publicText(note['author']),
      citation: publicText(note['citation']),
      sourceUrl: publicHttpsUrl(note['sourceUrl']),
      provenance: 'note-derived' as const,
    }];
  });
}

function publicProvisionChecks(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap(entry => {
    const check = record(entry);
    const watch = record(check?.['watch']);
    const citation = publicText(watch?.['citation']);
    const sourceIdentity = {
      source: 'statute', sourceId: watch?.['sourceId'], language: watch?.['language'],
      officialUrl: watch?.['sourceUrl'], sourceUrl: watch?.['sourceUrl'],
    };
    const sourceUrl = officialSourceUrl(sourceIdentity, trustedPolicyId(sourceIdentity));
    if (!citation || !sourceUrl) return [];
    const output: Record<string, unknown> = { provenance: 'sourced', citation, sourceUrl };
    if (watch?.['language'] === 'en' || watch?.['language'] === 'fr') output['language'] = watch['language'];
    const lastCheck = record(watch?.['lastCheck']);
    const coverage = record(lastCheck?.['coverage']);
    const sourceAsOf = publicTimestamp(coverage?.['asOf']);
    const checkedAt = publicTimestamp(lastCheck?.['checkedAt']);
    if (sourceAsOf) output['sourceAsOf'] = sourceAsOf;
    if (checkedAt) output['checkedAt'] = checkedAt;
    return [output];
  });
}

function hasNoteText(text: string, notes: readonly { body: string }[]) {
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
  const candidate = normalize(text);
  return notes.some(({ body }) => {
    const noteText = normalize(body);
    return candidate === noteText || (candidate.length >= 4 && noteText.includes(candidate))
      || (noteText.length >= 4 && candidate.includes(noteText));
  });
}

function publicSkeleton(value: unknown, references: readonly Record<string, unknown>[], notes: readonly { body: string }[],
  audience: Audience, language: 'en' | 'fr') {
  // SavedPolicyBriefSnapshot v2 has no trusted review/authorship marker. A
  // sourceKey proves association, not that the bullet is reviewed user text.
  if (audience === 'external') return { sections: [] };
  const skeleton = record(value);
  if (!Array.isArray(skeleton?.['sections'])) return { sections: [] };
  const provenance = notes.length > 0 ? 'mixed' as const : 'sourced' as const;
  const numberBySourceKey = new Map<string, number>();
  for (const reference of references) {
    const source = record(reference['source']);
    const rights = record(source?.['rightsSnapshot']);
    const redistribution = rights?.['redistribution'];
    const excerptMaxChars = rights?.['excerptMaxChars'];
    const textAllowed = redistribution === 'open';
    if (!source || typeof source['sourceId'] !== 'string'
      || (source['language'] !== 'en' && source['language'] !== 'fr')
      || typeof reference['number'] !== 'number' || !textAllowed
      || typeof excerptMaxChars !== 'number' || !Number.isSafeInteger(excerptMaxChars) || excerptMaxChars < 1) continue;
    const key = policyBriefSourceKey(source as { sourceId: string; language: 'en' | 'fr' });
    numberBySourceKey.set(key, reference['number']);
  }
  const sections = skeleton['sections'].flatMap(sectionValue => {
    const section = record(sectionValue);
    if (!Array.isArray(section?.['bullets'])) return [];
    const bullets = section['bullets'].flatMap(bulletValue => {
      const bullet = record(bulletValue);
      const text = publicText(bullet?.['text']);
      const sourceKey = publicText(bullet?.['sourceKey']);
      const number = sourceKey ? numberBySourceKey.get(sourceKey) : undefined;
      if (!text || number === undefined || bullet?.['reference'] !== number || hasNoteText(text, notes)) return [];
      const source = record(references.find(reference => reference['number'] === number)?.['source']);
      const rights = record(source?.['rightsSnapshot']);
      const excerptMaxChars = rights?.['excerptMaxChars'];
      if (typeof excerptMaxChars !== 'number' || !Number.isSafeInteger(excerptMaxChars) || excerptMaxChars < 1) return [];
      const boundedText = truncate(text, excerptMaxChars);
      return boundedText && !hasNoteText(boundedText, notes)
        ? [{ text: boundedText, reference: number, provenance }]
        : [];
    });
    if (!bullets.length) return [];
    return [{ heading: language === 'fr' ? 'Sources citées' : 'Cited sources', provenance, bullets }];
  });
  return { sections };
}

/** Null out any non-public URL, at any depth, so no nested field can leak one. */
function sanitizeUrls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeUrls);
  if (!value || typeof value !== 'object') return value;
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    output[key] = key === 'sourceUrl' || key === 'officialUrl' || key === 'officialSourceUrl' || key === 'licenceUrl'
      ? publicHttpsUrl(entry) : sanitizeUrls(entry);
  }
  return output;
}

/**
 * Freeze the recipient-facing part of an immutable saved brief.
 *
 * Project only audience-safe fields from the immutable snapshot. The saved
 * plain text is intentionally never read: it mixes notes, skeleton and sources.
 */
function sanitizeSnapshot(brief: BriefRow, audience: Audience, asOf: number) {
  const stored = JSON.parse(brief.snapshotJson) as {
    references?: unknown; provisionChecks?: unknown; skeleton?: unknown;
    notes?: unknown;
  };
  const entries = Array.isArray(stored.references) ? stored.references : [];
  const references = entries.flatMap((entry: unknown) => {
    const reference = record(entry);
    const source = record(reference?.['source']);
    const number = reference?.['number'];
    if (!source || typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) return [];
    const picked = publicSource(source, audience, asOf);
    if (!picked || (!picked['officialUrl'] && !picked['sourceUrl']) || (!picked['citation'] && !picked['title'])) return [];
    return [{ number, provenance: 'sourced' as const, source: picked }];
  });
  const notes = selectedNotes(stored.notes);
  const snapshot: Record<string, unknown> = {
    snapshotVersion: 4,
    title: brief.title,
    language: brief.language,
    asOf: new Date(asOf).toISOString(),
    references,
    provisionChecks: publicProvisionChecks(stored.provisionChecks),
    skeleton: publicSkeleton(stored.skeleton, references, notes, audience, brief.language),
  };
  if (audience === 'internal') snapshot['notes'] = notes;
  return sanitizeUrls(snapshot) as Record<string, unknown>;
}

function parseSnapshot(snapshotJson: string): Record<string, unknown> {
  const snapshot = JSON.parse(snapshotJson) as unknown;
  return snapshot && typeof snapshot === 'object' ? snapshot as Record<string, unknown> : {};
}

const directPredecessor = `FROM policy_brief_revision AS revision
  JOIN policy_file_saved_brief AS child
    ON child.workspace_id = revision.workspace_id AND child.file_id = revision.file_id AND child.id = revision.child_brief_id
  JOIN policy_brief_share AS original
    ON original.workspace_id = revision.workspace_id AND original.file_id = revision.file_id
    AND original.brief_id = revision.parent_brief_id
  WHERE child.workspace_id = ?1 AND child.file_id = ?3 AND child.id = ?4
    AND revision.parent_brief_id <> child.id`;

// Materialize authorized candidates before comparing the two frozen JSON
// projections so D1 does not flatten the full check into one deep expression.
const replacementCandidates = `WITH candidate AS MATERIALIZED (
  SELECT child.workspace_id, child.file_id, child.id AS brief_id, original.id AS original_id,
    original.audience, original.created_at, original.expires_at, original.snapshot_json AS original_snapshot,
    CASE original.audience WHEN 'internal' THEN ?6 ELSE ?7 END AS replacement_snapshot
  ${directPredecessor}
    AND original.revoked_at IS NULL AND original.expires_at > ?5
    AND child.snapshot_json = ?8 AND (?9 IS NULL OR original.id = ?9)
    AND ${allowedPolicyFileMember('workspace.read')} AND ${allowedPolicyFileMember('workspace.policy.write')}
    AND ${allowedPublisher('original.audience')}
    AND NOT EXISTS (SELECT 1 FROM policy_brief_share AS successor
      WHERE successor.workspace_id = original.workspace_id AND successor.file_id = original.file_id
        AND successor.reissued_from_share_id = original.id)
    AND NOT ${briefNeedsCorrection('child.snapshot_json', 'child.workspace_id', 'child.file_id')}
)`;

const completeReplacement = briefCorrectionReplacementComplete(
  'candidate.original_snapshot', 'candidate.replacement_snapshot', 'candidate.workspace_id', 'candidate.file_id');

export function createPolicyBriefShares(database: D1Database, options: ShareOptions = {}) {
  const access = createWorkspaceAccess(database);
  const files = createPolicyFiles(database);
  const now = () => options.now?.() ?? Date.now();

  async function briefRow(workspaceId: string, fileId: string, briefId: string): Promise<BriefRow> {
    const brief = await database.prepare(`SELECT id, title, language, snapshot_json AS snapshotJson
      FROM policy_file_saved_brief WHERE workspace_id = ? AND file_id = ? AND id = ?`)
      .bind(workspaceId, fileId, briefId).first<BriefRow>();
    if (!brief) throw new PolicyFileError('not-found');
    return brief;
  }

  async function shareRow(workspaceId: string, shareId: string): Promise<ShareRow> {
    const row = await database.prepare(`SELECT id, workspace_id AS workspaceId, file_id AS fileId, brief_id AS briefId,
        audience, created_at AS createdAt, expires_at AS expiresAt, revoked_at AS revokedAt,
        correction_state AS correctionState, superseded_at AS supersededAt, version
      FROM policy_brief_share WHERE workspace_id = ? AND id = ?`)
      .bind(workspaceId, shareId).first<ShareRow>();
    if (!row) throw new PolicyFileError('not-found');
    return row;
  }

  function publicationAudit(actor: Actor, key: BriefKey, shareId: string, reason: string, at: number) {
    return database.prepare(`INSERT INTO policy_brief_share_audit(
        id, workspace_id, file_id, brief_id, share_id, actor_user_id, action, reason, created_at)
      SELECT ?, ?, ?, ?, ?, ?, 'share.published', ?, ? WHERE changes() = 1`)
      .bind(crypto.randomUUID(), actor.workspaceId, key.fileId, key.briefId, shareId, actor.userId, reason, at);
  }

  async function publish(actor: Actor, input: { fileId: string; briefId: string; audience: Audience; lifetimeDays: number }) {
    if (!fixedLifetimes.has(input.lifetimeDays) || !['internal', 'external'].includes(input.audience)) {
      throw new PolicyFileError('invalid');
    }
    // Server-checked capability, never a hard-coded owner/admin role test.
    await access.requireCapability(actor, publishCapability(input.audience));
    const brief = await briefRow(actor.workspaceId, input.fileId, input.briefId);
    const token = shareToken();
    const shareId = crypto.randomUUID();
    const at = now();
    const expiresAt = at + input.lifetimeDays * dayMs;
    // The share and its audit row land together; an audit failure aborts the
    // batch and no share exists, rather than publishing unlogged.
    const [insert] = await database.batch([
      database.prepare(`INSERT INTO policy_brief_share(workspace_id, file_id, brief_id, id, token_hash, audience,
          created_by, created_at, expires_at, snapshot_json)
        SELECT brief.workspace_id, brief.file_id, brief.id, ?6, ?7, ?5, ?2, ?8, ?9, ?10
        FROM policy_file_saved_brief AS brief
        WHERE brief.workspace_id = ?1 AND brief.file_id = ?3 AND brief.id = ?4
          AND brief.snapshot_json = ?11 AND ${allowedPolicyFileMember('workspace.read')} AND ${allowedPublisher('?5')}
          AND NOT ${briefNeedsCorrection('brief.snapshot_json', 'brief.workspace_id', 'brief.file_id')}`)
        .bind(actor.workspaceId, actor.userId, input.fileId, input.briefId, input.audience, shareId,
          await tokenHash(token), at, expiresAt, JSON.stringify(sanitizeSnapshot(brief, input.audience, at)),
          brief.snapshotJson),
      publicationAudit(actor, input, shareId, `Published ${input.audience} brief link`, at),
    ]);
    if (insert?.meta.changes !== 1) {
      await access.requireCapability(actor, publishCapability(input.audience));
      throw new PolicyFileError('already-submitted');
    }
    return { shareId, token, expiresAt };
  }

  function reissueBindings(actor: Actor, key: BriefKey, brief: BriefRow, at: number) {
    return [actor.workspaceId, actor.userId, key.fileId, key.briefId, at,
      JSON.stringify(sanitizeSnapshot(brief, 'internal', at)),
      JSON.stringify(sanitizeSnapshot(brief, 'external', at)), brief.snapshotJson] as const;
  }

  async function listReissueOptions(actor: Actor, input: BriefKey): Promise<PolicyBriefReissueOption[]> {
    const { workspace } = await files.readFile({ ...actor, fileId: input.fileId });
    if (!workspace.canWritePolicy) return [];
    const child = await briefRow(actor.workspaceId, input.fileId, input.briefId);
    const { results } = await database.prepare(`${replacementCandidates}
      SELECT original_id AS shareId, audience, created_at AS createdAt, expires_at AS expiresAt
      FROM candidate WHERE ${completeReplacement}
      ORDER BY created_at DESC, original_id`)
      .bind(...reissueBindings(actor, input, child, now()), null).all<PolicyBriefReissueOption>();
    return results;
  }

  async function reissue(actor: Actor, input: BriefKey & {
    originalShareId: string; lifetimeDays: number; reviewReason: string;
  }): Promise<PublishedPolicyBriefShare> {
    if (!fixedLifetimes.has(input.lifetimeDays) || !validReason(input.reviewReason) || !input.originalShareId) {
      throw new PolicyFileError('invalid');
    }
    await files.requireLookupAccess({ ...actor, fileId: input.fileId });
    const brief = await briefRow(actor.workspaceId, input.fileId, input.briefId);
    const original = await database.prepare(`SELECT original.audience ${directPredecessor} AND original.id = ?5
        AND ${allowedPolicyFileMember('workspace.read')} AND ${allowedPolicyFileMember('workspace.policy.write')}`)
      .bind(actor.workspaceId, actor.userId, input.fileId, input.briefId, input.originalShareId).first<{ audience: Audience }>();
    if (!original) throw new PolicyFileError('not-found');
    await access.requireCapability(actor, publishCapability(original.audience));
    const token = shareToken();
    const hash = await tokenHash(token);
    const shareId = crypto.randomUUID();
    const at = now();
    const expiresAt = at + input.lifetimeDays * dayMs;
    const reason = input.reviewReason.trim();
    const scope = [actor.workspaceId, actor.userId, input.fileId, input.briefId, input.originalShareId, at] as const;
    // The guarded insert and both audits hold the same D1 write transaction as
    // retiring the original. A retry cannot recover the first bearer token.
    const [insert] = await database.batch([
      database.prepare(`${replacementCandidates}
        INSERT INTO policy_brief_share(workspace_id, file_id, brief_id, id, token_hash, audience,
          created_by, created_at, expires_at, snapshot_json, reissued_from_share_id)
        SELECT workspace_id, file_id, brief_id, ?10, ?11, audience, ?2, ?5, ?12, replacement_snapshot, original_id
        FROM candidate WHERE ${completeReplacement}`)
        .bind(...reissueBindings(actor, input, brief, at), input.originalShareId, shareId, hash, expiresAt),
      publicationAudit(actor, input, shareId, reason, at),
      database.prepare(`UPDATE policy_brief_share AS original
        SET correction_state = 'superseded', superseded_at = ?6, version = version + 1
        WHERE original.workspace_id = ?1 AND original.file_id = ?3 AND original.id = ?5 AND changes() = 1
          AND original.brief_id = (SELECT revision.parent_brief_id FROM policy_brief_revision AS revision
            WHERE revision.workspace_id = ?1 AND revision.file_id = ?3 AND revision.child_brief_id = ?4)`)
        .bind(...scope),
      database.prepare(`INSERT INTO policy_brief_share_audit(
          id, workspace_id, file_id, brief_id, share_id, actor_user_id, action, reason, created_at)
        SELECT ?7, ?1, ?3, revision.parent_brief_id, ?5, ?2, 'correction.changed', ?8, ?6
        FROM policy_brief_revision AS revision
        WHERE revision.workspace_id = ?1 AND revision.file_id = ?3 AND revision.child_brief_id = ?4
          AND changes() = 1`)
        .bind(...scope, crypto.randomUUID(), reason),
    ]);
    if (insert?.meta.changes !== 1) {
      await files.requireLookupAccess({ ...actor, fileId: input.fileId });
      await access.requireCapability(actor, publishCapability(original.audience));
      throw new PolicyFileError('already-submitted');
    }
    return { shareId, token, expiresAt };
  }

  async function recordAccess(row: ShareRow | null, at: number, outcome: AccessOutcome) {
    await database.prepare(`INSERT INTO policy_brief_share_access(
        workspace_id, file_id, brief_id, share_id, accessed_at, outcome) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(row?.workspaceId ?? null, row?.fileId ?? null, row?.briefId ?? null, row?.id ?? null, at, outcome)
      .run();
  }

  async function recordInternalAccess(
    target: ShareTarget, userId: string, at: number, outcome: Exclude<AccessOutcome, 'denied-unknown'>,
  ) {
    if (target.audience !== 'internal') return false;
    const statusCondition = outcome === 'denied-revoked' ? 'share.revoked_at IS NOT NULL'
      : outcome === 'denied-expired' ? 'share.revoked_at IS NULL AND share.expires_at <= ?6'
        : 'share.revoked_at IS NULL AND share.expires_at > ?6';
    const result = await database.prepare(`INSERT INTO policy_brief_share_access(
        workspace_id, file_id, brief_id, share_id, accessed_at, outcome)
      SELECT share.workspace_id, share.file_id, share.brief_id, share.id, ?6, ?7
      FROM policy_brief_share AS share
      JOIN policy_file AS file ON file.workspace_id = share.workspace_id AND file.id = share.file_id
      WHERE share.workspace_id = ?1 AND share.file_id = ?3 AND share.id = ?4 AND share.brief_id = ?5
        AND share.audience = 'internal' AND ${allowedPolicyFileMember('workspace.read')}
        AND ${statusCondition}`)
      .bind(target.workspaceId, userId, target.fileId, target.id, target.briefId, at, outcome).run();
    return result.meta.changes > 0;
  }

  async function shareTarget(token: string): Promise<ShareTarget | null> {
    return database.prepare(`SELECT id, workspace_id AS workspaceId, file_id AS fileId,
        brief_id AS briefId, audience
      FROM policy_brief_share WHERE token_hash = ?`)
      .bind(await tokenHash(token)).first<ShareTarget>();
  }

  async function shareStatus(token: string, target: ShareTarget, at: number, userId?: string): Promise<ShareRow | null> {
    const hash = await tokenHash(token);
    if (target.audience === 'internal') {
      if (!userId) return null;
      return database.prepare(`SELECT share.id, share.workspace_id AS workspaceId, share.file_id AS fileId,
          share.brief_id AS briefId, share.audience, share.created_at AS createdAt,
          share.expires_at AS expiresAt, share.revoked_at AS revokedAt,
          ${effectiveCorrectionState('?6')} AS correctionState, share.superseded_at AS supersededAt, share.version
        FROM policy_brief_share AS share
        JOIN policy_file AS file ON file.workspace_id = share.workspace_id AND file.id = share.file_id
        WHERE share.workspace_id = ?1 AND share.file_id = ?3 AND share.id = ?4
          AND share.token_hash = ?5 AND share.audience = 'internal'
          AND ${allowedPolicyFileMember('workspace.read')}`)
        .bind(target.workspaceId, userId, target.fileId, target.id, hash, at).first<ShareRow>();
    }
    return database.prepare(`SELECT share.id, share.workspace_id AS workspaceId, share.file_id AS fileId,
        share.brief_id AS briefId, share.audience, share.created_at AS createdAt,
        share.expires_at AS expiresAt, share.revoked_at AS revokedAt,
        ${effectiveCorrectionState('?2')} AS correctionState, share.superseded_at AS supersededAt, share.version
      FROM policy_brief_share AS share WHERE share.token_hash = ?1 AND share.audience = 'external'`)
      .bind(hash, at).first<ShareRow>();
  }

  function sameTarget(target: ShareTarget, row: ShareRow) {
    return target.id === row.id && target.workspaceId === row.workspaceId
      && target.fileId === row.fileId && target.briefId === row.briefId && target.audience === row.audience;
  }

  /**
   * A share token is a locator, not internal authorization. Resolve current
   * membership and exact-file access from the stored token scope; callers
   * cannot supply workspace or file ids that broaden that scope.
   */
  async function authorizeInternalTarget(target: ShareTarget, userId: string) {
    if (target.audience !== 'internal') return null;
    try {
      const { workspace } = await files.readFile({
        workspaceId: target.workspaceId, fileId: target.fileId, userId,
      });
      return { workspaceId: workspace.id };
    } catch (error) {
      if (expectedRecipientAccessFailure(error)) return null;
      throw error;
    }
  }

  /** Audience only: no snapshot, status, or workspace/file identifiers. */
  async function classify(token: string): Promise<PolicyBriefShareAudience | null> {
    return (await shareTarget(token))?.audience ?? null;
  }

  /**
   * Server-only route preflight for internal links. The workspace id is
   * returned solely so the route can check its separate workspace.brief gate;
   * no content or share status is exposed here. External links return null.
   */
  async function authorizeInternal(token: string, actor: RecipientActor) {
    const target = await shareTarget(token);
    return target ? authorizeInternalTarget(target, actor.userId) : null;
  }

  async function readActiveSnapshot(token: string, target: ShareTarget, userId: string | undefined, at: number) {
    if (target.audience === 'external') {
      return database.prepare(`SELECT share.snapshot_json AS snapshotJson, share.expires_at AS expiresAt,
          ${effectiveCorrectionState('?2')} AS correctionState
        FROM policy_brief_share AS share
        JOIN policy_file AS file ON file.workspace_id = share.workspace_id AND file.id = share.file_id
        WHERE share.token_hash = ?1 AND share.audience = 'external'
          AND share.revoked_at IS NULL AND share.expires_at > ?2`)
        .bind(await tokenHash(token), at)
        .first<{ snapshotJson: string; expiresAt: number; correctionState: CorrectionState }>();
    }
    if (!userId) return null;
    return database.prepare(`SELECT share.snapshot_json AS snapshotJson, share.expires_at AS expiresAt,
        ${effectiveCorrectionState('?5')} AS correctionState
      FROM policy_brief_share AS share
      JOIN policy_file AS file ON file.workspace_id = share.workspace_id AND file.id = share.file_id
      WHERE share.workspace_id = ?1 AND share.file_id = ?3 AND share.token_hash = ?4
        AND share.audience = 'internal' AND share.revoked_at IS NULL AND share.expires_at > ?5
        AND ${allowedPolicyFileMember('workspace.read')}`)
      // The final membership/role check and snapshot read happen in one D1
      // statement, closing the gap between route preflight and content release.
      .bind(target.workspaceId, userId, target.fileId, await tokenHash(token), at)
      .first<{ snapshotJson: string; expiresAt: number; correctionState: CorrectionState }>();
  }

  async function resolve(token: string, actor?: RecipientActor): Promise<ResolvedPolicyBriefShare | null> {
    const at = now();
    const target = await shareTarget(token);
    if (!target) {
      // An unknown token is the only unauthenticated attempt that is logged as
      // unknown; internal share identity/status is not logged to an outsider.
      await recordAccess(null, at, 'denied-unknown');
      return null;
    }
    if (target.audience === 'internal') {
      if (!actor || !await authorizeInternalTarget(target, actor.userId)) return null;
    }

    const current = await shareStatus(token, target, at, target.audience === 'internal' ? actor?.userId : undefined);
    if (!current) {
      if (target.audience === 'external') await recordAccess(null, at, 'denied-unknown');
      return null;
    }
    if (!sameTarget(target, current)) return null;
    const outcome: AccessOutcome = current.revokedAt !== null ? 'denied-revoked'
      : current.expiresAt <= at ? 'denied-expired' : 'view';
    if (outcome !== 'view') {
      if (target.audience === 'internal') {
        if (!actor) return null;
        await recordInternalAccess(target, actor.userId, at, outcome);
      } else {
        await recordAccess(current, at, outcome);
      }
      return null;
    }

    const resolved = await readActiveSnapshot(token, target,
      target.audience === 'internal' ? actor?.userId : undefined, at);
    if (!resolved) {
      // A concurrent membership loss, revocation, or expiry fails closed.
      // The internal status retry is also authorization-bound; its audit row
      // repeats that predicate so a later membership loss leaves no status log.
      if (target.audience === 'internal') {
        if (!actor) return null;
        const retryAt = now();
        const latest = await shareStatus(token, target, retryAt, actor.userId);
        if (!latest || !sameTarget(target, latest)) return null;
        const latestOutcome: AccessOutcome = latest.revokedAt !== null ? 'denied-revoked'
          : latest.expiresAt <= retryAt ? 'denied-expired' : 'view';
        if (latestOutcome !== 'view') await recordInternalAccess(target, actor.userId, retryAt, latestOutcome);
      } else {
        const retryAt = now();
        const latest = await shareStatus(token, target, retryAt);
        if (!latest) await recordAccess(null, now(), 'denied-unknown');
        else if (sameTarget(target, latest)) {
          const latestOutcome: AccessOutcome = latest.revokedAt !== null ? 'denied-revoked'
            : latest.expiresAt <= retryAt ? 'denied-expired' : 'view';
          if (latestOutcome !== 'view') await recordAccess(latest, retryAt, latestOutcome);
        }
      }
      return null;
    }

    // An access-log write failure is an error, never a silent success. Internal
    // logs recheck membership and exact file access in the INSERT statement.
    if (target.audience === 'internal') {
      if (!actor || !await recordInternalAccess(target, actor.userId, at, 'view')) return null;
    } else {
      await recordAccess(current, at, 'view');
    }
    const snapshot = parseSnapshot(resolved.snapshotJson);
    return {
      snapshot,
      language: snapshot['language'] === 'fr' ? 'fr' : 'en',
      expiresAt: resolved.expiresAt,
      correctionState: resolved.correctionState,
    };
  }

  async function revoke(actor: Actor, shareId: string, reason: string) {
    if (!validReason(reason)) throw new PolicyFileError('invalid');
    const row = await shareRow(actor.workspaceId, shareId);
    await access.requireCapability(actor, publishCapability(row.audience));
    if (row.revokedAt !== null) return true;
    const at = now();
    await database.batch([
      database.prepare(`UPDATE policy_brief_share SET revoked_at = ?, revoked_by = ?, version = version + 1
        WHERE workspace_id = ? AND id = ? AND revoked_at IS NULL`)
        .bind(at, actor.userId, actor.workspaceId, shareId),
      database.prepare(`INSERT INTO policy_brief_share_audit(
          id, workspace_id, file_id, brief_id, share_id, actor_user_id, action, reason, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'share.revoked', ?, ?)`)
        .bind(crypto.randomUUID(), row.workspaceId, row.fileId, row.briefId, shareId,
          actor.userId, reason.trim(), at),
    ]);
    return true;
  }

  async function list(actor: Actor, input: { fileId: string; briefId: string }): Promise<PolicyBriefShareMetadata[]> {
    await access.requireCapability(actor, 'workspace.read');
    await briefRow(actor.workspaceId, input.fileId, input.briefId);
    const { results } = await database.prepare(`SELECT share.id, share.audience, share.created_at AS createdAt,
        share.expires_at AS expiresAt, share.revoked_at AS revokedAt,
        ${effectiveCorrectionState('?4')} AS correctionState, share.superseded_at AS supersededAt,
        share.reissued_from_share_id AS reissuedFromShareId, share.version
      FROM policy_brief_share AS share WHERE share.workspace_id = ?1 AND share.file_id = ?2 AND share.brief_id = ?3
      ORDER BY share.created_at DESC, share.id`)
      .bind(actor.workspaceId, input.fileId, input.briefId, now()).all<PolicyBriefShareMetadata>();
    // Metadata only: never the token or token_hash.
    return results;
  }

  async function createRevision(actor: Actor, input: { fileId: string; briefId: string; reason: string }) {
    if (!validReason(input.reason)) throw new PolicyFileError('invalid');
    await access.requireCapability(actor, 'workspace.policy.write');
    const parent = await database.prepare(`SELECT id, title, language, copy_text AS copyText,
        snapshot_json AS snapshotJson FROM policy_file_saved_brief
      WHERE workspace_id = ? AND file_id = ? AND id = ?`)
      .bind(actor.workspaceId, input.fileId, input.briefId)
      .first<BriefRow & { copyText: string }>();
    if (!parent) throw new PolicyFileError('not-found');
    const author = await database.prepare('SELECT COALESCE(NULLIF(name, \'\'), email) AS name FROM user WHERE id = ?')
      .bind(actor.userId).first<{ name: string }>();
    const at = now();
    const childId = crypto.randomUUID();
    const reason = input.reason.trim();
    // New row, same immutable base: the parent snapshot is copied byte for
    // byte and the parent row is never touched. No facts are merged.
    await database.batch([
      database.prepare(`INSERT INTO policy_file_saved_brief(
          workspace_id, file_id, id, title, language, author_id, author_name, saved_at,
          request_fingerprint, copy_text, snapshot_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(actor.workspaceId, input.fileId, childId, parent.title, parent.language, actor.userId,
          author?.name ?? 'Former user', at, await policyBriefFingerprint(JSON.stringify([parent.id, reason, at])),
          parent.copyText, parent.snapshotJson),
      database.prepare(`INSERT INTO policy_brief_revision(
          parent_brief_id, child_brief_id, workspace_id, file_id, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(parent.id, childId, actor.workspaceId, input.fileId, actor.userId, at),
      database.prepare(`INSERT INTO policy_brief_share_audit(
          id, workspace_id, file_id, brief_id, share_id, actor_user_id, action, reason, created_at)
        VALUES (?, ?, ?, ?, NULL, ?, 'revision.created', ?, ?)`)
        .bind(crypto.randomUUID(), actor.workspaceId, input.fileId, parent.id, actor.userId, reason, at),
    ]);
    return { briefId: childId, parentBriefId: parent.id };
  }

  async function setCorrection(actor: Actor, input: { shareId: string; state: CorrectionState; reason: string }) {
    if (!correctionStates.includes(input.state) || !validReason(input.reason)) {
      throw new PolicyFileError('invalid');
    }
    const row = await shareRow(actor.workspaceId, input.shareId);
    await access.requireCapability(actor, publishCapability(row.audience));
    if (row.correctionState === input.state) {
      return { shareId: input.shareId, state: input.state, changed: false };
    }
    const at = now();
    await database.batch([
      database.prepare(`UPDATE policy_brief_share
        SET correction_state = ?, superseded_at = CASE WHEN ? = 'superseded' THEN ? ELSE superseded_at END,
          version = version + 1
        WHERE workspace_id = ? AND id = ?`)
        .bind(input.state, input.state, at, actor.workspaceId, input.shareId),
      database.prepare(`INSERT INTO policy_brief_share_audit(
          id, workspace_id, file_id, brief_id, share_id, actor_user_id, action, reason, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'correction.changed', ?, ?)`)
        .bind(crypto.randomUUID(), row.workspaceId, row.fileId, row.briefId, input.shareId,
          actor.userId, input.reason.trim(), at),
    ]);
    return { shareId: input.shareId, state: input.state, changed: true };
  }

  /**
   * Read-only correction state for an old link, including an expired one.
   * This does not return the snapshot and writes no access row.
   */
  async function correctionNotice(token: string, actor?: RecipientActor) {
    const target = await shareTarget(token);
    if (!target) return null;
    if (target.audience === 'internal'
      && (!actor || !await authorizeInternalTarget(target, actor.userId))) return null;
    const status = await shareStatus(token, target, now(), target.audience === 'internal' ? actor?.userId : undefined);
    if (!status || !sameTarget(target, status)) return null;
    return {
      correctionState: status.correctionState,
      supersededAt: status.supersededAt,
      expiresAt: status.expiresAt,
      revokedAt: status.revokedAt,
    };
  }

  return { publish, classify, authorizeInternal, resolve, revoke, list, createRevision, setCorrection, correctionNotice,
    listReissueOptions, reissue };
}
