import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Sparkles, CheckCircle2 } from 'lucide-react';
import { BankDrawer } from './components/BankDrawer';
import { ExamMode } from './components/ExamMode';
import { PracticeStage } from './components/PracticeStage';
import { ReadingIntake } from './components/ReadingIntake';
import { SettingsModal } from './components/SettingsModal';
import { SynthesisLaunchOptions, SynthesisStart } from './components/SynthesisStart';
import { AppMode, TopBar } from './components/TopBar';
import { AppSettings, CorpusSentence, DrillItem, WeaknessItem } from './types';
import { soundEngine } from './utils/sound';
import { getVoiceForSpeaker } from './utils/tts';

function parseReadingLine(raw: string): { speaker: 'W' | 'M' | 'default'; spokenText: string } {
  const trimmed = raw.trim();
  const match = trimmed.match(/^([WwMm])\s*[:：]\s*(.+)$/);
  if (match) {
    return {
      speaker: match[1].toUpperCase() === 'W' ? 'W' : 'M',
      spokenText: match[2].trim(),
    };
  }
  return { speaker: 'default', spokenText: trimmed };
}

export function App() {
  const [mode, setMode] = useState<AppMode>('reading');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [weaknesses, setWeaknesses] = useState<WeaknessItem[]>([]);
  const [corpus, setCorpus] = useState<CorpusSentence[]>([]);
  const [ollamaOnline, setOllamaOnline] = useState<boolean | null>(null);

  const [bankOpen, setBankOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Reading Mode state
  const [readingQueue, setReadingQueue] = useState<DrillItem[]>([]);
  const [readingIndex, setReadingIndex] = useState<number>(0);
  const [readingTotal, setReadingTotal] = useState<number>(0);
  const [readingLoading, setReadingLoading] = useState(false);
  const [readingLoadingText, setReadingLoadingText] = useState('');
  const [readingFinished, setReadingFinished] = useState(false);
  const readingSessionIdRef = useRef(0);
  const ttsSettingsRef = useRef(settings?.tts);
  ttsSettingsRef.current = settings?.tts;

  // Synthesis Mode state (manual start screen -> active session -> optional finished screen)
  const [synthesisActive, setSynthesisActive] = useState(false);
  const [synthesisFinished, setSynthesisFinished] = useState(false);
  const [synthesisOptions, setSynthesisOptions] = useState<SynthesisLaunchOptions>({
    randomVoiceEnabled: false,
    voicePool: [],
    targetCount: null,
  });
  const [synthesisCompleted, setSynthesisCompleted] = useState(0);
  const [synthesisItem, setSynthesisItem] = useState<DrillItem | null>(null);
  const [synthesisLoading, setSynthesisLoading] = useState(false);
  const [synthesisError, setSynthesisError] = useState<string | null>(null);

  const refreshData = useCallback(async () => {
    const [w, c] = await Promise.all([
      window.echoAPI.db.listWeaknesses(),
      window.echoAPI.db.listCorpus(100),
    ]);
    setWeaknesses(w);
    setCorpus(c);
  }, []);

  useEffect(() => {
    (async () => {
      const s = await window.echoAPI.settings.get();
      setSettings(s);
      soundEngine.updateSettings(s.sound);
      await refreshData();
      if (s.llm.provider === 'ollama') {
        const res = await window.echoAPI.llm.listOllamaModels(s.llm.ollamaBaseUrl);
        setOllamaOnline(res.online);
      }
    })();
  }, [refreshData]);

  const handleUpdateSettings = async (patch: Partial<AppSettings>) => {
    const updated = await window.echoAPI.settings.update(patch);
    setSettings(updated);
    soundEngine.updateSettings(updated.sound);
    if (updated.llm.provider === 'ollama') {
      const res = await window.echoAPI.llm.listOllamaModels(updated.llm.ollamaBaseUrl);
      setOllamaOnline(res.online);
    }
  };

  const handleResetKeybindings = async () => {
    const updated = await window.echoAPI.settings.resetKeybindings();
    setSettings(updated);
  };

  // Progressive Reading Mode loader with W: / M: speaker support (strips prefix, never speaks W:/M:)
  const handleStartReading = async (rawSentences: string[]) => {
    const entries = rawSentences
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== '$')
      .map(parseReadingLine)
      .filter((e) => e.spokenText.length > 0);

    if (entries.length === 0 || !settings) return;

    const sessionId = ++readingSessionIdRef.current;
    setReadingLoading(true);
    setReadingFinished(false);
    setReadingQueue([]);
    setReadingIndex(0);
    setReadingTotal(entries.length);
    setReadingLoadingText(`正在解析第 1 / ${entries.length} 句…`);

    const buildOne = async (
      entry: { speaker: 'W' | 'M' | 'default'; spokenText: string },
      idx: number
    ): Promise<DrillItem> => {
      const tts = ttsSettingsRef.current ?? settings.tts;
      const voiceId = getVoiceForSpeaker(tts, entry.speaker);
      const [parsed, audioBase64] = await Promise.all([
        window.echoAPI.llm.parseSentence(entry.spokenText),
        window.echoAPI.tts.synthesize(entry.spokenText, voiceId).catch(() => undefined),
      ]);
      return {
        id: `read_${sessionId}_${idx}`,
        text: entry.spokenText,
        units: parsed.units,
        targetNormalizedList: [],
        audioBase64,
        ttsProvider: tts.provider,
        voiceId,
        speaker: entry.speaker,
        mode: 'reading',
      };
    };

    try {
      const first = await buildOne(entries[0], 0);
      if (readingSessionIdRef.current !== sessionId) return;
      setReadingQueue([first]);
      setReadingLoading(false);

      for (let i = 1; i < entries.length; i++) {
        if (readingSessionIdRef.current !== sessionId) return;
        const nextItem = await buildOne(entries[i], i);
        if (readingSessionIdRef.current !== sessionId) return;
        setReadingQueue((prev) => [...prev, nextItem]);
      }
    } catch (err) {
      console.error('[Reading] Failed to start session:', err);
      setReadingLoading(false);
    }
  };

  const loadNextSynthesis = useCallback(async () => {
    setSynthesisLoading(true);
    setSynthesisError(null);
    try {
      const item = await window.echoAPI.synthesis.next();
      setSynthesisItem(item);
    } catch (err: any) {
      if (String(err?.message || '').includes('NO_WEAKNESS_ITEMS')) {
        setSynthesisError('错词与词组强化库目前为空。请先在“读句模式”中标记一些生词或词组。');
      } else {
        setSynthesisError(`造句生成失败：${err?.message || '未知错误'}`);
      }
      setSynthesisItem(null);
    } finally {
      setSynthesisLoading(false);
    }
  }, []);

  const handleStartSynthesis = async (opts: SynthesisLaunchOptions) => {
    setSynthesisOptions(opts);
    setSynthesisActive(true);
    setSynthesisFinished(false);
    setSynthesisCompleted(0);
    setSynthesisItem(null);
    setSynthesisError(null);

    await window.echoAPI.synthesis.configure({
      randomVoiceEnabled: opts.randomVoiceEnabled,
      voicePool: opts.voicePool,
    });
    void loadNextSynthesis();
  };

  const handleExitSynthesis = () => {
    setSynthesisActive(false);
    setSynthesisFinished(false);
    setSynthesisItem(null);
    setSynthesisError(null);
  };

  const handleModeChange = (nextMode: AppMode) => {
    setMode(nextMode);
    // Do NOT auto-start Synthesis audio when clicking the tab; user starts manually from SynthesisStart
  };

  const handleReadingSubmit = async (
    selectedKeys: string[],
    selectedMeta: Array<{ text: string; normalized: string; unit_type: 'word' | 'phrase' }>
  ) => {
    const current = readingQueue[readingIndex];
    if (!current) return;

    await window.echoAPI.db.submitResult({
      mode: 'reading',
      sentenceText: current.text,
      units: current.units,
      selectedUnitKeys: selectedKeys,
      selectedUnitsMeta: selectedMeta,
    });
    void refreshData();

    if (readingIndex + 1 >= readingTotal) {
      soundEngine.playComplete();
      setReadingFinished(true);
    } else {
      setReadingIndex((i) => i + 1);
    }
  };

  const handleSynthesisSubmit = async (
    selectedKeys: string[],
    selectedMeta: Array<{ text: string; normalized: string; unit_type: 'word' | 'phrase' }>
  ) => {
    if (!synthesisItem) return;

    await window.echoAPI.db.submitResult({
      mode: 'synthesis',
      sentenceText: synthesisItem.text,
      units: synthesisItem.units,
      selectedUnitKeys: selectedKeys,
      selectedUnitsMeta: selectedMeta,
      targetNormalizedList: synthesisItem.targetNormalizedList,
    });
    void refreshData();

    const nextDone = synthesisCompleted + 1;
    setSynthesisCompleted(nextDone);

    if (synthesisOptions.targetCount && nextDone >= synthesisOptions.targetCount) {
      soundEngine.playComplete();
      setSynthesisFinished(true);
      setSynthesisItem(null);
    } else {
      void loadNextSynthesis();
    }
  };

  const handleExitReading = () => {
    readingSessionIdRef.current++;
    setReadingQueue([]);
    setReadingIndex(0);
    setReadingTotal(0);
    setReadingFinished(false);
  };

  if (!settings) {
    return (
      <div className="h-full w-full flex items-center justify-center bg-[#0D0E11] text-zinc-500">
        <Loader2 className="w-5 h-5 animate-spin" />
      </div>
    );
  }

  const currentReadingItem = readingQueue[readingIndex];
  const isReadingActive = mode === 'reading' && readingTotal > 0 && !readingFinished;
  const isSynthesisFiniteActive =
    mode === 'synthesis' &&
    synthesisActive &&
    !synthesisFinished &&
    Boolean(synthesisOptions.targetCount);

  const topProgress = isReadingActive
    ? { current: readingIndex + 1, total: readingTotal }
    : isSynthesisFiniteActive && synthesisOptions.targetCount
    ? {
        current: Math.min(synthesisCompleted + 1, synthesisOptions.targetCount),
        total: synthesisOptions.targetCount,
      }
    : null;

  return (
    <div className="h-full w-full flex flex-col bg-[#0D0E11] text-[#E6E8EE] overflow-hidden">
      <TopBar
        mode={mode}
        onModeChange={handleModeChange}
        onOpenBank={() => setBankOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        weaknessCount={weaknesses.length}
        readingProgress={topProgress}
        ollamaOnline={settings.llm.provider === 'ollama' ? ollamaOnline : null}
      />

      {/* Main Content */}
      {mode === 'reading' ? (
        readingFinished ? (
          <div className="flex-1 flex items-center justify-center px-6">
            <div className="w-full max-w-md rounded-[20px] bg-[#16181D] border border-white/[0.07] p-8 text-center shadow-2xl">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mb-4">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h2 className="text-[18px] font-semibold text-zinc-100">本轮读句已完成</h2>
              <p className="text-[13px] text-zinc-400 mt-1.5">
                共完成 {readingTotal} 句精听，已归档至语料记忆库；标记的生词与词组已加入强化库。
              </p>
              <div className="mt-6 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleExitReading}
                  className="px-4 py-2 rounded-2xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[13px] text-zinc-200 cursor-pointer"
                >
                  导入新句子
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleExitReading();
                    handleModeChange('synthesis');
                  }}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-2xl bg-emerald-500/90 hover:bg-emerald-400 text-[#09110D] font-semibold text-[13px] cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  进入造句强化
                </button>
              </div>
            </div>
          </div>
        ) : readingTotal === 0 || readingLoading ? (
          <ReadingIntake
            onStart={handleStartReading}
            isLoading={readingLoading}
            loadingText={readingLoadingText}
          />
        ) : currentReadingItem ? (
          <PracticeStage
            item={currentReadingItem}
            ttsSettings={settings.tts}
            keybindings={settings.keybindings}
            isModalOpen={bankOpen || settingsOpen}
            onSubmit={handleReadingSubmit}
            onExitReading={handleExitReading}
            exitLabel="重新导入"
            bufferHint={
              readingQueue.length < readingTotal
                ? `后台解析中 (${readingQueue.length}/${readingTotal})`
                : undefined
            }
          />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-zinc-400 text-[13px]">
            <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
            <span>正在解析下一句智能词组…</span>
          </div>
        )
      ) : mode === 'exam' ? (
        <ExamMode ttsSettings={settings.tts} isModalOpen={bankOpen || settingsOpen} />
      ) : !synthesisActive ? (
        <SynthesisStart
          weaknessCount={weaknesses.length}
          provider={settings.tts.provider}
          defaultVoice={getVoiceForSpeaker(settings.tts)}
          initialOptions={synthesisOptions}
          onStart={(opts) => void handleStartSynthesis(opts)}
          onGoReading={() => setMode('reading')}
        />
      ) : synthesisFinished ? (
        <div className="flex-1 flex items-center justify-center px-6">
          <div className="w-full max-w-md rounded-[20px] bg-[#16181D] border border-white/[0.07] p-8 text-center shadow-2xl">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mb-4">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h2 className="text-[18px] font-semibold text-zinc-100">本轮造句强化已完成</h2>
            <p className="text-[13px] text-zinc-400 mt-1.5">
              共完成 {synthesisCompleted} 道强化造句，错词库正确率与连胜已更新。
            </p>
            <div className="mt-6 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleExitSynthesis}
                className="px-4 py-2 rounded-2xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[13px] text-zinc-200 cursor-pointer"
              >
                返回配置
              </button>
              <button
                type="button"
                onClick={() => void handleStartSynthesis(synthesisOptions)}
                className="flex items-center gap-1.5 px-4 py-2 rounded-2xl bg-emerald-500/90 hover:bg-emerald-400 text-[#09110D] font-semibold text-[13px] cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                再来一轮
              </button>
            </div>
          </div>
        </div>
      ) : synthesisLoading && !synthesisItem ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-zinc-400 text-[13px]">
          <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
          <span>本地 AI 正在根据薄弱词组生成新语境句子…</span>
        </div>
      ) : synthesisError ? (
        <div className="flex-1 flex items-center justify-center px-6">
          <div className="max-w-md rounded-[20px] bg-[#16181D] border border-white/[0.07] p-7 text-center">
            <p className="text-[14px] text-zinc-300 leading-relaxed">{synthesisError}</p>
            <div className="mt-5 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleExitSynthesis}
                className="px-4 py-2 rounded-2xl bg-white/[0.05] hover:bg-white/[0.09] text-[13px] text-zinc-300 cursor-pointer"
              >
                返回配置
              </button>
              <button
                type="button"
                onClick={() => void loadNextSynthesis()}
                className="px-4 py-2 rounded-2xl bg-emerald-500/90 hover:bg-emerald-400 text-[#09110D] font-semibold text-[13px] cursor-pointer"
              >
                重试
              </button>
            </div>
          </div>
        </div>
      ) : synthesisItem ? (
        <PracticeStage
          item={synthesisItem}
          ttsSettings={settings.tts}
          keybindings={settings.keybindings}
          isModalOpen={bankOpen || settingsOpen}
          onSubmit={handleSynthesisSubmit}
          onExitReading={handleExitSynthesis}
          exitLabel="返回配置"
        />
      ) : null}

      {/* Drawers & Modals */}
      <BankDrawer
        open={bankOpen}
        onClose={() => setBankOpen(false)}
        weaknesses={weaknesses}
        corpus={corpus}
        onDeleteWeakness={async (norm) => {
          await window.echoAPI.db.deleteWeakness(norm);
          void refreshData();
        }}
        onDeleteCorpus={async (id) => {
          await window.echoAPI.db.deleteCorpus(id);
          void refreshData();
        }}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdate={handleUpdateSettings}
        onResetKeybindings={handleResetKeybindings}
        onOllamaStatusChange={setOllamaOnline}
      />
    </div>
  );
}

export default App;
