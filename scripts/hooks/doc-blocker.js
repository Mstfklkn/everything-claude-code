#!/usr/bin/env node
/**
 * PreToolUse Hook (Write) - Block creation of stray documentation files
 *
 * Cross-platform (Windows, macOS, Linux)
 *
 * Keeps docs consolidated by blocking new .md files, except well-known
 * names (including translated READMEs such as README.en.md) and directories
 * where Markdown is the content itself
 * (skills, commands, agents, rules, docs, Claude config).
 */

const fs = require('fs');
const path = require('path');
const { readHookInput, getClaudeDir } = require('../lib/utils');

const ALLOWED_NAMES = /^(README|CLAUDE|AGENTS|CONTRIBUTING|CHANGELOG|LICENSE|SECURITY|SKILL)\.md$/i;
// A translated README carries a language code: README.en.md, README.tr.md, README.pt-BR.md
const TRANSLATED_README = /^README\.[a-z]{2}(-[A-Za-z]{2})?\.md$/;
const ALLOWED_DIRS = ['.claude', 'docs', 'skills', 'commands', 'agents', 'rules', 'contexts', 'session-notes'];

function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// Directories only count when they sit inside the project, so a project that
// happens to live under ~/docs or ~/skills gets no blanket exemption
function isAllowed(filePath, cwd) {
  const name = path.basename(filePath);
  if (ALLOWED_NAMES.test(name) || TRANSLATED_README.test(name)) return true;
  if (isInside(getClaudeDir(), filePath)) return true;
  if (!isInside(cwd, filePath)) return false;

  const segments = path.relative(cwd, path.dirname(filePath)).split(path.sep);
  return segments.some(segment => ALLOWED_DIRS.includes(segment));
}

async function main() {
  const input = await readHookInput();
  const cwd = path.resolve(input.cwd || process.cwd());
  const rawPath = (input.tool_input && input.tool_input.file_path) || '';
  const filePath = path.resolve(cwd, rawPath);

  // Only new files are blocked; rewriting an existing doc is fine
  if (/\.md$/i.test(filePath) && !fs.existsSync(filePath) && !isAllowed(filePath, cwd)) {
    console.error('[Hook] BLOCKED: Unnecessary documentation file creation');
    console.error('[Hook] File: ' + rawPath);
    console.error('[Hook] Use README.md for documentation instead');
    process.exit(2);
  }

  process.exit(0);
}

main().catch(err => {
  console.error('[DocBlocker] Error:', err.message);
  process.exit(0);
});
