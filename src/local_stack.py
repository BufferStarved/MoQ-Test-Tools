"""Helpers for the on-Mac Local test stack (./scripts/local-stack.sh)."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

_LOCAL_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})
_REPO_ROOT = Path(__file__).resolve().parents[1]
_DEFAULT_HASH_FILE = _REPO_ROOT / ".local-stack" / "cert.sha256"


def is_local_publish_url(url: str) -> bool:
    host = (urlparse((url or "").strip()).hostname or "").lower()
    return host in _LOCAL_HOSTS


def local_cert_sha256() -> Optional[str]:
    """SHA-256 of the local moqx leaf, hex, no colons.

    Written by scripts/local-stack.sh. Override with LOCAL_MOQ_CERT_SHA256.
    """
    override = os.environ.get("LOCAL_MOQ_CERT_SHA256", "").strip().lower()
    if len(override) == 64 and all(c in "0123456789abcdef" for c in override):
        return override
    path = Path(os.environ.get("LOCAL_MOQ_CERT_SHA256_FILE", "") or _DEFAULT_HASH_FILE)
    if not path.is_file():
        return None
    text = path.read_text(encoding="utf-8").strip().lower().split()
    if not text:
        return None
    digest = text[0]
    if len(digest) == 64 and all(c in "0123456789abcdef" for c in digest):
        return digest
    return None


def local_recordings_dir() -> Path:
    override = os.environ.get("LOCAL_MEDIAMTX_RECORDINGS", "").strip()
    if override:
        return Path(override)
    return _REPO_ROOT / ".local-stack" / "recordings"
