# MP-01 exact-candidate packet

**Gate:** MP-01 Exact candidate (docs/RECONCILED-PLAN.md §6.1, row at line 219; docs/PLAN.md §MP-01, line 571).
**State:** assembled, not frozen and not accepted. MP-01 stays **Open** until a hosted readback and the
gaps in §7 close (docs/RECONCILED-PLAN.md:219).
**Authority:** this packet records evidence only. It authorizes no deploy, no hosted call, no spend and no
production action. No hosted call was made to produce it; every number below is quoted from a tracked file
or a board note and cites that source.

**Assessed source:** `0f4604a4d5562404572a53c00ec1fe50030bb682` (origin/main, "Merge pull request #108
from chester-hill-solutions/docs/v53-auth-d02q5", committed 2026-12-07 00:57:45 -0500 / 05:57:45Z).

---

## 1. Source

| Item | Value | Source |
| --- | --- | --- |
| Exact commit | `0f4604a4d5562404572a53c00ec1fe50030bb682` | `git rev-parse HEAD` in worktree `wt-mp01` |
| Tree | `d73164f8790e23c95c2f1734cbfc8edef9a60843` | `git rev-parse HEAD^{tree}` |
| Branch | `em/mp01-exact-candidate`, tracking `origin/main` | `git branch -vv` |
| Worktree | `/private/var/folders/f3/n5tk3w792px0vctvqjytc6t00000gn/T/opencode/wt-mp01` | worktree created from the fetched origin/main |
| Clean tree | `git status --porcelain=v1` returns **0 entries** | measured immediately after creation and again after the rebind |
| Post-G-14 | PR 105 (`d65595b`, branch `em/g14-landing`) is an ancestor | `git merge-base --is-ancestor d65595b HEAD` → yes |

The main checkout was **not** assessed as the candidate: it is on `em/g14-landing` at `7b2e903` with 31
dirty entries (`git status --porcelain=v1 -b`, read-only). The packet binds only the clean worktree above.

**Drift note:** the packet was first assembled at `96a542a` and rebound to `0f4604a` when origin/main
advanced during the session. Any later movement of origin/main invalidates the binding; rebind by
`git fetch origin && git reset --hard origin/main` in `wt-mp01` and update this table.

## 2. Operator

Who deploys, and with what identity, as recorded in evidence. No individual human is named as the deployer
in any source I read; the recorded executor is an agent worker session under an EM.

| Role / identity | Recorded value | Source |
| --- | --- | --- |
| Release engineer (candidate selection, MP-01 owner) | role only, no name recorded | docs/RECONCILED-PLAN.md:219; docs/PLAN.md:527 |
| Pipeline engineer (staging packet owner) | role only | docs/V1-RELEASE.md:1576; docs/PLAN.md:528 |
| Staging operator + primary/backup cleanup guards | roles; executed in the MP-02 attempt by worker `ses_db1a1eb70ffeko5UuaSDYFW97u` under EM `ses_db3ebae52ffe1BGetDDM0QdnxA` | docs/evidence/2026-12-06/mp02-auth-fresh-attempt.md (header); board 2026-12-07T02:38:42Z, 04:26:44Z |
| Cloudflare account | `ad5ec479b9a421faa2ed06c3d1c2b23a` (staging) | services/snapshot/wrangler.jsonc (`account_id`); MP-02 evidence header ("staging account named from the committed staging config") |
| `cf` credential | OAuth profile token read from `~/Library/Preferences/cloudflare/config/default.json` (named only, never printed) | MP-02 evidence header |
| GitHub identity for upstream head reads | gh account `wra-sol`, token from the gh credential store (name only) | board 2026-12-07T02:32:20Z, 02:35:37Z; MP-02 evidence header |
| Deploy target | staging Worker `civicsignal-v1-stage-nov16-snapshot` only; production deploys forbidden and none recorded | MP-02 evidence header; board 2026-12-07T04:26:44Z |
| Final release approval | product/release owners via D-05 at MP-06, not this packet | docs/RECONCILED-PLAN.md §6.2 D-05 |

Not established by evidence: a named human operator, a durable operator host, or a committed staging
deployment config. The prepared staging packet/configs were private temp files (deleted after use); only
their hashes are retained (§3).

## 3. Bundle

The reviewed staging snapshot module pin is the single source for packet preparation and the tracked
verifier: `STAGING_SNAPSHOT_BUNDLE`.

| Pin | Value | Source |
| --- | --- | --- |
| Staging snapshot Worker module (`candidate.mjs`) | **262020 bytes**, SHA-256 `4d9fed5c2cce4af73ae71b2b4e7de779c51fd4f6e9011dde49ed3344dbebe7fe` | scripts/lib/staging-bundle-pin.ts (`STAGING_SNAPSHOT_BUNDLE`); read back from deployed staging version `fbf61fcf-f894-4dd7-8b2b-c7818f167da9` on 2026-12-07 (§9). The MP-02 value was 261869 bytes / `7f008014...` |
| Prepared-stage packet | 1712 bytes, SHA-256 `81d4fc25453b26c919810bfe71e4e1cf84547dbfa8c6609e27aeee94bae67828` | docs/evidence/2026-12-06/mp02-auth-fresh-attempt.md ("New packet") |
| Prepared Worker config (triggers `[]`) | 1561 bytes, SHA-256 `86122f18abfbba4f335763f1ea0841a4f46a957a3479cbd5af3d7606cb601d02` | same |
| Armed Worker config (one scheduled trigger) | 1635 bytes, SHA-256 `11f66a3268cd10661c47ec3828fcb8b4a0e41a133e2c48df83267e9c52e7c065` | same |
| Frozen reference manifest | 44256 bytes, SHA-256 `43fdb9961b0980769552df1993e106beba8f3a354ecf9bd3fbd11091ea25ba34` | services/snapshot/qualification-reference-data.ts:3-7 (path `docs/evidence/2026-11-30/reference-snapshot-manifest.json`) |
| Reference staging archive receipt | 107721 bytes, SHA-256 `c1db206c6b4ef9301d9d46d76fa6f22af905b481f968b12a6861b31de32d7b44` | services/snapshot/qualification-reference-data.ts:8-12 |
| Frozen reference source | revision `855cdfc65207a6906c414e09a77d7f93267c5356` / 2026-11-16, parser `statutes-v2`, 277666 rows, payloadBytes 1150334152 | services/snapshot/qualification-reference-data.ts:14 |
| Canonical published manifest (staging R2) | 44627 bytes, SHA-256 `78c979e9a36ecd2215e4c16c9b0ab6df3ad7dfe6f5efe20addf4f471ac3e3e1e`, key `snapshots/statutes-v2/0507465393c224c0491fc8c17c88340217acc656.manifest.json` | MP-02 evidence (admission BEFORE / final AFTER); docs/V1-RELEASE.md:1576 |
| Historical November bootstrap bundle (superseded) | 259948 bytes, SHA-256 `79fffe09dad44a47dc78568f52af9fc7ec83ffc889d40ebef8d8218fb3aa38c8` | docs/V1-RELEASE.md:1218 |
| Historical prepared config hash (superseded) | `900d2be16bb66ab8c03f700efbcf12cbeabfb8debf2ff0635cde6ca5f79b9908` | docs/V1-RELEASE.md:1210 |

The November pin above is historical bootstrap evidence. Commit `d1fa10d` ("fix(snapshot): single-source the
staging bundle pin for prepare and verifier", PR 103) replaced the literal November pin in both consumers
with `STAGING_SNAPSHOT_BUNDLE`; the tracked verifier pin drift recorded in the MP-02 attempt is therefore
fixed on this source (`git log 724e9da..HEAD`).

Adjacent module pins from other operations (not MP-01's bundle; listed so they are not mistaken for it):

| Operation | Module pin | Source |
| --- | --- | --- |
| Staging API `44ce56f` | `744a275609a49838942b99118a5cfbb45508a19c3d1d792f864611a8344b13a2` | docs/V1-RELEASE.md:1256 |
| Staging API version `e48cedbc` | `0d632b725f822bc39cd27822142df513e051fac9ed50637463b70a00dfa11173` | docs/V1-RELEASE.md:1310 |
| Staging API version `17dcf4a5` | `74745d0ad135bfd4df3095848b7a629af794e638ae60d75a48c807e1ca2f07a6` | docs/V1-RELEASE.md:1332 |

## 4. Dependencies

| Dependency | Pin / identity | Source |
| --- | --- | --- |
| Bun | **1.3.5** (`packageManager: "bun@1.3.5"`); enforced by `check:runtime-version` as the first validate step; opt-in escape `CIVICSIGNAL_ALLOW_UNPINNED_BUN=1` warns | package.json; scripts/check-runtime-version.ts; scripts/lib/runtime-version.ts |
| Node | CI `node-version: 24`; the recorded full validate ran Node v26.3.1 for the `node` scripts; plan states Node ≥24 | .github/workflows/basic-ci.yml:25; docs/evidence/2026-12-07/full-validate.md; docs/RECONCILED-PLAN.md §9 |
| Python | no in-tree pin; plan states Python 3.14; older clean-Linux evidence used Python 3.12.3 | docs/RECONCILED-PLAN.md §9; docs/V1-RELEASE.md:1557 section |
| Lockfile | `bun.lock` SHA-256 `15cf14def0314dccd18f6c8b1c1b69105d42793160316145192af110a2cf7703`; frozen install recorded with 1251 packages | `shasum -a 256 bun.lock` at 0f4604a; docs/evidence/2026-12-07/full-validate.md |
| Vendored CHS packages | manifest revision `592aa6cbe4d1f84d6fa57db14e022d1c9681a1f4`, 7 packages / 141 files (api-billing, app-origin, auth, auth-d1, corpus, search-params, validation); vendor tree `2cbf46b1b22a83208157aef82c4906a54b588d36` | vendor/chs-manifest.json; `git ls-tree HEAD vendor`; scripts/check-vendor.ts (per-file SHA-256 + source patch) |
| Gated suites | `CIVICSIGNAL_WORKERD_TESTS=1` workerd suite: 37 files, 326 passed / 2 skipped; two reference-gated files skip on a clean checkout; the protected-state builder hard-requires Bun 1.3.5 (board 2026-12-07T05:27:18Z) | docs/evidence/2026-12-07/ci-workerd.md; board 2026-12-07T05:27:18Z |
| Recorded full validate | Run 2: exit 0, 3380 passed / 34 skipped, 3m12s (at `724e9da`, not at 0f4604a) | docs/evidence/2026-12-07/full-validate.md |

The earlier MP-01 ledger entry records Bun 1.3.5 with `bun.lock` SHA-256
`fb21dc3c6a684fec6b1e354028ce81d7dbf8898ecacc3444746473491248b2d9` and vendor tree
`30596728b4fde68f88b6819a99e6cdaa6d5e0090` for the 2026-11-28 candidate (docs/V1-RELEASE.md:1557).
Those values are historical and do not describe 0f4604a.

## 5. Deployment identity

### 5.1 Snapshot staging Worker `civicsignal-v1-stage-nov16-snapshot`

Account `ad5ec479b9a421faa2ed06c3d1c2b23a`. All ids below are as recorded; the current served version is not
knowable from the tree.

| Recorded at | Version | Deployment | Source |
| --- | --- | --- | --- |
| 2026-11-22 bootstrap | `4f24cb2f-cbf9-46d0-85ee-7749282ebd84` | `f538622c-74d8-4d50-93c6-7e27b9481b0a` | docs/V1-RELEASE.md:1212 |
| 2026-11-22 publication config | `ce6deccb-c345-43ca-9fe5-b6c7d0b04836` | `4cbfc139-4d85-416d-967c-f90ea4e9b343` | docs/V1-RELEASE.md:1218, :1414, :1576; docs/evidence/2026-11-25/staging-statutes-readback.json |
| 2026-12-07T02:37Z auth deploy (version number 12) | `f0e0cea5-d178-498e-875a-6967471d96ed` | prefix `6f42e077` only (8 chars recorded) | docs/evidence/2026-12-06/mp02-auth-fresh-attempt.md; board 2026-12-07T02:38:42Z |
| 2026-12-07T02:42:49-57Z armed MP-02 version | `6e1154b7-80b4-48f6-ba65-3413d6829690` | `912daa00-cdcd-4c11-a3d6-a7ed45a4a149` (created 02:42:58Z) | MP-02 evidence; board 2026-12-07T02:48:16Z |
| Cleanup primary (deployment created 04:24:51Z) | `4fcd6837-74e1-43fb-af8e-e9ec822fb56e` | `9af749b2-5629-49a8-8551-172d8086072b` | MP-02 evidence; board 2026-12-07T04:26:44Z |
| Cleanup backup (deployment created 04:25:11Z) | `5388ab33-dc24-4049-8c53-b9accf11f01e` | `31ec83d3-6018-49de-a6a3-af021fd4b016` | MP-02 evidence; board 2026-12-07T04:26:44Z |
| Workflow (2026-11-25 readback) | Workflow id `c8ba63d3-a002-4c62-8669-45c7c4c2bf40` | — | docs/V1-RELEASE.md:1576 |

- **Last recorded 100% version:** `5388ab33-dc24-4049-8c53-b9accf11f01e` (deployments readback order at
  04:25:11Z, MP-02 evidence). **Current active version/deployment: UNKNOWN** — only a hosted read confirms it.
- The Workflow instance readback field `versionId = aca58db8-6e06-470b-a355-7e4523474708` does **not**
  resolve as a version of this Worker (404/10071 probe at 04:25:40Z) and is recorded as provider instance
  metadata oddity, not as a Worker identity (MP-02 evidence).
- Supporting resource identities from the same attempt: staging pipeline-control D1 database
  `5e5fc4d7-2e83-4059-b163-69698e2b5af4`; R2 corpus bucket `civicsignal-v1-stage-corpus-20261022`; starts flag
  `starts_enabled = "0"` before and after (MP-02 evidence).

### 5.2 Other recorded staging / preview identities (not the MP-01 snapshot target)

| Worker / surface | Version | Deployment | Source |
| --- | --- | --- | --- |
| Staging API (2026-11-23) | `5e17cb94-2365-40c8-a0e0-6418e26cd3cb` | `fb86549b-9c48-4043-8e6f-70f251352942` | docs/V1-RELEASE.md:1262 |
| Staging API (earlier) | `3efd1935-39ea-41da-b19c-e8bbf495b50d` | — | docs/V1-RELEASE.md:137, :1258 |
| Staging API (Zen bundle) | `43b5ef59-48dc-4de5-94e6-08da3e410fa6` | `8161714d-4f9f-433b-84a7-cf89e1a4d7cb` | docs/V1-RELEASE.md:1306 |
| Staging API (hybrid) | `e48cedbc-d147-4113-99e7-c3fd266a2aab` | `3f445cb8-cd9c-4079-ad41-d5d80f55d7b7` | docs/V1-RELEASE.md:1310 |
| Staging API (D-01 candidate) | `17dcf4a5-a750-417f-b8f2-8736d053a659` | `6942c513-3556-4ee9-b28e-1a80320745fe` | docs/V1-RELEASE.md:1332 |
| Preview Home | `a3cfd7cc-5e52-4e72-a200-7ad806b17e73` (version 21, tag `g18-preview-headers`) | — | board 2026-12-07T05:15:05Z |
| Publications Worker | `7d855274-bf32-4cfd-a740-eee434179b1e` (carries `8524d32`) | target Worker/account **UNKNOWN** in the note | board 2026-12-07T00:29:54Z; docs/RECONCILED-PLAN.md §3 |
| Production API (out of scope) | `983517c7-7ff7-48b9-a6bd-52746a431beb` | `f742b9cf-2721-4278-895d-b48352a183fd` | docs/V1-RELEASE.md:1585; docs/evidence/2026-11-28/public-api-hard-cut.json |
| Production Home (out of scope) | `ba7b61ab` prefix only (v14) | — | board 2026-12-07T05:15:05Z |

### 5.3 Exact readback commands (named, not run)

- Active deployment and version: `cf workers deployments list`
- Module bytes and SHA-256: `cf workers versions get <version-id> --include modules` (the command named in
  scripts/lib/staging-bundle-pin.ts and docs/V1-SCHEDULED-PUBLICATION-REVIEW.md:192)
- Trigger/calendar state: the Worker Script Schedules API `GET` (the "schedules GET" recorded in the MP-02
  evidence; cleanup uses `PUT []` plus an independent `GET`, docs/V1-SCHEDULED-PUBLICATION-REVIEW.md:143)
- Workflow instance: the `cf` instance read used at admission (absent returns 404 / provider 10400)
- `cf workers triggers deploy --prebuilt` is a write, not a readback.

## 6. Requirement evidence

MP-01 names V1-02, V1-09, V1-10 (docs/PLAN.md:574).

| MP-01 requirement | Evidence path / note | Status at 0f4604a |
| --- | --- | --- |
| V1-02 Reproducible package installation and builds | Frozen install and build checks pass on earlier candidates (docs/V1-RELEASE.md:173, :250); frozen install (1251 packages) recorded at `724e9da` (docs/evidence/2026-12-07/full-validate.md); `check:vendor` is in the validate chain. No clean-Linux receipt exists for this source. | **UNKNOWN** |
| V1-09 Complete engineering gates | Full validate Run 2 green at `724e9da`: exit 0, 3380 passed / 34 skipped, 3m12s, Bun 1.3.5, Node v26.3.1 (docs/evidence/2026-12-07/full-validate.md); workerd suite added to CI, 37 files / 326 passed / 2 skipped (docs/evidence/2026-12-07/ci-workerd.md). No full validate is recorded on `0f4604a`. | **UNKNOWN** |
| V1-10 Reviewable release candidate | docs/V1-RELEASE.md:181: "Draft candidate; production acquisition, hosted acceptance and final audit pending". This packet is a preparation artifact; D-05 approval happens after it. | **UNMET** |

MP-01 exit evidence is "one source-specific inventory connects the ten release requirements to their
current receipts and remaining tasks" (docs/PLAN.md MP-01). The last inventory, v3, is from 2026-10-31 for
`9e2fe178`/`26d5049` (docs/evidence/2026-10-31/v1-candidate-inventory-v3.json); no inventory exists for
0f4604a. The earlier MP-01 packet draft binds an older lineage and says "DRAFT (not frozen)"
(docs/evidence/2026-12-06/mp01-candidate-packet-draft.md); this packet supersedes it.

All ten release requirements at this source, for the inventory:

| Requirement | Evidence | Status |
| --- | --- | --- |
| V1-01 One CHS identity and metering path | Hosted migration remains open (docs/V1-RELEASE.md:172) | UNMET |
| V1-02 Reproducible package installation and builds | as above | UNKNOWN |
| V1-03 Retrieval and BYOK correctness | Hosted acceptance remains open (docs/V1-RELEASE.md:174) | UNMET |
| V1-04 Recoverable ingestion | Hosted vector visibility / coherent serving open (:175) | UNMET |
| V1-05 Automated immutable snapshots | MP-02 gate PASS/closed 2026-12-07: 238/238 artifacts, manifest `43fdb996` exactly (docs/RECONCILED-PLAN.md:220; docs/evidence/2026-12-06/mp02-auth-fresh-attempt.md). The V1-RELEASE status row (:176) predates the closure. | **MET** (staging first publication) |
| V1-06 Verified restore and corpus-text migration | Production cutover pending (:177) | UNMET |
| V1-07 Broad, measured retrieval quality | D-01 measured **Fail** on completeness (docs/RECONCILED-PLAN.md §6.2) | UNMET |
| V1-08 Honest, complete v1 surfaces | D-02 closed incomplete 7/8; route checks open (:179) | UNMET |
| V1-09 Complete engineering gates | as above | UNKNOWN |
| V1-10 Reviewable release candidate | as above | UNMET |

Counts: **1 met, 7 unmet, 2 unknown**. For the three MP-01-named requirements: **0 met, 1 unmet, 2 unknown**.

## 7. Gap list

What must be confirmed before MP-01 can close:

1. **Current deployment identity.** Read the active version of `civicsignal-v1-stage-nov16-snapshot` with
   `cf workers deployments list`, then its module with `cf workers versions get <version-id> --include modules`.
   Everything after 2026-12-07T04:25:11Z is UNKNOWN (§5.1).
2. **Bundle-to-source equality.** No rebuild receipt exists at 0f4604a. The recorded pin `261869 / 7f008014`
   came from the deployed module on the c754678 lineage; `git diff --stat c754678..HEAD -- services/snapshot`
   is empty and package dependencies are unchanged, so the snapshot source inputs did not change, but a
   byte-for-byte rebuild from 0f4604a with the recorded esbuild parameters and a comparison to the pin is
   still required.
3. **Full validate on the exact source.** The last full validate is at `724e9da` (green after the
   qualification-lineage fix); run `CIVICSIGNAL_WORKERD_TESTS=1 bun run validate` on 0f4604a with pinned Bun
   1.3.5 and record commit + runtime + counts. A clean Linux CI receipt for V1-02 at this source is also
   absent.
4. **Operator and credentials for the next operation.** Name the release engineer and staging operator, the
   credential source and expiry, and the approved window (D-03/D-04-adjacent). The MP-02 attempt used an
   OAuth profile plus the gh store; the prepared configs were deleted.
5. **Committed staging config.** The qualified staging Worker is `civicsignal-v1-stage-nov16-snapshot`, while
   the committed services/snapshot/wrangler.jsonc names `civicsignal-snapshot`; the deployed config exists
   only as recorded hashes (§3). A durable, reviewed staging config (or an explicit statement that the
   prepared packet is the authority) is needed.
6. **Calendar and Workflow identity.** Trigger/calendar state was last read empty at 2026-12-07T04:25:22Z;
   the current schedule needs a fresh schedules `GET`, and the current Workflow id is UNKNOWN (the last
   recorded id is `c8ba63d3` from 2026-11-25).
7. **Requirement dispositions.** V1-02 and V1-09 are UNKNOWN and V1-10 is UNMET at this source; regenerate
   the ten-requirement inventory on 0f4604a (the v3 inventory is from 2026-10-31).
8. **Downstream gates stay separate.** D-01 (Fail) and D-02 (7/8) block MP-03 and MP-06, not MP-01; do not
   read this packet as qualifying serving or chat.

---

## Appendix: source file hashes at 0f4604a

Computed with `shasum -a 256` in the clean worktree, so a reader can verify each cited file.

| File | SHA-256 |
| --- | --- |
| docs/evidence/2026-12-06/mp02-auth-fresh-attempt.md | `2361b931e526bace775ed4a0d9742bdd0536b00795855215c637d046d8ac23d3` |
| docs/evidence/2026-12-07/full-validate.md | `85ca44caf1fccc498a037ea50ea1b1ad0b5150001a1ecde912362410fec1672c` |
| docs/evidence/2026-12-07/ci-workerd.md | `0480b31982c586940493132f7e07ef1b2fb517a89b5e4f2171440e0cc8da9a1e` |
| scripts/lib/staging-bundle-pin.ts | `3e493b5b818b13043aae751996f5b62a357b816fe944fc8cbf9663a11c99c3e5` |
| services/snapshot/qualification-reference-data.ts | `de352e85fdce4143705c9b1851da74507e59a9c27712ca52ddfc1ce42da3cd15` |
| services/snapshot/wrangler.jsonc | `d5643ef62513c21b36a19b1851e6a79832133d074e52e41ab248e27227997dae` |
| package.json | `11aeb7cfc64b393d6f4103fd23449f8e152fa2c0159012609b71ba008dbba5db` |
| bun.lock | `15cf14def0314dccd18f6c8b1c1b69105d42793160316145192af110a2cf7703` |
| vendor/chs-manifest.json | `b3060fa31434801237b2f5722d4ff8e377bf7673b63ca2da5aa7fc2a528a4189` |

---

## 8. Closure pass - 2026-12-07 (assessed source `46fcd90`)

**Source rebind.** origin/main advanced from `0f4604a` (§1) to
`46fcd9036e3bcc071a59946e76e3c23c9a1854be` (PR 114, committed 2026-12-07T06:35:37Z) before this pass.
The §1 drift note says a later head invalidates the old binding, so this pass was assessed in a fresh
clean worktree off that head: branch `em/mp01-closure`, tree
`e1daa3ae6fd87bbf6f664e7b060a87dabe8a2377`, 698 commits, with `d65595b` (post-G-14) and `0f4604a`
both ancestors. Sections 1-7 remain the record at `0f4604a`; where this section differs, this section
wins. No hosted call was made in this pass.

- Local receipts: docs/evidence/2026-12-07/mp01-closure-local.md
- Regenerated ten-requirement inventory: docs/evidence/2026-12-07/v1-candidate-inventory-v4.json

### 8.1 Rerun locally at 46fcd90

| Check | Result |
| --- | --- |
| `bun install --frozen-lockfile` (Bun 1.3.5) | 1251 packages; `bun.lock` unchanged, SHA-256 `15cf14de...` |
| `bun run check:vendor` | 141 files verified at `592aa6cb...` |
| `CIVICSIGNAL_WORKERD_TESTS=1 bun run validate` | **exit 0** - 242 files passed / 2 skipped, 3433 tests passed / 34 skipped, Bun 1.3.5, Node v26.3.1, wall 263 s |
| `bun run build` | **exit 0** - 29 dry-run Worker bundles, 56 s |

Dependency binding at this source is unchanged from §4: `bun.lock` `15cf14de...`,
`package.json` `11aeb7cf...`, vendor manifest `b3060fa3...` (revision `592aa6cb...`, 7 packages /
141 files), vendor tree `2cbf46b1...`.

### 8.2 Bundle-to-source equality: measured FAIL at 46fcd90 (new finding)

Rebuilding `services/snapshot/qualification-worker.ts` with the exact esbuild options from
`scripts/lib/snapshot-qualification-proposal.ts` in a fresh archived checkout of each commit:

| Commit | Bytes | SHA-256 | vs pin `261869` / `7f008014...` |
| --- | --- | --- | --- |
| `c754678` (MP-02 auth-fix source) | 261869 | `7f008014...` | **match** |
| `0f4604a` (§1 source) | 262020 | `4d9fed5c...` | differs |
| `46fcd90` (this pass) | 262020 | `4d9fed5c...` | differs |

The 29-file esbuild input set is identical at all three commits; the difference is content drift after
`c754678` in `src/ingest/reconcile.ts`, `snapshot-format.ts`, `source.ts` and `statutes.ts`. So §7
gap 2's premise ("the snapshot source inputs did not change") no longer holds: the pin exactly
describes the deployed MP-02 module, not the current head, and the tracked verifier would refuse any
packet built from this source. No local rebuild can close this. It needs a staging deploy of the
snapshot Worker from this exact source followed by
`cf workers versions get <version-id> --include modules` to refresh the pin: **1 staging deploy
(write) + 2 read-only calls, owner EM/operator, under a named D-03 budget; starts stay 0.**

### 8.3 Per-item state (the 7 unmet and 2 unknown from §6)

| Item | Prior | After | Evidence, or named gap (owner; cost) |
| --- | --- | --- | --- |
| V1-01 | UNMET | OPEN | Local auth/metering tests pass in 8.1. Missing: hosted auth migration readback (active authority; preserved key hashes, customer IDs, counters). Owner: release engineer + store administrators. Cost: 2-4 read-only cf/d1 reads, no spend; migration write under D-03. |
| V1-02 | UNKNOWN | **CLOSED locally** | Frozen install, 141 vendored files, four compilers and 29 dry-run bundles at 46fcd90. Missing: clean-Linux receipt. Owner: release engineer (EM reads the PR's Basic CI). Cost: 1 read-only `gh pr checks <n>`, no spend. |
| V1-03 | UNMET | OPEN | Local regressions pass. Missing: positive authenticated hosted Zen acceptance (sealed one-request proposal). Owner: product owner + release engineer. Cost: 1 provider generation + staging calls under D-03. |
| V1-04 | UNMET | OPEN | Local recovery tests pass. Missing: hosted vector visibility and coherent serving on this candidate. Owner: release engineer/operator. Cost: bounded staging reads + serving calls under D-03. |
| V1-06 | UNMET | OPEN | Local restore/text mechanisms pass. Missing: production acquisition, hosted protected copy, migration/rollback rehearsal (MP-04/MP-05). Owner: release engineer + store administrators. Cost: D-03 production window; D-04 writers/interval. |
| V1-07 | UNMET | OPEN | D-01 measured Fail (calibration 0/20 not run). Missing: budgeted hosted rerun with holdout + benchmark + calibration and an accepted result. Owner: release engineer; budget product owner. Cost: one hosted rerun under D-03. |
| V1-08 | UNMET | OPEN | D-02 closed incomplete 7/8 (FR election 502). Missing: 8-case rerun + independent review; issue-4 contract. Owner: product owner + release engineer. Cost: 8 hosted captures + review under D-03. |
| V1-09 | UNKNOWN | **CLOSED locally** | Full validate green at 46fcd90 (8.1). Missing: clean-Linux CI receipt. Owner: release engineer (EM reads PR checks). Cost: 1 read-only `gh pr checks <n>`, no spend. |
| V1-10 | UNMET | OPEN | Candidate is source-bound and re-validated; final audit and D-05 approval depend on the rows above. Owner: product/release owners via D-05. Cost: review only, no hosted calls. |

Counts after this pass: **3 met (V1-02, V1-05, V1-09), 7 unmet, 0 unknown** - previously 1 met /
7 unmet / 2 unknown. V1-02 and V1-09 are met on local evidence; their clean-Linux CI receipt is
produced by the PR's Basic CI and is not read in this pass (no gh read budget), so
`cleanLinuxQualifiedForThisSource` stays false.

### 8.4 Effect on the §7 gap list

| §7 gap | State after this pass |
| --- | --- |
| 1 current deployment identity | OPEN - 2 read-only calls (`cf workers deployments list`, `cf workers versions get <id> --include modules`); owner EM/operator. |
| 2 bundle-to-source equality | OPEN and now measured as failing - §8.2; 1 staging deploy + readback under D-03. |
| 3 full validate on exact source | **CLOSED at 46fcd90** - exit 0, 3433 passed / 34 skipped; clean-Linux readback remains. |
| 4 operator and credentials | OPEN - naming the release engineer/staging operator, credential source/expiry and approved window is EM/operator work; no local evidence can produce it. |
| 5 committed staging config | OPEN - `services/snapshot/wrangler.jsonc` still names `civicsignal-snapshot`; a reviewed staging config is a local change owned by the release engineer. |
| 6 calendar and Workflow identity | OPEN - fresh schedules GET + Workflow read: 2 read-only calls, owner EM/operator. |
| 7 requirement dispositions | **REGENERATED** - v4 inventory at 46fcd90 (§8.3). |
| 8 downstream gates | UNCHANGED - D-01 Fail and D-02 7/8 block MP-03/MP-06, not MP-01. |

This pass authorizes nothing: no deploy, no hosted call, no spend, no production action, and the
starts flag was not touched.

## 9. Staging bundle readback - 2026-12-07 (MP-01 bundle-pin gap)

**Authority.** The user approved this staging-only deploy plus version readback on 2026-12-07
(wave worker DEP, `ses_daf7c3d82ffdovQLIN448Xw7bQ`, under EM `ses_db13caa8bffeZD7P9tTmITxcPE`).
It authorizes no production action and no source run.

**Source.** origin/main `3ad4037c95b2235be2636592ce916bd11d142e03`, clean worktree `wt-dep`
(`/private/var/folders/f3/n5tk3w792px0vctvqjytc6t00000gn/T/opencode/wt-dep`, branch
`em/staging-bundle-readback`).
origin/main advanced by eight docs-only commits (D-04, item-9, release-gate plan, D-06) during
the session; none touches the 29 bundle inputs, so the deployed module also equals a rebuild from
the current head.

**Build.** `services/snapshot/qualification-worker.ts` with the exact esbuild options from
`scripts/lib/snapshot-qualification-proposal.ts` (bundle, esm, browser, es2022, external
`cloudflare:*`/`node:*`, legal comments none, empty raw tsconfig), pinned Bun 1.3.5. The 29-input
set is unchanged from §8.2. Local bundle: **262020 bytes**, SHA-256
`4d9fed5c2cce4af73ae71b2b4e7de779c51fd4f6e9011dde49ed3344dbebe7fe`.

| Item | Value |
| --- | --- |
| Worker (staging only) | `civicsignal-v1-stage-nov16-snapshot`, account `ad5ec479b9a421faa2ed06c3d1c2b23a` |
| Version BEFORE | `5388ab33-dc24-4049-8c53-b9accf11f01e` (number 15), deployment `31ec83d3-6018-49de-a6a3-af021fd4b016`; readback 261869 bytes / `7f008014...` |
| Version uploaded | `fbf61fcf-f894-4dd7-8b2b-c7818f167da9` (number 16), tag `dep-staging-readback-20261207` |
| Deployment AFTER | `177c8ec0-b9c2-4978-a0b8-6cbcba9d50f9`, 100%, created `2026-12-07T12:47:55.909567Z` |
| Deployed module AFTER | `candidate.mjs`, 262020 bytes, SHA-256 `4d9fed5c...` - exactly the local bundle |
| Bindings | 10 by name/type, unchanged: `CORPUS` r2_bucket, `GITHUB_TOKEN` secret_text (preserved by the upload, never read), `SNAPSHOT` workflow, 7 plain_text vars |
| Cron calendar | schedules GET after deployment: `[]`; no `cf workers triggers deploy` was run |
| starts_enabled | `"0"` (read-only D1 query; `changes: 0`) |

**Commands.** `cf workers versions create --prebuilt` in the prepared BOS directory, then
`cf workers deployments create --worker civicsignal-v1-stage-nov16-snapshot --strategy percentage
--versions '[{"version_id":"fbf61fcf-f894-4dd7-8b2b-c7818f167da9","percentage":100}]'`, then
`cf workers versions get fbf61fcf-f894-4dd7-8b2b-c7818f167da9 --worker-id
civicsignal-v1-stage-nov16-snapshot --include modules`, decoding `content_base64` and hashing
locally. The version readback was taken both before and after activation and was identical. No
wrangler command was used.

**Pin diff.** `scripts/lib/staging-bundle-pin.ts`: 261869 / `7f008014...` ->
262020 / `4d9fed5c...`. This closes the §8.2 finding: the deployed staging module now equals the
module rebuilt from origin/main. The previous deployment remains in the deployment history.

## 10. Readiness rebind - 2026-12-07 (assessed source 565e283)

**Precedence.** This section supersedes §8 and §9 for the current head
`565e283c0f26a00d48b59e6ba984b6ed30b334e7`. Sections 1-9 remain the historical record at their own
assessed sources and are not rewritten. Where §8 or §9 differs from this section, this section wins for
`565e283`; §8 remains the record at `46fcd90` and §9 the hosted readback record at `3ad4037`.

No hosted call was made in this pass. It authorizes no deploy, no spend and no production action.

### 10.1 Source binding

| Item | Value | Source |
| --- | --- | --- |
| Exact commit | `565e283c0f26a00d48b59e6ba984b6ed30b334e7` | `git rev-parse HEAD` in the worktree below |
| Tree | `baf970e81a586b91ec147995ba346cf5586734cc` | `git rev-parse HEAD^{tree}` |
| Branch | `docs/mp01-mp03-readiness` | `git branch --show-current` |
| Worktree | `/private/var/folders/f3/n5tk3w792px0vctvqjytc6t00000gn/T/opencode/wt-mp23` | worktree prepared by the Engineering Manager |
| Clean tree | `git status --porcelain=v1` returns one entry, `?? node_modules` | Measured before this section was written. `node_modules` is the gitignored symlink to the main checkout's install, an environment artifact of this pass; there is no tracked change. |
| Earlier assessed sources | `0f4604a` (§1), `46fcd90` (§8), `3ad4037` (§9 pin source) and `c754678` (MP-02) are all ancestors | `git merge-base --is-ancestor <commit> HEAD` -> yes for each |
| origin/main | `4f79e88`; `565e283` is its ancestor (one commit behind) | `git rev-parse origin/main`; `git merge-base --is-ancestor 565e283 origin/main` -> yes |
| Runtime | Bun 1.3.5 (repo pin), Node v26.3.1, macOS arm64 27.2.1 | `bun --version`, `node --version`, `uname -m` |

Dependency binding at this source: `bun.lock` `15cf14de...` (byte-identical to §8's),
`package.json` `0fbee984...` (changed since §8's `11aeb7cf...`; the lockfile did not change),
vendor manifest `b3060fa3...` revision `592aa6cb...` (7 packages / 141 files, verified by
`check:vendor` in §10.4), vendor tree `2cbf46b1...`, and `scripts/lib/staging-bundle-pin.ts`
`4758fb63...` carrying 262020 / `4d9fed5c...`.

### 10.2 Bundle-to-source equality at 565e283

Entry point `services/snapshot/qualification-worker.ts`, rebuilt with the recorded options (bundle,
esm, platform browser, target es2022, external `cloudflare:*` and `node:*`, legal comments none,
`tsconfigRaw: {}`) under pinned Bun 1.3.5. The tracked pin is
`STAGING_SNAPSHOT_BUNDLE` = 262020 bytes / `4d9fed5c...` (`scripts/lib/staging-bundle-pin.ts:20-21`).

| Layout | Commit | Bytes | SHA-256 | Matches pin |
| --- | --- | --- | --- | --- |
| Worktree with the mandated out-of-tree `node_modules` symlink | `565e283` | 263606 | `29bd3e8ad50f07b0285ba9fb67f5b66bb78fe6dcbb7d887afa19ee46b4fad719` | **no** (path strings only) |
| Same output, module-path prefixes normalized to `node_modules` | `565e283` | **262020** | `4d9fed5c...` | **yes**, byte-identical |
| Self-contained Bun-layout `node_modules` | `3ad4037` (pin source) | **262020** | `4d9fed5c...` | **yes** |
| Self-contained Bun-layout `node_modules` | `565e283` | **262020** | `4d9fed5c...` | **yes** |

The raw 263606 figure is an environment artifact, not drift: esbuild embeds each input module's path in
its wrapper, and the out-of-tree symlink resolves to
`../../../../../../../../Users/ladmin/WebProjects/civicsignal/node_modules` (73 characters) instead of
`node_modules` (12). There are 26 such strings; 26 x (73 - 12) = 1586 = 263606 - 262020, and replacing
the prefix reproduces the pinned bytes exactly. A self-contained Bun-layout tree in the system temp
directory (packages copied, no install) rebuilds 262020 / `4d9fed5c...` at both commits.

Input-set attribution against the pin source `3ad4037c95b2235be2636592ce916bd11d142e03`
(`git diff --stat 3ad4037..565e283 -- <16 tracked input files>`): **empty**. The 29-input set is 16
tracked files plus 13 dependency files; the tracked inputs and `package.json`/`bun.lock` are unchanged
between the two commits, and esbuild 0.28.2, fast-xml-parser 4.5.7 and strnum 1.1.2 are the same on
both sides. There is therefore no source and no toolchain drift: the pin holds at `565e283`, and §8.2's
mismatch (measured against the earlier 261869 / `7f008014...` pin) is historical, closed by §9's pin
refresh.

### 10.3 Ten-requirement inventory at 565e283

Definitions: `docs/V1-RELEASE.md:172-181`; current positions: `docs/V1-RELEASE.md:249-258`. MP-01 names
V1-02, V1-09 and V1-10 (`docs/PLAN.md` MP-01).

| Requirement | Status | Evidence at 565e283 | Remaining gap (owner; cost) |
| --- | --- | --- | --- |
| V1-01 One CHS identity and metering path | **UNMET** | `docs/V1-RELEASE.md:172` ("Hosted migration remains open"); local auth/key/quota/receipt suites pass in §10.4 | Hosted readback of the active auth authority and preserved key hashes/customer IDs/counters after migration. Owner: release engineer + store administrators (EM/operator; user-owned authorities). Cost: 2-4 read-only cf/d1 reads, no spend; a migration write needs D-03. |
| V1-02 Reproducible package installation and builds | **UNKNOWN** | `bun run check:vendor` exit 0, 141 files at `592aa6cb` (§10.4); `bun.lock` unchanged at `15cf14de` since the frozen install of 1251 packages at `46fcd90` (§8.1) | No fresh install at this source (dependencies are the mandated symlink) and no 29 Worker dry-run builds (wrangler is forbidden in this pass). Owner: release engineer. Cost: local only, no hosted calls. |
| V1-03 Retrieval and BYOK correctness | **UNMET** | `docs/V1-RELEASE.md:174`; search/cache/BYOK suites pass in §10.4 | Positive authenticated hosted Zen acceptance (sealed one-request proposal). Owner: product owner + release engineer. Cost: 1 provider generation + staging calls under D-03. |
| V1-04 Recoverable ingestion | **UNMET** | `docs/V1-RELEASE.md:175`; recovery/outbox fault-injection suites pass in §10.4 | Hosted vector visibility and coherent serving on this candidate. Owner: release engineer/operator. Cost: bounded staging D1/R2/Vectorize reads + serving calls under D-03. |
| V1-05 Automated immutable snapshots | **MET** | MP-02 PASS/closed 2026-12-07 (`docs/RECONCILED-PLAN.md:228`, evidence :234); pin equals this source's module (§10.2); staging module readback 262020 / `4d9fed5c...` (§9). `docs/V1-RELEASE.md:176` predates the closure. | None for the gate as recorded. |
| V1-06 Verified restore and corpus-text migration | **UNMET** | `docs/V1-RELEASE.md:177`; restore/text mechanisms pass in §10.4 | Production acquisition, hosted protected copy, production adapter and migration/rollback rehearsal (MP-04/MP-05; D-04 writers). Owner: release engineer + store administrators. Cost: D-03 production window + D-04 maintenance interval. |
| V1-07 Broad, measured retrieval quality | **UNMET** | D-01 **Fail** on the 2026-12-07 capped rerun at `3ad4037`: EN 20/24, FR 24/24, p95 8.81 s, benchmark not run, calibration 20/20 after offline revalidation (`docs/evidence/2026-12-07/d01-capped-rerun.md`; `docs/RECONCILED-PLAN.md:251`) | An accepted D-01 result (holdout + benchmark + calibration) after a named cause is addressed and a fresh ceiling is approved. Owner: release engineer; budget product owner; ceiling user-approved. Cost: one hosted rerun under D-03. |
| V1-08 Honest, complete v1 surfaces | **UNMET** | D-02 closed incomplete 7/8 (FR election 502) (`docs/RECONCILED-PLAN.md:252`; `docs/V1-RELEASE.md:179`) | Full 8-case capture + independent claim review; issue-4 runtime evidence contract. Owner: product owner + release engineer. Cost: 8 hosted captures + review under D-03. |
| V1-09 Complete engineering gates | **UNKNOWN** | `CIVICSIGNAL_WORKERD_TESTS=1 bun run validate` at `565e283`: **exit 1**; typecheck passed; 243 files passed / 2 failed / 2 skipped; 3509 tests passed / 5 failed / 34 skipped; all 5 failures are the owned-builder refusal caused by the out-of-tree `node_modules` symlink (§10.4) | A green full validate at this source with an in-tree `node_modules`, and a clean-Linux CI receipt. Owner: release engineer (EM reruns; reads PR checks). Cost: local rerun (~200 s), 1 read-only `gh pr checks`. |
| V1-10 Reviewable release candidate | **UNMET** | `docs/V1-RELEASE.md:181` (draft candidate; final audit pending) | Item-by-item completion audit and D-05 approval on a concrete switch/rollback candidate. Owner: product/release owners via D-05. Cost: review only, no hosted calls. |

Counts: **1 met, 7 unmet, 2 unknown** (previously at `46fcd90`: 3 met / 7 unmet / 0 unknown). The change
is V1-02 and V1-09 falling from met to unknown: neither a fresh install/build receipt nor a green full
validate exists at `565e283`. For the three MP-01-named requirements: **0 met, 1 unmet, 2 unknown**.

### 10.4 Local checks at 565e283 (pinned Bun 1.3.5)

| Check | Result |
| --- | --- |
| `bun run check:vendor` | **exit 0** - `chs-vendor: 141 files verified at 592aa6cbe4d1f84d6fa57db14e022d1c9681a1f4` |
| `CIVICSIGNAL_WORKERD_TESTS=1 bun run validate` | **exit 1** - chain stopped at `test`; details below |

The validate run used Bun 1.3.5 (pinned, first on PATH) and Node v26.3.1 for the `node` scripts on macOS arm64.

- **Test files:** 243 passed | 2 failed | 2 skipped (247)
- **Tests:** 3509 passed | 5 failed | 34 skipped (3548)
- **Duration:** vitest 164.75 s; wall 200 s
- **Passed before the failure:** `check:runtime-version`, `check:vendor`, `check:lint-ratchet`, `typecheck`.
- **Not run:** the post-`test` checks (`check:runtime`, billing/corpus invariants, pipeline inventory, publications and service collections).

**Failing check and classification.** All five failures are in `test/protected-state-d1-owned.test.ts`
(4) and `test/protected-state-d1-fixture.test.ts` (1), each reported as
`{"error":"protected_owned_preparation_refused","credentialBytesRead":0}` from
`scripts/build-protected-state-d1-owned.mjs:43`. The builder computes
`bundlerPhysical = relative(ROOT, realpathSync(join(ROOT, 'node_modules/esbuild/package.json')))` and later
refuses any source name containing `..`. In this worktree `node_modules` is the mandated symlink to the
main checkout, so `realpathSync` returns
`../../../../../../../../Users/ladmin/WebProjects/civicsignal/node_modules/.bun/esbuild@0.28.2/node_modules/esbuild/package.json`
and the confinement check refuses. The cause is the out-of-tree dependency symlink required by this
pass, not product code: no protected-state source changed since the green full validate at `46fcd90`
(`git diff --name-only 46fcd90..565e283 | grep -i protected` is empty), and the same suites passed there
with an in-tree `node_modules`. **Classification: environmental.** A green receipt at `565e283` remains
missing (V1-09).

### 10.5 §7 gap-list disposition at 565e283

| §7 gap | State | Evidence, owner, cost |
| --- | --- | --- |
| 1 Current deployment identity | **OPEN** | Last recorded readback (§9): version `fbf61fcf-f894-4dd7-8b2b-c7818f167da9`, deployment `177c8ec0-b9c2-4978-a0b8-6cbcba9d50f9` (100%, created 2026-12-07T12:47:55Z); not re-read in this pass. Owner: EM/operator. Cost: 2 read-only calls (`cf workers deployments list`, `cf workers versions get <id> --include modules`). |
| 2 Bundle-to-source equality | **CLOSED locally** | §10.2: rebuild at `565e283` equals the pin (262020 / `4d9fed5c...`) and the 16 tracked inputs are unchanged from the pin source `3ad4037`. No hosted call needed. |
| 3 Full validate on the exact source | **OPEN** | §10.4: validate exit 1 at `565e283` from 5 environmental owned-builder refusals (out-of-tree `node_modules`); clean-Linux CI receipt also absent. Owner: release engineer. Cost: local rerun with an in-tree install, plus 1 read-only `gh pr checks`. |
| 4 Operator and credentials | **OPEN** | Name the release engineer and staging operator, the credential source/expiry and the approved window. Owner: EM/operator + user-owned authorities. Cost: organizational (D-03/D-04). |
| 5 Committed staging config | **OPEN** | `services/snapshot/wrangler.jsonc:3` still names `civicsignal-snapshot` while the qualified staging Worker is `civicsignal-v1-stage-nov16-snapshot`. Owner: release engineer. Cost: local change + review (not this pass's files). |
| 6 Calendar and Workflow identity | **OPEN** | §9 recorded the schedule empty after the 12:47Z deployment, but current trigger/calendar state and Workflow id are unread. Owner: EM/operator. Cost: 2 read-only calls (schedules GET, Workflow read). |
| 7 Requirement dispositions | **REGENERATED** | §10.3 and `docs/evidence/2026-12-07/v1-candidate-inventory-v5.json` at `565e283`: 1 met / 7 unmet / 2 unknown. |
| 8 Downstream gates | **UNCHANGED** | D-01 Fail and D-02 7/8 block MP-03/MP-06, not MP-01 (`docs/RECONCILED-PLAN.md:229`). |

MP-01 remains **Open** (`docs/RECONCILED-PLAN.md:227`). This pass authorizes nothing: no deploy, no hosted
call, no spend, no production action, and the starts flag was not touched.
