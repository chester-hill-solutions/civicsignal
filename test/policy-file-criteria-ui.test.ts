import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('in-place policy-file criteria editor contract', () => {
  const routeSource = readFileSync(new URL('../services/home/app/routes/policy-file.tsx', import.meta.url), 'utf8');
  const editorSource = readFileSync(new URL('../services/home/app/policy-file-criteria.tsx', import.meta.url), 'utf8');
  const criteriaAction = routeSource.slice(routeSource.indexOf('async function submitCriteriaIntent'),
    routeSource.indexOf('export async function loader'));

  it('localizes criteria controls and makes an in-place, audited edit without a title or draft field', () => {
    expect(editorSource).toContain('en: {');
    expect(editorSource).toContain('fr: {');
    expect(editorSource).toContain('name="question"');
    expect(editorSource).toContain('name="termEn"');
    expect(editorSource).toContain('name="termFr"');
    expect(editorSource).toContain('name="exclusionsEn"');
    expect(editorSource).toContain('name="exclusionsFr"');
    expect(editorSource).toContain('name="expectedRevisionId"');
    expect(editorSource).toContain('name="expectedVersion"');
    expect(editorSource).toContain('name="operationId"');
    expect(editorSource).toContain('name="reason"');
    expect(editorSource).not.toContain('name="title"');
    expect(editorSource).toContain('same file');
    expect(editorSource).toContain('operationId');
    expect(routeSource).toContain('await createPolicyFiles(database).requireLookupAccess(actor)');
    expect(routeSource).toContain('return createPolicyFileCriteria(database).read(actor)');
  });

  it('keeps preview local, bounded, and honest about unknown deltas and missing history', () => {
    expect(criteriaAction).toContain("service.preview({ ...actor, ...parsed.data })");
    expect(criteriaAction).not.toContain('workspaceApiRequest');
    expect(criteriaAction).not.toContain('workspaceGazetteRequest');
    expect(criteriaAction).not.toContain('fetch(');
    expect(routeSource).toContain('const feedEnabled = !criteriaEditMode && featureState(context, \'workspace.file_feed\').allowed');
    expect(routeSource).toContain('const committeeRequest = feedEnabled');
    expect(editorSource).toContain('preview.window.from');
    expect(editorSource).toContain('preview.window.through');
    expect(editorSource).toContain('preview.knownCurrentRevisionMatches');
    expect(editorSource).toContain("preview.delta.status === 'unchanged' ? '0' : t.unknown");
    expect(editorSource).toContain('preview.retainedEventCount === 0 || preview.window.days === 0');
    expect(editorSource).toContain('Partial and incomplete preview — not a live check or an all-clear.');
    expect(editorSource).toContain('ce n’est ni une vérification en direct ni un bilan sans changement');
    expect(editorSource).toContain('Source content is not retained in Home history');
    expect(editorSource).toContain('Nonmatching source candidates are not retained in Home history');
  });

  it('uses the current criteria revision for both refreshed server feed scope and client feed matching', () => {
    expect(routeSource).toContain('const feedCriteria = fileCriteria?.revision.criteria ?? setup?.draft');
    expect(routeSource).toContain('criteria: feedCriteria ?? undefined');
    expect(routeSource).toContain("criteria={{ question: feedCriteria?.question ?? '', termEn: feedCriteria?.termEn ?? '', termFr: feedCriteria?.termFr ?? '' }}");
    expect(routeSource).toContain('const feedEnabled = !criteriaEditMode && featureState(context, \'workspace.file_feed\').allowed');
    expect(routeSource).toContain('const committeeRequest = feedEnabled');
  });

  it('enforces future-only acknowledgement before save and leaves stale saves for explicit review', () => {
    const acknowledgement = criteriaAction.indexOf("form.get('futureOnlyAcknowledged') !== 'yes'");
    const save = criteriaAction.indexOf('await service.save');
    expect(acknowledgement).toBeGreaterThan(-1);
    expect(acknowledgement).toBeLessThan(save);
    expect(criteriaAction).toContain("state: 'ack-required'");
    expect(criteriaAction).toContain("state: 'stale'");
    expect(editorSource).toContain('futureOnlyAcknowledged');
    expect(editorSource).toContain('no historical backfill');
    expect(editorSource).toContain('Saving does not start a check or send notifications');
    expect(editorSource).toContain('reloadDocument to={reloadHref}');
    expect(routeSource).toContain('fileCriteria, criteriaEditMode, criteriaOperationId');
    expect(routeSource).toContain("formData?.get('intent') === 'criteria-save'");
  });

  it('keeps actions behind the route dispatcher without disturbing file-history actions', () => {
    expect(routeSource).toContain("if (intent === 'criteria-preview' || intent === 'criteria-save')");
    expect(routeSource).toContain("if (options.intent === 'mark-history-page-read') return submitHistoryPageRead(options)");
    expect(routeSource).toContain('markPolicyFileHistoryPageRead(options.database, options.actor, options.url, options.form)');
    expect(editorSource).toContain('aria-labelledby={');
    expect(editorSource).toContain('role={errorNotice ? \'alert\' : \'status\'}');
    expect(editorSource).toContain('noticeRef.current?.focus()');
    expect(editorSource).toContain('type="submit" name="intent" value="criteria-preview"');
    expect(editorSource).toContain('<fetcher.Form method="post" action={action} noValidate');
    expect(editorSource).toContain('type="submit" name="intent" value="criteria-save"');
    expect(editorSource).toContain('<dt>{t.coverage}</dt><dd>{t.notChecked}</dd>');
    expect(editorSource).not.toContain('<dt>{t.notChecked}</dt><dd>{t.notChecked}</dd>');
  });
});
