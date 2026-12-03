#!/bin/sh
# REG-08 seed upload + offline restore. The merged snapshot was uploaded to civicsignal-stage-weekly
# on 2026-12-03 (3 objects) and then restored from an R2 readback; no D1 write, no deploy.
# Requires: cf CLI authenticated; name the intended account/profile explicitly (do not rely on defaults).
# The snapshot merges the bounded lifecycle seed with the live archive's gazette-preview.sqlite and
# dist/gazette (201 live files preserved byte-for-byte) and replays 26 issues, checkpoint 2022-12-21.
# See reg-08-seed-build.json for the manifest hashes and the readback proof.
set -eu
: "${CF_R2_BUCKET:?set CF_R2_BUCKET}"
: "${CF_ACCOUNT_ID:?set CF_ACCOUNT_ID}"          # account_id for /accounts/<id>/r2/...
: "${CF_PROFILE:?set CF_PROFILE}"                # cf auth profile naming that account
export CF_ACCOUNT_ID
REPO_ROOT="${REPO_ROOT:-$(pwd)}"
SEED="/private/var/folders/f3/n5tk3w792px0vctvqjytc6t00000gn/T/reg08-merged"
RESTORE="${RESTORE_DIR:-./restored}"
PREFIX="weekly/gazette"
BUCKET="$CF_R2_BUCKET"
PROF="--profile $CF_PROFILE"

CHUNK_KEY="weekly/gazette/chunks/afc5f40693c754dec170a0f0cc7b85b3e13f059308196d1636ce295493355795"
CHUNK_FILE="$SEED/package/chunks/afc5f40693c754dec170a0f0cc7b85b3e13f059308196d1636ce295493355795"
MANIFEST_KEY="weekly/gazette/manifests/33a94bcbf1e479f9b3e9d22f64dad670f0693249740dc0932045beed940a31b4.json"
MANIFEST_FILE="$SEED/package/manifests/33a94bcbf1e479f9b3e9d22f64dad670f0693249740dc0932045beed940a31b4.json"
BOOTSTRAP_KEY="weekly/gazette/bootstrap.json"
BOOTSTRAP_FILE="$SEED/bootstrap.json"

# ---- UPLOAD (3 objects; max 300 MB/object; chunk is 15,871,094 bytes; manifest 343 bytes; bootstrap 193 bytes) ----
cf r2 objects put "$CHUNK_KEY" --bucket-name "$BUCKET" $PROF --file "$CHUNK_FILE"
cf r2 objects put "$MANIFEST_KEY" --bucket-name "$BUCKET" $PROF --file "$MANIFEST_FILE"
cf r2 objects put "$BOOTSTRAP_KEY" --bucket-name "$BUCKET" $PROF --file "$BOOTSTRAP_FILE"

# ---- RESTORE (offline; download bootstrap + manifest + chunk, verify sha256, snapshot.restore) ----
mkdir -p "$RESTORE/downloads/$PREFIX/chunks" "$RESTORE/downloads/$PREFIX/manifests" "$RESTORE/archive-root"
cf r2 objects get "$BOOTSTRAP_KEY" --bucket-name "$BUCKET" $PROF > "$RESTORE/downloads/$BOOTSTRAP_KEY"
cf r2 objects get "$MANIFEST_KEY" --bucket-name "$BUCKET" $PROF > "$RESTORE/downloads/$MANIFEST_KEY"
cf r2 objects get "$CHUNK_KEY" --bucket-name "$BUCKET" $PROF > "$RESTORE/downloads/$CHUNK_KEY"
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$RESTORE/downloads/$CHUNK_KEY"
else
  shasum -a 256 "$RESTORE/downloads/$CHUNK_KEY"
fi
# restore + verify (no network). snapshot.restore checks the manifest hash, then every
# retained issue replays from its own bytes and the checkpoint is re-read through the service.
python3 - "$REPO_ROOT" "$RESTORE" "$PREFIX" <<'PY'
import importlib.util, json, sys
from pathlib import Path

repo, restore, prefix = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
sys.path.insert(0, str(repo / 'services/institution-coverage/container'))
import snapshot

spec = importlib.util.spec_from_file_location('gazette_lifecycle_service', repo / 'services/gazette/lifecycle.py')
service = importlib.util.module_from_spec(spec)
spec.loader.exec_module(service)

downloads = restore / 'downloads' / prefix
bootstrap = json.loads((downloads / 'bootstrap.json').read_bytes())
manifest_path = downloads / 'manifests' / (bootstrap['key'].rsplit('/', 1)[-1])
manifest_bytes = manifest_path.read_bytes()
if len(manifest_bytes) != bootstrap['bytes'] or snapshot.digest(manifest_bytes) != bootstrap['sha256']:
    raise SystemExit('The bootstrap pointer does not match the downloaded manifest.')
manifest = json.loads(manifest_bytes)

def read_chunk(key):
    return (downloads / key[len(prefix) + 1:]).read_bytes()

snapshot.restore(restore / 'archive-root', manifest, read_chunk, allowed=('archive',), prefix=prefix)
lifecycle_root = restore / 'archive-root' / 'archive' / 'lifecycle'
checkpoint = service.read_checkpoint(lifecycle_root)
days = sorted(p.name for p in lifecycle_root.iterdir() if p.is_dir())
verified = sum(1 for day in days if service.verify_issue(lifecycle_root, day))
print(json.dumps({'issuesVerified': checkpoint['issuesVerified'], 'lastVerifiedIssue': checkpoint['lastVerifiedIssue'],
                  'issueDirs': len(days), 'replayed': verified}))
if verified != len(days) or verified != checkpoint['issuesVerified']:
    raise SystemExit('The lifecycle seed did not replay completely.')
PY
