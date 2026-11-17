#!/usr/bin/env node
/**
 * PreCompact Hook - Save state before context compaction
 *
 * Cross-platform (Windows, macOS, Linux)
 *
 * Runs before Claude compacts context, giving you a chance to
 * preserve important state that might get lost in summarization.
 */

const fs = require('fs');
const path = require('path');
const {
  getSessionsDir,
  getSessionNoteFile,
  getDateTimeString,
  getTimeString,
  ensureDir,
  appendFile,
  readHookInput,
  log
} = require('../lib/utils');

async function main() {
  const input = await readHookInput();
  const sessionsDir = getSessionsDir();
  const compactionLog = path.join(sessionsDir, 'compaction-log.txt');

  ensureDir(sessionsDir);

  // Log compaction event with timestamp
  const timestamp = getDateTimeString();
  const trigger = input.trigger || 'unknown';
  const session = input.session_id || 'unknown';
  appendFile(compactionLog, `[${timestamp}] Context compaction triggered (${trigger}, session ${session})\n`);

  // Note the compaction in this session's note, if it has one yet
  if (input.session_id) {
    const sessionFile = getSessionNoteFile(input.session_id);
    if (fs.existsSync(sessionFile)) {
      appendFile(sessionFile, `\n---\n**[Compaction occurred at ${getTimeString()}]** - Context was summarized\n`);
    }
  }

  log('[PreCompact] State saved before compaction');
  process.exit(0);
}

main().catch(err => {
  console.error('[PreCompact] Error:', err.message);
  process.exit(0);
});
