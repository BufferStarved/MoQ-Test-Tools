"""Local test recipe stays on 127.0.0.1 and pins the on-Mac MoQ cert."""

import os
import unittest

from local_stack import is_local_publish_url, local_cert_sha256
from moq_publish import moq_insecure_tls_for_endpoint
from moq_relay_certs import fingerprint_for_host, fingerprint_for_relay_url


class LocalStackTests(unittest.TestCase):
    def test_loopback_hosts(self) -> None:
        self.assertTrue(is_local_publish_url("srt://127.0.0.1:8890?mode=caller"))
        self.assertTrue(is_local_publish_url("https://localhost:14433/moq-relay"))
        self.assertFalse(is_local_publish_url("https://34-28-164-90.sslip.io:14433/moq-relay"))

    def test_localhost_publisher_skips_verify(self) -> None:
        self.assertTrue(
            moq_insecure_tls_for_endpoint("https://127.0.0.1:14433/moq-relay?draft=18")
        )

    def test_local_cert_pin_comes_from_env(self) -> None:
        digest = "ab" * 32
        previous = os.environ.get("LOCAL_MOQ_CERT_SHA256")
        os.environ["LOCAL_MOQ_CERT_SHA256"] = digest
        try:
            self.assertEqual(fingerprint_for_host("127.0.0.1"), digest)
            self.assertEqual(
                fingerprint_for_relay_url("https://127.0.0.1:14433/moq-relay"),
                digest,
            )
            self.assertIsNone(
                fingerprint_for_relay_url("https://34-28-164-90.sslip.io:14433/moq-relay")
            )
        finally:
            if previous is None:
                os.environ.pop("LOCAL_MOQ_CERT_SHA256", None)
            else:
                os.environ["LOCAL_MOQ_CERT_SHA256"] = previous


if __name__ == "__main__":
    unittest.main()
