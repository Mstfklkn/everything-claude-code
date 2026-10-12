/**
 * Tests for hook scripts
 *
 * Run with: node tests/hooks/hooks.test.js
 *
 * Every script runs with HOME pointed at a temporary directory, so the
 * tests never touch the real ~/.claude.
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execSync, spawn } = require('child_process');

// Test helper
function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    return true;
  } catch (err) {
    console.log(`  ✗ ${name}`);
    console.log(`    Error: ${err.message}`);
    return false;
  }
}

// Async test helper
async function asyncTest(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    return true;
  } catch (err) {
    console.log(`  ✗ ${name}`);
    console.log(`    Error: ${err.message}`);
    return false;
  }
}

// Create a temporary test directory
function createTestDir(prefix = 'hooks-test') {
  const testDir = path.join(os.tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(testDir, { recursive: true });
  return testDir;
}

// Clean up test directory
function cleanupTestDir(testDir) {
  fs.rmSync(testDir, { recursive: true, force: true });
}

const fakeHome = createTestDir('hooks-home');
const notesDir = path.join(fakeHome, '.claude', 'session-notes');

// Run a script with hook input on stdin and capture output
function runScript(scriptPath, input = '', env = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn('node', [scriptPath], {
      env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, ...env },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', data => stdout += data);
    proc.stderr.on('data', data => stderr += data);

    proc.stdin.write(typeof input === 'string' ? input : JSON.stringify(input));
    proc.stdin.end();

    proc.on('close', code => {
      resolve({ code, stdout, stderr });
    });

    proc.on('error', reject);
  });
}

function parseJson(stdout) {
  return stdout.trim() ? JSON.parse(stdout) : {};
}

// Write a transcript with the given user prompts in Claude Code's JSONL format
function writeTranscript(dir, prompts) {
  const transcriptPath = path.join(dir, 'transcript.jsonl');
  const lines = [];
  for (const prompt of prompts) {
    lines.push(JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } }));
    lines.push(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } }));
    lines.push(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'output' }] } }));
  }
  fs.writeFileSync(transcriptPath, lines.join('\n') + '\n');
  return transcriptPath;
}

// Test suite
async function runTests() {
  console.log('\n=== Testing Hook Scripts ===\n');

  let passed = 0;
  let failed = 0;

  const scriptsDir = path.join(__dirname, '..', '..', 'scripts', 'hooks');
  const script = name => path.join(scriptsDir, name);

  // session-end.js tests
  console.log('session-end.js:');

  const projectDir = createTestDir('hooks-project');
  const sessionId = 'aaaa1111-2222-3333-4444-555555555555';

  if (await asyncTest('creates a session note with project and last requests', async () => {
    const transcript = writeTranscript(projectDir, ['add login page', 'fix the failing test']);
    const result = await runScript(script('session-end.js'), {
      session_id: sessionId,
      transcript_path: transcript,
      cwd: projectDir,
      reason: 'prompt_input_exit'
    });
    assert.strictEqual(result.code, 0, `Exit code should be 0, got ${result.code}`);

    const noteFile = fs.readdirSync(notesDir).find(f => f.endsWith('-aaaa1111.tmp'));
    assert.ok(noteFile, 'Session note should be named after the session ID');
    const note = fs.readFileSync(path.join(notesDir, noteFile), 'utf8');
    assert.ok(note.includes(`**Project:** ${projectDir}`), 'Should record the project');
    assert.ok(note.includes('- add login page'), 'Should record user prompts');
    assert.ok(note.includes('- fix the failing test'), 'Should record user prompts');
    assert.ok(note.includes('Not a learning candidate (2/10 prompts)'), 'Should record learning evaluation');
  })) passed++; else failed++;

  if (await asyncTest('keeps hand-written notes when updating', async () => {
    const noteFile = path.join(notesDir, fs.readdirSync(notesDir).find(f => f.endsWith('-aaaa1111.tmp')));
    const content = fs.readFileSync(noteFile, 'utf8').replace('### Notes for Next Session\n-', '### Notes for Next Session\n- remember the auth edge case');
    fs.writeFileSync(noteFile, content);

    const prompts = Array.from({ length: 12 }, (_, i) => `prompt ${i + 1}`);
    await runScript(script('session-end.js'), {
      session_id: sessionId,
      transcript_path: writeTranscript(projectDir, prompts),
      cwd: projectDir
    });

    const note = fs.readFileSync(noteFile, 'utf8');
    assert.ok(note.includes('- remember the auth edge case'), 'Hand-written notes should be kept');
    assert.ok(note.includes('- prompt 12'), 'Last requests should be refreshed');
    assert.ok(!note.includes('- prompt 7\n'), 'Only the last five requests should be listed');
    assert.ok(note.includes('Learning candidate: 12 prompts'), 'Long session should be a learning candidate');
    assert.strictEqual(note.split('<!-- auto:start -->').length, 2, 'Auto block should not be duplicated');
  })) passed++; else failed++;

  // session-start.js tests
  console.log('\nsession-start.js:');

  if (await asyncTest('loads the previous note for the same project into context', async () => {
    const result = await runScript(script('session-start.js'), {
      session_id: 'bbbb2222-0000-0000-0000-000000000000',
      cwd: projectDir,
      source: 'startup'
    });
    assert.strictEqual(result.code, 0, `Exit code should be 0, got ${result.code}`);
    assert.ok(result.stdout.includes('Previous session note for this project'), 'Should announce previous note on stdout');
    assert.ok(result.stdout.includes('remember the auth edge case'), 'Should include the note content');
    assert.ok(result.stdout.includes('Package manager:'), 'Should report package manager');
  })) passed++; else failed++;

  if (await asyncTest('does not load notes from other projects', async () => {
    const otherDir = createTestDir('hooks-other');
    const result = await runScript(script('session-start.js'), { session_id: 'cccc3333', cwd: otherDir });
    assert.ok(!result.stdout.includes('Previous session note'), 'Should not load another project\'s note');
    cleanupTestDir(otherDir);
  })) passed++; else failed++;

  if (await asyncTest('does not load the current session\'s own note', async () => {
    const result = await runScript(script('session-start.js'), { session_id: sessionId, cwd: projectDir, source: 'resume' });
    assert.ok(!result.stdout.includes('Previous session note'), 'Should skip its own note');
  })) passed++; else failed++;

  if (await asyncTest('runs without hook input', async () => {
    const result = await runScript(script('session-start.js'));
    assert.strictEqual(result.code, 0, `Exit code should be 0, got ${result.code}`);
  })) passed++; else failed++;

  // pre-compact.js tests
  console.log('\npre-compact.js:');

  if (await asyncTest('logs compaction and marks the session note', async () => {
    const result = await runScript(script('pre-compact.js'), { session_id: sessionId, trigger: 'manual' });
    assert.strictEqual(result.code, 0, `Exit code should be 0, got ${result.code}`);
    assert.ok(result.stderr.includes('[PreCompact]'), 'Should output PreCompact message');

    const logFile = path.join(notesDir, 'compaction-log.txt');
    assert.ok(fs.readFileSync(logFile, 'utf8').includes('(manual, session aaaa1111'), 'Compaction log should record trigger and session');

    const noteFile = path.join(notesDir, fs.readdirSync(notesDir).find(f => f.endsWith('-aaaa1111.tmp')));
    assert.ok(fs.readFileSync(noteFile, 'utf8').includes('Compaction occurred'), 'Session note should be marked');
  })) passed++; else failed++;

  if (await asyncTest('does not touch other sessions\' notes', async () => {
    const before = fs.readdirSync(notesDir).filter(f => f.endsWith('.tmp'));
    await runScript(script('pre-compact.js'), { session_id: 'dddd4444', trigger: 'auto' });
    const after = fs.readdirSync(notesDir).filter(f => f.endsWith('.tmp'));
    assert.deepStrictEqual(after, before, 'Should not create a note for a session without one');
  })) passed++; else failed++;

  cleanupTestDir(projectDir);

  // suggest-compact.js tests
  console.log('\nsuggest-compact.js:');

  if (await asyncTest('increments a counter per session ID from hook input', async () => {
    const id = 'test-counter-' + Date.now();
    for (let i = 0; i < 3; i++) {
      const result = await runScript(script('suggest-compact.js'), { session_id: id });
      assert.strictEqual(result.code, 0, `Exit code should be 0, got ${result.code}`);
    }

    const counterFile = path.join(os.tmpdir(), `claude-tool-count-${id}`);
    const count = parseInt(fs.readFileSync(counterFile, 'utf8').trim(), 10);
    assert.strictEqual(count, 3, `Counter should be 3, got ${count}`);
    fs.unlinkSync(counterFile);
  })) passed++; else failed++;

  if (await asyncTest('suggests compact to the user at threshold', async () => {
    const id = 'test-threshold-' + Date.now();
    const counterFile = path.join(os.tmpdir(), `claude-tool-count-${id}`);
    fs.writeFileSync(counterFile, '49');

    const result = await runScript(script('suggest-compact.js'), { session_id: id }, { COMPACT_THRESHOLD: '50' });
    assert.ok(parseJson(result.stdout).systemMessage.includes('50 tool calls reached'), 'Should suggest compact at threshold');
    fs.unlinkSync(counterFile);
  })) passed++; else failed++;

  // evaluate-session.js tests
  console.log('\nevaluate-session.js:');

  if (await asyncTest('runs without error when no transcript', async () => {
    const result = await runScript(script('evaluate-session.js'));
    assert.strictEqual(result.code, 0, `Exit code should be 0, got ${result.code}`);
  })) passed++; else failed++;

  if (await asyncTest('skips short sessions, counting only real prompts', async () => {
    const testDir = createTestDir();
    const transcript = writeTranscript(testDir, Array(5).fill('test'));
    const result = await runScript(script('evaluate-session.js'), { transcript_path: transcript });
    assert.ok(result.stderr.includes('Session too short (5 messages)'), 'Should not count tool results as prompts');
    cleanupTestDir(testDir);
  })) passed++; else failed++;

  if (await asyncTest('processes sessions with enough messages', async () => {
    const testDir = createTestDir();
    const transcript = writeTranscript(testDir, Array(15).fill('test'));
    const result = await runScript(script('evaluate-session.js'), { transcript_path: transcript });
    assert.ok(result.stderr.includes('15 messages'), 'Should report message count');
    cleanupTestDir(testDir);
  })) passed++; else failed++;

  // pre-bash.js tests
  console.log('\npre-bash.js:');

  const bash = command => ({ tool_name: 'Bash', tool_input: { command } });

  if (await asyncTest('blocks dev servers outside tmux with exit code 2', async () => {
    const result = await runScript(script('pre-bash.js'), bash('npm run dev'));
    assert.strictEqual(result.code, 2, `Exit code should be 2, got ${result.code}`);
    assert.ok(result.stderr.includes('BLOCKED'), 'Should explain the block');
  })) passed++; else failed++;

  if (await asyncTest('allows dev servers started through tmux', async () => {
    const result = await runScript(script('pre-bash.js'), bash('tmux new-session -d -s dev "npm run dev"'));
    assert.strictEqual(result.code, 0, `Exit code should be 0, got ${result.code}`);
  })) passed++; else failed++;

  if (await asyncTest('only blocks dev servers that are actually run', async () => {
    const harmless = [
      'grep "npm run dev" README.md',
      'git commit -m "docs: mention yarn dev"',
      'npm run dev:build',
      'echo tmux; echo done'
    ];
    for (const command of harmless) {
      const result = await runScript(script('pre-bash.js'), bash(command));
      assert.strictEqual(result.code, 0, `"${command}" should pass, got exit ${result.code}`);
    }

    const sneaky = ['echo tmux; npm run dev', 'cd app && PORT=3000 pnpm dev', 'npm run dev | cat'];
    for (const command of sneaky) {
      const result = await runScript(script('pre-bash.js'), bash(command));
      assert.strictEqual(result.code, 2, `"${command}" should be blocked, got exit ${result.code}`);
    }
  })) passed++; else failed++;

  if (await asyncTest('reminds about tmux and git push review', async () => {
    const tmux = await runScript(script('pre-bash.js'), bash('npm install'), { TMUX: '' });
    assert.ok(parseJson(tmux.stdout).systemMessage.includes('tmux'), 'Should remind about tmux');

    const push = await runScript(script('pre-bash.js'), bash('git push origin main'));
    assert.ok(parseJson(push.stdout).systemMessage.includes('Review changes before push'), 'Should remind before push');
  })) passed++; else failed++;

  if (await asyncTest('stays silent for ordinary commands', async () => {
    const result = await runScript(script('pre-bash.js'), bash('ls -la'));
    assert.strictEqual(result.code, 0);
    assert.strictEqual(result.stdout.trim(), '', 'Should print nothing');
  })) passed++; else failed++;

  // doc-blocker.js tests
  console.log('\ndoc-blocker.js:');

  const docDir = createTestDir('hooks-docs');
  const write = file => ({ tool_name: 'Write', cwd: docDir, tool_input: { file_path: path.join(docDir, file), content: 'x' } });

  if (await asyncTest('blocks new stray .md files with exit code 2', async () => {
    const result = await runScript(script('doc-blocker.js'), write('NOTES.md'));
    assert.strictEqual(result.code, 2, `Exit code should be 2, got ${result.code}`);
  })) passed++; else failed++;

  if (await asyncTest('allows well-known docs, content directories and existing files', async () => {
    for (const file of ['README.md', 'CHANGELOG.md', 'skills/learned/pattern.md', 'docs/CODEMAPS/api.md', 'commands/new.md']) {
      const result = await runScript(script('doc-blocker.js'), write(file));
      assert.strictEqual(result.code, 0, `${file} should be allowed, got exit ${result.code}`);
    }

    fs.writeFileSync(path.join(docDir, 'EXISTING.md'), 'old');
    const existing = await runScript(script('doc-blocker.js'), write('EXISTING.md'));
    assert.strictEqual(existing.code, 0, 'Rewriting an existing file should be allowed');

    const code = await runScript(script('doc-blocker.js'), write('index.ts'));
    assert.strictEqual(code.code, 0, 'Non-Markdown files should be allowed');
  })) passed++; else failed++;

  if (await asyncTest('allows a translated README with a language code, but not look-alikes', async () => {
    for (const file of ['README.en.md', 'README.tr.md', 'README.pt-BR.md']) {
      const result = await runScript(script('doc-blocker.js'), write(file));
      assert.strictEqual(result.code, 0, `${file} should be allowed, got exit ${result.code}`);
    }
    for (const file of ['README.notes.md', 'README.en.draft.md', 'README-en.md', 'README.e.md', 'READMEen.md']) {
      const result = await runScript(script('doc-blocker.js'), write(file));
      assert.strictEqual(result.code, 2, `${file} should be blocked, got exit ${result.code}`);
    }
  })) passed++; else failed++;

  if (await asyncTest('only exempts directories inside the project', async () => {
    // A project living under a directory named "skills" gets no blanket exemption
    const nested = path.join(docDir, 'skills', 'app');
    fs.mkdirSync(nested, { recursive: true });
    const stray = await runScript(script('doc-blocker.js'), {
      cwd: nested,
      tool_input: { file_path: path.join(nested, 'NOTES.md') }
    });
    assert.strictEqual(stray.code, 2, `Should block, got exit ${stray.code}`);

    const outside = await runScript(script('doc-blocker.js'), {
      cwd: nested,
      tool_input: { file_path: path.join(docDir, 'skills', 'OTHER.md') }
    });
    assert.strictEqual(outside.code, 2, 'Files outside the project get no directory exemption');

    const relative = await runScript(script('doc-blocker.js'), {
      cwd: nested,
      tool_input: { file_path: 'docs/guide.md' }
    });
    assert.strictEqual(relative.code, 0, 'docs/ inside the project should be allowed');
  })) passed++; else failed++;

  cleanupTestDir(docDir);

  // post-bash.js tests
  console.log('\npost-bash.js:');

  if (await asyncTest('reports the PR URL and review command', async () => {
    const result = await runScript(script('post-bash.js'), {
      tool_name: 'Bash',
      tool_input: { command: 'gh pr create --fill' },
      tool_response: { stdout: 'https://github.com/acme/app/pull/42\n', stderr: '' }
    });
    const message = parseJson(result.stdout).systemMessage;
    assert.ok(message.includes('https://github.com/acme/app/pull/42'), 'Should report PR URL');
    assert.ok(message.includes('gh pr review 42 --repo acme/app'), 'Should give review command');
  })) passed++; else failed++;

  // post-edit.js tests
  console.log('\npost-edit.js:');

  const editDir = createTestDir('hooks-edit');

  if (await asyncTest('returns console.log warnings to Claude', async () => {
    const file = path.join(editDir, 'app.js');
    fs.writeFileSync(file, 'const a = 1;\nconsole.log(a);\n');
    const result = await runScript(script('post-edit.js'), { tool_name: 'Edit', tool_input: { file_path: file } });
    assert.strictEqual(result.code, 0, `Exit code should be 0, got ${result.code}`);
    const context = parseJson(result.stdout).hookSpecificOutput.additionalContext;
    assert.ok(context.includes('console.log found'), 'Should warn about console.log');
    assert.ok(context.includes('2: console.log(a);'), 'Should include the line number');
  })) passed++; else failed++;

  if (await asyncTest('ignores non-JS files', async () => {
    const file = path.join(editDir, 'notes.py');
    fs.writeFileSync(file, 'print("console.log")\n');
    const result = await runScript(script('post-edit.js'), { tool_name: 'Edit', tool_input: { file_path: file } });
    assert.strictEqual(result.stdout.trim(), '', 'Should print nothing');
  })) passed++; else failed++;

  cleanupTestDir(editDir);

  // stop-check.js tests
  console.log('\nstop-check.js:');

  if (await asyncTest('warns about console.log in modified files of the session\'s repo', async () => {
    const repo = createTestDir('hooks-repo');
    const git = cmd => execSync(`git -c user.name=t -c user.email=t@t ${cmd}`, { cwd: repo, stdio: 'pipe' });
    git('init -q');
    fs.writeFileSync(path.join(repo, 'a.js'), 'const a = 1;\n');
    git('add a.js');
    git('commit -q -m init');
    fs.writeFileSync(path.join(repo, 'a.js'), 'const a = 1;\nconsole.log(a);\n');

    const result = await runScript(script('stop-check.js'), { cwd: repo });
    assert.ok(parseJson(result.stdout).systemMessage.includes('console.log found in a.js'), 'Should flag a.js');
    cleanupTestDir(repo);
  })) passed++; else failed++;

  if (await asyncTest('also checks new untracked files, even before the first commit', async () => {
    const repo = createTestDir('hooks-repo-untracked');
    execSync('git init -q', { cwd: repo, stdio: 'pipe' });
    fs.writeFileSync(path.join(repo, 'fresh.ts'), 'console.log(1);\n');

    const result = await runScript(script('stop-check.js'), { cwd: repo });
    assert.ok(parseJson(result.stdout).systemMessage.includes('console.log found in fresh.ts'), 'Should flag fresh.ts');
    cleanupTestDir(repo);
  })) passed++; else failed++;

  if (await asyncTest('skips tests/, scripts/ and comment-only mentions', async () => {
    const repo = createTestDir('hooks-repo-exempt');
    const git = cmd => execSync(`git -c user.name=t -c user.email=t@t ${cmd}`, { cwd: repo, stdio: 'pipe' });
    fs.mkdirSync(path.join(repo, 'tests'));
    fs.mkdirSync(path.join(repo, 'scripts'));
    const files = ['tests/a.js', 'scripts/b.js', 'c.test.ts', 'd.js'];
    files.forEach(f => fs.writeFileSync(path.join(repo, f), 'const a = 1;\n'));
    git('init -q');
    git('add .');
    git('commit -q -m init');
    fs.writeFileSync(path.join(repo, 'tests/a.js'), 'console.log(1);\n');
    fs.writeFileSync(path.join(repo, 'scripts/b.js'), 'console.log(1);\n');
    fs.writeFileSync(path.join(repo, 'c.test.ts'), 'console.log(1);\n');
    fs.writeFileSync(path.join(repo, 'd.js'), '// never use console.log here\nconst a = 1;\n');

    const result = await runScript(script('stop-check.js'), { cwd: repo });
    assert.strictEqual(result.stdout.trim(), '', `Should print nothing, got: ${result.stdout}`);
    cleanupTestDir(repo);
  })) passed++; else failed++;

  if (await asyncTest('stays silent outside a git repo', async () => {
    const dir = createTestDir('hooks-nogit');
    const result = await runScript(script('stop-check.js'), { cwd: dir });
    assert.strictEqual(result.code, 0);
    assert.strictEqual(result.stdout.trim(), '', 'Should print nothing');
    cleanupTestDir(dir);
  })) passed++; else failed++;

  // hooks.json validation
  console.log('\nhooks.json Validation:');

  const hooksPath = path.join(__dirname, '..', '..', 'hooks', 'hooks.json');
  const allHooks = () => {
    const hooks = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
    return Object.values(hooks.hooks).flat();
  };

  if (test('hooks.json is valid JSON', () => {
    JSON.parse(fs.readFileSync(hooksPath, 'utf8')); // Will throw if invalid
  })) passed++; else failed++;

  if (test('hooks.json has required event types', () => {
    const hooks = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));

    assert.ok(hooks.hooks.PreToolUse, 'Should have PreToolUse hooks');
    assert.ok(hooks.hooks.PostToolUse, 'Should have PostToolUse hooks');
    assert.ok(hooks.hooks.SessionStart, 'Should have SessionStart hooks');
    assert.ok(hooks.hooks.SessionEnd, 'Should have SessionEnd hooks');
    assert.ok(hooks.hooks.Stop, 'Should have Stop hooks');
    assert.ok(hooks.hooks.PreCompact, 'Should have PreCompact hooks');
  })) passed++; else failed++;

  if (test('matchers are tool-name patterns, not expressions', () => {
    for (const entry of allHooks()) {
      assert.ok(
        /^[A-Za-z|*]+$/.test(entry.matcher),
        `Matcher should be a tool-name pattern like "Bash" or "Edit|Write": ${entry.matcher}`
      );
    }
  })) passed++; else failed++;

  if (test('all hook commands run existing scripts via CLAUDE_PLUGIN_ROOT', () => {
    const root = path.join(__dirname, '..', '..');
    for (const entry of allHooks()) {
      for (const hook of entry.hooks) {
        const match = hook.command.match(/^node "\$\{CLAUDE_PLUGIN_ROOT\}\/(scripts\/hooks\/[\w-]+\.js)"$/);
        assert.ok(match, `Hook should run a script under CLAUDE_PLUGIN_ROOT: ${hook.command.substring(0, 80)}`);
        assert.ok(fs.existsSync(path.join(root, match[1])), `Script should exist: ${match[1]}`);
      }
    }
  })) passed++; else failed++;

  cleanupTestDir(fakeHome);

  // Summary
  console.log('\n=== Test Results ===');
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  console.log(`Total:  ${passed + failed}\n`);

  process.exit(failed > 0 ? 1 : 0);
}

runTests();
