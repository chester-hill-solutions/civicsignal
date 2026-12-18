import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { DatabaseSync as SqliteDatabase, StatementSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildCitedBrief, buildProcurementChains, buildWatchView, primaryOrganization, toChainPage,
  type ChainInput, type OrganizationIdentity, type OrganizationResolver,
} from '../src/procurement/chain';
import { briefOrganizationName } from '../src/procurement/brief-view';
import { toProcurementRecordView } from '../src/procurement/record-view';
import {
  writeChain, writeProcurementMaterialization, type ProcurementDatabase, type ProcurementMaterializationPointer,
  type ProcurementSqlValue, type ProcurementStatement,
} from '../src/procurement/store';
import { toPublicPageComponents } from '../src/procurement/view';
import {
  defaultProcurementOrganizationId, listProcurementOrganizations, readProcurementWatchHome,
} from '../src/procurement/workspace';
import { normalizeForSearch } from '../src/text';

/**
 * Organization as data, proven on a non-DND fixture.
 *
 * Every watch, record and brief surface is built from PSPC chains: the
 * organization id and display name must come from the OrganizationRef values
 * the chains carry, and no department name may leak in from a default.
 */

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof SqliteDatabase };
const FIXTURE = new URL('./fixtures/procurement/pspc-chain-input.json', import.meta.url);
const AS_OF = '2026-11-29T09:00:00Z';
const NOW = '2026-11-29T09:00:00Z';

const PSPC = { id: 'org:pspc', en: 'Department of Public Works and Government Services', fr: 'Ministère des Travaux publics et des Services gouvernementaux' };
const CCG = { id: 'org:ccg', en: 'Canadian Coast Guard', fr: 'Garde côtière canadienne' };

/** No department name from another organization may appear on these surfaces. */
const OTHER_DEPARTMENT = /\b(?:DND|MDN)\b|National Defence|Défense nationale/i;

type Crosswalk = { id: string; nameEn: string; nameFr: string | null; names: string[] }[];
type Fixture = ChainInput & { label: string; organizations: Crosswalk };

function key(value: string | null | undefined) {
  return value ? normalizeForSearch(value).replace(/[^a-z0-9]+/g, ' ').trim() : '';
}

function resolverFrom(crosswalk: Crosswalk): OrganizationResolver {
  const index = new Map<string, OrganizationIdentity>();
  for (const org of crosswalk) {
    const identity = { id: org.id, nameEn: org.nameEn, nameFr: org.nameFr };
    for (const name of [org.nameEn, org.nameFr, ...org.names]) if (name) index.set(key(name), identity);
  }
  return (name) => index.get(key(name.en)) ?? index.get(key(name.fr)) ?? null;
}

// Same SQLite adapter the sibling procurement tests use (node:sqlite behind
// the ProcurementDatabase interface), so the workspace reads run real SQL.
class SqliteStatement implements ProcurementStatement {
  constructor(private readonly statement: StatementSync, private readonly values: ProcurementSqlValue[] = []) {}
  bind(...values: ProcurementSqlValue[]) { return new SqliteStatement(this.statement, values); }
  async first<T = Record<string, unknown>>() { return (this.statement.get(...this.values) ?? null) as T | null; }
  async all<T = Record<string, unknown>>() { return { results: this.statement.all(...this.values) as T[] }; }
  async run() { const result = this.statement.run(...this.values); return { meta: { changes: Number(result.changes) } }; }
}

class SqliteAdapter implements ProcurementDatabase {
  constructor(private readonly db: SqliteDatabase) {}
  prepare(sql: string) { return new SqliteStatement(this.db.prepare(sql)); }
}

const fixture = JSON.parse(await readFile(FIXTURE, 'utf8')) as Fixture;
const chains = buildProcurementChains(fixture, { asOf: AS_OF, resolver: resolverFrom(fixture.organizations) });
const actor = { workspaceId: 'ws-pspc', userId: 'user-pspc' };
const FIXTURE_GENERATION = 'organization-fixture-generation';

describe('organization as data on a non-DND fixture', () => {
  it('builds every chain around the fixture organization, not a department assumption', () => {
    expect(chains).toHaveLength(3);
    for (const chain of chains) {
      expect(chain.organizations.some(org => org.id === PSPC.id)).toBe(true);
      expect(chain.organizations.some(org => org.id === 'org:dnd')).toBe(false);
      expect(JSON.stringify(chain)).not.toMatch(OTHER_DEPARTMENT);
    }
    // The primary identity is read from the chain, never assumed.
    expect(chains.some(chain => primaryOrganization(chain)?.id === PSPC.id)).toBe(true);
    const pspcOnly = chains.find(chain => !chain.organizations.some(org => org.id === CCG.id))!;
    expect(primaryOrganization(pspcOnly)?.id).toBe(PSPC.id);
  });

  it('labels the organization watch from the data, for whichever organization is selected', () => {
    const pspc = buildWatchView(chains, { scope: 'organization', organizationId: PSPC.id, now: NOW, limit: 10 });
    expect(pspc.organizationId).toBe(PSPC.id);
    expect(pspc.organizationLabel).toEqual({ en: PSPC.en, fr: PSPC.fr });
    expect(pspc.items.length).toBeGreaterThan(0);
    const ccg = buildWatchView(chains, { scope: 'organization', organizationId: CCG.id, now: NOW, limit: 10 });
    expect(ccg.organizationLabel).toEqual({ en: CCG.en, fr: CCG.fr });
    // The no-chain fallback is neutral, never an acronym derived from the id.
    const empty = buildWatchView([], { scope: 'organization', organizationId: PSPC.id, now: NOW });
    expect(empty.organizationLabel).toEqual({ en: 'Organization', fr: 'Organisation' });
    expect(JSON.stringify([pspc, ccg, empty])).not.toMatch(OTHER_DEPARTMENT);
  });

  it('labels the public record, the Who block and the citations with the chain organization', () => {
    const chain = chains.find(item => item.organizations.some(org => org.id === PSPC.id)
      && !item.organizations.some(org => org.id === CCG.id))!;
    const page = toChainPage(chain);
    const view = toProcurementRecordView({ page, ...toPublicPageComponents(chain), access: page.access, lang: 'en' });
    expect(view.kicker).toContain(PSPC.en);
    expect(view.who.flatMap(role => role.organizations).some(org => org.id === PSPC.id && org.name === PSPC.en)).toBe(true);
    // A citation names the organization it was used for, not a generic "Who".
    expect(view.citations.some(citation => citation.usedFor.some(usedFor => usedFor.includes(PSPC.en)))).toBe(true);
    expect(view.copy.notObservedRule).not.toMatch(OTHER_DEPARTMENT);
    expect(view.copy.knownGap).not.toMatch(OTHER_DEPARTMENT);
    // The chain's contract-history note names the chain organization in both languages.
    expect(chain.contractHistory.note.en).toContain(PSPC.en);
    expect(chain.contractHistory.note.fr).toContain(PSPC.fr);
    expect(JSON.stringify(view)).not.toMatch(OTHER_DEPARTMENT);

    const french = toProcurementRecordView({ page, ...toPublicPageComponents(chain), access: page.access, lang: 'fr' });
    expect(french.who.flatMap(role => role.organizations).map(org => org.name)).toContain(PSPC.fr);
    expect(JSON.stringify(french)).not.toMatch(OTHER_DEPARTMENT);
  });

  it('carries the organization onto the cited brief and renders its bilingual name', () => {
    const brief = buildCitedBrief(chains, {
      briefId: 'pspc-week-of-29-nov', title: 'PSPC procurement changes',
      chainIds: chains.map(chain => chain.chainId), preparedBy: { seat: 'bd-gr', name: 'Test GR lead' },
    }, AS_OF);
    expect(brief.chains).toHaveLength(3);
    for (const entry of brief.chains) {
      expect(entry.organization).not.toBeNull();
      expect([PSPC.id, CCG.id]).toContain(entry.organization?.id);
      expect(briefOrganizationName(entry.organization, 'en')).toBe(entry.organization?.nameEn);
      expect(briefOrganizationName(entry.organization, 'fr')).toBe(entry.organization?.nameFr);
    }
    // Two chains are PSPC-only; the third names CCG as end user and buyer.
    expect(brief.chains.filter(entry => entry.organization?.id === PSPC.id)).toHaveLength(2);
    expect(briefOrganizationName(brief.chains.find(entry => entry.organization?.id === PSPC.id)?.organization, 'en')).toBe(PSPC.en);
    // A brief stored before the field existed shows no label rather than a guess.
    expect(briefOrganizationName(undefined, 'en')).toBeNull();
    expect(JSON.stringify(brief)).not.toMatch(OTHER_DEPARTMENT);
  });

  describe('organization watch default from the store', () => {
    let sqlite: SqliteDatabase;
    let db: ProcurementDatabase;
    beforeEach(async () => {
      sqlite = new DatabaseSync(':memory:');
      sqlite.exec(await readFile(new URL('../migrations/0011_procurement.sql', import.meta.url), 'utf8'));
      sqlite.exec(await readFile(new URL('../migrations/0012_procurement_workspace.sql', import.meta.url), 'utf8'));
      sqlite.exec(await readFile(new URL('../migrations/0013_procurement_events.sql', import.meta.url), 'utf8'));
      sqlite.exec(await readFile(new URL('../migrations/0016_procurement_generations.sql', import.meta.url), 'utf8'));
      db = new SqliteAdapter(sqlite);
      for (const chain of chains) await writeChain(db, chain, FIXTURE_GENERATION);
      const pointer: ProcurementMaterializationPointer = {
        generation: 1, generationId: FIXTURE_GENERATION, asOf: AS_OF, archiveSha256: 'a'.repeat(64),
        archiveObservedAt: AS_OF, chainCount: chains.length,
        tenderCount: chains.reduce((count, chain) => count + chain.editions.length, 0),
        awardCount: chains.reduce((count, chain) => count + chain.awards.length, 0),
        proactiveCount: chains.reduce((count, chain) => count + chain.contractHistory.proactive.length, 0),
        completedAt: AS_OF,
      };
      await writeProcurementMaterialization(db, pointer, null);
    });
    afterEach(() => sqlite.close());

    it('opens on the organization the data is mostly about, never an implicit department', async () => {
      const choices = await listProcurementOrganizations(db);
      expect(choices.map(choice => choice.id)).toEqual([PSPC.id, CCG.id]);
      expect(choices[0]?.chainCount).toBe(3);
      expect(choices[1]?.chainCount).toBe(1);
      expect(await defaultProcurementOrganizationId(db)).toBe(PSPC.id);

      const view = await readProcurementWatchHome(db, actor, { scope: 'organization', now: NOW });
      expect(view.organizationId).toBe(PSPC.id);
      expect(view.organizationLabel).toEqual({ en: PSPC.en, fr: PSPC.fr });
      expect(view.items.length).toBeGreaterThan(0);
      expect(view.items.every(item => item.url.startsWith('/en/record/'))).toBe(true);
      expect(JSON.stringify(view)).not.toMatch(OTHER_DEPARTMENT);

      // An explicit selection (the URL parameter) still wins.
      const selected = await readProcurementWatchHome(db, actor, { scope: 'organization', organizationId: CCG.id, now: NOW });
      expect(selected.organizationId).toBe(CCG.id);
      expect(selected.organizationLabel).toEqual({ en: CCG.en, fr: CCG.fr });
    });

    it('stays empty and neutral when the store names no organization', async () => {
      await db.prepare('DELETE FROM procurement_chain_roles').run();
      await db.prepare('DELETE FROM procurement_chains').run();
      const view = await readProcurementWatchHome(db, actor, { scope: 'organization', now: NOW });
      expect(view.organizationId).toBeNull();
      expect(view.organizationLabel).toBeNull();
      expect(view.items).toEqual([]);
    });
  });
});
