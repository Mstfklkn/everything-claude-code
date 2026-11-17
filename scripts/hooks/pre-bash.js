#!/usr/bin/env node
/**
 * PreToolUse Hook (Bash) - Guard and remind before shell commands
 *
 * Cross-platform (Windows, macOS, Linux)
 *
 * - Blocks dev servers started outside tmux (so their logs stay accessible)
 * - Reminds about tmux for long-running commands
 * - Reminds to review changes before git push
 */

const { readHookInput, output } = require('../lib/utils');

// Matched against the start of each command segment, so mentions inside
// quotes, other commands (grep, git commit -m) and scripts like dev:build pass
const DEV_SERVER = /^(\w+=\S*\s+)*(npm run dev|pnpm( run)? dev|yarn dev|bun run dev)(\s|$)/;
const LONG_RUNNING = /\b(npm (install|test)|pnpm (install|test)|yarn( (install|test))?|bun (install|test)|cargo build|make|docker|pytest|vitest|playwright)\b/;
const GIT_PUSH = /\bgit push\b/;

// Quoted text is arguments, not commands: blank it, then split on shell operators
function toSegments(command) {
  return command
    .replace(/"[^"]*"|'[^']*'/g, '""')
    .split(/&&|\|\||[;|\n]/)
    .map(segment => segment.trim());
}

async function main() {
  const input = await readHookInput();
  const command = (input.tool_input && input.tool_input.command) || '';
  const segments = toSegments(command);
  const usesTmux = segments.some(segment => /^tmux\b/.test(segment));

  // Exit code 2 blocks the tool call and shows stderr to Claude
  if (segments.some(segment => DEV_SERVER.test(segment))) {
    console.error('[Hook] BLOCKED: Dev server must run in tmux for log access');
    console.error('[Hook] Use: tmux new-session -d -s dev "npm run dev"');
    console.error('[Hook] Then: tmux attach -t dev');
    process.exit(2);
  }

  const messages = [];

  if (segments.some(segment => LONG_RUNNING.test(segment)) && !usesTmux && !process.env.TMUX) {
    messages.push('[Hook] Consider running in tmux for session persistence (tmux new -s dev | tmux attach -t dev)');
  }

  if (segments.some(segment => GIT_PUSH.test(segment))) {
    messages.push('[Hook] Review changes before push');
  }

  if (messages.length > 0) {
    output({ systemMessage: messages.join('\n') });
  }

  process.exit(0);
}

main().catch(err => {
  console.error('[PreBash] Error:', err.message);
  process.exit(0);
});
