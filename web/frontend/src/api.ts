import type { Preset, Protocol, ResultFile, ResultSummary, UploadJob } from "./types";

const API_BASE = import.meta.env.VITE_API_BASE ?? "/api";

function parseErrorDetail(detail: unknown, fallback: string): string {
  if (typeof detail === "string") {
    return detail;
  }
  if (Array.isArray(detail)) {
    return detail
      .map((item) => (typeof item === "object" && item && "msg" in item ? String(item.msg) : String(item)))
      .join(", ");
  }
  return fallback;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, init);
  } catch {
    throw new Error(
      "Cannot reach the API. Start the backend with ./scripts/start-api.sh (or ./scripts/dev.sh for frontend + API).",
    );
  }

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(parseErrorDetail(body.detail, response.statusText));
  }

  return response.json();
}

export function checkHealth(): Promise<{
  status: string;
  git_sha?: string | null;
  env?: "prod" | "dev";
}> {
  return request("/health");
}

export interface WebcamDeviceInfo {
  index: number;
  name: string;
}

export interface LocalPublisherAgentInfo {
  agent_id: string;
  hostname: string;
  ready?: boolean;
  platform?: string;
  active_jobs?: number;
  webcam_devices?: WebcamDeviceInfo[];
  ffmpeg_whip?: boolean;
  obs_websocket?: boolean;
  obs_plugin?: boolean;
  obs_detail?: string;
}

export interface EncodeHostInfo {
  id: string;
  label: string;
  available: boolean;
  cloud_provider?: string;
  cloud_region?: string;
  provider?: string;
  region?: string;
  subtitle?: string;
  unavailable_reason?: string;
  roles?: {
    zixi?: boolean;
    mediamtx?: boolean;
    moq?: boolean;
  };
}

export interface BundledMediaSource {
  id: string;
  label: string;
  media_path: string;
  available: boolean;
  hint?: string;
}

export interface FeatureFlags {
  local_publisher: boolean;
  local_publisher_connected: boolean;
  /** True when the browser session is still minted on this API host (survives deploy). */
  publisher_session_valid?: boolean;
  local_publisher_agents: LocalPublisherAgentInfo[];
  /** Connected laptop agent can mux `-f whip`. False until proven. */
  local_publisher_whip?: boolean;
  /** Connected laptop agent can drive OBS via obs-websocket. */
  local_publisher_obs?: {
    websocket: boolean;
    plugin: boolean;
    detail?: string;
  };
  encode_hosts?: EncodeHostInfo[];
  media_sources?: BundledMediaSource[];
}

export function fetchFeatures(session?: string): Promise<FeatureFlags> {
  const query = session?.trim()
    ? `?session=${encodeURIComponent(session.trim())}`
    : "";
  return request(`/features${query}`);
}

export function mintPublisherSession(): Promise<{ session_id: string; expires_at: number }> {
  return request("/publisher-session", { method: "POST" });
}

export function fetchProtocols(): Promise<{ protocols: Protocol[] }> {
  return request("/protocols");
}

export function fetchPresets(protocol?: string): Promise<{ presets: Preset[] }> {
  const query = protocol ? `?protocol=${encodeURIComponent(protocol)}` : "";
  return request(`/presets${query}`);
}

export function fetchVmafAvailable(params: {
  preset_id?: string;
  endpoint_url?: string;
}): Promise<{ available: boolean; endpoint_url: string; reason: string }> {
  const query = new URLSearchParams();
  if (params.preset_id) {
    query.set("preset_id", params.preset_id);
  }
  if (params.endpoint_url) {
    query.set("endpoint_url", params.endpoint_url);
  }
  return request(`/vmaf/available?${query.toString()}`);
}

export function fetchQualityAvailable(params: {
  preset_id?: string;
  endpoint_url?: string;
}): Promise<{
  encoder: { available: boolean; reason: string };
  ingest: { available: boolean; endpoint_url: string; reason: string };
}> {
  const query = new URLSearchParams();
  if (params.preset_id) {
    query.set("preset_id", params.preset_id);
  }
  if (params.endpoint_url) {
    query.set("endpoint_url", params.endpoint_url);
  }
  return request(`/quality/available?${query.toString()}`);
}

export function uploadMedia(file: File): Promise<{
  media_id: string;
  filename: string;
  media_path: string;
  size_bytes: number;
}> {
  const body = new FormData();
  body.append("file", file);
  return fetch(`${API_BASE}/media/upload`, { method: "POST", body }).then(async (response) => {
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(parseErrorDetail(payload.detail, response.statusText));
    }
    return response.json();
  });
}

export function createUpload(payload: {
  media_path: string;
  duration_sec?: number;
  preset_id?: string;
  protocol?: string;
  endpoint_url?: string;
  compute_vmaf_on_ingest?: boolean;
  compute_vmaf_encoder?: boolean;
  encode_ladder?: string;
  target_latency_ms?: number;
  playback_policy?: "live-edge" | "complete";
  test_scope?: "upload" | "e2e";
  comparison_id?: string;
  stream_index?: number;
  stream_label?: string;
  publisher_host?: "cloud" | "local" | "browser";
  encoder?: "ffmpeg" | "obs";
  /** MoQ leg only. publisher = fMP4 pipe. ffmpeg-moq = OpenMOQ -f moq. */
  moq_output?: "publisher" | "ffmpeg-moq";
  publisher_session?: string;
}): Promise<UploadJob> {
  return request("/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export interface PlaybackMetricsSnapshot {
  playback_stats_events: number;
  playback_stall_count: number;
  playback_frames_rendered: number;
  playback_frames_dropped: number;
  playback_bitrate_bps: number;
  playback_ttff_ms: number;
  playback_hls_errors: number;
  playback_hls_fatal_errors: number;
  playback_hls_buffer_stalls: number;
  playback_hls_frag_loads: number;
  playback_video_time_sec: number;
  /**
   * Seconds of media buffered AHEAD of the playhead. This is the only
   * quantity the latency budget's player-buffer stage may consume, so it must
   * stay strictly "ahead" for every engine.
   */
  playback_buffer_sec: number;
  /**
   * Seconds the glass is BEHIND live. MoQ LOC only — its canvas has no HTML
   * media buffer, and this is the opposite direction from playback_buffer_sec.
   * It lives in its own field precisely so it can never be summed into the
   * player-buffer stage, which is what charted a 10.9s "buffer" on the Linode
   * MoQ leg (2026-08-22).
   */
  playback_behind_live_sec?: number;
  /** Playa captureTimestampAgeMs. Not glass delay. */
  playback_capture_age_ms?: number;
  /** Playa encodeToPresentationMs when a qualified encode anchor exists. */
  playback_encode_to_glass_ms?: number;
  /** Cumulative seconds the player spent in a rebuffer/stalled state. */
  playback_rebuffer_sec: number;
  playback_error_count?: number;
  e2e_latency_ms?: number;
  /** Elapsed second of the first Go Live click (0 if never clicked). */
  go_live_at_sec?: number;
  /** Glass delay immediately before that click. */
  go_live_e2e_ms?: number;
  /**
   * Startup decomposition, player half (src/startup_budget.py ↔
   * startupTiming.ts): attach → request sent → manifest received → first media
   * → first painted frame. Durations in ms, not offsets; they reconcile
   * against the measured playback_ttff_ms.
   *
   * `null` is load-bearing and means "no instrument backs this phase on this
   * engine" — a raw MPEG-TS pull has no manifest at all, and Resource Timing
   * marks are zeroed on a cross-origin response without Timing-Allow-Origin.
   * Sending 0 for either case would report the phase as measured and free, so
   * these are the one group of playback fields that must never be defaulted.
   *
   * One-shot join facts like playback_ttff_ms, not live gauges: they are not
   * blanked when the player detaches.
   */
  startup_player_request_ms?: number | null;
  startup_manifest_ms?: number | null;
  startup_first_media_ms?: number | null;
  startup_first_paint_ms?: number | null;
}

export function postEncodeSample(
  jobId: string,
  sample: {
    elapsed_sec: number;
    encoded_bitrate_kbps: number;
    fps: number;
    encoder_send_rate_mbps?: number;
    encode_lag_ms?: number;
    upload_latency_ms?: number;
    transport_rtt_ms?: number;
    transport_rtt_jitter_ms?: number;
    net_rtt_ms?: number;
    net_jitter_ms?: number;
    net_send_mbps?: number;
    net_recv_mbps?: number;
    transport_recv_rate_mbps?: number;
    net_loss_pct?: number;
    net_retrans_pct?: number;
    pkt_snd_loss?: number;
    pkt_retrans?: number;
    vmaf_score?: number;
    progress?: string;
  },
): Promise<{ ok: boolean }> {
  return request(`/uploads/${jobId}/encode-sample`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sample),
  });
}

export function postPublisherReady(jobId: string): Promise<{ ok: boolean }> {
  return request(`/uploads/${jobId}/publisher-ready`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
}

export function postPublisherError(jobId: string, error: string): Promise<{ ok: boolean }> {
  return request(`/uploads/${jobId}/publisher-error`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ error }),
  });
}

export async function uploadVmafReference(jobId: string, blob: Blob, filename = "reference.h264"): Promise<void> {
  const body = new FormData();
  body.append("file", blob, filename);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/uploads/${jobId}/vmaf-reference`, {
      method: "POST",
      body,
    });
  } catch {
    throw new Error("Cannot reach the API to upload the VMAF reference.");
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(parseErrorDetail(payload.detail, response.statusText));
  }
}

export function postPlaybackSample(
  jobId: string,
  sample: PlaybackMetricsSnapshot & { elapsed_sec: number; engine: string; at_epoch?: number },
): Promise<{ ok: boolean }> {
  return request(`/uploads/${jobId}/playback-sample`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sample),
  });
}

export function fetchUpload(jobId: string): Promise<UploadJob> {
  return request(`/uploads/${jobId}`);
}

export function stopUpload(jobId: string): Promise<{ ok: boolean; status: string }> {
  return request(`/uploads/${jobId}/stop`, { method: "POST" });
}

export function fetchResults(): Promise<{ results: ResultFile[] }> {
  return request("/results");
}

export function fetchResultDetail(filename: string): Promise<ResultSummary> {
  return request(`/results/${encodeURIComponent(filename)}`);
}

/** Basename of a job csv_path for /api/results/{filename}. */
export function resultFilenameFromPath(csvPath?: string | null): string | null {
  if (!csvPath) {
    return null;
  }
  const parts = csvPath.replace(/\\/g, "/").split("/");
  const name = parts[parts.length - 1] || "";
  if (name.endsWith(".csv")) {
    return name;
  }
  // Agent paths sometimes omit the suffix in status payloads.
  if (/^upload_[\w-]+$/i.test(name)) {
    return `${name}.csv`;
  }
  return null;
}

export function resultDownloadUrl(filename: string, kind: "csv" | "json" = "csv"): string {
  return `/api/results/${encodeURIComponent(filename)}/download?kind=${kind}`;
}

export function fetchPlaybackProbe(manifestUrl: string): Promise<{
  manifest_url: string;
  manifest_ok: boolean;
  manifest_bytes: number;
  manifest_status?: number | null;
  manifest_headers?: Record<string, string>;
  manifest_body?: string | null;
  media_sequence?: number | null;
  target_duration?: number | null;
  playlist_depth?: number | null;
  segment_url: string | null;
  segment_ok: boolean;
  segment_bytes: number;
  segment_status?: number | null;
  segment_headers?: Record<string, string>;
  segment_decodable?: boolean | null;
  segment_video?: string | null;
  curl_playlist?: string | null;
  curl_segment?: string | null;
  checks: string[];
}> {
  const query = new URLSearchParams({ url: manifestUrl });
  return request(`/playback/probe?${query.toString()}`);
}

export function fetchZixiSrtDebug(params?: {
  encode_ladder?: string;
  target_latency_ms?: number;
  stream_id?: string;
}): Promise<{
  broadcaster: {
    host: string;
    ui: string;
    srt_listen_port: number;
    hls_origin_port: number;
    build_hint: string;
    srt_input: string;
    fast_hls: string;
  };
  stream_id: string;
  streamid_payload: string;
  pipeline: string;
  encode: Record<string, unknown>;
  video_notes: {
    codec: string;
    gop_frames: number;
    keyframe_interval_sec: number;
    x264_params: string;
    bsf: string;
    global_header: boolean;
    b_frames: number;
    sc_threshold: number;
  };
  audio: string;
  ffmpeg_example: string;
  srt_transmit_example: string;
  srt_url: string;
  playlist_url: string;
  segment_url_chunk0: string;
  curl_playlist: string;
  curl_segment_chunk0: string;
  player_attach: string;
  reconnect: string;
  config_scripts: string[];
  site_capture: string;
}> {
  const query = new URLSearchParams();
  if (params?.encode_ladder) {
    query.set("encode_ladder", params.encode_ladder);
  }
  if (params?.target_latency_ms != null) {
    query.set("target_latency_ms", String(params.target_latency_ms));
  }
  if (params?.stream_id) {
    query.set("stream_id", params.stream_id);
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return request(`/debug/zixi-srt${suffix}`);
}

export function fetchMoqProbe(relayAdmin: string): Promise<{
  relay_admin: string;
  reachable: boolean;
  subscribe_success: number | null;
  subscribe_error: number | null;
  subscribe_error_track_not_exist: number | null;
  publish_namespace_success: number | null;
  publish_received: number | null;
  publish_done: number | null;
  lifetime?: Record<string, number>;
  window?: Record<string, number>;
  window_basis?: string;
  checks: string[];
}> {
  const admin = (relayAdmin || "").trim();
  if (!admin) {
    throw new Error("relay_admin is required; leftover :8000 is not a default");
  }
  const query = new URLSearchParams({ relay_admin: admin });
  return request(`/moq/probe?${query.toString()}`);
}

export function subscribeToUpload(
  jobId: string,
  onSample: (sample: UploadJob["samples"][number]) => void,
  onStatus: (status: {
    status: string;
    preview_ready?: boolean;
    waiting_for_encode_slot?: boolean;
    encode_queue_ahead?: number;
    encode_slot_limit?: number;
    csv_path?: string | null;
    summary_path?: string | null;
    error?: string | null;
    moq_namespace?: string | null;
    vmaf_status?: string | null;
    vmaf_score?: number | null;
    psnr_db?: number | null;
    ssim?: number | null;
    vmaf_error?: string | null;
    encoder_vmaf_status?: string | null;
    encoder_vmaf_score?: number | null;
    encoder_psnr_db?: number | null;
    encoder_ssim?: number | null;
    encoder_vmaf_error?: string | null;
    cancelled?: boolean;
    started_at_epoch?: number | null;
    first_sample_at_epoch?: number | null;
    media_zero_epoch?: number | null;
    packager_transit_ms?: number | null;
    delivery_media_origin_sec?: number | null;
  }) => void,
): () => void {
  const source = new EventSource(`${API_BASE}/uploads/${jobId}/events`);

  source.onmessage = (event) => {
    onSample(JSON.parse(event.data));
  };

  source.addEventListener("status", (event) => {
    onStatus(JSON.parse((event as MessageEvent).data));
  });

  source.onerror = () => {
    source.close();
  };

  return () => source.close();
}
