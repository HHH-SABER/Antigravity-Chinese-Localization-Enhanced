#!/usr/bin/env node
'use strict';

/**
 * Clean-room build-time manifest exporter for desktop-gui.
 * Extracts every patch rule from localize.js + src/build-injection.js + rules/AGENTS.md
 * into desktop-gui/generated/patch-bundle.json.gz without touching disk files or extracted/.
 */

const fs = require('fs');
const Module = require('module');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const ROOT_DIR = path.resolve(__dirname, '..');
const LOCALIZE_JS_PATH = path.join(ROOT_DIR, 'localize.js');
const RULES_PATH = path.join(ROOT_DIR, 'rules', 'AGENTS.md');
const OUTPUT_DIR = path.join(ROOT_DIR, 'desktop-gui', 'generated');
const OUTPUT_PATH = path.join(OUTPUT_DIR, 'patch-bundle.json.gz');

const {
  DOM_TRANSLATOR_INJECTION,
  PROMPT_ENHANCER_PRELOAD_INJECTION,
  PROMPT_ENHANCER_IPC_INJECTION,
} = require(path.join(ROOT_DIR, 'src', 'build-injection'));

const PAYLOADS = {
  dom_translator: DOM_TRANSLATOR_INJECTION.replace(/\r\n?/g, '\n'),
  prompt_enhancer_ui: PROMPT_ENHANCER_PRELOAD_INJECTION.replace(/\r\n?/g, '\n'),
  prompt_enhancer_ipc: PROMPT_ENHANCER_IPC_INJECTION.replace(/\r\n?/g, '\n'),
};

const PAYLOAD_BY_CONTENT = new Map(
  Object.entries(PAYLOADS).map(([key, content]) => [content.trim(), key])
);

function normalizeRelFile(virtualRoot, filePath) {
  const rel = path.relative(virtualRoot, filePath).replace(/\\/g, '/');
  if (rel.startsWith('..')) {
    throw new Error(`Unexpected file path outside virtual root: ${filePath}`);
  }
  return rel;
}

function buildSentinelContent(passMode) {
  // Pass 1 favors primary / v2.40+ branches; Pass 2 favors legacy / fallback branches
  const primaryBranches = [
    'message: "Couldn\'t connect to the SSH host. See the app log.",',
    'function formatRunningAgentsLabel(count) {}',
    'Math.min(offset + position, contextMenu.items.length)',
    '<div class="text">Loading Antigravity</div>',
    'const WINDOW_CONTROL_LABELS = {',
    "font: 14px system-ui, -apple-system, 'Segoe UI', sans-serif;",
    'const BODY_BUTTON_LABELS = {',
    'asks.textContent = `${label} asks:`;',
    'Allow again',
    "s.pauseCause === 'user_takeover'",
    "    items.push({ label: '在中心查看', click: () => a.review(r) });",
    "label: 'Stop all desktop agents'",
    "hubContents.off?.('did-fail-load', handleDidFailLoad);",
    "hubContents.on('did-fail-load', handleDidFailLoad);",
  ];

  const fallbackBranches = [
    'message: "Couldn\'t connect to the SSH host. See the app log.",',
    "minimize: 'Minimize'",
    'font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
    'const BUTTON_LABELS = {',
    "label: 'Stop all desktop agents'",
  ];

  return (passMode === 'primary' ? primaryBranches : fallbackBranches).join('\n') + '\n';
}

function captureOpsForPass(passMode) {
  const virtualRoot = path.join(ROOT_DIR, '__virtual_extract__');
  const recorded = [];
  const writtenVirtualFiles = new Map();

  let localizeSource = fs.readFileSync(LOCALIZE_JS_PATH, 'utf8');

  // Instrument batchPatcher.replace & injectOrUpdate only in memory
  const replaceHookTarget = 'const replaceInFile = batchPatcher.replace;';
  if (!localizeSource.includes(replaceHookTarget)) {
    throw new Error('Could not find replaceInFile assignment in localize.js');
  }
  localizeSource = localizeSource.replace(
    replaceHookTarget,
    `const replaceInFile = (fp, target, replacement) => {
      if (typeof globalThis.__AGY_RECORD_OP__ === 'function') {
        globalThis.__AGY_RECORD_OP__({ op: 'replace', file: fp, target, replacement });
      }
      batchPatcher.replace(fp, target, replacement);
      return true;
    };`
  );

  const injectHookTarget = 'function injectOrUpdate(filePath, content, startMarker, desc, endMarker = null) {';
  if (!localizeSource.includes(injectHookTarget)) {
    throw new Error('Could not find injectOrUpdate declaration in localize.js');
  }
  localizeSource = localizeSource.replace(
    injectHookTarget,
    `function injectOrUpdate(filePath, content, startMarker, desc, endMarker = null) {
      if (typeof globalThis.__AGY_RECORD_OP__ === 'function') {
        globalThis.__AGY_RECORD_OP__({ op: 'inject', file: filePath, content, startMarker, endMarker, desc });
      }`
  );

  const sentinel = buildSentinelContent(passMode);
  const proxyFs = {
    ...fs,
    existsSync(targetPath) {
      if (typeof targetPath === 'string' && targetPath.startsWith(virtualRoot)) {
        return true;
      }
      return fs.existsSync(targetPath);
    },
    readFileSync(targetPath, encoding) {
      if (typeof targetPath === 'string' && targetPath.startsWith(virtualRoot)) {
        if (writtenVirtualFiles.has(targetPath)) {
          return writtenVirtualFiles.get(targetPath);
        }
        return sentinel;
      }
      return fs.readFileSync(targetPath, encoding);
    },
    writeFileSync(targetPath, data) {
      if (typeof targetPath === 'string' && targetPath.startsWith(virtualRoot)) {
        writtenVirtualFiles.set(targetPath, String(data));
        return;
      }
      // Block accidental real disk writes from sandbox
      throw new Error(`Blocked unexpected writeFileSync during manifest export: ${targetPath}`);
    },
    mkdirSync() {},
  };

  const sandboxRequire = Module.createRequire(LOCALIZE_JS_PATH);
  function customRequire(id) {
    if (id === 'fs') return proxyFs;
    return sandboxRequire(id);
  }

  const mod = { exports: {} };
  const context = {
    module: mod,
    exports: mod.exports,
    require: customRequire,
    __filename: LOCALIZE_JS_PATH,
    __dirname: ROOT_DIR,
    process: { ...process, argv: [process.execPath, LOCALIZE_JS_PATH, '--export-manifest'] },
    console,
    Buffer,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    TextDecoder,
    TextEncoder,
    globalThis: null,
  };
  context.global = context;
  context.globalThis = context;

  context.__AGY_RECORD_OP__ = (raw) => {
    const file = normalizeRelFile(virtualRoot, raw.file);
    if (raw.op === 'replace') {
      const opObj = {
        op: 'replace',
        file,
        target: String(raw.target),
        replacement: String(raw.replacement),
      };
      if (
        file === 'dist/utils.js' &&
        (String(raw.target).includes("hubContents.off?.('did-fail-load'") ||
          String(raw.target).includes("hubContents.on('did-fail-load'"))
      ) {
        opObj.requireContains = 'handlePluginSubframeLoad';
      }
      recorded.push(opObj);
    } else if (raw.op === 'inject') {
      const normalized = String(raw.content).replace(/\r\n?/g, '\n').trim();
      const payloadKey = PAYLOAD_BY_CONTENT.get(normalized);
      if (payloadKey) {
        recorded.push({
          op: 'inject',
          file,
          startMarker: String(raw.startMarker),
          endMarker: raw.endMarker ? String(raw.endMarker) : null,
          payloadKey,
          desc: String(raw.desc || ''),
        });
      } else {
        recorded.push({
          op: 'inject_inline',
          file,
          startMarker: String(raw.startMarker),
          endMarker: raw.endMarker ? String(raw.endMarker) : null,
          content: normalized,
          desc: String(raw.desc || ''),
        });
      }
    }
  };

  vm.createContext(context);
  vm.runInContext(localizeSource, context, { filename: 'localize.virtual.js' });

  // Capture the inline preload.js SSH fallback replacement right before DOM_ENGINE_START_MARKER
  recorded.push({
    op: 'replace',
    file: 'dist/preload.js',
    target: 'message: "Couldn\'t connect to the SSH host. See the app log.",',
    replacement: 'message: "无法连接到 SSH 主机。请查看应用日志。",',
    beforeMarker: '// Antigravity 2.0 Chinese Localization Engine',
  });

  mod.exports.applyTranslations(virtualRoot);
  return {
    version: mod.exports.CURRENT_VERSION,
    releaseVersion: mod.exports.RELEASE_VERSION,
    ops: recorded,
  };
}

function dedupeOps(opsList) {
  const seen = new Set();
  const result = [];
  for (const op of opsList) {
    const key = JSON.stringify(op);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(op);
    }
  }
  return result;
}

function main() {
  const pass1 = captureOpsForPass('primary');
  const pass2 = captureOpsForPass('fallback');

  const fullOps = dedupeOps([...pass1.ops, ...pass2.ops]);

  // Sanity assertions
  if (fullOps.length < 250) {
    throw new Error(`Expected >= 250 patch ops, got ${fullOps.length}`);
  }
  const touchedFiles = new Set(fullOps.map((o) => o.file));
  for (const reqFile of [
    'dist/preload.js',
    'dist/ipcHandlers.js',
    'dist/menu.js',
    'dist/tray.js',
    'dist/customWindowControls.js',
    'dist/remote/disconnectedPage.js',
  ]) {
    if (!touchedFiles.has(reqFile)) {
      throw new Error(`Missing expected target file in patch ops: ${reqFile}`);
    }
  }

  const enhancerOnlyOps = [
    {
      op: 'inject',
      file: 'dist/preload.js',
      startMarker: '// Antigravity Prompt Enhancer UI Start',
      endMarker: '// Antigravity Prompt Enhancer UI End',
      payloadKey: 'prompt_enhancer_ui',
      desc: '对话框提示词增强与思考过程翻译 UI',
    },
    {
      op: 'inject',
      file: 'dist/ipcHandlers.js',
      startMarker: '// Antigravity Prompt Enhancer IPC Start',
      endMarker: '// Antigravity Prompt Enhancer IPC End',
      payloadKey: 'prompt_enhancer_ipc',
      desc: '提示词增强与思考过程翻译主进程 IPC 服务',
    },
  ];

  const agentsMd = fs.existsSync(RULES_PATH)
    ? fs.readFileSync(RULES_PATH, 'utf8').replace(/\r\n?/g, '\n')
    : '';
  if (!agentsMd.trim()) {
    throw new Error(`Missing or empty rules/AGENTS.md at ${RULES_PATH}`);
  }

  const bundle = {
    schemaVersion: 1,
    version: pass1.version,
    releaseVersion: pass1.releaseVersion,
    compatibleVersions: ['2.40.0', '2.40.1', '2.41.1', '2.42.0', '2.43.0', '2.43.1'],
    payloads: PAYLOADS,
    fullOps,
    enhancerOnlyOps,
    agentsMd,
  };

  const jsonBytes = Buffer.from(JSON.stringify(bundle), 'utf8');
  const gzBytes = zlib.gzipSync(jsonBytes, { level: 9 });

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, gzBytes);

  console.log(
    `[Manifest] Exported v${bundle.version} (${fullOps.length} fullOps across ${touchedFiles.size} files, ${enhancerOnlyOps.length} enhancerOnlyOps)`
  );
  console.log(
    `[Manifest] Raw JSON: ${(jsonBytes.length / 1024).toFixed(1)} KiB -> Gzip: ${(gzBytes.length / 1024).toFixed(1)} KiB (${OUTPUT_PATH})`
  );
}

main();
