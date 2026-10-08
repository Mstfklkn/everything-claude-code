import path from 'node:path'

import { runAgent } from '../lib/run-agent.ts'
import type { AiRunner } from './ai.ts'
import { runGeneratorCli } from './cli.ts'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')

/** Text-only model call: no tools, no subagents, a small spend cap. Uses your Claude Code login. */
const ai: AiRunner = (prompt, options) =>
  runAgent({ prompt }, { allowedTools: [], subagents: [], maxTurns: 2, maxBudgetUsd: 0.5, model: options?.model ?? 'sonnet' })

runGeneratorCli(
  process.argv.slice(2),
  {
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
  },
  {
    agentsDir: path.join(REPO_ROOT, 'agents'),
    skillsDir: path.join(REPO_ROOT, 'skills'),
    commandsDir: path.join(REPO_ROOT, 'commands'),
    ai,
  },
).then((code) => process.exit(code))
