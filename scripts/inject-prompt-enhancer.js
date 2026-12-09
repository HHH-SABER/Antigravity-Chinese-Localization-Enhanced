'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { isAppRunningStrict, stopAntigravityProcesses } = require('../process-check');

const ROOT_DIR = path.resolve(__dirname, '..');
const UI_SOURCE_PATH = path.join(ROOT_DIR, 'src', 'prompt-enhancer-ui.js');
const IPC_SOURCE_PATH = path.join(ROOT_DIR, 'src', 'prompt-enhancer-ipc.js');

const UI_START_MARKER = '// Antigravity Prompt Enhancer UI Start';
const UI_END_MARKER = '// Antigravity Prompt Enhancer UI End';
const IPC_START_MARKER = '// Antigravity Prompt Enhancer IPC Start';
const IPC_END_MARKER = '// Antigravity Prompt Enhancer IPC End';
const ASAR_PACKAGE_SPEC = '@electron/asar@3.2.18';
const ASAR_PINNED_VERSION = ASAR_PACKAGE_SPEC.split('@').pop();

function readMarkerPayload(filePath, startMarker, endMarker, label) {
  const src = fs.readFileSync(filePath, 'utf8').replace(/\r\n?/g, '\n').trim();
  if (!src.includes(startMarker) || !src.includes(endMarker)) {
    throw new Error(`${label} 缺少起止标记 (${startMarker} / ${endMarker})`);
  }
  return src;
}

function injectOrUpdateBlock(filePath, content, startMarker, endMarker, desc) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`找不到要修改的文件: ${filePath}`);
  }
  const normalized = String(content).replace(/\r\n?/g, '\n');
  let existing = fs.readFileSync(filePath, 'utf8').replace(/\r\n?/g, '\n');
  const startIdx = existing.indexOf(startMarker);
  if (startIdx !== -1) {
    const before = existing.slice(0, startIdx).trimEnd();
    let after = '';
    const endIdx = existing.indexOf(endMarker, startIdx);
    if (endIdx !== -1) {
      const trailing = existing.slice(endIdx + endMarker.length).replace(/^\n+/, '');
      if (trailing) after = '\n\n' + trailing;
    }
    existing = before + '\n\n' + normalized + after;
    if (!existing.endsWith('\n')) existing += '\n';
    fs.writeFileSync(filePath, existing, 'utf8');
    console.log(`[提示词增强] 已更新 ${path.basename(filePath)} 中的 ${desc}。`);
  } else {
    const base = existing.trimEnd();
    let updated = base ? base + '\n\n' + normalized : normalized;
    if (!updated.endsWith('\n')) updated += '\n';
    fs.writeFileSync(filePath, updated, 'utf8');
    console.log(`[提示词增强] 已向 ${path.basename(filePath)} 注入 ${desc}。`);
  }
}

function applyPromptEnhancerOnly(targetExtractDir) {
  if (!targetExtractDir) {
    throw new Error('必须指定解包目录 targetExtractDir');
  }
  const uiPayload = readMarkerPayload(UI_SOURCE_PATH, UI_START_MARKER, UI_END_MARKER, 'prompt-enhancer-ui.js');
  const ipcPayload = readMarkerPayload(IPC_SOURCE_PATH, IPC_START_MARKER, IPC_END_MARKER, 'prompt-enhancer-ipc.js');

  const preloadPath = path.join(targetExtractDir, 'dist', 'preload.js');
  const ipcPath = path.join(targetExtractDir, 'dist', 'ipcHandlers.js');

  injectOrUpdateBlock(preloadPath, uiPayload, UI_START_MARKER, UI_END_MARKER, '提示词增强与思考过程翻译 UI');
  injectOrUpdateBlock(ipcPath, ipcPayload, IPC_START_MARKER, IPC_END_MARKER, '提示词增强与思考过程翻译主进程 IPC 服务');
}

function resolveDefaultAppDir() {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'Programs', 'antigravity');
  }
  if (process.platform === 'darwin') {
    const userApp = path.join(os.homedir(), 'Applications', 'Antigravity.app');
    if (fs.existsSync(userApp)) return userApp;
    return '/Applications/Antigravity.app';
  }
  const candidates = ['/opt/Antigravity', '/usr/lib/antigravity', path.join(os.homedir(), '.local', 'share', 'antigravity')];
  return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

function getResourcesDir(appDir) {
  const upper = path.join(appDir, 'Resources');
  const lower = path.join(appDir, 'resources');
  if (process.platform === 'darwin') {
    return fs.existsSync(upper) ? upper : (fs.existsSync(lower) ? lower : upper);
  }
  return fs.existsSync(lower) ? lower : (fs.existsSync(upper) ? upper : lower);
}

function resolveCachedAsarCliJs() {
  try {
    if (require('@electron/asar/package.json').version === ASAR_PINNED_VERSION) {
      return require.resolve('@electron/asar/bin/asar.js');
    }
  } catch (_) {}
  const cacheRoots = [];
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    cacheRoots.push(path.join(process.env.LOCALAPPDATA, 'npm-cache', '_npx'));
  }
  cacheRoots.push(path.join(os.homedir(), '.npm', '_npx'));
  for (const root of cacheRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      for (const d of fs.readdirSync(root)) {
        const pkgRoot = path.join(root, d, 'node_modules', '@electron', 'asar');
        const cli = path.join(pkgRoot, 'bin', 'asar.js');
        const pkg = path.join(pkgRoot, 'package.json');
        if (fs.existsSync(cli) && fs.existsSync(pkg)) {
          try {
            if (JSON.parse(fs.readFileSync(pkg, 'utf8')).version === ASAR_PINNED_VERSION) {
              return cli;
            }
          } catch (_) {}
        }
      }
    } catch (_) {}
  }
  return null;
}

function resolveNpxCliJs() {
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
  ];
  if (process.platform === 'win32') {
    if (process.env.APPDATA) {
      candidates.push(path.join(process.env.APPDATA, 'npm', 'node_modules', 'npm', 'bin', 'npx-cli.js'));
    }
    if (process.env.ProgramFiles) {
      candidates.push(path.join(process.env.ProgramFiles, 'nodejs', 'node_modules', 'npm', 'bin', 'npx-cli.js'));
    }
    try {
      const out = execFileSync('where.exe', ['npx.cmd'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
      for (const line of String(out).split(/\r?\n/)) {
        const t = line.trim();
        if (!t) continue;
        const binDir = path.dirname(t);
        candidates.push(path.join(binDir, 'node_modules', 'npm', 'bin', 'npx-cli.js'));
        candidates.push(path.join(binDir, '..', 'node_modules', 'npm', 'bin', 'npx-cli.js'));
      }
    } catch (_) {}
  }
  return candidates.find((c) => fs.existsSync(c)) || null;
}

function runAsarCli(asarArgs) {
  const cached = resolveCachedAsarCliJs();
  if (cached) {
    execFileSync(process.execPath, [cached, ...asarArgs], { cwd: ROOT_DIR, stdio: 'pipe', timeout: 180000 });
    return;
  }
  const npxCli = resolveNpxCliJs();
  if (npxCli) {
    execFileSync(process.execPath, [npxCli, '--yes', ASAR_PACKAGE_SPEC, ...asarArgs], { cwd: ROOT_DIR, stdio: 'pipe', timeout: 180000 });
    return;
  }
  if (process.platform === 'win32') {
    throw new Error('未找到可用的 @electron/asar 缓存或 npx-cli.js，请确认 Node.js / npm 安装完整。');
  }
  execFileSync('npx', ['--yes', ASAR_PACKAGE_SPEC, ...asarArgs], { cwd: ROOT_DIR, stdio: 'pipe', timeout: 180000 });
}

async function stopAndWaitExit(timeoutMs = 5000) {
  try {
    stopAntigravityProcesses();
  } catch (_) {}
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isAppRunningStrict()) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  if (isAppRunningStrict()) {
    throw new Error('关闭 Antigravity 进程超时，已中止写入以保护客户端完整性。');
  }
}

async function installPromptEnhancerNow(appDir) {
  const resourcesDir = getResourcesDir(appDir);
  const asarPath = path.join(resourcesDir, 'app.asar');
  const backupPath = path.join(resourcesDir, 'app.asar.bak');
  if (!fs.existsSync(asarPath)) {
    throw new Error(`未找到 Antigravity 核心包: ${asarPath}`);
  }
  await stopAndWaitExit(5000);

  if (!fs.existsSync(backupPath)) {
    const bakStage = path.join(resourcesDir, `.app.asar.bak-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.stage`);
    fs.copyFileSync(asarPath, bakStage, fs.constants.COPYFILE_EXCL);
    fs.renameSync(bakStage, backupPath);
    console.log(`[提示词增强] 已创建原版备份: ${backupPath}`);
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pe-only-'));
  const extractDir = path.join(tmpRoot, 'extracted');
  const tempAsar = path.join(tmpRoot, 'app.asar.temp');
  const stageAsar = path.join(resourcesDir, `app.asar.stage-${process.pid}-${Date.now()}`);
  try {
    console.log('[提示词增强] 正在解包 app.asar...');
    runAsarCli(['extract', asarPath, extractDir]);
    applyPromptEnhancerOnly(extractDir);
    console.log('[提示词增强] 正在重新打包 app.asar...');
    runAsarCli(['pack', extractDir, tempAsar, '--unpack-dir', '**/chrome-devtools-mcp/**']);
    if (isAppRunningStrict()) {
      throw new Error('检测到 Antigravity 已重新启动，已中止覆写。');
    }
    fs.copyFileSync(tempAsar, stageAsar, fs.constants.COPYFILE_EXCL);
    fs.renameSync(stageAsar, asarPath);
    console.log(`[提示词增强] 部署成功: ${asarPath}`);
  } catch (err) {
    try { if (fs.existsSync(stageAsar)) fs.unlinkSync(stageAsar); } catch (_) {}
    throw err;
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let appDir = resolveDefaultAppDir();
  const dirFlagIdx = args.indexOf('--app-dir');
  if (dirFlagIdx !== -1 && args[dirFlagIdx + 1]) {
    appDir = path.resolve(args[dirFlagIdx + 1]);
  }
  const applyIdx = args.indexOf('--apply-only');
  if (applyIdx !== -1) {
    const targetDir = args[applyIdx + 1] ? path.resolve(args[applyIdx + 1]) : path.join(ROOT_DIR, 'extracted');
    applyPromptEnhancerOnly(targetDir);
  } else if (args.includes('--now')) {
    installPromptEnhancerNow(appDir).catch((err) => {
      console.error(`[提示词增强] 安装失败: ${err && err.message ? err.message : err}`);
      process.exit(1);
    });
  } else {
    console.log('用法:');
    console.log('  node scripts/inject-prompt-enhancer.js --now [--app-dir <路径>]');
    console.log('  node scripts/inject-prompt-enhancer.js --apply-only <解包目录>');
    process.exit(1);
  }
}

module.exports = {
  applyPromptEnhancerOnly,
  installPromptEnhancerNow,
  resolveDefaultAppDir,
  getResourcesDir,
};
