const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  installRules,
  restoreRules,
  resolvePaths,
} = require('../scripts/install-agent-rules');

function runTests() {
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-rules-test-'));
  try {
    const paths = resolvePaths(tempHome);

    // 1. Fresh install
    const r1 = installRules({ homeDir: tempHome });
    assert.strictEqual(r1.status, 'installed');
    assert.strictEqual(r1.backupFile, null);
    assert.ok(fs.existsSync(paths.targetFile));

    // 2. Idempotent skip when content is identical
    const r2 = installRules({ homeDir: tempHome });
    assert.strictEqual(r2.status, 'unchanged');
    assert.strictEqual(r2.backupFile, null);

    // 3. Backup existing different AGENTS.md before overwriting
    const oldContent = '# Old Custom Rules\nAlways do X.\n';
    fs.writeFileSync(paths.targetFile, oldContent, 'utf8');
    const r3 = installRules({
      homeDir: tempHome,
      now: new Date(2026, 11, 10, 0, 20, 30),
    });
    assert.strictEqual(r3.status, 'updated');
    assert.ok(r3.backupFile && fs.existsSync(r3.backupFile));
    assert.strictEqual(fs.readFileSync(r3.backupFile, 'utf8'), oldContent);
    assert.ok(
      fs.readFileSync(paths.targetFile, 'utf8').includes('# Collaborative Execution & Progress Updates')
    );

    // 4. Restore from latest backup
    const r4 = restoreRules({ homeDir: tempHome });
    assert.strictEqual(r4.status, 'restored');
    assert.strictEqual(fs.readFileSync(paths.targetFile, 'utf8'), oldContent);

    console.log('[PASS] agent-rules.test.js: all 4 assertions passed.');
  } finally {
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
}

runTests();
