'use strict';

const fs = require('fs');
const path = require('path');
const { dictionary, coreWords } = require('./dictionary');

const DOM_TRANSLATOR_SOURCE_PATH = path.join(__dirname, 'dom-translator.js');
const PROMPT_ENHANCER_UI_SOURCE_PATH = path.join(__dirname, 'prompt-enhancer-ui.js');
const PROMPT_ENHANCER_IPC_SOURCE_PATH = path.join(__dirname, 'prompt-enhancer-ipc.js');

const PROMPT_ENHANCER_UI_START_MARKER = '// Antigravity Prompt Enhancer UI Start';
const PROMPT_ENHANCER_UI_END_MARKER = '// Antigravity Prompt Enhancer UI End';
const PROMPT_ENHANCER_IPC_START_MARKER = '// Antigravity Prompt Enhancer IPC Start';
const PROMPT_ENHANCER_IPC_END_MARKER = '// Antigravity Prompt Enhancer IPC End';

/**
 * Assemble the self-contained browser preload IIFE payload from pure JS source
 * (`src/dom-translator.js`) and JSON-serialized dictionaries (`src/dictionary.js`).
 * Uses functional replacement callbacks to prevent `$` pattern corruption.
 */
function buildDomTranslatorInjection(customDictionary = dictionary, customCoreWords = coreWords) {
  const templateSource = fs.readFileSync(DOM_TRANSLATOR_SOURCE_PATH, 'utf8').replace(/\r\n?/g, '\n');
  const dictJson = JSON.stringify(customDictionary, null, 4);
  const coreJson = JSON.stringify(customCoreWords, null, 4);

  if (!templateSource.includes('/* __AGY_DICTIONARY__ */ {}')) {
    throw new Error('dom-translator.js missing /* __AGY_DICTIONARY__ */ {} placeholder');
  }
  if (!templateSource.includes('/* __AGY_CORE_WORDS__ */ {}')) {
    throw new Error('dom-translator.js missing /* __AGY_CORE_WORDS__ */ {} placeholder');
  }

  return templateSource
    .replace('/* __AGY_DICTIONARY__ */ {}', () => dictJson)
    .replace('/* __AGY_CORE_WORDS__ */ {}', () => coreJson)
    .trim();
}

function buildMarkerWrappedInjection(filePath, startMarker, endMarker, label) {
  const source = fs.readFileSync(filePath, 'utf8').replace(/\r\n?/g, '\n');
  if (!source.includes(startMarker)) {
    throw new Error(`${label} missing ${startMarker} marker`);
  }
  if (!source.includes(endMarker)) {
    throw new Error(`${label} missing ${endMarker} marker`);
  }
  return source.trim();
}

function buildPromptEnhancerPreloadInjection() {
  return buildMarkerWrappedInjection(
    PROMPT_ENHANCER_UI_SOURCE_PATH,
    PROMPT_ENHANCER_UI_START_MARKER,
    PROMPT_ENHANCER_UI_END_MARKER,
    'prompt-enhancer-ui.js'
  );
}

function buildPromptEnhancerIpcInjection() {
  return buildMarkerWrappedInjection(
    PROMPT_ENHANCER_IPC_SOURCE_PATH,
    PROMPT_ENHANCER_IPC_START_MARKER,
    PROMPT_ENHANCER_IPC_END_MARKER,
    'prompt-enhancer-ipc.js'
  );
}

const DOM_TRANSLATOR_INJECTION = buildDomTranslatorInjection();
const PROMPT_ENHANCER_PRELOAD_INJECTION = buildPromptEnhancerPreloadInjection();
const PROMPT_ENHANCER_IPC_INJECTION = buildPromptEnhancerIpcInjection();

module.exports = {
  buildDomTranslatorInjection,
  DOM_TRANSLATOR_INJECTION,
  buildPromptEnhancerPreloadInjection,
  PROMPT_ENHANCER_PRELOAD_INJECTION,
  buildPromptEnhancerIpcInjection,
  PROMPT_ENHANCER_IPC_INJECTION,
  dictionary,
  coreWords
};
