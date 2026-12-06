import { app, BrowserWindow, ipcMain } from 'electron';
import { ChildProcess, execFile, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { LocalDatabase } from './db';
import { getDictionaryPronunciation, lookupDictionaryWord } from './dictionary';
import { formatExamTranscriptWithLLM } from './llm/examFormatter';
import { generateExamQuestionsWithLLM, generateMaterialWithLLM } from './llm/generator';
import { parseSentenceWithLLM } from './llm/parser';
import { listOllamaModels } from './llm/provider';
import { OfflineDictionary } from './offline/dictionary';
import { explainReadingWord, parseReadingLocally } from './offline/reading';
import { OfflineTranslation } from './offline/translation';
import { SynthesisEngine } from './llm/synthesizer';
import { SettingsStore } from './settings';
import { TTSManager } from './tts/ttsManager';
import { getVoiceForSpeaker, isVoiceEnabled, type VoiceSelection } from './tts/voiceSettings';
import {
  AppSettingsPatch,
  ContextSource,
  DictionaryLookupResult,
  DifficultyLevel,
  MaterialGenerateRequest,
  OfflineResource,
  PromptKey,
  SubmitResultPayload,
  SynthesisSessionConfig,
} from './types';

let managedOllamaProc: ChildProcess | null = null;

function findOllamaExe(): string | null {
  const candidates = [
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'),
    'ollama',
  ];
  return candidates.find((p) => p === 'ollama' || fs.existsSync(p)) || null;
}

/**
 * Starts local Ollama daemon if not already running.
 */
async function startOllamaService(baseUrl: string): Promise<{ online: boolean; error?: string }> {
  const status = await listOllamaModels(baseUrl);
  if (status.online) return { online: true };

  const exe = findOllamaExe();
  if (!exe) return { online: false, error: '未找到 ollama.exe' };

  try {
    const proc = spawn(exe, ['serve'], {
      detached: false,
      stdio: 'ignore',
      windowsHide: true,
    });
    managedOllamaProc = proc;
    let launchError: Error | undefined;
    proc.once('error', (error) => {
      launchError = error;
      if (managedOllamaProc === proc) managedOllamaProc = null;
    });
    proc.once('exit', () => {
      if (managedOllamaProc === proc) managedOllamaProc = null;
    });
    // Wait up to 5s for Ollama HTTP server to accept connections
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (launchError) return { online: false, error: launchError.message };
      const check = await listOllamaModels(baseUrl);
      if (check.online) return { online: true };
    }
    return { online: false, error: 'Ollama 启动超时' };
  } catch (err: any) {
    return { online: false, error: err?.message || '启动失败' };
  }
}

/**
 * Stops local Ollama daemon (releases GPU VRAM immediately).
 */
async function stopOllamaService(): Promise<{ ok: boolean }> {
  if (managedOllamaProc && !managedOllamaProc.killed) {
    try {
      managedOllamaProc.kill();
    } catch {
      // ignore
    }
    managedOllamaProc = null;
  }

  // On Windows, also terminate any lingering ollama / llama-server processes started for local inference
  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      execFile('taskkill', ['/F', '/IM', 'ollama.exe', '/T'], () => resolve());
    });
  }
  return { ok: true };
}

let mainWindow: BrowserWindow | null = null;
let db: LocalDatabase;
let settingsStore: SettingsStore;
let ttsManager: TTSManager;
let synthesisEngine: SynthesisEngine;
let offlineDictionary: OfflineDictionary;
let offlineTranslation: OfflineTranslation;
const appIconPath = path.join(__dirname, '..', process.env.VITE_DEV_SERVER_URL ? 'public' : 'dist', 'echo-drill.png');

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 620,
    icon: appIconPath,
    backgroundColor: '#0D0E11',
    autoHideMenuBar: true,
    frame: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      zoomFactor: settingsStore.get().display.zoomPercent / 100,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window-maximized-changed', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window-maximized-changed', false);
  });

  // Route native mouse navigation commands to the focused app renderer.
  mainWindow.on('app-command', (e, cmd) => {
    if (cmd === 'browser-backward' || cmd === 'browser-forward') {
      e.preventDefault();
      mainWindow?.webContents.send(
        'native-mouse-side-button',
        cmd === 'browser-backward' ? 'back' : 'forward'
      );
    }
  });

  // Guard against any accidental navigation
  mainWindow.webContents.on('will-navigate', (e) => {
    e.preventDefault();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    await mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers() {
  // Custom frameless window controls
  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize();
  });
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });
  ipcMain.handle('window:close', () => {
    mainWindow?.close();
  });
  ipcMain.handle('window:isMaximized', () => Boolean(mainWindow?.isMaximized()));

  // Settings
  ipcMain.handle('settings:get', () => settingsStore.get());
  ipcMain.handle('settings:update', (_e, patch: AppSettingsPatch) => {
    const updated = settingsStore.update(patch);
    if (patch.display) {
      mainWindow?.webContents.setZoomFactor(updated.display.zoomPercent / 100);
    }
    // Clear synthesis buffer if LLM, prompts, or TTS voice changed so fresh items use new settings
    if (patch.llm || patch.prompts || patch.tts) {
      synthesisEngine.clearQueue();
    }
    return updated;
  });
  ipcMain.handle('settings:resetKeybindings', () => settingsStore.resetKeybindings());
  ipcMain.handle('settings:resetPrompts', (_e, key?: PromptKey) => {
    synthesisEngine.clearQueue();
    return settingsStore.resetPrompts(key);
  });

  ipcMain.handle('dictionary:lookup', async (_e, word: unknown, online?: boolean): Promise<DictionaryLookupResult> => {
    const { experimental } = settingsStore.get();
    if (experimental.offlineDictionary && online !== true) {
      if (typeof word !== 'string') return { status: 'invalid' };
      let failure: DictionaryLookupResult = { status: 'unavailable' };
      try {
        if (offlineDictionary.status() === 'ready') {
          const entry = await offlineDictionary.lookup(word);
          if (entry?.meanings.length) {
            return { status: 'found', source: 'offline', word: entry.lemma, uk: entry.phonetic, us: '', meanings: entry.meanings };
          }
          failure = { status: 'not_found' };
        }
      } catch {
        // A damaged local dictionary can use the same online fallback as a miss.
      }
      return experimental.dictionaryFallback ? lookupDictionaryWord(word) : failure;
    }
    return experimental.dictionaryLookup ? lookupDictionaryWord(word) : { status: 'disabled' };
  });
  ipcMain.handle('dictionary:pronounce', (_e, word: unknown, accent: unknown) =>
    settingsStore.get().experimental.dictionaryLookup === true
      ? getDictionaryPronunciation(word, accent)
      : null
  );

  const offlineStatus = () => ({
    dictionary: offlineDictionary.status(),
    translation: offlineTranslation.status(),
    progress: {
      dictionary: offlineDictionary.downloadProgress,
      translation: offlineTranslation.downloadProgress,
    },
  });
  ipcMain.handle('offline:status', offlineStatus);
  ipcMain.handle('offline:install', async (_e, resource: OfflineResource) => {
    if (resource === 'dictionary') await offlineDictionary.install();
    else if (resource === 'translation') await offlineTranslation.install();
    else throw new Error('未知的离线资源。');
    return offlineStatus();
  });
  ipcMain.handle('offline:uninstall', async (_e, resource: OfflineResource) => {
    if (resource !== 'dictionary' && resource !== 'translation') throw new Error('未知的离线资源。');
    const asset = resource === 'dictionary' ? offlineDictionary : offlineTranslation;
    if (asset.status() === 'installing') throw new Error('请等待安装完成。');
    const experimental = resource === 'dictionary' ? { offlineDictionary: false } : { offlineTranslation: false };
    const settings = settingsStore.update({ experimental });
    await asset.uninstall();
    return { status: offlineStatus(), settings };
  });
  ipcMain.handle('offline:parseReading', async (_e, sentence: unknown) => {
    if (typeof sentence !== 'string') return [];
    const { experimental } = settingsStore.get();
    return parseReadingLocally(sentence, experimental.offlineDictionary ? offlineDictionary : undefined);
  });
  ipcMain.handle('offline:translate', async (_e, sentence: unknown) => {
    if (!settingsStore.get().experimental.offlineTranslation) throw new Error('请先启用离线翻译。');
    if (typeof sentence !== 'string' || !sentence.trim() || sentence.length > 1500) {
      throw new Error('请选择一条不超过 1500 字符的英文句子。');
    }
    return offlineTranslation.translate(sentence.trim());
  });
  ipcMain.handle('offline:explainWord', async (_e, word: unknown, sentence: unknown, source: ContextSource) => {
    const settings = settingsStore.get();
    if (!settings.experimental.localReading) throw new Error('请先启用本地读句解析。');
    if (typeof word !== 'string' || !word.trim() || word.length > 80 ||
        typeof sentence !== 'string' || !sentence.trim() || sentence.length > 4000 ||
        (source !== 'ollama' && source !== 'cloud')) {
      throw new Error('语境解释的输入无效。');
    }
    return explainReadingWord({ word, sentence, source }, settings, db,
      settings.experimental.offlineDictionary ? offlineDictionary : undefined);
  });

  // Ollama discovery & lifecycle controls
  ipcMain.handle('llm:listOllamaModels', async (_e, baseUrl?: string) => {
    const url = baseUrl || settingsStore.get().llm.ollamaBaseUrl;
    return listOllamaModels(url);
  });
  ipcMain.handle('llm:startOllama', async () => {
    const url = settingsStore.get().llm.ollamaBaseUrl;
    return startOllamaService(url);
  });
  ipcMain.handle('llm:stopOllama', async () => {
    synthesisEngine.clearQueue();
    return stopOllamaService();
  });

  // Parse single sentence (used progressively in Reading Mode)
  ipcMain.handle('llm:parseSentence', async (_e, sentence: string) => {
    const settings = settingsStore.get();
    return parseSentenceWithLLM(sentence, settings.llm, settings.prompts.parse);
  });

  // Format messy listening exam transcript into W:/M:/$ format
  ipcMain.handle('llm:formatExamScript', async (_e, rawText: string) => {
    const settings = settingsStore.get();
    return formatExamTranscriptWithLLM(rawText, settings.llm, settings.prompts.examFormat);
  });

  // Generate fresh listening material for Reading or Exam mode
  ipcMain.handle('llm:generateMaterial', async (_e, req: MaterialGenerateRequest) => {
    const settings = settingsStore.get();
    const weaknesses = db.listWeaknesses();
    return generateMaterialWithLLM(req, settings.llm, settings.prompts, weaknesses);
  });

  // Generate matching Gaokao multiple-choice questions for any imported exam script
  ipcMain.handle('llm:generateExamQuestions', async (_e, scriptText: string, difficulty?: DifficultyLevel) => {
    const settings = settingsStore.get();
    const questions = await generateExamQuestionsWithLLM(scriptText, settings.llm, difficulty ?? settings.difficulties.exam);
    return { questions };
  });

  // TTS
  ipcMain.handle('tts:listVoices', () => ttsManager.listVoices());
  ipcMain.handle('tts:kokoroStatus', () => ttsManager.kokoro.status(settingsStore.get().tts.enabledProviders.includes('kokoro')));
  ipcMain.handle('tts:installKokoro', () => {
    const { tts } = settingsStore.get();
    return ttsManager.kokoro.install(tts.kokoroInstall, tts.proxyUrl);
  });
  ipcMain.handle('tts:uninstallKokoro', async () => {
    if (ttsManager.kokoro.status(false).state === 'installing') throw new Error('请等待 Kokoro 安装完成。');
    const { tts } = settingsStore.get();
    settingsStore.update({
      tts: { ...tts, enabledProviders: tts.enabledProviders.filter((provider) => provider !== 'kokoro') },
    });
    try {
      await ttsManager.uninstallKokoro();
    } finally {
      synthesisEngine.clearQueue();
    }
    return { status: ttsManager.kokoro.status(false), settings: settingsStore.get() };
  });
  ipcMain.handle('tts:synthesize', (_e, text: string, voice?: VoiceSelection) => {
    const { tts } = settingsStore.get();
    const selected = voice ?? getVoiceForSpeaker(tts);
    if (!selected || !isVoiceEnabled(tts, selected)) throw new Error('请先在语音设置中启用音色。');
    return ttsManager.synthesizeBase64(text, tts, selected);
  });
  ipcMain.handle('tts:previewVoice', (_e, voice: VoiceSelection) => {
    const { tts } = settingsStore.get();
    return ttsManager.synthesizeBase64('Take a moment to listen carefully. Have a wonderful day!', tts, voice);
  });

  // Database: WeaknessBank & CorpusMemory
  ipcMain.handle('db:listWeaknesses', () => db.listWeaknesses());
  ipcMain.handle('db:deleteWeakness', (_e, normalized: string) => {
    db.deleteWeakness(normalized);
    synthesisEngine.clearQueue();
    return { ok: true };
  });
  ipcMain.handle('db:listCorpus', (_e, limit?: number) => db.listCorpus(limit));
  ipcMain.handle('db:deleteCorpus', (_e, id: string) => {
    db.deleteCorpus(id);
    return { ok: true };
  });
  ipcMain.handle('db:submitResult', (_e, payload: SubmitResultPayload) => {
    return db.recordPracticeResult(payload);
  });

  // Synthesis Mode
  ipcMain.handle('synthesis:configure', (_e, config: SynthesisSessionConfig) => {
    synthesisEngine.configure(config);
    return { ok: true };
  });
  ipcMain.handle('synthesis:next', async () => synthesisEngine.nextDrill());
  ipcMain.handle('synthesis:warmup', async () => {
    void synthesisEngine.refillQueue();
    return synthesisEngine.getQueueStatus();
  });
  ipcMain.handle('synthesis:status', () => synthesisEngine.getQueueStatus());
  ipcMain.handle('synthesis:clear', () => {
    synthesisEngine.clearQueue();
    return { ok: true };
  });
}

app.whenReady().then(async () => {
  app.dock?.setIcon(appIconPath);
  settingsStore = new SettingsStore();
  const offlineDirectory = path.join(app.getPath('userData'), 'offline');
  offlineDictionary = new OfflineDictionary(offlineDirectory);
  offlineTranslation = new OfflineTranslation(path.join(offlineDirectory, 'models'));
  const s = settingsStore.get();
  if (s.llm.provider === 'ollama') {
    await startOllamaService(s.llm.ollamaBaseUrl);
  }
  db = new LocalDatabase();
  await db.init();
  ttsManager = new TTSManager();
  synthesisEngine = new SynthesisEngine(db, ttsManager, () => settingsStore.get());

  registerIpcHandlers();
  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

let isQuittingCleanupDone = false;
app.on('will-quit', () => {
  ttsManager?.kokoro.dispose();
});

app.on('before-quit', (e) => {
  if (isQuittingCleanupDone) return;
  const s = settingsStore?.get();
  if (s?.llm?.provider === 'ollama' && s.llm.stopOllamaOnExit) {
    e.preventDefault();
    isQuittingCleanupDone = true;
    void stopOllamaService().finally(() => {
      app.quit();
    });
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
