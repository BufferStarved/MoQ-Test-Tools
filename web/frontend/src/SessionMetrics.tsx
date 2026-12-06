import { useMemo, useState } from "react";
import { downloadCombinedCsv, downloadCombinedJsonFromSummaries } from "./combinedDownload";
import { buildComparisonVerdict } from "./comparisonVerdict";
import { playbackPolicyBanner } from "./playbackPolicy";
import {
  canOverlayTestScopes,
  resultTestScope,
  testScopeBanner,
} from "./testScope";
import { ComparisonCharts } from "./ComparisonCharts";
import { resultToSavedStream, savedStreamsToLegs } from "./chartData";
import { MetricLabel } from "./MetricLabel";
import { playbackEngineCaveat } from "./metricModel";
import { PipelineConfigDetails } from "./PipelineConfigDetails";
import { buildSessionPipelineSections, type PipelineDiagramSpec } from "./pipelineConfig";
import { ResultsErrorBoundary } from "./ResultsErrorBoundary";
import { protocolColor, protocolLabel } from "./protocolTheme";
import { isRealVmafLeg } from "./qualityVmaf";
import type { ResultSummary } from "./types";

interface SessionMetricsProps {
  streams: ResultSummary[];
  labels?: string[];
  /** When true, this is a session loaded from history (not the just-finished run). */
  fromHistory?: boolean;
}

function formatBytes(value?: number): string {
  if (value == null || value <= 0) {
    return "—";
  }
  if (value >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(2)} GB`;
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)} MB`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)} KB`;
  }
  return `${value} B`;
}

function formatMs(value?: number | null): string {
  if (value == null || !Number.isFinite(value) || value <= 0) {
    return "—";
  }
  return `${Math.round(value)} ms`;
}

function vmafWhere(computedOn?: string): string {
  if (computedOn === "local_publish_capture") return "publisher capture vs source, not after the network";
  if (computedOn === "local_recording") return "MediaMTX recording vs what this leg published";
  if (computedOn === "webrtc_qp") return "QP stand-in, not libvmaf";
  return (computedOn || "").replaceAll("_", " ");
}

function formatNum(value?: number | null, digits = 1, suffix = ""): string {
  if (value == null || !Number.isFinite(value)) {
    return "—";
  }
  return `${value.toFixed(digits)}${suffix}`;
}

function streamLabel(result: ResultSummary, index: number, labels?: string[]): string {
  if (labels?.[index]) {
    return labels[index];
  }
  if (result.summary_extra?.stream_label) {
    return result.summary_extra.stream_label;
  }
  return `Stream ${index + 1} (${protocolLabel(result.protocol)})`;
}

function healthTone(count?: number | null): "ok" | "warn" | "na" {
  if (count == null) {
    return "na";
  }
  return count > 0 ? "warn" : "ok";
}

function ScoreCell({
  metricKey,
  label,
  value,
  tone = "na",
}: {
  metricKey: string;
  label: string;
  value: string;
  tone?: "ok" | "warn" | "na";
}) {
  return (
    <div className={`score-cell tone-${tone}`}>
      <MetricLabel metricKey={metricKey} label={label} />
      <strong>{value}</strong>
    </div>
  );
}

export function SessionMetrics({ streams, labels, fromHistory = false }: SessionMetricsProps) {
  const [outputTab, setOutputTab] = useState<"all" | number>("all");
  const displayIndex = typeof outputTab === "number" ? outputTab : -1;
  const displayStreams =
    displayIndex >= 0 && streams[displayIndex] ? [streams[displayIndex]] : streams;
  const displayLabels =
    displayIndex >= 0
      ? [streamLabel(streams[displayIndex], displayIndex, labels)]
      : streams.map((result, index) => streamLabel(result, index, labels));

  const chartLegs = useMemo(() => {
    const saved = displayStreams.map((result, index) => {
      const stream = resultToSavedStream(result, displayIndex >= 0 ? displayIndex : index);
      return {
        ...stream,
        label: displayLabels[index],
      };
    });
    return savedStreamsToLegs(saved).map((leg, index) => ({
      ...leg,
      qualityAnalysisRequested:
        isRealVmafLeg(displayStreams[index]?.quality?.encoder) ||
        isRealVmafLeg(displayStreams[index]?.quality?.ingest),
    }));
  }, [displayIndex, displayLabels, displayStreams]);

  const verdict = useMemo(() => buildComparisonVerdict(streams, labels), [streams, labels]);
  const [allowScopeConvert, setAllowScopeConvert] = useState(false);
  const testScopesCompatible = useMemo(
    () => canOverlayTestScopes(streams.map((result) => resultTestScope(result))),
    [streams],
  );
  const testScopeBannerText = useMemo(() => {
    const scope = streams.map((result) => resultTestScope(result))[0];
    return scope ? testScopeBanner(scope) : null;
  }, [streams]);
  const playbackPolicyBannerText = useMemo(() => {
    if (!testScopesCompatible && !allowScopeConvert) {
      return null;
    }
    if (streams.some((result) => resultTestScope(result) === "upload")) {
      return null;
    }
    const policy =
      streams.find((result) => result.summary_extra?.playback_policy)?.summary_extra?.playback_policy ||
      streams.find((result) => result.rows?.[0]?.playback_policy)?.rows?.[0]?.playback_policy;
    if (!policy) {
      return null;
    }
    return playbackPolicyBanner(policy);
  }, [allowScopeConvert, streams, testScopesCompatible]);
  const pipelineSections = useMemo(
    () => buildSessionPipelineSections(displayIndex >= 0 ? [streams[displayIndex]] : streams),
    [displayIndex, streams],
  );
  const pipelineDiagram = useMemo((): PipelineDiagramSpec | null => {
    if (streams.length === 0) {
      return null;
    }
    const extra = streams[0].summary_extra;
    return {
      sourceTitle: fromHistory ? "Saved session" : "This comparison",
      sourceDetail: `${streams.length} output${streams.length === 1 ? "" : "s"} · same encode`,
      encodeTitle: extra?.encode_ladder_label || extra?.encode_ladder || "Shared encoder",
      encodeDetail:
        extra?.target_latency_ms != null
          ? `HLS/SRT ${extra.target_latency_ms} ms · MoQ uses its own budget`
          : "Shared encode profile",
      streams: streams.map((result, index) => {
        const proto = (result.protocol || "").toLowerCase();
        return {
        id: result.filename,
        label: `Output ${index + 1}`,
        protocol: proto || "unknown",
        publish: proto === "moq" ? "MoQ" : protocolLabel(result.protocol),
        ingest: streamLabel(result, index, labels),
        packager:
          proto === "moq"
            ? "Objects"
            : proto === "webrtc"
              ? "Direct WHEP"
              : result.summary_extra?.hls_segment_sec
                ? `HLS ${result.summary_extra.hls_segment_sec}s`
                : "Packager",
        // Report the engine that actually produced the playback columns. A
        // WHIP leg played over the LL-HLS remux must not label itself "WHEP" —
        // that is what made job c49d2ef4's HLS numbers read as WebRTC.
        player:
          result.summary_extra?.playback_engine ||
          (proto === "moq" ? "MoQ" : proto === "webrtc" ? "WHEP" : "HLS"),
        accentColor: protocolColor(result.protocol),
        };
      }),
    };
  }, [fromHistory, labels, streams]);

  if (streams.length === 0) {
    return (
      <div className="results-empty">
        <p className="muted">
          No charts for this page yet. If a comparison just finished, wait a
          moment or pick a past session above. A failed webcam run writes no
          CSV — stay on Benchmark to read the job error.
        </p>
      </div>
    );
  }

  const title = fromHistory
    ? `Selected session · ${streams.length} streams`
    : `Latest comparison · ${streams.length} streams`;

  // Rendered above the verdict on purpose: the verdict is precisely where a
  // remuxed leg gets ranked as if it were its published protocol.
  const engineCaveats = streams
    .map((result, index) => ({
      label: streamLabel(result, index, labels),
      caveat:
        result.summary_extra?.playback_engine_caveat ||
        playbackEngineCaveat(result.protocol, result.summary_extra?.playback_engine),
    }))
    .filter((entry) => entry.caveat);

  return (
    <div className="session-metrics">
      {engineCaveats.length > 0 && (
        <div className="results-caveat">
          <span className="decision-board-kicker">Comparison caveat</span>
          {engineCaveats.map((entry) => (
            <p key={entry.label} className="results-caveat-line">
              <strong>{entry.label}:</strong> {entry.caveat}
            </p>
          ))}
        </div>
      )}

      {verdict && (
        <div className="results-verdict">
          <span className="decision-board-kicker">Verdict</span>
          <p className="results-verdict-headline">{verdict.headline}</p>
          {verdict.paintLines.length > 0 ? (
            <ul className="results-paint-strip">
              {verdict.paintLines.map((line) => (
                <li key={line.label}>
                  <strong>{line.label}</strong>
                  {line.painted
                    ? ` painted · ${line.frames} frames`
                    : " no video"}
                  {line.vmaf ? ` · ${line.vmaf}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="decision-board-highlights">
            {verdict.highlights.map((item) => (
              <div
                key={item.label}
                className="decision-highlight"
                style={{ "--chip-color": protocolColor(item.protocol) } as never}
              >
                <span className="decision-highlight-label">{item.label}</span>
                <strong>{item.winner}</strong>
                <span className="decision-highlight-value">{item.value}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {testScopeBannerText && (
        <div className="results-caveat">
          <span className="decision-board-kicker">Test scope</span>
          <p className="results-caveat-line">{testScopeBannerText}</p>
        </div>
      )}

      {playbackPolicyBannerText && (
        <div className="results-caveat">
          <span className="decision-board-kicker">Playback policy</span>
          <p className="results-caveat-line">{playbackPolicyBannerText}</p>
        </div>
      )}

      {!testScopesCompatible && (
        <div className="results-caveat">
          <span className="decision-board-kicker">Cannot overlay</span>
          <p className="results-caveat-line">
            These sessions measured different things (upload-only vs capture-to-glass).
            Comparison charts stay hidden until you convert explicitly.
          </p>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={allowScopeConvert}
              onChange={(event) => setAllowScopeConvert(event.target.checked)}
            />
            <span>Convert and compare anyway</span>
          </label>
        </div>
      )}

      {testScopesCompatible || allowScopeConvert ? (
      <>

      <div className="session-metrics-header">
        <div>
          <h3>{title}</h3>
        </div>
        <div className="download-actions">
          <button
            type="button"
            className="csv-download"
            onClick={() =>
              void downloadCombinedCsv(
                streams.map((result, index) => ({
                  label: streamLabel(result, index, labels),
                  filename: result.filename,
                  protocol: result.protocol,
                  endpoint: result.endpoint,
                  paint: Number(
                    result.averages?.playback_frames_rendered ??
                      result.rows?.[result.rows.length - 1]?.playback_frames_rendered ??
                      0,
                  ),
                })),
                "comparison.csv",
              )
            }
          >
            Download CSV
          </button>
          <button
            type="button"
            className="csv-download"
            onClick={() =>
              downloadCombinedJsonFromSummaries(
                streams.map((result, index) => ({
                  label: streamLabel(result, index, labels),
                  summary: result as unknown as Record<string, unknown>,
                })),
                "comparison.json",
              )
            }
          >
            Download JSON
          </button>
        </div>
      </div>

      {streams.length > 1 && (
        <div className="results-output-tabs" role="tablist" aria-label="Comparison outputs">
          <button
            type="button"
            role="tab"
            aria-selected={outputTab === "all"}
            className={outputTab === "all" ? "active" : ""}
            onClick={() => setOutputTab("all")}
          >
            Comparison
          </button>
          {streams.map((result, index) => (
            <button
              key={result.filename}
              type="button"
              role="tab"
              aria-selected={outputTab === index}
              className={outputTab === index ? "active" : ""}
              onClick={() => setOutputTab(index)}
            >
              {streamLabel(result, index, labels)}
            </button>
          ))}
        </div>
      )}

      {pipelineSections.length > 0 && (
        <PipelineConfigDetails
          sections={pipelineSections}
          diagram={pipelineDiagram}
          buttonLabel="Session pipeline config"
          className="session-pipeline-config"
        />
      )}

      {chartLegs.length > 0 && (
        <section className="scorecard-section session-charts-section">
          <ResultsErrorBoundary label="charts">
            <ComparisonCharts legs={chartLegs} minLegs={1} />
          </ResultsErrorBoundary>
        </section>
      )}

      <section className="scorecard-section">
        <h4>Latency & join</h4>
        <div className="scorecard-grid" style={{ gridTemplateColumns: `repeat(${displayStreams.length}, minmax(0, 1fr))` }}>
          {displayStreams.map((result, index) => {
            const avg = result.averages ?? {};
            return (
              <div key={`lat-${result.filename}`} className="scorecard-column">
                <p className="scorecard-column-title">{displayLabels[index]}</p>
                <ScoreCell
                  metricKey="e2e_latency_ms"
                  label="E2E avg"
                  value={formatMs(avg.e2e_latency_ms)}
                />
                <ScoreCell
                  metricKey="e2e_latency_ms"
                  label="E2E max"
                  value={formatMs(avg.e2e_latency_max_ms)}
                />
                <ScoreCell
                  metricKey="playback_ttff_ms"
                  label="TTFF"
                  value={formatMs(avg.playback_ttff_ms)}
                />
                <ScoreCell
                  metricKey="playback_stall_count"
                  label="Stalls"
                  value={String(avg.playback_stall_count ?? "—")}
                  tone={healthTone(avg.playback_stall_count)}
                />
                <ScoreCell
                  metricKey="net_rtt_ms"
                  label="RTT"
                  value={formatMs(avg.net_rtt_ms || avg.transport_rtt_ms || avg.quic_rtt_ms)}
                />
                <ScoreCell
                  metricKey="fps"
                  label="Playback FPS"
                  value={
                    avg.playback_fps != null
                      ? avg.playback_fps.toFixed(1)
                      : avg.playback_frames_rendered && result.samples
                        ? (avg.playback_frames_rendered / Math.max(1, result.samples)).toFixed(1)
                        : "—"
                  }
                />
                <ScoreCell
                  metricKey="playback_buffer_sec"
                  label="Buffer avg"
                  value={
                    avg.playback_buffer_sec != null
                      ? `${avg.playback_buffer_sec.toFixed(2)} s`
                      : "—"
                  }
                />
              </div>
            );
          })}
        </div>
      </section>

      <section className="scorecard-section">
        <h4>Throughput</h4>
        <div className="scorecard-grid" style={{ gridTemplateColumns: `repeat(${displayStreams.length}, minmax(0, 1fr))` }}>
          {displayStreams.map((result, index) => {
            const tp = result.throughput;
            return (
              <div key={`tp-${result.filename}`} className="scorecard-column">
                <p className="scorecard-column-title">{displayLabels[index]}</p>
                <ScoreCell
                  metricKey="total_bytes_sent"
                  label="Bytes sent"
                  value={formatBytes(tp?.total_bytes_sent)}
                />
                <ScoreCell
                  metricKey="total_bytes_received"
                  label="Bytes received"
                  value={formatBytes(tp?.total_bytes_received)}
                />
                <ScoreCell
                  metricKey="peak_bandwidth_sent_mbps"
                  label="Peak send"
                  value={
                    tp?.peak_bandwidth_sent_mbps
                      ? `${tp.peak_bandwidth_sent_mbps.toFixed(2)} Mbps`
                      : "—"
                  }
                />
                <ScoreCell
                  metricKey="peak_bandwidth_received_mbps"
                  label="Peak receive"
                  value={
                    tp?.peak_bandwidth_received_mbps
                      ? `${tp.peak_bandwidth_received_mbps.toFixed(2)} Mbps`
                      : "—"
                  }
                />
              </div>
            );
          })}
        </div>
      </section>

      {displayStreams.some(
        (result) =>
          isRealVmafLeg(result.quality?.encoder) || isRealVmafLeg(result.quality?.ingest),
      ) && (
      <section className="scorecard-section">
        <h4>Video quality</h4>
        <div className="scorecard-grid" style={{ gridTemplateColumns: `repeat(${displayStreams.length}, minmax(0, 1fr))` }}>
          {displayStreams.map((result, index) => {
            const encoder = result.quality?.encoder;
            const ingest = result.quality?.ingest;
            const avg = result.averages ?? {};
            const encoderReal = isRealVmafLeg(encoder);
            const ingestReal = isRealVmafLeg(ingest);
            return (
              <div key={`q-${result.filename}`} className="scorecard-column">
                <p className="scorecard-column-title">{displayLabels[index]}</p>
                {(encoder?.computed_on || ingest?.computed_on) && (
                  <p className="scorecard-column-title" style={{ fontWeight: 400, opacity: 0.75 }}>
                    {encoder?.computed_on ? `encode: ${vmafWhere(encoder.computed_on)}` : ""}
                    {encoder?.computed_on && ingest?.computed_on ? " · " : ""}
                    {ingest?.computed_on ? `ingest: ${vmafWhere(ingest.computed_on)}` : ""}
                  </p>
                )}
                <ScoreCell
                  metricKey="vmaf_score_encoder"
                  label="Encode VMAF"
                  value={encoderReal ? formatNum(encoder?.vmaf_score ?? null, 1) : "not scored"}
                />
                <ScoreCell
                  metricKey="vmaf_score_ingest"
                  label="VMAF (ingest)"
                  value={
                    (result.protocol || "").toLowerCase() === "webrtc"
                      ? "n/a"
                      : ingest?.status === "failed"
                        ? "failed"
                        : ingest?.status === "pending"
                          ? "pending"
                          : ingestReal
                            ? formatNum(ingest?.vmaf_score ?? avg.vmaf_score ?? null, 1)
                            : "not scored"
                  }
                />
                <ScoreCell
                  metricKey="psnr_db"
                  label="PSNR (encoder)"
                  value={encoder?.psnr_db != null ? `${encoder.psnr_db.toFixed(1)} dB` : "—"}
                />
                <ScoreCell
                  metricKey="psnr_db"
                  label="PSNR (ingest)"
                  value={
                    ingest?.psnr_db != null
                      ? `${ingest.psnr_db.toFixed(1)} dB`
                      : avg.psnr_db != null
                        ? `${avg.psnr_db.toFixed(1)} dB`
                        : "—"
                  }
                />
                <ScoreCell
                  metricKey="ssim"
                  label="SSIM (encoder)"
                  value={formatNum(encoder?.ssim ?? null, 3)}
                />
                <ScoreCell
                  metricKey="ssim"
                  label="SSIM (ingest)"
                  value={formatNum(ingest?.ssim ?? avg.ssim ?? null, 3)}
                />
                {(encoder?.status === "failed" || encoder?.error) && (
                  <p className="hint scorecard-quality-error">
                    Encoder quality: {encoder.error ?? encoder.status}
                  </p>
                )}
                {(ingest?.status === "failed" || ingest?.error) && (
                  <p className="hint scorecard-quality-error">
                    Ingest quality: {ingest.error ?? ingest.status}
                  </p>
                )}
                {!encoder && !ingest && (result.protocol || "").toLowerCase() === "webrtc" && (
                  <p className="hint">WHIP is not scored.</p>
                )}
              </div>
            );
          })}
        </div>
      </section>
      )}

      <section className="scorecard-section">
        <h4>Media health (end state)</h4>
        <div className="scorecard-grid" style={{ gridTemplateColumns: `repeat(${displayStreams.length}, minmax(0, 1fr))` }}>
          {displayStreams.map((result, index) => {
            const avg = result.averages ?? {};
            const isMoq = result.protocol === "moq";
            return (
              <div key={`mh-${result.filename}`} className="scorecard-column">
                <p className="scorecard-column-title">{displayLabels[index]}</p>
                {!isMoq && (
                  <>
                    <ScoreCell
                      metricKey="ts_continuity_counter_errors"
                      label="TS continuity errors"
                      value={String(avg.ts_continuity_counter_errors ?? "—")}
                      tone={healthTone(avg.ts_continuity_counter_errors)}
                    />
                    <ScoreCell
                      metricKey="inbound_frames_in_error"
                      label="Inbound frames in error"
                      value={String(avg.inbound_frames_in_error ?? "—")}
                      tone={healthTone(avg.inbound_frames_in_error)}
                    />
                  </>
                )}
                {isMoq && (
                  <>
                    <ScoreCell
                      metricKey="cmaf_seq_gap_count"
                      label="CMAF sequence gaps"
                      value={String(avg.cmaf_seq_gap_count ?? "—")}
                      tone={healthTone(avg.cmaf_seq_gap_count)}
                    />
                    <ScoreCell
                      metricKey="cmaf_tfdt_gap_count"
                      label="CMAF decode-time gaps"
                      value={String(avg.cmaf_tfdt_gap_count ?? "—")}
                      tone={healthTone(avg.cmaf_tfdt_gap_count)}
                    />
                    <ScoreCell
                      metricKey="cmaf_parse_errors"
                      label="CMAF parse errors"
                      value={String(avg.cmaf_parse_errors ?? "—")}
                      tone={healthTone(avg.cmaf_parse_errors)}
                    />
                  </>
                )}
                <ScoreCell
                  metricKey="playback_frames_dropped"
                  label="Frames dropped"
                  value={String(avg.playback_frames_dropped ?? "—")}
                  tone={healthTone(avg.playback_frames_dropped)}
                />
              </div>
            );
          })}
        </div>
      </section>

      <section className="scorecard-section">
        <h4>Encode health</h4>
        <div className="scorecard-grid" style={{ gridTemplateColumns: `repeat(${displayStreams.length}, minmax(0, 1fr))` }}>
          {displayStreams.map((result, index) => {
            const avg = result.averages ?? {};
            return (
              <div key={`enc-${result.filename}`} className="scorecard-column">
                <p className="scorecard-column-title">{displayLabels[index]}</p>
                <ScoreCell
                  metricKey="encode_lag_ms"
                  label="Avg encode lag"
                  value={formatMs(avg.encode_lag_ms)}
                />
                <ScoreCell
                  metricKey="upload_latency_ms"
                  label="Upload latency"
                  value={formatMs(avg.upload_latency_ms)}
                />
                <ScoreCell
                  metricKey="fps_stability"
                  label="Frame-rate variation"
                  value={formatNum(avg.fps_stability ?? null, 4)}
                />
                <ScoreCell
                  metricKey="speed"
                  label="Avg encode speed"
                  value={avg.speed != null ? `${avg.speed.toFixed(2)}x` : "—"}
                />
                <ScoreCell
                  metricKey="fps"
                  label="Avg FPS"
                  value={formatNum(avg.fps ?? null, 1)}
                />
                <ScoreCell
                  metricKey="encoded_bitrate_kbps"
                  label="Avg bitrate"
                  value={
                    avg.encoded_bitrate_kbps != null
                      ? `${avg.encoded_bitrate_kbps.toFixed(0)} kbps`
                      : "—"
                  }
                />
              </div>
            );
          })}
        </div>
      </section>
      </>
      ) : null}
    </div>
  );
}
