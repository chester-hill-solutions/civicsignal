import { useEffect, useId, useRef, useState } from 'react';
import { data, Link, useFetcher } from 'react-router';
import { z } from 'zod';
import { createPolicyBriefCorrections } from '../../../../src/web/policy-brief-corrections.server';
import { createPolicyFileEventStore, PolicyFileEventsError, policyFileEventHistoryCursor } from '../../../../src/web/policy-file-events.server';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createPolicyBriefShares, type PolicyBriefReissueOption, type PolicyBriefShareMetadata, type PublishedPolicyBriefShare } from '../../../../src/web/policy-brief-share.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { createSavedPolicyBriefs } from '../../../../src/web/policy-saved-briefs.server';
import { createRuntimeSettings } from '../../../../src/admin/settings.server';
import { RequestInputError } from '../../../../src/http';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { StatusBadge } from '../../components/ui/status-badge';
import { Textarea } from '../../components/ui/textarea';
import { appEnv } from '../env.server';
import { BriefCorrectionReview, type BriefReviewActionResult, type BriefCorrectionCandidate } from '../brief-correction-review';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, requireFeature, resolvedWorkspace, workspaceGate } from '../middleware.server';
import { PolicyBriefBody } from '../policy-brief-body';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { formatSavedBriefTime, savedBriefCopy, savedBriefSharePath } from '../saved-brief-copy';
import { policyBriefHref, policyFileHref, savedBriefHref, savedBriefsHref } from '../workspace-paths';
import { readWorkspaceForm, workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-saved-brief';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.brief')];

const eventPosition = z.string().regex(/^[1-9]\d*$/u).transform(Number).pipe(z.number().int().positive());

const savedBriefActionForm = z.discriminatedUnion('intent', [
  z.object({ intent: z.literal('publish'), audience: z.enum(['internal', 'external']), lifetimeDays: z.coerce.number().int().refine(days => days === 7 || days === 30) }),
  z.object({ intent: z.literal('revoke'), shareId: z.uuid(), reason: z.string().trim().min(1).max(500) }),
  z.object({ intent: z.literal('correction'), shareId: z.uuid(), state: z.enum(['current', 'correction-needed', 'superseded']), reason: z.string().trim().min(1).max(500) }),
  z.object({
    intent: z.literal('attest-correction'),
    oldPosition: eventPosition, correctionPosition: eventPosition,
    proofUrl: z.string().trim().min(1).max(1500), reason: z.string().trim().min(1).max(500),
  }),
  z.object({ intent: z.literal('save-correction'), oldPosition: eventPosition, correctionPosition: eventPosition }),
  z.object({
    intent: z.literal('reissue'), originalShareId: z.uuid(),
    lifetimeDays: z.enum(['7', '30']).transform(days => days === '7' ? 7 : 30),
    reviewReason: z.string().trim().min(1).max(500), confirmReplacement: z.literal('yes'),
  }),
]);

type ReissueResult = { intent: 'reissue' } & (
  | ({ state: 'reissued' } & PublishedPolicyBriefShare)
  | { state: 'invalid' | 'forbidden' | 'unavailable' }
);

const confirmationFields = {
  'attest-correction': ['oldPosition', 'correctionPosition', 'proofUrl', 'reason'],
  'save-correction': ['oldPosition', 'correctionPosition'],
  reissue: ['originalShareId', 'lifetimeDays', 'reviewReason', 'confirmReplacement'],
} as const;

type SavedBriefActionResult =
  | { state: 'published'; shareId: string; token: string; expiresAt: number }
  | { state: 'revoked' | 'correction-updated'; shareId: string }
  | BriefReviewActionResult
  | ReissueResult
  | { state: 'invalid' | 'forbidden' | 'unavailable' };

async function correctionCandidates(database: D1Database, actor: { workspaceId: string; userId: string; fileId: string },
  linkedPositions: ReadonlySet<number>): Promise<BriefCorrectionCandidate[]> {
  const page = await createPolicyFileEventStore(database).listPage({ ...actor, limit: 20, filters: { source: 'gazette', eventKind: 'corrected' } });
  return page.events.flatMap(({ position, nativeId, language, published }) =>
    (language === 'en' || language === 'fr') && !linkedPositions.has(position) ? [{
      position, nativeId, language, publicationDate: published?.value ?? null,
      historyCursor: policyFileEventHistoryCursor(actor.workspaceId, actor.fileId, position, page.snapshot.matchHighWater),
    }] : []);
}

function actionHeaders(headers: Headers) {
  const result = new Headers(headers);
  result.set('Cache-Control', 'private, no-store');
  return result;
}

export async function loader({ context, url, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const denied = featureDenial(context, 'workspace.brief');
  if (denied) return data({ denied, workspaceId: gate.workspaceId }, { headers: gate.headers });
  const { database, headers, userId, access } = gate;
  const resolved = resolvedWorkspace(gate);
  const actor = { ...params, userId };
  try {
    const { workspace, file } = await createPolicyFiles(database).readFile(actor, resolved);
    const brief = await createSavedPolicyBriefs(database).read(actor, resolved);
    const sharesApi = createPolicyBriefShares(database);
    const settings = createRuntimeSettings(database);
    const platformDefaults = await settings.getDocument({ group: 'brief-sharing', scope: { type: 'platform' }, key: 'defaults' });
    const workspaceDefaults = await settings.getDocument({
      group: 'brief-sharing', scope: { type: 'workspace', workspaceId: workspace.id }, key: 'defaults',
    }, { seed: platformDefaults.value });
    const [shares, canPublishInternal, canPublishExternal, canCreateRevision, review] = await Promise.all([
      sharesApi.list({ workspaceId: workspace.id, userId }, { fileId: file.id, briefId: brief.id }),
      access.hasCapability({ workspaceId: workspace.id, userId }, 'workspace.brief.publish.internal'),
      access.hasCapability({ workspaceId: workspace.id, userId }, 'workspace.brief.publish.external'),
      access.hasCapability({ workspaceId: workspace.id, userId }, 'workspace.policy.write'),
      createPolicyBriefCorrections(database).readBriefReview({ workspaceId: workspace.id, userId }, { fileId: file.id, briefId: brief.id }),
    ]);
    const [candidates, reissueOptions] = await Promise.all([
      review.canAttest && review.citedEvents.length > 0
        ? correctionCandidates(database, { workspaceId: workspace.id, userId, fileId: file.id },
          new Set(review.corrections.map(({ newEvent }) => newEvent.position))) : [],
      !review.needsCorrection && (canPublishInternal || canPublishExternal)
        ? sharesApi.listReissueOptions({ workspaceId: workspace.id, userId }, { fileId: file.id, briefId: brief.id }) : [],
    ]);
    const correctionReview = {
      ...review,
      corrections: review.corrections.map(({ oldEvent, newEvent, proofUrl, reason, attestedAt }) =>
        ({ oldEvent, newEvent, proofUrl, reason, attestedAt })),
    };
    return data({ workspaceId: workspace.id, file, brief, shares, review: correctionReview, candidates, reissueOptions, origin: url.origin, now: Date.now(), canPublishInternal, canPublishExternal,
      canCreateRevision, lifetimeDays: workspaceDefaults.value.lifetimeDays, denied: null }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError || error instanceof PolicyFileEventsError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export async function action({ context, request, url, params }: Route.ActionArgs) {
  requireFeature(context, 'workspace.brief');
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const { user, database, headers } = await workspaceRequest(context.get(appEnv), request, url);
  const responseHeaders = actionHeaders(headers);
  const actor = { workspaceId: params.workspaceId, userId: user.id };
  let confirmedIntent: keyof typeof confirmationFields | undefined;
  function failed(result: { state: 'invalid' | 'forbidden' | 'unavailable' }, status: number) {
    return data<SavedBriefActionResult>(confirmedIntent ? { intent: confirmedIntent, ...result } : result,
      { status, headers: responseHeaders });
  }
  try {
    const form = await readWorkspaceForm(request);
    const intent = form.get('intent');
    if (intent === 'attest-correction' || intent === 'save-correction' || intent === 'reissue') {
      confirmedIntent = intent;
      if (['intent', ...confirmationFields[intent]].some(key => form.getAll(key).length !== 1)) {
        return failed({ state: 'invalid' }, 400);
      }
    }
    const input = {
      intent,
      audience: form.get('audience'),
      lifetimeDays: form.get('lifetimeDays'),
      shareId: form.get('shareId'),
      state: form.get('state'),
      reason: form.get('reason'),
      oldPosition: form.get('oldPosition'),
      correctionPosition: form.get('correctionPosition'),
      proofUrl: form.get('proofUrl'),
      originalShareId: form.get('originalShareId'),
      reviewReason: form.get('reviewReason'),
      confirmReplacement: form.get('confirmReplacement'),
    };
    const parsed = savedBriefActionForm.safeParse(input);
    if (!parsed.success) return failed({ state: 'invalid' }, 400);
    if (parsed.data.intent === 'attest-correction') {
      const { oldPosition, correctionPosition, proofUrl, reason } = parsed.data;
      const result = await createPolicyBriefCorrections(database).attest(actor, {
        fileId: params.fileId, briefId: params.briefId, oldPosition, correctionPosition, proofUrl, reason,
      });
      return data<SavedBriefActionResult>({ intent: 'attest-correction', state: result.state }, { headers: responseHeaders });
    }
    if (parsed.data.intent === 'save-correction') {
      const { oldPosition, correctionPosition } = parsed.data;
      const result = await createPolicyGazette(database).saveAttestedReference({ ...actor, fileId: params.fileId }, {
        briefId: params.briefId, oldPosition, correctionPosition,
      });
      return data<SavedBriefActionResult>({ intent: 'save-correction', state: result.state }, { headers: responseHeaders });
    }
    const shares = createPolicyBriefShares(database);
    if (parsed.data.intent === 'reissue') {
      const { originalShareId, lifetimeDays, reviewReason } = parsed.data;
      const issued = await shares.reissue(actor, { fileId: params.fileId, briefId: params.briefId, originalShareId, lifetimeDays, reviewReason });
      return data<SavedBriefActionResult>({ intent: 'reissue', state: 'reissued', ...issued }, { headers: responseHeaders });
    }
    if (parsed.data.intent === 'publish') {
      const published = await shares.publish({ ...actor }, {
        fileId: params.fileId, briefId: params.briefId, audience: parsed.data.audience,
        lifetimeDays: parsed.data.lifetimeDays,
      });
      return data<SavedBriefActionResult>({ state: 'published', ...published }, { headers: responseHeaders });
    }
    if (parsed.data.intent === 'revoke') {
      await shares.revoke(actor, parsed.data.shareId, parsed.data.reason);
      return data<SavedBriefActionResult>({ state: 'revoked', shareId: parsed.data.shareId }, { headers: responseHeaders });
    }
    await shares.setCorrection(actor, { shareId: parsed.data.shareId, state: parsed.data.state, reason: parsed.data.reason });
    return data<SavedBriefActionResult>({ state: 'correction-updated', shareId: parsed.data.shareId }, { headers: responseHeaders });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof RequestInputError) return failed({ state: 'invalid' }, error.status);
    if (error instanceof PolicyFileError && error.status === 404) throw new Response(null, { status: 404, headers: responseHeaders });
    if (error instanceof PolicyFileError) return failed({ state: 'invalid' }, error.status);
    if (error instanceof WorkspaceAccessError && error.status === 404) throw new Response(null, { status: 404, headers: responseHeaders });
    if (error instanceof WorkspaceAccessError && error.status === 403) {
      return failed({ state: 'forbidden' }, 403);
    }
    return failed({ state: 'unavailable' }, 503);
  }
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${savedBriefCopy[languageFromParams(new URLSearchParams(location.search))].detail} · CivicSignal` }];
}

function shareRowMessage(t: (typeof savedBriefCopy)['en' | 'fr'], result: SavedBriefActionResult | null | undefined): string {
  if (!result) return '';
  switch (result.state) {
    case 'revoked': return t.revokedFeedback;
    case 'correction-updated': return t.correctionFeedback;
    case 'forbidden': return t.manageForbidden;
    case 'invalid': return t.invalid;
    case 'unavailable': return t.unavailable;
    default: return '';
  }
}

function isShareRowFailure(result: SavedBriefActionResult | null | undefined): boolean {
  return result?.state === 'invalid' || result?.state === 'forbidden' || result?.state === 'unavailable';
}

function ShareStatus({ share, language, now }: { share: PolicyBriefShareMetadata; language: 'en' | 'fr'; now: number }) {
  const t = savedBriefCopy[language];
  const status = share.revokedAt !== null ? t.revoked : share.expiresAt <= now ? t.expired : t.active;
  const tone = share.revokedAt !== null ? 'danger' : share.expiresAt <= now ? 'muted' : 'ok';
  const correctionTone = share.correctionState === 'correction-needed' ? 'warn' : share.correctionState === 'superseded' ? 'muted' : 'ok';
  return <>
    <p><StatusBadge tone={tone}>{status}</StatusBadge> · {t.audienceLabel(share.audience)} ·{' '}
      <StatusBadge tone={correctionTone}>{t.correctionStates[share.correctionState]}</StatusBadge></p>
    <p className="muted">{t.created} {formatSavedBriefTime(share.createdAt, language)} · {t.expires} {formatSavedBriefTime(share.expiresAt, language)}
      {share.correctionState === 'superseded' && share.supersededAt !== null &&
        <> · {t.supersededAt} {formatSavedBriefTime(share.supersededAt, language)}</>}</p>
  </>;
}

function ShareLinkRow({ share, destination, language, canManage, now }: {
  share: PolicyBriefShareMetadata; destination: string; language: 'en' | 'fr'; canManage: boolean; now: number;
}) {
  const t = savedBriefCopy[language];
  const fetcher = useFetcher<SavedBriefActionResult>();
  const id = useId();
  const status = share.revokedAt !== null ? 'revoked' : share.expiresAt <= now ? 'expired' : 'active';
  const result = fetcher.data?.state === 'revoked' || fetcher.data?.state === 'correction-updated'
    ? fetcher.data.shareId === share.id ? fetcher.data : null
    : fetcher.data;
  const resultMessage = shareRowMessage(t, result);
  const resultFailed = isShareRowFailure(result);
  const resultRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (resultMessage) resultRef.current?.focus();
  }, [resultMessage, fetcher.data]);
  return <li>
    <ShareStatus share={share} language={language} now={now} />
    {canManage && status !== 'revoked' && <details className="policy-brief-disclosure">
      <summary className="min-h-11">{t.manageShare}</summary>
      <p className="muted" id={`${id}-reason-hint`}>{t.reasonRequired}</p>
      <fetcher.Form method="post" action={destination} className="workspace-form" aria-labelledby={`${id}-correction-title`}>
        <h3 id={`${id}-correction-title`}>{t.correctionAction}</h3>
        <input type="hidden" name="intent" value="correction" />
        <input type="hidden" name="shareId" value={share.id} />
        <label htmlFor={`${id}-state`}>{t.correction}</label>
        <NativeSelect id={`${id}-state`} name="state" defaultValue={share.correctionState} size="touch">
          <option value="current">{t.correctionStates.current}</option>
          <option value="correction-needed">{t.correctionStates['correction-needed']}</option>
          <option value="superseded">{t.correctionStates.superseded}</option>
        </NativeSelect>
        <label htmlFor={`${id}-correction-reason`}>{t.correctionReason}</label>
        <Input id={`${id}-correction-reason`} name="reason" required maxLength={500} size="touch"
          aria-describedby={`${id}-reason-hint`} />
        <Button type="submit" size="touch" pending={fetcher.state !== 'idle'} pendingLabel={t.saveCorrection}>{t.saveCorrection}</Button>
      </fetcher.Form>
      <fetcher.Form method="post" action={destination} className="workspace-form" aria-labelledby={`${id}-revoke-title`}
        onSubmit={event => { if (!window.confirm(t.revokeConfirm)) event.preventDefault(); }}>
        <h3 id={`${id}-revoke-title`}>{t.revoke}</h3>
        <input type="hidden" name="intent" value="revoke" />
        <input type="hidden" name="shareId" value={share.id} />
        <label htmlFor={`${id}-revoke-reason`}>{t.revokeReason}</label>
        <Input id={`${id}-revoke-reason`} name="reason" required maxLength={500} size="touch"
          aria-describedby={`${id}-reason-hint`} />
        <Button type="submit" variant="destructive" size="touch" pending={fetcher.state !== 'idle'} pendingLabel={t.revoke}>{t.revoke}</Button>
      </fetcher.Form>
    </details>}
    {resultMessage && <p ref={resultRef} tabIndex={-1} className="policy-brief-save-feedback" role={resultFailed ? 'alert' : 'status'}>{resultMessage}</p>}
  </li>;
}

function IssuedShareLink({ issued, language, briefLanguage, announcement, origin }: {
  issued: PublishedPolicyBriefShare; language: 'en' | 'fr'; briefLanguage: 'en' | 'fr'; announcement: string; origin: string;
}) {
  const t = savedBriefCopy[language];
  const id = useId();
  const issuedPath = savedBriefSharePath(issued.token, briefLanguage);
  const issuedUrl = new URL(issuedPath, origin).href;
  const [copyResult, setCopyResult] = useState<boolean | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  useEffect(() => { containerRef.current?.focus(); }, []);
  async function copyIssuedLink() {
    try {
      await navigator.clipboard.writeText(issuedUrl);
      setCopyResult(true);
    } catch { setCopyResult(false); }
  }
  return <div ref={containerRef} tabIndex={-1} className="workspace-form" role="region" aria-label={t.issuedLinkLabel}>
    <p role="status">{announcement} · {t.expires} {formatSavedBriefTime(issued.expiresAt, language)}</p>
    <p className="muted">{t.deliveryNotice}</p>
    <label htmlFor={`${id}-issued-link`}>{t.issuedLinkLabel}</label>
    <Input id={`${id}-issued-link`} type="url" readOnly value={issuedUrl}
      onFocus={event => event.currentTarget.select()} />
    <Button type="button" variant="outline" size="touch" onPress={copyIssuedLink}>{t.copyLink}</Button>
    {copyResult !== null && <p role="status" className="policy-brief-save-feedback">{copyResult ? t.linkCopied : t.copyUnavailable}</p>}
  </div>;
}

function BriefShareReplacement({ options, destination, briefLanguage, lifetimeDays, actionResult, origin }: {
  options: readonly PolicyBriefReissueOption[]; destination: string; briefLanguage: 'en' | 'fr'; lifetimeDays: 7 | 30; origin: string;
  actionResult?: ReissueResult;
}) {
  const language = useAppLanguage();
  const copy = savedBriefCopy[language];
  const t = copy.reissue;
  const id = useId();
  const reissue = useFetcher<ReissueResult>();
  const result = reissue.data ?? actionResult;
  const issued = result?.state === 'reissued' ? result : null;
  const [originalShareId, selectOriginal] = useState('');
  const selected = options.find(option => option.shareId === originalShareId);
  if (options.length === 0 && !result) return null;
  return <details className="workspace-section policy-brief-disclosure" open={Boolean(result)}>
    <summary className="min-h-11" id={`${id}-title`}>{t.title}</summary>
    {options.length > 0 && <reissue.Form method="post" action={destination} className="workspace-form" aria-labelledby={`${id}-title`}>
      <input type="hidden" name="intent" value="reissue" />
      <label htmlFor={`${id}-original`}>{t.original}</label>
      <NativeSelect id={`${id}-original`} name="originalShareId" size="touch" required value={selected?.shareId ?? ''}
        onChange={event => selectOriginal(event.currentTarget.value)}>
        <option value="" disabled>{t.select}</option>
        {options.map(option => <option key={option.shareId} value={option.shareId}>
          {copy.audienceLabel(option.audience)} · {copy.created} {formatSavedBriefTime(option.createdAt, language)} · {copy.expires} {formatSavedBriefTime(option.expiresAt, language)}
        </option>)}
      </NativeSelect>
      <p role="status"><strong>{t.audience}:</strong> {selected ? copy.audienceLabel(selected.audience) : t.chooseAudience}</p>
      <p id={`${id}-warning`}>{t.warning}</p>
      <label htmlFor={`${id}-lifetime`}>{copy.lifetime}</label>
      <NativeSelect id={`${id}-lifetime`} name="lifetimeDays" defaultValue={String(lifetimeDays)} size="touch" required>
        <option value="7">{copy.days(7)}</option>
        <option value="30">{copy.days(30)}</option>
      </NativeSelect>
      <label htmlFor={`${id}-reason`}>{t.reason}</label>
      <Input key={`reason:${selected?.shareId}`} id={`${id}-reason`} name="reviewReason" maxLength={500} size="touch" required aria-describedby={`${id}-reason-hint`} />
      <p className="muted" id={`${id}-reason-hint`}>{copy.reasonRequired}</p>
      <label key={`confirm:${selected?.shareId}`} className="flex min-h-11 cursor-pointer items-start gap-2 py-2">
        <input className="mt-0.5 size-5 shrink-0" type="checkbox" name="confirmReplacement" value="yes" required aria-describedby={`${id}-warning`} />
        {t.confirm}
      </label>
      <Button type="submit" size="touch" pending={reissue.state !== 'idle'} pendingLabel={t.pending}>{t.submit}</Button>
    </reissue.Form>}
    {issued && <IssuedShareLink key={issued.shareId} issued={issued} language={language} briefLanguage={briefLanguage} announcement={t.issued} origin={origin} />}
    {reissue.state === 'idle' && result && result.state !== 'reissued' && <p role="alert" className="policy-brief-save-feedback">{t[result.state]}</p>}
  </details>;
}

function BriefShareManager({ workspaceId, fileId, briefId, briefLanguage, shares, canPublishInternal, canPublishExternal, lifetimeDays, now, needsCorrection, origin }: {
  workspaceId: string; fileId: string; briefId: string; shares: PolicyBriefShareMetadata[];
  briefLanguage: 'en' | 'fr'; canPublishInternal: boolean; canPublishExternal: boolean; lifetimeDays: 7 | 30; now: number; needsCorrection: boolean; origin: string;
}) {
  const language = useAppLanguage();
  const t = savedBriefCopy[language];
  const id = useId();
  const publish = useFetcher<SavedBriefActionResult>();
  const canPublish = canPublishInternal || canPublishExternal;
  const destination = localeHref(savedBriefHref(workspaceId, fileId, briefId), language);
  const issued = publish.data?.state === 'published' ? publish.data : null;
  const [audience, setAudience] = useState<'internal' | 'external'>(canPublishInternal ? 'internal' : 'external');
  const active = shares.filter(share => share.revokedAt === null && share.expiresAt > now);
  const past = shares.filter(share => share.revokedAt !== null || share.expiresAt <= now);
  return <section className="workspace-section" aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{t.shareTitle}</h2>
    {needsCorrection && <p>{t.publishBlocked}</p>}
    {!needsCorrection && <details className="policy-brief-disclosure">
      <summary className="min-h-11">{t.shareBoundary}</summary>
      <p aria-live="polite">{audience === 'internal' ? t.shareSnapshotInternal : t.shareSnapshotExternal}</p>
    </details>}
    {!needsCorrection && canPublish && <publish.Form method="post" action={destination} className="workspace-form" aria-labelledby={`${id}-publish-title`}>
      <h3 id={`${id}-publish-title`}>{t.publish}</h3>
      <input type="hidden" name="intent" value="publish" />
      <label htmlFor={`${id}-audience`}>{t.audience}</label>
      <NativeSelect id={`${id}-audience`} name="audience" value={audience}
        onChange={event => setAudience(event.currentTarget.value === 'internal' ? 'internal' : 'external')} size="touch">
        <option value="internal" disabled={!canPublishInternal}>{t.internal}</option>
        <option value="external" disabled={!canPublishExternal}>{t.external}</option>
      </NativeSelect>
      <label htmlFor={`${id}-lifetime`}>{t.lifetime}</label>
      <NativeSelect id={`${id}-lifetime`} name="lifetimeDays" defaultValue={String(lifetimeDays)} size="touch">
        <option value="7">{t.days(7)}</option>
        <option value="30">{t.days(30)}</option>
      </NativeSelect>
      <Button type="submit" size="touch" pending={publish.state !== 'idle'} pendingLabel={t.publishing}>{t.publish}</Button>
    </publish.Form>}
    {!needsCorrection && issued && <IssuedShareLink key={issued.shareId} issued={issued} language={language} briefLanguage={briefLanguage} announcement={t.linkIssued} origin={origin} />}
    {publish.data?.state === 'invalid' && <p role="alert">{t.invalid}</p>}
    {publish.data?.state === 'forbidden' && <p role="alert">{t.publishForbidden}</p>}
    {publish.data?.state === 'unavailable' && <p role="alert">{t.unavailable}</p>}
    <h3>{t.shares}</h3>
    {!shares.length && <p className="muted">{t.noShares}</p>}
    {active.length > 0 && <ul className="workspace-list">
      {active.map(share => <ShareLinkRow key={share.id} share={share} destination={destination} language={language}
        canManage={share.audience === 'internal' ? canPublishInternal : canPublishExternal} now={now} />)}
    </ul>}
    {past.length > 0 && <details>
      <summary>{t.past} ({past.length})</summary>
      <ul className="workspace-list">{past.map(share => <ShareLinkRow key={share.id} share={share} destination={destination}
        language={language} canManage={share.audience === 'internal' ? canPublishInternal : canPublishExternal} now={now} />)}</ul>
    </details>}
  </section>;
}

function SavedBriefContent({ workspaceId, file, brief, shares, now, canPublishInternal, canPublishExternal, lifetimeDays, canCreateRevision, review, candidates, reissueOptions, actionResult, origin }:
  Extract<Route.ComponentProps['loaderData'], { denied: null }> & { actionResult?: BriefReviewActionResult | ReissueResult }) {
  const language = useAppLanguage();
  const t = savedBriefCopy[language];
  const fileHref = localeHref(policyFileHref(workspaceId, file.id), language);
  const destination = localeHref(savedBriefHref(workspaceId, file.id, brief.id), language);
  const revisionHref = `${localeHref(policyBriefHref(workspaceId, file.id), language)}${language === 'fr' ? '&' : '?'}revision=${encodeURIComponent(brief.id)}`;
  const [copied, setCopied] = useState<boolean | null>(null);

  async function copyBrief() {
    try {
      await navigator.clipboard.writeText(brief.text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return <>
    <div className="policy-brief-preview-head policy-saved-brief-heading">
      <div>
        <h2 id="saved-brief-title" className="policy-file-page-title">{t.detail}</h2>
        {review.needsCorrection && <StatusBadge tone="warn">{t.review.needsReview}</StatusBadge>}
      </div>
      <Button type="button" size="touch" variant="outline" onPress={copyBrief}>{t.copy}</Button>
    </div>
    {copied !== null && <p className="policy-brief-save-feedback" role="status">{copied ? t.copied : t.manual}</p>}
    {copied === false && <label className="policy-saved-brief-heading">{t.plainText}
      <Textarea lang={brief.language} rows={8} readOnly value={brief.text} />
    </label>}
    <p className="muted">{t.authorship(brief.author)} · <time className="policy-brief-date"
      dateTime={new Date(brief.savedAt).toISOString()}>{formatSavedBriefTime(brief.savedAt, language)}</time> · {t[brief.language]}</p>
    <div className="policy-file-actions"><Link to={localeHref(savedBriefsHref(workspaceId, file.id), language)}>{t.list}</Link></div>
    <div className="workspace-section policy-brief-preview policy-brief-empty">
      <div className="policy-brief-content" lang={brief.language}>
        <PolicyBriefBody brief={brief.snapshot} title={brief.title} language={brief.language} />
      </div>
    </div>
    <BriefCorrectionReview review={review} candidates={candidates} language={language} fileHref={fileHref}
      destination={destination} actionResult={actionResult?.intent === 'reissue' ? undefined : actionResult} />
    {canCreateRevision && <section className="workspace-section" aria-labelledby="saved-brief-revision">
      <h2 id="saved-brief-revision">{t.revisionTitle}</h2>
      <p className="muted">{t.revisionHint}</p>
      <Link to={revisionHref}>{t.openRevision}</Link>
    </section>}
    <BriefShareManager workspaceId={workspaceId} fileId={file.id} briefId={brief.id} briefLanguage={brief.language} shares={shares}
      canPublishInternal={canPublishInternal} canPublishExternal={canPublishExternal} lifetimeDays={lifetimeDays} now={now} needsCorrection={review.needsCorrection} origin={origin} />
    <BriefShareReplacement options={reissueOptions} destination={destination} briefLanguage={brief.language}
      lifetimeDays={lifetimeDays} actionResult={actionResult?.intent === 'reissue' ? actionResult : undefined} origin={origin} />
  </>;
}

export default function PolicySavedBrief({ loaderData, actionData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={savedBriefCopy[language].detail} language={language} level="h2" />;
  const actionResult = actionData && 'intent' in actionData ? actionData : undefined;
  return <SavedBriefContent key={JSON.stringify([loaderData.workspaceId, loaderData.file.id, loaderData.brief.id])}
    {...loaderData} actionResult={actionResult} />;
}
