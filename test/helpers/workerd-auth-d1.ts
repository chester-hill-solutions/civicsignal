import { splitSqlStatements } from './home-migrations';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';

/**
 * Boots a disposable Workerd D1 database with Home's auth migrations applied.
 * Callers seed their own tenant rows; dispose() shuts the worker down.
 */
export async function workerdAuthD1(name: string) {
  const worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
    name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
    manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
      type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
    } } },
  } }] });
  const db = await worker.getD1Database('DB', name);
  const directory = 'services/home/auth-migrations';
  for (const file of (await readdir(directory)).filter(path => path.endsWith('.sql')).sort()) {
    const ddl = await readFile(`${directory}/${file}`, 'utf8');
    await db.batch(splitSqlStatements(ddl).map(statement => db.prepare(statement)));
  }
  return { worker, db, dispose: () => worker.dispose() };
}
