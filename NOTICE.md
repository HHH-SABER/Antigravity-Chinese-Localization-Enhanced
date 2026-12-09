# Third-Party Attribution & Copyright Compliance Notice

## 1. Upstream Open-Source Attribution
This project builds upon the MIT-licensed Chinese localization engine and dictionary from:
- **[antigravity-cn-community/Antigravity-Chinese-Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization)** (`MIT License`)
  - Copyright (c) 2026 aabbWei
  - Copyright (c) 2026 antigravity-cn-community contributors

## 2. Enhancements Authored in This Repository
- **Prompt Enhancer Plugin** (`src/prompt-enhancer-ui.js`, `src/prompt-enhancer-ipc.js`)
- **AI Thinking-Process Translator** (`译` / `原文` toggle, safe DOM Markdown renderer, auto-translate & cache)
- **Windows UX Polish** (`lang="zh-CN"`, Windows CJK font fallback, Windows tray agent-count tooltip, WSL/SSH transition page & fallback strings)

## 3. Clean-Room & Trademark Disclaimer
- **No Proprietary Files Redistributed**: To strictly respect Google LLC's copyright, this public repository **does NOT include** any original or modified Google Antigravity `extracted/` source files, icons, third-party `node_modules`, or precompiled `app.asar` / `app.asar.ready` binary archives.
- **Local-Only Patching**: All localization and plugin injections are applied locally on the end user's own machine against their legally installed copy of Google Antigravity (`node localize.js --now`).
- **Trademarks**: "Google", "Antigravity", and "Gemini" are trademarks of Google LLC. This is an independent, unofficial community tool and is not affiliated with, endorsed by, or sponsored by Google LLC.
