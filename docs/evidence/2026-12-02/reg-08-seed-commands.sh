#!/bin/sh
# REG-08 seed upload + offline restore (EMITTED ONLY - not executed; no R2/D1 write, no deploy).
# Requires: cf CLI authenticated; name the intended account/profile explicitly (do not rely on defaults).
set -eu
: "${CF_R2_BUCKET:?set CF_R2_BUCKET}"
: "${CF_ACCOUNT_ID:?set CF_ACCOUNT_ID}"          # account_id for /accounts/<id>/r2/...
: "${CF_PROFILE:?set CF_PROFILE}"                # cf auth profile naming that account
export CF_ACCOUNT_ID
SEED="/private/var/folders/f3/n5tk3w792px0vctvqjytc6t00000gn/T/swarm-reg-08-seed-build/seed"
RESTORE="${RESTORE_DIR:-./restored}"
PREFIX="weekly/gazette"
BUCKET="$CF_R2_BUCKET"
PROF="--profile $CF_PROFILE"

CHUNK_KEY="weekly/gazette/chunks/2f7b46053ec46067e131cc451e5a1a72fa1222e0e1d2b38f4c2b0146e41e48c6"
CHUNK_FILE="$SEED/package/chunks/2f7b46053ec46067e131cc451e5a1a72fa1222e0e1d2b38f4c2b0146e41e48c6"
MANIFEST_KEY="weekly/gazette/manifests/6a1a11afb303342a09d95028e475fe8c11d9dd7b5709c979b06862911501bf5e.json"
MANIFEST_FILE="$SEED/package/manifests/6a1a11afb303342a09d95028e475fe8c11d9dd7b5709c979b06862911501bf5e.json"

# ---- UPLOAD (2 objects; max 300 MB/object; chunk is 14,073,867 bytes; manifest 343 bytes) ----
cf r2 objects put "$CHUNK_KEY" --bucket-name "$BUCKET" $PROF --file "$CHUNK_FILE"
cf r2 objects put "$MANIFEST_KEY" --bucket-name "$BUCKET" $PROF --file "$MANIFEST_FILE"

# ---- RESTORE (offline; download manifest + chunks, verify sha256, snapshot.restore) ----
mkdir -p "$RESTORE/downloads/$PREFIX/chunks" "$RESTORE/downloads/$PREFIX/manifests" "$RESTORE/archive"
cf r2 objects get "$MANIFEST_KEY" --bucket-name "$BUCKET" $PROF > "$RESTORE/downloads/$MANIFEST_KEY"
cf r2 objects get "$CHUNK_KEY" --bucket-name "$BUCKET" $PROF > "$RESTORE/downloads/$CHUNK_KEY"
# verify per-chunk sha256 against the manifest before restoring (never trust bytes alone):
sha256sum "$RESTORE/downloads/$CHUNK_KEY"
# restore (no network): services/institution-coverage/container/snapshot.py
#   snapshot.restore(root=$RESTORE, manifest=<downloaded manifest>, read_chunk=key->$RESTORE/downloads/<key>, allowed=('archive',), prefix=$PREFIX)
# then verify EVERY retained issue offline:
#   python3 scripts/gazette-regulatory-lifecycle.py --verify-archive "$RESTORE/archive/lifecycle/<issue>/latest.json"
#   service.read_checkpoint($RESTORE/archive/lifecycle)  # services/gazette/lifecycle.py:read_checkpoint (python)
