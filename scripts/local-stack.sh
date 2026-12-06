#!/usr/bin/env bash
# Start or stop the on-Mac ingest stack used by the Local test recipe.
# MediaMTX: SRT :8890, RTMP :1935, LL-HLS :8888, WHIP/WHEP :8889
# moqx draft-18: WebTransport UDP :14433, admin http://127.0.0.1:18000
#
#   ./scripts/local-stack.sh
#   ./scripts/local-stack.sh status
#   ./scripts/local-stack.sh stop
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
COMPOSE_FILE="$ROOT_DIR/infra/local/docker-compose.yml"
STACK_DIR="$ROOT_DIR/.local-stack"
CERT_DIR="$STACK_DIR/certs"
ACTION="${1:-start}"

ensure_compose_plugin() {
  if docker compose version >/dev/null 2>&1; then
    return 0
  fi
  local plugin="/opt/homebrew/lib/docker/cli-plugins"
  if [[ ! -d "$plugin" && -d /usr/local/lib/docker/cli-plugins ]]; then
    plugin="/usr/local/lib/docker/cli-plugins"
  fi
  if [[ ! -d "$plugin" ]]; then
    echo "docker compose is not installed. brew install docker-compose" >&2
    exit 1
  fi
  mkdir -p "${HOME}/.docker"
  local cfg="${HOME}/.docker/config.json"
  if [[ ! -f "$cfg" ]]; then
    printf '%s\n' '{ "cliPluginsExtraDirs": ["'"$plugin"'"] }' > "$cfg"
  elif ! grep -q 'cliPluginsExtraDirs' "$cfg"; then
    # Keep existing keys. Homebrew's compose plugin lives outside Docker's default dir.
    python3 - "$cfg" "$plugin" <<'PY'
import json, sys
path, plugin = sys.argv[1], sys.argv[2]
with open(path) as fh:
    data = json.load(fh)
dirs = list(data.get("cliPluginsExtraDirs") or [])
if plugin not in dirs:
    dirs.append(plugin)
data["cliPluginsExtraDirs"] = dirs
with open(path, "w") as fh:
    json.dump(data, fh, indent=2)
    fh.write("\n")
PY
  fi
  if ! docker compose version >/dev/null 2>&1; then
    echo "docker compose still cannot see the Homebrew plugin at $plugin" >&2
    exit 1
  fi
}

ensure_runtime() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "Docker is required. On this Mac: brew install colima docker docker-compose && colima start" >&2
    exit 1
  fi
  ensure_compose_plugin
  if ! docker info >/dev/null 2>&1; then
    if command -v colima >/dev/null 2>&1; then
      echo "Starting Colima so the local relays have a Docker runtime…"
      colima start --cpu 2 --memory 4 --disk 20
    else
      echo "Docker is installed but the daemon is not running. Start Docker Desktop or Colima, then re-run." >&2
      exit 1
    fi
  fi
  # Colima's default ssh forwarder is TCP-only. SRT, WebRTC ICE, and MoQ
  # WebTransport never reach the containers unless the forwarder is grpc.
  if command -v colima >/dev/null 2>&1; then
    local cfg="${HOME}/.colima/default/colima.yaml"
    if [[ -f "$cfg" ]] && grep -q '^portForwarder: ssh' "$cfg"; then
      echo "Switching Colima to the grpc forwarder so UDP (SRT, WebRTC, MoQ) reaches this Mac…"
      python3 - "$cfg" <<'PY'
import sys
path = sys.argv[1]
text = open(path).read()
text = text.replace("portForwarder: ssh", "portForwarder: grpc", 1)
open(path, "w").write(text)
PY
      colima stop
      colima start --cpu 2 --memory 4 --disk 20
    fi
  fi
}

compose() {
  docker compose -f "$COMPOSE_FILE" "$@"
}

resolve_moqx_image() {
  # shellcheck disable=SC1091
  source "$ROOT_DIR/scripts/openmoq-ref.sh"
  if [[ -z "${MOQX_IMAGE:-}" ]]; then
    MOQX_IMAGE="$(openmoq_moqx_image)"
    export MOQX_IMAGE
  fi
  echo "moqx image from openmoq/moqx main: $MOQX_IMAGE"
}

openssl_bin() {
  if openssl req -help 2>&1 | grep -q -- '-addext'; then
    command -v openssl
    return
  fi
  for candidate in /opt/homebrew/opt/openssl@3/bin/openssl /usr/local/opt/openssl@3/bin/openssl; do
    if [[ -x "$candidate" ]]; then
      printf '%s\n' "$candidate"
      return
    fi
  done
  command -v openssl
}

cert_chrome_can_pin() {
  local pem="$1"
  local openssl="$2"
  local text
  text="$("$openssl" x509 -in "$pem" -noout -text 2>/dev/null || true)"
  # Chrome serverCertificateHashes rejects a CA cert (openssl's default
  # self-sign sets CA:TRUE) and a cert without serverAuth. The handshake
  # then dies as certificate_unknown even when the SHA-256 matches.
  grep -q "CA:FALSE" <<<"$text" || return 1
  grep -q "TLS Web Server Authentication" <<<"$text" || return 1
  # Chrome rejects RSA for serverCertificateHashes. P-256 is the
  # interoperable key.
  grep -q "prime256v1" <<<"$text" || return 1
  return 0
}

ensure_cert() {
  mkdir -p "$CERT_DIR" "$STACK_DIR/recordings"
  local pem="$CERT_DIR/fullchain.pem"
  local key="$CERT_DIR/privkey.pem"
  local hash_file="$STACK_DIR/cert.sha256"
  local openssl
  openssl="$(openssl_bin)"
  local fresh=0
  if [[ -f "$pem" && -f "$key" && -f "$hash_file" ]]; then
    # Chrome serverCertificateHashes rejects certs valid longer than 14 days,
    # and also rejects ones that are already expired. Regenerate after 10 days.
    if find "$pem" -mtime -10 | grep -q . && cert_chrome_can_pin "$pem" "$openssl"; then
      fresh=1
    fi
  fi
  if [[ "$fresh" -eq 1 ]]; then
    return 0
  fi
  echo "Writing a 13-day P-256 cert for 127.0.0.1 (WebTransport pin)…"
  "$openssl" req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 \
    -keyout "$key" -out "$pem" -days 13 -nodes \
    -subj "/CN=127.0.0.1" \
    -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" \
    -addext "basicConstraints=critical,CA:FALSE" \
    -addext "keyUsage=critical,digitalSignature" \
    -addext "extendedKeyUsage=serverAuth" >/dev/null 2>&1
  "$openssl" x509 -in "$pem" -outform der | shasum -a 256 | awk '{print $1}' > "$hash_file"
  chmod 600 "$key"
  if ! cert_chrome_can_pin "$pem" "$openssl"; then
    echo "Cert is still not a Chrome WebTransport end-entity cert." >&2
    exit 1
  fi
  echo "Cert SHA-256: $(cat "$hash_file")"
}

wait_http() {
  local url="$1"
  local label="$2"
  local i
  for i in $(seq 1 40); do
    if curl -fsS -m 2 "$url" >/dev/null 2>&1; then
      echo "$label ready ($url)"
      return 0
    fi
    sleep 1
  done
  echo "$label did not answer at $url" >&2
  return 1
}

case "$ACTION" in
  stop)
    compose down
    ;;
  status)
    compose ps
    echo "--- mediamtx ---"
    curl -fsS -m 2 http://127.0.0.1:9997/v3/paths/list || echo "MediaMTX API down"
    echo
    echo "--- moqx ---"
    curl -fsS -m 2 http://127.0.0.1:18000/info || echo "moqx admin down"
    echo
    ;;
  start)
    ensure_runtime
    ensure_cert
    resolve_moqx_image
    docker pull "$MOQX_IMAGE"
    compose up -d
    # moqx reads the cert at process start. A rewritten pin does not
    # apply until that process is restarted.
    if ! cert_chrome_can_pin "$CERT_DIR/fullchain.pem" "$(openssl_bin)"; then
      echo "Local cert is not Chrome-pinnable." >&2
      exit 1
    fi
    docker restart moq-local-moqx >/dev/null
    wait_http "http://127.0.0.1:9997/v3/paths/list" "MediaMTX"
    wait_http "http://127.0.0.1:18000/info" "moqx"
    echo
    echo "Local stack is up. In the UI choose Local test, then Start."
    echo "  SRT     srt://127.0.0.1:8890  →  LL-HLS :8888"
    echo "  RTMP    rtmp://127.0.0.1:1935 →  LL-HLS :8888"
    echo "  WebRTC  http://127.0.0.1:8889/local-whip/whip  →  WHEP"
    echo "  MoQ     https://127.0.0.1:14433/moq-relay  →  Playa (draft 18)"
    echo "UI: http://127.0.0.1:5173/   (./scripts/dev.sh if it is not already running)"
    ;;
  *)
    echo "Usage: $0 [start|status|stop]" >&2
    exit 1
    ;;
esac
