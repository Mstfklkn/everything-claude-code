#!/usr/bin/env node
/**
 * Strategic Compact Suggester
 *
 * Cross-platform (Windows, macOS, Linux)
 *
 * Runs on PreToolUse or periodically to suggest manual compaction at logical intervals
 *
 * Why manual over auto-compact:
 * - Auto-compact happens at arbitrary points, often mid-task
 * - Strategic compacting preserves context through logical phases
 * - Compact after exploration, before execution
 * - Compact after completing a milestone, before starting next
 */

const path = require('path');
const fs = require('fs');
const {
  getTempDir,
  readFile,
  writeFile,
  readHookInput,
  log,
  output
} = require('../lib/utils');

async function main() {
  // Track tool call count (increment in a temp file)
  // Use a session-specific counter file keyed by the hook input's session ID
  const input = await readHookInput();
  const sessionId = String(input.session_id || process.env.CLAUDE_SESSION_ID || process.ppid || 'default')
    .replace(/[^A-Za-z0-9-]/g, '');
  const counterFile = path.join(getTempDir(), `claude-tool-count-${sessionId}`);
  const threshold = parseInt(process.env.COMPACT_THRESHOLD || '50', 10);

  let count = 1;

  // Read existing count or start at 1
  const existing = readFile(counterFile);
  if (existing) {
    count = parseInt(existing.trim(), 10) + 1;
  }

  // Save updated count
  writeFile(counterFile, String(count));

  // Suggest compact after threshold tool calls
  // systemMessage is shown to the user; stderr on exit 0 is not
  let message = null;
  if (count === threshold) {
    message = `[StrategicCompact] ${threshold} tool calls reached - consider /compact if transitioning phases`;
  } else if (count > threshold && count % 25 === 0) {
    // Suggest at regular intervals after threshold
    message = `[StrategicCompact] ${count} tool calls - good checkpoint for /compact if context is stale`;
  }

  if (message) {
    log(message);
    output({ systemMessage: message });
  }

  process.exit(0);
}

main().catch(err => {
  console.error('[StrategicCompact] Error:', err.message);
  process.exit(0);
});
