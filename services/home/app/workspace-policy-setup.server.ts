import { createSearchParams, getOptionalStringParam } from '@chester-hill-solutions/search-params';
import { data, redirect, type ActionFunctionArgs, type LoaderFunctionArgs } from 'react-router';
import { z } from 'zod';
import { RequestInputError } from '../../../src/http';
import { PolicyFileError } from '../../../src/web/policy-files.server';
import { previewPolicySetup } from '../../../src/web/policy-setup-preview';
import { createPolicySetups, PolicySetupAvailabilityError } from '../../../src/web/policy-setup.server';
import { policySetupDraftSchema, readyPolicySetupDraftSchema, type PolicySetupDraft } from '../../../src/web/policy-setup';
import { WorkspaceAccessError, type ResolvedWorkspace } from '../../../src/web/workspace-access.server';
import { readWorkspaceSetupSources } from '../../../src/web/workspace-library.server';
import { appEnv } from './env.server';
import { featureDenial, featureState, requireFeature, resolvedWorkspace, workspaceGate } from './middleware.server';
import { languageFromParams, localeHref } from './language-path';
import { policyFileHref, policySetupHref } from './workspace-paths';
import { workspaceGazetteRequest } from './workspace-gazette.server';
import { readWorkspaceForm, workspaceReadError } from './workspace.server';

type SetupStage = 'edit' | 'review';
type EditFields = Record<keyof PolicySetupDraft, string>;
type SetupResponse = { error: 'invalid' | 'conflict' | 'unavailable' | 'availabilityChanged'; fields?: EditFields; issues?: (keyof EditFields)[] };
export type PolicySetupAutosaveResponse =
  | { ok: true; version: number; updatedAt: number }
  | { ok: false; error: 'invalid' | 'conflict' | 'unavailable' };

const idSchema = z.uuid();
const versionSchema = z.string().regex(/^(?:[1-9]\d{0,8})?$/u).transform(value => value ? Number(value) : null);
const editSchema = z.strictObject({ intent: z.enum(['save', 'review', 'autosave']), draftId: idSchema, version: versionSchema,
  title: z.string(), question: z.string(), termEn: z.string(), termFr: z.string(), exclusionsEn: z.string(), exclusionsFr: z.string() });
const confirmSchema = z.strictObject({ intent: z.literal('confirm'), draftId: idSchema, version: versionSchema,
  reviewedGazette: z.enum(['0', '1']).transform(value => value === '1') });
const fieldNames = ['title', 'question', 'termEn', 'termFr', 'exclusionsEn', 'exclusionsFr'] as const;

function inputFields(form: FormData): EditFields {
  const field = (name: keyof EditFields) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };
  return { title: field('title'), question: field('question'), termEn: field('termEn'), termFr: field('termFr'),
    exclusionsEn: field('exclusionsEn'), exclusionsFr: field('exclusionsFr') };
}

function setupStage(wantsReview: boolean, draft: PolicySetupDraft | undefined): SetupStage {
  return wantsReview && readyPolicySetupDraftSchema.safeParse(draft).success ? 'review' : 'edit';
}

function setupLocation(workspaceId: string, language: 'en' | 'fr', draftId: string, stage: SetupStage, saved = false) {
  const query = createSearchParams({ lang: language === 'fr' ? 'fr' : null, draft: draftId,
    step: stage === 'review' ? stage : null, saved: saved ? 1 : null });
  return `${policySetupHref(workspaceId)}?${query}`;
}

export async function loadPolicySetup({ context, url }: LoaderFunctionArgs) {
  const env = context.get(appEnv);
  const gate = workspaceGate(context);
  const { headers, database } = gate;
  const workspaceId = gate.workspaceId;
  const draftId = getOptionalStringParam(url.searchParams, 'draft');
  if (!workspaceId || (draftId && !idSchema.safeParse(draftId).success)) throw new Response(null, { status: 404, headers });
  const actor = { workspaceId, userId: gate.userId };
  const language = languageFromParams(url.searchParams);
  const resolved = resolvedWorkspace(gate);
  try {
    const startNew = url.searchParams.get('new') === '1';
    const saved = startNew ? null : await createPolicySetups(database).read(actor, draftId ?? undefined, resolved);
    if (saved?.confirmation) return redirect(localeHref(policyFileHref(workspaceId, saved.confirmation.fileId), language), { headers });
    const stage = setupStage(url.searchParams.get('step') === 'review', saved?.draft);
    const gazetteAvailable = Boolean(await workspaceGazetteRequest(env, workspaceGate(context)));
    const preview = stage === 'review' && saved ? await reviewPolicySetup(database, actor, saved.draft, resolved) : null;
    const denied = featureDenial(context, 'workspace.setup');
    if (denied) return data({ denied, workspaceId }, { headers });
    const autosaveAvailable = gate.canWritePolicy && featureState(context, 'workspace.drafts').allowed;
    return data({ workspaceId, stage, draftId: saved?.id ?? crypto.randomUUID(), saved, preview, gazetteAvailable, startNew,
      autosaveAvailable, denied: null, showSaved: Boolean(saved && stage === 'edit' && url.searchParams.get('saved') === '1') }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

async function reviewPolicySetup(database: D1Database, actor: { workspaceId: string; userId: string },
  draft: PolicySetupDraft, resolved?: ResolvedWorkspace) {
  if (!draft.termEn && !draft.termFr) return null;
  const page = await readWorkspaceSetupSources(database, actor, resolved);
  return previewPolicySetup(draft, page.items, page.hasNext);
}

const exclusionLines = (value: string) => value.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);

function draftInput(fields: EditFields) {
  return { ...fields, exclusionsEn: exclusionLines(fields.exclusionsEn), exclusionsFr: exclusionLines(fields.exclusionsFr) };
}

function draftError(error: z.ZodError, fields: EditFields, headers: Headers) {
  const issues = fieldNames.filter(field => error.issues.some(issue => issue.path[0] === field));
  return data<SetupResponse>({ error: 'invalid', fields, issues }, { status: 400, headers });
}

function submitError(error: unknown, fields: EditFields | undefined, headers: Headers) {
  if (error instanceof Response) throw error;
  if (error instanceof PolicySetupAvailabilityError) return data<SetupResponse>({ error: 'availabilityChanged' }, { status: error.status, headers });
  const status = error instanceof RequestInputError || error instanceof PolicyFileError || error instanceof WorkspaceAccessError ? error.status : 503;
  if (status === 403 || status === 404) throw new Response(null, { status, headers });
  const kind = status === 409 ? 'conflict' : status === 400 || status === 413 ? 'invalid' : 'unavailable';
  return data<SetupResponse>({ error: kind, fields }, { status, headers });
}

function autosaveError(error: unknown, headers: Headers) {
  if (error instanceof Response) throw error;
  const status = error instanceof RequestInputError || error instanceof PolicyFileError || error instanceof WorkspaceAccessError ? error.status : 503;
  if (status === 403 || status === 404) throw new Response(null, { status, headers });
  const kind = status === 409 ? 'conflict' : status === 400 || status === 413 ? 'invalid' : 'unavailable';
  return data<PolicySetupAutosaveResponse>({ ok: false, error: kind }, { status, headers });
}

export async function submitPolicySetup({ context, request, url }: ActionFunctionArgs) {
  requireFeature(context, 'workspace.setup');
  const env = context.get(appEnv);
  const gate = workspaceGate(context);
  // A copy: this action sets Allow on the 405, and revalidation loaders in the
  // same request share the gate headers.
  const headers = new Headers(gate.headers);
  const database = gate.database;
  const access = gate.access;
  if (request.method !== 'POST') {
    headers.set('Allow', 'POST');
    throw new Response(null, { status: 405, headers });
  }
  const workspaceId = gate.workspaceId;
  const actor = { workspaceId, userId: gate.userId };
  const language = languageFromParams(url.searchParams);
  let fields: EditFields | undefined;
  let autosave = false;
  try {
    await access.requireWorkspace(actor, 'write-policy');
    const form = await readWorkspaceForm(request);
    const intent = form.get('intent');
    autosave = intent === 'autosave';
    if (intent === 'save' || autosave) requireFeature(context, 'workspace.drafts');
    const entries = Array.from(form.entries());
    if (new Set(entries.map(([key]) => key)).size !== entries.length) throw new RequestInputError('Use each field once.');
    const object = Object.fromEntries(entries);
    const setups = createPolicySetups(database);
    if (intent === 'confirm') {
      const parsed = confirmSchema.safeParse(object);
      if (!parsed.success || parsed.data.version === null) return data<SetupResponse>({ error: 'invalid' }, { status: 400, headers });
      const confirmed = await setups.confirm({ ...actor, draftId: parsed.data.draftId, expectedVersion: parsed.data.version,
        gazetteAvailable: Boolean(await workspaceGazetteRequest(env, workspaceGate(context))), reviewedGazetteAvailable: parsed.data.reviewedGazette });
      return redirect(localeHref(policyFileHref(workspaceId, confirmed.fileId), language), { status: 303, headers });
    }
    fields = inputFields(form);
    const submitted = editSchema.safeParse(object);
    if (!submitted.success) {
      if (autosave) return data<PolicySetupAutosaveResponse>({ ok: false, error: 'invalid' }, { status: 400, headers });
      return draftError(submitted.error, fields, headers);
    }
    const wantsReview = submitted.data.intent === 'review';
    const wantsAutosave = submitted.data.intent === 'autosave';
    const parsed = (wantsReview ? readyPolicySetupDraftSchema : policySetupDraftSchema).safeParse(draftInput(fields));
    if (!parsed.success) {
      if (wantsAutosave) return data<PolicySetupAutosaveResponse>({ ok: false, error: 'invalid' }, { status: 400, headers });
      return draftError(parsed.error, fields, headers);
    }
    const saved = await setups.save({ ...actor, draftId: submitted.data.draftId,
      expectedVersion: submitted.data.version, draft: parsed.data });
    if (wantsAutosave) return data<PolicySetupAutosaveResponse>({ ok: true, version: saved.version, updatedAt: saved.updatedAt }, { headers });
    return redirect(setupLocation(workspaceId, language, saved.id, wantsReview ? 'review' : 'edit', !wantsReview), { status: 303, headers });
  } catch (error) {
    if (autosave) return autosaveError(error, headers);
    return submitError(error, fields, headers);
  }
}
