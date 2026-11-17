#!/usr/bin/env bash
# Repairs the everything-claude-code plugin after the clone was moved: removes the marketplace that still
# points at the old path, adds this folder as the marketplace and installs the plugin again.
# It uses the `claude plugin` CLI, so it works from a terminal where the /plugin slash command is missing.
#
# Usage:
#   ./fix-plugin-path.sh             repair, then restart Claude Code
#   ./fix-plugin-path.sh --dry-run   show the commands, change nothing
#
# Written for bash 3.2 (the macOS default).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MARKETPLACE="everything-claude-code"
PLUGIN_ID="everything-claude-code@everything-claude-code"

dry_run=0
case "${1:-}" in
  "") ;;
  --dry-run) dry_run=1 ;;
  -h|--help) sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) echo "error: unknown option $1" >&2; exit 1 ;;
esac

if ! command -v claude >/dev/null 2>&1; then
  echo "error: the claude CLI is not on PATH" >&2
  exit 1
fi

if [ ! -f "$ROOT/.claude-plugin/marketplace.json" ]; then
  echo "error: $ROOT/.claude-plugin/marketplace.json not found; run this from the clone" >&2
  exit 1
fi

run() {
  echo "+ $*"
  if [ "$dry_run" -eq 0 ]; then
    "$@"
  fi
}

# A plugin that was installed by hand into ~/.claude/agents would load the agents twice.
if [ -e "$HOME/.claude/agents/architect.md" ]; then
  echo "warning: ~/.claude/agents/architect.md exists (manual install); the plugin would load the agents twice." >&2
fi

# The old marketplace may already be gone; that is fine.
if [ "$dry_run" -eq 1 ]; then
  echo "+ claude plugin marketplace remove $MARKETPLACE   (errors ignored)"
else
  echo "+ claude plugin marketplace remove $MARKETPLACE"
  claude plugin marketplace remove "$MARKETPLACE" || echo "  (remove failed or nothing to remove; continuing, the add below reports real problems)"
fi

run claude plugin marketplace add "$ROOT"
run claude plugin install "$PLUGIN_ID"

echo
if [ "$dry_run" -eq 1 ]; then
  echo "dry run: nothing changed."
else
  claude plugin marketplace list || true
  echo
  echo "Done. Restart Claude Code so the skills, commands and agents load from $ROOT."
fi
