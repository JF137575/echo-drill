import { contextBridge, ipcRenderer } from 'electron';
import { AppSettingsPatch, ContextSource, DictionaryAccent, DifficultyLevel, MaterialGenerateRequest, OfflineResource, PromptKey, SubmitResultPayload, VoiceSelection } from './types';

const api = {
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    onMaximizedChange: (cb: (maximized: boolean) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, maximized: boolean) => cb(maximized);
      ipcRenderer.on('window-maximized-changed', handler);
      return () => {
        ipcRenderer.removeListener('window-maximized-changed', handler);
      };
    },
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch: AppSettingsPatch) => ipcRenderer.invoke('settings:update', patch),
    resetKeybindings: () => ipcRenderer.invoke('settings:resetKeybindings'),
    resetPrompts: (key?: PromptKey) => ipcRenderer.invoke('settings:resetPrompts', key),
  },
  dictionary: {
    lookup: (word: string, online?: boolean) => ipcRenderer.invoke('dictionary:lookup', word, online),
    pronounce: (word: string, accent: DictionaryAccent) => ipcRenderer.invoke('dictionary:pronounce', word, accent),
  },
  offline: {
    status: () => ipcRenderer.invoke('offline:status'),
    install: (resource: OfflineResource) => ipcRenderer.invoke('offline:install', resource),
    uninstall: (resource: OfflineResource) => ipcRenderer.invoke('offline:uninstall', resource),
    parseReading: (sentence: string) => ipcRenderer.invoke('offline:parseReading', sentence),
    translate: (sentence: string) => ipcRenderer.invoke('offline:translate', sentence),
    explainWord: (word: string, sentence: string, source: ContextSource) =>
      ipcRenderer.invoke('offline:explainWord', word, sentence, source),
  },
  llm: {
    listOllamaModels: (baseUrl?: string) => ipcRenderer.invoke('llm:listOllamaModels', baseUrl),
    startOllama: () => ipcRenderer.invoke('llm:startOllama'),
    stopOllama: () => ipcRenderer.invoke('llm:stopOllama'),
    parseSentence: (sentence: string) => ipcRenderer.invoke('llm:parseSentence', sentence),
    formatExamScript: (rawText: string) => ipcRenderer.invoke('llm:formatExamScript', rawText),
    generateMaterial: (req: MaterialGenerateRequest) =>
      ipcRenderer.invoke('llm:generateMaterial', req),
    generateExamQuestions: (scriptText: string, difficulty?: DifficultyLevel) =>
      ipcRenderer.invoke('llm:generateExamQuestions', scriptText, difficulty),
  },
  tts: {
    listVoices: () => ipcRenderer.invoke('tts:listVoices'),
    kokoroStatus: () => ipcRenderer.invoke('tts:kokoroStatus'),
    installKokoro: () => ipcRenderer.invoke('tts:installKokoro'),
    uninstallKokoro: () => ipcRenderer.invoke('tts:uninstallKokoro'),
    synthesize: (text: string, voice?: VoiceSelection) =>
      ipcRenderer.invoke('tts:synthesize', text, voice),
    previewVoice: (voice: VoiceSelection) => ipcRenderer.invoke('tts:previewVoice', voice),
  },
  db: {
    listWeaknesses: () => ipcRenderer.invoke('db:listWeaknesses'),
    deleteWeakness: (normalized: string) => ipcRenderer.invoke('db:deleteWeakness', normalized),
    listCorpus: (limit?: number) => ipcRenderer.invoke('db:listCorpus', limit),
    deleteCorpus: (id: string) => ipcRenderer.invoke('db:deleteCorpus', id),
    submitResult: (payload: SubmitResultPayload) => ipcRenderer.invoke('db:submitResult', payload),
  },
  synthesis: {
    configure: (config: { randomVoiceEnabled: boolean; voicePool: string[] }) =>
      ipcRenderer.invoke('synthesis:configure', config),
    next: () => ipcRenderer.invoke('synthesis:next'),
    warmup: () => ipcRenderer.invoke('synthesis:warmup'),
    status: () => ipcRenderer.invoke('synthesis:status'),
    clear: () => ipcRenderer.invoke('synthesis:clear'),
  },
  onNativeMouseSideButton: (cb: (direction: 'back' | 'forward') => void) => {
    const handler = (_e: Electron.IpcRendererEvent, dir: 'back' | 'forward') => cb(dir);
    ipcRenderer.on('native-mouse-side-button', handler);
    return () => {
      ipcRenderer.removeListener('native-mouse-side-button', handler);
    };
  },
};

contextBridge.exposeInMainWorld('echoAPI', api);
