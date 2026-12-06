import type { ResultSummary, UploadSample } from "./types";
import { assignStreamColors, STREAM_COLORS } from "./protocolTheme.ts";
import { STARTUP_NUMERIC_COLUMNS } from "./startupBudget.ts";

export interface ChartPoint {
  second: number;
  [key: string]: number | null;
}

/** Ingest RTT / jitter: a stored 0 on MoQ is “no qlog”, not 0 ms. */
export const UNMEASURED_ZERO_INGEST_KEYS = new Set([
  "net_rtt_ms",
  "net_jitter_ms",
  "transport_rtt_ms",
  "transport_rtt_jitter_ms",
  "quic_rtt_ms",
  "moqx_object_ack_ms",
  "moqx_quic_rtt_ms",
  "playback_encode_to_glass_ms",
]);

export function unmeasuredIngestValue(
  protocol: string | null | undefined,
  key: string,
  value: number | null | undefined,
): number | null {
  if (value == null || !Number.isFinite(value)) {
    return UNMEASURED_ZERO_INGEST_KEYS.has(key) && (protocol || "").toLowerCase() === "moq"
      ? null
      : (value ?? 0);
  }
  if ((protocol || "").toLowerCase() === "moq" && UNMEASURED_ZERO_INGEST_KEYS.has(key) && value <= 0) {
    return null;
  }
  return value;
}

export interface ChartSeries {
  key: string;
  label: string;
  color: string;
  unit?: string;
}

export interface ChartGroup {
  id: string;
  title: string;
  series: ChartSeries[];
}

export const CHART_GROUPS: ChartGroup[] = [
  {
    id: "encode",
    title: "Encode/Publish",
    series: [
      { key: "encoded_bitrate_kbps", label: "Bitrate", color: "#22d3ee", unit: "kbps" },
      { key: "fps", label: "Frame rate", color: "#4ade80", unit: "fps" },
      { key: "net_send_mbps", label: "Send rate", color: "#38bdf8", unit: "Mbps" },
      { key: "memory_mb", label: "Client memory", color: "#f472b6", unit: "MB" },
      { key: "net_jitter_ms", label: "Client network jitter", color: "#fb923c", unit: "ms" },
      { key: "encode_lag_ms", label: "Encode lag", color: "#fbbf24", unit: "ms" },
      { key: "upload_latency_ms", label: "Upload latency", color: "#f59e0b", unit: "ms" },
      { key: "encode_frames_dropped", label: "Frames dropped (encode)", color: "#fb923c", unit: "frames" },
      { key: "encode_frames_duped", label: "Frames duplicated (encode)", color: "#fdba74", unit: "frames" },
      { key: "encode_frame_drop_pct", label: "Frame drop % (encode)", color: "#f87171", unit: "%" },
      { key: "fps_stability", label: "Frame-rate variation", color: "#a3e635", unit: "cv" },
      { key: "speed", label: "Encode speed", color: "#38bdf8", unit: "x" },
      { key: "vmaf_score_encoder", label: "Encode VMAF", color: "#34d399", unit: "score" },
      { key: "psnr_db_encoder", label: "Encode PSNR", color: "#2dd4bf", unit: "dB" },
      { key: "ssim_encoder", label: "Encode SSIM", color: "#22d3ee", unit: "score" },
    ],
  },
  {
    id: "client",
    title: "Client",
    series: [
      { key: "cpu_percent", label: "Process CPU", color: "#a78bfa", unit: "%" },
      { key: "memory_mb", label: "Process memory", color: "#f472b6", unit: "MB" },
      { key: "client_memory_percent", label: "Host memory", color: "#c084fc", unit: "%" },
      { key: "client_disk_percent", label: "Host disk", color: "#e879f9", unit: "%" },
    ],
  },
  {
    id: "ingest",
    title: "Ingest",
    series: [
      // Normalized (all protocols): path health + host health
      { key: "net_rtt_ms", label: "RTT", color: "#fbbf24", unit: "ms" },
      { key: "net_jitter_ms", label: "Server network jitter", color: "#fb923c", unit: "ms" },
      { key: "server_cpu_percent", label: "Server CPU", color: "#60a5fa", unit: "%" },
      { key: "server_memory_percent", label: "Server memory", color: "#34d399", unit: "%" },
      { key: "server_disk_percent", label: "Server disk", color: "#fbbf24", unit: "%" },
      { key: "net_loss_pct", label: "Path loss %", color: "#f87171", unit: "%" },
      { key: "net_retrans_pct", label: "Retransmit %", color: "#ef4444", unit: "%" },
      // Protocol detail — MoQ relay
      { key: "quic_cwnd_bytes", label: "QUIC cwnd", color: "#818cf8", unit: "bytes" },
      { key: "quic_packets_lost", label: "Receive loss", color: "#ef4444", unit: "pkts" },
      { key: "moqx_object_ack_ms", label: "Object ack", color: "#fbbf24", unit: "ms" },
      { key: "moqx_quic_rtt_ms", label: "Relay QUIC RTT", color: "#fcd34d", unit: "ms" },
      { key: "moqx_cwnd_blocked", label: "cwnd blocked", color: "#f97316", unit: "count" },
      { key: "moqx_datagrams_dropped_write", label: "Datagrams dropped", color: "#ef4444", unit: "count" },
      { key: "moqx_fetch_success", label: "FETCH ok", color: "#34d399", unit: "count" },
      { key: "moqx_pto", label: "PTO", color: "#fb7185", unit: "count" },
      { key: "moqx_persistent_congestion", label: "Persistent congestion", color: "#e11d48", unit: "count" },
      // Protocol detail — SRT / Zixi edge
      { key: "pkt_fec_extra", label: "FEC extra", color: "#c084fc", unit: "pkts" },
      // Ingest-side video quality (post-ingest recording)
      { key: "vmaf_score_ingest", label: "VMAF (ingest)", color: "#34d399", unit: "score" },
      { key: "psnr_db_ingest", label: "PSNR (ingest)", color: "#2dd4bf", unit: "dB" },
      { key: "ssim_ingest", label: "SSIM (ingest)", color: "#22d3ee", unit: "score" },
    ],
  },
  {
    id: "media_health",
    title: "Media Health",
    series: [
      {
        key: "ts_continuity_counter_errors",
        label: "TS continuity errors",
        color: "#e879f9",
        unit: "count",
      },
      { key: "inbound_frames_in_error", label: "Inbound frames in error", color: "#c084fc", unit: "count" },
      { key: "cmaf_seq_gap_count", label: "CMAF sequence gaps", color: "#f472b6", unit: "count" },
      { key: "cmaf_tfdt_gap_count", label: "CMAF decode-time gaps", color: "#fb923c", unit: "count" },
      { key: "cmaf_tfdt_gap_ms", label: "CMAF decode-time gap", color: "#fbbf24", unit: "ms" },
      { key: "cmaf_tfdt_overlap_count", label: "CMAF timeline overlaps", color: "#a78bfa", unit: "count" },
      { key: "cmaf_parse_errors", label: "CMAF parse errors", color: "#ef4444", unit: "count" },
    ],
  },
  {
    id: "playback",
    title: "Browser playback",
    series: [
      { key: "e2e_latency_ms", label: "Glass delay", color: "#f472b6", unit: "ms" },
      { key: "playback_encode_to_glass_ms", label: "Encode to glass", color: "#fb7185", unit: "ms" },
      { key: "playback_capture_age_ms", label: "Capture age", color: "#fda4af", unit: "ms" },
      { key: "playback_ttff_ms", label: "Time to first frame", color: "#22d3ee", unit: "ms" },
      { key: "playback_stall_count", label: "Stalls", color: "#f87171", unit: "count" },
      { key: "playback_rebuffer_sec", label: "Rebuffer time", color: "#fb7185", unit: "s" },
      { key: "playback_buffer_sec", label: "Buffer ahead", color: "#a78bfa", unit: "s" },
      { key: "playback_bitrate_bps", label: "Playback bitrate", color: "#38bdf8", unit: "bps" },
      { key: "playback_frames_rendered", label: "Frames rendered", color: "#4ade80", unit: "frames" },
      { key: "playback_fps", label: "Playback FPS", color: "#86efac", unit: "fps" },
      { key: "playback_frames_dropped", label: "Frames dropped", color: "#fb923c", unit: "frames" },
      { key: "playback_frame_drop_pct", label: "Frame drop % (playback)", color: "#f87171", unit: "%" },
      { key: "frame_delivery_pct", label: "Frame delivery %", color: "#4ade80", unit: "%" },
      { key: "playback_error_count", label: "Player errors", color: "#ef4444", unit: "count" },
      { key: "playback_video_time_sec", label: "Playhead on glass", color: "#c084fc", unit: "s" },
    ],
  },
  {
    id: "latency_budget",
    // Chain order, not alphabetical: reading top-to-bottom walks the pipeline
    // from capture to glass, which is how a slow leg gets attributed.
    title: "Latency breakdown",
    series: [
      { key: "latency_encode_ms", label: "Encode (capture → AU)", color: "#fbbf24", unit: "ms" },
      {
        key: "latency_segmentation_ms",
        label: "CMAF group (segmentation)",
        color: "#f59e0b",
        unit: "ms",
      },
      { key: "latency_publish_ms", label: "Publish (group → ingest)", color: "#fb923c", unit: "ms" },
      { key: "latency_network_ms", label: "Network (RTT/2)", color: "#38bdf8", unit: "ms" },
      { key: "latency_packager_ms", label: "Packager (ingest → delivery)", color: "#a78bfa", unit: "ms" },
      { key: "latency_player_buffer_ms", label: "Player buffer (→ glass)", color: "#c084fc", unit: "ms" },
      { key: "latency_accounted_ms", label: "Accounted total", color: "#4ade80", unit: "ms" },
      { key: "latency_residual_ms", label: "Unattributed", color: "#f87171", unit: "ms" },
      // The other half of the reconciliation. Without it, a leg whose stages
      // sum to more than the measurement is indistinguishable from one that
      // reconciles exactly — both draw a flat 0 "Unattributed" line.
      { key: "latency_overcount_ms", label: "Over-attributed", color: "#fb7185", unit: "ms" },
      { key: "e2e_latency_ms", label: "Measured glass delay", color: "#f472b6", unit: "ms" },
    ],
  },
  {
    id: "startup_breakdown",
    // Chain order again, but two chains: the publisher half then the player
    // half. They are separate spans on purpose (see startupBudget.ts), so they
    // are never summed into one "total startup" here either.
    title: "Startup breakdown",
    series: [
      { key: "startup_dns_ms", label: "DNS", color: "#38bdf8", unit: "ms" },
      { key: "startup_connect_ms", label: "Connect", color: "#22d3ee", unit: "ms" },
      { key: "startup_handshake_ms", label: "Handshake", color: "#818cf8", unit: "ms" },
      { key: "startup_publish_accept_ms", label: "Publish accept", color: "#a78bfa", unit: "ms" },
      { key: "startup_first_idr_ms", label: "First IDR", color: "#fbbf24", unit: "ms" },
      {
        key: "startup_first_byte_ingest_ms",
        label: "First byte at ingest",
        color: "#f59e0b",
        unit: "ms",
      },
      { key: "startup_player_request_ms", label: "Player request", color: "#60a5fa", unit: "ms" },
      { key: "startup_manifest_ms", label: "Manifest / catalog", color: "#c084fc", unit: "ms" },
      { key: "startup_first_media_ms", label: "First media", color: "#e879f9", unit: "ms" },
      { key: "startup_first_paint_ms", label: "First paint", color: "#4ade80", unit: "ms" },
      {
        key: "startup_publisher_accounted_ms",
        label: "Publisher accounted",
        color: "#34d399",
        unit: "ms",
      },
      {
        key: "startup_publisher_measured_ms",
        label: "Publisher measured (→ ingest)",
        color: "#2dd4bf",
        unit: "ms",
      },
      {
        key: "startup_publisher_residual_ms",
        label: "Publisher unattributed",
        color: "#f87171",
        unit: "ms",
      },
      {
        key: "startup_publisher_overcount_ms",
        label: "Publisher over-attributed",
        color: "#fb7185",
        unit: "ms",
      },
      { key: "startup_player_accounted_ms", label: "Player accounted", color: "#86efac", unit: "ms" },
      {
        key: "startup_player_measured_ms",
        label: "Player measured (TTFF)",
        color: "#22d3ee",
        unit: "ms",
      },
      { key: "startup_player_residual_ms", label: "Player unattributed", color: "#f97316", unit: "ms" },
      {
        key: "startup_player_overcount_ms",
        label: "Player over-attributed",
        color: "#ef4444",
        unit: "ms",
      },
    ],
  },
];

/** @deprecated Use id encode / client / ingest */
export const LEGACY_CHART_GROUP_ALIASES: Record<string, string> = {
  network: "encode",
  bandwidth: "encode",
  system: "client",
  server: "ingest",
  quic: "ingest",
  moqx: "ingest",
  edge_relay: "ingest",
  edge_zixi: "ingest",
  transport: "ingest",
  quality: "encode",
  video_quality: "encode",
};

/** Hard cap so a unix-epoch timestamp cannot allocate millions of chart points. */
export const MAX_CHART_SECONDS = 4 * 60 * 60;

function parseNumber(value: string | undefined): number {
  if (!value || value.trim() === "") {
    return 0;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function clampChartSecond(value: number | undefined | null): number {
  if (value == null || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.min(MAX_CHART_SECONDS, Math.round(value));
}

function uniqueChartSeconds(perLegPoints: ChartPoint[][]): number[] {
  const seconds = new Set<number>();
  for (const points of perLegPoints) {
    for (const point of points) {
      seconds.add(clampChartSecond(point.second));
    }
  }
  return [...seconds].sort((a, b) => a - b);
}

function rowMetric(row: Record<string, string>, key: string, legacyKey?: string): number {
  return parseNumber(row[key] ?? (legacyKey ? row[legacyKey] : undefined));
}

/**
 * Startup phases onto the chart plane.
 *
 * `ChartPoint` is `Record<string, number>`, so it structurally cannot carry the
 * blank-vs-`0.0` distinction the CSV goes to some trouble to keep: a blank
 * phase arrives here as 0. These points therefore only decide whether the tab
 * appears and feed the comparison plane — `StartupBreakdown` reads the row or
 * sample directly through `startupBudgetFromColumns()`, because telling "no
 * instrument" from "measured zero" is the whole point of that view.
 */
function startupRowMetrics(row: Record<string, string>): Record<string, number> {
  return Object.fromEntries(STARTUP_NUMERIC_COLUMNS.map((key) => [key, rowMetric(row, key)]));
}

/**
 * Same mapping for a live sample, read by column name rather than through
 * `UploadSample` fields so that the group keeps charting whatever subset of the
 * startup payload the collection side is currently streaming.
 */
function startupSampleMetrics(sample: UploadSample): Record<string, number> {
  const source = sample as unknown as Record<string, unknown>;
  return Object.fromEntries(
    STARTUP_NUMERIC_COLUMNS.map((key) => {
      const value = source[key];
      return [key, typeof value === "number" && Number.isFinite(value) ? value : 0];
    }),
  );
}

export function rowsToChartPoints(rows: Record<string, string>[] | null | undefined): ChartPoint[] {
  if (!rows || rows.length === 0) {
    return [];
  }

  const firstTimestamp = parseNumber(rows[0].timestamp);

  const points = rows.map((row, index) => {
    const timestamp = parseNumber(row.timestamp);
    const second = clampChartSecond(
      firstTimestamp > 0 && timestamp > 0 ? timestamp - firstTimestamp : index,
    );

    const protocol = (row.protocol || "").toLowerCase();
    const transportRtt = rowMetric(row, "transport_rtt_ms", "rtt_ms");
    const transportJitter = rowMetric(row, "transport_rtt_jitter_ms", "rtt_jitter_ms");
    const quicRtt = rowMetric(row, "quic_rtt_ms");
    const sendMbps = rowMetric(row, "encoder_send_rate_mbps", "mbps_send_rate");
    const recvMbps = rowMetric(row, "transport_recv_rate_mbps", "mbps_recv_rate");
    const hlsErrors = rowMetric(row, "playback_hls_errors");
    const hlsFatal = rowMetric(row, "playback_hls_fatal_errors");
    const netRtt = rowMetric(row, "net_rtt_ms") || transportRtt || quicRtt;
    const netJitter = rowMetric(row, "net_jitter_ms") || transportJitter;

    return {
      ...startupRowMetrics(row),
      second,
      encoded_bitrate_kbps: rowMetric(row, "encoded_bitrate_kbps", "bitrate_kbps"),
      fps: rowMetric(row, "fps"),
      fps_stability: rowMetric(row, "fps_stability"),
      speed: rowMetric(row, "speed"),
      encode_lag_ms: rowMetric(row, "encode_lag_ms"),
      upload_latency_ms: rowMetric(row, "upload_latency_ms"),
      cpu_percent: rowMetric(row, "cpu_percent"),
      memory_mb: rowMetric(row, "memory_mb"),
      transport_rtt_ms: unmeasuredIngestValue(protocol, "transport_rtt_ms", transportRtt),
      transport_rtt_jitter_ms: unmeasuredIngestValue(
        protocol,
        "transport_rtt_jitter_ms",
        transportJitter,
      ),
      net_rtt_ms: unmeasuredIngestValue(protocol, "net_rtt_ms", netRtt),
      net_jitter_ms: unmeasuredIngestValue(protocol, "net_jitter_ms", netJitter),
      net_send_mbps: rowMetric(row, "net_send_mbps") || sendMbps,
      net_recv_mbps: rowMetric(row, "net_recv_mbps") || recvMbps,
      net_loss_pct: rowMetric(row, "net_loss_pct"),
      net_retrans_pct: rowMetric(row, "net_retrans_pct"),
      pkt_rcv_drop: rowMetric(row, "pkt_rcv_drop"),
      pkt_snd_drop: rowMetric(row, "pkt_snd_drop"),
      pkt_snd_loss: rowMetric(row, "pkt_snd_loss"),
      pkt_retrans: rowMetric(row, "pkt_retrans"),
      pkt_fec_extra: rowMetric(row, "pkt_fec_extra"),
      ts_continuity_counter_errors: rowMetric(row, "ts_continuity_counter_errors", "cc_errors"),
      inbound_frames_in_error: rowMetric(row, "inbound_frames_in_error"),
      cmaf_fragment_count: rowMetric(row, "cmaf_fragment_count"),
      cmaf_seq_gap_count: rowMetric(row, "cmaf_seq_gap_count"),
      cmaf_tfdt_gap_count: rowMetric(row, "cmaf_tfdt_gap_count"),
      cmaf_tfdt_gap_ms: rowMetric(row, "cmaf_tfdt_gap_ms"),
      cmaf_tfdt_overlap_count: rowMetric(row, "cmaf_tfdt_overlap_count"),
      cmaf_parse_errors: rowMetric(row, "cmaf_parse_errors"),
      vmaf_score: rowMetric(row, "vmaf_score"),
      psnr_db: rowMetric(row, "psnr_db"),
      ssim: rowMetric(row, "ssim"),
      encoder_send_rate_mbps: sendMbps,
      transport_recv_rate_mbps: recvMbps,
      client_memory_percent: rowMetric(row, "client_memory_percent"),
      client_disk_percent: rowMetric(row, "client_disk_percent"),
      server_cpu_percent: rowMetric(row, "server_cpu_percent"),
      server_memory_percent: rowMetric(row, "server_memory_percent"),
      server_disk_percent: rowMetric(row, "server_disk_percent"),
      moqx_subscribe_success: rowMetric(row, "moqx_subscribe_success"),
      moqx_subscribe_error: rowMetric(row, "moqx_subscribe_error"),
      moqx_publish_namespace_success: rowMetric(row, "moqx_publish_namespace_success"),
      moqx_publish_received: rowMetric(row, "moqx_publish_received"),
      moqx_publish_done: rowMetric(row, "moqx_publish_done"),
      quic_rtt_ms: unmeasuredIngestValue(protocol, "quic_rtt_ms", quicRtt),
      quic_cwnd_bytes: rowMetric(row, "quic_cwnd_bytes"),
      quic_packets_lost: rowMetric(row, "quic_packets_lost"),
      moqx_fetch_success: rowMetric(row, "moqx_fetch_success"),
      moqx_cwnd_blocked: rowMetric(row, "moqx_cwnd_blocked"),
      moqx_datagrams_dropped_write: rowMetric(row, "moqx_datagrams_dropped_write"),
      moqx_persistent_congestion: rowMetric(row, "moqx_persistent_congestion"),
      moqx_pto: rowMetric(row, "moqx_pto"),
      moqx_object_ack_ms: unmeasuredIngestValue(protocol, "moqx_object_ack_ms", rowMetric(row, "moqx_object_ack_ms")),
      moqx_quic_rtt_ms: unmeasuredIngestValue(protocol, "moqx_quic_rtt_ms", rowMetric(row, "moqx_quic_rtt_ms")),
      playback_stats_events: rowMetric(row, "playback_stats_events"),
      playback_stall_count: rowMetric(row, "playback_stall_count"),
      playback_frames_rendered: rowMetric(row, "playback_frames_rendered"),
      playback_frames_dropped: rowMetric(row, "playback_frames_dropped"),
      playback_bitrate_bps: rowMetric(row, "playback_bitrate_bps"),
      playback_ttff_ms: rowMetric(row, "playback_ttff_ms"),
      playback_hls_errors: hlsErrors,
      playback_hls_fatal_errors: hlsFatal,
      playback_hls_buffer_stalls: rowMetric(row, "playback_hls_buffer_stalls"),
      playback_hls_frag_loads: rowMetric(row, "playback_hls_frag_loads"),
      playback_video_time_sec: rowMetric(row, "playback_video_time_sec"),
      playback_buffer_sec: rowMetric(row, "playback_buffer_sec"),
      playback_capture_age_ms: rowMetric(row, "playback_capture_age_ms"),
      playback_encode_to_glass_ms: unmeasuredIngestValue(protocol, "playback_encode_to_glass_ms", rowMetric(row, "playback_encode_to_glass_ms")),
      playback_rebuffer_sec: rowMetric(row, "playback_rebuffer_sec"),
      playback_error_count: rowMetric(row, "playback_error_count") || hlsErrors + hlsFatal,
      e2e_latency_ms: rowMetric(row, "e2e_latency_ms"),
      vmaf_score_encoder: 0,
      psnr_db_encoder: 0,
      ssim_encoder: 0,
      vmaf_score_ingest: 0,
      psnr_db_ingest: 0,
      ssim_ingest: 0,
    };
  });
  let prevFrames = 0;
  let prevSecond = 0;
  return points.map((point, index) => {
    const dt = Math.max(1, point.second - prevSecond);
    const rendered = point.playback_frames_rendered ?? 0;
    const playbackFps = index === 0 ? 0 : Math.max(0, (rendered - prevFrames) / dt);
    prevFrames = rendered;
    prevSecond = point.second;
    return { ...point, playback_fps: playbackFps };
  });
}

export function applyQualityScores(
  points: ChartPoint[],
  scores: { vmafScore?: number | null; psnrDb?: number | null; ssim?: number | null },
): ChartPoint[] {
  if (points.length === 0) {
    return points;
  }
  return points.map((point) => ({
    ...point,
    ...(scores.vmafScore != null && scores.vmafScore > 0 ? { vmaf_score: scores.vmafScore } : {}),
    ...(scores.psnrDb != null && scores.psnrDb > 0 ? { psnr_db: scores.psnrDb } : {}),
    ...(scores.ssim != null && scores.ssim > 0 ? { ssim: scores.ssim } : {}),
  }));
}

/** Paint distinct encoder-capture vs post-ingest-recording quality scores onto every point. */
export function applyStagedQualityScores(
  points: ChartPoint[],
  scores: {
    encoder?: { vmafScore?: number | null; psnrDb?: number | null; ssim?: number | null };
    ingest?: { vmafScore?: number | null; psnrDb?: number | null; ssim?: number | null };
  },
): ChartPoint[] {
  if (points.length === 0) {
    return points;
  }
  const encoder = scores.encoder ?? {};
  const ingest = scores.ingest ?? {};
  return points.map((point) => ({
    ...point,
    ...(encoder.vmafScore != null && encoder.vmafScore > 0
      ? { vmaf_score_encoder: encoder.vmafScore }
      : {}),
    ...(encoder.psnrDb != null && encoder.psnrDb > 0 ? { psnr_db_encoder: encoder.psnrDb } : {}),
    ...(encoder.ssim != null && encoder.ssim > 0 ? { ssim_encoder: encoder.ssim } : {}),
    ...(ingest.vmafScore != null && ingest.vmafScore > 0
      ? { vmaf_score_ingest: ingest.vmafScore }
      : {}),
    ...(ingest.psnrDb != null && ingest.psnrDb > 0 ? { psnr_db_ingest: ingest.psnrDb } : {}),
    ...(ingest.ssim != null && ingest.ssim > 0 ? { ssim_ingest: ingest.ssim } : {}),
  }));
}

/** Paint summary CMAF Media Health totals onto chart points when CSV rows are empty. */
export function applyMediaHealthScores(
  points: ChartPoint[],
  scores: {
    cmaf_seq_gap_count?: number | null;
    cmaf_tfdt_gap_count?: number | null;
    cmaf_tfdt_gap_ms?: number | null;
    cmaf_tfdt_overlap_count?: number | null;
    cmaf_parse_errors?: number | null;
    cmaf_fragment_count?: number | null;
  },
): ChartPoint[] {
  if (points.length === 0) {
    return points;
  }
  const hasAny = Object.values(scores).some((value) => value != null && value > 0);
  if (!hasAny) {
    return points;
  }
  return points.map((point) => ({
    ...point,
    ...(scores.cmaf_seq_gap_count != null ? { cmaf_seq_gap_count: scores.cmaf_seq_gap_count } : {}),
    ...(scores.cmaf_tfdt_gap_count != null ? { cmaf_tfdt_gap_count: scores.cmaf_tfdt_gap_count } : {}),
    ...(scores.cmaf_tfdt_gap_ms != null ? { cmaf_tfdt_gap_ms: scores.cmaf_tfdt_gap_ms } : {}),
    ...(scores.cmaf_tfdt_overlap_count != null
      ? { cmaf_tfdt_overlap_count: scores.cmaf_tfdt_overlap_count }
      : {}),
    ...(scores.cmaf_parse_errors != null ? { cmaf_parse_errors: scores.cmaf_parse_errors } : {}),
    ...(scores.cmaf_fragment_count != null ? { cmaf_fragment_count: scores.cmaf_fragment_count } : {}),
  }));
}

export function applyVmafScore(points: ChartPoint[], vmafScore?: number | null): ChartPoint[] {
  return applyQualityScores(points, { vmafScore });
}

/** Prefer summary averages, then ingest quality leg, then encoder leg. */
export function qualityScoresFromResult(result: ResultSummary): {
  vmafScore?: number | null;
  psnrDb?: number | null;
  ssim?: number | null;
} {
  const ingest = result.quality?.ingest;
  const encoder = result.quality?.encoder;
  const pick = (...values: Array<number | null | undefined>) => {
    for (const value of values) {
      if (value != null && value > 0) {
        return value;
      }
    }
    return null;
  };
  const averages = result.averages ?? {};
  return {
    vmafScore: pick(averages.vmaf_score, ingest?.vmaf_score, encoder?.vmaf_score),
    psnrDb: pick(averages.psnr_db, ingest?.psnr_db, encoder?.psnr_db),
    ssim: pick(averages.ssim, ingest?.ssim, encoder?.ssim),
  };
}

/** Distinct encoder-capture vs post-ingest-recording quality scores (no cross-stage fallback). */
export function stagedQualityScoresFromResult(result: ResultSummary): {
  encoder: { vmafScore?: number | null; psnrDb?: number | null; ssim?: number | null };
  ingest: { vmafScore?: number | null; psnrDb?: number | null; ssim?: number | null };
} {
  const ingest = result.quality?.ingest;
  const encoder = result.quality?.encoder;
  return {
    encoder: {
      vmafScore: encoder?.vmaf_score ?? null,
      psnrDb: encoder?.psnr_db ?? null,
      ssim: encoder?.ssim ?? null,
    },
    ingest: {
      vmafScore: ingest?.vmaf_score ?? null,
      psnrDb: ingest?.psnr_db ?? null,
      ssim: ingest?.ssim ?? null,
    },
  };
}

function normalizeSamplePoint(
  sample: UploadSample,
  moqxBase?: UploadSample | null,
  protocol?: string,
): ChartPoint {
  const sendMbps = sample.encoder_send_rate_mbps ?? sample.encoded_bitrate_kbps / 1000;
  const proto = (protocol || "").toLowerCase();
  const rttRaw = sample.net_rtt_ms ?? sample.transport_rtt_ms ?? sample.quic_rtt_ms;
  const jitterRaw = sample.net_jitter_ms ?? sample.transport_rtt_jitter_ms;
  const rtt = unmeasuredIngestValue(proto, "net_rtt_ms", rttRaw);
  const jitter = unmeasuredIngestValue(proto, "net_jitter_ms", jitterRaw);
  const recvMbps = sample.net_recv_mbps ?? sample.transport_recv_rate_mbps ?? 0;
  const sndLoss = sample.pkt_snd_loss ?? 0;
  const retrans = sample.pkt_retrans ?? 0;
  const fec = sample.pkt_fec_extra ?? 0;
  const quicLost = sample.quic_packets_lost ?? 0;
  // Rough normalization: loss% / retrans% vs send rate when SRT counters exist.
  const sentPktsProxy = Math.max(sndLoss + retrans + 1, sample.elapsed_sec * 100);
  const netLossPct =
    sample.net_loss_pct ??
    (sndLoss > 0 || quicLost > 0
      ? Math.min(100, ((sndLoss + quicLost) / sentPktsProxy) * 100)
      : 0);
  const netRetransPct =
    sample.net_retrans_pct ?? (retrans > 0 ? Math.min(100, (retrans / sentPktsProxy) * 100) : 0);

  const baseSub = moqxBase?.moqx_subscribe_success ?? 0;
  const baseErr = moqxBase?.moqx_subscribe_error ?? 0;
  const basePub = moqxBase?.moqx_publish_received ?? 0;
  const baseNs = moqxBase?.moqx_publish_namespace_success ?? 0;

  const hlsErrors = sample.playback_hls_errors ?? 0;
  const hlsFatal = sample.playback_hls_fatal_errors ?? 0;

  return {
    ...startupSampleMetrics(sample),
    second: clampChartSecond(sample.elapsed_sec),
    encoded_bitrate_kbps: sample.encoded_bitrate_kbps,
    fps: sample.fps,
    fps_stability: sample.fps_stability ?? 0,
    speed: sample.speed,
    encode_lag_ms: sample.encode_lag_ms ?? 0,
    upload_latency_ms: sample.upload_latency_ms ?? 0,
    cpu_percent: sample.cpu_percent,
    memory_mb: sample.memory_mb,
    net_rtt_ms: rtt,
    net_jitter_ms: jitter,
    net_send_mbps: sample.net_send_mbps ?? sendMbps,
    net_recv_mbps: recvMbps,
    net_loss_pct: netLossPct,
    net_retrans_pct: netRetransPct,
    transport_rtt_ms: unmeasuredIngestValue(proto, "transport_rtt_ms", sample.transport_rtt_ms),
    transport_rtt_jitter_ms: unmeasuredIngestValue(
      proto,
      "transport_rtt_jitter_ms",
      sample.transport_rtt_jitter_ms,
    ),
    pkt_rcv_drop: sample.pkt_rcv_drop ?? 0,
    pkt_snd_drop: sample.pkt_snd_drop ?? 0,
    pkt_snd_loss: sndLoss,
    pkt_retrans: retrans,
    pkt_fec_extra: fec,
    ts_continuity_counter_errors: sample.ts_continuity_counter_errors ?? 0,
    inbound_frames_in_error: sample.inbound_frames_in_error ?? 0,
    cmaf_fragment_count: sample.cmaf_fragment_count ?? 0,
    cmaf_seq_gap_count: sample.cmaf_seq_gap_count ?? 0,
    cmaf_tfdt_gap_count: sample.cmaf_tfdt_gap_count ?? 0,
    cmaf_tfdt_gap_ms: sample.cmaf_tfdt_gap_ms ?? 0,
    cmaf_tfdt_overlap_count: sample.cmaf_tfdt_overlap_count ?? 0,
    cmaf_parse_errors: sample.cmaf_parse_errors ?? 0,
    vmaf_score: sample.vmaf_score ?? 0,
    psnr_db: sample.psnr_db ?? 0,
    ssim: sample.ssim ?? 0,
    encoder_send_rate_mbps: sendMbps,
    transport_recv_rate_mbps: recvMbps,
    client_memory_percent: sample.client_memory_percent ?? 0,
    client_disk_percent: sample.client_disk_percent ?? 0,
    server_cpu_percent: sample.server_cpu_percent ?? 0,
    server_memory_percent: sample.server_memory_percent ?? 0,
    server_disk_percent: sample.server_disk_percent ?? 0,
    moqx_subscribe_success: Math.max(0, (sample.moqx_subscribe_success ?? 0) - baseSub),
    moqx_subscribe_error: Math.max(0, (sample.moqx_subscribe_error ?? 0) - baseErr),
    moqx_publish_namespace_success: Math.max(
      0,
      (sample.moqx_publish_namespace_success ?? 0) - baseNs,
    ),
    moqx_publish_received: Math.max(0, (sample.moqx_publish_received ?? 0) - basePub),
    moqx_publish_done: sample.moqx_publish_done ?? 0,
    quic_rtt_ms: unmeasuredIngestValue(proto, "quic_rtt_ms", sample.quic_rtt_ms),
    quic_cwnd_bytes: sample.quic_cwnd_bytes ?? 0,
    quic_packets_lost: quicLost,
    moqx_fetch_success: sample.moqx_fetch_success ?? 0,
    moqx_cwnd_blocked: sample.moqx_cwnd_blocked ?? 0,
    moqx_datagrams_dropped_write: sample.moqx_datagrams_dropped_write ?? 0,
    moqx_persistent_congestion: sample.moqx_persistent_congestion ?? 0,
    moqx_pto: sample.moqx_pto ?? 0,
    moqx_object_ack_ms: unmeasuredIngestValue(proto, "moqx_object_ack_ms", sample.moqx_object_ack_ms),
    moqx_quic_rtt_ms: unmeasuredIngestValue(proto, "moqx_quic_rtt_ms", sample.moqx_quic_rtt_ms),
    playback_stall_count: sample.playback_stall_count ?? 0,
    playback_frames_rendered: sample.playback_frames_rendered ?? 0,
    playback_frames_dropped: sample.playback_frames_dropped ?? 0,
    playback_bitrate_bps: sample.playback_bitrate_bps ?? 0,
    playback_ttff_ms: sample.playback_ttff_ms ?? 0,
    playback_error_count: sample.playback_error_count ?? hlsErrors + hlsFatal,
    playback_video_time_sec: sample.playback_video_time_sec ?? 0,
    playback_buffer_sec: sample.playback_buffer_sec ?? 0,
    playback_capture_age_ms: sample.playback_capture_age_ms ?? 0,
    playback_encode_to_glass_ms: unmeasuredIngestValue(proto, "playback_encode_to_glass_ms", sample.playback_encode_to_glass_ms),
    playback_rebuffer_sec: sample.playback_rebuffer_sec ?? 0,
    e2e_latency_ms: sample.e2e_latency_ms ?? 0,
    vmaf_score_encoder: 0,
    psnr_db_encoder: 0,
    ssim_encoder: 0,
    vmaf_score_ingest: 0,
    psnr_db_ingest: 0,
    ssim_ingest: 0,
  };
}

export function dropProbeJitterSpike(points: ChartPoint[]): ChartPoint[] {
  if (points.length < 3) {
    return points;
  }
  const first = points[0]?.net_jitter_ms ?? 0;
  const rest = points.slice(1, 6).map((point) => point.net_jitter_ms ?? 0);
  const sorted = [...rest].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  // First-sample RTT probes often land as a 100ms+ spike then sit near 0.
  if (first >= 40 && first > Math.max(8, median * 5)) {
    const replacement = rest[0] ?? median;
    return [{ ...points[0], net_jitter_ms: replacement }, ...points.slice(1)];
  }
  return points;
}

function withPlaybackFps(points: ChartPoint[]): ChartPoint[] {
  let prevFrames = 0;
  let prevSecond = 0;
  return points.map((point, index) => {
    const dt = Math.max(1, point.second - prevSecond);
    const rendered = point.playback_frames_rendered ?? 0;
    const playbackFps = index === 0 ? 0 : Math.max(0, (rendered - prevFrames) / dt);
    prevFrames = rendered;
    prevSecond = point.second;
    return { ...point, playback_fps: playbackFps };
  });
}

export function samplesToChartPoints(samples: UploadSample[], protocol?: string): ChartPoint[] {
  const base = samples[0] ?? null;
  return withPlaybackFps(
    dropProbeJitterSpike(
      samples.map((sample) => normalizeSamplePoint(sample, base, protocol)),
    ),
  );
}

export function hasSeriesData(points: ChartPoint[], key: string): boolean {
  return points.some((point) => (point[key] ?? 0) > 0);
}

/** True when any point has a real number, including a measured 0. */
export function hasFiniteSeries(points: ChartPoint[], key: string): boolean {
  return points.some((point) => typeof point[key] === "number" && Number.isFinite(point[key]));
}

export function visibleGroups(points: ChartPoint[], protocol: string): ChartGroup[] {
  const proto = (protocol || "").toLowerCase();
  return CHART_GROUPS.filter((group) => {
    if (group.id === "ingest") {
      // Host health + path recovery are normalized; protocol panels may be all-zero
      // (clean SRT) so still surface the tab when we have samples for that path.
      return (
        points.length > 0 &&
        (hasSeriesData(points, "server_cpu_percent") ||
          hasSeriesData(points, "server_memory_percent") ||
          hasSeriesData(points, "net_rtt_ms") ||
          hasSeriesData(points, "net_loss_pct") ||
          hasSeriesData(points, "net_retrans_pct") ||
          hasSeriesData(points, "quic_cwnd_bytes") ||
          proto === "moq" ||
          proto === "srt" ||
          proto === "rtmp")
      );
    }
    if (group.id === "media_health") {
      return (
        proto === "moq" ||
        proto === "srt" ||
        proto === "rtmp" ||
        hasSeriesData(points, "ts_continuity_counter_errors") ||
        hasSeriesData(points, "cmaf_fragment_count") ||
        hasSeriesData(points, "cmaf_seq_gap_count") ||
        hasSeriesData(points, "cmaf_tfdt_gap_count") ||
        hasSeriesData(points, "cmaf_parse_errors")
      );
    }
    if (group.id === "playback") {
      return points.length > 0;
    }
    return group.series.some((series) => hasSeriesData(points, series.key));
  });
}

export function resultToChartPoints(result: ResultSummary): ChartPoint[] {
  const averages = result.averages ?? {};
  let points = applyQualityScores(rowsToChartPoints(result.rows), qualityScoresFromResult(result));
  points = applyStagedQualityScores(points, stagedQualityScoresFromResult(result));
  return applyMediaHealthScores(points, {
    cmaf_seq_gap_count: averages.cmaf_seq_gap_count,
    cmaf_tfdt_gap_count: averages.cmaf_tfdt_gap_count,
    cmaf_tfdt_gap_ms: averages.cmaf_tfdt_gap_ms,
    cmaf_tfdt_overlap_count: averages.cmaf_tfdt_overlap_count,
    cmaf_parse_errors: averages.cmaf_parse_errors,
    cmaf_fragment_count: averages.cmaf_fragment_count,
  });
}

export function chartGroupById(id: string): ChartGroup | undefined {
  return CHART_GROUPS.find((group) => group.id === id);
}

export const ALL_CHART_METRIC_KEYS = [
  ...CHART_GROUPS.flatMap((group) => group.series.map((series) => series.key)),
  "vmaf_score",
  "psnr_db",
  "ssim",
] as const;

export interface SavedStreamData {
  id: string;
  label: string;
  protocol: string;
  result: ResultSummary;
  vmafScore?: number | null;
  psnrDb?: number | null;
  ssim?: number | null;
  vmafScoreEncoder?: number | null;
  psnrDbEncoder?: number | null;
  ssimEncoder?: number | null;
  vmafScoreIngest?: number | null;
  psnrDbIngest?: number | null;
  ssimIngest?: number | null;
}

export function resultToSavedStream(result: ResultSummary, index: number): SavedStreamData {
  const endpoint = result.endpoint?.trim();
  const streamIndex = result.summary_extra?.stream_index;
  const streamNumber =
    typeof streamIndex === "number" && streamIndex >= 0 ? streamIndex + 1 : index + 1;
  const label = endpoint ? `Stream ${streamNumber} (${endpoint})` : `Stream ${streamNumber}`;
  const scores = qualityScoresFromResult(result);
  const staged = stagedQualityScoresFromResult(result);
  return {
    id: result.filename,
    label,
    protocol: result.protocol ?? "",
    result,
    vmafScore: scores.vmafScore,
    psnrDb: scores.psnrDb,
    ssim: scores.ssim,
    vmafScoreEncoder: staged.encoder.vmafScore,
    psnrDbEncoder: staged.encoder.psnrDb,
    ssimEncoder: staged.encoder.ssim,
    vmafScoreIngest: staged.ingest.vmafScore,
    psnrDbIngest: staged.ingest.psnrDb,
    ssimIngest: staged.ingest.ssim,
  };
}

export function buildComparisonPointsFromResults(streams: SavedStreamData[]): ChartPoint[] {
  if (streams.length === 0) {
    return [];
  }

  const perStreamPoints = streams.map((stream) => resultToChartPoints(stream.result));
  const seconds = uniqueChartSeconds(perStreamPoints);
  const points: ChartPoint[] = [];

  for (const second of seconds) {
    const point: ChartPoint = { second };
    perStreamPoints.forEach((streamPoints, index) => {
      const sample = streamPoints.find((item) => item.second === second);
      if (!sample) {
        return;
      }
      const suffix = `_${index}`;
      for (const key of ALL_CHART_METRIC_KEYS) {
        const value = sample[key];
        if (typeof value === "number" && value > 0) {
          point[`${key}${suffix}`] = value;
        }
      }
      const stream = streams[index];
      if (stream.vmafScore != null && stream.vmafScore > 0) {
        point[`vmaf_score${suffix}`] = stream.vmafScore;
      }
      if (stream.psnrDb != null && stream.psnrDb > 0) {
        point[`psnr_db${suffix}`] = stream.psnrDb;
      }
      if (stream.ssim != null && stream.ssim > 0) {
        point[`ssim${suffix}`] = stream.ssim;
      }
      if (stream.vmafScoreEncoder != null && stream.vmafScoreEncoder > 0) {
        point[`vmaf_score_encoder${suffix}`] = stream.vmafScoreEncoder;
      }
      if (stream.psnrDbEncoder != null && stream.psnrDbEncoder > 0) {
        point[`psnr_db_encoder${suffix}`] = stream.psnrDbEncoder;
      }
      if (stream.ssimEncoder != null && stream.ssimEncoder > 0) {
        point[`ssim_encoder${suffix}`] = stream.ssimEncoder;
      }
      if (stream.vmafScoreIngest != null && stream.vmafScoreIngest > 0) {
        point[`vmaf_score_ingest${suffix}`] = stream.vmafScoreIngest;
      }
      if (stream.psnrDbIngest != null && stream.psnrDbIngest > 0) {
        point[`psnr_db_ingest${suffix}`] = stream.psnrDbIngest;
      }
      if (stream.ssimIngest != null && stream.ssimIngest > 0) {
        point[`ssim_ingest${suffix}`] = stream.ssimIngest;
      }
    });
    points.push(point);
  }

  return points;
}

export function savedStreamsToLegs(streams: SavedStreamData[]): ComparisonLegData[] {
  return streams.map((stream) => ({
    id: stream.id,
    label: stream.label,
    protocol: stream.protocol,
    endpoint: stream.result.endpoint,
    samples: [],
    result: stream.result,
    vmafScore: stream.vmafScore,
    psnrDb: stream.psnrDb,
    ssim: stream.ssim,
    vmafScoreEncoder: stream.vmafScoreEncoder,
    psnrDbEncoder: stream.psnrDbEncoder,
    ssimEncoder: stream.ssimEncoder,
    vmafScoreIngest: stream.vmafScoreIngest,
    psnrDbIngest: stream.psnrDbIngest,
    ssimIngest: stream.ssimIngest,
  }));
}

export const LEG_COLORS = STREAM_COLORS;

const COMPARISON_METRIC_KEYS = [
  "encoded_bitrate_kbps",
  "fps",
  "fps_stability",
  "speed",
  "encode_lag_ms",
  "upload_latency_ms",
  "cpu_percent",
  "memory_mb",
  "client_memory_percent",
  "client_disk_percent",
  "server_cpu_percent",
  "server_memory_percent",
  "server_disk_percent",
  "net_rtt_ms",
  "net_jitter_ms",
  "net_send_mbps",
  "net_recv_mbps",
  "net_loss_pct",
  "net_retrans_pct",
  "pkt_fec_extra",
  "ts_continuity_counter_errors",
  "cmaf_seq_gap_count",
  "cmaf_tfdt_gap_count",
  "cmaf_tfdt_gap_ms",
  "cmaf_tfdt_overlap_count",
  "cmaf_parse_errors",
  "cmaf_fragment_count",
  "quic_rtt_ms",
  "quic_cwnd_bytes",
  "quic_packets_lost",
  "playback_stall_count",
  "playback_frames_rendered",
  "playback_fps",
  "playback_frames_dropped",
  "playback_bitrate_bps",
  "playback_ttff_ms",
  "playback_error_count",
  "playback_video_time_sec",
  "playback_buffer_sec",
  "playback_rebuffer_sec",
  "e2e_latency_ms",
  "vmaf_score",
  "psnr_db",
  "ssim",
  "vmaf_score_encoder",
  "psnr_db_encoder",
  "ssim_encoder",
  "vmaf_score_ingest",
  "psnr_db_ingest",
  "ssim_ingest",
] as const;

export interface ComparisonLegData {
  id: string;
  label: string;
  protocol: string;
  ingestEndpointId?: string;
  playbackMode?: string;
  /** Nullable to match `ResultSummary.endpoint`, which the API can return null. */
  endpoint?: string | null;
  samples: UploadSample[];
  /** When samples are empty (saved session), charts are built from this summary. */
  result?: ResultSummary;
  vmafScore?: number | null;
  psnrDb?: number | null;
  ssim?: number | null;
  vmafScoreEncoder?: number | null;
  psnrDbEncoder?: number | null;
  ssimEncoder?: number | null;
  vmafScoreIngest?: number | null;
  psnrDbIngest?: number | null;
  ssimIngest?: number | null;
  encoderQualityPending?: boolean;
  ingestQualityPending?: boolean;
  publisherHost?: string;
  qualityAnalysisRequested?: boolean;
}

export function buildComparisonPoints(legs: ComparisonLegData[]): ChartPoint[] {
  if (legs.length === 0) {
    return [];
  }

  const normalizedLegs = legs.map((leg) => ({
    ...leg,
    points:
      leg.samples.length > 0
        ? samplesToChartPoints(leg.samples, leg.protocol)
        : leg.result
          ? resultToChartPoints(leg.result)
          : [],
  }));

  const seconds = uniqueChartSeconds(normalizedLegs.map((leg) => leg.points));

  const points: ChartPoint[] = [];
  // Sparse legs (SRT sample loop overrunning the 1s tick) only have points on
  // even seconds. Exact-second alignment left those keys undefined on the
  // 1s axis; Recharts then drew isolated undotted points that looked like
  // "SRT reported nothing" (comparison 2026-08-23).
  const lastByLeg: Array<ChartPoint | undefined> = normalizedLegs.map(() => undefined);
  for (const second of seconds) {
    const point: ChartPoint = { second };
    normalizedLegs.forEach((leg, index) => {
      const exact = leg.points.find((item) => item.second === second);
      if (exact) {
        lastByLeg[index] = exact;
      }
      const samplePoint = exact ?? lastByLeg[index];
      if (!samplePoint) {
        return;
      }
      const suffix = `_${index}`;
      for (const key of COMPARISON_METRIC_KEYS) {
        const raw = samplePoint[key];
        point[`${key}${suffix}`] = UNMEASURED_ZERO_INGEST_KEYS.has(key)
          ? unmeasuredIngestValue(leg.protocol, key, raw)
          : (raw ?? 0);
      }
      if (leg.vmafScore != null && leg.vmafScore > 0) {
        point[`vmaf_score${suffix}`] = leg.vmafScore;
      }
      if (leg.psnrDb != null && leg.psnrDb > 0) {
        point[`psnr_db${suffix}`] = leg.psnrDb;
      }
      if (leg.ssim != null && leg.ssim > 0) {
        point[`ssim${suffix}`] = leg.ssim;
      }
      if (leg.vmafScoreEncoder != null && leg.vmafScoreEncoder > 0) {
        point[`vmaf_score_encoder${suffix}`] = leg.vmafScoreEncoder;
      }
      if (leg.psnrDbEncoder != null && leg.psnrDbEncoder > 0) {
        point[`psnr_db_encoder${suffix}`] = leg.psnrDbEncoder;
      }
      if (leg.ssimEncoder != null && leg.ssimEncoder > 0) {
        point[`ssim_encoder${suffix}`] = leg.ssimEncoder;
      }
      if (leg.vmafScoreIngest != null && leg.vmafScoreIngest > 0) {
        point[`vmaf_score_ingest${suffix}`] = leg.vmafScoreIngest;
      }
      if (leg.psnrDbIngest != null && leg.psnrDbIngest > 0) {
        point[`psnr_db_ingest${suffix}`] = leg.psnrDbIngest;
      }
      if (leg.ssimIngest != null && leg.ssimIngest > 0) {
        point[`ssim_ingest${suffix}`] = leg.ssimIngest;
      }
    });
    points.push(point);
  }
  return points;
}

export function comparisonSeries(
  legs: ComparisonLegData[],
  metric: string,
  unit?: string,
): ChartSeries[] {
  const colors = assignStreamColors(
    legs.map((leg) => ({
      protocol: leg.protocol,
      ingestEndpointId: leg.ingestEndpointId,
      playbackMode: leg.playbackMode,
      endpoint: leg.endpoint,
    })),
  );
  return legs.map((leg, index) => ({
    key: `${metric}_${index}`,
    label: leg.label,
    color: colors[index],
    unit,
  }));
}

export function comparisonHasMetric(points: ChartPoint[], metric: string, legCount: number): boolean {
  for (let index = 0; index < legCount; index += 1) {
    const key = `${metric}_${index}`;
    if (points.some((point) => (point[key] ?? 0) > 0)) {
      return true;
    }
  }
  return false;
}

/** True when any leg has the key present (including flat zeros). */
export function comparisonHasMetricPresent(
  points: ChartPoint[],
  metric: string,
  legCount: number,
): boolean {
  for (let index = 0; index < legCount; index += 1) {
    const key = `${metric}_${index}`;
    if (points.some((point) => Object.prototype.hasOwnProperty.call(point, key))) {
      return true;
    }
  }
  return false;
}

export function ttffEventSummaries(legs: ComparisonLegData[], points: ChartPoint[]): string[] {
  return legs.map((leg, index) => {
    const key = `playback_ttff_ms_${index}`;
    const ttff = points.map((point) => point[key]).find((value) => (value ?? 0) > 0);
    if (ttff == null || ttff <= 0) {
      return `${leg.label}: no first frame`;
    }
    return `${leg.label}: first frame at ${(ttff / 1000).toFixed(2)}s (${Math.round(ttff)} ms)`;
  });
}

export function comparisonVisibleGroups(
  points: ChartPoint[],
  legs: ComparisonLegData[],
): Array<{ id: string; title: string }> {
  const hasSrtOrRtmp = legs.some((leg) => leg.protocol === "srt" || leg.protocol === "rtmp");
  const hasMoq = legs.some((leg) => leg.protocol === "moq");
  const groups: Array<{ id: string; title: string }> = [
    { id: "encode", title: "Encode/Publish" },
  ];

  if (
    comparisonHasMetricPresent(points, "cpu_percent", legs.length) ||
    comparisonHasMetricPresent(points, "memory_mb", legs.length)
  ) {
    groups.push({ id: "client", title: "Client" });
  }
  if (
    comparisonHasMetric(points, "server_cpu_percent", legs.length) ||
    comparisonHasMetric(points, "net_rtt_ms", legs.length) ||
    hasMoq ||
    hasSrtOrRtmp
  ) {
    groups.push({ id: "ingest", title: "Ingest" });
  }
  // Healthy runs report 0 errors — still show the tab so a flat zero is visible
  // while the test is running, not only after a fault appears.
  if (hasMoq || hasSrtOrRtmp) {
    groups.push({ id: "media_health", title: "Media Health" });
  }
  if (points.length > 0) {
    groups.push({ id: "playback", title: "Browser playback" });
  }
  return groups;
}
