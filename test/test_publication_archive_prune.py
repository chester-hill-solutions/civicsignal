"""Reachability and guard tests for the publication archive prune."""

from hashlib import sha256
import json
import unittest

from services.publications.prune_archive import StoredObject, plan, prune

BASE = "weekly/publication-demo"
CHUNK = "a" * 64
BASELINE = "b" * 64
ORPHAN = "c" * 64


def manifest(*checksums):
    chunks = [{"key": f"{BASE}/chunks/{checksum}", "sha256": checksum, "bytes": 4}
              for checksum in checksums]
    return json.dumps({"schemaVersion": 1, "roots": ["archive"], "compressedBytes": 4 * len(chunks),
                       "sha256": "f" * 64, "chunks": chunks}).encode()


class MemoryStore:
    def __init__(self, objects):
        self.objects = dict(objects)
        self.deleted = []

    def list(self, prefix):
        return [StoredObject(key, len(body)) for key, body in sorted(self.objects.items())
                if key.startswith(prefix)]

    def read(self, key):
        if key not in self.objects:
            raise KeyError(key)
        return self.objects[key]

    def delete(self, key):
        self.deleted.append(key)
        self.objects.pop(key, None)


def archive(attempt="active", bootstrap=None):
    """A tiny archive: one active manifest, one baseline manifest, one orphan chunk."""
    objects = {}
    for checksum in (CHUNK, BASELINE, ORPHAN):
        objects[f"{BASE}/chunks/{checksum}"] = b"data"
    for checksum in (CHUNK, BASELINE):
        body = manifest(checksum)
        objects[f"{BASE}/manifests/{sha256(body).hexdigest()}.json"] = body
    active = f"{BASE}/manifests/{sha256(manifest(CHUNK)).hexdigest()}.json"
    baseline = f"{BASE}/manifests/{sha256(manifest(BASELINE)).hexdigest()}.json"
    ref = lambda key: {"key": key, "sha256": key.rsplit("/", 1)[-1][:-5],
                       "bytes": len(objects[key])}  # noqa: E731
    objects[f"{BASE}/latest-complete.json"] = json.dumps({"state": ref(active)}).encode()
    objects[f"{BASE}/latest-attempt.json"] = json.dumps(
        {"state": ref(baseline if attempt == "baseline" else active)}).encode()
    if bootstrap:
        objects[f"{BASE}/bootstrap.json"] = json.dumps(ref(bootstrap)).encode()
    objects[f"{BASE}/reports/deadbeef.json"] = b"{}"
    objects[f"{BASE}/runs/instance.json"] = b"{}"
    return MemoryStore(objects)


class ReachabilityTests(unittest.TestCase):
    def test_only_chunks_unreachable_from_a_recovery_pointer_are_candidates(self):
        # latest-attempt names the active manifest, so the old baseline chunk is
        # residue: its manifest stays, its pages do not.
        current = plan(archive(), BASE)
        self.assertEqual({obj.key for obj in current.candidates},
                         {f"{BASE}/chunks/{BASELINE}", f"{BASE}/chunks/{ORPHAN}"})
        self.assertIn(f"{BASE}/chunks/{CHUNK}", current.protected)

    def test_a_baseline_manifest_protects_its_objects(self):
        current = plan(archive(attempt="baseline"), BASE)
        self.assertEqual({obj.key for obj in current.candidates}, {f"{BASE}/chunks/{ORPHAN}"})
        self.assertIn(f"{BASE}/chunks/{BASELINE}", current.protected)

    def test_a_bootstrap_seed_is_a_recovery_pointer(self):
        current = plan(archive(bootstrap=f"{BASE}/manifests/{sha256(manifest(BASELINE)).hexdigest()}.json"), BASE)
        self.assertIn(f"{BASE}/chunks/{BASELINE}", current.protected)

    def test_metadata_is_never_a_candidate(self):
        store = archive()
        current = plan(store, BASE)
        self.assertTrue(all("/chunks/" in obj.key for obj in current.candidates))
        kept = {obj.key for obj in store.list(BASE + "/")} - {obj.key for obj in current.candidates}
        self.assertTrue(any("/manifests/" in key for key in kept))
        self.assertTrue(any(key.endswith("latest-complete.json") for key in kept))
        self.assertTrue(any("/reports/" in key for key in kept))
        self.assertTrue(any("/runs/" in key for key in kept))

    def test_an_unreachable_manifest_stays_while_its_pages_are_pruned(self):
        store = archive()
        baseline_manifest = f"{BASE}/manifests/{sha256(manifest(BASELINE)).hexdigest()}.json"
        current, after = prune(store, BASE, lambda: None, apply=True)
        self.assertIn(baseline_manifest, store.objects)
        self.assertNotIn(f"{BASE}/chunks/{BASELINE}", store.objects)
        self.assertNotIn(f"{BASE}/chunks/{ORPHAN}", store.objects)
        self.assertIn(f"{BASE}/chunks/{CHUNK}", store.objects)
        self.assertIsNotNone(after)

    def test_rejects_a_manifest_that_does_not_match_its_name(self):
        store = archive()
        key = next(key for key in store.objects if "/manifests/" in key)
        store.objects[key] = store.objects[key].replace(b"archive", b"archivf")
        with self.assertRaisesRegex(ValueError, "does not match its name"):
            plan(store, BASE)

    def test_rejects_a_live_manifest_with_a_missing_chunk(self):
        store = archive()
        del store.objects[f"{BASE}/chunks/{CHUNK}"]
        with self.assertRaisesRegex(ValueError, "missing chunk"):
            plan(store, BASE)


class GuardTests(unittest.TestCase):
    def test_refuses_to_delete_when_the_active_archive_fails_verification(self):
        store = archive()

        def verify():
            raise ValueError("replay failed")

        with self.assertRaisesRegex(ValueError, "replay failed"):
            prune(store, BASE, verify, apply=True)
        self.assertEqual(store.deleted, [])

    def test_verifies_before_and_after_an_apply(self):
        calls = []
        prune(archive(), BASE, lambda: calls.append(1), apply=True)
        self.assertEqual(len(calls), 2)

    def test_dry_run_verifies_but_deletes_nothing(self):
        calls = []
        store = archive()
        current, after = prune(store, BASE, lambda: calls.append(1))
        self.assertIsNone(after)
        self.assertEqual(store.deleted, [])
        self.assertEqual(len(calls), 1)
        self.assertTrue(current.candidates)

    def test_is_idempotent(self):
        store = archive()
        prune(store, BASE, lambda: None, apply=True)
        again = plan(store, BASE)
        self.assertEqual(again.candidates, [])
        prune(store, BASE, lambda: None, apply=True)
        self.assertTrue(all("/chunks/" not in key for key in store.deleted[2:]))


if __name__ == "__main__":
    unittest.main()