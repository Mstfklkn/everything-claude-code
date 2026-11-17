#!/usr/bin/env node
/**
 * SessionEnd Hook - Persist session state when a session ends
 *
 * Cross-platform (Windows, macOS, Linux)
 *
 * Writes one note per session to ~/.claude/session-notes/ with the project,
 * transcript path, the user's last requests, and whether the session looks
 * worth mining for patterns. session-start.js loads it in the next session.
 *
 * Only the block between the auto markers is regenerated, so anything
 * written under "Notes for Next Session" is kept.
 */

const fs = require('fs');
const {
  getSessionNoteFile,
  getDateString,
  getTimeString,
  ensureDir,
  getSessionsDir,
  readFile,
  writeFile,
  readHookInput,
  getUserPrompts,
  log
} = require('../lib/utils');
const { evaluateSession } = require('./evaluate-session');

const AUTO_START = '<!-- auto:start -->';
const AUTO_END = '<!-- auto:end -->';

function truncate(text, max) {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? oneLine.slice(0, max - 1) + '…' : oneLine;
}

function buildAutoBlock(input, started, now) {
  const prompts = getUserPrompts(input.transcript_path);
  const learning = evaluateSession(input.transcript_path);

  const lines = [
    AUTO_START,
    `**Date:** ${getDateString()}`,
    `**Started:** ${started}`,
    `**Last Updated:** ${now}`,
    `**Project:** ${input.cwd || process.cwd()}`,
    `**Session ID:** ${input.session_id || 'unknown'}`,
    `**Transcript:** ${input.transcript_path || 'unknown'}`,
    `**End Reason:** ${input.reason || 'unknown'}`,
    '',
    '### Last Requests'
  ];

  const recent = prompts.slice(-5);
  if (recent.length > 0) {
    recent.forEach(p => lines.push(`- ${truncate(p, 200)}`));
  } else {
    lines.push('- (none recorded)');
  }

  lines.push('', '### Learning');
  if (learning.candidate) {
    lines.push(`Learning candidate: ${learning.promptCount} prompts - review the transcript for reusable patterns (save to ${learning.learnedSkillsPath})`);
  } else {
    lines.push(`Not a learning candidate (${learning.promptCount}/${learning.minSessionLength} prompts)`);
  }
  lines.push(AUTO_END);

  return lines.join('\n');
}

async function main() {
  const input = await readHookInput();
  ensureDir(getSessionsDir());

  const sessionFile = getSessionNoteFile(input.session_id);
  const now = getTimeString();
  const existing = fs.existsSync(sessionFile) ? readFile(sessionFile) : null;

  if (existing && existing.includes(AUTO_START) && existing.includes(AUTO_END)) {
    const startedMatch = existing.match(/\*\*Started:\*\* (.*)/);
    const started = startedMatch ? startedMatch[1] : now;
    const before = existing.slice(0, existing.indexOf(AUTO_START));
    const after = existing.slice(existing.indexOf(AUTO_END) + AUTO_END.length);
    writeFile(sessionFile, before + buildAutoBlock(input, started, now) + after);
    log(`[SessionEnd] Updated session file: ${sessionFile}`);
  } else {
    const template = `# Session: ${getDateString()}

${buildAutoBlock(input, now, now)}

---

### Notes for Next Session
-
${existing ? '\n### Earlier Content\n' + existing : ''}`;

    writeFile(sessionFile, template);
    log(`[SessionEnd] Created session file: ${sessionFile}`);
  }

  process.exit(0);
}

main().catch(err => {
  console.error('[SessionEnd] Error:', err.message);
  process.exit(0);
});
