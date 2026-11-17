#!/usr/bin/env bash
# Manual install: copies the agents in agents/*.md into ~/.claude/agents/ (or --dest).
#
# Do not combine this with the everything-claude-code plugin: both would load the same agents and they
# would show up twice. The script warns when the plugin is enabled.
#
# Usage:
#   ./install-agents.sh                 copy the agents that are not there yet
#   ./install-agents.sh --dry-run       show what would happen, change nothing
#   ./install-agents.sh --force         also replace agents that already exist (a dated .bak copy is kept)
#   ./install-agents.sh --dest DIR      install into DIR instead of ~/.claude/agents
#
# Written for bash 3.2 (the macOS default): no associative arrays, no mapfile.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_DIR="$ROOT/agents"
DEST_DIR="$HOME/.claude/agents"
SETTINGS_FILE="$HOME/.claude/settings.json"
PLUGIN_ID="everything-claude-code@everything-claude-code"

dry_run=0
force=0

usage() {
  sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry_run=1 ;;
    --force) force=1 ;;
    --dest)
      if [ $# -lt 2 ] || [ -z "$2" ]; then
        echo "error: --dest needs a directory" >&2
        exit 1
      fi
      DEST_DIR="$2"
      shift
      ;;
    -h|--help) usage; exit 0 ;;
    *) echo "error: unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
  shift
done

if [ ! -d "$SOURCE_DIR" ]; then
  echo "error: $SOURCE_DIR not found" >&2
  exit 1
fi

if [ -f "$SETTINGS_FILE" ] && grep -q "\"$PLUGIN_ID\"[[:space:]]*:[[:space:]]*true" "$SETTINGS_FILE"; then
  echo "warning: the $PLUGIN_ID plugin is enabled in $SETTINGS_FILE."
  echo "         Installing the agents by hand as well makes them load twice."
  echo "         Disable or uninstall the plugin first (/plugin in Claude Code)."
  echo
fi

[ "$dry_run" -eq 1 ] || mkdir -p "$DEST_DIR"

installed=0
replaced=0
skipped=0

for source_file in "$SOURCE_DIR"/*.md; do
  [ -e "$source_file" ] || continue
  name="$(basename "$source_file")"
  target="$DEST_DIR/$name"

  if [ -e "$target" ]; then
    if cmp -s "$source_file" "$target"; then
      echo "same     $name"
      skipped=$((skipped + 1))
      continue
    fi
    if [ "$force" -ne 1 ]; then
      echo "skipped  $name (exists and differs; use --force to replace)"
      skipped=$((skipped + 1))
      continue
    fi
    backup="$target.$(date +%Y%m%d-%H%M%S).bak"
    echo "replace  $name (old copy kept as $(basename "$backup"))"
    [ "$dry_run" -eq 1 ] || cp "$target" "$backup"
    [ "$dry_run" -eq 1 ] || cp "$source_file" "$target"
    replaced=$((replaced + 1))
  else
    echo "install  $name"
    [ "$dry_run" -eq 1 ] || cp "$source_file" "$target"
    installed=$((installed + 1))
  fi
done

echo
if [ "$dry_run" -eq 1 ]; then
  echo "dry run: $installed to install, $replaced to replace, $skipped unchanged or skipped ($DEST_DIR)"
else
  echo "done: $installed installed, $replaced replaced, $skipped unchanged or skipped ($DEST_DIR)"
  echo "Restart Claude Code, then check with /agents."
fi
