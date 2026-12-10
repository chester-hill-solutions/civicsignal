from hashlib import sha256
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"scripts"))
SPEC=importlib.util.spec_from_file_location("cihr_funding",ROOT/"scripts"/"cihr-funding-opportunities.py")
MODULE=importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(MODULE)

class CihrFundingTest(unittest.TestCase):
    def fixtures(self):
        return {
            MODULE.CIHR["en"]: b'<!DOCTYPE html><html><details id="details-panel1"></details><details id="details-panel2"><a href="54865.html">Notice A</a><!-- <a href="99999.html">bad</a> --></details></html>',
            MODULE.CIHR["fr"]: b'<!DOCTYPE html><html><details id="details-panel1"></details><details id="details-panel2"><a href="54865.html">Apercu A</a></details></html>',
            MODULE.RN["en"]: self.program_index("Launched A"),
            MODULE.RN["fr"]: self.program_index("Lance A"),
            "https://cihr-irsc.gc.ca/e/54865.html": b'<html><p>Application deadline: June 2027</p><a href="https://www.researchnet-recherchenet.ca/rnr16/vwOpprtntyDtls.do?prog=4563">Apply</a></html>',
            "https://cihr-irsc.gc.ca/f/54865.html": b'<html>2027-01-02 <a href="https://www.researchnet-recherchenet.ca/rnr16/vwOpprtntyDtls.do?prog=4563">Postuler</a></html>',
        }

    def program_index(self, label):
        return (f'<!DOCTYPE html><html><table><tr><td><a href="vwOpprtntyDtls.do?prog=4563">{label}</a></td>'
                '<td>N/A</td><td>2027-02-02</td></tr><tr><td><a href="vwOpprtntyDtls.do?prog=7777">Live B</a></td>'
                '<td>N/A</td><td>2027-03-01</td></tr></table></html>').encode()

    def test_collects_bilingual_pair_and_current_unmatched_programs(self):
        pages=self.fixtures(); packet=MODULE.collect(None,lambda u:pages[u])
        pair=next(r for r in packet["records"] if r.get("noticeId")=="54865")
        self.assertEqual(pair["programId"],"4563")
        self.assertEqual(set(pair["languages"]),{"en","fr"})
        self.assertEqual(pair["languages"]["en"]["noticeDateStatements"],["Application deadline: June 2027"])
        self.assertEqual(pair["availability"],"published-notice")
        launched=next(r for r in packet["records"] if r["id"]=="cihr-program-4563")
        self.assertEqual(launched["languages"]["en"]["applicationDeadlineText"],"2027-02-02")
        self.assertTrue(any(r["programId"]=="7777" and r["availability"]=="launched" for r in packet["records"]))
        self.assertNotIn("99999",json.dumps(packet))
        self.assertTrue(packet["coverage"]["complete"])

    def test_deterministic_archive_and_independent_replay(self):
        pages=self.fixtures()
        with tempfile.TemporaryDirectory() as td:
            out=Path(td)/"archive.json"
            MODULE.archive_inventory(out,None,MODULE.collect,lambda u:pages[u])
            verified=MODULE.verify_archive(out)
            self.assertEqual(verified["collection"],MODULE.COLLECTION)
            self.assertEqual(verified["sourcesVerified"],6)
            packet=json.loads(out.read_text())
            self.assertTrue(packet["coverage"]["complete"])

    @staticmethod
    def _curl(returncode, stdout=b"", stderr=b""):
        return subprocess.CompletedProcess(("curl",), returncode, stdout, stderr)

    def test_a_transient_publisher_refusal_is_retried_once(self):
        body=b'<!DOCTYPE html><html><body>ok</body></html>'
        results=[self._curl(22,stderr=b"\n403 text/html"),self._curl(0,body,b"\n200 text/html")]
        with mock.patch.object(MODULE.subprocess,"run",side_effect=results) as run, \
                mock.patch.object(MODULE.time,"sleep") as sleep:
            self.assertEqual(MODULE.fetch(MODULE.CIHR["en"]),body)
        self.assertEqual(run.call_count,2)
        sleep.assert_called_once()

    def test_a_persistent_publisher_refusal_is_reported_after_one_retry(self):
        results=[self._curl(22,stderr=b"\n403 text/html")]*2
        with mock.patch.object(MODULE.subprocess,"run",side_effect=results) as run, \
                mock.patch.object(MODULE.time,"sleep"):
            with self.assertRaisesRegex(OSError,"HTTP 403"):
                MODULE.fetch(MODULE.CIHR["en"])
        self.assertEqual(run.call_count,2)

    def test_a_permanent_publisher_error_is_not_retried(self):
        with mock.patch.object(MODULE.subprocess,"run",return_value=self._curl(22,stderr=b"\n404 text/html")) as run, \
                mock.patch.object(MODULE.time,"sleep") as sleep:
            with self.assertRaisesRegex(OSError,"HTTP 404"):
                MODULE.fetch(MODULE.CIHR["en"])
        self.assertEqual(run.call_count,1)
        sleep.assert_not_called()

    def test_researchnet_ids_must_be_native_and_explicit(self):
        rows=MODULE.parse_rn(b'<html><table><tr><td><a href="/rnr16/vwOpprtntyDtls.do?prog=4563">Opportunity</a></td><td>N/A</td><td>2027-02-02</td></tr><tr><td><a href="https://evil.example/?prog=9">bad</a></td><td>N/A</td><td>2027-01-01</td></tr></table></html>',"en",MODULE.RN["en"])
        self.assertEqual(set(rows),{"4563"})

def _openssl(*args, cwd):
    subprocess.run(("openssl", *args), cwd=cwd, check=True, capture_output=True)


class PublisherChainTest(unittest.TestCase):
    """An incomplete chain is completed only by the verified pinned issuer."""

    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory()
        d = Path(cls.directory.name)
        _openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "root.key", "-out", "root.pem",
                 "-days", "2", "-subj", "/CN=Test Root", cwd=d)
        (d / "ca.cnf").write_text("[ v3_ca ]\nbasicConstraints = critical, CA:TRUE\nkeyUsage = critical, keyCertSign, cRLSign\n")
        for name, subject, parent, parent_key in (("inter", "/CN=Test Intermediate", "root", "root"),
                                                 ("other", "/CN=Other Intermediate", "root", "root")):
            _openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", name + ".key", "-out", name + ".csr",
                     "-subj", subject, cwd=d)
            _openssl("x509", "-req", "-in", name + ".csr", "-CA", parent + ".pem", "-CAkey", parent_key + ".key",
                     "-CAcreateserial", "-out", name + ".pem", "-days", "2", "-extfile", "ca.cnf", "-extensions", "v3_ca", cwd=d)
        _openssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "leaf.key", "-out", "leaf.csr",
                 "-subj", "/CN=example.test", cwd=d)
        _openssl("x509", "-req", "-in", "leaf.csr", "-CA", "inter.pem", "-CAkey", "inter.key",
                 "-CAcreateserial", "-out", "leaf.pem", "-days", "2", cwd=d)
        cls.root = (d / "root.pem").read_bytes()
        cls.inter = (d / "inter.pem").read_bytes()
        cls.other = (d / "other.pem").read_bytes()
        cls.leaf = (d / "leaf.pem").read_bytes()

    @classmethod
    def tearDownClass(cls):
        cls.directory.cleanup()

    def test_pinned_issuer_verifies_the_leaf(self):
        self.assertTrue(MODULE.verify_intermediate(self.leaf, self.inter))

    def test_unrelated_intermediate_is_rejected_by_name_and_signature(self):
        with self.assertRaises(OSError):
            MODULE.verify_intermediate(self.leaf, self.other)
        with self.assertRaises(OSError):
            MODULE.verify_intermediate(self.leaf, self.root)

    def test_completed_bundle_adds_only_the_verified_issuer(self):
        with tempfile.TemporaryDirectory() as directory:
            pinned = Path(directory) / "pinned.crt"
            pinned.write_bytes(self.inter)
            with mock.patch.object(MODULE, "PINNED_INTERMEDIATE", pinned), \
                    mock.patch.object(MODULE, "PINNED_INTERMEDIATE_SHA256", sha256(self.inter).hexdigest()), \
                    mock.patch.object(MODULE, "publisher_leaf", lambda url: self.leaf), \
                    mock.patch.object(MODULE, "system_ca_bundle", lambda: self.root), \
                    mock.patch.object(MODULE, "_BUNDLES", {}):
                bundle = MODULE.completed_bundle(MODULE.RN["en"]).read_bytes()
        self.assertTrue(bundle.startswith(self.root.rstrip(b"\n")))
        self.assertIn(self.inter.rstrip(b"\n"), bundle)
        self.assertNotIn(self.other.rstrip(b"\n"), bundle)

    def test_completed_bundle_fails_closed_on_a_wrong_pin(self):
        with tempfile.TemporaryDirectory() as directory:
            pinned = Path(directory) / "pinned.crt"
            pinned.write_bytes(self.other)
            with mock.patch.object(MODULE, "PINNED_INTERMEDIATE", pinned), \
                    mock.patch.object(MODULE, "PINNED_INTERMEDIATE_SHA256", sha256(self.other).hexdigest()), \
                    mock.patch.object(MODULE, "publisher_leaf", lambda url: self.leaf), \
                    mock.patch.object(MODULE, "system_ca_bundle", lambda: self.root), \
                    mock.patch.object(MODULE, "_BUNDLES", {}):
                with self.assertRaises(OSError):
                    MODULE.completed_bundle(MODULE.RN["en"])

    def test_completed_bundle_fails_closed_when_the_pin_digest_changed(self):
        with tempfile.TemporaryDirectory() as directory:
            pinned = Path(directory) / "pinned.crt"
            pinned.write_bytes(self.inter)
            with mock.patch.object(MODULE, "PINNED_INTERMEDIATE", pinned), \
                    mock.patch.object(MODULE, "PINNED_INTERMEDIATE_SHA256", "0" * 64):
                with self.assertRaises(OSError):
                    MODULE.completed_bundle(MODULE.RN["en"])

    def test_completed_bundle_fails_closed_when_the_leaf_is_unreadable(self):
        def unavailable(url):
            raise OSError("publisher chain unreadable")

        with mock.patch.object(MODULE, "publisher_leaf", unavailable), mock.patch.object(MODULE, "_BUNDLES", {}):
            with self.assertRaises(OSError):
                MODULE.completed_bundle(MODULE.RN["en"])

if __name__=="__main__": unittest.main()
