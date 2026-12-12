# Institution coverage container rollout - 2026-12-12

Deployed the three queued institution-coverage changes with a container rollout.

| Commit | Change |
| --- | --- |
| `8465288` | pin the editions inventory to the HTML receipt before reducing |
| `8427993` | refuse a malformed HTML attempt run id |
| `c458b8c` | raise the coverage container to `standard-3` |

Source: worktree `/Users/ladmin/WebProjects/civicsignal-ic-binding` at `c458b8c`, which is an ancestor
of `origin/main`. Bun: **system bun 1.4.4** (the pinned 1.3.5 binary is absent from this machine).

Command:

```sh
CLOUDFLARE_ACCOUNT_ID=ad5ec479b9a421faa2ed06c3d1c2b23a \
  npx wrangler deploy --config services/institution-coverage/wrangler.jsonc \
  --containers-rollout immediate --tag ic-html-pin-standard3 \
  --message 'Pin HTML edition pair, harden run id, standard-3 disk'
```

## Deployment record (read back with cf, raw)

Worker deployment (`cf workers deployments list --worker civicsignal-stage-institution-coverage`):

```json
{
  "id": "4625e938-be6a-4e18-bdeb-511e3d6c554b",
  "created_on": "2026-12-12T21:14:08.990286Z",
  "versions": [
    { "version_id": "17f2f59f-9046-4a54-b5f7-7f7e42aeda15", "percentage": 100 }
  ]
}
```

Worker version (`cf workers versions get 17f2f59f-... --worker-id civicsignal-stage-institution-coverage`):

```json
{
  "id": "17f2f59f-9046-4a54-b5f7-7f7e42aeda15",
  "created_on": "2026-12-12T21:14:08.990286Z",
  "annotations": {
    "workers/message": "Pin HTML edition pair, harden run id, standard-3 disk",
    "workers/tag": "ic-html-pin-standard3",
    "workers/triggered_by": "upload"
  }
}
```

Container application (`cf containers applications get a0388437-a01a-4283-9017-d48f64450c3b`):

```json
{
  "version": 32,
  "updated_at": "2026-12-12T21:16:36.512Z",
  "image": "registry.cloudflare.com/ad5ec479b9a421faa2ed06c3d1c2b23a/civicsignal-stage-institution-coverage@sha256:f647a69c6e6ee616b466d2b62a247e6f5b53693c65debbc7e797cfcf577230a7",
  "vcpu": 2,
  "memory": "8GiB",
  "disk": { "size_mb": 16000, "size": "16GB" }
}
```

Before this rollout the same application read: version `31`, image
`...@sha256:ca7fd502bf8046779f6986923e11be287105445c9571812c82695edf62672ebe`, vcpu `1`,
memory `6GiB`, disk `12000 MB (12GB)`.

The deploy log's applied diff:

```
- "image": "...@sha256:ca7fd502..."
+ "image": "...@sha256:f647a69c..."
- "instance_type": "standard-2"
+ "instance_type": "standard-3"
...
Current Version ID: 17f2f59f-9046-4a54-b5f7-7f7e42aeda15
```

## Disk

| Point | Host free |
| --- | ---: |
| before the build | 10 GiB |
| mid-build (poppler compile) | 5.0 GiB |
| lowest observed during image push | 2.7 GiB |
| after the rollout | 3.1 GiB |
| after `docker builder prune -f` (3.099 GB reclaimed) | 4.8 GiB |

No other rollout was running when this deploy started. The build reused the existing Docker layers
except the poppler stage, which Docker rebuilt from cache miss; no stage was forced.

## Not verified

The end-to-end proof is the next scheduled occurrence, **2026-12-19T16:00Z**
(`institution-coverage-1797696000000`). No occurrence was run: the last full one took 172 minutes,
and the pin is proven by the test suite while the disk change is proven by the container record above.