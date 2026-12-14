'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const {
  PROMPT_ENHANCER_PRELOAD_INJECTION,
  PROMPT_ENHANCER_IPC_INJECTION,
} = require('../src/build-injection');
const { applyTranslations } = require('../localize');

const ROOT = path.resolve(__dirname, '..');

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, ent.name);
    const destPath = path.join(dest, ent.name);
    if (ent.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function loadIpcModule(options = {}) {
  let exportsBag = null;
  const handlers = new Map();
  const userDataDir = options.userDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pe-ipc-'));

  const mockElectron = {
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    app: {
      getPath(name) {
        assert.equal(name, 'userData');
        return userDataDir;
      },
    },
    net: options.net,
  };

  const sandbox = {
    console,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: options.fetch || (async () => { throw new Error('unexpected fetch'); }),
    require(id) {
      if (id === 'electron') return mockElectron;
      if (id === 'fs') return fs;
      if (id === 'path') return path;
      throw new Error(`Unexpected require: ${id}`);
    },
    globalThis: null,
  };
  sandbox.globalThis = sandbox;
  sandbox.__AGY_PROMPT_ENHANCER_IPC_TEST_HOOK__ = (bag) => {
    exportsBag = bag;
  };

  vm.runInNewContext(PROMPT_ENHANCER_IPC_INJECTION, sandbox, { filename: 'prompt-enhancer-ipc.js' });
  return { exportsBag, handlers, userDataDir };
}

function createMockDom() {
  class MockElement {
    constructor(tagName, attrs = {}, children = []) {
      this.nodeType = 1;
      this.tagName = String(tagName).toUpperCase();
      this.attributes = Object.assign({}, attrs);
      this.childNodes = [];
      this.children = [];
      this.parentElement = null;
      this.parentNode = null;
      this.listeners = new Map();
      this.style = {};
      this.disabled = false;
      this.value = '';
      this._textContent = '';
      this._innerHTML = '';
      const classes = String(attrs.class || '').split(/\s+/).filter(Boolean);
      this.classList = {
        contains: (name) => classes.includes(name),
        add: (...names) => {
          for (const n of names) {
            if (n && !classes.includes(n)) classes.push(n);
          }
          this.attributes.class = classes.join(' ');
        },
      };
      for (const ch of children) {
        this.appendChild(ch);
      }
    }

    get isContentEditable() {
      return this.attributes.contenteditable === 'true';
    }

    get textContent() {
      if (this.childNodes.length === 0) return this._textContent;
      return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
    }

    set textContent(val) {
      this.childNodes = [];
      this.children = [];
      this._textContent = String(val ?? '');
    }

    get innerText() {
      return this.textContent;
    }

    set innerText(val) {
      this.textContent = val;
    }

    get innerHTML() {
      return this._innerHTML;
    }

    set innerHTML(val) {
      this._innerHTML = String(val ?? '');
    }

    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name);
    }

    getAttribute(name) {
      return this.hasAttribute(name) ? this.attributes[name] : null;
    }

    setAttribute(name, val) {
      this.attributes[name] = String(val);
    }

    removeAttribute(name) {
      delete this.attributes[name];
    }

    appendChild(child) {
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      child.parentElement = this;
      child.parentNode = this;
      this.childNodes.push(child);
      if (child.nodeType === 1) {
        this.children.push(child);
      }
      return child;
    }

    insertBefore(newNode, refNode) {
      if (!refNode) return this.appendChild(newNode);
      if (newNode.parentNode && typeof newNode.parentNode.removeChild === 'function') {
        newNode.parentNode.removeChild(newNode);
      }
      newNode.parentElement = this;
      newNode.parentNode = this;
      const idx = this.childNodes.indexOf(refNode);
      if (idx === -1) {
        this.childNodes.push(newNode);
      } else {
        this.childNodes.splice(idx, 0, newNode);
      }
      if (newNode.nodeType === 1) {
        const cIdx = this.children.indexOf(refNode);
        if (cIdx === -1) {
          this.children.push(newNode);
        } else {
          this.children.splice(cIdx, 0, newNode);
        }
      }
      return newNode;
    }

    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) this.childNodes.splice(idx, 1);
      const cIdx = this.children.indexOf(child);
      if (cIdx !== -1) this.children.splice(cIdx, 1);
      child.parentElement = null;
      child.parentNode = null;
      return child;
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }

    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    }

    async trigger(type, event = {}) {
      const list = this.listeners.get(type) || [];
      for (const fn of list) {
        await fn(event);
      }
    }

    contains(node) {
      if (node === this) return true;
      for (const ch of this.childNodes) {
        if (ch === node) return true;
        if (ch.nodeType === 1 && ch.contains(node)) return true;
      }
      return false;
    }

    focus() {}

    dispatchEvent(evt) {
      const type = evt && evt.type;
      if (!type) return true;
      const list = this.listeners.get(type) || [];
      for (const fn of list) {
        fn(evt);
      }
      return true;
    }

    querySelectorAll(selector) {
      const selectors = selector.split(',').map((s) => s.trim()).filter(Boolean);
      const all = [];
      const walk = (node) => {
        for (const ch of node.childNodes) {
          if (ch.nodeType === 1) {
            all.push(ch);
            walk(ch);
          }
        }
      };
      walk(this);
      return all.filter((el) => selectors.some((sel) => matchesSimpleSelector(el, sel)));
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }

    closest(selector) {
      const selectors = selector.split(',').map((s) => s.trim()).filter(Boolean);
      let cur = this;
      while (cur) {
        if (selectors.some((sel) => matchesSimpleSelector(cur, sel))) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
  }

  function matchesSimpleSelector(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    let rest = sel.trim();
    const tagMatch = rest.match(/^([a-zA-Z0-9_-]+)/);
    if (tagMatch) {
      if (el.tagName !== tagMatch[1].toUpperCase()) return false;
      rest = rest.slice(tagMatch[1].length);
    }
    const classMatches = rest.match(/\.[a-zA-Z0-9_-]+/g) || [];
    for (const cls of classMatches) {
      if (!el.classList.contains(cls.slice(1))) return false;
      rest = rest.replace(cls, '');
    }
    const attrRe = /\[([^\]=]+)(?:="([^"]*)")?\]/g;
    let m;
    while ((m = attrRe.exec(rest)) !== null) {
      const [, attr, expected] = m;
      if (expected !== undefined) {
        if (el.getAttribute(attr) !== expected) return false;
      } else if (!el.hasAttribute(attr)) {
        return false;
      }
    }
    return true;
  }

  const head = new MockElement('HEAD');
  const body = new MockElement('BODY');
  const docListeners = new Map();
  const doc = {
    readyState: 'complete',
    head,
    body,
    documentElement: new MockElement('HTML'),
    createElement(tag) {
      return new MockElement(tag);
    },
    getElementById(id) {
      return [...head.children, ...body.children].find((el) => el.getAttribute('id') === id) || null;
    },
    querySelector(sel) {
      return body.querySelector(sel) || head.querySelector(sel);
    },
    querySelectorAll(sel) {
      return body.querySelectorAll(sel);
    },
    contains(node) {
      return body.contains(node) || head.contains(node);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(evt) {
      const type = evt && evt.type;
      if (!type) return true;
      const list = docListeners.get(type) || [];
      for (const fn of list) {
        fn(evt);
      }
      return true;
    },
  };

  return { MockElement, doc, body };
}

test('Prompt Enhancer injections are pure LF and valid JavaScript syntax', () => {
  assert.equal(PROMPT_ENHANCER_PRELOAD_INJECTION.includes('\r'), false);
  assert.equal(PROMPT_ENHANCER_IPC_INJECTION.includes('\r'), false);
  assert.ok(PROMPT_ENHANCER_PRELOAD_INJECTION.startsWith('// Antigravity Prompt Enhancer UI Start'));
  assert.ok(PROMPT_ENHANCER_PRELOAD_INJECTION.endsWith('// Antigravity Prompt Enhancer UI End'));
  assert.ok(PROMPT_ENHANCER_IPC_INJECTION.startsWith('// Antigravity Prompt Enhancer IPC Start'));
  assert.ok(PROMPT_ENHANCER_IPC_INJECTION.endsWith('// Antigravity Prompt Enhancer IPC End'));

  new vm.Script(PROMPT_ENHANCER_PRELOAD_INJECTION);
  new vm.Script(PROMPT_ENHANCER_IPC_INJECTION);
});

test('IPC presets, anti-boilerplate system prompts, URL validation, and output cleaning work cleanly', () => {
  const { exportsBag, userDataDir } = loadIpcModule();
  try {
    const {
      DEFAULT_CONFIG,
      PROVIDER_PRESETS,
      STYLE_PROMPTS,
      validateBaseUrl,
      buildAiRequestSpec,
      cleanEnhancedOutput,
      buildUserPromptMessage,
      sanitizeConfig,
    } = exportsBag;

    for (const key of ['deepseek', 'gemini', 'zhipu', 'siliconflow', 'openai', 'ollama', 'custom']) {
      assert.ok(PROVIDER_PRESETS[key], `missing preset ${key}`);
    }
    assert.equal(PROVIDER_PRESETS.zhipu.model, 'glm-4-flash');
    assert.equal(PROVIDER_PRESETS.gemini.model, 'gemini-3.5-flash-lite');
    assert.equal(DEFAULT_CONFIG.style, 'auto');
    assert.match(STYLE_PROMPTS.auto, /STRICTLY FORBID generic filler/i);
    assert.equal(sanitizeConfig({ style: 'general' }).style, 'auto');

    assert.equal(validateBaseUrl('https://api.deepseek.com/v1///'), 'https://api.deepseek.com/v1');
    assert.equal(validateBaseUrl('http://127.0.0.1:11434/v1/'), 'http://127.0.0.1:11434/v1');
    assert.throws(() => validateBaseUrl('file:///etc/passwd'), /http:\/\/ 或 https:\/\//);
    assert.throws(() => validateBaseUrl('javascript:alert(1)'), /http:\/\/ 或 https:\/\//);

    const geminiSpec = buildAiRequestSpec(
      { provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'AIzaTest', model: 'gemini-3.5-flash-lite' },
      'sys',
      'hello'
    );
    assert.match(geminiSpec.url, /\/models\/gemini-3\.5-flash-lite:generateContent\?key=AIzaTest$/);
    assert.equal(geminiSpec.body.systemInstruction.parts[0].text, 'sys');
    assert.equal(geminiSpec.parseResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), 'ok');

    const ollamaSpec = buildAiRequestSpec(
      { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '', model: 'qwen2.5:7b' },
      'sys',
      'hello'
    );
    assert.equal(ollamaSpec.url, 'http://127.0.0.1:11434/v1/chat/completions');
    assert.equal(Object.prototype.hasOwnProperty.call(ollamaSpec.headers, 'Authorization'), false);

    const openaiSpec = buildAiRequestSpec(
      { provider: 'zhipu', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', apiKey: 'zp-123', model: 'glm-4-flash' },
      'sys',
      'hello'
    );
    assert.equal(openaiSpec.headers.Authorization, 'Bearer zp-123');
    assert.equal(openaiSpec.parseResponse({ choices: [{ message: { content: 'done' } }] }), 'done');

    assert.equal(
      cleanEnhancedOutput('好的，以下是优化后的提示词：\n```markdown\n帮我写个单元测试\n```'),
      '帮我写个单元测试'
    );
    assert.equal(
      cleanEnhancedOutput('“请评估并为 VPS 设计一个网络自检自动化方案”'),
      '请评估并为 VPS 设计一个网络自检自动化方案'
    );
    assert.equal(
      cleanEnhancedOutput('"Refactor auth middleware"'),
      'Refactor auth middleware'
    );
    assert.equal(
      cleanEnhancedOutput('<think>\n内部推理过程...\n</think>\n\n请优化登录鉴权逻辑，并补充过期 Token 刷新测试。'),
      '请优化登录鉴权逻辑，并补充过期 Token 刷新测试。'
    );

    assert.equal(buildUserPromptMessage('帮我查一下日志', ''), '帮我查一下日志');
    const withCtx = buildUserPromptMessage('帮我优化它', '当前项目：vps-monitor');
    assert.match(withCtx, /当前项目：vps-monitor/);
    assert.match(withCtx, /帮我优化它/);
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('IPC enhance returns MISSING_API_KEY without dummy text and succeeds with OpenAI & Gemini APIs', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pe-handler-'));
  const fetchCalls = [];
  const mockFetch = async (url, init) => {
    fetchCalls.push({ url, init });
    if (url.includes(':generateContent')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Gemini 优化后的提示词文本' }] } }],
          });
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          choices: [{ message: { content: '请评估并为 VPS 设计一个网络自检自动化方案：每天固定执行两次...' } }],
        });
      },
    };
  };

  try {
    const { handlers } = loadIpcModule({ userDataDir, fetch: mockFetch });

    const missingRes = await handlers.get('agy-prompt-enhancer:enhance')({}, { text: 'vps设置每日两次的自检' });
    assert.equal(missingRes.ok, false);
    assert.equal(missingRes.code, 'MISSING_API_KEY');
    assert.equal(missingRes.enhanced, undefined);
    assert.equal(fetchCalls.length, 0);

    await handlers.get('agy-prompt-enhancer:save-config')({}, {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-test-key',
      model: 'deepseek-chat',
      style: 'auto',
    });

    const aiRes = await handlers.get('agy-prompt-enhancer:enhance')({}, { text: 'vps设置每日两次的自检' });
    assert.equal(aiRes.ok, true);
    assert.equal(aiRes.engine, 'ai');
    assert.match(aiRes.enhanced, /VPS/);
    assert.equal(fetchCalls.length, 1);

    await handlers.get('agy-prompt-enhancer:save-config')({}, {
      provider: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'AIza-test',
      model: 'gemini-3.5-flash-lite',
    });

    const geminiRes = await handlers.get('agy-prompt-enhancer:enhance')({}, { text: '优化首页加载性能', context: '当前项目：web-app' });
    assert.equal(geminiRes.ok, true);
    assert.equal(geminiRes.enhanced, 'Gemini 优化后的提示词文本');
    assert.equal(fetchCalls.length, 2);
    assert.match(JSON.parse(fetchCalls[1].init.body).contents[0].parts[0].text, /当前项目：web-app/);

    await handlers.get('agy-prompt-enhancer:save-config')({},{
      includeContext: false,
    });
    await handlers.get('agy-prompt-enhancer:enhance')({}, { text: '优化首页加载性能', context: '当前项目：web-app' });
    assert.equal(fetchCalls.length, 3);
    assert.equal(JSON.parse(fetchCalls[2].init.body).contents[0].parts[0].text, '优化首页加载性能');
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('UI opens settings on MISSING_API_KEY without touching text, then toggles ✨ ↔ ↺ cleanly', async () => {
  const { MockElement, doc, body } = createMockDom();

  const editor = new MockElement('DIV', {
    'data-lexical-editor': 'true',
    contenteditable: 'true',
    role: 'textbox',
    'aria-label': '消息输入框',
  });
  editor.textContent = 'vps设置每日两次的自检';

  const voiceBtn = new MockElement('BUTTON', { 'aria-label': '开启语音模式' });
  const sendBtn = new MockElement('BUTTON', { type: 'submit', 'aria-label': '发送' });
  const toolbarRow = new MockElement('DIV', {}, [voiceBtn, sendBtn]);
  const chatInput = new MockElement('DIV', { class: 'chat-input' }, [editor, toolbarRow]);
  body.appendChild(chatInput);

  let mode = 'missing';
  let uiExports = null;
  const invokeCalls = [];
  const sandbox = {
    console,
    Date,
    Math,
    setTimeout,
    clearTimeout,
    document: doc,
    window: {
      innerWidth: 1200,
      innerHeight: 800,
      addEventListener() {},
      getComputedStyle: () => ({ display: 'flex', position: 'static', backgroundColor: 'rgb(24, 24, 27)' }),
    },
    require(id) {
      if (id === 'electron') {
        return {
          ipcRenderer: {
            async invoke(channel, payload) {
              invokeCalls.push({ channel, payload });
              if (channel === 'agy-prompt-enhancer:get-config') {
                return { ok: true, config: { provider: 'deepseek', apiKey: '' } };
              }
              if (mode === 'missing') {
                return { ok: false, code: 'MISSING_API_KEY', error: '请先配置 API Key' };
              }
              return {
                ok: true,
                enhanced: '请评估并为 VPS 设计一个网络自检自动化方案：每天早晚各执行一次检测并推送到 Telegram。',
                engine: 'ai',
              };
            },
          },
          webFrame: null,
        };
      }
      throw new Error(`Unexpected require: ${id}`);
    },
    globalThis: null,
  };
  sandbox.globalThis = sandbox;
  sandbox.__AGY_PROMPT_ENHANCER_UI_TEST_HOOK__ = (bag) => {
    uiExports = bag;
  };

  vm.runInNewContext(PROMPT_ENHANCER_PRELOAD_INJECTION, sandbox, { filename: 'prompt-enhancer-ui.js' });

  const wraps = toolbarRow.querySelectorAll('[data-agy-prompt-enhancer-wrap="true"]');
  assert.equal(wraps.length, 1);
  assert.equal(toolbarRow.querySelectorAll('[data-agy-prompt-enhancer-undo="true"]').length, 0);

  const btn = wraps[0].querySelector('[data-agy-prompt-enhancer-btn="true"]');
  assert.equal(btn.getAttribute('data-pe-state'), 'enhance');

  // 1) Missing API key: leaves editor untouched and opens settings popover
  await btn.trigger('click', {});
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(editor.textContent, 'vps设置每日两次的自检');
  assert.equal(btn.getAttribute('data-pe-state'), 'enhance');
  assert.ok(doc.querySelector('[data-agy-prompt-enhancer-popover="true"]'));
  uiExports.closeSettingsPopover();

  // 2) Configured AI: replaces text and toggles button state to 'undo'
  mode = 'ok';
  await btn.trigger('click', {});
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(editor.textContent, '请评估并为 VPS 设计一个网络自检自动化方案：每天早晚各执行一次检测并推送到 Telegram。');
  assert.equal(btn.getAttribute('data-pe-state'), 'undo');

  // 3) Click again in 'undo' state: restores original text and flips back to 'enhance'
  await btn.trigger('click', {});
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(editor.textContent, 'vps设置每日两次的自检');
  assert.equal(btn.getAttribute('data-pe-state'), 'enhance');
});

test('Lexical simulation: clean clear before single paste (no 2x/3x duplication) and working Undo', async () => {
  const { MockElement, doc, body } = createMockDom();

  const editor = new MockElement('DIV', {
    'data-lexical-editor': 'true',
    contenteditable: 'true',
    role: 'textbox',
    'aria-label': '消息输入框',
  });
  const originalPrompt = 'vps设置每日两次的自检，一次早上，一次晚高峰时期，主要检查网络方面的，可以吗？';
  const enhancedPrompt = '请评估并为 VPS 设计一个网络自检自动化方案：每天早晚高峰各检测一次延迟与丢包率，并将分析结果推送至 Telegram。';
  editor.textContent = originalPrompt;

  const sendBtn = new MockElement('BUTTON', { type: 'submit', 'aria-label': '发送' });
  const toolbarRow = new MockElement('DIV', {}, [sendBtn]);
  const chatInput = new MockElement('DIV', { class: 'chat-input' }, [editor, toolbarRow]);
  body.appendChild(chatInput);

  let selectionCommitted = false;
  let pasteCount = 0;
  let textDuringPaste = null;

  doc.addEventListener('selectionchange', () => {
    setTimeout(() => {
      selectionCommitted = true;
    }, 10);
  });

  doc.execCommand = (cmd) => {
    if (cmd === 'selectAll') {
      selectionCommitted = false;
      return true;
    }
    if (cmd === 'delete') {
      assert.equal(selectionCommitted, true, 'Lexical must commit selectionchange before delete');
      editor.textContent = '';
      return true;
    }
    if (cmd === 'insertText') {
      assert.fail('insertText fallback must NOT run after a successful paste');
    }
    return false;
  };

  editor.addEventListener('paste', (ev) => {
    textDuringPaste = editor.textContent;
    pasteCount++;
    const pasted = ev.clipboardData.getData('text/plain');
    setTimeout(() => {
      editor.textContent = editor.textContent + pasted;
    }, 10);
  });

  class FakeDataTransfer {
    constructor() { this.map = new Map(); }
    setData(type, val) { this.map.set(type, String(val)); }
    getData(type) { return this.map.get(type) || ''; }
  }
  class FakeClipboardEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.clipboardData = init.clipboardData;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
    }
  }
  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
    }
  }

  const sandbox = {
    console,
    Date,
    Math,
    setTimeout,
    clearTimeout,
    DataTransfer: FakeDataTransfer,
    ClipboardEvent: FakeClipboardEvent,
    Event: FakeEvent,
    InputEvent: FakeEvent,
    document: doc,
    window: {
      addEventListener() {},
      getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
      getComputedStyle: () => ({ display: 'flex', position: 'static', backgroundColor: 'rgb(24, 24, 27)' }),
    },
    require(id) {
      if (id === 'electron') {
        return {
          ipcRenderer: {
            async invoke(channel) {
              assert.equal(channel, 'agy-prompt-enhancer:enhance');
              return { ok: true, enhanced: enhancedPrompt, engine: 'ai' };
            },
          },
          webFrame: null,
        };
      }
      throw new Error(`Unexpected require: ${id}`);
    },
    globalThis: null,
  };
  sandbox.globalThis = sandbox;
  doc.createRange = () => ({ selectNodeContents() {} });

  vm.runInNewContext(PROMPT_ENHANCER_PRELOAD_INJECTION, sandbox, { filename: 'prompt-enhancer-ui.js' });

  const btn = toolbarRow.querySelector('[data-agy-prompt-enhancer-btn="true"]');
  assert.ok(btn);

  await btn.trigger('click', {});
  await new Promise((resolve) => setTimeout(resolve, 300));

  assert.equal(textDuringPaste, '', 'original text must be completely cleared before paste');
  assert.equal(pasteCount, 1, 'paste must fire exactly once');
  assert.equal(editor.textContent, enhancedPrompt);
  assert.equal(btn.getAttribute('data-pe-state'), 'undo');

  // Click Undo (↺)
  await btn.trigger('click', {});
  await new Promise((resolve) => setTimeout(resolve, 300));

  assert.equal(textDuringPaste, '', 'enhanced text must be completely cleared before undo paste');
  assert.equal(pasteCount, 2, 'undo paste must fire exactly once');
  assert.equal(editor.textContent, originalPrompt);
  assert.equal(btn.getAttribute('data-pe-state'), 'enhance');
});

test('__lexicalEditor atomic replace skips execCommand/paste and restores exact JSON snapshot on Undo', async () => {
  const { MockElement, doc, body } = createMockDom();

  const editor = new MockElement('DIV', {
    'data-lexical-editor': 'true',
    contenteditable: 'true',
    role: 'textbox',
    'aria-label': '消息输入框',
  });
  const initialJson = {
    root: {
      type: 'root',
      version: 1,
      direction: 'ltr',
      format: '',
      indent: 0,
      children: [{
        type: 'paragraph',
        version: 1,
        direction: 'ltr',
        format: '',
        indent: 0,
        children: [
          { type: 'mention', version: 1, name: '@server.sh' },
          { type: 'text', version: 1, detail: 0, format: 0, mode: 'normal', style: '', text: ' 帮我加每日巡检' },
        ],
      }],
    },
  };
  let currentJson = initialJson;
  const syncEditorDomFromJson = (jsonObj) => {
    editor.textContent = (jsonObj.root.children || [])
      .map((p) => (p.children || []).map((c) => c.text || c.name || '').join(''))
      .join('\n');
  };
  syncEditorDomFromJson(currentJson);

  let focusCalled = 0;
  editor.__lexicalEditor = {
    getEditorState() {
      return { toJSON: () => currentJson };
    },
    parseEditorState(input) {
      return typeof input === 'string' ? JSON.parse(input) : input;
    },
    setEditorState(parsed) {
      currentJson = parsed;
      syncEditorDomFromJson(currentJson);
    },
    focus() {
      focusCalled++;
    },
  };

  doc.execCommand = () => {
    assert.fail('execCommand must NOT run when __lexicalEditor atomic replacement succeeds');
  };
  editor.addEventListener('paste', () => {
    assert.fail('paste must NOT run when __lexicalEditor atomic replacement succeeds');
  });

  const sendBtn = new MockElement('BUTTON', { type: 'submit', 'aria-label': '发送' });
  const toolbarRow = new MockElement('DIV', {}, [sendBtn]);
  const chatInput = new MockElement('DIV', { class: 'chat-input' }, [editor, toolbarRow]);
  body.appendChild(chatInput);

  const projBtn = new MockElement('BUTTON', { 'data-testid': 'project-selector-trigger' });
  projBtn.textContent = 'vps-ops';
  const prevMsg = new MockElement('DIV', { 'data-testid': 'user-message-content' });
  prevMsg.textContent = '之前配置过 Telegram Bot';
  body.appendChild(projBtn);
  body.appendChild(prevMsg);

  const enhanceCalls = [];
  const sandbox = {
    console,
    Date,
    Math,
    setTimeout,
    clearTimeout,
    DataTransfer: class {},
    ClipboardEvent: class {},
    document: doc,
    window: {
      addEventListener() {},
      getComputedStyle: () => ({ display: 'flex', position: 'static', backgroundColor: 'rgb(24, 24, 27)' }),
    },
    require(id) {
      if (id === 'electron') {
        return {
          ipcRenderer: {
            async invoke(channel, payload) {
              enhanceCalls.push({ channel, payload });
              return {
                ok: true,
                enhanced: '请基于 @server.sh 增加每日早晚两次网络巡检并推送至 Telegram。',
                engine: 'ai',
              };
            },
          },
          webFrame: null,
        };
      }
      throw new Error(`Unexpected require: ${id}`);
    },
    globalThis: null,
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(PROMPT_ENHANCER_PRELOAD_INJECTION, sandbox, { filename: 'prompt-enhancer-ui.js' });

  const btn = toolbarRow.querySelector('[data-agy-prompt-enhancer-btn="true"]');
  assert.ok(btn);

  await btn.trigger('click', {});
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.equal(enhanceCalls.length, 1);
  assert.match(enhanceCalls[0].payload.context, /vps-ops/);
  assert.match(enhanceCalls[0].payload.context, /Telegram Bot/);
  assert.equal(editor.textContent, '请基于 @server.sh 增加每日早晚两次网络巡检并推送至 Telegram。');
  assert.equal(btn.getAttribute('data-pe-state'), 'undo');
  assert.ok(focusCalled >= 1);

  // Undo restores exact original Lexical JSON snapshot including @server.sh mention node
  await btn.trigger('click', {});
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.deepEqual(currentJson, initialJson);
  assert.equal(editor.textContent, '@server.sh 帮我加每日巡检');
  assert.equal(btn.getAttribute('data-pe-state'), 'enhance');
});

test('State synchronization: clearing, user editing, stale undo click, and Ctrl+Shift+X reset to enhance mode', async () => {
  const { MockElement, doc, body } = createMockDom();

  const editor = new MockElement('DIV', {
    'data-lexical-editor': 'true',
    contenteditable: 'true',
    role: 'textbox',
    'aria-label': '消息输入框',
  });
  editor.textContent = '帮我写个脚本';

  const sendBtn = new MockElement('BUTTON', { type: 'submit', 'aria-label': '发送' });
  const toolbarRow = new MockElement('DIV', {}, [sendBtn]);
  const chatInput = new MockElement('DIV', { class: 'chat-input' }, [editor, toolbarRow]);
  body.appendChild(chatInput);

  const observerCallbacks = new Map();
  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; }
    observe(target) { observerCallbacks.set(target, this.cb); }
    disconnect() {
      for (const [target, cb] of observerCallbacks.entries()) {
        if (cb === this.cb) observerCallbacks.delete(target);
      }
    }
  }

  let enhanceCounter = 0;
  const sandbox = {
    console,
    Date,
    Math,
    setTimeout,
    clearTimeout,
    MutationObserver: FakeMutationObserver,
    document: doc,
    window: {
      addEventListener() {},
      getComputedStyle: () => ({ display: 'flex', position: 'static', backgroundColor: 'rgb(24, 24, 27)' }),
    },
    require(id) {
      if (id === 'electron') {
        return {
          ipcRenderer: {
            async invoke(channel, payload) {
              assert.equal(channel, 'agy-prompt-enhancer:enhance');
              enhanceCounter++;
              return { ok: true, enhanced: `增强结果#${enhanceCounter}：${payload.text}`, engine: 'ai' };
            },
          },
          webFrame: null,
        };
      }
      throw new Error(`Unexpected require: ${id}`);
    },
    globalThis: null,
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(PROMPT_ENHANCER_PRELOAD_INJECTION, sandbox, { filename: 'prompt-enhancer-ui.js' });

  const btn = toolbarRow.querySelector('[data-agy-prompt-enhancer-btn="true"]');
  assert.ok(btn);
  const editorObsCb = observerCallbacks.get(editor);
  assert.equal(typeof editorObsCb, 'function');

  // 1) Enhance -> 'undo' -> external programmatic clear (e.g. Send) triggers MutationObserver -> resets to 'enhance'
  await btn.trigger('click', {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(btn.getAttribute('data-pe-state'), 'undo');
  assert.equal(editor.textContent, '增强结果#1：帮我写个脚本');

  editor.textContent = '';
  editorObsCb([{ type: 'childList', target: editor }]);
  assert.equal(btn.getAttribute('data-pe-state'), 'enhance');

  // 2) Enhance -> user modifies enhanced text -> resets to 'enhance', next click enhances the modified text
  editor.textContent = '优化日志轮转';
  await btn.trigger('click', {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(btn.getAttribute('data-pe-state'), 'undo');

  editor.textContent = '优化日志轮转并上传 S3';
  await editor.trigger('input', {});
  assert.equal(btn.getAttribute('data-pe-state'), 'enhance');

  await btn.trigger('click', {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(editor.textContent, '增强结果#3：优化日志轮转并上传 S3');
  assert.equal(btn.getAttribute('data-pe-state'), 'undo');

  // 3) Ctrl+Shift+X shortcut in 'undo' state resets cleanly to 'enhance' without modifying text
  await editor.trigger('keydown', {
    ctrlKey: true,
    shiftKey: true,
    key: 'x',
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(btn.getAttribute('data-pe-state'), 'enhance');
  assert.equal(editor.textContent, '增强结果#3：优化日志轮转并上传 S3');

  // 4) Even if observer missed an external clear while in 'undo', clicking ↺ does NOT paste stale text back
  await btn.trigger('click', {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(btn.getAttribute('data-pe-state'), 'undo');
  editor.textContent = ''; // cleared silently without firing observer/input
  await btn.trigger('click', {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(editor.textContent, '');
  assert.equal(btn.getAttribute('data-pe-state'), 'enhance');
});

test('applyTranslations injects Prompt Enhancer idempotently into preload.js and ipcHandlers.js only', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pe-apply-'));
  try {
    const tmpDist = path.join(tmpRoot, 'dist');
    const extractedDist = path.join(ROOT, 'extracted', 'dist');
    if (fs.existsSync(extractedDist)) {
      copyDirSync(extractedDist, tmpDist);
    } else {
      fs.mkdirSync(path.join(tmpDist, 'ideInstall'), { recursive: true });
      fs.writeFileSync(path.join(tmpDist, 'preload.js'), '"use strict";\nconst electron_1 = require("electron");\n', 'utf8');
      fs.writeFileSync(path.join(tmpDist, 'ideInstall', 'wizardPreload.js'), '"use strict";\n', 'utf8');
      fs.writeFileSync(path.join(tmpDist, 'menu.js'), '"use strict";\nconst electron_1 = require("electron");\n', 'utf8');
      fs.writeFileSync(path.join(tmpDist, 'ipcHandlers.js'), '"use strict";\nconst electron_1 = require("electron");\n', 'utf8');
    }

    applyTranslations(tmpRoot);
    applyTranslations(tmpRoot);

    const preload = fs.readFileSync(path.join(tmpDist, 'preload.js'), 'utf8');
    const wizardPreload = fs.readFileSync(path.join(tmpDist, 'ideInstall', 'wizardPreload.js'), 'utf8');
    const ipcHandlers = fs.readFileSync(path.join(tmpDist, 'ipcHandlers.js'), 'utf8');

    assert.equal(preload.includes('\r'), false);
    assert.equal(ipcHandlers.includes('\r'), false);

    assert.equal(preload.split('// Antigravity Prompt Enhancer UI Start').length - 1, 1);
    assert.equal(preload.split('// Antigravity Prompt Enhancer UI End').length - 1, 1);
    assert.equal(ipcHandlers.split('// Antigravity Prompt Enhancer IPC Start').length - 1, 1);
    assert.equal(ipcHandlers.split('// Antigravity Prompt Enhancer IPC End').length - 1, 1);
    assert.equal(wizardPreload.includes('// Antigravity Prompt Enhancer UI Start'), false);

    new vm.Script(preload, { filename: 'dist/preload.js' });
    new vm.Script(ipcHandlers, { filename: 'dist/ipcHandlers.js' });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Thought translation IPC handles Chinese bypass, missing key, caching, and chunking cleanly', async () => {
  let fetchCalls = 0;
  const { exportsBag, handlers, userDataDir } = loadIpcModule({
    async fetch(url, init) {
      fetchCalls++;
      const payload = JSON.parse(init.body);
      if (url.includes('generativelanguage.googleapis.com')) {
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({
              candidates: [{ content: { parts: [{ text: '中文思考译文：' + payload.contents[0].parts[0].text }] } }],
            });
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            choices: [{ message: { content: '中文思考译文：' + payload.messages[1].content } }],
          });
        },
      };
    },
  });

  try {
    const { isPredominantlyChinese, splitThoughtChunks, THOUGHT_TRANSLATE_SYSTEM_PROMPT } = exportsBag;
    assert.match(THOUGHT_TRANSLATE_SYSTEM_PROMPT, /Preserve ALL fenced code blocks/i);
    assert.equal(isPredominantlyChinese('```js\nconst x = 1;\n```'), true);
    assert.equal(isPredominantlyChinese('Checking `src/app.js`!'), false);
    assert.equal(isPredominantlyChinese('我正在检查 `src/app.js` 的异步调用逻辑与边界条件。'), true);
    assert.equal(isPredominantlyChinese('I need to inspect the preload script and verify how React mounts the collapsible container before patching anything.'), false);

    const longText = ['A'.repeat(4000), 'B'.repeat(4000)].join('\n\n');
    const chunks = splitThoughtChunks(longText, 5000);
    assert.equal(chunks.length, 2);

    const translateThought = handlers.get('agy-prompt-enhancer:translate-thought');
    const saveConfig = handlers.get('agy-prompt-enhancer:save-config');
    assert.equal(typeof translateThought, 'function');

    // Already Chinese bypasses API
    const zhRes = await translateThought({}, { text: '先检查配置文件，再确认 `app.asar` 版本是否一致。' });
    assert.equal(zhRes.ok, true);
    assert.equal(zhRes.alreadyChinese, true);
    assert.equal(fetchCalls, 0);

    // Missing API key returns MISSING_API_KEY
    const missRes = await translateThought({}, { text: 'Let us inspect the IPC handler in `src/prompt-enhancer-ipc.js` and check how errors are returned.' });
    assert.equal(missRes.ok, false);
    assert.equal(missRes.code, 'MISSING_API_KEY');

    // Configure DeepSeek and verify translation + caching
    const saved = await saveConfig({}, {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-thought-test',
      model: 'deepseek-chat',
      autoTranslateThought: true,
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.config.autoTranslateThought, true);

    const engThought = 'First, inspect `localize.js` to confirm whether `dist/ipcHandlers.js` already exports the handler.';
    const res1 = await translateThought({}, { text: engThought });
    assert.equal(res1.ok, true);
    assert.equal(res1.cached, false);
    assert.match(res1.translated, /^中文思考译文：/);
    assert.equal(fetchCalls, 1);

    const res2 = await translateThought({}, { text: engThought });
    assert.equal(res2.ok, true);
    assert.equal(res2.cached, true);
    assert.equal(fetchCalls, 1);
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('Thought translation UI mounts pill, toggles 原文/译文 without mutating original nodes, and renders safe markdown', async () => {
  const { MockElement, doc, body } = createMockDom();
  doc.createTextNode = (str) => ({ nodeType: 3, nodeValue: String(str) });

  const triggerLabel = { nodeType: 3, nodeValue: 'Thought for 4s' };
  const triggerSpan = new MockElement('SPAN', {}, [triggerLabel]);
  const triggerBtn = new MockElement('BUTTON', { 'data-testid': 'thinking-collapsible-trigger' }, [triggerSpan]);

  const origTextNode = { nodeType: 3, nodeValue: 'Let us inspect `src/preload.js` and **verify** the IPC bridge.' };
  const bodyDiv = new MockElement('DIV', { class: 'thought-content' }, [origTextNode]);
  const thoughtWrapper = new MockElement('DIV', {}, [triggerBtn, bodyDiv]);
  body.appendChild(thoughtWrapper);

  let uiHook = null;
  let translateCalls = 0;
  const sandbox = {
    console,
    Date,
    Math,
    setTimeout,
    clearTimeout,
    document: doc,
    window: {
      addEventListener() {},
      getComputedStyle: () => ({ display: 'flex', position: 'static', backgroundColor: 'rgb(24, 24, 27)' }),
    },
    __AGY_PROMPT_ENHANCER_UI_TEST_HOOK__: (bag) => {
      uiHook = bag;
    },
    require(id) {
      if (id === 'electron') {
        return {
          ipcRenderer: {
            async invoke(channel, payload) {
              if (channel === 'agy-prompt-enhancer:get-config') {
                return { ok: true, config: { provider: 'deepseek', apiKey: '', autoTranslateThought: false }, presets: { deepseek: { requiresKey: true } } };
              }
              if (channel === 'agy-prompt-enhancer:translate-thought') {
                translateCalls++;
                return { ok: true, translated: '我们先检查 `src/preload.js` 并**验证** IPC 桥接。\n\n- 第一步：确认通道\n- 第二步：校验参数<script>alert(1)</script>' };
              }
              throw new Error('Unexpected channel: ' + channel);
            },
          },
          webFrame: null,
        };
      }
      throw new Error(`Unexpected require: ${id}`);
    },
    globalThis: null,
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(PROMPT_ENHANCER_PRELOAD_INJECTION, sandbox, { filename: 'prompt-enhancer-ui.js' });
  assert.ok(uiHook);

  const pill = triggerBtn.querySelector('[data-agy-thought-translate-btn="true"]');
  assert.ok(pill, 'Thought translate pill should mount inside trigger button');
  assert.equal(pill.textContent, '译');

  let stopped = false;
  await pill.trigger('click', {
    preventDefault() {},
    stopPropagation() { stopped = true; },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(stopped, true);
  assert.equal(translateCalls, 1);
  assert.equal(pill.textContent, '原文');
  assert.equal(bodyDiv.getAttribute('data-agy-thought-hidden'), 'true');
  assert.equal(origTextNode.nodeValue, 'Let us inspect `src/preload.js` and **verify** the IPC bridge.');

  const box = thoughtWrapper.querySelector('[data-agy-thought-translation-box="true"]');
  assert.ok(box);
  assert.equal(box.classList.contains('thought-content'), true, 'Translation box carries thought-content to stay immune to static DOM dictionary');
  assert.ok(box.querySelector('code'), 'Inline code element rendered safely');
  assert.ok(box.querySelector('strong'), 'Bold element rendered safely');
  assert.equal(box.querySelector('script'), null, 'No script element can be injected via Markdown');

  // Toggle back to original, then back to translation without calling API again
  await pill.trigger('click', { preventDefault() {}, stopPropagation() {} });
  assert.equal(pill.textContent, '译文');
  assert.equal(bodyDiv.getAttribute('data-agy-thought-hidden'), null);
  assert.equal(box.style.display, 'none');

  await pill.trigger('click', { preventDefault() {}, stopPropagation() {} });
  assert.equal(pill.textContent, '原文');
  assert.equal(translateCalls, 1);
});

test('Standalone inject-prompt-enhancer injects Prompt Enhancer & Thought Translator without DOM localization engine', () => {
  const { applyPromptEnhancerOnly } = require('../scripts/inject-prompt-enhancer');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pe-standalone-'));
  try {
    const tmpDist = path.join(tmpRoot, 'dist');
    fs.mkdirSync(tmpDist, { recursive: true });
    fs.writeFileSync(path.join(tmpDist, 'preload.js'), '"use strict";\nconst electron_1 = require("electron");\n', 'utf8');
    fs.writeFileSync(path.join(tmpDist, 'ipcHandlers.js'), '"use strict";\nconst electron_1 = require("electron");\n', 'utf8');

    applyPromptEnhancerOnly(tmpRoot);
    applyPromptEnhancerOnly(tmpRoot);

    const preload = fs.readFileSync(path.join(tmpDist, 'preload.js'), 'utf8');
    const ipc = fs.readFileSync(path.join(tmpDist, 'ipcHandlers.js'), 'utf8');
    assert.equal(preload.includes('\r'), false);
    assert.equal(ipc.includes('\r'), false);
    assert.equal(preload.includes('// Antigravity 2.0 Chinese Localization Engine'), false);
    assert.equal(preload.split('// Antigravity Prompt Enhancer UI Start').length - 1, 1);
    assert.equal(ipc.split('// Antigravity Prompt Enhancer IPC Start').length - 1, 1);
    new vm.Script(preload, { filename: 'dist/preload.js' });
    new vm.Script(ipc, { filename: 'dist/ipcHandlers.js' });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Keyless local OpenAI-compatible endpoints (127.0.0.1 / localhost) work without API key and remote custom still requires key', async () => {
  const { exportsBag, handlers, userDataDir } = loadIpcModule({
    async fetch(url, init) {
      assert.equal(url, 'http://127.0.0.1:8081/v1/chat/completions');
      const body = JSON.parse(init.body);
      assert.equal(body.model, 'qwen4-35b-a3b-compact');
      assert.equal(Object.prototype.hasOwnProperty.call(init.headers, 'Authorization'), false);
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ choices: [{ message: { content: '本地模型增强成功' } }] });
        },
      };
    },
  });
  try {
    const { buildAiRequestSpec } = exportsBag;
    const localSpec = buildAiRequestSpec(
      { provider: 'custom', baseUrl: 'http://127.0.0.1:8081/v1', apiKey: '', model: 'qwen4-35b-a3b-compact' },
      'sys',
      'hello'
    );
    assert.equal(localSpec.url, 'http://127.0.0.1:8081/v1/chat/completions');
    assert.equal(Object.prototype.hasOwnProperty.call(localSpec.headers, 'Authorization'), false);

    const localhostSpec = buildAiRequestSpec(
      { provider: 'custom', baseUrl: 'http://localhost:8081/v1', apiKey: '', model: 'qwen4-35b-a3b-compact' },
      'sys',
      'hello'
    );
    assert.equal(localhostSpec.url, 'http://localhost:8081/v1/chat/completions');

    assert.throws(
      () => buildAiRequestSpec(
        { provider: 'custom', baseUrl: 'https://api.example.com/v1', apiKey: '', model: 'gpt-4o-mini' },
        'sys',
        'hello'
      ),
      /API Key/
    );

    await handlers.get('agy-prompt-enhancer:save-config')(null, {
      provider: 'custom',
      baseUrl: 'http://127.0.0.1:8081/v1',
      apiKey: '',
      model: 'qwen4-35b-a3b-compact',
    });
    const res = await handlers.get('agy-prompt-enhancer:enhance')(null, { text: '测试本地模型' });
    assert.equal(res.ok, true);
    assert.equal(res.enhanced, '本地模型增强成功');
    assert.equal(res.model, 'qwen4-35b-a3b-compact');
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('callAiEndpoint prefers electron.net.fetch and falls back to globalThis.fetch', async () => {
  let netFetchCalled = false;
  let globalFetchCalled = false;
  const netObj = {
    async fetch(url) {
      assert.equal(this, netObj, 'electron.net.fetch should stay bound to electron.net');
      netFetchCalled = true;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ choices: [{ message: { content: 'from net.fetch' } }] });
        },
      };
    },
  };
  const withNet = loadIpcModule({
    net: netObj,
    async fetch() {
      globalFetchCalled = true;
      throw new Error('global fetch should not be called when net.fetch exists');
    },
  });
  try {
    await withNet.handlers.get('agy-prompt-enhancer:save-config')(null, {
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen3.5-9b:8k',
    });
    const res = await withNet.handlers.get('agy-prompt-enhancer:enhance')(null, { text: 'hello' });
    assert.equal(res.ok, true);
    assert.equal(res.enhanced, 'from net.fetch');
    assert.equal(netFetchCalled, true);
    assert.equal(globalFetchCalled, false);
  } finally {
    fs.rmSync(withNet.userDataDir, { recursive: true, force: true });
  }

  let fallbackCalled = false;
  const withoutNet = loadIpcModule({
    async fetch() {
      fallbackCalled = true;
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ choices: [{ message: { content: 'from global fetch' } }] });
        },
      };
    },
  });
  try {
    await withoutNet.handlers.get('agy-prompt-enhancer:save-config')(null, {
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen3.5-9b:8k',
    });
    const res = await withoutNet.handlers.get('agy-prompt-enhancer:enhance')(null, { text: 'hello' });
    assert.equal(res.ok, true);
    assert.equal(res.enhanced, 'from global fetch');
    assert.equal(fallbackCalled, true);
  } finally {
    fs.rmSync(withoutNet.userDataDir, { recursive: true, force: true });
  }
});
