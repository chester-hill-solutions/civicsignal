import { useState } from 'react';
import { data, Link } from 'react-router';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createSavedPolicyBriefs } from '../../../../src/web/policy-saved-briefs.server';
import { Button } from '../../components/ui/button';
import { Textarea } from '../../components/ui/textarea';
import { appEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, workspaceGate } from '../middleware.server';
import { PolicyBriefBody } from '../policy-brief-body';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { formatSavedBriefTime, savedBriefCopy } from '../saved-brief-copy';
import { policyFileHref, savedBriefsHref } from '../workspace-copy';
import { workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-saved-brief';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.brief')];

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const denied = featureDenial(context, 'workspace.brief');
  if (denied) return data({ denied, workspaceId: params.workspaceId }, { headers: workspaceGate(context).headers });
  const { user, database, headers } = await workspaceRequest(context.get(appEnv), request, url);
  const actor = { ...params, userId: user.id };
  try {
    const { workspace, file } = await createPolicyFiles(database).readFile(actor);
    const brief = await createSavedPolicyBriefs(database).read(actor);
    return data({ workspaceId: workspace.id, file, brief, denied: null }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${savedBriefCopy[languageFromParams(new URLSearchParams(location.search))].detail} · CivicSignal` }];
}

function SavedBriefContent({ workspaceId, file, brief }: Extract<Route.ComponentProps['loaderData'], { denied: null }>) {
  const language = useAppLanguage();
  const t = savedBriefCopy[language];
  const [copied, setCopied] = useState<boolean | null>(null);

  async function copyBrief() {
    try {
      await navigator.clipboard.writeText(brief.text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return <section className="workspace-page policy-file" aria-labelledby="saved-brief-title">
    <header className="workspace-file-heading policy-brief-empty">
      <Link to={localeHref(policyFileHref(workspaceId, file.id), language)}>{file.title}</Link>
      <div className="policy-brief-preview-head policy-saved-brief-heading">
        <h1 id="saved-brief-title">{t.detail}</h1>
        <Button type="button" size="touch" variant="outline" onPress={copyBrief}>{t.copy}</Button>
      </div>
      <p className="policy-brief-save-feedback" role="status">{copied === true ? t.copied : copied === false ? t.manual : ''}</p>
      {copied === false && <label className="policy-saved-brief-heading">{t.plainText}
        <Textarea lang={brief.language} rows={8} readOnly value={brief.text} />
      </label>}
      <p className="muted">{t.authorship(brief.author)} · <time className="policy-brief-date"
        dateTime={new Date(brief.savedAt).toISOString()}>{formatSavedBriefTime(brief.savedAt, language)}</time> · {t[brief.language]}</p>
      <div className="policy-file-actions"><Link to={localeHref(savedBriefsHref(workspaceId, file.id), language)}>{t.list}</Link></div>
    </header>
    <div className="workspace-section policy-brief-preview policy-brief-empty">
      <div className="policy-brief-content" lang={brief.language}>
        <PolicyBriefBody brief={brief.snapshot} title={brief.title} language={brief.language} heading="h2" />
      </div>
    </div>
  </section>;
}

export default function PolicySavedBrief({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={savedBriefCopy[language].detail} language={language} />;
  return <SavedBriefContent key={JSON.stringify([loaderData.workspaceId, loaderData.file.id, loaderData.brief.id])} {...loaderData} />;
}
