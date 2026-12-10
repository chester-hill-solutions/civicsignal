/**
 * One main landmark per public procurement page.
 *
 * The repository has no DOM test infrastructure, so this is a source contract:
 * AppShell owns the single <main id="main-content"> and the procurement routes
 * must not render a second one. Nested or duplicate main landmarks break the
 * skip link target and landmark navigation.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const shell = source('services/home/components/ui/app-shell.tsx');
const routes: [string, string][] = [
  ['procurement entry', 'services/home/app/routes/procurement-entry.tsx'],
  ['procurement record', 'services/home/app/procurement-chain.tsx'],
  ['procurement public brief', 'services/home/app/routes/procurement-brief-public.tsx'],
];

describe('procurement landmarks', () => {
  it('app-shell owns exactly one main landmark and one main-content id', () => {
    expect(shell.match(/<main\b/g) ?? []).toHaveLength(1);
    expect(shell.match(/id="main-content"/g) ?? []).toHaveLength(1);
    expect(shell).toMatch(/<main\s+id="main-content"\s+tabIndex=\{-1\}/);
    // The skip link still points at the one main.
    expect(shell.match(/href="#main-content"/g) ?? []).toHaveLength(1);
  });

  for (const [name, path] of routes) {
    it(`${name} renders no main landmark and no main-content id of its own`, () => {
      const file = source(path);
      expect(file).not.toMatch(/<main\b/);
      expect(file).not.toContain('main-content');
    });
  }

  it('keeps the route surface classes and language attributes on the replacement div', () => {
    expect(source('services/home/app/routes/procurement-entry.tsx')).toContain('<div className="workspace-surface">');
    expect(source('services/home/app/routes/procurement-brief-public.tsx')).toContain('<div className="workspace-surface" lang={lang}>');
    expect(source('services/home/app/procurement-chain.tsx')).toContain('<div className="proc-record" lang={view.lang}>');
  });

  it('renders the record page inside the shell that owns the main', () => {
    const record = source('services/home/app/routes/procurement-record.tsx');
    expect(record).toContain('<CivicSignalShell>');
    expect(record).toContain('<ProcurementRecordPage view={view} />');
  });
});
