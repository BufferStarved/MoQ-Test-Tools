# Metrics reference

Every comparison run writes the **same CSV columns** at **1 Hz**. Stages group the charts; **normalized** columns (`net_*`, glass delay) share **intent** across protocols; **blank** means no honest source—not a failed run.

**Code:** `src/metrics.py` (`CSV_COLUMNS`) · `web/frontend/src/metricDefinitions.ts` (UI labels)

---

## Read this first

| You see | It means |
|---------|----------|
| Blank / “Not available with protocol X” | This leg has **no instrument** for that column |
| `0` + `*_unmeasured` lists the stage | Stage not measured; time may show as **residual** |
| `0` without unmeasured | Usually a real **measured** zero |

**Publish `protocol` ≠ `playback_engine`.** Glass metrics describe how the **player** watched the leg (e.g. SRT publish + HLS tile → HLS delay). See `playback_engine_caveat` in summary JSON.

---

## Chart stages

| Stage | Answers |
|-------|---------|
| Client / Encode | Is the publisher keeping up? (ffmpeg `-progress`, optional encoder VMAF) |
| Ingest | Is the path healthy? (`net_*`, server CPU, optional ingest VMAF) |
| Media health | Is the **mux** intact? (Zixi TR101 **or** MoQ CMAF checks—not packet loss) |
| Playback | Is the viewer OK? (browser, ~1 Hz; [matrix below](#playback-by-player-engine)) |
| Startup | Where did **join** go? (once per run; two chains below) |

---

## Cross-protocol: shared columns, different sources

Rows are **CSV families**. Cells say **what fills the column** on that protocol—not identical wire format.

| Family | SRT | RTMP | WebRTC | MoQ |
|--------|:---:|:----:|:------:|:---:|
| Encode (`fps`, `encode_lag_ms`, …) | ffmpeg | ffmpeg | ffmpeg | ffmpeg |
| `net_rtt_ms` | libsrt → Zixi/MTX → probe | Zixi/MTX → **TCP probe** | ICE (WHEP) | qlog → moqx → probe |
| `net_jitter_ms` | libsrt / Zixi / MTX | sparse | sparse | sparse |
| `net_loss_pct` | libsrt / MTX | **—** | RTP if wired | moqx QUIC Δ |
| `net_retrans_pct` | libsrt / MTX | **—** | **—** | moqx retrans Δ |
| `pkt_retrans` / `pkt_snd_loss` | libsrt | Zixi | **—** | **—** (use `quic_packets_lost`) |
| `quic_packets_lost` | — | — | — | moqx Δ |
| Media health | TR101 continuity | TR101 | — | `cmaf_*` |
| `e2e_latency_ms` (steady) | player* | player* | WHEP: **ingest→glass** | player |
| `playback_ttff_ms` | player | player | player | player |
| VMAF encoder / ingest | tee / Zixi record | same / same | often **—** / **—** | tee / relay record |

\*Usually `mpegts` or `hls` watch path—not “SRT at the glass.”

`net_retrans_pct` = one chart for SRT ARQ + MoQ relay retransmit rates. `pkt_retrans` stays SRT-native in CSV.

---

## Key columns (definition → source)

| Column | What | Source |
|--------|------|--------|
| `upload_latency_ms` | Startup: encoder ready → first publish ack | One-shot; **not** in steady `latency_*` |
| `net_send_mbps` / `net_recv_mbps` | Send / ingest rate | libsrt, byte Δ, or bitrate proxy |
| `moqx_*`, `quic_*` | Relay / QUIC | Prometheus **Δ since job start** |
| `moqx_object_ack_ms` | MoQ publish ack interval | → `latency_publish_ms` when count moves |

**Playback**

| Column | Series? | What |
|--------|---------|------|
| `playback_ttff_ms` | Join once | Attach → first frame |
| `e2e_latency_ms` | Per second | Glass delay while playing ([by engine](#playback-by-player-engine)) |
| `playback_buffer_sec` | Per second | Seconds **ahead** of playhead (0 on MoQ LOC) |
| `playback_behind_live_sec` | Per second | MoQ LOC **behind live** only—not buffer ahead |
| `playback_encode_to_glass_ms` | Per second | Playa encode→presentation; overrides `e2e` when set |
| `playback_capture_age_ms` | Diagnostic | LOC only; **never** `e2e_latency_ms` |

MoQ `e2e` needs first paint. Point gauges blank if `playback_sample_age_sec` > 3 s.

**Steady latency split** (same units as `e2e`; explains *where*, not a second clock)

| Column | Stage |
|--------|--------|
| `latency_encode_ms` … `latency_player_buffer_ms` | encode → segmentation → publish → network → packager → buffer |
| `latency_accounted_ms` | Sum allowed by `latency_e2e_scope` |
| `latency_residual_ms` / `latency_overcount_ms` | e2e minus accounted (signed) |
| `latency_unmeasured` / `latency_not_applicable` | Named gaps |

Rules: unmeasured ≠ zero; WHEP `e2e` is ingest→glass—sender encode is not summed into accounted. Audit: `scripts/qa_metric_audit.py --assert`.

---

## Startup breakdown

**Two spans, not one** — do not sum publisher and player chains (RTMP **23s → 1501 ms** TTFF traced to unmeasured packaging phases):

- **Publisher:** job start → first byte at ingest → `startup_publisher_measured_ms`
- **Player:** attach → first paint → `playback_ttff_ms` (`startup_player_measured_ms`)

```
publisher: dns → connect → handshake → publish_accept → first_idr → first_byte_ingest
player:    request → manifest → first_media → first_paint
```

**Publisher (ms)**

| Column | RTMP | SRT | WHIP | MoQ |
|--------|------|-----|------|-----|
| `startup_dns_ms` | probe | probe | probe | relay host |
| `startup_connect_ms` | TCP :1935 | *n/a* | TLS :8889 | QUIC |
| `startup_handshake_ms` | RTMP | SRT caller | ICE/DTLS | WebTransport |
| `startup_publish_accept_ms` | ingest live | same | WHIP 201 | catalog up |
| `startup_first_idr_ms` | encoder | encoder | encoder | encoder |
| `startup_first_byte_ingest_ms` | bytes in | libsrt/ingest | MTX RTP | first object |

**Player (ms)**

| Column | HLS / LL | DASH | MPEG-TS | WHEP | MoQ |
|--------|----------|------|---------|------|-----|
| `startup_player_request_ms` | manifest RT | MPD RT | TS RT | WHEP POST | WT session |
| `startup_manifest_ms` | manifest | MPD | *n/a* | SDP | catalog |
| `startup_first_media_ms` | first part | first seg | TS bytes | RTP | first object |
| `startup_first_paint_ms` | video time | same | same | frame | canvas |

Also: `startup_publisher_accounted_ms`, `startup_publisher_residual_ms`, `startup_publisher_overcount_ms`, `startup_player_accounted_ms`, `startup_player_residual_ms`, `startup_player_overcount_ms`, `startup_unmeasured`, `startup_not_applicable`.

`src/startup_budget.py` · `web/frontend/src/startupBudget.ts`

---

## Common blanks

| Column | Why empty |
|--------|-----------|
| `net_loss_pct` / `net_retrans_pct` | RTMP (no ARQ series), many HTTP legs |
| `latency_publish_ms` | Not MoQ, or no new moqx acks |
| `latency_packager_ms` | Zixi Fast HLS (no PDT), many MoQ legs |
| `ts_continuity_counter_errors` | Not Zixi TS |
| `cmaf_*` | Not MoQ fMP4 (e.g. LOC webcam) |
| `quic_*` on publisher | Default openmoq-publisher (no qlog) |
| `e2e_latency_ms` | No player, no paint, stale sample |

**Do not equate:** MoQ `e2e` vs `playback_capture_age_ms` · WebRTC e2e vs capture→glass · RTMP TCP `net_rtt` vs libsrt · MoQ `quic_packets_lost` vs SRT `pkt_snd_loss` · `encoder_send_rate_mbps` ≈ `encoded_bitrate_kbps` unless libsrt sends.

---

## Collector wiring (optional)

| Source | Enables | Setup |
|--------|---------|--------|
| **libsrt** | SRT `net_*` | `ffmpeg` → UDP → `srt-live-transmit` → SRT (else metrics may be thin) |
| **Zixi REST** | RTT, TR101 | `ZIXI_API_BASE`, `ZIXI_API_USER`, `ZIXI_API_PASSWORD` |
| **MediaMTX** | path/SRT counters | `MEDIAMTX_METRICS_URL`, `MEDIAMTX_API_URL`, `MEDIAMTX_PATH` |
| **GCP Monitoring** | relay/host CPU | `GCP_METRICS_ENABLED`, `GCP_METRICS_PROJECT`, zone + instance names |
| **VMAF** | quality scores | encoder capture + ingest recording (`openmoq-recorder` on `:14433` for MoQ ingest) |

Output: `results/upload_<timestamp>.csv` + `.summary.json`. Summary counters = **last sample**; headline `fps` = frames ÷ wall time.

---

## Playback by player engine

| Publish job | Usual engine | Native path? |
|-------------|--------------|--------------|
| MoQ | `moq` | Yes |
| WHIP | `whep` | Yes |
| SRT / RTMP | `mpegts` or `hls` | Often remux |
| HLS / DASH | `hls` / `dash` | Preset |

**Steady glass `e2e_latency_ms`**

| Engine | Formula (8 ms–120 s) |
|--------|----------------------|
| MoQ LOC | capture timestamp → now (+ stall if frozen) |
| MoQ CMAF | Playa encode→glass, else encode-timeline anchor or path-delay fallback |
| HLS LL-HLS | now − playhead PDT + packager transit + bridge |
| HLS Fast / MPEG-TS | now − encode epoch − media position + bridge |
| WHEP | encode lag + RTT/2 + jitter buffer + bridge (`ingest_to_glass`) |
| DASH LL | dash.js live latency + bridge |

| Field | LOC | CMAF | HLS | MPEG-TS | WHEP |
|-------|:---:|:----:|:---:|:-------:|:----:|
| `playback_buffer_sec` | 0 | ahead | ahead | ahead | jitter+HTML |
| `playback_behind_live_sec` | yes | — | — | — | — |
| `playback_encode_to_glass_ms` | — | yes | — | — | — |

`web/frontend/src/glassLatency.ts` · `web/frontend/src/players/*`