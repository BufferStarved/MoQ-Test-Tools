"""Ingest VMAF for the Local test stack.

MediaMTX records the received fMP4. MoQ has no second transcode on loopback,
so the publisher capture is the file that was handed to the local relay.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

from ingest_agent_client import RemoteVmafResult
from local_stack import local_recordings_dir
from mediamtx_stats import MediaMtxStatsPoller
from vmaf_score import compute_vmaf


def _newest_recording(path_name: str, start_epoch: float) -> Optional[str]:
    root = local_recordings_dir() / (path_name or "").strip("/")
    if not root.is_dir():
        return None
    newest: Optional[Path] = None
    newest_mtime = 0.0
    for candidate in root.rglob("*"):
        if not candidate.is_file():
            continue
        if candidate.suffix.lower() not in {".mp4", ".m4s", ".ts"}:
            continue
        try:
            mtime = candidate.stat().st_mtime
            size = candidate.stat().st_size
        except OSError:
            continue
        if size <= 0 or mtime + 1 < start_epoch:
            continue
        if mtime >= newest_mtime:
            newest = candidate
            newest_mtime = mtime
    return str(newest) if newest else None


def score_local_ingest(
    *,
    endpoint_url: str,
    protocol: str,
    reference_path: str,
    encoder_capture_path: str = "",
    start_epoch: float = 0.0,
    ffmpeg_bin: str = "",
) -> RemoteVmafResult:
    protocol = (protocol or "").strip().lower()
    reference = (reference_path or "").strip()
    if not reference or not os.path.isfile(reference) or os.path.getsize(reference) <= 0:
        return RemoteVmafResult(error="Local VMAF reference file is missing")

    computed_on = "local_recording"
    distorted = ""
    if protocol == "moq":
        computed_on = "local_publish_capture"
        distorted = (encoder_capture_path or "").strip()
    else:
        path_name = MediaMtxStatsPoller._path_from_url(endpoint_url) or ""
        distorted = _newest_recording(path_name, start_epoch) or ""

    if not distorted or not os.path.isfile(distorted) or os.path.getsize(distorted) <= 0:
        if protocol == "moq":
            return RemoteVmafResult(
                error="Local MoQ ingest VMAF needs the publisher capture file",
                reference_path=reference,
            )
        return RemoteVmafResult(
            error=f"MediaMTX did not record path '{MediaMtxStatsPoller._path_from_url(endpoint_url)}'",
            reference_path=reference,
        )

    ffmpeg = ffmpeg_bin or os.environ.get("FFMPEG", "") or "ffmpeg"
    result = compute_vmaf(reference, distorted, ffmpeg_bin=ffmpeg)
    if result is None:
        return RemoteVmafResult(
            error="Local ingest VMAF calculation failed",
            distorted_path=distorted,
            reference_path=reference,
        )
    return RemoteVmafResult(
        vmaf_score=result.vmaf_score,
        psnr_db=result.psnr_db,
        ssim=result.ssim,
        distorted_path=distorted,
        reference_path=reference,
        computed_on=computed_on,
    )
