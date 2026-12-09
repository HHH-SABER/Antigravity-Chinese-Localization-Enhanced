#!/usr/bin/env node
/**
 * Install or restore Antigravity global collaborative rules (AGENTS.md).
 * Target path: ~/.gemini/config/AGENTS.md
 * Automatically backs up any existing different AGENTS.md before overwriting.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

function resolvePaths(homeDir = os.homedir()) {
  const geminiDir = path.join(homeDir, '.gemini');
  const configDir = path.join(geminiDir, 'config');
  return {
    geminiDir,
    configDir,
    targetFile: path.join(configDir, 'AGENTS.md'),
    legacyFile: path.join(geminiDir, 'AGENTS.md'),
    sourceFile: path.resolve(__dirname, '..', 'rules', 'AGENTS.md'),
  };
}

function normalizeText(text) {
  return String(text || '').replace(/\r\n/g, '\n');
}

function installRules(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const dryRun = Boolean(options.dryRun);
  const paths = resolvePaths(homeDir);
  const sourceFile = options.sourceFile || paths.sourceFile;

  if (!fs.existsSync(sourceFile)) {
    throw new Error(`未找到内置规则模板: ${sourceFile}`);
  }

  const desiredContent = normalizeText(fs.readFileSync(sourceFile, 'utf8'));
  const targetExists = fs.existsSync(paths.targetFile);
  const legacyExists = fs.existsSync(paths.legacyFile);

  if (targetExists) {
    const currentContent = normalizeText(fs.readFileSync(paths.targetFile, 'utf8'));
    if (currentContent === desiredContent) {
      return {
        status: 'unchanged',
        targetFile: paths.targetFile,
        backupFile: null,
        legacyWarning: legacyExists ? paths.legacyFile : null,
      };
    }
  }

  let backupFile = null;
  if (!dryRun) {
    fs.mkdirSync(paths.configDir, { recursive: true });
    if (targetExists) {
      backupFile = path.join(
        paths.configDir,
        `AGENTS.md.bak.${formatTimestamp(options.now)}`
      );
      fs.copyFileSync(paths.targetFile, backupFile);
    }
    fs.writeFileSync(paths.targetFile, desiredContent, 'utf8');
  } else if (targetExists) {
    backupFile = path.join(
      paths.configDir,
      `AGENTS.md.bak.${formatTimestamp(options.now)}`
    );
  }

  return {
    status: targetExists ? 'updated' : 'installed',
    targetFile: paths.targetFile,
    backupFile,
    legacyWarning: legacyExists ? paths.legacyFile : null,
  };
}

function findLatestBackup(configDir) {
  if (!fs.existsSync(configDir)) return null;
  const entries = fs
    .readdirSync(configDir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.startsWith('AGENTS.md.bak.'))
    .map((d) => {
      const fullPath = path.join(configDir, d.name);
      const stat = fs.statSync(fullPath);
      return { name: d.name, fullPath, mtimeMs: stat.mtimeMs };
    })
    .sort((a, b) => (b.mtimeMs !== a.mtimeMs ? b.mtimeMs - a.mtimeMs : b.name.localeCompare(a.name)));
  return entries.length > 0 ? entries[0].fullPath : null;
}

function restoreRules(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const paths = resolvePaths(homeDir);
  const latestBackup = findLatestBackup(paths.configDir);

  if (!latestBackup) {
    return { status: 'no_backup', targetFile: paths.targetFile, backupFile: null };
  }

  fs.copyFileSync(latestBackup, paths.targetFile);
  return {
    status: 'restored',
    targetFile: paths.targetFile,
    backupFile: latestBackup,
  };
}

function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    console.log('用法: node scripts/install-agent-rules.js [--restore] [--dry-run]');
    process.exit(0);
  }

  if (args.has('--restore')) {
    const res = restoreRules();
    if (res.status === 'no_backup') {
      console.log(`[提示] 未在 ${path.dirname(res.targetFile)} 找到任何 AGENTS.md.bak.* 备份文件。`);
      process.exit(1);
    }
    console.log(`[成功] 已从备份还原 AGENTS.md: ${res.backupFile} -> ${res.targetFile}`);
    process.exit(0);
  }

  const dryRun = args.has('--dry-run');
  const res = installRules({ dryRun });
  if (res.status === 'unchanged') {
    console.log(`[跳过] 当前全局规则已与套件模板一致，无需重复写入: ${res.targetFile}`);
  } else if (res.status === 'updated') {
    console.log(`[成功] ${dryRun ? '(演练) ' : ''}已备份旧规则并更新 AGENTS.md:`);
    console.log(`       旧规则备份: ${res.backupFile}`);
    console.log(`       当前规则路径: ${res.targetFile}`);
  } else {
    console.log(`[成功] ${dryRun ? '(演练) ' : ''}已安装全局协作规则 AGENTS.md: ${res.targetFile}`);
  }

  if (res.legacyWarning) {
    console.log(`[提示] 检测到旧路径同时存在 ${res.legacyWarning}，为避免规则重复或冲突，建议按需清理或合并。`);
  }
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`[错误] ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  resolvePaths,
  installRules,
  restoreRules,
  findLatestBackup,
};
