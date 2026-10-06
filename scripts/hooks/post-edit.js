#!/usr/bin/env node
/**
 * PostToolUse Hook (Edit/Write) - Format and check JS/TS files after edits
 *
 * Cross-platform (Windows, macOS, Linux)
 *
 * - Formats JS/TS files with the project's Prettier (never downloads it)
 * - Type-checks .ts/.tsx files with the project's tsc, reporting errors in the edited file
 * - Warns about console.log statements
 *
 * Findings are returned to Claude as additional context.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { readHookInput, output } = require('../lib/utils');

const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';

// `npx --no` only runs a locally installed binary instead of fetching it
function runLocalBin(args, cwd, timeout) {
  try {
    return execFileSync(NPX, ['--no', '--', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout
    });
  } catch (err) {
    return err.stdout || '';
  }
}

function findTsconfigDir(filePath) {
  let dir = path.dirname(filePath);
  while (dir !== path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'tsconfig.json'))) return dir;
    dir = path.dirname(dir);
  }
  return null;
}

function typeCheck(filePath) {
  const dir = findTsconfigDir(filePath);
  if (!dir) return [];

  // tsc prints paths relative to the project directory
  const relative = path.relative(dir, filePath);
  const result = runLocalBin(['tsc', '--noEmit', '--pretty', 'false'], dir, 90000);
  return result
    .split('\n')
    .filter(line => line.startsWith(relative) || line.startsWith(filePath))
    .slice(0, 10);
}

function findConsoleLogs(filePath) {
  return fs.readFileSync(filePath, 'utf8')
    .split('\n')
    .map((line, idx) => ({ line: line.trim(), number: idx + 1 }))
    .filter(({ line }) => /console\.log/.test(line))
    .slice(0, 5)
    .map(({ line, number }) => `${number}: ${line}`);
}

async function main() {
  const input = await readHookInput();
  const filePath = input.tool_input && input.tool_input.file_path;

  if (!filePath || !/\.(ts|tsx|js|jsx)$/.test(filePath) || !fs.existsSync(filePath)) {
    process.exit(0);
  }

  runLocalBin(['prettier', '--write', filePath], path.dirname(filePath), 30000);

  const notes = [];

  if (/\.(ts|tsx)$/.test(filePath)) {
    const errors = typeCheck(filePath);
    if (errors.length > 0) {
      notes.push(`[Hook] TypeScript errors in ${filePath}:`, ...errors);
    }
  }

  const logs = findConsoleLogs(filePath);
  if (logs.length > 0) {
    notes.push(`[Hook] WARNING: console.log found in ${filePath}`, ...logs);
    notes.push('[Hook] Remove console.log before committing');
  }

  if (notes.length > 0) {
    output({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: notes.join('\n')
      }
    });
  }

  process.exit(0);
}

main().catch(err => {
  console.error('[PostEdit] Error:', err.message);
  process.exit(0);
});
