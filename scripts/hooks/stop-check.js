#!/usr/bin/env node
/**
 * Stop Hook - Check modified files for console.log after each response
 *
 * Skips tests/ and scripts/ (and *.test.* / *.spec.* files) where output is
 * intentional, and ignores console.log mentioned only in comments.
 *
 * Cross-platform (Windows, macOS, Linux)
 */

const fs = require('fs');
const path = require('path');
const { readHookInput, runCommand, output } = require('../lib/utils');

// Files where printing is expected: tests report results, scripts are CLIs
const EXEMPT_PATH = /(^|\/)(tests?|__tests__|scripts)\//;
const EXEMPT_FILE = /\.(test|spec)\.[jt]sx?$/;

function isExempt(relativePath) {
  return EXEMPT_PATH.test(relativePath) || EXEMPT_FILE.test(relativePath);
}

function hasConsoleLog(content) {
  return content
    .split('\n')
    .some(line => line.includes('console.log') && !/^\s*(\/\/|\*|\/\*)/.test(line));
}

async function main() {
  const input = await readHookInput();
  const cwd = input.cwd || process.cwd();

  const root = runCommand('git rev-parse --show-toplevel', { cwd });
  if (!root.success) {
    process.exit(0);
  }

  // Modified tracked files plus brand-new ones; either list can be empty
  // (e.g. `git diff HEAD` fails in a repo without commits)
  const changed = runCommand('git diff --name-only HEAD', { cwd: root.output });
  const created = runCommand('git ls-files --others --exclude-standard', { cwd: root.output });
  const files = [changed, created]
    .filter(result => result.success)
    .flatMap(result => result.output.split('\n'));

  const flagged = [...new Set(files)]
    .filter(f => /\.(ts|tsx|js|jsx)$/.test(f) && !isExempt(f))
    .map(f => path.join(root.output, f))
    .filter(f => fs.existsSync(f) && hasConsoleLog(fs.readFileSync(f, 'utf8')));

  if (flagged.length > 0) {
    output({
      systemMessage: [
        ...flagged.map(f => `[Hook] WARNING: console.log found in ${path.relative(root.output, f)}`),
        '[Hook] Remove console.log statements before committing'
      ].join('\n')
    });
  }

  process.exit(0);
}

main().catch(err => {
  console.error('[StopCheck] Error:', err.message);
  process.exit(0);
});
