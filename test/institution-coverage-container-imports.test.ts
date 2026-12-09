import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { missingImports } from '../services/institution-coverage/container/check-imports';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'ic-container-imports-'));
  roots.push(root);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), body);
  }
  return root;
}

describe('container import closure', () => {
  it('covers every relative import reachable from the serving-check entrypoint', () => {
    // The real Dockerfile COPY list is the assertion: this is the check that
    // would have failed when workspace-statute.server.ts was not carried.
    expect(missingImports({
      root: process.cwd(),
      entries: ['test/endpoints.test.ts'],
      dockerfile: 'services/institution-coverage/Dockerfile',
      context: process.cwd(),
    })).toEqual([]);
  }, 30_000);

  it('names the missing module and the file that imports it', () => {
    const root = fixture({
      'entry.ts': "import { b } from './b';\nb();\n",
      'b.ts': "export { missing } from './missing';\n",
      'Dockerfile': 'FROM scratch\nCOPY entry.ts b.ts /app/\n',
    });
    expect(missingImports({ root, entries: ['entry.ts'], dockerfile: join(root, 'Dockerfile') }))
      .toEqual([{ path: 'missing', importedBy: ['b.ts'] }]);
  });

  it('follows extensionless and directory-index specifiers', () => {
    const root = fixture({
      'entry.ts': "import './folder';\nimport './data.json';\n",
      'folder/index.ts': "export const value = 1;\n",
      'data.json': '{}\n',
    });
    expect(missingImports({ root, entries: ['entry.ts'] })).toEqual([]);
  });

  it('does not treat package, builtin or type-only bare imports as container files', () => {
    const root = fixture({
      'entry.ts': "import { expect } from 'vitest';\nimport { readFileSync } from 'node:fs';\nimport type { X } from 'some-package';\n",
    });
    expect(missingImports({ root, entries: ['entry.ts'] })).toEqual([]);
  });

  it('keeps the check wired into the image build', () => {
    expect(readFileSync('services/institution-coverage/Dockerfile', 'utf8'))
      .toContain('check-imports.ts --root /app --entry test/endpoints.test.ts');
  });
});
