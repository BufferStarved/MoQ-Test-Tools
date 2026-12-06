#!/usr/bin/env bash
# Resolve the OpenMOQ main tips this repo builds against.
# moq5 and Playa installers default to the main branch. moqx images on GHCR
# are tagged with the 7-character commit, so the image name has to be looked
# up. Leftover UDP :4433 is not part of this and stays on its old image.
set -euo pipefail

openmoq_sha() {
  local repo="$1"
  local ref="${2:-refs/heads/main}"
  git ls-remote "https://github.com/${repo}.git" "$ref" | awk '{print $1}'
}

# ghcr.io/openmoq/moqx:<7-char main sha>
openmoq_moqx_image() {
  local sha
  sha="$(openmoq_sha openmoq/moqx)"
  if [[ -z "$sha" ]]; then
    echo "Could not resolve openmoq/moqx main" >&2
    return 1
  fi
  printf 'ghcr.io/openmoq/moqx:%s\n' "${sha:0:7}"
}
