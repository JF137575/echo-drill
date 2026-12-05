import { contextBridge, ipcRenderer } from 'electron';
import { AppSettings, MaterialGenerateRequest, PromptKey, SubmitResultPayload } from './types';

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
    update: (patch: Partial<AppSettings>) => ipcRenderer.invoke('settings:update', patch),
    resetKeybindings: () => ipcRenderer.invoke('settings:resetKeybindings'),
    resetPrompts: (key?: PromptKey) => ipcRenderer.invoke('settings:resetPrompts', key),
  },
  llm: {
    listOllamaModels: (baseUrl?: string) => ipcRenderer.invoke('llm:listOllamaModels', baseUrl),
    startOllama: () => ipcRenderer.invoke('llm:startOllama'),
    stopOllama: () => ipcRenderer.invoke('llm:stopOllama'),
    parseSentence: (sentence: string) => ipcRenderer.invoke('llm:parseSentence', sentence),
    formatExamScript: (rawText: string) => ipcRenderer.invoke('llm:formatExamScript', rawText),
    generateMaterial: (req: MaterialGenerateRequest) =>
      ipcRenderer.invoke('llm:generateMaterial', req),
    generateExamQuestions: (scriptText: string) =>
      ipcRenderer.invoke('llm:generateExamQuestions', scriptText),
  },
  tts: {
    listVoices: () => ipcRenderer.invoke('tts:listVoices'),
    kokoroStatus: () => ipcRenderer.invoke('tts:kokoroStatus'),
    installKokoro: () => ipcRenderer.invoke('tts:installKokoro'),
    synthesize: (text: string, voiceOverride?: string) =>
      ipcRenderer.invoke('tts:synthesize', text, voiceOverride),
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
  exam: {
    setGlobalRewind: (enabled: boolean, rewindCode?: string, replayCode?: string) =>
      ipcRenderer.invoke('exam:setGlobalRewind', enabled, rewindCode, replayCode),
  },
  onGlobalExamRewind: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('global-exam-rewind', handler);
    return () => {
      ipcRenderer.removeListener('global-exam-rewind', handler);
    };
  },
  onGlobalExamReplayLine: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('global-exam-replay-line', handler);
    return () => {
      ipcRenderer.removeListener('global-exam-replay-line', handler);
    };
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
