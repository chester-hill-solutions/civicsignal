import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PUBLIC_ORIGIN } from '../scripts/lib/public-endpoints';

/**
 * The one public surface invariant (docs/PUBLIC-SURFACE.md).
 *
 * CivicSignal has exactly one public hostname:
 * https://civicsignal.chesterhillsolutions.ca. Every other Worker, container
 * and route is private. This test fails when a committed config would let the
 * next deploy re-open a surface, or when product code points at a straggler.
 */
const root = process.cwd();
const skip = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.wrangler', '.cloudflare', 'vendor', '.agents', '.codex', '.opencode', '.board', '.repl']);
const ALLOWED_HOST = 'civicsignal.chesterhillsolutions.ca';
const HOME_SERVICE = 'civicsignal-home';

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (skip.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

/** The repo's wrangler configs use line comments and trailing commas. */
export function parseJsonc(text: string): unknown {
  const stripped = text
    .replace(/^\s*\/\/.*$/gmu, '')
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/,(\s*[}\]])/gu, '$1');
  return JSON.parse(stripped);
}

interface WranglerConfig {
  name?: string;
  workers_dev?: boolean;
  preview_urls?: boolean;
  routes?: { pattern?: string; custom_domain?: boolean }[];
  triggers?: { routes?: unknown[] };
}

const wranglerFiles = walk(root).filter(path => /(^|\/)wrangler\.(jsonc|json)$/u.test(path));
const cfConfigFiles = walk(root).filter(path => /(^|\/)cloudflare\.config\.ts$/u.test(path));

function configs(): { file: string; config: WranglerConfig }[] {
  return wranglerFiles
    .map(file => ({ file, config: parseJsonc(readFileSync(file, 'utf8')) as WranglerConfig }))
    .filter(({ config }) => config.name?.startsWith('civicsignal'));
}

describe('one public surface: wrangler configs', () => {
  it('finds the CivicSignal configs it is meant to police', () => {
    expect(configs().length).toBeGreaterThan(25);
    expect(configs().some(({ config }) => config.name === HOME_SERVICE)).toBe(true);
  });

  it.each(configs().map(({ file }) => relative(root, file)))('%s declares a private Worker', (file) => {
    const config = parseJsonc(readFileSync(join(root, file), 'utf8')) as WranglerConfig;
    expect(config.workers_dev, `${file} must set workers_dev:false`).toBe(false);
    expect(config.preview_urls, `${file} must set preview_urls:false`).toBe(false);
  });

  it.each(configs().map(({ file }) => relative(root, file)))('%s claims no route except the Home custom domain', (file) => {
    const config = parseJsonc(readFileSync(join(root, file), 'utf8')) as WranglerConfig;
    expect(config.triggers?.routes ?? []).toEqual([]);
    for (const route of config.routes ?? []) {
      expect(config.name, `${file} must not route a non-Home Worker`).toBe(HOME_SERVICE);
      expect(route.custom_domain, `${file} may only use a custom domain`).toBe(true);
      expect(route.pattern).toBe(ALLOWED_HOST);
    }
  });

  it(`pins the surface origin to ${PUBLIC_ORIGIN}`, () => {
    expect(PUBLIC_ORIGIN).toBe(`https://${ALLOWED_HOST}`);
    const home = configs().find(({ config }) => config.name === HOME_SERVICE)?.config;
    expect(home?.routes).toEqual([{ pattern: ALLOWED_HOST, custom_domain: true }]);
  });
});

describe('one public surface: cf configs', () => {
  it('finds the cf-converted CivicSignal projects', () => {
    const names = cfConfigFiles.map(file => readFileSync(file, 'utf8')).filter(text => text.includes('civicsignal'));
    expect(names.length).toBeGreaterThan(2);
  });

  it.each(cfConfigFiles.filter(file => readFileSync(file, 'utf8').includes('civicsignal')).map(file => relative(root, file)))(
    '%s leaves the Worker private', (file) => {
      const text = readFileSync(join(root, file), 'utf8');
      expect(text).toMatch(/workersDev:\s*false/u);
      expect(text).not.toMatch(/workersDev:\s*true/u);
      expect(text).not.toMatch(/previews?:\s*(true|\[)/u);
      expect(text).not.toMatch(/customDomains?:/u);
      expect(text).not.toMatch(/routes:\s*\[/u);
      expect(text).not.toMatch(/\.workers\.dev/u);
    });
});

describe('one public surface: no straggler hostnames in product code', () => {
  const strays = [
    ['api', 'civicsignal', 'chesterhillsolutions', 'ca'].join('.'),
    ['civicsignal-encoder', 'chester-hill-solutions', 'workers', 'dev'].join('.'),
    ['preview-home-member-gazette', 'chester-hill-solutions', 'workers', 'dev'].join('.'),
    ['preview-policy-feed-semantic', 'chester-hill-solutions', 'workers', 'dev'].join('.'),
  ];
  const files = [...walk(join(root, 'src')), ...walk(join(root, 'services')), ...walk(join(root, 'scripts')), ...walk(join(root, 'ops')), ...walk(join(root, 'tools')),
    join(root, 'wrangler.jsonc')].filter(path => /\.(ts|tsx|json|jsonc|mjs)$/u.test(path));

  it.each(strays)('no committed source points at %s', (stray) => {
    const offenders = files
      .filter(path => !path.includes('public-surface.test.ts'))
      .filter(path => readFileSync(path, 'utf8').includes(stray))
      .map(path => relative(root, path));
    expect(offenders).toEqual([]);
  });
});