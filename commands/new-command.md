---
description: Design a new slash command interactively. Interviews you, previews the command file, and saves it to commands/ only after you confirm.
---

# New Command Command

Design a new Claude Code command for this repository and save it to the right place in this repo.

Request: $ARGUMENTS

## How This Works

You (Claude) run a short interview, build a spec, show a **preview** produced by the generator, and write the file only after the user confirms. The generator validates everything, so never hand-write the file yourself.

## Steps

1. **Interview** - Ask only for what is missing from the request above:
   - What the command should make Claude do, and a one-line description for the command menu
   - Its purpose in a short paragraph, the ordered steps, and the guardrails
   - Whether it takes an argument (`argumentHint`, for example "[issue-number]"; the request is then passed through as `$ARGUMENTS`)
   - Model, only if the user cares (`sonnet`, `opus`, `haiku`)

2. **Write the spec** - Save it as a JSON file in the scratchpad directory (never in the repo) using these fields: `name` (kebab-case), `description`, `purpose`, `argumentHint`, `steps`, `rules`, `model`. Leave out `allowedTools` unless the user asks for it. Pass the spec with `--from` so that user text is never interpolated into a shell command.

3. **Preview** - Run from the repository root:

   ```bash
   npm run sdk:agent -- new --kind command --from <spec.json>
   ```

   Show the user the preview and any warnings. If the generator reports errors, fix the spec and preview again.

4. **Confirm** - Ask the user to confirm the preview. Only then save it:

   ```bash
   npm run sdk:agent -- new --kind command --from <spec.json> --write
   ```

5. **Verify** - Run `npm run sdk:agent -- validate --kind command <name>` and report the result.

## Safety Rules

- Commands pre-approve no tools by default. Leave `allowedTools` out; a pre-approved tool runs without a permission prompt.
- Never use `--allow-risky-tools` unless the user explicitly asks for it. Explain what the power means first.
- Never use `--force` unless the user explicitly agrees to replace an existing command. Show them what exists with `npm run sdk:agent -- show --kind command <name>` first.
- Never write a file before the user has confirmed the preview.
- Never put secrets, tokens or personal data in the file.

## Other Generator Commands

```bash
npm run sdk:agent -- list --kind command
npm run sdk:agent -- show --kind command <name>
npm run sdk:agent -- validate --kind command
npm run sdk:agent -- new --kind command --ai "<request>"   # let a model draft the text (uses your Claude Code login)
```

## Notes

- The command is saved as `commands/<name>.md` and is invoked as `/everything-claude-code:<name>`.
- The generator lives in `sdk/` and needs `npm install` in this repository. Run the commands from this repository's root.
- A new command appears in other Claude Code sessions only after the plugin is updated; the installed copy is a cached snapshot.
