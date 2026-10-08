---
description: Design a new subagent interactively. Interviews you, previews the agent file, and saves it to agents/ only after you confirm.
---

# New Agent Command

Design a new Claude Code subagent for this repository and save it as `agents/<name>.md`.

Request: $ARGUMENTS

## How This Works

You (Claude) run a short interview, build a spec, show a **preview** produced by the generator, and write the file only after the user confirms. The generator validates everything, so never hand-write the agent file yourself.

## Steps

1. **Interview** - Ask only for what is missing from the request above:
   - What the agent does, and when it should be used (this becomes the description: "... Use PROACTIVELY when ...")
   - Its role in one phrase ("a senior API design reviewer")
   - Responsibilities, ordered process steps, output format, and guardrails
   - Model (default `sonnet`; `opus` for deep reasoning, `haiku` for cheap and fast)
   - Tools. Default is **read-only** (Read, Grep, Glob). Do not suggest more unless the agent clearly needs it.

2. **Write the spec** - Save it as a JSON file in the scratchpad directory (never in the repo) using these fields: `name` (kebab-case), `description`, `role`, `responsibilities`, `process`, `outputFormat`, `rules`, `toolPreset` (`read-only`, `edit` or `full`), `model`, `color`. Pass the spec with `--from` so that user text is never interpolated into a shell command.

3. **Preview** - Run from the repository root:

   ```bash
   npm run sdk:agent -- new --from <spec.json>
   ```

   Show the user the preview and any warnings. If the generator reports errors, fix the spec and preview again.

4. **Confirm** - Ask the user to confirm the preview. Only then save it:

   ```bash
   npm run sdk:agent -- new --from <spec.json> --write
   ```

5. **Verify** - Run `npm run sdk:agent -- validate <name>` and report the result.

## Safety Rules

- Never use `--allow-risky-tools` unless the user explicitly asks for an agent that can write files, run commands or use the network. Explain what that power means first, and prefer `read-only`.
- Never use `--force` unless the user explicitly agrees to replace an existing agent. Show them what exists with `npm run sdk:agent -- show <name>` first.
- Never write a file before the user has confirmed the preview.
- Never put secrets, tokens or personal data in an agent.

## Other Generator Commands

```bash
npm run sdk:agent -- list               # list agents
npm run sdk:agent -- show <name>        # print an agent
npm run sdk:agent -- validate           # check every agent
npm run sdk:agent -- new --ai "<request>"   # let a model draft the text (uses your Claude Code login)
npm run sdk:agent -- edit <name> --model opus      # change frontmatter fields only (preview; add --write to save)
npm run sdk:agent -- improve <name> --ai "<request>"   # a model rewrites the body (diff preview)
npm run sdk:agent -- new --like <name> --name <copy>   # copy an existing agent
```

## Notes

- The generator lives in `sdk/` and needs `npm install` in this repository. Run the commands from this repository's root.
- A new agent appears in other Claude Code sessions only after the plugin is updated; the installed copy is a cached snapshot.
- Skills and slash commands have their own commands: `/everything-claude-code:new-skill` and `/everything-claude-code:new-command`.
