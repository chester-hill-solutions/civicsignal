# MP-01 staging deployment identity readback

**Gate:** MP-01 Exact candidate (`docs/RECONCILED-PLAN.md` §6.1; `docs/PLAN.md` MP-01).
**State:** identity read back 2026-12-07. Every field that was read **matches** the last recorded identity. MP-01 remains **Open** on its other gaps (operator naming, committed staging config, calendar/Workflow, clean-Linux receipt).
**Authority:** approved no-spend secondary task (Engineering Manager). Exactly two read-only hosted calls. This record authorizes no deploy, no write, no spend and no production action; production was out of scope and was not touched.

## Target and method

- **Worker:** `civicsignal-v1-stage-nov16-snapshot` - staging only.
- **Account:** `ad5ec479b9a421faa2ed06c3d1c2b23a`, named explicitly on both hosted commands as `CLOUDFLARE_ACCOUNT_ID=...`. The `cf` CLI has no per-command account flag; the value appears in the request URL (see the dry run below).
- **CLI:** `cf` (Cloudflare CLI). No `wrangler` command was used.
- **Auth:** the existing local `cf` profile (`default`). No login, no profile change, no token was read or printed.
- **Local discovery (free; not hosted calls):** `cf cli search "list workers deployments"` returned `cf workers deployments list`; `cf cli search "get workers version"` returned `cf workers versions get`; `cf workers deployments list ... --dry-run` printed `GET https://api.cloudflare.com/client/v4/accounts/ad5ec479b9a421faa2ed06c3d1c2b23a/workers/scripts/civicsignal-v1-stage-nov16-snapshot/deployments` with `bodyKind: none`. Syntax was confirmed locally before any hosted call.
- **Hosted call budget:** 2 of 2 used. The schedules (cron calendar) GET and the D1 `starts_enabled` read were **not** performed because each would be a third hosted call. Both are recorded **UNKNOWN** below.

## Hosted calls

| # | UTC start-end | Exit | stdout bytes | Exact command (account named explicitly) |
| --- | --- | --- | --- | --- |
| 1 | 2026-12-07T16:50:27Z - 16:50:28Z | 0 | 4405 | `CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a cf workers deployments list --worker civicsignal-v1-stage-nov16-snapshot` |
| 2 | 2026-12-07T16:50:46Z - 16:50:47Z | 0 | 352767 | `CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a cf workers versions get fbf61fcf-f894-4dd7-8b2b-c7818f167da9 --worker-id civicsignal-v1-stage-nov16-snapshot --include modules` |

Both commands exited 0 with empty stderr. The version id in call 2 is the active version returned by call 1.

### Call 1 stdout (trimmed)

The output is one JSON object `{"deployments": [...]}` with 10 entries in descending `created_on` order. The CLI help states: "The first deployment in the list is the latest deployment actively serving traffic." Entry 1 verbatim, with the `author_email` line trimmed:

```json
{
  "id": "177c8ec0-b9c2-4978-a0b8-6cbcba9d50f9",
  "source": "cf_cli",
  "strategy": "percentage",
  "annotations": {
    "workers/triggered_by": "deployment"
  },
  "versions": [
    {
      "version_id": "fbf61fcf-f894-4dd7-8b2b-c7818f167da9",
      "percentage": 100
    }
  ],
  "created_on": "2026-12-07T12:47:55.909567Z"
}
```

All 10 entries as returned (entries 2-10 trimmed to this table; `author_email` is repeated on each entry and is trimmed):

| # | Deployment | Version | Traffic | created_on |
| --- | --- | --- | --- | --- |
| 1 | `177c8ec0-b9c2-4978-a0b8-6cbcba9d50f9` | `fbf61fcf-f894-4dd7-8b2b-c7818f167da9` | 100% | `2026-12-07T12:47:55.909567Z` |
| 2 | `31ec83d3-6018-49de-a6a3-af021fd4b016` | `5388ab33-dc24-4049-8c53-b9accf11f01e` | 100% | `2026-12-07T04:25:11.377315Z` |
| 3 | `9af749b2-5629-49a8-8551-172d8086072b` | `4fcd6837-74e1-43fb-af8e-e9ec822fb56e` | 100% | `2026-12-07T04:24:51.815609Z` |
| 4 | `912daa00-cdcd-4c11-a3d6-a7ed45a4a149` | `6e1154b7-80b4-48f6-ba65-3413d6829690` | 100% | `2026-12-07T02:42:58.265314Z` |
| 5 | `6f42e077-f844-4f43-b57d-bb89d9147c8d` | `f0e0cea5-d178-498e-875a-6967471d96ed` | 100% | `2026-12-07T02:37:00.206536Z` |
| 6 | `3b8c85a1-336d-4ad8-a701-e4d5fdb87331` | `dc3f62c5-b53b-4319-9765-d77105a49f37` | 100% | `2026-12-06T23:49:55.924763Z` |
| 7 | `c0e57b3e-2816-425b-8af0-4af14c765c6c` | `f57fe4df-8984-46b5-b505-3b175754a9f4` | 100% | `2026-12-06T23:49:38.678441Z` |
| 8 | `4987f21d-0b36-4b72-8f56-a9f88515736f` | `4595cac0-b902-4cde-ae38-aa68eec90e18` | 100% | `2026-12-06T22:16:59.062597Z` |
| 9 | `dbca3451-0d53-4a4e-a3c5-7820a47525b2` | `ec5ebcde-8316-4b21-a604-b49f74e1ff9d` | 100% | `2026-12-06T20:14:55.70584Z` |
| 10 | `1b25ade7-6d63-404f-91a8-29b7774311c2` | `a51b418e-b210-4840-bec0-18dd28372127` | 100% | `2026-12-06T20:14:21.296875Z` |

### Call 2 stdout (trimmed)

The 352,767-byte response is dominated by `modules[0].content_base64`. Module content is **not recorded here** and was never committed. The fields needed for identity, exactly as returned:

| Field | Exact value |
| --- | --- |
| `id` | `fbf61fcf-f894-4dd7-8b2b-c7818f167da9` |
| `number` | 16 |
| `created_on` | `2026-12-07T12:47:32.985267Z` |
| `annotations["workers/tag"]` | `dep-staging-readback-20261207` |
| `annotations["workers/message"]` | `staging module readback at origin/main 3ad4037 for MP-01 bundle pin refresh` |
| `annotations["workers/triggered_by"]` | `version_upload` |
| `main_module` | `candidate.mjs` |
| `compatibility_date` | `2026-10-22` |
| `compatibility_flags` | `["nodejs_compat"]` |
| `usage_model` | `standard` |
| `limits` | `{"cpu_ms": 300000, "subrequests": 100000}` |
| `exports` | `{"CorpusSnapshot": {"type": "workflow", "name": "civicsignal-v1-stage-nov16-snapshot"}}` |
| `bindings` (10; name/type only) | `CORPUS` r2_bucket; `GITHUB_TOKEN` secret_text; `SNAPSHOT` workflow; `SNAPSHOT_PINNED_COMMIT`, `SNAPSHOT_PINNED_DATE`, `SNAPSHOT_QUALIFICATION_CRON`, `SNAPSHOT_QUALIFICATION_DEADLINE`, `SNAPSHOT_QUALIFICATION_ID`, `SNAPSHOT_QUALIFICATION_TIME`, `SNAPSHOT_STAGE_ID` plain_text |
| `modules` | 1: `candidate.mjs`, `application/javascript+module` |
| `author_email`, `author_id` | present in the response; not recorded |

## Module bytes and SHA-256 (computed locally)

Call 2's `modules[0].content_base64` was decoded locally in Python (`base64.b64decode`), then measured (`len`) and hashed (`hashlib.sha256`). No module content was written to a tracked file or pasted anywhere.

| Module | Content type | Bytes | SHA-256 |
| --- | --- | --- | --- |
| `candidate.mjs` | `application/javascript+module` | **262020** | `4d9fed5c2cce4af73ae71b2b4e7de779c51fd4f6e9011dde49ed3344dbebe7fe` |

## Identity comparison

The recorded identity is `docs/evidence/2026-12-07/mp01-exact-candidate-packet.md` §5.1/§9 (deployment recorded 2026-12-07T12:47Z).

| Field | Recorded | Read back 2026-12-07 | State |
| --- | --- | --- | --- |
| Active version | `fbf61fcf-f894-4dd7-8b2b-c7818f167da9` | `fbf61fcf-f894-4dd7-8b2b-c7818f167da9` | **MATCH** |
| Version number | 16 | 16 | **MATCH** |
| Version tag | `dep-staging-readback-20261207` | `dep-staging-readback-20261207` | **MATCH** |
| Active deployment | `177c8ec0-b9c2-4978-a0b8-6cbcba9d50f9` | `177c8ec0-b9c2-4978-a0b8-6cbcba9d50f9` | **MATCH** |
| Traffic | 100% | 100% (percentage strategy, one version) | **MATCH** |
| Deployment `created_on` | `2026-12-07T12:47:55.909567Z` | `2026-12-07T12:47:55.909567Z` | **MATCH** |
| Module | `candidate.mjs`, 262020 bytes | `candidate.mjs`, 262020 bytes | **MATCH** |
| Module SHA-256 | `4d9fed5c2cce4af73ae71b2b4e7de779c51fd4f6e9011dde49ed3344dbebe7fe` | `4d9fed5c2cce4af73ae71b2b4e7de779c51fd4f6e9011dde49ed3344dbebe7fe` | **MATCH** |
| Bindings | 10 by name/type | 10 by name/type | **MATCH** (count/type; values not read) |
| Cron calendar | `[]` (schedules GET after the 12:47Z deployment) | not read this pass | **UNKNOWN** |
| `starts_enabled` | `"0"` (read-only D1 query) | not read this pass | **UNKNOWN** |

Notes:

- The recorded "created" timestamp is the **deployment** `created_on`; the **version** `created_on` is `2026-12-07T12:47:32.985267Z`, 22.9 s earlier. Both are recorded; neither contradicts the other.
- All 10 listed deployments carry a single version at 100%; the first entry is the active one.

## Result

- Version, version number, tag, active deployment, traffic, deployment creation time, bindings count/type, and module bytes/SHA-256: **MATCH**.
- Cron calendar and `starts_enabled`: **UNKNOWN** - not read, because the two-call budget was used by the identity readback.
- MP-01 remains **Open**. This is the gap-1 (current deployment identity) readback; gaps 4 (operator and credentials), 5 (committed staging config), 6 (calendar and Workflow identity) and the clean-Linux receipt remain open.
