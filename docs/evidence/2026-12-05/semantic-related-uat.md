# Semantic related and structural links — preview UAT

Date: 2026-12-05
Preview only. No production deploy.

## Isolation

- Feed worktree: `/Users/ladmin/WebProjects/civicsignal-feed`
- Branch: `feature/semantic-related-preview`
- PR: #51
- Base: `main` at `7fe58b0`
- The active procurement worktree (`product/procurement-m1`) was not stashed, reverted or committed.

## Preview API

- Worker: `preview-policy-feed-semantic`
- URL: `https://preview-policy-feed-semantic.chester-hill-solutions.workers.dev`
- Version: `f821687e-ad97-4329-8cfb-9fc93eea0993`
- Bindings include `VECTORIZE_RELATED` -> `civicsignal-preview-related-gemma`.
- Routes: `/api/workspace/related`, `/api/workspace/record`; existing feed routes unchanged.
- `GET /health` returns 200.

## Migration

- `services/home/auth-migrations/0011_policy_file_structural_link.sql`
- Applied to local Home D1 and to the Home D1 `civicsignal-app-auth` (`64bb6d62-550c-476d-a9d8-001ff806b8e0`), the only Home D1 visible in the account.
- Table presence verified remotely: `policy_file_structural_link`.

## Local UAT

- Local Home on `http://127.0.0.1:5176`, pointed at the preview API.
- Cosmetics file `b7c9c410-8f4c-4c39-9c2e-7f6a5d1e2a10`.
- Search related rendered below the deterministic feed with the label **Semantic preview · untrusted · never merged into Likely related**.
- Result rows showed title, source, kind, date, similarity, the matched query, excerpt, Save to file and flags.

### Structural link

- Linked **Bill C-224, An Act to amend the Food and Drugs Act (natural health products)** — a HESA committee study — through **Link a record**.
- The Linked records section shows the title, `Committee study`, author and Unlink.
- The feed row appears in **Likely related** as a direct match.
- Feed count changed from **27 mentions · 7 directly related** to **28 mentions · 8 directly related**.
- No fabricated link: the target was resolved through `/api/workspace/record` and stored with its source snapshot.

### Screenshots

- `docs/design/screenshots/2026-12-04-gr/07-linked-records.png`
- `docs/design/screenshots/2026-12-04-gr/08-structural-row.png`
- `docs/design/screenshots/2026-12-04-gr/09-search-related.png`

## Precision limitation

The cosmetics semantic top five remains health-product/regulatory material: pesticides evidence and specialty-products, homeopath and natural-health briefs. No cosmetics-specific record is in the top five. This is recorded as a semantic precision limitation, not a UI bug. Structural links are the precision complement and are never mixed into Likely related.

## Fix found by UAT

The first local render exposed a server-only import in the file route (`structuralTargetFor` came from `policy-file-links.server`). The contract is now split into `src/web/policy-file-links.ts` (client-safe schema/type/helper) and `policy-file-links.server.ts` (D1 implementation). The client bundle no longer references a server module.

## API checks

- `GET /health` on the preview Worker: 200.
- `GET /api/workspace/related?question=...&termEn=cosmetic&language=en&limit=3`: 200, `mode: semantic-related`, `trusted: false`, three results.
- `GET /api/workspace/record?recordKey=committee:house-hesa-study-13397598:en`: 200, resolves the HESA study **Bill C-224, An Act to amend the Food and Drugs Act (natural health products)**.

## UI review and fixes

Short design-baseline pass on the rendered panel:

- The semantic panel is visibly separate and uses the calm grammar; the
  **untrusted** label is adjacent to the heading, not buried.
- The linked record now carries the explicit **Linked to this file** clause in
  the feed, so the direct row is not mistaken for a term match.
- The save action is named **Save as note**, which describes what it actually
  creates; **Save to file** implied saving the record itself.
- Semantic action targets now have a 44px minimum block size for the save and
  flag controls.
- Remaining limitation: the cosmetics top result is pesticides evidence, not a
  cosmetics record. This is a semantic-precision issue, not a visual one; it
  stays outside Likely related.

## Isolation note

- The deployed preview Worker is a new, explicit Worker (`preview-policy-feed-semantic`). The existing `civicsignal` Worker and the old `preview-policy-feed-civicsignal` URL were not redeployed or modified.
- The active procurement worktree remains on `product/procurement-m1` with its changes intact.
- No production deploy and no key in git.

## Hybrid lexical arm

Implemented after the semantic merge in `/api/workspace/related`; it reuses the existing committee FTS (`cc_fts`) and Hansard search (`hansard_search`). No new index, no model call and no trusted-feed change.

- Lexical terms for the cosmetics file: `cosmetic`, `cosmetics`, `regulation`, `consultation`.
- The committee arm requires the watch term and at least one question keyword, groups matches by record and takes the top three records; the Hansard arm uses the same terms.
- Lexical rows are returned first, marked `method: 'lexical'`, `label: 'Term match + semantic'` and `score: null`.
- Semantic rows keep `method: 'semantic'` and their cosine score.
- The response adds `lexical: { terms, count }`.

### Before / after (cosmetics, EN, top 5)

Before: pesticides evidence, specialty-products brief, homeopaths brief, natural-health briefs. No cosmetics-specific record.

After:

1. Canadian Institute for Animal-Free Science brief — Cosmetics Alliance / cosmetics and personal care products (lexical)
2. Committee evidence — agri-food and cosmetics manufacturers (lexical)
3. NFFN submission — cosmetics testing language (lexical)
4. Pesticides evidence (semantic, 0.48)
5. Specialty-products brief (semantic, 0.48)

A cosmetics/health-product-specific record now enters the top five, and the exact-term rows are explicitly labelled. The semantic tail still carries the precision limitation; it remains untrusted and separate.

## Migration decision

Approved 2026-12-05: keep migration 0011 in `civicsignal-app-auth`. The table is additive and empty; it is not reverted. Future production release still records the migration separately.
