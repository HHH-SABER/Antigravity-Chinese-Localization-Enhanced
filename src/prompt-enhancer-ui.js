// Antigravity Prompt Enhancer UI Start
(function initAgyPromptEnhancerUi() {
  'use strict';

  const hasTestHook = typeof globalThis.__AGY_PROMPT_ENHANCER_UI_TEST_HOOK__ === 'function';
  if (typeof window !== 'undefined' && window.__agyPromptEnhancerUiInitialized && !hasTestHook) {
    return;
  }
  if (typeof window !== 'undefined') {
    window.__agyPromptEnhancerUiInitialized = true;
  }

  function resolveElectronApis() {
    try {
      if (typeof electron_1 !== 'undefined' && electron_1) {
        return {
          ipcRenderer: electron_1.ipcRenderer || null,
          webFrame: electron_1.webFrame || null,
        };
      }
    } catch (_) {}
    try {
      if (typeof require === 'function') {
        const mod = require('electron');
        if (mod) {
          return {
            ipcRenderer: mod.ipcRenderer || null,
            webFrame: mod.webFrame || null,
          };
        }
      }
    } catch (_) {}
    return { ipcRenderer: null, webFrame: null };
  }

  const { ipcRenderer, webFrame } = resolveElectronApis();

  function isLocalLoopbackUrl(rawUrl) {
    try {
      const host = new URL(String(rawUrl || '').trim()).hostname.toLowerCase();
      return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
    } catch (_) {
      return false;
    }
  }

  const COMPOSER_SELECTOR = '[data-lexical-editor="true"][contenteditable="true"], [role="textbox"][contenteditable="true"], [role="combobox"][contenteditable="true"], textarea';
  const COMPOSER_ARIA_RE = /Message input|消息输入框|Ask|输入/i;
  const PROTECTED_ANCESTOR_SELECTOR = '[data-testid="user-message-content"], .user-message, pre, code, .monaco-editor, .editor-instance, [data-agy-prompt-enhancer-popover="true"]';
  const VOICE_SEND_ARIA_RE = /Start Voice mode|开启语音模式|End Voice mode|结束语音模式|Send message|Send|发送|Submit|Queue|Stop|停止/i;

  const mountedByEditor = typeof WeakMap === 'function' ? new WeakMap() : new Map();
  const activeEntries = new Set();
  const thoughtStates = typeof WeakMap === 'function' ? new WeakMap() : new Map();
  const activeThoughtStates = new Set();
  const STREAMING_THOUGHT_RE = /^(?:Thinking|正在思考|思考中|Still thinking|仍在思考)/i;
  let configSummary = null;
  let configSummaryPromise = null;
  let thoughtAutoInFlight = 0;
  let scanTimer = null;
  let toastTimer = null;
  let activePopover = null;
  let outsideClickHandler = null;
  let escapeKeyHandler = null;

  function ensureStyles() {
    if (typeof document === 'undefined' || !document.head || typeof document.createElement !== 'function') return;
    if (typeof document.getElementById === 'function' && document.getElementById('agy-prompt-enhancer-styles')) return;

    const styleEl = document.createElement('style');
    styleEl.id = 'agy-prompt-enhancer-styles';
    styleEl.textContent = [
      '@keyframes agy-pe-pulse {',
      '  0%, 100% { opacity: 1; transform: scale(1); }',
      '  50% { opacity: 0.48; transform: scale(0.88) rotate(12deg); }',
      '}',
      '[data-agy-prompt-enhancer-wrap="true"] {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  vertical-align: middle;',
      '  flex-shrink: 0;',
      '}',
      '[data-agy-prompt-enhancer-wrap="true"][data-agy-pe-floating="true"] {',
      '  position: absolute;',
      '  right: 10px;',
      '  bottom: 8px;',
      '  z-index: 20;',
      '}',
      '[data-agy-prompt-enhancer-btn="true"] {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  justify-content: center;',
      '  width: 28px;',
      '  height: 28px;',
      '  padding: 0;',
      '  border: none;',
      '  border-radius: 6px;',
      '  background: transparent;',
      '  color: inherit;',
      '  opacity: 0.72;',
      '  cursor: pointer;',
      '  transition: opacity 0.15s ease, background-color 0.15s ease, transform 0.15s ease;',
      '  user-select: none;',
      '}',
      '[data-agy-prompt-enhancer-btn="true"]:hover {',
      '  opacity: 1;',
      '  background-color: rgba(128, 128, 128, 0.16);',
      '}',
      '[data-agy-prompt-enhancer-btn="true"]:active {',
      '  transform: scale(0.94);',
      '}',
      '[data-agy-prompt-enhancer-btn="true"][data-pe-state="undo"] {',
      '  opacity: 0.88;',
      '}',
      '[data-agy-prompt-enhancer-btn="true"][data-loading="true"] {',
      '  opacity: 0.95;',
      '  cursor: wait;',
      '}',
      '[data-agy-prompt-enhancer-btn="true"][data-loading="true"] svg {',
      '  animation: agy-pe-pulse 1.1s ease-in-out infinite;',
      '}',
      '[data-agy-prompt-enhancer-toast="true"] {',
      '  position: fixed;',
      '  left: 50%;',
      '  bottom: 24px;',
      '  transform: translateX(-50%);',
      '  z-index: 2147483645;',
      '  max-width: 420px;',
      '  padding: 8px 14px;',
      '  border-radius: 8px;',
      '  font-size: 12px;',
      '  line-height: 1.45;',
      '  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);',
      '  pointer-events: none;',
      '}',
      '[data-agy-prompt-enhancer-popover="true"] {',
      '  position: fixed;',
      '  width: 340px;',
      '  max-width: calc(100vw - 24px);',
      '  z-index: 2147483640;',
      '  border-radius: 12px;',
      '  padding: 14px;',
      '  font-size: 12px;',
      '  line-height: 1.45;',
      '  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.36);',
      '  box-sizing: border-box;',
      '}',
      '[data-agy-prompt-enhancer-popover="true"] * {',
      '  box-sizing: border-box;',
      '}',
      '[data-agy-thought-translate-btn="true"] {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  justify-content: center;',
      '  margin-left: 6px;',
      '  padding: 1px 6px;',
      '  border-radius: 999px;',
      '  border: 1px solid rgba(128, 128, 128, 0.34);',
      '  background: rgba(128, 128, 128, 0.1);',
      '  color: inherit;',
      '  font-size: 11px;',
      '  line-height: 1.4;',
      '  font-weight: 500;',
      '  opacity: 0.82;',
      '  cursor: pointer;',
      '  user-select: none;',
      '  transition: opacity 0.15s ease, background-color 0.15s ease;',
      '}',
      '[data-agy-thought-translate-btn="true"]:hover {',
      '  opacity: 1;',
      '  background: rgba(128, 128, 128, 0.22);',
      '}',
      '[data-agy-thought-translate-btn="true"][data-loading="true"] {',
      '  opacity: 0.95;',
      '  cursor: wait;',
      '  animation: agy-pe-pulse 1.1s ease-in-out infinite;',
      '}',
      '[data-agy-thought-hidden="true"] {',
      '  display: none !important;',
      '}',
      '[data-agy-thought-translation-box="true"] {',
      '  margin-top: 6px;',
      '  font-size: inherit;',
      '  line-height: 1.6;',
      '  color: inherit;',
      '  word-break: break-word;',
      '}',
      '[data-agy-thought-translation-box="true"] p {',
      '  margin: 0 0 8px 0;',
      '}',
      '[data-agy-thought-translation-box="true"] p:last-child {',
      '  margin-bottom: 0;',
      '}',
      '[data-agy-thought-translation-box="true"] ul,',
      '[data-agy-thought-translation-box="true"] ol {',
      '  margin: 4px 0 8px 0;',
      '  padding-left: 18px;',
      '}',
      '[data-agy-thought-translation-box="true"] li {',
      '  margin: 2px 0;',
      '}',
      '[data-agy-thought-translation-box="true"] code {',
      '  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;',
      '  font-size: 0.92em;',
      '  padding: 1px 4px;',
      '  border-radius: 4px;',
      '  background: rgba(128, 128, 128, 0.14);',
      '}',
      '[data-agy-thought-translation-box="true"] pre {',
      '  margin: 6px 0;',
      '  padding: 8px 10px;',
      '  border-radius: 6px;',
      '  background: rgba(128, 128, 128, 0.12);',
      '  overflow-x: auto;',
      '}',
      '[data-agy-thought-translation-box="true"] pre code {',
      '  padding: 0;',
      '  background: transparent;',
      '}',
    ].join('\n');
    document.head.appendChild(styleEl);
  }

  function detectDarkTheme() {
    try {
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function' && document.body) {
        const bgCandidates = [
          window.getComputedStyle(document.body).backgroundColor,
          document.documentElement ? window.getComputedStyle(document.documentElement).backgroundColor : '',
        ];
        for (const bg of bgCandidates) {
          const m = String(bg || '').match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)/i);
          if (m) {
            const alpha = m[4] === undefined ? 1 : parseFloat(m[4]);
            if (alpha > 0.05) {
              const lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
              return lum < 0.5;
            }
          }
        }
      }
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        return window.matchMedia('(prefers-color-scheme: dark)').matches;
      }
    } catch (_) {}
    return true;
  }

  function showToast(message, isError) {
    if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') return;
    ensureStyles();
    const existing = typeof document.querySelector === 'function'
      ? document.querySelector('[data-agy-prompt-enhancer-toast="true"]')
      : null;
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }

    const dark = detectDarkTheme();
    const toast = document.createElement('div');
    toast.setAttribute('data-agy-prompt-enhancer-toast', 'true');
    toast.textContent = String(message || '');
    if (toast.style) {
      toast.style.background = isError
        ? (dark ? '#4c1d24' : '#fee2e2')
        : (dark ? '#1f232b' : '#ffffff');
      toast.style.color = isError
        ? (dark ? '#fecaca' : '#991b1b')
        : (dark ? '#e5e7eb' : '#111827');
      toast.style.border = isError
        ? (dark ? '1px solid #7f1d1d' : '1px solid #fca5a5')
        : (dark ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(0,0,0,0.12)');
    }
    document.body.appendChild(toast);
    toastTimer = setTimeout(() => {
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
      toastTimer = null;
    }, 3000);
  }

  function createSparkleIcon(btn) {
    if (typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('width', '16');
      svg.setAttribute('height', '16');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.7');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');

      const mainStar = document.createElementNS(svgNS, 'path');
      mainStar.setAttribute('d', 'M10 3C10.55 7.45 13.55 10.45 18 11C13.55 11.55 10.55 14.55 10 19C9.45 14.55 6.45 11.55 2 11C6.45 10.45 9.45 7.45 10 3Z');
      const miniStar = document.createElementNS(svgNS, 'path');
      miniStar.setAttribute('d', 'M19 3.5C19.22 5.08 20.17 6.03 21.75 6.25C20.17 6.47 19.22 7.42 19 9C18.78 7.42 17.83 6.47 16.25 6.25C17.83 6.03 18.78 5.08 19 3.5Z');

      svg.appendChild(mainStar);
      svg.appendChild(miniStar);
      btn.appendChild(svg);
      return;
    }

    btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3C10.55 7.45 13.55 10.45 18 11C13.55 11.55 10.55 14.55 10 19C9.45 14.55 6.45 11.55 2 11C6.45 10.45 9.45 7.45 10 3Z"/><path d="M19 3.5C19.22 5.08 20.17 6.03 21.75 6.25C20.17 6.47 19.22 7.42 19 9C18.78 7.42 17.83 6.47 16.25 6.25C17.83 6.03 18.78 5.08 19 3.5Z"/></svg>';
  }

  function createUndoIcon(btn) {
    if (typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('width', '16');
      svg.setAttribute('height', '16');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.8');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');

      const arrowHead = document.createElementNS(svgNS, 'path');
      arrowHead.setAttribute('d', 'M3 7v6h6');
      const arc = document.createElementNS(svgNS, 'path');
      arc.setAttribute('d', 'M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6.7 3L3 13');

      svg.appendChild(arrowHead);
      svg.appendChild(arc);
      btn.appendChild(svg);
      return;
    }

    btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6.7 3L3 13"/></svg>';
  }

  function hasProtectedAncestor(el) {
    if (!el) return false;
    if (typeof el.closest === 'function') {
      try {
        if (el.closest(PROTECTED_ANCESTOR_SELECTOR)) return true;
      } catch (_) {}
    }
    let cur = el.parentElement;
    while (cur) {
      const tag = String(cur.tagName || '').toUpperCase();
      if (tag === 'PRE' || tag === 'CODE') return true;
      if (typeof cur.getAttribute === 'function') {
        if (cur.getAttribute('data-testid') === 'user-message-content') return true;
        if (cur.getAttribute('data-agy-prompt-enhancer-popover') === 'true') return true;
        if (cur.getAttribute('contenteditable') === 'true') return true;
      }
      if (cur.classList && (
        cur.classList.contains('user-message') ||
        cur.classList.contains('monaco-editor') ||
        cur.classList.contains('editor-instance')
      )) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isInsideComposerContainer(el) {
    if (typeof el.closest === 'function') {
      try {
        if (el.closest('.chat-input, .input-area')) return true;
      } catch (_) {}
    }
    let cur = el.parentElement;
    while (cur) {
      if (cur.classList && (cur.classList.contains('chat-input') || cur.classList.contains('input-area'))) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isGenuineComposerEditor(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = String(el.tagName || '').toUpperCase();
    const isLexical = typeof el.getAttribute === 'function' && el.getAttribute('data-lexical-editor') === 'true';
    const isContentEditable = Boolean(el.isContentEditable || (typeof el.getAttribute === 'function' && el.getAttribute('contenteditable') === 'true'));
    const role = typeof el.getAttribute === 'function' ? el.getAttribute('role') : null;
    const aria = typeof el.getAttribute === 'function' ? (el.getAttribute('aria-label') || '') : '';
    const placeholder = typeof el.getAttribute === 'function' ? (el.getAttribute('placeholder') || '') : '';

    if (tag !== 'TEXTAREA' && !isContentEditable) return false;
    if (tag !== 'TEXTAREA' && !isLexical && role !== 'textbox' && role !== 'combobox') return false;

    const looksLikeComposer = isLexical || COMPOSER_ARIA_RE.test(aria) || COMPOSER_ARIA_RE.test(placeholder) || isInsideComposerContainer(el);
    if (!looksLikeComposer) return false;

    if (hasProtectedAncestor(el)) return false;
    return true;
  }

  function collectElementsFallback(root) {
    const out = [];
    const walk = (node) => {
      if (!node || node.nodeType !== 1) return;
      out.push(node);
      const children = node.childNodes || [];
      for (let i = 0; i < children.length; i++) {
        walk(children[i]);
      }
    };
    walk(root);
    return out;
  }

  function findComposerEditors(root) {
    const base = root || (typeof document !== 'undefined' ? document.body : null);
    if (!base) return [];
    let candidates = [];
    if (typeof base.querySelectorAll === 'function') {
      try {
        candidates = Array.from(base.querySelectorAll(COMPOSER_SELECTOR));
      } catch (_) {
        candidates = collectElementsFallback(base);
      }
    } else {
      candidates = collectElementsFallback(base);
    }
    return candidates.filter(isGenuineComposerEditor);
  }

  function countComposersIn(container, allComposers) {
    if (!container) return 0;
    let count = 0;
    for (const c of allComposers) {
      if (c === container) {
        count++;
        continue;
      }
      if (typeof container.contains === 'function') {
        if (container.contains(c)) count++;
      } else {
        let p = c.parentElement;
        while (p) {
          if (p === container) {
            count++;
            break;
          }
          p = p.parentElement;
        }
      }
    }
    return count;
  }

  function isElementInside(node, ancestor) {
    if (!node || !ancestor) return false;
    if (node === ancestor) return true;
    if (typeof ancestor.contains === 'function') return ancestor.contains(node);
    let p = node.parentElement;
    while (p) {
      if (p === ancestor) return true;
      p = p.parentElement;
    }
    return false;
  }

  function getButtonsInside(container, editor) {
    let raw = [];
    if (typeof container.querySelectorAll === 'function') {
      try {
        raw = Array.from(container.querySelectorAll('button'));
      } catch (_) {
        raw = collectElementsFallback(container).filter((n) => String(n.tagName || '').toUpperCase() === 'BUTTON');
      }
    } else {
      raw = collectElementsFallback(container).filter((n) => String(n.tagName || '').toUpperCase() === 'BUTTON');
    }
    return raw.filter((btn) => {
      if (isElementInside(btn, editor)) return false;
      let p = btn;
      while (p && p !== container) {
        if (typeof p.getAttribute === 'function' && p.getAttribute('data-agy-prompt-enhancer-wrap') === 'true') {
          return false;
        }
        p = p.parentElement;
      }
      return true;
    });
  }

  function findComposerContainerAndAnchor(editor, allComposers) {
    let cur = editor.parentElement;
    let bestContainer = cur || editor;
    let steps = 0;
    while (cur && steps < 7) {
      const tag = String(cur.tagName || '').toUpperCase();
      if (tag === 'BODY' || tag === 'HTML' || tag === 'MAIN') break;
      if (allComposers.length > 1 && countComposersIn(cur, allComposers) > 1) break;
      bestContainer = cur;
      const buttons = getButtonsInside(cur, editor);
      if (buttons.length > 0) {
        const priorityBtn = buttons.find((b) => {
          const aria = typeof b.getAttribute === 'function' ? (b.getAttribute('aria-label') || '') : '';
          const title = typeof b.getAttribute === 'function' ? (b.getAttribute('title') || '') : '';
          const type = typeof b.getAttribute === 'function' ? (b.getAttribute('type') || '') : '';
          return type === 'submit' || VOICE_SEND_ARIA_RE.test(aria) || VOICE_SEND_ARIA_RE.test(title);
        });
        if (priorityBtn) {
          return { container: cur, anchorBtn: priorityBtn };
        }
        let flexBtn = null;
        for (let i = buttons.length - 1; i >= 0; i--) {
          const btn = buttons[i];
          const parent = btn.parentElement;
          let isFlex = false;
          if (parent && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
            try {
              const disp = window.getComputedStyle(parent).display || '';
              isFlex = disp.includes('flex');
            } catch (_) {}
          } else if (parent) {
            isFlex = true;
          }
          if (isFlex) {
            flexBtn = btn;
            break;
          }
        }
        if (flexBtn) {
          return { container: cur, anchorBtn: flexBtn };
        }
      }
      cur = cur.parentElement;
      steps++;
    }
    return { container: bestContainer, anchorBtn: null };
  }

  function readEditorText(editor) {
    if (!editor) return '';
    const tag = String(editor.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      return String(editor.value || '').replace(/\r\n?/g, '\n');
    }
    const raw = typeof editor.innerText === 'string' && editor.innerText.length > 0
      ? editor.innerText
      : (typeof editor.textContent === 'string' ? editor.textContent : '');
    return raw.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  }

  function normalizeComparableText(text) {
    return String(text || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function captureLexicalStateInWorld(targetOrToken) {
    const el = typeof targetOrToken === 'string'
      ? (typeof document !== 'undefined' && typeof document.querySelector === 'function'
        ? document.querySelector('[data-agy-pe-target="' + targetOrToken + '"]')
        : null)
      : targetOrToken;
    if (!el) return null;
    if (typeof targetOrToken === 'string' && typeof el.removeAttribute === 'function') {
      el.removeAttribute('data-agy-pe-target');
    }
    try {
      const lex = el.__lexicalEditor;
      if (lex && typeof lex.getEditorState === 'function') {
        const st = lex.getEditorState();
        if (st && typeof st.toJSON === 'function') {
          return JSON.stringify(st.toJSON());
        }
      }
    } catch (_) {}
    return null;
  }

  async function captureEditorSnapshot(editor) {
    if (!editor) return null;
    if (webFrame && typeof webFrame.executeJavaScript === 'function' && typeof editor.setAttribute === 'function') {
      const token = 'agy_pe_snap_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      editor.setAttribute('data-agy-pe-target', token);
      try {
        const script = '(' + captureLexicalStateInWorld.toString() + ')(' + JSON.stringify(token) + ')';
        const res = await Promise.resolve(webFrame.executeJavaScript(script));
        return typeof res === 'string' && res ? res : null;
      } catch (_) {
        return captureLexicalStateInWorld(editor);
      } finally {
        if (typeof editor.removeAttribute === 'function') {
          editor.removeAttribute('data-agy-pe-target');
        }
      }
    }
    return captureLexicalStateInWorld(editor);
  }

  async function replaceEditorTextInWorld(targetOrToken, text, restoreLexicalJson) {
    const el = typeof targetOrToken === 'string'
      ? (typeof document !== 'undefined' && typeof document.querySelector === 'function'
        ? document.querySelector('[data-agy-pe-target="' + targetOrToken + '"]')
        : null)
      : targetOrToken;
    if (!el) return false;
    if (typeof targetOrToken === 'string' && typeof el.removeAttribute === 'function') {
      el.removeAttribute('data-agy-pe-target');
    }

    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      try {
        const proto = tag === 'TEXTAREA'
          ? (typeof HTMLTextAreaElement !== 'undefined' ? HTMLTextAreaElement.prototype : null)
          : (typeof HTMLInputElement !== 'undefined' ? HTMLInputElement.prototype : null);
        const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
        if (desc && typeof desc.set === 'function') {
          desc.set.call(el, text);
        } else {
          el.value = text;
        }
      } catch (_) {
        el.value = text;
      }
      if (typeof el.dispatchEvent === 'function' && typeof Event === 'function') {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return true;
    }

    // Strategy 0: Atomic Lexical EditorState replacement in Main World
    try {
      const lex = el.__lexicalEditor;
      if (lex && typeof lex.parseEditorState === 'function' && typeof lex.setEditorState === 'function') {
        if (typeof restoreLexicalJson === 'string' && restoreLexicalJson.trim()) {
          const restored = lex.parseEditorState(restoreLexicalJson);
          lex.setEditorState(restored);
          if (typeof lex.focus === 'function') {
            try { lex.focus(); } catch (_) {}
          } else if (typeof el.focus === 'function') {
            try { el.focus(); } catch (_) {}
          }
          return true;
        }

        let rootMeta = {};
        if (typeof lex.getEditorState === 'function') {
          try {
            const curState = lex.getEditorState();
            const curJson = curState && typeof curState.toJSON === 'function' ? curState.toJSON() : null;
            if (curJson && curJson.root) {
              rootMeta = curJson.root;
            }
          } catch (_) {}
        }

        const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
        const nextJson = {
          root: {
            type: rootMeta.type || 'root',
            version: rootMeta.version || 1,
            direction: rootMeta.direction || 'ltr',
            format: rootMeta.format || '',
            indent: rootMeta.indent || 0,
            children: lines.map((line) => ({
              type: 'paragraph',
              version: 1,
              direction: 'ltr',
              format: '',
              indent: 0,
              textFormat: 0,
              textStyle: '',
              children: line ? [{
                type: 'text',
                version: 1,
                detail: 0,
                format: 0,
                mode: 'normal',
                style: '',
                text: line,
              }] : [],
            })),
          },
        };
        const parsed = lex.parseEditorState(JSON.stringify(nextJson));
        lex.setEditorState(parsed);
        if (typeof lex.focus === 'function') {
          try { lex.focus(); } catch (_) {}
        } else if (typeof el.focus === 'function') {
          try { el.focus(); } catch (_) {}
        }
        return true;
      }
    } catch (_) {}

    const hasRealBrowserEditing = typeof document !== 'undefined'
      && typeof document.execCommand === 'function'
      && typeof ClipboardEvent === 'function'
      && typeof DataTransfer === 'function';

    const waitTick = (ms) => {
      if (!hasRealBrowserEditing || typeof setTimeout !== 'function') {
        return Promise.resolve();
      }
      return new Promise((resolve) => setTimeout(resolve, ms));
    };

    const readNorm = (node) => {
      const raw = typeof node.innerText === 'string' && node.innerText.length > 0
        ? node.innerText
        : (typeof node.textContent === 'string' ? node.textContent : '');
      return raw.replace(/\r\n?/g, '\n').trim();
    };

    const selectAll = (node) => {
      if (typeof node.focus === 'function') {
        try { node.focus(); } catch (_) {}
      }
      if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
        try { document.execCommand('selectAll', false, null); } catch (_) {}
      }
      try {
        if (typeof window !== 'undefined' && typeof window.getSelection === 'function' && typeof document !== 'undefined' && typeof document.createRange === 'function') {
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(node);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      } catch (_) {}
      if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof Event === 'function') {
        try { document.dispatchEvent(new Event('selectionchange')); } catch (_) {}
      }
    };

    if (!hasRealBrowserEditing) {
      el.textContent = text;
      if (typeof el.dispatchEvent === 'function') {
        try {
          if (typeof InputEvent === 'function') {
            el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
          } else if (typeof Event === 'function') {
            el.dispatchEvent(new Event('input', { bubbles: true }));
          }
        } catch (_) {}
      }
      return true;
    }

    // Phase 1: Clean Clear (wait for Lexical to commit selectionchange -> delete)
    for (let attempt = 0; attempt < 2 && readNorm(el).length > 0; attempt++) {
      selectAll(el);
      await waitTick(35);
      try { document.execCommand('delete', false, null); } catch (_) {}
      await waitTick(35);
      if (readNorm(el).length > 0 && typeof InputEvent === 'function' && typeof el.dispatchEvent === 'function') {
        try {
          el.dispatchEvent(new InputEvent('beforeinput', {
            inputType: 'deleteContentBackward',
            bubbles: true,
            cancelable: true,
          }));
        } catch (_) {}
        await waitTick(30);
      }
    }

    const nextText = String(text || '');
    if (!nextText) {
      return readNorm(el).length === 0;
    }

    // Phase 2: Single Clean Insert via Lexical paste handler (stop immediately once paste succeeds)
    if (typeof el.focus === 'function') {
      try { el.focus(); } catch (_) {}
    }
    await waitTick(20);

    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', nextText);
      const pasteEvt = new ClipboardEvent('paste', {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(pasteEvt);
    } catch (_) {}

    await waitTick(40);
    if (readNorm(el).length > 0) {
      return true;
    }

    try { document.execCommand('insertText', false, nextText); } catch (_) {}
    await waitTick(35);
    return readNorm(el).length > 0;
  }

  async function writeEditorText(editor, newText, restoreLexicalJson) {
    if (!editor) return false;
    if (webFrame && typeof webFrame.executeJavaScript === 'function' && typeof editor.setAttribute === 'function') {
      const token = 'agy_pe_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      editor.setAttribute('data-agy-pe-target', token);
      try {
        const script = '(' + replaceEditorTextInWorld.toString() + ')('
          + JSON.stringify(token) + ', '
          + JSON.stringify(String(newText || '')) + ', '
          + JSON.stringify(typeof restoreLexicalJson === 'string' ? restoreLexicalJson : null) + ')';
        const res = await Promise.resolve(webFrame.executeJavaScript(script));
        return Boolean(res);
      } catch (_) {
        return await replaceEditorTextInWorld(editor, newText, restoreLexicalJson);
      } finally {
        if (typeof editor.removeAttribute === 'function') {
          editor.removeAttribute('data-agy-pe-target');
        }
      }
    }
    return await replaceEditorTextInWorld(editor, newText, restoreLexicalJson);
  }

  function extractLightConversationContext(editor) {
    if (typeof document === 'undefined' || !document) return '';
    const parts = [];
    try {
      if (typeof document.querySelector === 'function') {
        const projBtn = document.querySelector('button[data-testid="project-selector-trigger"]');
        const projText = projBtn && typeof projBtn.textContent === 'string' ? projBtn.textContent.replace(/\s+/g, ' ').trim() : '';
        if (projText) {
          parts.push('当前项目：' + projText.slice(0, 80));
        }
      }

      let scope = editor ? editor.parentElement : null;
      while (scope && scope !== document.body) {
        const tag = String(scope.tagName || '').toUpperCase();
        const role = typeof scope.getAttribute === 'function' ? scope.getAttribute('role') : '';
        if (tag === 'MAIN' || role === 'main') break;
        scope = scope.parentElement;
      }
      const root = scope || document.body;
      if (root && typeof root.querySelectorAll === 'function') {
        const nodes = Array.from(root.querySelectorAll('[data-testid="user-message-content"], .user-message, [data-testid="assistant-message"], [data-testid="agent-message"]'));
        const snippets = [];
        for (let i = Math.max(0, nodes.length - 6); i < nodes.length; i++) {
          const node = nodes[i];
          if (!node || isElementInside(editor, node)) continue;
          let raw = typeof node.textContent === 'string' ? node.textContent : '';
          raw = raw.replace(/```[\s\S]*?```/g, '[代码片段]').replace(/\s+/g, ' ').trim();
          if (!raw) continue;
          snippets.push(raw.slice(0, 320));
        }
        const recent = snippets.slice(-2);
        if (recent.length > 0) {
          parts.push('近期对话：\n' + recent.join('\n---\n'));
        }
      }
    } catch (_) {}
    return parts.join('\n').slice(0, 1000);
  }

  function closeSettingsPopover() {
    if (outsideClickHandler && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('mousedown', outsideClickHandler, true);
      outsideClickHandler = null;
    }
    if (escapeKeyHandler && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('keydown', escapeKeyHandler, true);
      escapeKeyHandler = null;
    }
    if (activePopover && activePopover.parentNode) {
      activePopover.parentNode.removeChild(activePopover);
    }
    activePopover = null;
  }

  async function openSettingsPopover(anchorEl, noticeText) {
    if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') return;
    if (activePopover) {
      closeSettingsPopover();
      if (!noticeText) return;
    }
    ensureStyles();

    const dark = detectDarkTheme();
    const palette = dark
      ? {
          bg: '#1c1f26',
          border: 'rgba(255,255,255,0.14)',
          text: '#e5e7eb',
          muted: '#9ca3af',
          inputBg: '#12151b',
          inputBorder: 'rgba(255,255,255,0.16)',
          accent: '#3b82f6',
          accentText: '#ffffff',
          secondaryBg: 'rgba(255,255,255,0.08)',
          noticeBg: 'rgba(59,130,246,0.14)',
          noticeBorder: 'rgba(59,130,246,0.35)',
          noticeText: '#bfdbfe',
        }
      : {
          bg: '#ffffff',
          border: 'rgba(0,0,0,0.14)',
          text: '#111827',
          muted: '#6b7280',
          inputBg: '#f9fafb',
          inputBorder: 'rgba(0,0,0,0.18)',
          accent: '#2563eb',
          accentText: '#ffffff',
          secondaryBg: 'rgba(0,0,0,0.06)',
          noticeBg: 'rgba(37,99,235,0.08)',
          noticeBorder: 'rgba(37,99,235,0.25)',
          noticeText: '#1d4ed8',
        };

    let config = {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-chat',
      style: 'auto',
      customSystemPrompt: '',
      includeContext: true,
      autoTranslateThought: true,
    };
    let presets = {
      deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', requiresKey: true },
      gemini: { label: 'Google Gemini（免费额度）', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-3.5-flash-lite', requiresKey: true },
      zhipu: { label: '智谱 BigModel（glm-4-flash 免费）', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash', requiresKey: true },
      siliconflow: { label: '硅基流动 SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct', requiresKey: true },
      openai: { label: 'OpenAI / 兼容接口', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', requiresKey: true },
      ollama: { label: '本地 Ollama（无需 Key）', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b', requiresKey: false },
      custom: { label: '自定义 OpenAI 兼容', baseUrl: '', model: '', requiresKey: true },
    };

    if (ipcRenderer && typeof ipcRenderer.invoke === 'function') {
      try {
        const res = await ipcRenderer.invoke('agy-prompt-enhancer:get-config');
        if (res && res.ok && res.config) {
          config = Object.assign(config, res.config);
        }
        if (res && res.presets) {
          presets = res.presets;
        }
        updateConfigSummary(config, presets);
      } catch (_) {}
    }

    const pop = document.createElement('div');
    pop.setAttribute('data-agy-prompt-enhancer-popover', 'true');
    if (pop.style) {
      pop.style.background = palette.bg;
      pop.style.border = '1px solid ' + palette.border;
      pop.style.color = palette.text;
    }

    const inputStyle = [
      'width:100%',
      'padding:6px 8px',
      'border-radius:6px',
      'font-size:12px',
      'outline:none',
      'background:' + palette.inputBg,
      'color:' + palette.text,
      'border:1px solid ' + palette.inputBorder,
    ].join(';');

    const labelStyle = 'display:block;font-size:11px;margin:8px 0 4px;color:' + palette.muted + ';';
    const noticeHtml = noticeText
      ? '<div data-pe-notice="true" style="margin-bottom:8px;padding:7px 9px;border-radius:7px;font-size:11px;line-height:1.45;background:' + palette.noticeBg + ';border:1px solid ' + palette.noticeBorder + ';color:' + palette.noticeText + ';">' + String(noticeText).replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</div>'
      : '';

    pop.innerHTML = [
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">',
      '  <strong style="font-size:13px;">提示词增强模型设置 ✨</strong>',
      '  <button type="button" data-pe-close="true" style="border:none;background:transparent;color:' + palette.muted + ';cursor:pointer;font-size:14px;padding:2px 6px;">✕</button>',
      '</div>',
      noticeHtml,
      '<label style="' + labelStyle + '">模型服务商</label>',
      '<select data-pe-field="provider" style="' + inputStyle + '"></select>',
      '<label style="' + labelStyle + '">接口地址（Base URL）</label>',
      '<input type="text" data-pe-field="baseUrl" placeholder="https://api.deepseek.com/v1" style="' + inputStyle + '" />',
      '<label style="' + labelStyle + '">API Key</label>',
      '<div style="display:flex;gap:6px;">',
      '  <input type="password" data-pe-field="apiKey" placeholder="sk-... / AIza...（本地 Ollama / 127.0.0.1 接口可留空）" style="' + inputStyle + ';flex:1;" />',
      '  <button type="button" data-pe-toggle-key="true" style="border:1px solid ' + palette.inputBorder + ';background:' + palette.secondaryBg + ';color:' + palette.text + ';border-radius:6px;padding:0 8px;cursor:pointer;font-size:11px;">显示</button>',
      '</div>',
      '<label style="' + labelStyle + '">模型名称（Model）</label>',
      '<input type="text" data-pe-field="model" placeholder="deepseek-chat" style="' + inputStyle + '" />',
      '<label style="' + labelStyle + '">增强风格</label>',
      '<select data-pe-field="style" style="' + inputStyle + '">',
      '  <option value="auto">智能增强（默认，自然流畅）</option>',
      '  <option value="coding">编程开发</option>',
      '  <option value="debug">故障排查</option>',
      '  <option value="architect">方案设计</option>',
      '  <option value="english">专业英文提示词</option>',
      '  <option value="custom">自定义提示词模板</option>',
      '</select>',
      '<div data-pe-custom-wrap="true" style="display:none;">',
      '  <label style="' + labelStyle + '">自定义 System Prompt</label>',
      '  <textarea data-pe-field="customSystemPrompt" rows="3" placeholder="输入自定义系统提示词..." style="' + inputStyle + ';resize:vertical;"></textarea>',
      '</div>',
      '<label style="display:flex;align-items:center;gap:6px;margin-top:8px;font-size:11px;color:' + palette.text + ';cursor:pointer;">',
      '  <input type="checkbox" data-pe-field="includeContext" />',
      '  <span>附带当前对话与项目上下文（更精准理解指代）</span>',
      '</label>',
      '<label style="display:flex;align-items:center;gap:6px;margin-top:6px;font-size:11px;color:' + palette.text + ';cursor:pointer;">',
      '  <input type="checkbox" data-pe-field="autoTranslateThought" />',
      '  <span>自动翻译展开的思考过程（点击“译”随时切换原文）</span>',
      '</label>',
      '<div data-pe-status="true" style="min-height:18px;margin-top:8px;font-size:11px;color:' + palette.muted + ';"></div>',
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px;">',
      '  <button type="button" data-pe-test="true" style="border:1px solid ' + palette.inputBorder + ';background:' + palette.secondaryBg + ';color:' + palette.text + ';border-radius:6px;padding:6px 10px;cursor:pointer;font-size:12px;">测试连接</button>',
      '  <div style="display:flex;gap:6px;">',
      '    <button type="button" data-pe-close="true" style="border:1px solid ' + palette.inputBorder + ';background:' + palette.secondaryBg + ';color:' + palette.text + ';border-radius:6px;padding:6px 10px;cursor:pointer;font-size:12px;">取消</button>',
      '    <button type="button" data-pe-save="true" style="border:none;background:' + palette.accent + ';color:' + palette.accentText + ';border-radius:6px;padding:6px 12px;cursor:pointer;font-size:12px;font-weight:600;">保存</button>',
      '  </div>',
      '</div>',
    ].join('\n');

    const providerSelect = typeof pop.querySelector === 'function' ? pop.querySelector('[data-pe-field="provider"]') : null;
    const baseUrlInput = typeof pop.querySelector === 'function' ? pop.querySelector('[data-pe-field="baseUrl"]') : null;
    const apiKeyInput = typeof pop.querySelector === 'function' ? pop.querySelector('[data-pe-field="apiKey"]') : null;
    const modelInput = typeof pop.querySelector === 'function' ? pop.querySelector('[data-pe-field="model"]') : null;
    const styleSelect = typeof pop.querySelector === 'function' ? pop.querySelector('[data-pe-field="style"]') : null;
    const customInput = typeof pop.querySelector === 'function' ? pop.querySelector('[data-pe-field="customSystemPrompt"]') : null;
    const includeContextInput = typeof pop.querySelector === 'function' ? pop.querySelector('[data-pe-field="includeContext"]') : null;
    const autoThoughtInput = typeof pop.querySelector === 'function' ? pop.querySelector('[data-pe-field="autoTranslateThought"]') : null;
    const customWrap = typeof pop.querySelector === 'function' ? pop.querySelector('[data-pe-custom-wrap="true"]') : null;
    const statusBox = typeof pop.querySelector === 'function' ? pop.querySelector('[data-pe-status="true"]') : null;

    if (providerSelect) {
      Object.keys(presets).forEach((key) => {
        const opt = document.createElement('option');
        opt.value = key;
        opt.textContent = presets[key].label || key;
        providerSelect.appendChild(opt);
      });
      providerSelect.value = presets[config.provider] ? config.provider : 'deepseek';
      providerSelect.addEventListener('change', () => {
        const p = presets[providerSelect.value];
        if (p) {
          if (baseUrlInput && p.baseUrl !== undefined) baseUrlInput.value = p.baseUrl;
          if (modelInput && p.model !== undefined) modelInput.value = p.model;
        }
      });
    }

    if (baseUrlInput) baseUrlInput.value = config.baseUrl || '';
    if (apiKeyInput) apiKeyInput.value = config.apiKey || '';
    if (modelInput) modelInput.value = config.model || '';
    if (styleSelect) {
      styleSelect.value = config.style === 'general' ? 'auto' : (config.style || 'auto');
    }
    if (customInput) customInput.value = config.customSystemPrompt || '';
    if (includeContextInput) includeContextInput.checked = config.includeContext !== false;
    if (autoThoughtInput) autoThoughtInput.checked = config.autoTranslateThought !== false;

    const syncVisibility = () => {
      if (customWrap && styleSelect) {
        customWrap.style.display = styleSelect.value === 'custom' ? 'block' : 'none';
      }
    };
    syncVisibility();

    if (styleSelect) {
      styleSelect.addEventListener('change', syncVisibility);
    }

    const toggleKeyBtn = typeof pop.querySelector === 'function' ? pop.querySelector('[data-pe-toggle-key="true"]') : null;
    if (toggleKeyBtn && apiKeyInput) {
      toggleKeyBtn.addEventListener('click', () => {
        const isPwd = apiKeyInput.type === 'password';
        apiKeyInput.type = isPwd ? 'text' : 'password';
        toggleKeyBtn.textContent = isPwd ? '隐藏' : '显示';
      });
    }

    const readFormConfig = () => ({
      provider: providerSelect ? providerSelect.value : 'deepseek',
      baseUrl: baseUrlInput ? String(baseUrlInput.value || '').trim() : '',
      apiKey: apiKeyInput ? String(apiKeyInput.value || '').trim() : '',
      model: modelInput ? String(modelInput.value || '').trim() : '',
      style: styleSelect ? styleSelect.value : 'auto',
      customSystemPrompt: customInput ? String(customInput.value || '').trim() : '',
      includeContext: includeContextInput ? Boolean(includeContextInput.checked) : true,
      autoTranslateThought: autoThoughtInput ? Boolean(autoThoughtInput.checked) : true,
    });

    const testBtn = typeof pop.querySelector === 'function' ? pop.querySelector('[data-pe-test="true"]') : null;
    if (testBtn && statusBox) {
      testBtn.addEventListener('click', async () => {
        if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') {
          statusBox.textContent = '当前环境未连接主进程 IPC';
          return;
        }
        statusBox.style.color = palette.muted;
        statusBox.textContent = '正在测试连接...';
        try {
          const res = await ipcRenderer.invoke('agy-prompt-enhancer:test-connection', { config: readFormConfig() });
          statusBox.style.color = res && res.ok ? '#10b981' : '#ef4444';
          statusBox.textContent = (res && res.message) || '测试完成';
        } catch (err) {
          statusBox.style.color = '#ef4444';
          statusBox.textContent = err && err.message ? err.message : '测试失败';
        }
      });
    }

    const saveBtn = typeof pop.querySelector === 'function' ? pop.querySelector('[data-pe-save="true"]') : null;
    if (saveBtn) {
      saveBtn.addEventListener('click', async () => {
        if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') {
          closeSettingsPopover();
          showToast('已应用（离线环境无法持久化）');
          return;
        }
        try {
          const res = await ipcRenderer.invoke('agy-prompt-enhancer:save-config', readFormConfig());
          if (res && res.ok) {
            if (res.config) updateConfigSummary(res.config, presets);
            closeSettingsPopover();
            showToast('提示词增强设置已保存');
          } else if (statusBox) {
            statusBox.style.color = '#ef4444';
            statusBox.textContent = (res && res.error) || '保存失败';
          }
        } catch (err) {
          if (statusBox) {
            statusBox.style.color = '#ef4444';
            statusBox.textContent = err && err.message ? err.message : '保存失败';
          }
        }
      });
    }

    if (typeof pop.querySelectorAll === 'function') {
      pop.querySelectorAll('[data-pe-close="true"]').forEach((closeBtn) => {
        closeBtn.addEventListener('click', closeSettingsPopover);
      });
    }

    document.body.appendChild(pop);
    activePopover = pop;

    try {
      const vw = typeof window !== 'undefined' ? (window.innerWidth || 1024) : 1024;
      const vh = typeof window !== 'undefined' ? (window.innerHeight || 768) : 768;
      const rect = anchorEl && typeof anchorEl.getBoundingClientRect === 'function'
        ? anchorEl.getBoundingClientRect()
        : { left: vw - 360, top: vh - 360, right: vw - 20, bottom: vh - 20 };
      const popRect = typeof pop.getBoundingClientRect === 'function'
        ? pop.getBoundingClientRect()
        : { width: 340, height: 360 };
      const popW = popRect.width || 340;
      const popH = popRect.height || 360;

      const left = Math.min(Math.max(12, rect.right - popW), vw - popW - 12);
      let top = rect.top - popH - 10;
      if (top < 12) {
        top = Math.min(vh - popH - 12, rect.bottom + 10);
      }
      if (pop.style) {
        pop.style.left = Math.max(12, left) + 'px';
        pop.style.top = Math.max(12, top) + 'px';
      }
    } catch (_) {
      if (pop.style) {
        pop.style.right = '20px';
        pop.style.bottom = '72px';
      }
    }

    outsideClickHandler = (ev) => {
      const t = ev && ev.target;
      if (!t) return;
      if (isElementInside(t, pop) || isElementInside(t, anchorEl)) return;
      closeSettingsPopover();
    };
    escapeKeyHandler = (ev) => {
      if (ev && ev.key === 'Escape') {
        closeSettingsPopover();
      }
    };
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('mousedown', outsideClickHandler, true);
      document.addEventListener('keydown', escapeKeyHandler, true);
    }
  }

  function mountButtonForEditor(editor, allComposers) {
    if (!editor || typeof document === 'undefined' || typeof document.createElement !== 'function') return null;

    const existing = mountedByEditor.get(editor);
    if (existing && existing.wrap) {
      const stillAttached = typeof document.contains === 'function'
        ? document.contains(existing.wrap)
        : Boolean(existing.wrap.parentElement);
      if (stillAttached) {
        if (typeof existing.syncEnhanceStateWithEditor === 'function') {
          existing.syncEnhanceStateWithEditor();
        }
        return existing;
      }
      if (existing.editorObserver && typeof existing.editorObserver.disconnect === 'function') {
        try { existing.editorObserver.disconnect(); } catch (_) {}
      }
      activeEntries.delete(existing);
    }

    ensureStyles();
    const { container, anchorBtn } = findComposerContainerAndAnchor(editor, allComposers);
    if (!container) return null;

    const wrap = document.createElement('span');
    wrap.setAttribute('data-agy-prompt-enhancer-wrap', 'true');

    const btn = document.createElement('button');
    btn.setAttribute('type', 'button');
    btn.setAttribute('data-agy-prompt-enhancer-btn', 'true');

    const setButtonState = (state) => {
      const nextState = state === 'undo' ? 'undo' : 'enhance';
      btn.setAttribute('data-pe-state', nextState);
      btn.textContent = '';
      if (nextState === 'undo') {
        btn.setAttribute('aria-label', '撤销增强');
        btn.setAttribute('title', '点击恢复原始提示词（右键打开设置）');
        createUndoIcon(btn);
      } else {
        btn.setAttribute('aria-label', '提示词增强');
        btn.setAttribute('title', '提示词增强（右键或 Alt+点击配置模型，快捷键 Ctrl+Shift+E）');
        createSparkleIcon(btn);
      }
    };

    setButtonState('enhance');
    wrap.appendChild(btn);

    if (anchorBtn && anchorBtn.parentElement && typeof anchorBtn.parentElement.insertBefore === 'function') {
      anchorBtn.parentElement.insertBefore(wrap, anchorBtn);
    } else if (typeof container.appendChild === 'function') {
      wrap.setAttribute('data-agy-pe-floating', 'true');
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function' && container.style) {
        try {
          if (window.getComputedStyle(container).position === 'static') {
            container.style.position = 'relative';
          }
        } catch (_) {}
      }
      container.appendChild(wrap);
    }

    const entry = {
      wrap,
      btn,
      lastOriginalText: null,
      lastOriginalLexicalJson: null,
      lastEnhancedText: null,
      editorObserver: null,
      inFlight: false,
      programmaticWrite: false,
      setButtonState,
      resetEnhanceState: null,
      syncEnhanceStateWithEditor: null,
    };

    const resetEnhanceState = () => {
      entry.lastOriginalText = null;
      entry.lastOriginalLexicalJson = null;
      entry.lastEnhancedText = null;
      if (btn.getAttribute('data-pe-state') !== 'enhance') {
        setButtonState('enhance');
      }
    };

    const syncEnhanceStateWithEditor = () => {
      if (entry.programmaticWrite || entry.inFlight) return;
      if (btn.getAttribute('data-pe-state') !== 'undo') return;
      const cur = normalizeComparableText(readEditorText(editor));
      if (!cur || (entry.lastEnhancedText !== null && cur !== entry.lastEnhancedText)) {
        resetEnhanceState();
      }
    };

    entry.resetEnhanceState = resetEnhanceState;
    entry.syncEnhanceStateWithEditor = syncEnhanceStateWithEditor;

    const triggerPrimaryAction = async () => {
      if (entry.inFlight) return;

      if (btn.getAttribute('data-pe-state') === 'undo' && typeof entry.lastOriginalText === 'string') {
        const cur = normalizeComparableText(readEditorText(editor));
        if (!cur) {
          resetEnhanceState();
          showToast('请先输入需要增强的提示词');
          return;
        }
        if (entry.lastEnhancedText !== null && cur !== entry.lastEnhancedText) {
          resetEnhanceState();
        } else {
          entry.inFlight = true;
          btn.disabled = true;
          try {
            const orig = entry.lastOriginalText;
            const origLexical = entry.lastOriginalLexicalJson;
            entry.programmaticWrite = true;
            try {
              await writeEditorText(editor, orig, origLexical);
            } finally {
              entry.programmaticWrite = false;
            }
            resetEnhanceState();
            showToast('已恢复原始提示词');
          } catch (err) {
            showToast(err && err.message ? err.message : '恢复原始提示词失败', true);
          } finally {
            entry.inFlight = false;
            btn.disabled = false;
          }
          return;
        }
      }

      const rawText = readEditorText(editor).trim();
      if (!rawText) {
        resetEnhanceState();
        showToast('请先输入需要增强的提示词');
        return;
      }

      if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') {
        void openSettingsPopover(btn, '当前环境未连接主进程增强服务，请检查客户端安装或配置');
        return;
      }

      entry.inFlight = true;
      btn.setAttribute('data-loading', 'true');
      btn.disabled = true;

      try {
        const origLexicalSnapshot = await captureEditorSnapshot(editor);
        const context = extractLightConversationContext(editor);
        const res = await ipcRenderer.invoke('agy-prompt-enhancer:enhance', { text: rawText, context });

        if (res && res.code === 'MISSING_API_KEY') {
          void openSettingsPopover(btn, '请先配置大模型 API Key（或选择本地 Ollama），配置后点击 ✨ 即可智能增强提示词');
          return;
        }

        if (!res || !res.ok || !res.enhanced) {
          showToast((res && res.error) || '提示词增强失败', true);
          return;
        }

        entry.lastOriginalText = rawText;
        entry.lastOriginalLexicalJson = origLexicalSnapshot;
        entry.programmaticWrite = true;
        try {
          await writeEditorText(editor, res.enhanced);
          const hasBrowserFlush = typeof document !== 'undefined'
            && typeof document.execCommand === 'function'
            && typeof ClipboardEvent === 'function'
            && typeof DataTransfer === 'function'
            && typeof setTimeout === 'function';
          if (hasBrowserFlush) {
            await new Promise((resolve) => setTimeout(resolve, 60));
          }
          entry.lastEnhancedText = normalizeComparableText(readEditorText(editor)) || normalizeComparableText(res.enhanced);
        } finally {
          entry.programmaticWrite = false;
        }
        setButtonState('undo');
        showToast('提示词已增强 ✨（再次点击 ↺ 可撤销）');
      } catch (err) {
        showToast(err && err.message ? err.message : '提示词增强异常', true);
      } finally {
        entry.inFlight = false;
        btn.removeAttribute('data-loading');
        btn.disabled = false;
      }
    };

    btn.addEventListener('mousedown', (ev) => {
      if (ev && typeof ev.preventDefault === 'function') {
        ev.preventDefault();
      }
    });

    btn.addEventListener('click', (ev) => {
      if (ev && ev.altKey) {
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
        void openSettingsPopover(btn);
        return;
      }
      void triggerPrimaryAction();
    });

    btn.addEventListener('contextmenu', (ev) => {
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      void openSettingsPopover(btn);
    });

    if (typeof editor.addEventListener === 'function') {
      editor.addEventListener('keydown', (ev) => {
        if (!ev) return;
        const mod = Boolean(ev.ctrlKey || ev.metaKey);
        const lowerKey = String(ev.key || '').toLowerCase();
        if (mod && ev.shiftKey && lowerKey === 'e') {
          if (typeof ev.preventDefault === 'function') ev.preventDefault();
          if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
          void triggerPrimaryAction();
          return;
        }
        if (mod && ev.shiftKey && lowerKey === 'x') {
          if (btn.getAttribute('data-pe-state') === 'undo') {
            if (typeof ev.preventDefault === 'function') ev.preventDefault();
            if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
            resetEnhanceState();
            showToast('已重置为待增强模式');
          }
          return;
        }
        if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
          setTimeout(syncEnhanceStateWithEditor, 60);
          setTimeout(syncEnhanceStateWithEditor, 200);
        }
      });
      const onEditorEditEvent = () => {
        syncEnhanceStateWithEditor();
        setTimeout(syncEnhanceStateWithEditor, 30);
      };
      ['input', 'keyup', 'cut', 'paste'].forEach((evtName) => {
        editor.addEventListener(evtName, onEditorEditEvent);
      });
    }

    if (typeof MutationObserver === 'function') {
      try {
        const edObs = new MutationObserver(() => {
          syncEnhanceStateWithEditor();
        });
        edObs.observe(editor, { childList: true, subtree: true, characterData: true });
        entry.editorObserver = edObs;
      } catch (_) {}
    }

    if (container && typeof container.addEventListener === 'function') {
      container.addEventListener('click', (ev) => {
        const t = ev && ev.target;
        if (t && isElementInside(t, wrap)) return;
        setTimeout(syncEnhanceStateWithEditor, 50);
        setTimeout(syncEnhanceStateWithEditor, 200);
      }, true);
    }

    mountedByEditor.set(editor, entry);
    activeEntries.add(entry);
    return entry;
  }

  function updateConfigSummary(cfg, presets) {
    if (!cfg || typeof cfg !== 'object') return configSummary;
    const presetMap = presets && typeof presets === 'object' ? presets : {};
    const p = presetMap[cfg.provider];
    const effectiveBaseUrl = cfg.baseUrl || (p && p.baseUrl) || '';
    const isLocalEndpoint = isLocalLoopbackUrl(effectiveBaseUrl);
    const requiresKey = !isLocalEndpoint && (p ? Boolean(p.requiresKey) : cfg.provider !== 'ollama');
    const configured = !requiresKey || Boolean(cfg.apiKey && String(cfg.apiKey).trim());
    configSummary = {
      autoTranslateThought: cfg.autoTranslateThought !== false,
      configured,
    };
    return configSummary;
  }

  async function ensureConfigSummary() {
    if (configSummary) return configSummary;
    if (configSummaryPromise) return configSummaryPromise;
    if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') {
      configSummary = { autoTranslateThought: false, configured: false };
      return configSummary;
    }
    configSummaryPromise = (async () => {
      try {
        const res = await ipcRenderer.invoke('agy-prompt-enhancer:get-config');
        if (res && res.ok && res.config) {
          return updateConfigSummary(res.config, res.presets);
        }
      } catch (_) {}
      configSummary = { autoTranslateThought: true, configured: false };
      return configSummary;
    })().finally(() => {
      configSummaryPromise = null;
    });
    return configSummaryPromise;
  }

  function isLikelyChineseUiText(text) {
    const stripped = String(text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`]*`/g, ' ');
    const cjk = stripped.match(/[\u4e00-\u9fff]/g);
    const latin = stripped.match(/[A-Za-z]/g);
    const cjkCount = cjk ? cjk.length : 0;
    const latinCount = latin ? latin.length : 0;
    if (latinCount < 12) return cjkCount > 0 || latinCount === 0;
    return cjkCount / (cjkCount + latinCount) >= 0.45;
  }

  function appendSafeTextNode(parent, str) {
    if (!str) return;
    if (typeof document !== 'undefined' && typeof document.createTextNode === 'function') {
      parent.appendChild(document.createTextNode(str));
    } else {
      const span = document.createElement('span');
      span.textContent = str;
      parent.appendChild(span);
    }
  }

  function appendInlineMarkdownSafe(parent, lineText) {
    const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*)/g;
    let lastIdx = 0;
    let m;
    while ((m = tokenRe.exec(lineText)) !== null) {
      if (m.index > lastIdx) {
        appendSafeTextNode(parent, lineText.slice(lastIdx, m.index));
      }
      const tok = m[0];
      if (tok.startsWith('`') && tok.endsWith('`') && tok.length >= 2) {
        const codeEl = document.createElement('code');
        codeEl.textContent = tok.slice(1, -1);
        parent.appendChild(codeEl);
      } else if (tok.startsWith('**') && tok.endsWith('**') && tok.length >= 4) {
        const strongEl = document.createElement('strong');
        strongEl.textContent = tok.slice(2, -2);
        parent.appendChild(strongEl);
      } else {
        appendSafeTextNode(parent, tok);
      }
      lastIdx = m.index + tok.length;
    }
    if (lastIdx < lineText.length) {
      appendSafeTextNode(parent, lineText.slice(lastIdx));
    }
  }

  function renderThoughtMarkdownSafe(container, markdownText) {
    if (!container || typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    container.textContent = '';
    const lines = String(markdownText || '').replace(/\r\n?/g, '\n').split('\n');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^```/.test(line.trim())) {
        const codeLines = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i].trim())) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = codeLines.join('\n');
        pre.appendChild(code);
        container.appendChild(pre);
        continue;
      }
      if (!line.trim()) {
        i++;
        continue;
      }
      if (/^\s*[-*•]\s+/.test(line)) {
        const ul = document.createElement('ul');
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          const li = document.createElement('li');
          appendInlineMarkdownSafe(li, lines[i].replace(/^\s*[-*•]\s+/, ''));
          ul.appendChild(li);
          i++;
        }
        container.appendChild(ul);
        continue;
      }
      if (/^\s*\d+\.\s+/.test(line)) {
        const ol = document.createElement('ol');
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const li = document.createElement('li');
          appendInlineMarkdownSafe(li, lines[i].replace(/^\s*\d+\.\s+/, ''));
          ol.appendChild(li);
          i++;
        }
        container.appendChild(ol);
        continue;
      }
      const paraLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^```/.test(lines[i].trim()) &&
        !/^\s*[-*•]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        paraLines.push(lines[i]);
        i++;
      }
      const p = document.createElement('p');
      for (let idx = 0; idx < paraLines.length; idx++) {
        if (idx > 0) p.appendChild(document.createElement('br'));
        appendInlineMarkdownSafe(p, paraLines[idx]);
      }
      container.appendChild(p);
    }
  }

  function findThinkingBodySibling(triggerBtn) {
    const parent = triggerBtn && triggerBtn.parentElement;
    if (!parent || !parent.children) return null;
    for (let i = 0; i < parent.children.length; i++) {
      const ch = parent.children[i];
      if (!ch || ch === triggerBtn) continue;
      if (typeof ch.getAttribute === 'function' && ch.getAttribute('data-agy-thought-translation-box') === 'true') {
        continue;
      }
      return ch;
    }
    return null;
  }

  function getTriggerOwnText(triggerBtn, pillBtn) {
    if (!triggerBtn) return '';
    const raw = typeof triggerBtn.textContent === 'string' ? triggerBtn.textContent : '';
    const pillText = pillBtn && typeof pillBtn.textContent === 'string' ? pillBtn.textContent : '';
    if (pillText && raw.endsWith(pillText)) {
      return raw.slice(0, raw.length - pillText.length).trim();
    }
    return raw.trim();
  }

  function setThoughtPillMode(state, mode, loading) {
    const pill = state.pill;
    if (!pill) return;
    if (loading) {
      pill.setAttribute('data-loading', 'true');
      pill.textContent = '译中…';
      pill.setAttribute('title', '正在翻译思考过程...');
      return;
    }
    pill.removeAttribute('data-loading');
    if (mode === 'zh') {
      pill.setAttribute('data-thought-mode', 'zh');
      pill.textContent = '原文';
      pill.setAttribute('title', '点击切换回英文思考原文');
    } else if (state.translatedText && state.translatedSourceText === state.lastSeenText) {
      pill.setAttribute('data-thought-mode', 'orig');
      pill.textContent = '译文';
      pill.setAttribute('title', '点击切换为中文思考译文');
    } else {
      pill.setAttribute('data-thought-mode', 'orig');
      pill.textContent = '译';
      pill.setAttribute('title', '点击翻译此思考过程为中文');
    }
  }

  function applyThoughtTranslationView(state, showZh) {
    const bodyEl = findThinkingBodySibling(state.triggerBtn);
    if (!bodyEl) return;
    if (showZh && state.translatedText) {
      if (!state.box || state.box.parentElement !== state.triggerBtn.parentElement) {
        const box = document.createElement('div');
        box.setAttribute('data-agy-thought-translation-box', 'true');
        if (box.classList && typeof box.classList.add === 'function') {
          box.classList.add('thought-content');
        } else {
          box.setAttribute('class', 'thought-content');
        }
        const parent = state.triggerBtn.parentElement;
        const nextSib = bodyEl.nextSibling || null;
        if (nextSib && typeof parent.insertBefore === 'function') {
          parent.insertBefore(box, nextSib);
        } else if (typeof parent.appendChild === 'function') {
          parent.appendChild(box);
        }
        state.box = box;
      }
      renderThoughtMarkdownSafe(state.box, state.translatedText);
      if (state.box.style) state.box.style.display = '';
      bodyEl.setAttribute('data-agy-thought-hidden', 'true');
      state.mode = 'zh';
      setThoughtPillMode(state, 'zh', false);
    } else {
      bodyEl.removeAttribute('data-agy-thought-hidden');
      if (state.box && state.box.style) {
        state.box.style.display = 'none';
      }
      state.mode = 'orig';
      setThoughtPillMode(state, 'orig', false);
    }
  }

  async function triggerThoughtTranslate(state, isManual) {
    if (!state || state.inFlight) return;
    const triggerBtn = state.triggerBtn;
    if (!triggerBtn) return;

    if (isManual && state.mode === 'zh') {
      applyThoughtTranslationView(state, false);
      return;
    }

    let bodyEl = findThinkingBodySibling(triggerBtn);
    let bodyText = bodyEl && typeof bodyEl.textContent === 'string' ? bodyEl.textContent.trim() : '';

    if (isManual && (!bodyEl || !bodyText)) {
      if (typeof triggerBtn.click === 'function') {
        try { triggerBtn.click(); } catch (_) {}
      }
      await new Promise((resolve) => setTimeout(resolve, 180));
      bodyEl = findThinkingBodySibling(triggerBtn);
      bodyText = bodyEl && typeof bodyEl.textContent === 'string' ? bodyEl.textContent.trim() : '';
    }

    if (!bodyText) {
      if (isManual) showToast('请先展开思考过程后再翻译');
      return;
    }

    state.lastSeenText = bodyText;
    if (state.translatedText && state.translatedSourceText === bodyText) {
      applyThoughtTranslationView(state, true);
      return;
    }

    if (isLikelyChineseUiText(bodyText)) {
      if (isManual) showToast('当前思考过程已为中文');
      return;
    }

    if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') {
      if (isManual) showToast('当前环境未连接主进程翻译服务', true);
      return;
    }

    if (!isManual && thoughtAutoInFlight >= 2) {
      return;
    }

    state.inFlight = true;
    if (!isManual) thoughtAutoInFlight++;
    setThoughtPillMode(state, state.mode, true);

    try {
      const res = await ipcRenderer.invoke('agy-prompt-enhancer:translate-thought', { text: bodyText });
      if (res && res.code === 'MISSING_API_KEY') {
        if (isManual) {
          void openSettingsPopover(state.pill, '请先配置大模型 API Key（或选择本地 Ollama），配置后即可翻译思考过程');
        }
        return;
      }
      if (!res || !res.ok || !res.translated) {
        if (isManual) {
          showToast((res && res.error) || '思考过程翻译失败', true);
        }
        return;
      }
      state.translatedSourceText = bodyText;
      state.translatedText = res.translated;
      applyThoughtTranslationView(state, true);
    } catch (err) {
      if (isManual) {
        showToast(err && err.message ? err.message : '思考过程翻译异常', true);
      }
    } finally {
      state.inFlight = false;
      if (!isManual && thoughtAutoInFlight > 0) thoughtAutoInFlight--;
      setThoughtPillMode(state, state.mode, false);
    }
  }

  function scheduleThoughtAutoTranslate(state, bodyText) {
    if (!state || state.inFlight) return;
    if (state.autoTimer) {
      clearTimeout(state.autoTimer);
      state.autoTimer = null;
    }
    state.autoTimer = setTimeout(async () => {
      state.autoTimer = null;
      const latestTriggerLabel = getTriggerOwnText(state.triggerBtn, state.pill);
      if (STREAMING_THOUGHT_RE.test(latestTriggerLabel)) return;
      const latestBody = findThinkingBodySibling(state.triggerBtn);
      const latestText = latestBody && typeof latestBody.textContent === 'string' ? latestBody.textContent.trim() : '';
      if (!latestText || latestText !== bodyText || latestText.length < 20 || isLikelyChineseUiText(latestText)) return;
      if (state.translatedSourceText === latestText) return;
      const summary = await ensureConfigSummary();
      if (!summary || !summary.autoTranslateThought || !summary.configured) return;
      await triggerThoughtTranslate(state, false);
    }, 1000);
  }

  function scanAndMountThoughtTranslators(root) {
    const base = root || (typeof document !== 'undefined' ? document.body : null);
    if (!base || typeof document === 'undefined' || typeof document.createElement !== 'function') return [];
    let triggers = [];
    if (typeof base.querySelectorAll === 'function') {
      try {
        triggers = Array.from(base.querySelectorAll('button[data-testid="thinking-collapsible-trigger"]'));
      } catch (_) {
        triggers = [];
      }
    }
    const mounted = [];
    for (const triggerBtn of triggers) {
      if (!triggerBtn || !triggerBtn.parentElement) continue;
      let state = thoughtStates.get(triggerBtn);
      if (!state) {
        ensureStyles();
        const pill = document.createElement('span');
        pill.setAttribute('role', 'button');
        pill.setAttribute('tabindex', '0');
        pill.setAttribute('data-agy-thought-translate-btn', 'true');
        pill.textContent = '译';
        pill.setAttribute('title', '点击翻译此思考过程为中文');

        state = {
          triggerBtn,
          pill,
          box: null,
          mode: 'orig',
          inFlight: false,
          lastSeenText: '',
          translatedSourceText: '',
          translatedText: '',
          autoTimer: null,
        };

        const stopAndAct = (ev) => {
          if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
          if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        };
        pill.addEventListener('mousedown', stopAndAct);
        pill.addEventListener('click', (ev) => {
          stopAndAct(ev);
          void triggerThoughtTranslate(state, true);
        });
        pill.addEventListener('keydown', (ev) => {
          if (ev && (ev.key === 'Enter' || ev.key === ' ')) {
            stopAndAct(ev);
            void triggerThoughtTranslate(state, true);
          }
        });

        triggerBtn.appendChild(pill);
        thoughtStates.set(triggerBtn, state);
        activeThoughtStates.add(state);
      } else if (!pillIsAttached(triggerBtn, state.pill)) {
        triggerBtn.appendChild(state.pill);
      }

      const bodyEl = findThinkingBodySibling(triggerBtn);
      const bodyText = bodyEl && typeof bodyEl.textContent === 'string' ? bodyEl.textContent.trim() : '';
      const triggerLabel = getTriggerOwnText(triggerBtn, state.pill);
      if (bodyText && bodyText !== state.lastSeenText) {
        state.lastSeenText = bodyText;
        if (state.mode === 'zh' && state.translatedSourceText !== bodyText) {
          applyThoughtTranslationView(state, false);
        }
        if (bodyText.length >= 20 && !STREAMING_THOUGHT_RE.test(triggerLabel) && !isLikelyChineseUiText(bodyText)) {
          scheduleThoughtAutoTranslate(state, bodyText);
        }
      }
      mounted.push(state);
    }

    activeThoughtStates.forEach((st) => {
      const attached = typeof document.contains === 'function'
        ? document.contains(st.triggerBtn)
        : Boolean(st.triggerBtn && st.triggerBtn.parentElement);
      if (!attached) {
        if (st.autoTimer) clearTimeout(st.autoTimer);
        activeThoughtStates.delete(st);
      }
    });
    return mounted;
  }

  function pillIsAttached(triggerBtn, pill) {
    if (!triggerBtn || !pill) return false;
    if (typeof triggerBtn.contains === 'function') return triggerBtn.contains(pill);
    return pill.parentElement === triggerBtn;
  }

  function syncAllMountedStates() {
    activeEntries.forEach((entry) => {
      const attached = typeof document !== 'undefined' && typeof document.contains === 'function'
        ? document.contains(entry.wrap)
        : Boolean(entry.wrap && entry.wrap.parentElement);
      if (!attached) {
        if (entry.editorObserver && typeof entry.editorObserver.disconnect === 'function') {
          try { entry.editorObserver.disconnect(); } catch (_) {}
        }
        activeEntries.delete(entry);
        return;
      }
      if (typeof entry.syncEnhanceStateWithEditor === 'function') {
        entry.syncEnhanceStateWithEditor();
      }
    });
  }

  function scanAndMountAll(root) {
    const editors = findComposerEditors(root);
    const mounted = [];
    for (const editor of editors) {
      const entry = mountButtonForEditor(editor, editors);
      if (entry) mounted.push(entry);
    }
    syncAllMountedStates();
    scanAndMountThoughtTranslators(root);
    return mounted;
  }

  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scanAndMountAll();
    }, 120);
  }

  function startUiObserver() {
    scanAndMountAll();
    [200, 800, 2000].forEach((ms) => setTimeout(() => scanAndMountAll(), ms));

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('__agy_route_change__', () => {
        syncAllMountedStates();
        scheduleScan();
      });
      window.addEventListener('focus', scheduleScan);
    }

    if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.body) {
      const obs = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m && ((m.addedNodes && m.addedNodes.length > 0) || (activeThoughtStates.size > 0 && m.type === 'characterData'))) {
            scheduleScan();
            break;
          }
        }
      });
      obs.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
  }

  if (hasTestHook) {
    globalThis.__AGY_PROMPT_ENHANCER_UI_TEST_HOOK__({
      findComposerEditors,
      mountButtonForEditor,
      scanAndMountAll,
      scanAndMountThoughtTranslators,
      renderThoughtMarkdownSafe,
      isLikelyChineseUiText,
      readEditorText,
      writeEditorText,
      captureEditorSnapshot,
      extractLightConversationContext,
      replaceEditorTextInWorld,
      openSettingsPopover,
      closeSettingsPopover,
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', startUiObserver);
    } else if (document.body) {
      startUiObserver();
    }
  }
})();
// Antigravity Prompt Enhancer UI End
