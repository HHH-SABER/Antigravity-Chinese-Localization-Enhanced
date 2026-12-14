// Antigravity Prompt Enhancer IPC Start
(function initAgyPromptEnhancerIpc() {
  'use strict';

  const PROVIDER_PRESETS = {
    deepseek: {
      label: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiFormat: 'openai',
      requiresKey: true,
    },
    gemini: {
      label: 'Google Gemini（免费额度）',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-3.5-flash-lite',
      apiFormat: 'gemini',
      requiresKey: true,
    },
    zhipu: {
      label: '智谱 BigModel（glm-4-flash 免费）',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      model: 'glm-4-flash',
      apiFormat: 'openai',
      requiresKey: true,
    },
    siliconflow: {
      label: '硅基流动 SiliconFlow',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'Qwen/Qwen2.5-7B-Instruct',
      apiFormat: 'openai',
      requiresKey: true,
    },
    openai: {
      label: 'OpenAI / 兼容接口',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiFormat: 'openai',
      requiresKey: true,
    },
    ollama: {
      label: '本地 Ollama（无需 Key）',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5:7b',
      apiFormat: 'openai',
      requiresKey: false,
    },
    custom: {
      label: '自定义 OpenAI 兼容',
      baseUrl: '',
      model: '',
      apiFormat: 'openai',
      requiresKey: true,
    },
  };

  const STYLE_PROMPTS = {
    auto: [
      'You are a senior domain-aware prompt refiner.',
      'Rewrite the user\'s rough or casual input into a natural, cohesive, concrete, and directly actionable prompt.',
      'Guidelines:',
      '1. Expand vague phrases into concrete domain-specific details relevant to the user\'s topic (for example: for network monitoring -> latency, packet loss, jitter, connectivity, outbound route stability, bandwidth, retention period, trend analysis, anomaly alerts, required configuration, storage schema, notification format, and verification; for software tasks -> concrete behavior, inputs/outputs, relevant constraints, and how to verify).',
      '2. Write as natural, flowing prose — typically one concise, well-structured paragraph with clear clauses separated by punctuation. Do NOT force stiff "角色/背景/具体要求/验收标准" headings or numbered boilerplate unless the user\'s draft genuinely demands multi-section structure.',
      '3. STRICTLY FORBID generic filler or meta-boilerplate such as "遵循现有代码风格", "处理边界情况", "请帮我完成以下任务", "保持改动精简", or "注意可维护性". Every clause must carry concrete information specific to the user\'s request.',
      '4. Preserve ALL technical terms, file paths, symbol names, code snippets, URLs, @mentions, /commands, and the user\'s exact intent (e.g., if the user asks "可以吗？" or "how/whether", frame it naturally as "请评估并设计……" or an actionable request).',
      '5. Match the user\'s primary language (fluent Simplified Chinese for Chinese input; crisp natural English for English input).',
      '6. Output ONLY the rewritten prompt text — no surrounding quotes, no markdown fences, no preamble, and no explanation.',
    ].join('\n'),
    coding: [
      'You are a senior software engineering prompt refiner.',
      'Rewrite the user\'s rough coding request into a natural, concise, concrete engineering prompt without any generic template boilerplate.',
      'Guidelines:',
      '1. Clarify concrete behavior, inputs/outputs, integration boundaries, error conditions specific to this task, and how to verify the result.',
      '2. Write in natural flowing prose (or tight concise clauses), avoiding stiff section templates and strictly forbidding generic filler like "遵循项目既有代码风格与约定", "处理边界情况与错误处理", or "保持改动清晰可维护".',
      '3. Preserve ALL file paths, symbol names, code snippets, @mentions, /commands, and URLs verbatim.',
      '4. Match the user\'s primary language.',
      '5. Output ONLY the rewritten prompt text — no quotes, no markdown fences, no preamble.',
    ].join('\n'),
    debug: [
      'You are an expert debugging prompt refiner.',
      'Rewrite the user\'s rough issue description into a natural, concise diagnostic and fix prompt.',
      'Guidelines:',
      '1. Preserve ALL error messages, stack traces, file paths, symbol names, @mentions, and /commands verbatim.',
      '2. Frame the request naturally around diagnosing the root cause before editing, applying a safe targeted fix, and verifying the bug no longer reproduces.',
      '3. Avoid stiff boilerplate headings and generic filler; match the user\'s primary language.',
      '4. Output ONLY the rewritten prompt text — no quotes, no markdown fences, no preamble.',
    ].join('\n'),
    architect: [
      'You are a senior software architect prompt refiner.',
      'Rewrite the user\'s rough idea into a clear, natural technical design prompt.',
      'Guidelines:',
      '1. Ask concretely for architecture comparison, key trade-offs, configuration/storage/interface design, implementation steps, and how to validate the solution.',
      '2. Write as natural, concise prose without generic filler or stiff template headers.',
      '3. Preserve ALL technical constraints, file paths, @mentions, and /commands verbatim; match the user\'s primary language.',
      '4. Output ONLY the rewritten prompt text — no quotes, no markdown fences, no preamble.',
    ].join('\n'),
    english: [
      'You are an expert English technical prompt refiner.',
      'Translate (if non-English) and refine the user\'s draft into crisp, natural, concrete English prose directly usable by an AI assistant.',
      'Guidelines:',
      '1. Expand vague phrases into concrete domain-specific requirements and verification expectations without adding generic filler.',
      '2. Write as natural flowing prose; avoid stiff template headers.',
      '3. Preserve ALL file paths, identifiers, code snippets, @mentions, and /commands verbatim.',
      '4. Output ONLY the rewritten English prompt text — no quotes, no markdown fences, no preamble.',
    ].join('\n'),
  };

  const THOUGHT_TRANSLATE_SYSTEM_PROMPT = [
    'You are an expert technical translator specializing in software engineering and AI agent reasoning.',
    'Translate the user\'s AI thinking/reasoning text into natural, fluent, concise Simplified Chinese.',
    'Strict Rules:',
    '1. Preserve ALL fenced code blocks, inline `code`, file paths, symbol names, CLI commands, flags, URLs, JSON keys, error codes, and Markdown formatting verbatim.',
    '2. Keep common model/product names (e.g., Gemini, Claude, GPT, Antigravity, MCP, React, Electron, TypeScript) in English where natural.',
    '3. Do NOT summarize, omit steps, or answer the prompt yourself; translate faithfully.',
    '4. Output ONLY the translated Simplified Chinese Markdown text — no surrounding quotes, no preamble, and no explanation.',
  ].join('\n');

  const DEFAULT_CONFIG = {
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    style: 'auto',
    customSystemPrompt: '',
    includeContext: true,
    autoTranslateThought: true,
    timeoutMs: 25000,
  };

  function validateBaseUrl(rawUrl) {
    const str = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!str) {
      throw new Error('接口地址（Base URL）不能为空');
    }
    let parsed;
    try {
      parsed = new URL(str);
    } catch (_) {
      throw new Error('接口地址（Base URL）格式无效，请填写完整的 http:// 或 https:// 地址');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('接口地址仅支持 http:// 或 https:// 协议');
    }
    return str.replace(/\/+$/, '');
  }

  function isLocalLoopbackUrl(rawUrl) {
    try {
      const host = new URL(String(rawUrl || '').trim()).hostname.toLowerCase();
      return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
    } catch (_) {
      return false;
    }
  }

  function sanitizeConfig(input, fallbackConfig) {
    const base = Object.assign({}, DEFAULT_CONFIG, fallbackConfig || {});
    const src = input && typeof input === 'object' ? input : {};

    const provider = typeof src.provider === 'string' && Object.prototype.hasOwnProperty.call(PROVIDER_PRESETS, src.provider)
      ? src.provider
      : base.provider;
    const preset = PROVIDER_PRESETS[provider] || PROVIDER_PRESETS.deepseek;

    let baseUrl = typeof src.baseUrl === 'string' ? src.baseUrl.trim() : base.baseUrl;
    if (!baseUrl && preset.baseUrl) {
      baseUrl = preset.baseUrl;
    }
    baseUrl = baseUrl.replace(/\/+$/, '');

    const apiKey = typeof src.apiKey === 'string' ? src.apiKey.trim() : base.apiKey;
    let model = typeof src.model === 'string' ? src.model.trim() : base.model;
    if (!model && preset.model) {
      model = preset.model;
    }

    const allowedStyles = new Set(['auto', 'coding', 'debug', 'architect', 'english', 'custom']);
    let rawStyle = typeof src.style === 'string' ? src.style.trim() : '';
    if (rawStyle === 'general') {
      rawStyle = 'auto';
    }
    const baseStyle = allowedStyles.has(base.style) ? base.style : DEFAULT_CONFIG.style;
    const style = rawStyle && allowedStyles.has(rawStyle) ? rawStyle : baseStyle;
    const customSystemPrompt = typeof src.customSystemPrompt === 'string' ? src.customSystemPrompt.trim() : base.customSystemPrompt;
    const includeContext = typeof src.includeContext === 'boolean'
      ? src.includeContext
      : (typeof base.includeContext === 'boolean' ? base.includeContext : DEFAULT_CONFIG.includeContext);
    const autoTranslateThought = typeof src.autoTranslateThought === 'boolean'
      ? src.autoTranslateThought
      : (typeof base.autoTranslateThought === 'boolean' ? base.autoTranslateThought : DEFAULT_CONFIG.autoTranslateThought);

    let timeoutMs = Number(src.timeoutMs);
    if (!Number.isFinite(timeoutMs) || timeoutMs < 3000 || timeoutMs > 120000) {
      timeoutMs = base.timeoutMs || DEFAULT_CONFIG.timeoutMs;
    }

    return {
      provider,
      baseUrl,
      apiKey,
      model,
      style,
      customSystemPrompt,
      includeContext,
      autoTranslateThought,
      timeoutMs: Math.round(timeoutMs),
    };
  }

  function resolveSystemPrompt(config, styleOverride) {
    let styleKey = typeof styleOverride === 'string' && styleOverride ? styleOverride : (config && config.style) || 'auto';
    if (styleKey === 'general') {
      styleKey = 'auto';
    }
    if (styleKey === 'custom') {
      const custom = config && typeof config.customSystemPrompt === 'string' ? config.customSystemPrompt.trim() : '';
      return custom || STYLE_PROMPTS.auto;
    }
    return STYLE_PROMPTS[styleKey] || STYLE_PROMPTS.auto;
  }

  function buildAiRequestSpec(config, systemPrompt, userText) {
    const cfg = sanitizeConfig(config);
    const preset = PROVIDER_PRESETS[cfg.provider] || PROVIDER_PRESETS.custom;
    const cleanBase = validateBaseUrl(cfg.baseUrl || preset.baseUrl);
    const model = (cfg.model || preset.model || '').trim();
    if (!model) {
      throw new Error('模型名称（Model）不能为空');
    }
    if (preset.requiresKey && !isLocalLoopbackUrl(cleanBase) && !cfg.apiKey) {
      throw new Error('请先配置大模型 API Key（或切换为本地 Ollama / 127.0.0.1 本地接口）后再使用提示词增强');
    }

    const isGemini = cfg.provider === 'gemini' || preset.apiFormat === 'gemini';
    if (isGemini) {
      const url = `${cleanBase}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      const headers = { 'Content-Type': 'application/json' };
      const body = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userText }] }],
        generationConfig: { temperature: 0.3 },
      };
      const parseResponse = (json) => {
        const parts = json && json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts;
        if (Array.isArray(parts)) {
          return parts.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('');
        }
        return '';
      };
      return { url, headers, body, model, parseResponse };
    }

    const url = /\/chat\/completions$/i.test(cleanBase) ? cleanBase : `${cleanBase}/chat/completions`;
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.apiKey) {
      headers.Authorization = `Bearer ${cfg.apiKey}`;
    }
    const body = {
      model,
      temperature: 0.3,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userText },
      ],
    };
    const parseResponse = (json) => {
      const content = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
      if (typeof content === 'string') return content;
      if (Array.isArray(content)) {
        return content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join('');
      }
      return '';
    };
    return { url, headers, body, model, parseResponse };
  }

  function cleanEnhancedOutput(raw) {
    let text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) return '';

    // Strip reasoning tags emitted by thinking models (e.g., local qwen3.5)
    text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    text = text.replace(/^<think>[\s\S]*$/i, '').trim();
    if (!text) return '';

    const preamblePatterns = [
      /^(?:好的[，,。！!]?\s*)?(?:以下是|这是)?(?:为您)?(?:优化|增强|改写)后的(?:提示词|Prompt|内容)[：:]\s*/i,
      /^(?:Sure[,!.]?\s*)?(?:Here(?:'s| is)\s+(?:the\s+)?(?:enhanced|improved|refined|rewritten)\s+prompt|Enhanced\s+prompt)[：:]\s*/i,
    ];
    for (const re of preamblePatterns) {
      text = text.replace(re, '').trim();
    }

    const fenceMatch = text.match(/^```(?:markdown|md|text|prompt)?\s*\n([\s\S]*?)\n```$/i);
    if (fenceMatch && !fenceMatch[1].includes('```')) {
      text = fenceMatch[1].trim();
    }

    if ((text.startsWith('“') && text.endsWith('”') && !text.slice(1, -1).includes('”')) ||
        (text.startsWith('"') && text.endsWith('"') && !text.slice(1, -1).includes('"'))) {
      text = text.slice(1, -1).trim();
    }

    return text;
  }

  function buildUserPromptMessage(rawText, contextText) {
    const cleanText = typeof rawText === 'string' ? rawText.trim() : '';
    const cleanContext = typeof contextText === 'string' ? contextText.trim().slice(0, 1500) : '';
    if (!cleanContext) {
      return cleanText;
    }
    return [
      '[当前对话与项目上下文（仅用于消歧和补全背景，切勿照抄或复述）]',
      cleanContext,
      '',
      '[用户待增强的原始提示词]',
      cleanText,
    ].join('\n');
  }

  function isPredominantlyChinese(text) {
    const stripped = String(text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`]*`/g, ' ');
    const cjkMatches = stripped.match(/[\u4e00-\u9fff]/g);
    const latinMatches = stripped.match(/[A-Za-z]/g);
    const cjkCount = cjkMatches ? cjkMatches.length : 0;
    const latinCount = latinMatches ? latinMatches.length : 0;
    if (latinCount < 12) {
      return cjkCount > 0 || latinCount === 0;
    }
    return cjkCount / (cjkCount + latinCount) >= 0.45;
  }

  function splitThoughtChunks(text, maxLen = 6000) {
    const clean = String(text || '').trim();
    if (!clean) return [];
    if (clean.length <= maxLen) return [clean];
    const paragraphs = clean.split(/\n{2,}/);
    const chunks = [];
    let current = '';
    const flushCurrent = () => {
      if (current.trim()) {
        chunks.push(current.trim());
        current = '';
      }
    };
    for (const para of paragraphs) {
      const p = para.trim();
      if (!p) continue;
      if (p.length > maxLen) {
        flushCurrent();
        const lines = p.split('\n');
        let lineBuf = '';
        for (const line of lines) {
          if (line.length > maxLen) {
            if (lineBuf.trim()) {
              chunks.push(lineBuf.trim());
              lineBuf = '';
            }
            for (let i = 0; i < line.length; i += maxLen) {
              chunks.push(line.slice(i, i + maxLen));
            }
          } else if (lineBuf && lineBuf.length + 1 + line.length > maxLen) {
            chunks.push(lineBuf.trim());
            lineBuf = line;
          } else {
            lineBuf = lineBuf ? lineBuf + '\n' + line : line;
          }
        }
        if (lineBuf.trim()) chunks.push(lineBuf.trim());
        continue;
      }
      if (current && current.length + 2 + p.length > maxLen) {
        flushCurrent();
      }
      current = current ? current + '\n\n' + p : p;
    }
    flushCurrent();
    return chunks;
  }

  if (typeof globalThis.__AGY_PROMPT_ENHANCER_IPC_TEST_HOOK__ === 'function') {
    globalThis.__AGY_PROMPT_ENHANCER_IPC_TEST_HOOK__({
      DEFAULT_CONFIG,
      PROVIDER_PRESETS,
      STYLE_PROMPTS,
      THOUGHT_TRANSLATE_SYSTEM_PROMPT,
      validateBaseUrl,
      buildAiRequestSpec,
      cleanEnhancedOutput,
      buildUserPromptMessage,
      resolveSystemPrompt,
      sanitizeConfig,
      isPredominantlyChinese,
      splitThoughtChunks,
    });
  }

  if (globalThis.__agyPromptEnhancerIpcRegistered) return;

  const electronMod = typeof electron_1 !== 'undefined'
    ? electron_1
    : (typeof require === 'function' ? (() => { try { return require('electron'); } catch (_) { return null; } })() : null);
  const fsMod = typeof require === 'function' ? (() => { try { return require('fs'); } catch (_) { return null; } })() : null;
  const pathMod = typeof require === 'function' ? (() => { try { return require('path'); } catch (_) { return null; } })() : null;

  const ipcMain = electronMod && electronMod.ipcMain;
  const app = electronMod && electronMod.app;
  if (!ipcMain || typeof ipcMain.handle !== 'function' || !app || typeof app.getPath !== 'function' || !fsMod || !pathMod) {
    return;
  }

  globalThis.__agyPromptEnhancerIpcRegistered = true;

  function getConfigPath() {
    return pathMod.join(app.getPath('userData'), 'agy-prompt-enhancer.json');
  }

  function loadConfig() {
    const cfgPath = getConfigPath();
    try {
      if (fsMod.existsSync(cfgPath)) {
        const raw = fsMod.readFileSync(cfgPath, 'utf8');
        const parsed = JSON.parse(raw);
        return sanitizeConfig(parsed, DEFAULT_CONFIG);
      }
    } catch (_) {}
    return sanitizeConfig(DEFAULT_CONFIG);
  }

  function saveConfig(nextInput) {
    const current = loadConfig();
    const merged = sanitizeConfig(nextInput, current);
    const cfgPath = getConfigPath();
    const dir = pathMod.dirname(cfgPath);
    if (!fsMod.existsSync(dir)) {
      fsMod.mkdirSync(dir, { recursive: true });
    }
    fsMod.writeFileSync(cfgPath, JSON.stringify(merged, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    try {
      fsMod.chmodSync(cfgPath, 0o600);
    } catch (_) {}
    return merged;
  }

  async function callAiEndpoint(spec, timeoutMs) {
    const fetchFn = (electronMod && electronMod.net && typeof electronMod.net.fetch === 'function')
      ? electronMod.net.fetch.bind(electronMod.net)
      : globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      throw new Error('当前运行环境不支持 fetch 网络请求');
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetchFn(spec.url, {
        method: 'POST',
        headers: spec.headers,
        body: JSON.stringify(spec.body),
        signal: controller ? controller.signal : undefined,
      });
      const textBody = await response.text();
      let json = null;
      try {
        json = JSON.parse(textBody);
      } catch (_) {}

      if (!response.ok) {
        const apiMsg = (json && json.error && (json.error.message || json.error.status)) || textBody.slice(0, 180);
        throw new Error(`接口返回 HTTP ${response.status}${apiMsg ? `：${apiMsg}` : ''}`);
      }
      const rawOutput = spec.parseResponse(json);
      const cleaned = cleanEnhancedOutput(rawOutput);
      if (!cleaned) {
        throw new Error('模型未返回有效文本内容');
      }
      return cleaned;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error(`请求超时（>${Math.round(timeoutMs / 1000)} 秒），请检查网络或切换模型`);
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  ipcMain.handle('agy-prompt-enhancer:get-config', async () => {
    return {
      ok: true,
      config: loadConfig(),
      presets: PROVIDER_PRESETS,
    };
  });

  ipcMain.handle('agy-prompt-enhancer:save-config', async (_event, nextConfig) => {
    try {
      const saved = saveConfig(nextConfig);
      return { ok: true, config: saved };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '保存配置失败' };
    }
  });

  ipcMain.handle('agy-prompt-enhancer:enhance', async (_event, payload) => {
    const req = payload && typeof payload === 'object' ? payload : {};
    const rawText = typeof req.text === 'string' ? req.text.trim() : '';
    if (!rawText) {
      return { ok: false, error: '请先在对话框中输入提示词内容' };
    }

    const config = loadConfig();
    const style = typeof req.styleOverride === 'string' && req.styleOverride ? req.styleOverride : config.style;
    const preset = PROVIDER_PRESETS[config.provider] || PROVIDER_PRESETS.custom;

    const effectiveBaseUrl = config.baseUrl || preset.baseUrl || '';
    if (preset.requiresKey && !isLocalLoopbackUrl(effectiveBaseUrl) && !config.apiKey) {
      return {
        ok: false,
        code: 'MISSING_API_KEY',
        error: '请先配置大模型 API Key（或切换为本地 Ollama / 127.0.0.1 本地接口）后再使用提示词增强',
      };
    }

    try {
      const systemPrompt = resolveSystemPrompt(config, style);
      const rawContext = typeof req.context === 'string' ? req.context.trim().slice(0, 1500) : '';
      const userPrompt = config.includeContext !== false
        ? buildUserPromptMessage(rawText, rawContext)
        : rawText;
      const spec = buildAiRequestSpec(config, systemPrompt, userPrompt);
      const enhanced = await callAiEndpoint(spec, config.timeoutMs || DEFAULT_CONFIG.timeoutMs);
      return {
        ok: true,
        enhanced,
        engine: 'ai',
        model: spec.model,
      };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? err.message : 'AI 提示词增强失败',
      };
    }
  });

  const thoughtCache = new Map();
  const MAX_THOUGHT_CACHE = 200;

  function setThoughtCache(key, value) {
    if (thoughtCache.has(key)) {
      thoughtCache.delete(key);
    } else if (thoughtCache.size >= MAX_THOUGHT_CACHE) {
      const oldest = thoughtCache.keys().next().value;
      if (oldest !== undefined) thoughtCache.delete(oldest);
    }
    thoughtCache.set(key, value);
  }

  ipcMain.handle('agy-prompt-enhancer:translate-thought', async (_event, payload) => {
    const req = payload && typeof payload === 'object' ? payload : {};
    const rawText = typeof req.text === 'string' ? req.text.trim() : '';
    if (!rawText) {
      return { ok: false, error: '思考过程内容为空' };
    }
    if (isPredominantlyChinese(rawText)) {
      return { ok: true, translated: rawText, alreadyChinese: true, cached: false };
    }

    const config = loadConfig();
    const preset = PROVIDER_PRESETS[config.provider] || PROVIDER_PRESETS.custom;
    const cacheKey = `${config.provider}|${config.model || preset.model || ''}|${rawText}`;
    if (thoughtCache.has(cacheKey)) {
      return {
        ok: true,
        translated: thoughtCache.get(cacheKey),
        cached: true,
        model: config.model || preset.model || '',
      };
    }

    const effectiveBaseUrl = config.baseUrl || preset.baseUrl || '';
    if (preset.requiresKey && !isLocalLoopbackUrl(effectiveBaseUrl) && !config.apiKey) {
      return {
        ok: false,
        code: 'MISSING_API_KEY',
        error: '请先配置大模型 API Key（或切换为本地 Ollama / 127.0.0.1 本地接口）后再翻译思考过程',
      };
    }

    try {
      const chunks = splitThoughtChunks(rawText, 6000);
      const translatedChunks = [];
      let usedModel = config.model || preset.model || '';
      const timeoutMs = Math.max(config.timeoutMs || DEFAULT_CONFIG.timeoutMs, 35000);
      for (const chunk of chunks) {
        const spec = buildAiRequestSpec(config, THOUGHT_TRANSLATE_SYSTEM_PROMPT, chunk);
        usedModel = spec.model;
        const part = await callAiEndpoint(spec, timeoutMs);
        translatedChunks.push(part);
      }
      const translated = translatedChunks.join('\n\n').trim();
      if (!translated) {
        return { ok: false, error: '模型未返回有效的思考过程译文' };
      }
      setThoughtCache(cacheKey, translated);
      return {
        ok: true,
        translated,
        cached: false,
        model: usedModel,
      };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? err.message : '思考过程翻译失败',
      };
    }
  });

  ipcMain.handle('agy-prompt-enhancer:test-connection', async (_event, payload) => {
    const req = payload && typeof payload === 'object' ? payload : {};
    const candidate = sanitizeConfig(req.config || loadConfig(), loadConfig());
    const start = Date.now();
    try {
      const spec = buildAiRequestSpec(candidate, 'Reply with exactly: OK', 'Ping');
      await callAiEndpoint(spec, Math.min(candidate.timeoutMs || 15000, 15000));
      const latencyMs = Date.now() - start;
      return {
        ok: true,
        latencyMs,
        message: `连接成功（${spec.model}，${latencyMs} ms）`,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: err && err.message ? err.message : '连接测试失败',
      };
    }
  });
})();
// Antigravity Prompt Enhancer IPC End
