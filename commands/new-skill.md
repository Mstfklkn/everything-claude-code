---
description: Design a new skill interactively. Interviews you, previews the skill file, and saves it to skills/ only after you confirm.
---

# New Skill Command

Design a new Claude Code skill for this repository and save it to the right place in this repo.

Request: $ARGUMENTS

## How This Works

You (Claude) run a short interview, build a spec, show a **preview** produced by the generator, and write the file only after the user confirms. The generator validates everything, so never hand-write the file yourself.

## Steps

1. **Interview** - Ask only for what is missing from the request above:
   - What the skill does, and when Claude should use it (the description starts with "Use this skill when ...")
   - Its purpose in a short paragraph
   - The situations that should activate it, the ordered steps, and the guardrails
   - Whether it should only run when the user asks by name (`disableModelInvocation`)

2. **Write the spec** - Save it as a JSON file in the scratchpad directory (never in the repo) using these fields: `name` (kebab-case), `description`, `purpose`, `whenToUse`, `steps`, `rules`, `disableModelInvocation`. Leave out `allowedTools` unless the user asks for it. Pass the spec with `--from` so that user text is never interpolated into a shell command.

3. **Preview** - Run from the repository root:

   ```bash
   npm run sdk:agent -- new --kind skill --from <spec.json>
   ```

   Show the user the preview and any warnings. If the generator reports errors, fix the spec and preview again.

4. **Confirm** - Ask the user to confirm the preview. Only then save it:

   ```bash
   npm run sdk:agent -- new --kind skill --from <spec.json> --write
   ```

5. **Verify** - Run `npm run sdk:agent -- validate --kind skill <name>` and report the result.

## Safety Rules

- Skills pre-approve no tools by default. Leave `allowedTools` out; a pre-approved tool runs without a permission prompt.
- Never use `--allow-risky-tools` unless the user explicitly asks for it. Explain what the power means first.
- Never use `--force` unless the user explicitly agrees to replace an existing skill. Show them what exists with `npm run sdk:agent -- show --kind skill <name>` first.
- Never write a file before the user has confirmed the preview.
- Never put secrets, tokens or personal data in the file.

## Other Generator Commands

```bash
npm run sdk:agent -- list --kind skill
npm run sdk:agent -- show --kind skill <name>
npm run sdk:agent -- validate --kind skill
npm run sdk:agent -- new --kind skill --ai "<request>"   # let a model draft the text (uses your Claude Code login)
```

## Notes

- The skill is saved as `skills/<name>/SKILL.md`.
- The generator lives in `sdk/` and needs `npm install` in this repository. Run the commands from this repository's root.
- A new skill appears in other Claude Code sessions only after the plugin is updated; the installed copy is a cached snapshot.
