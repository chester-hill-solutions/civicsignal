import { data, useLocation } from 'react-router';
import { attributionFor } from '@chester-hill-solutions/corpus';
import { createPolicyBriefShares, type ResolvedPolicyBriefShare } from '../../../../src/web/policy-brief-share.server';
import { STATUTES_CANADA } from '../../../../src/corpora/policies';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { appEnv } from '../env.server';
import { resolveRuntimeGate } from '../gates.server';
import { CivicSignalShell, languageFromParams, useAppLanguage } from '../root';
import { workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-brief-share';

type RecipientView =
  | { view: 'invalid' | 'unavailable' | 'not-entitled' | 'feature-disabled' }
  | { view: 'expired'; expiresAt: number }
  | { view: 'revoked' }
  | { view: 'correction-needed' | 'superseded'; expiresAt: number; supersededAt: number | null }
  | { view: 'internal'; expiresAt: number; snapshot: InternalSnapshotView }
  | { view: 'external'; expiresAt: number; snapshot: ExternalSnapshotView };

type SourceMetadataView = {
  citation?: string; title?: string; language?: 'en' | 'fr'; sourceDate?: string;
  attribution?: string; act?: string; section?: string; kind?: string; url?: string; excerpt?: RightsExcerptView;
};
type RightsExcerptView = {
  text: string; corpusId: string; redistribution: string; excerptProvenance: string; excerptMaxChars: number;
  attribution: string; licenceUrl: string; officialSourceUrl: string;
  conditions: string[]; notices: string[]; asOf: string;
  anchor: { section: string; start: number; end: number };
};
type ReferenceView = { number: number; source: SourceMetadataView };
type ProvisionCheckView = { citation: string; language?: 'en' | 'fr'; sourceAsOf?: string; checkedAt?: string; sourceUrl: string };
type SectionProvenance = 'sourced' | 'mixed';
type InternalSectionView = {
  heading: string; provenance: SectionProvenance;
  bullets: { text: string; reference: number; provenance: SectionProvenance }[];
};
type NoteView = { body: string; citation?: string; sourceUrl?: string };
type SnapshotMetadata = {
  title: string; language: 'en' | 'fr'; asOf?: string;
  references: ReferenceView[]; provisionChecks: ProvisionCheckView[];
};
type InternalSnapshotView = SnapshotMetadata & { sections: InternalSectionView[]; notes: NoteView[] };
type ExternalSnapshotView = SnapshotMetadata;

type CorrectionNotice = {
  correctionState: 'current' | 'correction-needed' | 'superseded';
  supersededAt: number | null;
  expiresAt: number;
  revokedAt: number | null;
};

const copy = {
  en: {
    title: 'Shared saved brief',
    fixed: 'This is a fixed, view-only snapshot. It grants no access beyond its fixed contents.',
    internalBody: 'Only notes selected in this saved brief are included. Source excerpts appear only when the trusted open-policy snapshot permits them; note-derived content is labeled separately.',
    externalBody: 'Only rights-cleared federal statute excerpts may appear below, with their terms. Other sources are shown as citations and metadata only; saved-brief narrative and notes are not shared.',
    asOf: 'Snapshot as of', sourcedMaterial: 'Sourced material', sources: 'Public citations and source metadata',
    reference: (number: number) => `Reference ${number}`, snapshotEmpty: 'No shared sources, notes or checks are included in this snapshot.',
    correctionNeededNext: 'Ask the sender for an updated link once the correction is resolved.', retry: 'Try again',
    selectedNotes: 'Selected notes', noteDerived: 'Note-derived', mixedPrepared: 'Prepared with selected notes and sources',
    provisionChecks: 'Recorded source checks',
    sourceAsOf: 'Source as of', checkedAt: 'Checked', openSource: 'Open source', sourceDate: 'Source date',
    permittedExcerpt: 'Rights-cleared excerpt', attribution: 'Attribution', licence: 'Licence', officialSource: 'Official source',
    corpus: 'Corpus', redistribution: 'Redistribution', excerptProvenance: 'Excerpt provenance',
    excerptLimit: (count: number) => `Excerpt limit: ${count} characters`,
    conditions: 'Conditions', notices: 'Required notices', sourceAnchor: (section: string, start: number, end: number) => `Section ${section} · characters ${start}–${end}`,
    invalidTitle: 'This link is not valid', invalidBody: 'Check that the complete link was copied, or ask the sender for a new one.',
    unavailableTitle: 'This snapshot is temporarily unavailable', unavailableBody: 'Try again later.',
    notEntitledTitle: 'This link is unavailable', notEntitledBody: 'Sign in with an account that currently has access to this workspace and policy file.',
    featureTitle: 'This brief is unavailable', featureBody: 'Brief access is not available for this workspace.',
    expiredTitle: 'This link has expired', revokedTitle: 'This link was revoked',
    expired: (date: string) => `This link expired on ${date}. Ask the sender for a new link.`,
    expires: (date: string) => `This link expires on ${date}.`,
    revoked: 'The sender revoked this link. Ask them for a new one if you still need access.',
    correctionNeededTitle: 'A correction is needed', correctionNeededBody: 'This fixed snapshot is withheld while its correction status is unresolved.',
    supersededTitle: 'This snapshot has been superseded', supersededBody: 'This fixed snapshot is no longer current. Ask the sender for an updated link.',
    supersededAt: (date: string) => `Marked superseded on ${date}.`,
  },
  fr: {
    title: 'Note de breffage enregistrée partagée',
    fixed: 'Il s’agit d’un instantané fixe en lecture seule. Il ne donne aucun accès au-delà de son contenu fixe.',
    internalBody: 'Seules les notes sélectionnées dans cette note enregistrée sont incluses. Les extraits de sources ne sont affichés que si l’instantané de droits fiables les autorise; le contenu dérivé de notes est étiqueté séparément.',
    externalBody: 'Seuls les extraits de lois fédérales autorisés par les droits fiables peuvent être affichés ci-dessous, avec leurs conditions. Les autres sources ne sont présentées que par leurs citations et métadonnées; le texte narratif et les notes de la note enregistrée ne sont pas partagés.',
    asOf: 'Instantané au', sourcedMaterial: 'Matériel provenant des sources', sources: 'Citations publiques et métadonnées des sources',
    reference: (number: number) => `Référence ${number}`, snapshotEmpty: 'Aucune source, note ou vérification partagée n’est incluse dans cet instantané.',
    correctionNeededNext: 'Demandez à l’expéditeur un lien mis à jour une fois la correction résolue.', retry: 'Réessayer',
    selectedNotes: 'Notes sélectionnées', noteDerived: 'Dérivé de notes', mixedPrepared: 'Préparé avec des notes sélectionnées et des sources',
    provisionChecks: 'Vérifications de sources consignées',
    sourceAsOf: 'Source au', checkedAt: 'Vérifié', openSource: 'Ouvrir la source', sourceDate: 'Date de la source',
    permittedExcerpt: 'Extrait autorisé par les droits', attribution: 'Mention de source', licence: 'Licence', officialSource: 'Source officielle',
    corpus: 'Corpus', redistribution: 'Redistribution', excerptProvenance: 'Provenance de l’extrait',
    excerptLimit: (count: number) => `Limite de l’extrait : ${count} caractères`,
    conditions: 'Conditions', notices: 'Avis requis', sourceAnchor: (section: string, start: number, end: number) => `Article ${section} · caractères ${start}–${end}`,
    invalidTitle: 'Ce lien n’est pas valide', invalidBody: 'Vérifiez que le lien complet a été copié ou demandez-en un nouveau à son expéditeur.',
    unavailableTitle: 'Cet instantané est temporairement indisponible', unavailableBody: 'Réessayez plus tard.',
    notEntitledTitle: 'Ce lien est indisponible', notEntitledBody: 'Connectez-vous avec un compte qui a actuellement accès à cet espace de travail et à ce dossier de politiques.',
    featureTitle: 'Cette note de breffage est indisponible', featureBody: 'L’accès aux notes de breffage n’est pas offert pour cet espace de travail.',
    expiredTitle: 'Ce lien a expiré', revokedTitle: 'Ce lien a été révoqué',
    expired: (date: string) => `Ce lien a expiré le ${date}. Demandez-en un nouveau à son expéditeur.`,
    expires: (date: string) => `Ce lien expire le ${date}.`,
    revoked: 'L’expéditeur a révoqué ce lien. Demandez-lui un nouveau lien au besoin.',
    correctionNeededTitle: 'Une correction est requise', correctionNeededBody: 'Cet instantané fixe est masqué tant que son état de correction n’est pas résolu.',
    supersededTitle: 'Cet instantané a été remplacé', supersededBody: 'Cet instantané fixe n’est plus actuel. Demandez un lien mis à jour à son expéditeur.',
    supersededAt: (date: string) => `Marqué comme remplacé le ${date}.`,
  },
};

const responseHeaders = () => new Headers({
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
});

function withPrivateHeaders(source?: Headers) {
  const headers = new Headers(source);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return headers;
}

function objectRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function textField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function publicUrl(value: unknown): string | undefined {
  const text = textField(value);
  if (!text) return undefined;
  try {
    const url = new URL(text);
    const hostname = url.hostname.toLowerCase().replace(/\.$/u, '');
    const localSuffixes = ['.example', '.internal', '.invalid', '.local', '.localhost', '.test'];
    const localHost = hostname === 'localhost' || !hostname.includes('.')
      || localSuffixes.some(suffix => hostname.endsWith(suffix));
    const ipLiteral = hostname.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/u.test(hostname);
    return url.protocol === 'https:' && !url.username && !url.password && !localHost && !ipLiteral ? url.href : undefined;
  } catch { return undefined; }
}

function canonicalTimestamp(value: unknown): string | undefined {
  const text = textField(value);
  if (!text || !Number.isFinite(Date.parse(text))) return undefined;
  const canonical = new Date(text).toISOString();
  return canonical === text ? canonical : undefined;
}

function rightsExcerpt(source: Record<string, unknown>): RightsExcerptView | undefined {
  const rights = objectRecord(source['rightsSnapshot']);
  const excerpt = textField(source['excerpt']);
  const attribution = textField(rights?.['attribution']);
  const canonicalAttribution = attributionFor(STATUTES_CANADA);
  const licenceUrl = publicUrl(rights?.['licenceUrl']);
  const officialSourceUrl = publicUrl(rights?.['officialSourceUrl']);
  const sourceOfficialUrl = publicUrl(source['officialUrl']);
  const asOf = canonicalTimestamp(rights?.['asOf']);
  const excerptMaxChars = rights?.['excerptMaxChars'];
  const conditions = rights?.['conditions'];
  const notices = rights?.['notices'];
  const anchors = source['anchors'];

  if (source['source'] !== 'statute' || rights?.['corpusId'] !== STATUTES_CANADA.id
    || rights['redistribution'] !== 'open' || rights['excerptProvenance'] !== 'licensed-source-excerpt'
    || attribution !== canonicalAttribution || source['attribution'] !== canonicalAttribution
    || licenceUrl !== STATUTES_CANADA.licenceUrl || !officialSourceUrl || officialSourceUrl !== sourceOfficialUrl
    || !asOf || !excerpt || typeof excerptMaxChars !== 'number' || !Number.isSafeInteger(excerptMaxChars)
    || excerptMaxChars < 1 || excerptMaxChars > 4000 || excerptMaxChars > STATUTES_CANADA.excerptMaxChars
    || excerpt.length > excerptMaxChars || !Array.isArray(conditions) || conditions.length === 0
    || !conditions.every((condition): condition is string => typeof condition === 'string' && condition.trim().length > 0)
    || conditions.length !== STATUTES_CANADA.conditions.length
    || !conditions.every((condition, index) => condition === STATUTES_CANADA.conditions[index])
    || !Array.isArray(notices) || !notices.every((notice): notice is string => typeof notice === 'string' && notice.trim().length > 0)
    || !notices.some(notice => /not\s+(?:an?\s+)?official version/iu.test(notice))
    || !notices.some(notice => /due diligence/iu.test(notice))) return undefined;

  if (!Array.isArray(anchors) || anchors.length !== 1) return undefined;
  const anchor = objectRecord(anchors[0]);
  const expectedAnchorKeys = ['end', 'kind', 'section', 'sourceId', 'start'];
  const actualAnchorKeys = anchor ? Object.keys(anchor).sort() : [];
  const section = textField(source['section']);
  const sourceId = textField(source['sourceId']);
  const start = anchor?.['start'];
  const end = anchor?.['end'];
  if (!anchor || JSON.stringify(actualAnchorKeys) !== JSON.stringify(expectedAnchorKeys)
    || anchor['kind'] !== 'statute-section' || !section || anchor['section'] !== section
    || !sourceId || anchor['sourceId'] !== sourceId
    || typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0
    || typeof end !== 'number' || !Number.isSafeInteger(end) || end <= start
    || end - start !== excerpt.length) return undefined;

  return {
    text: excerpt, corpusId: STATUTES_CANADA.id, redistribution: 'open',
    excerptProvenance: 'licensed-source-excerpt', excerptMaxChars,
    attribution: canonicalAttribution, licenceUrl, officialSourceUrl,
    conditions: [...conditions], notices: [...notices], asOf,
    anchor: { section, start, end },
  };
}

function snapshotMetadata(snapshot: Record<string, unknown>, fallbackLanguage: 'en' | 'fr'): SnapshotMetadata {
  const language = snapshot['language'] === 'fr' ? 'fr' : snapshot['language'] === 'en' ? 'en' : fallbackLanguage;
  return {
    title: textField(snapshot['title']) ?? copy[language].title,
    language,
    asOf: textField(snapshot['asOf']),
    references: snapshotReferences(snapshot['references']),
    provisionChecks: snapshotProvisionChecks(snapshot['provisionChecks']),
  };
}

function snapshotReferences(value: unknown): ReferenceView[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(entryValue => {
    const entry = objectRecord(entryValue);
    const source = objectRecord(entry?.['source']);
    const number = entry?.['number'];
    if (!entry || entry['provenance'] !== 'sourced' || !source
      || typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) return [];
    const citation = textField(source['citation']);
    const title = textField(source['title']);
    if (!citation && !title) return [];
    const language = source['language'] === 'fr' ? 'fr' : source['language'] === 'en' ? 'en' : undefined;
    const metadata: SourceMetadataView = {
      citation, title, language, sourceDate: textField(source['sourceDate']),
      attribution: textField(source['attribution']), act: textField(source['act']),
      section: textField(source['section']), kind: textField(source['kind']),
      url: publicUrl(source['officialUrl']) ?? publicUrl(source['sourceUrl']),
      excerpt: rightsExcerpt(source),
    };
    return [{ number, source: metadata }];
  });
}

function snapshotProvisionChecks(value: unknown): ProvisionCheckView[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(valueEntry => {
    const entry = objectRecord(valueEntry);
    const citation = textField(entry?.['citation']);
    const sourceUrl = publicUrl(entry?.['sourceUrl']);
    if (!entry || entry['provenance'] !== 'sourced' || !citation || !sourceUrl) return [];
    const language = entry['language'] === 'fr' ? 'fr' : entry['language'] === 'en' ? 'en' : undefined;
    return [{ citation, sourceUrl, language,
      sourceAsOf: textField(entry['sourceAsOf']), checkedAt: textField(entry['checkedAt']) }];
  });
}

function isSectionProvenance(value: unknown): value is SectionProvenance {
  return value === 'sourced' || value === 'mixed';
}

function internalSnapshotView(snapshot: Record<string, unknown>, fallbackLanguage: 'en' | 'fr'): InternalSnapshotView {
  const metadata = snapshotMetadata(snapshot, fallbackLanguage);
  const excerptReferences = new Set(metadata.references.filter(reference => reference.source.excerpt)
    .map(reference => reference.number));
  const skeleton = objectRecord(snapshot['skeleton']);
  const sections = Array.isArray(skeleton?.['sections']) ? skeleton['sections'].flatMap(sectionValue => {
    const section = objectRecord(sectionValue);
    if (!section || !Array.isArray(section['bullets']) || !isSectionProvenance(section['provenance'])) return [];
    const provenance = section['provenance'];
    const bullets = section['bullets'].flatMap(bulletValue => {
      const bullet = objectRecord(bulletValue);
      const text = textField(bullet?.['text']);
      const reference = bullet?.['reference'];
      if (!bullet || bullet['provenance'] !== provenance || !text
        || typeof reference !== 'number' || !excerptReferences.has(reference)) return [];
      return [{ text, reference, provenance }];
    });
    const heading = textField(section['heading']);
    return bullets.length && heading ? [{ heading, provenance, bullets }] : [];
  }) : [];
  const notes = Array.isArray(snapshot['notes']) ? snapshot['notes'].flatMap(noteValue => {
    const note = objectRecord(noteValue);
    const body = textField(note?.['body']);
    if (!note || note['provenance'] !== 'note-derived' || !body) return [];
    return [{ body, citation: textField(note['citation']), sourceUrl: publicUrl(note['sourceUrl']) }];
  }) : [];
  return { ...metadata, sections, notes };
}

/** External snapshots expose citation/metadata only; never inspect body, skeleton or notes. */
function externalSnapshotView(snapshot: Record<string, unknown>, fallbackLanguage: 'en' | 'fr'): ExternalSnapshotView {
  return snapshotMetadata(snapshot, fallbackLanguage);
}

function resolvedState(resolved: ResolvedPolicyBriefShare, audience: 'internal' | 'external', now: number): RecipientView {
  if (resolved.expiresAt <= now) return { view: 'expired', expiresAt: resolved.expiresAt };
  if (resolved.correctionState === 'superseded') {
    return { view: 'superseded', expiresAt: resolved.expiresAt, supersededAt: null };
  }
  if (resolved.correctionState === 'correction-needed') {
    return { view: 'correction-needed', expiresAt: resolved.expiresAt, supersededAt: null };
  }
  return audience === 'internal'
    ? { view: 'internal', expiresAt: resolved.expiresAt, snapshot: internalSnapshotView(resolved.snapshot, resolved.language) }
    : { view: 'external', expiresAt: resolved.expiresAt, snapshot: externalSnapshotView(resolved.snapshot, resolved.language) };
}

function noticeState(notice: CorrectionNotice, now: number): RecipientView | null {
  if (notice.revokedAt !== null) return { view: 'revoked' };
  if (notice.expiresAt <= now) return { view: 'expired', expiresAt: notice.expiresAt };
  if (notice.correctionState === 'superseded') {
    return { view: 'superseded', expiresAt: notice.expiresAt, supersededAt: notice.supersededAt };
  }
  if (notice.correctionState === 'correction-needed') {
    return { view: 'correction-needed', expiresAt: notice.expiresAt, supersededAt: null };
  }
  return null;
}

function isResponse(error: unknown): error is Response {
  return error instanceof Response;
}

function isRedirectResponse(error: unknown): error is Response {
  return isResponse(error) && [302, 303, 307, 308].includes(error.status);
}

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const headers = responseHeaders();
  const token = params.token;
  try {
    const env = context.get(appEnv);
    const database = env.APP_AUTH_DB;
    if (!database || !token) return data<RecipientView>({ view: 'unavailable' }, { headers });
    const shares = createPolicyBriefShares(database);
    const audience = await shares.classify(token);
    if (!audience) return data<RecipientView>({ view: 'invalid' }, { headers });

    if (audience === 'external') {
      const resolved = await shares.resolve(token);
      if (resolved) return data<RecipientView>(resolvedState(resolved, 'external', Date.now()), { headers });
      const notice = await shares.correctionNotice(token);
      if (!notice) return data<RecipientView>({ view: 'invalid' }, { headers });
      return data<RecipientView>(noticeState(notice, Date.now()) ?? { view: 'unavailable' }, { headers });
    }

    let session;
    try {
      session = await workspaceRequest(env, request, url);
    } catch (error) {
      if (isRedirectResponse(error)) throw error;
      if (isResponse(error)) {
        const view = error.status === 403 || error.status === 404 ? 'not-entitled' : 'unavailable';
        return data<RecipientView>({ view }, { headers: withPrivateHeaders(error.headers) });
      }
      return data<RecipientView>({ view: 'unavailable' }, { headers });
    }
    const privateResponseHeaders = withPrivateHeaders(session.headers);
    const authorized = await shares.authorizeInternal(token, { userId: session.user.id });
    if (!authorized) return data<RecipientView>({ view: 'not-entitled' }, { headers: privateResponseHeaders });
    let workspace;
    try {
      workspace = await session.access.requireWorkspace({ userId: session.user.id, workspaceId: authorized.workspaceId });
    } catch (error) {
      const view = error instanceof WorkspaceAccessError && error.status !== 403 && error.status !== 404
        ? 'unavailable' : 'not-entitled';
      return data<RecipientView>({ view }, { headers: privateResponseHeaders });
    }
    const gate = await resolveRuntimeGate(session.database, env, {
      workspaceId: authorized.workspaceId,
      role: workspace.role,
      canWritePolicy: workspace.canWritePolicy,
      canManageMembers: workspace.canManageMembers,
    });
    if (!gate.features['workspace.brief'].allowed) {
      return data<RecipientView>({ view: 'feature-disabled' }, { headers: privateResponseHeaders });
    }

    // Both calls occur only after current internal authorization and feature
    // entitlement. The core also rechecks membership during resolve().
    const resolved = await shares.resolve(token, { userId: session.user.id });
    if (resolved) return data<RecipientView>(resolvedState(resolved, 'internal', Date.now()), { headers: privateResponseHeaders });
    const notice = await shares.correctionNotice(token, { userId: session.user.id });
    if (!notice) return data<RecipientView>({ view: 'not-entitled' }, { headers: privateResponseHeaders });
    return data<RecipientView>(noticeState(notice, Date.now()) ?? { view: 'unavailable' }, { headers: privateResponseHeaders });
  } catch (error) {
    if (isRedirectResponse(error)) throw error;
    return data<RecipientView>({ view: 'unavailable' }, { headers });
  }
}

export function headers() {
  return responseHeaders();
}

export function meta({ location }: Route.MetaArgs) {
  const language = languageFromParams(new URLSearchParams(location.search));
  return [
    { title: `${copy[language].title} · CivicSignal` },
    { name: 'robots', content: 'noindex, nofollow' },
  ];
}

function formatDate(value: number | string, language: 'en' | 'fr') {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  }).format(date);
}

function SnapshotReference({ reference, language }: { reference: ReferenceView; language: 'en' | 'fr' }) {
  const t = copy[language];
  const { source } = reference;
  return <li id={`brief-source-${reference.number}`}>
    <p><span>[{reference.number}]</span> <strong lang={source.language}>{source.citation ?? source.title}</strong>
      {source.citation && source.title && source.citation !== source.title && <> · {source.title}</>}
      {source.language && <> · <span lang={source.language}>{source.language.toUpperCase()}</span></>}
    </p>
    {((!source.excerpt && source.attribution) || source.sourceDate || source.act || source.section || source.kind) && <p className="muted">
      {[!source.excerpt ? source.attribution : undefined, source.sourceDate && `${t.sourceDate}: ${source.sourceDate}`,
        source.act, source.section, source.kind].filter(Boolean).join(' · ')}
    </p>}
    {source.excerpt ? <figure className="workspace-section policy-brief-excerpt">
      <blockquote cite={source.excerpt.officialSourceUrl}><p>{source.excerpt.text}</p></blockquote>
      <figcaption>
        <p><strong>{t.permittedExcerpt}</strong> · {source.excerpt.attribution}</p>
        <p className="muted">{t.corpus}: {source.excerpt.corpusId} · {t.redistribution}: {source.excerpt.redistribution} · {t.excerptProvenance}: {source.excerpt.excerptProvenance} · {t.excerptLimit(source.excerpt.excerptMaxChars)}</p>
        <p>
          <a href={source.excerpt.licenceUrl} target="_blank" rel="noopener noreferrer">{t.licence}</a>
          {' · '}
          <a href={source.excerpt.officialSourceUrl} target="_blank" rel="noopener noreferrer">{t.officialSource}</a>
        </p>
        <p className="muted">{t.asOf}: {formatDate(source.excerpt.asOf, language)} · {t.sourceAnchor(
          source.excerpt.anchor.section, source.excerpt.anchor.start, source.excerpt.anchor.end)}</p>
        <p>{t.conditions}</p>
        <ul>{source.excerpt.conditions.map((condition, index) => <li key={`condition-${index}`}>{condition}</li>)}</ul>
        <p>{t.notices}</p>
        <ul>{source.excerpt.notices.map((notice, index) => <li key={`notice-${index}`}>{notice}</li>)}</ul>
      </figcaption>
    </figure> : source.url && <p><a href={source.url} target="_blank" rel="noopener noreferrer">{t.openSource}</a></p>}
  </li>;
}

function ProvisionChecks({ checks, language }: { checks: ProvisionCheckView[]; language: 'en' | 'fr' }) {
  const t = copy[language];
  if (!checks.length) return null;
  return <section className="workspace-section" aria-labelledby="brief-share-checks">
    <h2 id="brief-share-checks">{t.provisionChecks}</h2>
    <ul className="workspace-list">{checks.map((check, index) => <li key={`${check.citation}-${index}`}>
      <p><strong>{check.citation}</strong>{check.language && <> · <span lang={check.language}>{check.language.toUpperCase()}</span></>}</p>
      {(check.sourceAsOf || check.checkedAt) && <p className="muted">
        {[check.sourceAsOf && `${t.sourceAsOf}: ${formatDate(check.sourceAsOf, language)}`,
          check.checkedAt && `${t.checkedAt}: ${formatDate(check.checkedAt, language)}`].filter(Boolean).join(' · ')}
      </p>}
      <a href={check.sourceUrl} target="_blank" rel="noopener noreferrer">{t.openSource}</a>
    </li>)}</ul>
  </section>;
}

function ExternalSnapshot({ snapshot, expiresAt, language }: {
  snapshot: ExternalSnapshotView; expiresAt: number; language: 'en' | 'fr';
}) {
  const t = copy[language];
  return <div>
    <p>{t.externalBody}</p>
    <p className="muted">{t.fixed} · {t.expires(formatDate(expiresAt, language))}</p>
    {snapshot.asOf && <p className="muted">{t.asOf}: {formatDate(snapshot.asOf, language)}</p>}
    {snapshot.references.length > 0 && <section className="workspace-section" aria-labelledby="brief-share-sources">
      <h2 id="brief-share-sources">{t.sources}</h2>
      <ol className="workspace-list">{snapshot.references.map(reference =>
        <SnapshotReference key={reference.number} reference={reference} language={language} />)}</ol>
    </section>}
    <ProvisionChecks checks={snapshot.provisionChecks} language={language} />
    {snapshot.references.length === 0 && snapshot.provisionChecks.length === 0 && <p className="muted">{t.snapshotEmpty}</p>}
  </div>;
}

function InternalSnapshot({ snapshot, expiresAt, language }: {
  snapshot: InternalSnapshotView; expiresAt: number; language: 'en' | 'fr';
}) {
  const t = copy[language];
  const sourcedSections = snapshot.sections.filter(section => section.provenance === 'sourced');
  const mixedSections = snapshot.sections.filter(section => section.provenance === 'mixed');
  const hasContent = sourcedSections.length + mixedSections.length + snapshot.notes.length
    + snapshot.references.length + snapshot.provisionChecks.length > 0;
  return <div>
    <p>{t.internalBody}</p>
    <p className="muted">{t.fixed} · {t.expires(formatDate(expiresAt, language))}</p>
    {snapshot.asOf && <p className="muted">{t.asOf}: {formatDate(snapshot.asOf, language)}</p>}
    {sourcedSections.length > 0 && <section className="workspace-section" aria-labelledby="brief-share-sourced">
      <h2 id="brief-share-sourced">{t.sourcedMaterial}</h2>
      {sourcedSections.map((section, index) => <div key={`${section.heading}-${index}`}>
        <h3 lang={snapshot.language}>{section.heading}</h3>
        <ul lang={snapshot.language}>{section.bullets.map((bullet, bulletIndex) => <li key={bulletIndex}>
          {bullet.text} <a href={`#brief-source-${bullet.reference}`} aria-label={t.reference(bullet.reference)}>[{bullet.reference}]</a>
        </li>)}</ul>
      </div>)}
    </section>}
    {mixedSections.length > 0 && <section className="workspace-section" aria-labelledby="brief-share-mixed">
      <h2 id="brief-share-mixed">{t.mixedPrepared}</h2>
      {mixedSections.map((section, index) => <div key={`${section.heading}-${index}`}>
        <h3 lang={snapshot.language}>{section.heading}</h3>
        <ul lang={snapshot.language}>{section.bullets.map((bullet, bulletIndex) => <li key={bulletIndex}>
          {bullet.text} <a href={`#brief-source-${bullet.reference}`} aria-label={t.reference(bullet.reference)}>[{bullet.reference}]</a>
        </li>)}</ul>
      </div>)}
    </section>}
    {snapshot.notes.length > 0 && <section className="workspace-section" aria-labelledby="brief-share-notes">
      <h2 id="brief-share-notes">{t.selectedNotes} · {t.noteDerived}</h2>
      <ol className="workspace-list">{snapshot.notes.map((note, index) => <li key={`${note.citation ?? 'note'}-${index}`}>
        <p lang={snapshot.language}>{note.body}</p>
        {(note.citation || note.sourceUrl) && <p>
          {note.sourceUrl ? <a href={note.sourceUrl} target="_blank" rel="noopener noreferrer">
            {note.citation ?? t.openSource}</a> : note.citation}
        </p>}
      </li>)}</ol>
    </section>}
    {snapshot.references.length > 0 && <section className="workspace-section" aria-labelledby="brief-share-sources">
      <h2 id="brief-share-sources">{t.sources}</h2>
      <ol className="workspace-list">{snapshot.references.map(reference =>
        <SnapshotReference key={reference.number} reference={reference} language={language} />)}</ol>
    </section>}
    <ProvisionChecks checks={snapshot.provisionChecks} language={language} />
    {!hasContent && <p className="muted">{t.snapshotEmpty}</p>}
  </div>;
}

function shareHeadingLanguage(loaderData: Route.ComponentProps['loaderData']) {
  return loaderData.view === 'internal' || loaderData.view === 'external' ? loaderData.snapshot.language : undefined;
}

function CorrectionNextStep({ view, text }: { view: RecipientView['view']; text: string }) {
  return view === 'correction-needed' ? <p className="muted">{text}</p> : null;
}

export default function PolicyBriefShare({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  const t = copy[language];
  const view = loaderData.view;
  const heading = view === 'internal' || view === 'external' ? loaderData.snapshot.title
    : view === 'invalid' ? t.invalidTitle
      : view === 'unavailable' ? t.unavailableTitle
        : view === 'not-entitled' ? t.notEntitledTitle
          : view === 'feature-disabled' ? t.featureTitle
            : view === 'expired' ? t.expiredTitle
              : view === 'revoked' ? t.revokedTitle
                : view === 'correction-needed' ? t.correctionNeededTitle : t.supersededTitle;
  const body = view === 'internal' ? t.internalBody
    : view === 'external' ? t.externalBody
      : view === 'invalid' ? t.invalidBody
        : view === 'unavailable' ? t.unavailableBody
          : view === 'not-entitled' ? t.notEntitledBody
            : view === 'feature-disabled' ? t.featureBody
              : view === 'expired' ? t.expired(formatDate(loaderData.expiresAt, language))
                : view === 'revoked' ? t.revoked
                  : view === 'correction-needed' ? t.correctionNeededBody : t.supersededBody;
  return <CivicSignalShell>
    <section className="workspace-page" aria-labelledby="brief-share-title">
      <h1 id="brief-share-title" lang={shareHeadingLanguage(loaderData)}>{heading}</h1>
      <p>{body}</p>
      {(view === 'correction-needed' || view === 'superseded') &&
        <p className="muted">{t.expires(formatDate(loaderData.expiresAt, language))}</p>}
      <CorrectionNextStep view={view} text={t.correctionNeededNext} />
      {view === 'superseded' && loaderData.supersededAt !== null &&
        <p className="muted">{t.supersededAt(formatDate(loaderData.supersededAt, language))}</p>}
      {view === 'internal' && <InternalSnapshot snapshot={loaderData.snapshot} expiresAt={loaderData.expiresAt} language={language} />}
      {view === 'external' && <ExternalSnapshot snapshot={loaderData.snapshot} expiresAt={loaderData.expiresAt} language={language} />}
    </section>
  </CivicSignalShell>;
}

export function ErrorBoundary() {
  const language = useAppLanguage();
  const t = copy[language];
  const location = useLocation();
  return <CivicSignalShell>
    <section className="workspace-page" aria-labelledby="brief-share-error">
      <h1 id="brief-share-error">{t.unavailableTitle}</h1>
      <p>{t.unavailableBody}</p>
      <p><a className="inline-flex min-h-11 items-center underline underline-offset-4"
        href={`${location.pathname}${location.search}`}>{t.retry}</a></p>
    </section>
  </CivicSignalShell>;
}
