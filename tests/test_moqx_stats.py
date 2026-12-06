"""Unit tests for MoqxStatsPoller.publish_namespace_success_delta().

moqx's Prometheus counters are relay-lifetime cumulative, not scoped to a
namespace/session — a relay reused across many benchmark runs can already
show dozens of successes before this job's publisher even connects. Callers
(job_manager's MoQ preview-ready gate) need a *this job's window* delta, not
the raw cumulative value.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from moqx_stats import MoqxStatsPoller  # noqa: E402


def _metrics_body(publish_namespace_success: int, subscribe_success: int = 0) -> str:
    return (
        f"moqx_pubPublishNamespaceSuccess_total {publish_namespace_success}\n"
        f"moqx_pubSubscribeSuccess_total {subscribe_success}\n"
    )


def _sub_side_metrics_body(sub_publish_namespace_success: int) -> str:
    """What the live relay actually reports: a publisher's PUBLISH_NAMESPACE
    lands on the relay's *subscriber-side* handler, so pub* stays 0 forever
    while sub* counts every real publish (observed live 2026-07-20)."""
    return (
        "moqx_pubPublishNamespaceSuccess_total 0\n"
        f"moqx_subPublishNamespaceSuccess_total {sub_publish_namespace_success}\n"
    )


class MoqxStatsPollerTests(unittest.TestCase):
    def _poller_with_responses(self, bodies: list[str]) -> MoqxStatsPoller:
        poller = MoqxStatsPoller("https://relay.example.com:4433/moq-relay?namespace=benchmark")
        self.assertTrue(poller.enabled)
        responses = iter(bodies)

        def fake_urlopen(*_args, **_kwargs):
            body = next(responses)

            class _Resp:
                def __enter__(self):
                    return self

                def __exit__(self, *exc):
                    return False

                def read(self):
                    return body.encode("utf-8")

            return _Resp()

        self._patcher = patch("moqx_stats.urllib.request.urlopen", side_effect=fake_urlopen)
        self._patcher.start()
        self.addCleanup(self._patcher.stop)
        return poller

    def test_delta_is_zero_before_any_poll(self):
        poller = MoqxStatsPoller("https://relay.example.com:4433/moq-relay?namespace=benchmark")
        self.assertEqual(poller.publish_namespace_success_delta(), 0)

    def test_relay_already_busy_does_not_show_as_this_jobs_success(self):
        """A relay reused across many runs already shows a high cumulative
        count on the very first poll — that must not look like *this* job's
        publish succeeded."""
        poller = self._poller_with_responses([_metrics_body(56), _metrics_body(56)])
        poller.poll()  # baseline poll, matches upload_service's bootstrap call
        self.assertEqual(poller.publish_namespace_success_delta(), 0)
        poller.poll()  # no change yet — publisher still not registered
        self.assertEqual(poller.publish_namespace_success_delta(), 0)

    def test_delta_increments_once_this_jobs_publish_succeeds(self):
        poller = self._poller_with_responses(
            [_metrics_body(56), _metrics_body(56), _metrics_body(57)]
        )
        poller.poll()  # baseline
        self.assertEqual(poller.publish_namespace_success_delta(), 0)
        poller.poll()  # still not registered
        self.assertEqual(poller.publish_namespace_success_delta(), 0)
        poller.poll()  # publisher registered its namespace
        self.assertEqual(poller.publish_namespace_success_delta(), 1)

    def test_sub_side_namespace_counter_is_recognized(self):
        """Regression: the preview-ready gate never confirmed on the live
        relay because only pub* was read — every MoQ run silently waited out
        the whole fallback grace period before playback could start."""
        poller = self._poller_with_responses(
            [_sub_side_metrics_body(50), _sub_side_metrics_body(51)]
        )
        poller.poll()  # baseline (relay already at 50 from earlier runs)
        self.assertEqual(poller.publish_namespace_success_delta(), 0)
        poller.poll()  # this job's publish registers on the sub-side counter
        self.assertEqual(poller.publish_namespace_success_delta(), 1)

    def test_pub_and_sub_counters_are_summed(self):
        poller = self._poller_with_responses(
            [
                "moqx_pubPublishNamespaceSuccess_total 2\nmoqx_subPublishNamespaceSuccess_total 10\n",
                "moqx_pubPublishNamespaceSuccess_total 2\nmoqx_subPublishNamespaceSuccess_total 11\n",
            ]
        )
        poller.poll()
        self.assertEqual(poller.publish_namespace_success_delta(), 0)
        poller.poll()
        self.assertEqual(poller.publish_namespace_success_delta(), 1)

    def test_canary_wt_port_does_not_scrape_prod_admin(self) -> None:
        from moqx_stats import admin_port_for_endpoint

        self.assertEqual(
            admin_port_for_endpoint(
                "https://34-28-164-90.sslip.io:14433/moq-relay?namespace=benchmark"
            ),
            18000,
        )
        self.assertEqual(
            admin_port_for_endpoint(
                "https://34-28-164-90.sslip.io:4433/moq-relay?namespace=benchmark"
            ),
            8000,
        )
        poller = MoqxStatsPoller(
            "https://34-28-164-90.sslip.io:14433/moq-relay?namespace=bench-d18"
        )
        self.assertTrue(poller.enabled)
        self.assertEqual(poller._metrics_url, "http://34.28.164.90:18000/metrics")
        from moqx_stats import fetch_moqx_metrics_body

        with patch("moqx_stats.urllib.request.urlopen", side_effect=OSError("down")):
            self.assertIsNone(fetch_moqx_metrics_body("http://34.28.164.90:18000/metrics"))
        from moqx_stats import admin_base_url_for_endpoint

        self.assertEqual(
            admin_base_url_for_endpoint(
                "https://45-79-177-85.sslip.io:14433/moq-relay?namespace=benchmark"
            ),
            "http://45.79.177.85:18000",
        )

    def test_admin_url_override_cannot_scrape_leftover_8000_for_14433(self) -> None:
        with patch.dict(
            "os.environ",
            {"MOQX_ADMIN_URL": "http://34.28.164.90:8000"},
            clear=False,
        ):
            leftover = MoqxStatsPoller(
                "https://34-28-164-90.sslip.io:4433/moq-relay?namespace=benchmark"
            )
            self.assertEqual(leftover._metrics_url, "http://34.28.164.90:8000/metrics")
            canary = MoqxStatsPoller(
                "https://34-138-137-211.sslip.io:14433/moq-relay?namespace=bench-d18"
            )
            self.assertEqual(canary._metrics_url, "http://34.138.137.211:18000/metrics")
            self.assertNotIn(":8000", canary._metrics_url)

    def test_disabled_poller_returns_zero(self):
        with patch.dict("os.environ", {}, clear=False):
            poller = MoqxStatsPoller("not-a-url")
        self.assertFalse(poller.enabled)
        self.assertFalse(poller.observing)
        self.assertEqual(poller.publish_namespace_success_delta(), 0)

    def test_observing_is_false_until_metrics_succeed(self):
        poller = MoqxStatsPoller("https://relay.example.com:4433/moq")
        self.assertTrue(poller.enabled)
        self.assertFalse(poller.observing)

        with patch("moqx_stats.urllib.request.urlopen", side_effect=OSError("down")):
            poller.poll()
        self.assertFalse(poller.observing)

        live = self._poller_with_responses([_metrics_body(1)])
        live.poll()
        self.assertTrue(live.observing)

    def test_subscribe_counters_are_job_window_deltas(self):
        poller = self._poller_with_responses(
            [
                "moqx_pubSubscribeSuccess_total 39\n"
                "moqx_pubSubscribeError_total 66\n"
                "moqx_pubPublishNamespaceSuccess_total 10\n",
                "moqx_pubSubscribeSuccess_total 41\n"
                "moqx_pubSubscribeError_total 67\n"
                "moqx_pubPublishNamespaceSuccess_total 11\n",
            ]
        )
        poller.poll()
        self.assertEqual(poller.job_window_deltas().subscribe_error, 0)
        poller.poll()
        delta = poller.job_window_deltas()
        self.assertEqual(delta.subscribe_success, 2)
        self.assertEqual(delta.subscribe_error, 1)
        self.assertEqual(delta.publish_namespace_success, 1)

    def test_track_not_exist_is_a_job_window_delta(self):
        poller = self._poller_with_responses(
            [
                'moqx_pubSubscribeError_by_code_total{code="track_not_exist"} 64\n'
                "moqx_pubSubscribeError_total 66\n",
                'moqx_pubSubscribeError_by_code_total{code="track_not_exist"} 64\n'
                "moqx_pubSubscribeError_total 66\n",
            ]
        )
        poller.poll()
        self.assertEqual(poller.job_window_deltas().subscribe_error_track_not_exist, 0)
        poller.poll()
        self.assertEqual(poller.job_window_deltas().subscribe_error_track_not_exist, 0)

    def test_object_ack_interval_is_blank_until_new_observations(self):
        first = (
            "moqx_moqObjectAckLatency_microseconds_sum 483000\n"
            "moqx_moqObjectAckLatency_microseconds_count 183\n"
            "moqx_quicRttSample_milliseconds_sum 248\n"
            "moqx_quicRttSample_milliseconds_count 453\n"
            "moqx_quicCwndBlocked_total 214\n"
            "moqx_pubFetchSuccess_total 3\n"
            "moqx_subFetchSuccess_total 2\n"
        )
        second = (
            "moqx_moqObjectAckLatency_microseconds_sum 503000\n"
            "moqx_moqObjectAckLatency_microseconds_count 185\n"
            "moqx_quicRttSample_milliseconds_sum 250\n"
            "moqx_quicRttSample_milliseconds_count 455\n"
            "moqx_quicCwndBlocked_total 216\n"
            "moqx_pubFetchSuccess_total 4\n"
            "moqx_subFetchSuccess_total 2\n"
        )
        poller = self._poller_with_responses([first, second, second])
        poller.poll()
        self.assertIsNone(poller.last_object_ack_ms)
        self.assertIsNone(poller.last_quic_rtt_ms)
        poller.poll()
        self.assertAlmostEqual(poller.last_object_ack_ms, 10.0)
        self.assertAlmostEqual(poller.last_quic_rtt_ms, 1.0)
        self.assertEqual(poller.job_window_deltas().cwnd_blocked, 2)
        self.assertEqual(poller.job_window_deltas().fetch_success, 1)
        poller.poll()
        self.assertIsNone(poller.last_object_ack_ms)

        from latency_budget import build_latency_budget

        budget = build_latency_budget(publish_transit_ms=poller.last_object_ack_ms)
        self.assertIn("publish", budget.unmeasured_stages)
        measured = build_latency_budget(publish_transit_ms=10.0)
        self.assertNotIn("publish", measured.unmeasured_stages)


if __name__ == "__main__":
    unittest.main()
