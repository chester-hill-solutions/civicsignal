import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { policyFileTabLabels } from '../services/home/app/policy-file-copy';
import { policyFileTabActive, policyFileTabs } from '../services/home/app/workspace-copy';

const source = (path: string) => readFileSync(new URL(`../services/home/app/${path}`, import.meta.url), 'utf8');

const children = [
  'policy-file.tsx', 'policy-brief.tsx', 'policy-saved-briefs.tsx', 'policy-saved-brief.tsx',
  'policy-watch.tsx', 'policy-gazette.tsx', 'policy-file-settings.tsx',
];

describe('policy-file route tree', () => {
  const routesSource = source('routes.ts');
  const layoutStart = routesSource.indexOf("route('files/:fileId', 'routes/policy-file-layout.tsx', [");
  const layoutBlock = layoutStart < 0 ? '' : routesSource.slice(layoutStart, routesSource.indexOf(']),', layoutStart));

  it('nests all seven tab routes under the file layout', () => {
    expect(layoutStart).toBeGreaterThan(-1);
    for (const child of [
      "index('routes/policy-file.tsx')",
      "route('brief', 'routes/policy-brief.tsx')",
      "route('briefs', 'routes/policy-saved-briefs.tsx')",
      "route('briefs/:briefId', 'routes/policy-saved-brief.tsx')",
      "route('watch', 'routes/policy-watch.tsx')",
      "route('gazette', 'routes/policy-gazette.tsx')",
      "route('settings', 'routes/policy-file-settings.tsx')",
    ]) {
      expect(layoutBlock).toContain(child);
    }
  });

  it('leaves no flat file route beside the layout and keeps setup and the public share', () => {
    expect(routesSource).not.toMatch(/route\('files\/:fileId\//);
    expect(routesSource).toContain("route('files/setup', 'routes/workspace-policy-setup.tsx')");
    expect(routesSource).toContain("route('share/:token', 'routes/policy-file-share.tsx')");
  });
});

describe('policy-file tab active state', () => {
  const tabs = policyFileTabs('ws-1', 'file-1', 'en', { canWritePolicy: true });
  const tab = (key: (typeof tabs)[number]['key']) => {
    const found = tabs.find(item => item.key === key);
    if (!found) throw new Error(`Missing ${key} tab`);
    return found;
  };

  it('marks the file index only on the exact path', () => {
    expect(policyFileTabActive(tab('file').href, tab('file'))).toBe(true);
    expect(policyFileTabActive(`${tab('file').href}/briefs`, tab('file'))).toBe(false);
  });

  it('keeps Saved briefs current for the list and a saved brief detail', () => {
    expect(policyFileTabActive(tab('briefs').href, tab('briefs'))).toBe(true);
    expect(policyFileTabActive(`${tab('briefs').href}/brief-9`, tab('briefs'))).toBe(true);
    expect(policyFileTabActive(tab('watch').href, tab('briefs'))).toBe(false);
  });

  it('marks exactly one tab on each surface path', () => {
    const briefsBase = tab('briefs').href.replace(/\/briefs$/, '');
    const surfaces = [
      [tab('file').href, 'file'],
      // Every brief path keeps Briefs current, including /brief and the editor.
      [`${briefsBase}/brief`, 'briefs'],
      [tab('briefs').href, 'briefs'],
      [`${tab('briefs').href}/brief-9`, 'briefs'],
      [`${tab('briefs').href}/brief-9/edit`, 'briefs'],
      [tab('watch').href, 'watch'],
      [tab('gazette').href, 'gazette'],
      [tab('settings').href, 'settings'],
    ] as const;
    for (const [pathname, expected] of surfaces) {
      expect(tabs.filter(item => policyFileTabActive(pathname, item)).map(item => item.key)).toEqual([expected]);
    }
  });
});

describe('policy-file layout contract', () => {
  const layoutSource = source('routes/policy-file-layout.tsx');

  it('owns the single file h1, the purpose line and the tab rail', () => {
    expect(layoutSource.match(/<h1/g)).toHaveLength(1);
    expect(layoutSource).toContain('<h1 id="policy-file-title">{file.title}</h1>');
    expect(layoutSource).toContain('{setup?.draft.question.trim() || t.purposeFallback}');
    expect(layoutSource.match(/policy-file-tabs/g)).toHaveLength(1);
    expect(layoutSource).toContain('aria-label={t.sections}');
  });

  it('renders the child surface through an outlet', () => {
    expect(layoutSource).toContain('<Outlet />');
  });

  it('keeps Settings writer-gated in the tab rail', () => {
    expect(layoutSource).toContain('policyFileTabs(workspace.id, file.id, language, { canWritePolicy: workspace.canWritePolicy })');
    expect(layoutSource).toContain('return policyFileTabLabels[language][key];');
  });

  it('owns the primary action ladder instead of the children', () => {
    expect(layoutSource).toContain('if (!workspace.canWritePolicy) return null;');
    expect(layoutSource).toContain('if (!setup) return <Link');
    expect(layoutSource).toContain('if (briefReady) return <Link');
    expect(layoutSource).toContain('if (!isIndex) return null;');
    expect(layoutSource).toContain("document.getElementById('evidence-finder')");
    expect(layoutSource).toContain("window.dispatchEvent(new Event('civicsignal:note-focus'))");
  });

  it('demotes a child-feature denial under the layout h1', () => {
    for (const child of children) {
      expect(source(`routes/${child}`)).toMatch(/<FeatureDenied[^>]*level="h2"/);
    }
    expect(layoutSource).toMatch(/<FeatureDenied/);
    expect(layoutSource).not.toContain('level="h2"');
    const denial = source('feature-denial.tsx');
    expect(denial).toMatch(/level\?: 'h1' \| 'h2'/);
    expect(denial).toContain("level = 'h1'");
    expect(denial).toContain('const Title = level;');
    expect(denial).toContain('<Title id="feature-denied-title">{title}</Title>');
  });

  it('renders no h1 or file-title header from a child route', () => {
    for (const child of children) {
      const childSource = source(`routes/${child}`);
      expect(childSource).not.toMatch(/<h1[\s>]/);
      expect(childSource).not.toContain('workspace-file-heading');
      expect(childSource).not.toContain('policy-file-tabs');
      expect(childSource).not.toContain('id="policy-file-title"');
    }
  });

  it('starts each tab page at h2 and nests its sections as h3', () => {
    const settings = source('routes/policy-file-settings.tsx');
    expect(settings).toMatch(/<h2[^>]*id="policy-file-settings-title"/);
    for (const id of ['watch-setup-title', 'linked-records-title', 'shares-title']) {
      expect(settings).toContain(`<h3 id="${id}">`);
    }
    expect(source('routes/policy-watch.tsx')).toMatch(/<h2[^>]*id="watch-title"/);
    expect(source('routes/policy-watch.tsx')).toContain('<h3 id="watch-results-title">');
    expect(source('routes/policy-gazette.tsx')).toMatch(/<h2[^>]*id="gazette-title"/);
    expect(source('routes/policy-gazette.tsx')).toContain('<h3 id="gazette-review-title">');
    expect(source('routes/policy-saved-briefs.tsx')).toMatch(/<h2[^>]*id="saved-briefs-title"/);
    expect(source('routes/policy-saved-brief.tsx')).toMatch(/<h2[^>]*id="saved-brief-title"/);
    expect(source('routes/policy-brief.tsx')).toMatch(/<h2[^>]*id="brief-title"/);
    expect(source('routes/policy-brief.tsx')).toContain('<h3 id="brief-preview-title">');
  });
});

describe('policy-file shared labels', () => {
  it('keeps one bilingual source with identical EN/FR key sets', () => {
    expect(Object.keys(policyFileTabLabels.fr).sort()).toEqual(Object.keys(policyFileTabLabels.en).sort());
    expect(policyFileTabLabels.en).toEqual({
      file: 'File', briefs: 'Briefs', watch: 'Followed provisions', gazette: 'Canada Gazette', settings: 'Settings',
    });
    expect(policyFileTabLabels.fr).toEqual({
      file: 'Dossier', briefs: 'Notes de breffage', watch: 'Dispositions suivies',
      gazette: 'Gazette du Canada', settings: 'Réglages',
    });
  });

  it('is the only label source the layout imports', () => {
    const layoutSource = source('routes/policy-file-layout.tsx');
    expect(layoutSource).toContain("import { policyFileTabLabels } from '../policy-file-copy';");
    expect(layoutSource).not.toMatch(/from '\.\/(policy-file|policy-watch|policy-gazette)'/);
  });

  it('keeps watch and gazette page titles on the shared labels', () => {
    expect(source('routes/policy-watch.tsx')).toContain('title: policyFileTabLabels.en.watch');
    expect(source('routes/policy-watch.tsx')).toContain('title: policyFileTabLabels.fr.watch');
    expect(source('routes/policy-gazette.tsx')).toContain('title: policyFileTabLabels.en.gazette');
    expect(source('routes/policy-gazette.tsx')).toContain('title: policyFileTabLabels.fr.gazette');
  });
});
