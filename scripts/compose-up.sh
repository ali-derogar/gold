#!/usr/bin/env bash
set -uo pipefail

PROJECT_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

# Arvan is reachable from this environment; the remaining entries are
# additional registry mirrors documented by this project/community lists.
mirrors=(
  docker.arvancloud.ir
  docker-mirror.kargadan.ir
  docker.abrha.net
  mirror2.chabokan.net
)

attempt_log="$(mktemp)"
trap 'rm -f "$attempt_log"' EXIT

for mirror in "${mirrors[@]}"; do
  printf '\n==> Trying Docker mirror: %s\n' "$mirror"
  : > "$attempt_log"

  DOCKER_MIRROR="$mirror" docker compose up -d --build --wait --remove-orphans 2>&1 | tee "$attempt_log"
  status=${PIPESTATUS[0]}

  if (( status == 0 )); then
    printf '\nCompose is up using %s.\n' "$mirror"
    exit 0
  fi

  if grep -Eiq 'failed to (fetch oauth token|resolve source metadata|do request|pull|copy)|unexpected status from (HEAD|GET|POST) request|unexpected HTTP status|502 Bad Gateway|TLS handshake timeout|context deadline exceeded|no such host|connect: connection timed out|i/o timeout|unexpected EOF|connection reset by peer' "$attempt_log"; then
    printf '\nRegistry access failed through %s; trying the next mirror.\n' "$mirror" >&2
    continue
  fi

  printf '\nCompose failed for a reason other than registry access; stopping mirror retries.\n' >&2
  exit "$status"
done

printf '\nAll configured Docker mirrors failed. Check registry connectivity or edit the mirror list in scripts/compose-up.sh.\n' >&2
exit 1
