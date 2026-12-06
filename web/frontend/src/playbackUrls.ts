import { ingestRole, zixiFastHlsAvailable } from "./ingestEndpoints.ts";
import type { PlaybackEngine, PlaybackMode, PlaybackTarget } from "./playbackTypes";

const ZIXI_HTTP_PORT = 7777;
const ZIXI_UI_PORT = 4444;
const MEDIAMTX_HLS_PORT = 8888;
const MEDIAMTX_WEBRTC_PORT = 8889;
/** ffmpeg CMAF LL-DASH sidecar (nginx) beside MediaMTX. */
const MEDIAMTX_LLDASH_PORT = 8891;
const DEFAULT_STREAM_ID = "benchmark";
const DEFAULT_MOQ_NAMESPACE = "benchmark";
/** GCP Zixi SRT push input stream ID (see infra/zixi/GCP-ZIXI-RUNBOOK.md). */
const GCP_ZIXI_SRT_STREAM_ID = "SRT Test";
/**
 * Error-concealed derivative. Probed 2026-08-31 on Central / East / Linode:
 * ``SRT Test EC.ts`` and ``playback.m3u8?stream=SRT Test EC`` are HTTP 404.
 * Primary ``SRT Test`` Fast HLS is the origin that exists. Do not map
 * playback onto EC until :7777 actually serves it.
 */
const GCP_ZIXI_SRT_EC_STREAM_ID = "SRT Test EC";
/** Zixi caller listen. MediaMTX SRT is :8890. */
const ZIXI_SRT_PORT = "10080";
const KNOWN_ZIXI_HOSTS = new Set(["35.222.33.58", "35.196.215.179", "45.33.68.151"]);
/** Default MediaMTX path name for publish/play. */
const MEDIAMTX_PATH = "benchmark";

export const PLAYBACK_MODE_OPTIONS: { id: PlaybackMode; label: string; hint: string }[] = [
  {
    id: "hls",
    label: "HLS (hls.js)",
    hint: "HTTP Live Streaming in the browser via hls.js (Zixi Fast HLS or classic HLS origin).",
  },
  {
    id: "ll-hls",
    label: "LL-HLS (hls.js)",
    hint: "Apple-style Low-Latency HLS in the browser via hls.js (lowLatencyMode). Origin is typically MediaMTX.",
  },
  {
    id: "dash",
    label: "DASH (dash.js)",
    hint: "MPEG-DASH in the browser via dash.js (Zixi CMAF when available).",
  },
  {
    id: "ll-dash",
    label: "LL-DASH (dash.js)",
    hint: "CMAF low-latency DASH in the browser via dash.js (lowLatencyEnabled). Origin is typically the MediaMTX LL-DASH sidecar.",
  },
  {
    id: "whep",
    label: "WebRTC (WHEP)",
    hint: "Native WebRTC playback via WHEP (MediaMTX or another WHEP gateway).",
  },
  {
    id: "moq",
    label: "MoQ Playback (Playa)",
    hint: "Media over QUIC via Playa (Chrome/Edge + MoQ relay).",
  },
  {
    id: "mpegts",
    label: "MPEG-TS (mpegts.js)",
    hint: "MPEG-TS in the browser. Zixi uses HTTP-TS. MediaMTX remuxes the live HLS path that already works.",
  },
];

function isZixiManagedIngest(ingestEndpointId: string): boolean {
  return ingestRole(ingestEndpointId) === "zixi";
}

/** Fast HLS origin exists only on Central Broadcaster (not East/Linode ZEC). */
export function zixiOriginHasFastHls(ingestEndpointId?: string, endpointUrl?: string): boolean {
  if (zixiFastHlsAvailable(ingestEndpointId)) {
    return true;
  }
  if (ingestEndpointId && isZixiManagedIngest(ingestEndpointId)) {
    return false;
  }
  const host = parseHost(endpointUrl || "");
  return host === "35.222.33.58";
}

/** Playback modes that can work for a given ingest protocol + host/packager. */
export function isPlaybackModeCompatible(
  mode: PlaybackMode,
  protocol: string,
  ingestEndpointId?: string,
  endpointUrl?: string,
): boolean {
  // Legacy "auto" is no longer selectable — coerce via defaultPlaybackModeForProtocol.
  if (mode === "auto") {
    return false;
  }
  // MoQ ingest only plays through Playa — no HLS / WHEP fallbacks.
  if (protocol === "moq") {
    return mode === "moq";
  }
  if (mode === "moq") {
    return false;
  }
  // MediaMTX remuxes WHIP to the same HLS/DASH/WHEP origins as SRT/RTMP.
  // WHEP stays the default player; LL-HLS is a real second path (and the only
  // one that works in headless Chrome).
  if (protocol === "webrtc") {
    if (ingestEndpointId && isMediaMtxManaged(ingestEndpointId)) {
      return (
        mode === "whep" ||
        mode === "ll-hls" ||
        mode === "ll-dash" ||
        mode === "hls" ||
        mode === "mpegts"
      );
    }
    return mode === "whep";
  }

  const ingest = ingestEndpointId ?? "";
  const mediamtx = isMediaMtxManaged(ingest);
  const zixi = isZixiManagedIngest(ingest) || looksLikeZixiPublish(endpointUrl);

  // MediaMTX origin: native LL-HLS, LL-DASH sidecar, HLS, WHEP, and MPEG-TS remux.
  if (mediamtx) {
    return (
      mode === "ll-hls" ||
      mode === "ll-dash" ||
      mode === "hls" ||
      mode === "whep" ||
      mode === "mpegts"
    );
  }

  // Zixi: Central Broadcaster has Fast HLS + HTTP-TS. East/Linode are Edge
  // Compute — playback.m3u8 404s even while SRT is live; HTTP-TS is the origin.
  // Custom URLs on those IPs (or any :10080 Zixi listener) follow the same gate.
  // - DASH per-input MPD is not served (player would silently fall back to HLS).
  // - WHEP is a MediaMTX endpoint shape, not available on Zixi :7777/:4444.
  // - Zixi WebRTC UI cannot be iframed (frame-ancestors 'self').
  // - ``SRT Test EC`` 404s on :7777.
  if (zixi) {
    if (zixiOriginHasFastHls(ingest, endpointUrl)) {
      return mode === "hls" || mode === "mpegts";
    }
    return mode === "mpegts";
  }

  // Custom / unknown host: browser-safe modes only (no packager-specific LL presets).
  // WHEP requires the user to paste a real WHEP URL.
  if (protocol === "srt" || protocol === "rtmp" || protocol === "hls" || protocol === "dash") {
    return mode === "hls" || mode === "mpegts" || mode === "whep";
  }
  return false;
}

/** Concrete default player for a protocol + ingest host (no "auto" sentinel). */
export function defaultPlaybackModeForProtocol(
  protocol: string,
  ingestEndpointId?: string,
  endpointUrl?: string,
): PlaybackMode {
  if (protocol === "moq") {
    return "moq";
  }
  if (protocol === "webrtc") {
    return "whep";
  }
  if (protocol === "hls") {
    return "mpegts";
  }
  const ingest = ingestEndpointId ?? "";
  if (isMediaMtxManaged(ingest)) {
    return "ll-hls";
  }
  // Central Zixi SRT: Fast HLS on ``SRT Test``. East/Linode (and those IPs):
  // HTTP-TS ``SRT Test.ts``. Zixi RTMP stays HTTP-TS ``benchmark.ts``.
  if (isZixiManagedIngest(ingest) || looksLikeZixiPublish(endpointUrl)) {
    if (!zixiOriginHasFastHls(ingest, endpointUrl)) {
      return "mpegts";
    }
    return protocol === "rtmp" ? "mpegts" : "hls";
  }
  // Custom / retired DASH ingest still plays as browser HLS when a packager exists.
  if (protocol === "dash") {
    return "hls";
  }
  return "hls";
}

/** Concrete player for this protocol + host; never returns an incompatible mode. */
export function resolvedPlaybackMode(
  mode: PlaybackMode | undefined,
  protocol: string,
  ingestEndpointId?: string,
  endpointUrl?: string,
): PlaybackMode {
  if (mode && isPlaybackModeCompatible(mode, protocol, ingestEndpointId, endpointUrl)) {
    return mode;
  }
  const fallback = defaultPlaybackModeForProtocol(protocol, ingestEndpointId, endpointUrl);
  if (isPlaybackModeCompatible(fallback, protocol, ingestEndpointId, endpointUrl)) {
    return fallback;
  }
  const first = PLAYBACK_MODE_OPTIONS.find((item) =>
    isPlaybackModeCompatible(item.id, protocol, ingestEndpointId, endpointUrl),
  );
  return first?.id ?? "hls";
}

/** Why a listed player is shown greyed-out instead of hidden. */
export function playbackModeBlockedReason(
  _mode: PlaybackMode,
  _protocol: string,
  _ingestEndpointId?: string,
): string | undefined {
  return undefined;
}

/** Compatible players only — unsupported modes are omitted, not greyed out. */
export function playbackModesForSelection(
  protocol: string,
  ingestEndpointId?: string,
  endpointUrl?: string,
): typeof PLAYBACK_MODE_OPTIONS {
  return PLAYBACK_MODE_OPTIONS.filter((item) =>
    isPlaybackModeCompatible(item.id, protocol, ingestEndpointId, endpointUrl),
  );
}

/** Option / breadcrumb label; marks the host's default player as recommended. */
export function playbackModeLabelForSelection(
  mode: PlaybackMode,
  protocol: string,
  ingestEndpointId?: string,
  endpointUrl?: string,
): string {
  const base =
    mode === "mpegts" && ingestEndpointId && isMediaMtxManaged(ingestEndpointId)
      ? "MPEG-TS (remux from HLS)"
      : (PLAYBACK_MODE_OPTIONS.find((item) => item.id === mode)?.label ??
        (mode === "moq" ? "MoQ Playback (Playa)" : mode));
  const blocked = playbackModeBlockedReason(mode, protocol, ingestEndpointId);
  if (blocked) {
    return `${base} — unavailable with Zixi SRT`;
  }
  if (mode === defaultPlaybackModeForProtocol(protocol, ingestEndpointId, endpointUrl)) {
    return base.includes("(recommended)") ? base : `${base} (recommended)`;
  }
  return base;
}

/** Map a resolved playback target back to a concrete mode option (for Auto copy). */
export function resolvedPlaybackModeOption(target: {
  engine: string;
  label: string;
  note?: string;
}): (typeof PLAYBACK_MODE_OPTIONS)[number] | undefined {
  if (target.note === "lowLatencyMode" || target.label.includes("LL-HLS")) {
    return PLAYBACK_MODE_OPTIONS.find((item) => item.id === "ll-hls");
  }
  if (target.note === "lowLatencyDash" || target.label.includes("LL-DASH")) {
    return PLAYBACK_MODE_OPTIONS.find((item) => item.id === "ll-dash");
  }
  if (target.engine === "hls") {
    return PLAYBACK_MODE_OPTIONS.find((item) => item.id === "hls");
  }
  if (target.engine === "dash") {
    return PLAYBACK_MODE_OPTIONS.find((item) => item.id === "dash");
  }
  if (target.engine === "whep") {
    return PLAYBACK_MODE_OPTIONS.find((item) => item.id === "whep");
  }
  if (target.engine === "moq") {
    return PLAYBACK_MODE_OPTIONS.find((item) => item.id === "moq");
  }
  if (target.engine === "mpegts") {
    return PLAYBACK_MODE_OPTIONS.find((item) => item.id === "mpegts");
  }
  return PLAYBACK_MODE_OPTIONS.find((item) => item.label === target.label);
}

/** Label + description shown under the Video player select. */
export function playbackSelectionCopy(
  mode: PlaybackMode,
  target: { engine: string; label: string; note?: string },
  protocol: string,
  ingestEndpointId?: string,
  endpointUrl?: string,
): { label: string; description: string } {
  if (protocol === "moq" || mode === "moq") {
    return {
      label: playbackModeLabelForSelection("moq", protocol, ingestEndpointId, endpointUrl),
      description: "MoQ ingest plays only through MoQ Playback (Playa).",
    };
  }
  const resolvedMode =
    mode === "auto"
      ? defaultPlaybackModeForProtocol(protocol, ingestEndpointId, endpointUrl)
      : mode;
  const option = PLAYBACK_MODE_OPTIONS.find((item) => item.id === resolvedMode);
  return {
    label: playbackModeLabelForSelection(resolvedMode, protocol, ingestEndpointId, endpointUrl),
    description: option?.hint || target.note || "",
  };
}

export function isMediaMtxManaged(ingestEndpointId: string): boolean {
  return ingestRole(ingestEndpointId) === "mediamtx";
}

export function managedEndpointUrlLabel(protocol: string): string {
  if (protocol === "moq") return "Publish (MoQ)";
  if (protocol === "srt") return "Publish (SRT)";
  if (protocol === "rtmp") return "Publish (RTMP)";
  if (protocol === "hls") return "Publish (HLS)";
  if (protocol === "dash") return "Publish (DASH)";
  if (protocol === "webrtc") return "Publish (WebRTC / WHIP)";
  return "Publish URL";
}

function publishSchemeLabel(protocol: string, url: string): string {
  const value = url.trim().toLowerCase();
  if (value.startsWith("srt://")) return "SRT";
  if (value.startsWith("rtmp://")) return "RTMP";
  if (value.includes("/whip") || value.startsWith("whip://")) return "WebRTC / WHIP";
  if (value.includes("moq-relay") || protocol === "moq") return "MoQ";
  return protocol.toUpperCase();
}

function playEngineLabel(engine: string, label: string): string {
  if (engine === "whep") return "WebRTC / WHEP";
  if (engine === "moq") return "MoQ";
  if (engine === "mpegts") return "MPEG-TS";
  if (engine === "hls") return label.includes("LL-HLS") ? "LL-HLS" : "HLS";
  if (engine === "dash") return label.includes("LL-DASH") ? "LL-DASH" : "DASH";
  return label;
}

/** Publish vs play URLs for Advanced — never label a WHEP player with an SRT URL. */
export function advancedUrlRows(options: {
  protocol: string;
  endpointUrl: string;
  ingestEndpointId: string;
  playbackMode?: PlaybackMode;
  whepPlaybackUrl?: string;
  moqRelayUrl?: string;
  moqFingerprintUrl?: string;
  moqNamespace?: string;
}): Array<{ label: string; url: string }> {
  const publishUrl = options.endpointUrl.trim();
  const target = resolvePlaybackTarget(options);
  const rows: Array<{ label: string; url: string }> = [];
  if (publishUrl) {
    const scheme = publishSchemeLabel(options.protocol, publishUrl);
    const mismatch =
      options.protocol === "webrtc" && scheme === "SRT"
        ? " — this is not a WebRTC URL"
        : options.protocol === "srt" && scheme === "WebRTC / WHIP"
          ? " — this is not an SRT URL"
          : "";
    rows.push({
      label: `Publish (${scheme})${mismatch}`,
      url: publishUrl,
    });
  }
  if (target.url && target.url !== publishUrl) {
    rows.push({
      label: `Play (${playEngineLabel(target.engine, target.label)})`,
      url: target.url,
    });
  }
  return rows;
}

function parseHost(endpointUrl: string): string | null {
  if (!endpointUrl.trim()) {
    return null;
  }
  try {
    if (endpointUrl.startsWith("srt://") || endpointUrl.startsWith("rtmp://")) {
      const withoutScheme = endpointUrl.split("://")[1] ?? "";
      const hostPart = withoutScheme.split(/[/?]/)[0] ?? "";
      return hostPart.split(":")[0] || null;
    }
    return new URL(endpointUrl).hostname || null;
  } catch {
    return null;
  }
}

function publishPort(endpointUrl: string): string | null {
  if (!endpointUrl.startsWith("srt://") && !endpointUrl.startsWith("rtmp://")) {
    return null;
  }
  const hostPart = (endpointUrl.split("://")[1] ?? "").split(/[/?]/)[0] ?? "";
  const port = hostPart.split(":")[1];
  if (port) {
    return port;
  }
  return endpointUrl.startsWith("rtmp://") ? "1935" : null;
}

/** Custom URL or missing ingest id — Zixi SRT is :10080; MTX SRT is :8890. */
export function looksLikeZixiPublish(endpointUrl?: string): boolean {
  const url = (endpointUrl || "").trim();
  if (!url) {
    return false;
  }
  const host = parseHost(url);
  if (host && KNOWN_ZIXI_HOSTS.has(host)) {
    return true;
  }
  if (url.startsWith("srt://") && publishPort(url) === ZIXI_SRT_PORT) {
    return true;
  }
  return url.startsWith("rtmp://") && /:1935\/live\//.test(url);
}

function zixiSrtPlayStreamId(raw: string): string {
  const id = raw.trim();
  if (!id || id === GCP_ZIXI_SRT_EC_STREAM_ID || id.endsWith(" EC")) {
    return GCP_ZIXI_SRT_STREAM_ID;
  }
  return id;
}

function parseStreamId(
  endpointUrl: string,
  protocol: string,
  ingestEndpointId?: string,
  zixiStreamId?: string,
  zixiPlaybackStreamId?: string,
): string {
  const zixiPublish =
    isZixiManagedIngest(ingestEndpointId ?? "") || looksLikeZixiPublish(endpointUrl);
  if (protocol === "srt" && zixiPublish) {
    return zixiSrtPlayStreamId(
      zixiPlaybackStreamId || zixiStreamId || GCP_ZIXI_SRT_STREAM_ID,
    );
  }
  if (protocol === "srt" && zixiStreamId?.trim()) {
    return zixiStreamId.trim();
  }
  if (!endpointUrl.trim()) {
    return DEFAULT_STREAM_ID;
  }
  try {
    if (protocol === "rtmp") {
      const parts = endpointUrl.split("/").filter(Boolean);
      return parts[parts.length - 1] || DEFAULT_STREAM_ID;
    }
    if (protocol === "hls" || protocol === "dash" || protocol === "http") {
      const url = new URL(endpointUrl);
      const parts = url.pathname.split("/").filter(Boolean);
      const candidate = parts[0] ?? DEFAULT_STREAM_ID;
      return candidate.replace(/\.(m3u8|mpd)$/i, "") || DEFAULT_STREAM_ID;
    }
    if (protocol === "srt") {
      const match = endpointUrl.match(/streamid=([^&]+)/i);
      if (match?.[1]) {
        try {
          const decoded = decodeURIComponent(match[1]);
          if (decoded.startsWith("publish:")) {
            return decoded.slice("publish:".length) || MEDIAMTX_PATH;
          }
          return decoded.split("/").pop() || DEFAULT_STREAM_ID;
        } catch {
          return match[1].split("/").pop() || DEFAULT_STREAM_ID;
        }
      }
      if (ingestEndpointId && isMediaMtxManaged(ingestEndpointId)) {
        return MEDIAMTX_PATH;
      }
      if (ingestEndpointId && isZixiManagedIngest(ingestEndpointId)) {
        return GCP_ZIXI_SRT_STREAM_ID;
      }
    }
    if (protocol === "webrtc" && ingestEndpointId && isMediaMtxManaged(ingestEndpointId)) {
      try {
        const url = new URL(endpointUrl);
        const parts = url.pathname.split("/").filter(Boolean);
        if (parts.length > 0 && parts[0] !== "whip" && parts[0] !== "whep") {
          return parts[0];
        }
      } catch {
        /* standing MediaMTX path */
      }
      return MEDIAMTX_PATH;
    }
    if (protocol === "moq") {
      try {
        const url = new URL(endpointUrl);
        return url.searchParams.get("namespace") || DEFAULT_MOQ_NAMESPACE;
      } catch {
        return DEFAULT_MOQ_NAMESPACE;
      }
    }
  } catch {
    return DEFAULT_STREAM_ID;
  }
  return DEFAULT_STREAM_ID;
}

function isZixiManagedHost(
  host: string | null,
  ingestEndpointId: string,
  endpointUrl?: string,
): boolean {
  if (isZixiManagedIngest(ingestEndpointId) || looksLikeZixiPublish(endpointUrl)) {
    return true;
  }
  return Boolean(host && KNOWN_ZIXI_HOSTS.has(host));
}

export function relayBaseUrl(endpointUrl: string): string {
  try {
    const url = new URL(endpointUrl);
    return `${url.protocol}//${url.host}`;
  } catch {
    return endpointUrl.replace(/\/moq-relay\/?$/, "");
  }
}

export function relayWebTransportUrl(endpointUrl: string): string {
  try {
    const url = new URL(endpointUrl.trim());
    const path =
      url.pathname && url.pathname !== "/" ? url.pathname.replace(/\/$/, "") : "/moq-relay";
    return `${url.protocol}//${url.host}${path}`;
  } catch {
    const trimmed = endpointUrl.trim().replace(/\/$/, "");
    return trimmed.includes("/moq-relay") ? trimmed : `${trimmed}/moq-relay`;
  }
}

export function moqDefaultsFromPublishUrl(publishUrl: string): {
  relayUrl: string;
  webTransportUrl: string;
  namespace: string;
  fingerprintUrl: string;
} {
  const relayUrl = relayBaseUrl(publishUrl);
  const webTransportUrl = relayWebTransportUrl(publishUrl);
  return {
    relayUrl,
    webTransportUrl,
    namespace: DEFAULT_MOQ_NAMESPACE,
    fingerprintUrl: proxiedMoqFingerprintUrl(webTransportUrl),
  };
}

export function proxiedMoqFingerprintUrl(relayUrl: string): string {
  return `/api/moq/fingerprint?relay=${encodeURIComponent(relayUrl)}`;
}

export function isManagedMoqRelay(ingestEndpointId: string): boolean {
  return ingestEndpointId.includes("_moq_relay");
}

function zixiHlsUrl(host: string, streamId: string, dvr: boolean): string {
  const url = `http://${host}:${ZIXI_HTTP_PORT}/playback.m3u8?stream=${encodeURIComponent(streamId)}`;
  return dvr ? `${url}&dvr` : url;
}

function zixiMpegTsUrl(host: string, streamId: string): string {
  return `http://${host}:${ZIXI_HTTP_PORT}/${encodeURIComponent(streamId)}.ts`;
}

function zixiWebRtcEmbedUrl(host: string, streamId: string): string {
  return `http://${host}:${ZIXI_UI_PORT}/webrtc.html?stream=${encodeURIComponent(streamId)}`;
}

/** Browser-facing MediaMTX host.
 *  Cloud publish URLs rewritten to 127.0.0.1 still play from the public IP.
 *  Local test ingest ids stay on this Mac. */
function mediaMtxPublicHost(host: string | null | undefined, ingestEndpointId = ""): string {
  const h = (host || "").trim();
  const localStack = ingestEndpointId.startsWith("local_") && ingestEndpointId.endsWith("_mediamtx");
  if (localStack) {
    if (!h || h === "localhost" || h === "::1") {
      return "127.0.0.1";
    }
    return h;
  }
  if (!h || h === "127.0.0.1" || h === "localhost" || h === "::1") {
    return "34.9.217.178";
  }
  return h;
}

function mediaMtxHlsUrl(host: string, path: string, ingestEndpointId = ""): string {
  const clean = (path || MEDIAMTX_PATH).replace(/^\/+|\/+$/g, "") || MEDIAMTX_PATH;
  return `http://${mediaMtxPublicHost(host, ingestEndpointId)}:${MEDIAMTX_HLS_PORT}/${encodeURIComponent(clean)}/index.m3u8`;
}

function mediaMtxWhepUrl(host: string, path: string, ingestEndpointId = ""): string {
  const clean = (path || MEDIAMTX_PATH).replace(/^\/+|\/+$/g, "") || MEDIAMTX_PATH;
  return `http://${mediaMtxPublicHost(host, ingestEndpointId)}:${MEDIAMTX_WEBRTC_PORT}/${encodeURIComponent(clean)}/whep`;
}

function mediaMtxLlDashUrl(host: string, path: string, ingestEndpointId = ""): string {
  const clean = (path || MEDIAMTX_PATH).replace(/^\/+|\/+$/g, "") || MEDIAMTX_PATH;
  return `http://${mediaMtxPublicHost(host, ingestEndpointId)}:${MEDIAMTX_LLDASH_PORT}/${encodeURIComponent(clean)}/manifest.mpd`;
}

export function defaultWhepPlaybackUrl(host: string, streamId: string): string {
  // Prefer MediaMTX WHEP shape; custom gateways can still override in the UI.
  return mediaMtxWhepUrl(host, streamId);
}

function engineForMode(
  mode: PlaybackMode,
  protocol: string,
  hasWhepUrl: boolean,
  hasMoqRelay: boolean,
  mediamtx: boolean,
): PlaybackEngine {
  if (mode === "ll-hls" || mode === "hls") return "hls";
  if (mode === "ll-dash" || mode === "dash") return "dash";
  if (mode === "whep") return hasWhepUrl || mediamtx ? "whep" : "unsupported";
  if (mode === "moq") return hasMoqRelay ? "moq" : "unsupported";
  // Legacy Zixi iframe modes — Broadcaster sends frame-ancestors 'self', so they
  // cannot play inside this app. Prefer HLS / MPEG-TS / WHEP instead.
  if (mode === "webrtc" || mode === "zixi-embed") return "unsupported";
  if (mode === "mpegts") return "mpegts";
  if (protocol === "moq") return hasMoqRelay ? "moq" : "unsupported";
  if (mediamtx) return "hls";
  if (protocol === "srt" && hasWhepUrl) return "whep";
  if (protocol === "srt") return "hls";
  // Zixi TS-over-HTTP push has no Fast HLS/DASH manifest for this input — MPEG-TS
  // is the only playable option.
  if (protocol === "hls") return "mpegts";
  // Zixi per-input DASH MPD needs an adaptive group we don't have — route through
  // the "dash" engine so Auto gets the same Fast HLS fallback (with a clear label)
  // that explicit DASH mode uses, instead of a raw, unlabeled MPEG-TS attempt.
  if (protocol === "dash") return "dash";
  if (protocol === "webrtc") return mediamtx ? "whep" : "unsupported";
  return "hls";
}

export function resolvePlaybackTarget(options: {
  protocol: string;
  endpointUrl: string;
  ingestEndpointId: string;
  playbackMode?: PlaybackMode;
  playbackDvr?: boolean;
  whepPlaybackUrl?: string;
  moqRelayUrl?: string;
  moqFingerprintUrl?: string;
  moqNamespace?: string;
  zixiStreamId?: string;
  zixiPlaybackStreamId?: string;
}): PlaybackTarget {
  const mode =
    options.playbackMode && options.playbackMode !== "auto"
      ? options.playbackMode
      : defaultPlaybackModeForProtocol(
          options.protocol,
          options.ingestEndpointId,
          options.endpointUrl,
        );
  const dvr = options.playbackDvr ?? false;
  const host = parseHost(options.endpointUrl);
  const streamId = parseStreamId(
    options.endpointUrl,
    options.protocol,
    options.ingestEndpointId,
    options.zixiStreamId,
    options.zixiPlaybackStreamId,
  );
  const zixiManaged = isZixiManagedHost(host, options.ingestEndpointId, options.endpointUrl);
  const mediamtx = isMediaMtxManaged(options.ingestEndpointId);
  const resolvedHost = host ?? (mediamtx ? "34.9.217.178" : "35.222.33.58");
  const moqNamespace = options.moqNamespace?.trim() || streamId || DEFAULT_MOQ_NAMESPACE;
  const pathId = streamId || MEDIAMTX_PATH;

  // Only invent a WHEP URL for MediaMTX. On Zixi/custom, require an explicit URL
  // so we never point :8889 WHEP at a Broadcaster host.
  const whepUrl =
    options.whepPlaybackUrl?.trim() ||
    (mediamtx ? mediaMtxWhepUrl(resolvedHost, pathId, options.ingestEndpointId) : "");
  const moqRelayFromField = options.moqRelayUrl?.trim() || "";
  const moqRelayFromEndpoint =
    options.protocol === "moq" && options.endpointUrl.trim()
      ? relayBaseUrl(options.endpointUrl.trim())
      : "";
  const moqRelayUrl = moqRelayFromField || moqRelayFromEndpoint;
  const hasWhepUrl = Boolean(whepUrl);
  const hasMoqRelay = Boolean(moqRelayUrl && (options.protocol === "moq" || mode === "moq"));

  const engine = engineForMode(mode, options.protocol, hasWhepUrl, hasMoqRelay, mediamtx);

  if (engine === "whep") {
    return {
      engine: "whep",
      url: whepUrl,
      label: "WebRTC (WHEP)",
      streamId: pathId,
      host: resolvedHost,
    };
  }

  if (engine === "moq") {
    const fingerprint = options.moqFingerprintUrl?.trim();
    const webTransportUrl = moqRelayUrl.includes("/moq-relay")
      ? moqRelayUrl
      : relayWebTransportUrl(moqRelayUrl);
    return {
      engine: "moq",
      url: webTransportUrl,
      label: "MoQ Playback (Playa)",
      moqNamespace,
      moqFingerprintUrl: fingerprint || proxiedMoqFingerprintUrl(webTransportUrl),
      streamId: moqNamespace,
    };
  }

  if (mode === "whep" && !hasWhepUrl) {
    return {
      engine: "unsupported",
      url: "",
      label: "WHEP",
      note: "Set a WHEP channel URL (e.g. http://host:8889/benchmark/whep) in playback settings.",
    };
  }

  if ((mode === "moq" || options.protocol === "moq") && !hasMoqRelay) {
    return {
      engine: "unsupported",
      url: "",
      label: "MoQ Playback (Playa)",
      note: "Set a MoQ relay URL (e.g. https://relay:4443) in playback settings.",
    };
  }

  if (!host && !zixiManaged && !mediamtx && engine !== "unsupported") {
    return {
      engine: "unsupported",
      url: "",
      label: options.protocol.toUpperCase(),
      note: "Enter an endpoint URL to resolve a playback manifest.",
    };
  }

  if (mode === "webrtc" || mode === "zixi-embed") {
    return {
      engine: "unsupported",
      url: zixiWebRtcEmbedUrl(resolvedHost, streamId),
      label: "Zixi WebRTC",
      note:
        "Zixi's WebRTC player UI cannot be embedded here (X-Frame-Options / CSP frame-ancestors). "
        + "Open it from the Zixi Broadcaster UI in a new tab, or use HLS / MPEG-TS for in-app playback.",
      streamId,
      host: resolvedHost,
    };
  }

  if (engine === "mpegts") {
    if (mediamtx) {
      const hlsUrl = mediaMtxHlsUrl(resolvedHost, pathId, options.ingestEndpointId);
      return {
        engine: "mpegts",
        url: mediaMtxMpegTsRemuxUrl(hlsUrl),
        label: "MPEG-TS (MediaMTX remux)",
        streamId: pathId,
        host: mediaMtxPublicHost(resolvedHost, options.ingestEndpointId),
      };
    }
    return {
      engine: "mpegts",
      url: zixiMpegTsUrl(resolvedHost, streamId),
      label: "MPEG-TS",
      streamId,
      host: resolvedHost,
    };
  }

  if (engine === "dash") {
    const useLlDash = mediamtx || (mode === "ll-dash" && !zixiManaged);
    if (useLlDash) {
      return {
        engine: "dash",
        url: mediaMtxLlDashUrl(resolvedHost, pathId, options.ingestEndpointId),
        label: "LL-DASH (dash.js)",
        streamId: pathId,
        host: mediaMtxPublicHost(resolvedHost, options.ingestEndpointId),
        note: "lowLatencyDash",
      };
    }
    // Zixi per-input MPD is not served without an adaptive group. Fall back to
    // Fast HLS so "DASH" still shows video instead of a silent blank player.
    return {
      engine: "hls",
      url: zixiHlsUrl(resolvedHost, streamId, dvr),
      label: dvr ? "HLS (hls.js · DASH unavailable · DVR)" : "HLS (hls.js · DASH MPD unavailable)",
      streamId,
      host: resolvedHost,
      note: "zixiDashFallbackHls",
    };
  }

  if (engine === "hls") {
    // Apple-style LL-HLS only from MediaMTX. Zixi Fast HLS stays on the Zixi URLs.
    const useMediaMtxHls = mediamtx || (mode === "ll-hls" && !zixiManaged);
    return {
      engine: "hls",
      url: useMediaMtxHls
        ? mediaMtxHlsUrl(resolvedHost, pathId, options.ingestEndpointId)
        : zixiHlsUrl(resolvedHost, streamId, dvr),
      label: useMediaMtxHls
        ? "LL-HLS (hls.js)"
        : dvr
          ? "HLS (hls.js · DVR)"
          : "HLS (hls.js)",
      streamId: useMediaMtxHls ? pathId : streamId,
      host: resolvedHost,
      note: useMediaMtxHls ? "lowLatencyMode" : undefined,
    };
  }

  return {
    engine: "unsupported",
    url: "",
    label: options.protocol.toUpperCase(),
    note: "No browser playback path is configured for this protocol.",
  };
}

export function mediaMtxMpegTsRemuxUrl(hlsUrl: string): string {
  return `/api/playback/mpegts-remux?url=${encodeURIComponent(hlsUrl)}`;
}

export function proxiedPlaybackUrl(remoteUrl: string): string {
  const trimmed = (remoteUrl || "").trim();
  if (trimmed.startsWith("/") || trimmed.startsWith("blob:")) {
    return trimmed;
  }
  return `/api/playback/fetch?url=${encodeURIComponent(trimmed)}`;
}

export function showWhepUrlField(
  mode: PlaybackMode | undefined,
  _protocol?: string,
  ingestEndpointId?: string,
): boolean {
  if (mode !== "whep") {
    return false;
  }
  // Managed MediaMTX already has a derived WHEP URL — don't let a paste override it.
  if (ingestEndpointId && isMediaMtxManaged(ingestEndpointId)) {
    return false;
  }
  return true;
}

export function showMoqUrlFields(
  mode: PlaybackMode | undefined,
  protocol: string,
  ingestEndpointId?: string,
): boolean {
  if (ingestEndpointId && isManagedMoqRelay(ingestEndpointId)) {
    return false;
  }
  return mode === "moq" || protocol === "moq";
}
