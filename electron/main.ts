import { app, BrowserWindow, globalShortcut, ipcMain } from 'electron';
import { ChildProcess, execFile, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { LocalDatabase } from './db';
import { formatExamTranscriptWithLLM } from './llm/examFormatter';
import { generateExamQuestionsWithLLM, generateMaterialWithLLM } from './llm/generator';
import { parseSentenceWithLLM } from './llm/parser';
import { listOllamaModels } from './llm/provider';
import { SynthesisEngine } from './llm/synthesizer';
import { SettingsStore } from './settings';
import { TTSManager } from './tts/ttsManager';
import {
  AppSettings,
  MaterialGenerateRequest,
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

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#0D0E11',
    autoHideMenuBar: true,
    frame: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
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

  // Intercept Windows native mouse side buttons (XButton1 / XButton2) so Chromium never navigates back/forward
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
  ipcMain.handle('settings:update', (_e, patch: Partial<AppSettings>) => {
    const updated = settingsStore.update(patch);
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
  ipcMain.handle('llm:generateExamQuestions', async (_e, scriptText: string) => {
    const settings = settingsStore.get();
    const questions = await generateExamQuestionsWithLLM(scriptText, settings.llm);
    return { questions };
  });

  // TTS
  ipcMain.handle('tts:listVoices', () => ttsManager.listVoices(settingsStore.get().tts.provider));
  ipcMain.handle('tts:kokoroStatus', () => ttsManager.kokoro.status(settingsStore.get().tts.provider === 'kokoro'));
  ipcMain.handle('tts:installKokoro', () => ttsManager.kokoro.install());
  ipcMain.handle('tts:synthesize', async (_e, text: string, voiceOverride?: string) => {
    const settings = settingsStore.get();
    return ttsManager.synthesizeBase64(text, settings.tts, voiceOverride);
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

function codeToElectronAccelerator(binding: string): string | null {
  if (!binding) return null;
  const parts = binding.split('+');
  const mapped: string[] = [];
  for (const part of parts) {
    if (part === 'Ctrl') mapped.push('CommandOrControl');
    else if (part === 'Alt') mapped.push('Alt');
    else if (part === 'Shift') mapped.push('Shift');
    else if (part.startsWith('Key') && part.length === 4) mapped.push(part.slice(3));
    else if (part.startsWith('Digit') && part.length === 6) mapped.push(part.slice(5));
    else if (part === 'Space') mapped.push('Space');
    else if (part === 'Enter') mapped.push('Enter');
    else if (part === 'Tab') mapped.push('Tab');
    else if (part.startsWith('Arrow')) mapped.push(part.slice(5));
    else mapped.push(part);
  }
  return mapped.join('+');
}

  // Exam Mode global shortcuts (synced with user's KeyBindings: rewind & replay)
  let lastGlobalRewindAt = 0;
  let activeGlobalRewindAccel: string | null = null;
  let activeGlobalReplayAccel: string | null = null;

  ipcMain.handle(
    'exam:setGlobalRewind',
    (_e, enabled: boolean, rewindCode?: string, replayCode?: string) => {
      try {
        if (activeGlobalRewindAccel && globalShortcut.isRegistered(activeGlobalRewindAccel)) {
          globalShortcut.unregister(activeGlobalRewindAccel);
        }
        if (activeGlobalReplayAccel && globalShortcut.isRegistered(activeGlobalReplayAccel)) {
          globalShortcut.unregister(activeGlobalReplayAccel);
        }
        activeGlobalRewindAccel = null;
        activeGlobalReplayAccel = null;

        if (enabled) {
          const kb = settingsStore.get().keybindings;
          const rwAccel = codeToElectronAccelerator(rewindCode || kb.rewind || 'KeyR');
          const rpAccel = codeToElectronAccelerator(replayCode || kb.replay || 'Ctrl+KeyR');

          if (rwAccel) {
            globalShortcut.register(rwAccel, () => {
              const now = Date.now();
              if (now - lastGlobalRewindAt < 180) return;
              lastGlobalRewindAt = now;
              mainWindow?.webContents.send('global-exam-rewind');
            });
            activeGlobalRewindAccel = rwAccel;
          }
          if (rpAccel && rpAccel !== rwAccel) {
            globalShortcut.register(rpAccel, () => {
              mainWindow?.webContents.send('global-exam-replay-line');
            });
            activeGlobalReplayAccel = rpAccel;
          }
        }
        return { ok: true, registered: Boolean(activeGlobalRewindAccel) };
      } catch (err: any) {
        return { ok: false, registered: false, error: err?.message };
      }
    }
  );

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
  settingsStore = new SettingsStore();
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
  globalShortcut.unregisterAll();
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
