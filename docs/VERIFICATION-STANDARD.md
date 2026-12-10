# Verification standard

A thing is not done because it was built, merged or deployed. It is done when
someone has looked at the deployed artifact and seen it work.

Reports are claims. Receipts and status codes are evidence. When the two
disagree, the evidence wins.

## The rule

Every claim of "done" names one of:

1. A **status code** the reviewer reproduced from outside the system
   (`curl`, an unauthenticated browser, a fresh worktree), or
2. A **receipt** read back from storage (R2 object, D1 row), with the field
   that matters quoted verbatim, or
3. A **screenshot** of the rendered state, when the claim is about the UI.

"I deployed it", "the tests pass" and "the deployment record shows 100%" are
none of these. They are preconditions, not proof.

## What that looks like in practice

| Claim | Not proof | Proof |
| --- | --- | --- |
| A route is live | the deploy succeeded | `curl` returns the expected status and content type |
| A family is healthy | the workflow status is complete | the native receipt's `status` field is `complete` |
| A page works | the code merged | the page renders, signed in, with data |
| A migration applied | the file exists | `d1_migrations` has the row and the schema matches the file |
| A pipeline ran | an occurrence exists | the occurrence's receipt has the expected schema and record count |
| A UI state exists | the asset contains the string | the deployed page shows that state |

## Failure modes this has already caught

Recorded so the next reviewer recognises them:

- **Rollout window.** A deploy reports 100% while the old version still serves.
  Cheap checks taken seconds apart disagree. Re-check after the rollout, and
  make the deploy script fail when the host disagrees.
- **A sibling checkout deploying over you.** Another worktree deploys an older
  build to the same hostname and silently reverts a closure. Deploy only from
  main, and verify the hostname afterwards.
- **A route deployed but not proxied.** The API worker serves it; the public
  host's allowlist does not forward it, so the public URL is 404. Check the
  public URL, not the worker URL.
- **Two stores, one empty.** A surface reads a table nothing writes to while the
  producer writes somewhere else. The feature looks shipped and serves "not
  available" forever. Prove one real record end to end.
- **A run during rollout.** A verification occurrence starts before the new
  image is live, producing a complete receipt for the old code. Confirm the
  image and app version before, not after.
- **Evidence written from intent.** A receipt describing what should have
  happened. Quote raw values; if the value is absent, the proof is absent.

## Deploying the public host

There is exactly one path: `scripts/deploy-cf.sh`. Direct `cf deploy` or
`wrangler deploy` against the public host (`civicsignal-home`, or the API
worker it proxies) is forbidden, including "just this once" from a service
directory. The two service `deploy` scripts now call the entrypoint instead of
`cf deploy`.

The surface has regressed twice this way:

1. A sibling checkout whose HEAD predated a closure deployed an older Home over
   main. The deployment record said 100%; the hostname served the old surface.
2. A temporary config was edited in place and deployed, so the artifact did not
   correspond to any commit.

The entrypoint refuses to build or deploy unless:

- HEAD contains `origin/main` (`git merge-base --is-ancestor origin/main HEAD`).
  Otherwise it prints the two commits and the exact recovery commands and exits
  non-zero.
- The selected service directory, root `package.json` and `bun.lock` are clean.
  Otherwise it lists every dirty path and exits non-zero.

After an `--execute` deploy of `home` or `api-worker`, the entrypoint runs the
nine unauthenticated checks in `scripts/verify-public-surface.ts` and fails the
run on any mismatch. `--no-verify` is refused. The only way past the check is
`--override-surface-verification '<reason>'`, which requires a written reason,
prints a loud warning, and leaves the deploy explicitly unverified.

## Where this is enforced

- `scripts/verify-public-surface.ts` - nine unauthenticated checks, run by the
  deploy script; a mismatch fails the deploy.
- `test/public-surface.test.ts` - configs cannot re-open a second surface.
- `scripts/check-lint-ratchet.mjs`, corpus and inventory checks - drift gates.
- Native receipt readback sweeps under `docs/evidence/<date>/` - the pipeline
  equivalent of looking.

If a check cannot be automated yet, say so in the receipt and name what a human
must look at.
