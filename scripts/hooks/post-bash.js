#!/usr/bin/env node
/**
 * PostToolUse Hook (Bash) - Log PR URL and review command after PR creation
 *
 * Cross-platform (Windows, macOS, Linux)
 */

const { readHookInput, output } = require('../lib/utils');

async function main() {
  const input = await readHookInput();
  const command = (input.tool_input && input.tool_input.command) || '';

  if (!/\bgh pr create\b/.test(command)) {
    process.exit(0);
  }

  const response = input.tool_response || {};
  const text = typeof response === 'string'
    ? response
    : [response.stdout, response.stderr, response.output].filter(Boolean).join('\n');
  const match = text.match(/https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/);

  if (match) {
    output({
      systemMessage: `[Hook] PR created: ${match[0]}\n[Hook] To review: gh pr review ${match[2]} --repo ${match[1]}`
    });
  }

  process.exit(0);
}

main().catch(err => {
  console.error('[PostBash] Error:', err.message);
  process.exit(0);
});
