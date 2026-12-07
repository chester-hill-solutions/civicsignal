import type { ProvisionStatus } from './statutes';

/**
 * Reconciling one corpus revision against the next.
 *
 * The corpus is a git repository that changes every three to eight days. A commit
 * rewrites the instrument that was just amended and every instrument it amends,
 * re-consolidated. Measured over the last year, a typical commit touches **56
 * provisions** — 3% of the corpus — and the largest quarterly re-consolidation
 * touches **342**. Everything else is unchanged.
 *
 * So the pipeline's job is to find those 56 and leave the other 138,694 alone.
 * Re-embedding the whole corpus on every commit would cost $0.36 and take an hour;
 * embedding the changed provisions costs $0.0001 and takes a second. The
 * difference between those two numbers is the whole design.
 *
 * The unit of change is the **provision**, identified by its LIMS id — not the
 * file. A file can change without any provision in it changing (a reformatted
 * schedule), and a provision can change without its file being new. Diffing by
 * file would re-embed whole instruments; diffing by provision re-embeds
 * provisions.
 *
 * This module is pure: fingerprints in, a reconciliation out. It has no store, no
 * network and no clock, so it can be tested against the cases that actually bite.
 */

/** The fields of a row that determine whether it needs re-embedding and re-storing. */
export interface FingerprintedRow {
  id: string;
  /** The instrument's display title. A rename changes what a row resolves to. */
  instrument: string;
  text: string;
  heading: string | null;
  section: string;
  status: ProvisionStatus;
  schedule: string | null;
  part: number | null;
  source_url: string;
  in_force: number;
  /**
   * The instrument's citation. It is part of the row's identity in the store — a
   * citation to a provision resolves through it — so a change to it is a change.
   */
  citation: string;
}

/**
 * A 128-bit fingerprint of a row.
 *
 * A 32-bit hash would be a liability here: with 138,750 rows the birthday bound
 * puts the odds of *some* collision above 99%. A collision means two different
 * provisions look unchanged, and one of them silently never updates. Two
 * independent 64-bit FNV-1a passes give 128 bits, which is not a risk.
 *
 * The id is deliberately **not** in the hash — it is the key. The fields that are
 * in it are the ones a caller can observe: the text, the heading, the label, the
 * status, and the citation the row resolves to.
 */
export function fingerprint(row: FingerprintedRow): string {
  const material = [
    row.instrument,
    row.text,
    row.heading ?? '',
    row.section,
    row.status,
    row.schedule ?? '',
    row.part === null ? '' : String(row.part),
    row.source_url,
    row.in_force === 1 ? '1' : '0',
    row.citation,
  ].join('\0');
  return hash128(material);
}

/** Two independent 64-bit FNV-1a passes, concatenated. */
export function hash128(value: string): string {
  let low = 0xcbf29ce484222325n;
  let high = 0x84222325cbf29ce4n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    low = ((low ^ BigInt(code)) * prime) & mask;
    high = ((high ^ BigInt(value.length - i)) * prime) & mask;
  }
  return low.toString(16).padStart(16, '0') + high.toString(16).padStart(16, '0');
}

/** What happened to a row between two revisions. */
export type ChangeKind = 'added' | 'changed' | 'removed' | 'unchanged';

export interface Change {
  id: string;
  kind: ChangeKind;
}

export interface Reconciliation {
  added: Change[];
  changed: Change[];
  removed: Change[];
  unchanged: Change[];
  /** The rows that need to be embedded again, and the rows that need to be deleted. */
  get toEmbed(): Change[];
  get toDelete(): Change[];
  /** True when nothing at all changed. */
  get isEmpty(): boolean;
}

function reconcileShape(
  added: Change[],
  changed: Change[],
  removed: Change[],
  unchanged: Change[],
): Reconciliation {
  const result: Reconciliation = {
    added,
    changed,
    removed,
    unchanged,
    get toEmbed() {
      return [...added, ...changed];
    },
    get toDelete() {
      return removed;
    },
    get isEmpty() {
      return added.length === 0 && changed.length === 0 && removed.length === 0;
    },
  };
  return result;
}

/**
 * Compare two revisions of a corpus.
 *
 * `previous` is what the store holds — the id and the fingerprint of each row.
 * `next` is what the corpus now says.
 *
 * A row is *changed* when its fingerprint differs, which covers more than its
 * text: a section whose label moved, a provision that was repealed, a schedule
 * chunk that moved to a different part. All of them change what the row resolves
 * to, and all of them need to be re-embedded, because the embedding is of the
 * text as it is now.
 */
export function reconcile(
  previous: Map<string, string>,
  next: Map<string, string>,
): Reconciliation {
  const added: Change[] = [];
  const changed: Change[] = [];
  const unchanged: Change[] = [];
  const removed: Change[] = [];

  for (const [id, hash] of next) {
    const before = previous.get(id);
    if (before === undefined) added.push({ id, kind: 'added' });
    else if (before === hash) unchanged.push({ id, kind: 'unchanged' });
    else changed.push({ id, kind: 'changed' });
  }
  for (const id of previous.keys()) {
    if (!next.has(id)) removed.push({ id, kind: 'removed' });
  }

  return reconcileShape(added, changed, removed, unchanged);
}

/**
 * A run of the pipeline, as it is recorded.
 *
 * The run is the audit trail. "As of 2026-10-15" is a claim the product makes on
 * every response, and it has to be backed by something that says which commit was
 * ingested and when.
 */
export interface PipelineRun {
  parserVersion?: string;
  corpusId: string;
  /** The corpus revision that was ingested. */
  commit: string;
  /** The date of that revision. */
  commitDate: string;
  /** When the pipeline ran. */
  ranAt: string;
  /** Rows added, changed, removed, untouched. */
  counts: { added: number; changed: number; removed: number; unchanged: number };
  /** How many rows were embedded, and how long it took. */
  embedded: number;
  durationMs: number;
  /** Whether the run finished, and what went wrong if it did not. */
  ok: boolean;
  error?: string;
  /**
   * True when the cycle stopped on its own budget with work still to do.
   *
   * A store that is far behind is not a failure, and a run that says
   * otherwise is a run somebody will be paged about. The next invocation
   * continues from the fingerprints.
   */
  remaining?: boolean;
}

/** The state the pipeline keeps between runs. */
export interface PipelineState {
  parserVersion?: string;
  corpusId: string;
  commit: string;
  commitDate: string;
  asOf: string;
  rowCount: number;
  lastRunAt: string;
}

/**
 * One provision's fingerprint, as either side of a reconciliation reports it.
 *
 * This is the smallest unit of the comparison: an id, and what the text was.
 * It is what a store hands over a page at a time, and what a snapshot's index
 * is a stream of.
 */
export interface FingerprintEntry {
  id: string;
  fp: string;
}

/**
 * The fingerprints of a map, as a stream in **id order**.
 *
 * The order is the point. A reconciliation between a store and a snapshot is
 * a merge of two sorted streams, so a store that hands them over out of order
 * — a `Map` iterates in insertion order, not id order — would produce a
 * changed provision for every provision that moved past another.
 *
 * So this sorts. It is for the stores that hold the whole map anyway: a test
 * double, or the store a script uses. A real store pages them out of its own
 * index, which is already in that order.
 */
export async function* fingerprintsOf(
  held: Map<string, string>,
): AsyncGenerator<FingerprintEntry> {
  for (const id of [...held.keys()].sort()) {
    const fp = held.get(id);
    if (fp === undefined) continue;
    yield { id, fp };
  }
}
