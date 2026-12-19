import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error The tooling tsconfig omits JSX; Vitest transforms this route module.
import { policyGazetteAddToBriefHref } from '../services/home/app/routes/policy-gazette';

const viewSource = readFileSync(new URL('../services/home/app/policy-gazette-view.tsx', import.meta.url), 'utf8');
const routeSource = readFileSync(new URL('../services/home/app/routes/policy-gazette.tsx', import.meta.url), 'utf8');
const addForm = viewSource.slice(viewSource.indexOf('function AddToBrief'), viewSource.indexOf('function GazetteDate'));
const laneInputs = viewSource.slice(viewSource.indexOf('function LaneInputs'), viewSource.indexOf('function CheckLane'));
const addAction = routeSource.slice(routeSource.indexOf("if (intent === 'add-reference-to-brief')"),
  routeSource.indexOf('const parsed = await validateFormData(gazetteWatchForm'));

describe('M15 Gazette Add to brief', () => {
  it('only renders for a writable current lane event with a durable page position', () => {
    expect(viewSource).toContain('canAddToBrief && page.language === watch.language');
    expect(viewSource).toContain('watch.pageId !== null && watch.pageId.length > 0 && watch.version.length > 0');
    expect(viewSource).toContain('event.eventKey.length > 0 && event.durableIdentity !== undefined && event.durableIdentity.position > 0');
    expect(viewSource).toContain('<AddToBrief destination={destination} watch={watch} pageId={watch.pageId}');
    expect(addForm).toContain('intent="add-reference-to-brief"');
  });

  it('posts only the current lane and event pointer, with EN/FR pending and failure feedback', () => {
    expect(laneInputs).toContain('name="language"');
    expect(laneInputs).toContain('name="version"');
    expect(addForm).toContain('name="pageId"');
    expect(addForm).toContain('name="eventKey"');
    expect(addForm).not.toMatch(/name="(?:title|url|citation|part|publicationDate|observedAt)"/u);
    expect(addForm).toContain('t.addingToBrief');
    expect(addForm).toContain('t.addToBriefFailed');
    expect(viewSource).toContain("addToBrief: 'Add to brief'");
    expect(viewSource).toContain("addToBrief: 'Ajouter à la note de breffage'");
    expect(viewSource).toContain('intent="save-reference"');
  });

  it('gates writers, resolves the event server-side and redirects using only its canonical source key', () => {
    expect(routeSource).toContain('await createPolicyFiles(database).requireLookupAccess(actor)');
    expect(addAction).toContain('validateFormData(gazetteSaveForm, form)');
    expect(addAction).toContain('gazette.addReferenceToBrief({ ...actor, ...parsed.data })');
    expect(addAction).toContain('added.sourceKey');
    expect(addAction).not.toMatch(/workspaceGazetteRequest|\.saveReference\(/u);
    expect(routeSource).toContain("target.searchParams.set('add', sourceKey)");
  });

  it('gates Add on the brief feature and keeps Prepare brief visible for an empty file', () => {
    const briefCta = routeSource.slice(routeSource.indexOf('{canBrief && workspace.canWritePolicy'), routeSource.indexOf('</header>'));

    expect(addAction).toContain("requireFeature(context, 'workspace.brief')");
    expect(routeSource).toContain("featureState(context, 'workspace.brief').allowed");
    expect(routeSource).toContain('canAddToBrief: canBrief && page.workspace.canWritePolicy');
    expect(viewSource).toContain('canAddToBrief && page.language === watch.language');
    expect(briefCta).toContain('{t.brief}');
    expect(briefCta).not.toContain('savedKeys.length');
  });

  it('keeps Gazette review primary and watch terms in a quiet disclosure', () => {
    expect(viewSource).toContain('<details className="gazette-terms-disclosure">');
    expect(viewSource).toContain('<summary>{t.terms}</summary>');
    expect(viewSource).not.toContain('watch-card');
    expect(routeSource).toContain('className="policy-gazette-surface"');
    expect(routeSource.indexOf('gazette-review-title')).toBeLessThan(routeSource.indexOf('<GazetteTerms'));
  });

  it('preserves French locale while encoding the canonical key as the only Add query value', () => {
    const sourceKey = JSON.stringify(['gazette', 'native-record', 'a'.repeat(64),
      'source-feed-metadata-fingerprint-v1', 'fr']);
    const href = policyGazetteAddToBriefHref(
      new URL('https://civicsignal.test/workspaces/workspace-id/files/file-id/gazette?lang=fr'),
      'workspace-id', 'file-id', sourceKey,
    );
    const target = new URL(href, 'https://civicsignal.test');

    expect(target.pathname).toBe('/workspaces/workspace-id/files/file-id/brief');
    expect(target.searchParams.get('lang')).toBe('fr');
    expect(target.searchParams.get('add')).toBe(sourceKey);
    expect([...target.searchParams.keys()].sort()).toEqual(['add', 'lang']);
  });
});
