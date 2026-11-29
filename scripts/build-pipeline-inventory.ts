import { readFileSync, writeFileSync } from 'node:fs';

const inventory = new URL('../docs/PIPELINE-INVENTORY.md', import.meta.url);
const output = new URL('../src/routes/pipeline-inventory.json', import.meta.url);
const source = readFileSync(inventory, 'utf8');
const asOf = /^\*\*Pipeline status snapshot dated (\d{4}-\d{2}-\d{2})\.\*\*/mu.exec(source)?.[1];
if (!asOf || new Date(asOf).toISOString().slice(0, 10) !== asOf) {
  throw new Error('Set the pipeline status snapshot date in docs/PIPELINE-INVENTORY.md.');
}

const statuses = new Map([
  ['Scheduled', 'scheduled'], ['Scheduled pending', 'scheduled_pending'], ['Local', 'local'], ['Blocked', 'blocked'],
  ['Manual', 'manual'], ['Derived', 'derived'], ['Missing', 'missing'], ['Discovery', 'discovery'],
]);
const primaryRows = source.split('\n## Second-pass queue\n')[0].split('\n')
  .filter(line => /^\| [A-Z]+-\d+ \| /u.test(line));
const ids = new Set<string>();
const pipelines = primaryRows.map(line => {
  const [, id, priority, name, state] = /^\| ([A-Z]+-\d+) \| (P[123]) \| ([^|]+?) \| ([^|]+?) \|/u.exec(line) ?? [];
  const status = statuses.get(state);
  if (!id || !name || !status || ids.has(id)) throw new Error(`Unrecognized or duplicate pipeline row for ${id ?? 'unknown ID'}.`);
  ids.add(id);
  return { id, name, priority, status };
});
const listedTotal = /The (\d+) family rows include/u.exec(source)?.[1];
if (!listedTotal || pipelines.length !== Number(listedTotal)) {
  throw new Error('The public pipeline inventory must match the declared family count.');
}
const byPriority: Record<string, number> = { P1: 0, P2: 0, P3: 0 };
const byStatus: Record<string, number> = Object.fromEntries([...statuses.values()].map(status => [status, 0]));
for (const { priority, status } of pipelines) {
  byPriority[priority] += 1;
  byStatus[status] += 1;
}
const contents = JSON.stringify({ asOf, total: pipelines.length, byPriority, byStatus, pipelines }, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8') !== contents) throw new Error('Run bun scripts/build-pipeline-inventory.ts to refresh the public snapshot.');
} else {
  writeFileSync(output, contents);
}
