# MP-01 exact-candidate packet — DRAFT (not frozen)

**Gate:** MP-01 (PLAN Sec. 6.1 of docs/RECONCILED-PLAN.md). This draft binds
the current mainline candidate; freeze happens when MP-02 staging
qualification starts. Nothing here authorizes a deploy or a hosted run.

## Candidate binding (draft)

- Source: `origin/main` @ `423ef31` (Merge PR #67) + PR #68 `4e335d6`,
  PR #75 `c9b79ce`, PR #76 `0fa9e99` (rehead at freeze), lineage:
  PR #60 Wave 1 (G-01/G-02/G-21, ec66761) → PR #61 W2-0 procurement
  landing (dae6d17) → PR #62 ratchet fix (d6a0a5c) → PR #63 W2-2
  pipeline-control reconcile + cf conversion (8ae9fcd) → PR #64 W2-1
  procurement daily-refresh lane (00e9713) → PR #65 packets (322b141)
  → PR #66 plan sync (531b75b) → PR #67 B6 (423ef31) → PR #68 password
  auth (4e335d6) → PR #75 home plugin pin (c9b79ce) → PR #76 fetch stub
  (0fa9e99). Hosted-lane worker PR #69 (9c98f21) in lineage by merge order.
- Corpus source (v1 statutes): revision `855cdfc6`, parser `statutes-v2`,
  277,666 rows (live manifest revision; unchanged by Wave 2).
- Operator: Engineering Manager session (this team); release engineer
  identity to be named at freeze (D-04 pending).
- Bundle: repo tree at the freeze commit + `bun.lock` (root) +
  `services/pipeline-control/bun.lock`; Bun 1.3.5 pinned
  (packageManager), Node ≥24.
- Dependencies: vendored CHS packages under `vendor/@chester-hill-solutions/*`
  (fingerprints checked by `check:vendor`); no new external dependencies
  added in Wave 2.

## Evidence already bound to this lineage

- G-01: protected-state admission through migrations 0012 (PR #60);
  protected suites 318/318 under CIVICSIGNAL_WORKERD_TESTS=1.
- G-02/G-21: discovery gating + semantic-leak fixes (PR #60).
- Full validate on PR #60 head: typecheck 5/5, workerd suite
  3140 passed / 1 load-flake (policy-saved-briefs timeout; isolated
  passes) / 34 skipped; runtime/billing/corpus/inventory proofs pass.
- W2-0 landing validate: 3231 passed / same single flake / 34 skipped;
  procurement suites 82/82; typecheck 5/5.
- Ratchet: check:lint-ratchet exit 0 since PR #62 (no baseline growth).
- Pipeline-control shadow deployed 1ff435ba (starts_enabled=0 verified
  post-deploy; heartbeat advancing; dispositions written).

No signature step exists in this packet. The packet records the exact
version only (round-5 user decision).

## Freeze checklist (MP-01 acceptance)

1. Name release engineer + deployment identity (which staging Worker,
   which account) — needs D-04 writer authorities.
2. Re-run full validate on the exact freeze commit; record commit +
   runtime versions in Sec. 14.
3. Confirm corpus artifact digest for the freeze revision.
4. Bind D-03-approved budget window for MP-03 hosted evidence
   (see d03-budget-packet-draft.md).

## Explicitly not bound by this draft

Production deployment identity, writer authorities (D-04), hosted
D-01/D-02 results (D-03 pending), MP-02 scheduled-publication proof.
## Freeze record — 2026-12-06 (D-01 worker run)

Frozen for the D-01 staging hybrid measurement (no signature step; this
packet records exact version only, per round-5 decision):

- Candidate source: `5857a9cbfd7a0ccf3e7a375818de3e5ec51fcea6`
  (`5857a9c`, fetched `origin/main` at D-01 start). D-01 worker
  branch `worker/d01-qualification` starts at this commit; evidence
  commits only, no product code changes in this run.
- D-01 staging API deployment:
  `civicsignal-v1-stage-api-20261022` version
  `bd9ee84a-ec3a-41d7-9ca5-164f7eb866f5` (version 13, tag
  `d01-5857a9c-run2`), deployment
  `d321d5e3-604e-4cc7-99e8-8fc35d4ec0f3` at 100%, created
  2026-12-06T16:50:10.416407Z. `HYBRID_SEARCH=on`; Workers AI query
  embedder fallback active (no `ENCODER_SERVICE` binding, `AI`
  binding present); `JEV_KEY`/`SEARCH_ZEN_KEY` provisioned from the
  funded oc_api token via temp secrets file (deleted after deploy).
  Production worker `civicsignal` was not touched.
- Corpus: revision `855cdfc65207a6906c414e09a77d7f93267c5356`, parser
  `statutes-v2`, 277,666 rows, as of 2026-11-16, last run
  2026-11-23T13:48:58.917Z (stage D1 `corpus_state` + discovery +
  upstream head read, 2026-12-06).
- Note on the separate MP-02 worker run (branch
  `worker/mp02-d01-qualification`, unmerged at this writing): the
  same candidate was deployed there as staging version
  `2379ed98-8089-491d-90e9-d660147a8a14` with its own measurements.
  This D-01 binding is to the D-01 worker deployment above. Full
  evidence: `d01-staging-run.md` (same folder) and
  `dist/evaluation/d01-2026-12-06/`.
