#!/usr/bin/env bash
# Starts Graphify Web on 127.0.0.1 and opens it in the browser.
# Usage: ./start.sh [path/to/graph.json] [--port N] [--no-open]
# Without a path it opens the bundled httpx example graph.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_GRAPH="$HERE/../graphify/worked/httpx/graph.json"

# .ts files run without a flag from Node 22.18 (type stripping on by default).
command -v node >/dev/null 2>&1 || { echo "Hata: Node.js bulunamadı (>= 22.18 gerekli)." >&2; exit 1; }
read -r major minor < <(node -p 'process.versions.node.split(".").slice(0,2).join(" ")')
if [ "$major" -lt 22 ] || { [ "$major" -eq 22 ] && [ "$minor" -lt 18 ]; }; then
  echo "Hata: Node 22.18 veya yenisi gerekli, bulunan: $(node -v)" >&2; exit 1
fi

graph="$DEFAULT_GRAPH"
if [ "${1:-}" != "" ] && [ "${1#--}" = "$1" ]; then
  graph="$1"; shift
fi
exec node "$HERE/src/main.ts" --graph "$graph" "$@"
