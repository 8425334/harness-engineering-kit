'use strict';

const { spawnSync } = require('node:child_process');
const { findPython } = require('../bin/harness-engineering-kit');

const suites = {
  unit: [['-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py']],
  skill: [['scripts/verify_skill.py', 'engineering', '--source-only'], ['scripts/smoke_test_skills.py']],
};

try {
  const interpreter = findPython();
  const commands = suites[process.argv[2]];
  if (!commands) throw new Error('Choose the unit or skill test suite.');
  for (const command of commands) {
    const result = spawnSync(interpreter.command, [...interpreter.args, ...command], {
      stdio: 'inherit', env: { ...process.env, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' },
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      process.exitCode = result.status ?? 2;
      break;
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
