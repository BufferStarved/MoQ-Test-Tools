"""Poll the moqx relay's Prometheus /metrics endpoint during a MoQ run.

Mirrors the counters already parsed ad hoc by web/api/main.py's /api/moq/probe
diagnostic endpoint, but turns them into a continuous per-second time series
that feeds into the same results pipeline SRT gets from ZixiStatsPoller.

Also collects QUIC transport counters (loss / retransmits / bytes) so MoQ can
populate normalized net_loss_pct / net_retrans_pct alongside SRT.
"""
from __future__ import annotations

import logging
import os
import urllib.error
import urllib.request
from dataclasses import dataclass
from urllib.parse import urlparse

logger = logging.getLogger("MoQ-SRT-Bench")

DEFAULT_ADMIN_PORT = int(os.environ.get("MOQX_ADMIN_PORT", "8000"))
CANARY_ADMIN_PORT = int(os.environ.get("MOQX_CANARY_ADMIN_PORT", "18000"))
CANARY_WT_PORT = 14433


def admin_port_for_endpoint(endpoint_url: str) -> int:
    """Admin HTTP port for this WebTransport URL.

    Prod moqx is UDP 4433 + TCP 8000. The draft-18 canary is UDP 14433 +
    TCP 18000. Scraping :8000 for a :14433 publish watches the *other*
    container and reports a false 'never announced'.
    """
    port = urlparse(endpoint_url).port
    if port == CANARY_WT_PORT:
        return CANARY_ADMIN_PORT
    return DEFAULT_ADMIN_PORT


def admin_host_for_endpoint(endpoint_url: str) -> str:
    """Dotted IPv4 for sslip.io relays so /metrics hits the VM, not the name."""
    host = urlparse(endpoint_url).hostname or ""
    if host.endswith(".sslip.io"):
        dashed = host.split(".")[0]
        parts = dashed.split("-")
        if len(parts) == 4 and all(part.isdigit() for part in parts):
            return ".".join(parts)
    return host


def admin_base_url_for_endpoint(endpoint_url: str) -> str:
    host = admin_host_for_endpoint(endpoint_url)
    if not host:
        return ""
    return f"http://{host}:{admin_port_for_endpoint(endpoint_url)}"


def fetch_moqx_metrics_body(metrics_url: str, *, timeout: float = 2.0) -> str | None:
    """Prometheus text from a moqx admin /metrics URL, or None if unreachable."""
    try:
        request = urllib.request.Request(metrics_url)
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.read().decode("utf-8", errors="replace")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        logger.debug("moqx relay stats unavailable at %s: %s", metrics_url, exc)
        return None


@dataclass
class MoqxStatsSnapshot:
    subscribe_success: int = 0
    subscribe_error: int = 0
    subscribe_error_track_not_exist: int = 0
    publish_namespace_success: int = 0
    publish_received: int = 0
    publish_done: int = 0
    quic_packets_sent: int = 0
    quic_packets_received: int = 0
    quic_packet_loss: int = 0
    quic_packet_retransmissions: int = 0
    quic_bytes_written: int = 0
    quic_bytes_read: int = 0
    # Job-window counters added with moqx main (961023b). 0 until scraped.
    fetch_success: int = 0
    cwnd_blocked: int = 0
    datagrams_dropped_write: int = 0
    persistent_congestion: int = 0
    pto: int = 0
    # Histogram totals. Interval means are computed by the poller.
    object_ack_sum_us: float = 0.0
    object_ack_count: int = 0
    quic_rtt_sum_ms: float = 0.0
    quic_rtt_count: int = 0
    cwnd_hint_sum_bytes: float = 0.0
    cwnd_hint_count: int = 0


class MoqxStatsPoller:
    """
    Relay-side stats from moqx's Prometheus /metrics endpoint.

    Configure with environment variables:
      MOQX_ADMIN_URL   full override, e.g. http://34.28.164.90:8000
      MOQX_ADMIN_PORT  admin port to use when deriving the URL from the
                        MoQ endpoint host (default 8000)
    """

    def __init__(self, endpoint_url: str):
        self._latest = MoqxStatsSnapshot()
        self._metrics_url = ""
        self._enabled = False
        self._baseline: MoqxBaseline | None = None
        # Mean of histogram samples since the previous scrape. None until a
        # second scrape shows new observations — a 0 would claim the hop was free.
        self.last_object_ack_ms: float | None = None
        self.last_quic_rtt_ms: float | None = None
        self.last_cwnd_bytes: int | None = None
        self._prev_ack: tuple[float, int] | None = None
        self._prev_rtt: tuple[float, int] | None = None
        self._prev_cwnd: tuple[float, int] | None = None

        explicit = os.environ.get("MOQX_ADMIN_URL", "").rstrip("/")
        wanted_port = admin_port_for_endpoint(endpoint_url)
        if explicit:
            explicit_port = urlparse(explicit).port
            # Leftover draft-16 admin is :8000. A :14433 job that scrapes it
            # watches the other container and reports a false never-announce.
            if explicit_port not in (None, wanted_port):
                explicit = ""
            else:
                self._metrics_url = f"{explicit}/metrics"
                self._enabled = True
                return

        base = admin_base_url_for_endpoint(endpoint_url)
        if not base:
            return
        self._metrics_url = f"{base}/metrics"
        self._enabled = True

    @property
    def enabled(self) -> bool:
        return self._enabled

    @property
    def observing(self) -> bool:
        """True once /metrics has been scraped at least once this job.

        `enabled` is just "we know which URL to hit". An east/Linode relay
        whose admin port is firewalled from the encode host used to look
        identical to a live poller, so a no-timeout preview gate would stall
        forever. Treat unreachable metrics as "no poller".
        """
        return self._enabled and self._baseline is not None

    def poll(self) -> MoqxStatsSnapshot:
        if not self._enabled:
            return self._latest

        body = fetch_moqx_metrics_body(self._metrics_url, timeout=0.8)
        if body is None:
            return self._latest

        self._latest = self._parse(body)
        self.last_object_ack_ms = _interval_mean_ms(
            self._latest.object_ack_sum_us, self._latest.object_ack_count, self._prev_ack, scale=1000.0
        )
        self._prev_ack = (self._latest.object_ack_sum_us, self._latest.object_ack_count)
        self.last_quic_rtt_ms = _interval_mean_ms(
            self._latest.quic_rtt_sum_ms, self._latest.quic_rtt_count, self._prev_rtt, scale=1.0
        )
        self._prev_rtt = (self._latest.quic_rtt_sum_ms, self._latest.quic_rtt_count)
        cwnd_mean = _interval_mean_ms(
            self._latest.cwnd_hint_sum_bytes, self._latest.cwnd_hint_count, self._prev_cwnd, scale=1.0
        )
        self._prev_cwnd = (self._latest.cwnd_hint_sum_bytes, self._latest.cwnd_hint_count)
        self.last_cwnd_bytes = int(cwnd_mean) if cwnd_mean and cwnd_mean > 0 else None
        if self._baseline is None:
            self._baseline = MoqxBaseline(
                quic_packet_loss=self._latest.quic_packet_loss,
                quic_packet_retransmissions=self._latest.quic_packet_retransmissions,
                quic_packets_sent=self._latest.quic_packets_sent,
                quic_bytes_written=self._latest.quic_bytes_written,
                publish_namespace_success=self._latest.publish_namespace_success,
                subscribe_success=self._latest.subscribe_success,
                subscribe_error=self._latest.subscribe_error,
                subscribe_error_track_not_exist=self._latest.subscribe_error_track_not_exist,
                fetch_success=self._latest.fetch_success,
                cwnd_blocked=self._latest.cwnd_blocked,
                datagrams_dropped_write=self._latest.datagrams_dropped_write,
                persistent_congestion=self._latest.persistent_congestion,
                pto=self._latest.pto,
            )
        return self._latest

    def publish_namespace_success_delta(self) -> int:
        """This job's own successful namespace publishes since baseline.

        moqx's Prometheus counters are relay-lifetime cumulative, not scoped
        to a namespace/session — a busy relay can already show 50+ successes
        before this job's publisher even connects. Callers use this to detect
        "did *this* job's publish actually go live" without needing a
        per-namespace metric from moqx.
        """
        if self._baseline is None:
            return 0
        return max(0, self._latest.publish_namespace_success - self._baseline.publish_namespace_success)

    def job_window_deltas(self) -> MoqxStatsSnapshot:
        """Return QUIC counters relative to the first successful poll in this job."""
        current = self._latest
        base = self._baseline
        if base is None:
            return current
        return MoqxStatsSnapshot(
            subscribe_success=max(0, current.subscribe_success - base.subscribe_success),
            subscribe_error=max(0, current.subscribe_error - base.subscribe_error),
            subscribe_error_track_not_exist=max(
                0,
                current.subscribe_error_track_not_exist - base.subscribe_error_track_not_exist,
            ),
            publish_namespace_success=max(
                0, current.publish_namespace_success - base.publish_namespace_success
            ),
            publish_received=current.publish_received,
            publish_done=current.publish_done,
            quic_packets_sent=max(0, current.quic_packets_sent - base.quic_packets_sent),
            quic_packets_received=current.quic_packets_received,
            quic_packet_loss=max(0, current.quic_packet_loss - base.quic_packet_loss),
            quic_packet_retransmissions=max(
                0, current.quic_packet_retransmissions - base.quic_packet_retransmissions
            ),
            quic_bytes_written=max(0, current.quic_bytes_written - base.quic_bytes_written),
            quic_bytes_read=current.quic_bytes_read,
            fetch_success=max(0, current.fetch_success - base.fetch_success),
            cwnd_blocked=max(0, current.cwnd_blocked - base.cwnd_blocked),
            datagrams_dropped_write=max(
                0, current.datagrams_dropped_write - base.datagrams_dropped_write
            ),
            persistent_congestion=max(
                0, current.persistent_congestion - base.persistent_congestion
            ),
            pto=max(0, current.pto - base.pto),
            object_ack_sum_us=current.object_ack_sum_us,
            object_ack_count=current.object_ack_count,
            quic_rtt_sum_ms=current.quic_rtt_sum_ms,
            quic_rtt_count=current.quic_rtt_count,
            cwnd_hint_sum_bytes=current.cwnd_hint_sum_bytes,
            cwnd_hint_count=current.cwnd_hint_count,
        )

    @staticmethod
    def _metric_value(body: str, name: str, labels: str = "") -> int:
        return metric_value(body, name, labels)

    def _parse(self, body: str) -> MoqxStatsSnapshot:
        return parse_moqx_metrics(body)


@dataclass
class MoqxBaseline:
    quic_packet_loss: int = 0
    quic_packet_retransmissions: int = 0
    quic_packets_sent: int = 0
    quic_bytes_written: int = 0
    publish_namespace_success: int = 0
    subscribe_success: int = 0
    subscribe_error: int = 0
    subscribe_error_track_not_exist: int = 0
    fetch_success: int = 0
    cwnd_blocked: int = 0
    datagrams_dropped_write: int = 0
    persistent_congestion: int = 0
    pto: int = 0


def _interval_mean_ms(
    total: float,
    count: int,
    previous: tuple[float, int] | None,
    *,
    scale: float,
) -> float | None:
    """Mean of histogram observations since the previous scrape.

    ``scale`` converts the histogram sum into milliseconds (1000 for
    microseconds, 1 for an already-millisecond histogram). The first scrape
    only sets the baseline: a lifetime mean would mix earlier jobs on a
    reused relay.
    """
    if previous is None or scale <= 0:
        return None
    delta_count = count - previous[1]
    if delta_count <= 0:
        return None
    delta_sum = total - previous[0]
    if delta_sum < 0:
        return None
    return (delta_sum / delta_count) / scale


def histogram_sum_count(body: str, name: str) -> tuple[float, int]:
    """Prometheus histogram ``_sum`` and ``_count`` for ``name``."""
    total = 0.0
    count = 0
    sum_name = f"{name}_sum"
    count_name = f"{name}_count"
    for line in body.splitlines():
        if line.startswith("#") or not line.strip():
            continue
        head, _, raw = line.rpartition(" ")
        metric = head.split("{", 1)[0]
        try:
            value = float(raw)
        except ValueError:
            continue
        if metric == sum_name:
            total = value
        elif metric == count_name:
            count = int(value)
    return total, count


def metric_value(body: str, name: str, labels: str = "") -> int:
    """Parse one Prometheus counter. Shared by the poller and /api/moq/probe."""
    for line in body.splitlines():
        if line.startswith("#") or not line.strip():
            continue
        if labels:
            if f"{name}{{{labels}" not in line:
                continue
        elif not (line.startswith(f"{name} ") or line.startswith(f"{name}{{")):
            continue
        try:
            return int(float(line.rsplit(" ", 1)[-1]))
        except ValueError:
            return 0
    return 0


def parse_moqx_metrics(body: str) -> MoqxStatsSnapshot:
    """Lifetime moqx /metrics body → snapshot (same fields job samples use)."""
    return MoqxStatsSnapshot(
        subscribe_success=metric_value(body, "moqx_pubSubscribeSuccess_total"),
        subscribe_error=metric_value(body, "moqx_pubSubscribeError_total"),
        subscribe_error_track_not_exist=metric_value(
            body,
            "moqx_pubSubscribeError_by_code_total",
            'code="track_not_exist"',
        ),
        # moqx prefixes counters by the *relay's* role in that session:
        # a publisher's PUBLISH_NAMESPACE lands on the relay's
        # subscriber-side handler (sub*), not pub*. On the live relay
        # moqx_pubPublishNamespaceSuccess_total is permanently 0 while
        # moqx_subPublishNamespaceSuccess_total counts every real publish
        # (verified 2026-07-20). Reading only pub* made the MoQ
        # preview-ready gate never confirm, so every live run silently
        # burned the full fallback grace period before playback started.
        # Sum both so either relay build/version works.
        publish_namespace_success=(
            metric_value(body, "moqx_pubPublishNamespaceSuccess_total")
            + metric_value(body, "moqx_subPublishNamespaceSuccess_total")
        ),
        publish_received=metric_value(body, "moqx_moqPublishReceived_total"),
        publish_done=metric_value(body, "moqx_pubPublishDone_total"),
        quic_packets_sent=metric_value(body, "moqx_quicPacketsSent_total"),
        quic_packets_received=metric_value(body, "moqx_quicPacketsReceived_total"),
        quic_packet_loss=metric_value(body, "moqx_quicPacketLoss_total"),
        quic_packet_retransmissions=metric_value(
            body, "moqx_quicPacketRetransmissions_total"
        ),
        quic_bytes_written=metric_value(body, "moqx_quicBytesWritten_total"),
        quic_bytes_read=metric_value(body, "moqx_quicBytesRead_total"),
        fetch_success=(
            metric_value(body, "moqx_pubFetchSuccess_total")
            + metric_value(body, "moqx_subFetchSuccess_total")
        ),
        cwnd_blocked=metric_value(body, "moqx_quicCwndBlocked_total"),
        datagrams_dropped_write=metric_value(body, "moqx_quicDatagramsDroppedOnWrite_total"),
        persistent_congestion=metric_value(body, "moqx_quicPersistentCongestion_total"),
        pto=metric_value(body, "moqx_quicPTO_total"),
        object_ack_sum_us=histogram_sum_count(body, "moqx_moqObjectAckLatency_microseconds")[0],
        object_ack_count=histogram_sum_count(body, "moqx_moqObjectAckLatency_microseconds")[1],
        quic_rtt_sum_ms=histogram_sum_count(body, "moqx_quicRttSample_milliseconds")[0],
        quic_rtt_count=histogram_sum_count(body, "moqx_quicRttSample_milliseconds")[1],
        cwnd_hint_sum_bytes=histogram_sum_count(body, "moqx_quicCwndHintBytesSample_bytes")[0],
        cwnd_hint_count=histogram_sum_count(body, "moqx_quicCwndHintBytesSample_bytes")[1],
    )


def snapshot_delta(current: MoqxStatsSnapshot, base: MoqxStatsSnapshot) -> MoqxStatsSnapshot:
    """Subtract two lifetime scrapes (since-last-probe / job-window)."""
    return MoqxStatsSnapshot(
        subscribe_success=max(0, current.subscribe_success - base.subscribe_success),
        subscribe_error=max(0, current.subscribe_error - base.subscribe_error),
        subscribe_error_track_not_exist=max(
            0,
            current.subscribe_error_track_not_exist - base.subscribe_error_track_not_exist,
        ),
        publish_namespace_success=max(
            0, current.publish_namespace_success - base.publish_namespace_success
        ),
        publish_received=current.publish_received,
        publish_done=current.publish_done,
        quic_packets_sent=max(0, current.quic_packets_sent - base.quic_packets_sent),
        quic_packets_received=current.quic_packets_received,
        quic_packet_loss=max(0, current.quic_packet_loss - base.quic_packet_loss),
        quic_packet_retransmissions=max(
            0, current.quic_packet_retransmissions - base.quic_packet_retransmissions
        ),
        quic_bytes_written=max(0, current.quic_bytes_written - base.quic_bytes_written),
        quic_bytes_read=current.quic_bytes_read,
        fetch_success=max(0, current.fetch_success - base.fetch_success),
        cwnd_blocked=max(0, current.cwnd_blocked - base.cwnd_blocked),
        datagrams_dropped_write=max(
            0, current.datagrams_dropped_write - base.datagrams_dropped_write
        ),
        persistent_congestion=max(0, current.persistent_congestion - base.persistent_congestion),
        pto=max(0, current.pto - base.pto),
    )


def publish_seen(snap: MoqxStatsSnapshot) -> bool:
    """True when this scrape shows a publisher has registered or sent."""
    return (
        snap.publish_namespace_success > 0
        or snap.publish_received > 0
        or snap.publish_done > 0
    )


def interpret_moqx_probe(
    lifetime: MoqxStatsSnapshot,
    window: MoqxStatsSnapshot,
    *,
    had_prior_probe: bool,
) -> list[str]:
    """Verdicts for /api/moq/probe.

    Lifetime ``track_not_exist`` is historical on a busy relay and must not
    become ``relay_playback_broken`` once a publish has been seen, or when
    the since-last-probe / job window shows no new 0x10 errors.
    """
    checks: list[str] = []
    lifetime_publish = publish_seen(lifetime)
    window_tne = window.subscribe_error_track_not_exist
    window_failing = (
        had_prior_probe
        and window.subscribe_success == 0
        and window.subscribe_error > 0
        and not lifetime_publish
    )

    # Lifetime TNE on a reused relay is historical. Only the since-last-probe
    # window can claim a *current* subscribe-before-publish failure.
    if had_prior_probe and window_tne > 0 and not lifetime_publish:
        checks.append("subscribe_track_not_exist")
    elif lifetime.subscribe_error_track_not_exist > 0:
        checks.append("historical_track_not_exist")

    if lifetime.publish_namespace_success == 0 and not lifetime_publish:
        checks.append("publish_never_received")
    if window_failing:
        checks.append("subscribe_always_fails")

    broken = {"subscribe_track_not_exist", "publish_never_received", "subscribe_always_fails"}
    if broken.intersection(checks) and not lifetime_publish:
        checks.append("relay_playback_broken")
    elif not broken.intersection(checks):
        checks.append("relay_metrics_look_healthy")
    return checks


def snapshot_as_probe_dict(snap: MoqxStatsSnapshot) -> dict:
    return {
        "subscribe_success": snap.subscribe_success,
        "subscribe_error": snap.subscribe_error,
        "subscribe_error_track_not_exist": snap.subscribe_error_track_not_exist,
        "publish_namespace_success": snap.publish_namespace_success,
        "publish_received": snap.publish_received,
        "publish_done": snap.publish_done,
        "fetch_success": snap.fetch_success,
        "cwnd_blocked": snap.cwnd_blocked,
        "datagrams_dropped_write": snap.datagrams_dropped_write,
        "persistent_congestion": snap.persistent_congestion,
        "pto": snap.pto,
        "quic_packet_loss": snap.quic_packet_loss,
        "quic_packet_retransmissions": snap.quic_packet_retransmissions,
        "quic_bytes_written": snap.quic_bytes_written,
        "quic_bytes_read": snap.quic_bytes_read,
    }


_LAST_PROBE: dict[str, MoqxStatsSnapshot] = {}


def remember_probe(metrics_url: str, snap: MoqxStatsSnapshot) -> MoqxStatsSnapshot | None:
    """Store this scrape and return the previous one for since-last-probe deltas."""
    previous = _LAST_PROBE.get(metrics_url)
    _LAST_PROBE[metrics_url] = snap
    return previous
