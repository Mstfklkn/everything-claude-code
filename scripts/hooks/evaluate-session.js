#!/usr/bin/env node
/**
 * Continuous Learning - Session Evaluator
 *
 * Cross-platform (Windows, macOS, Linux)
 *
 * Decides whether a finished session is long enough to be worth mining for
 * reusable patterns. Used by session-end.js, which records the result in the
 * session note so the next session can surface it; can also run standalone.
 */

const path = require('path');
const os = require('os');
const {
  getLearnedSkillsDir,
  ensureDir,
  readFile,
  readHookInput,
  getUserPrompts,
  log
} = require('../lib/utils');

function loadConfig() {
  const configFile = path.join(__dirname, '..', '..', 'skills', 'continuous-learning', 'config.json');

  let minSessionLength = 10;
  let learnedSkillsPath = getLearnedSkillsDir();

  const configContent = readFile(configFile);
  if (configContent) {
    try {
      const config = JSON.parse(configContent);
      minSessionLength = config.min_session_length || 10;

      if (config.learned_skills_path) {
        learnedSkillsPath = config.learned_skills_path.replace(/^~/, os.homedir());
      }
    } catch {
      // Invalid config, use defaults
    }
  }

  return { minSessionLength, learnedSkillsPath };
}

/**
 * @param {string} transcriptPath - transcript_path from the hook input
 * @returns {{ promptCount: number, minSessionLength: number, candidate: boolean, learnedSkillsPath: string }}
 */
function evaluateSession(transcriptPath) {
  const { minSessionLength, learnedSkillsPath } = loadConfig();
  ensureDir(learnedSkillsPath);

  const promptCount = getUserPrompts(transcriptPath).length;
  return {
    promptCount,
    minSessionLength,
    candidate: promptCount >= minSessionLength,
    learnedSkillsPath
  };
}

async function main() {
  const input = await readHookInput();
  const result = evaluateSession(input.transcript_path);

  if (result.candidate) {
    log(`[ContinuousLearning] Session has ${result.promptCount} messages - evaluate for extractable patterns`);
    log(`[ContinuousLearning] Save learned skills to: ${result.learnedSkillsPath}`);
  } else {
    log(`[ContinuousLearning] Session too short (${result.promptCount} messages), skipping`);
  }

  process.exit(0);
}

if (require.main === module) {
  main().catch(err => {
    console.error('[ContinuousLearning] Error:', err.message);
    process.exit(0);
  });
}

module.exports = { evaluateSession };
