#!/usr/bin/env node
/**
 * SessionStart Hook - Load previous context on new session
 *
 * Cross-platform (Windows, macOS, Linux)
 *
 * Runs when a new Claude session starts. Finds the most recent session note
 * for the same project and prints it to stdout, which Claude Code adds to
 * the session's context, along with learned skills and the package manager.
 */

const path = require('path');
const {
  getSessionsDir,
  getLearnedSkillsDir,
  findFiles,
  ensureDir,
  readFile,
  readHookInput,
  output
} = require('../lib/utils');
const { getPackageManager } = require('../lib/package-manager');

const MAX_NOTE_CHARS = 3000;

function findPreviousNote(sessionsDir, cwd, sessionId) {
  const shortId = sessionId ? String(sessionId).slice(0, 8) : null;
  const recent = findFiles(sessionsDir, '*.tmp', { maxAge: 7 });

  for (const file of recent) {
    if (shortId && path.basename(file.path).endsWith(`-${shortId}.tmp`)) continue;
    const content = readFile(file.path);
    if (!content) continue;
    const project = content.match(/\*\*Project:\*\* (.*)/);
    if (project && path.resolve(project[1].trim()) === path.resolve(cwd)) {
      return { path: file.path, content };
    }
  }
  return null;
}

async function main() {
  const input = await readHookInput();
  const cwd = input.cwd || process.cwd();
  const sessionsDir = getSessionsDir();
  const learnedDir = getLearnedSkillsDir();

  ensureDir(sessionsDir);
  ensureDir(learnedDir);

  const lines = [];

  const previous = findPreviousNote(sessionsDir, cwd, input.session_id);
  if (previous) {
    const note = previous.content.length > MAX_NOTE_CHARS
      ? previous.content.slice(0, MAX_NOTE_CHARS) + '\n…(truncated)'
      : previous.content;
    lines.push(`[SessionStart] Previous session note for this project (${previous.path}):`);
    lines.push(note.trim());
    lines.push('');
  }

  const learnedSkills = findFiles(learnedDir, '*.md');
  if (learnedSkills.length > 0) {
    lines.push(`[SessionStart] ${learnedSkills.length} learned skill(s) available in ${learnedDir}`);
  }

  const pm = getPackageManager({ projectDir: cwd });
  if (pm.source === 'fallback' || pm.source === 'default') {
    lines.push(`[SessionStart] Package manager: ${pm.name} (no preference set - /setup-pm configures one)`);
  } else {
    lines.push(`[SessionStart] Package manager: ${pm.name} (${pm.source})`);
  }

  output(lines.join('\n'));
  process.exit(0);
}

main().catch(err => {
  console.error('[SessionStart] Error:', err.message);
  process.exit(0); // Don't block on errors
});
