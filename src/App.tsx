import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, ArrowRight, Check } from 'lucide-react';
import { BankDrawer } from './components/BankDrawer';
import { DictionaryLookup, type ReadingGloss } from './components/DictionaryLookup';
import { ExamMode } from './components/ExamMode';
import { PracticeStage } from './components/PracticeStage';
import { ReadingIntake } from './components/ReadingIntake';
import { SettingsModal, SettingsSection } from './components/SettingsModal';
import { SynthesisLaunchOptions, SynthesisStart } from './components/SynthesisStart';
import { AppMode, TopBar } from './components/TopBar';
import { AppSettings, AppSettingsPatch, DifficultyPreferences, DrillItem, PromptKey, RandomVoiceConfig, SynthesisSessionConfig, WeaknessItem } from './types';
import { formatKeyCode, matchesKeyBinding } from './utils/keymatch';
import { soundEngine } from './utils/sound';
import { getVoiceForSpeaker } from './utils/tts';
import { listenForMouseShortcuts } from './utils/mouseShortcuts';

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
  const [difficulties, setDifficulties] = useState<DifficultyPreferences | null>(null);
  const [difficultySaveError, setDifficultySaveError] = useState<AppMode | null>(null);
  const [weaknesses, setWeaknesses] = useState<WeaknessItem[]>([]);
  const [ollamaOnline, setOllamaOnline] = useState<boolean | null>(null);

  const [bankOpen, setBankOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dictionarySelection, setDictionarySelection] = useState<{ word: string; sentence?: string; gloss?: ReadingGloss } | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('llm');

  const openSettingsAt = (sec: SettingsSection = 'llm') => {
    setSettingsSection(sec);
    setSettingsOpen(true);
  };

  // Reading Mode state (rawText preserved on soft-reset)
  const [readingRawText, setReadingRawText] = useState('');
  const [readingQueue, setReadingQueue] = useState<DrillItem[]>([]);
  const [readingIndex, setReadingIndex] = useState<number>(0);
  const [readingTotal, setReadingTotal] = useState<number>(0);
  const [readingLoading, setReadingLoading] = useState(false);
  const [readingLoadingText, setReadingLoadingText] = useState('');
  const [readingFinished, setReadingFinished] = useState(false);
  const readingSessionIdRef = useRef(0);
  const ttsSettingsRef = useRef(settings?.tts);
  ttsSettingsRef.current = settings?.tts;

  // Exam Mode soft-reset signal (triggered by double-clicking top Exam tab)
  const [examResetSignal, setExamResetSignal] = useState(0);

  // Synthesis Mode state (manual start screen -> active session -> optional finished screen)
  const [synthesisActive, setSynthesisActive] = useState(false);
  const [synthesisFinished, setSynthesisFinished] = useState(false);
  const [synthesisOptions, setSynthesisOptions] = useState<SynthesisLaunchOptions>({
    difficulty: 'adaptive',
    randomVoiceEnabled: false,
    voicePool: [],
    targetCount: null,
  });
  const [synthesisCompleted, setSynthesisCompleted] = useState(0);
  const [synthesisItem, setSynthesisItem] = useState<DrillItem | null>(null);
  const [synthesisLoading, setSynthesisLoading] = useState(false);
  const [synthesisError, setSynthesisError] = useState<string | null>(null);
  const synthesisSessionIdRef = useRef(0);

  const refreshData = useCallback(async () => {
    const w = await window.echoAPI.db.listWeaknesses();
    setWeaknesses(w);
  }, []);

  useEffect(listenForMouseShortcuts, []);

  useEffect(() => {
    (async () => {
      const s = await window.echoAPI.settings.get();
      setSettings(s);
      setDifficulties(s.difficulties);
      setSynthesisOptions((prev) => ({
        ...prev,
        randomVoiceEnabled: s.tts.synthesisRandomVoice?.enabled ?? false,
        voicePool: s.tts.synthesisRandomVoice?.voicePool ?? [],
      }));
      soundEngine.updateSettings(s.sound);
      await refreshData();
      if (s.llm.provider === 'ollama') {
        const res = await window.echoAPI.llm.listOllamaModels(s.llm.ollamaBaseUrl);
        setOllamaOnline(res.online);
      }
    })();
  }, [refreshData]);

  const handleUpdateSettings = async (patch: AppSettingsPatch) => {
    const updated = await window.echoAPI.settings.update(patch);
    setSettings(updated);
    soundEngine.updateSettings(updated.sound);
    if (patch.llm && updated.llm.provider === 'ollama') {
      const res = await window.echoAPI.llm.listOllamaModels(updated.llm.ollamaBaseUrl);
      setOllamaOnline(res.online);
    }
  };

  const handleDifficultyChange = <Mode extends AppMode,>(mode: Mode, difficulty: DifficultyPreferences[Mode]) => {
    const patch = { [mode]: difficulty };
    setDifficulties((current) => current && { ...current, ...patch });
    void window.echoAPI.settings.update({ difficulties: patch }).then(
      () => setDifficultySaveError((failedMode) => failedMode === mode ? null : failedMode),
      (error) => {
        setDifficultySaveError(mode);
        console.error('[Settings] Failed to save difficulty:', error);
      }
    );
  };

  const handleResetKeybindings = async () => {
    const updated = await window.echoAPI.settings.resetKeybindings();
    setSettings(updated);
  };

  const handleResetPrompts = async (key?: PromptKey) => {
    const updated = await window.echoAPI.settings.resetPrompts(key);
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

    const localReading = settings.experimental.localReading;
    const sessionId = ++readingSessionIdRef.current;
    setReadingLoading(true);
    setReadingFinished(false);
    setReadingQueue([]);
    setReadingIndex(0);
    setReadingTotal(entries.length);
    setReadingLoadingText(localReading ? '正在本地切词…' : `正在解析第 1 / ${entries.length} 句…`);

    const buildOne = async (
      entry: { speaker: 'W' | 'M' | 'default'; spokenText: string },
      idx: number
    ): Promise<DrillItem> => {
      const tts = ttsSettingsRef.current ?? settings.tts;
      const voice = getVoiceForSpeaker(tts, entry.speaker);
      const [units, audioBase64] = await Promise.all([
        localReading
          ? window.echoAPI.offline.parseReading(entry.spokenText)
          : window.echoAPI.llm.parseSentence(entry.spokenText).then((parsed) => parsed.units),
        !localReading && voice ? window.echoAPI.tts.synthesize(entry.spokenText, voice).catch(() => undefined) : undefined,
      ]);
      return {
        id: `read_${sessionId}_${idx}`,
        text: entry.spokenText,
        units,
        targetNormalizedList: [],
        audioBase64,
        ttsProvider: voice?.provider,
        voiceId: voice?.id,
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

  const handleSaveRandomVoice = useCallback(
    (target: 'synthesis' | 'exam', config: RandomVoiceConfig) => {
      setSettings((prev) => {
        if (!prev) return prev;
        const next: AppSettings = {
          ...prev,
          tts: {
            ...prev.tts,
            [target === 'synthesis' ? 'synthesisRandomVoice' : 'examRandomVoice']: config,
          },
        };
        void window.echoAPI.settings.update({ tts: next.tts });
        return next;
      });
    },
    []
  );

  const loadNextSynthesis = useCallback(async (config?: SynthesisSessionConfig) => {
    const sessionId = synthesisSessionIdRef.current;
    setSynthesisLoading(true);
    setSynthesisError(null);
    try {
      if (config) {
        const { difficulty, randomVoiceEnabled, voicePool } = config;
        await window.echoAPI.synthesis.configure({ difficulty, randomVoiceEnabled, voicePool });
        if (synthesisSessionIdRef.current !== sessionId) return;
      }
      const item = await window.echoAPI.synthesis.next();
      if (synthesisSessionIdRef.current === sessionId) setSynthesisItem(item);
    } catch (err: any) {
      if (synthesisSessionIdRef.current !== sessionId) return;
      if (String(err?.message || '').includes('NO_WEAKNESS_ITEMS')) {
        setSynthesisError('错词与词组强化库目前为空。请先在“读句模式”中标记一些生词或词组。');
      } else {
        setSynthesisError(`造句生成失败：${err?.message || '未知错误'}`);
      }
      setSynthesisItem(null);
    } finally {
      if (synthesisSessionIdRef.current === sessionId) setSynthesisLoading(false);
    }
  }, []);

  const handleStartSynthesis = (opts: SynthesisLaunchOptions) => {
    synthesisSessionIdRef.current++;
    setSynthesisOptions(opts);
    setSynthesisActive(true);
    setSynthesisFinished(false);
    setSynthesisCompleted(0);
    setSynthesisItem(null);
    void loadNextSynthesis(opts);
  };

  const handleExitSynthesis = () => {
    synthesisSessionIdRef.current++;
    setSynthesisActive(false);
    setSynthesisFinished(false);
    setSynthesisItem(null);
    setSynthesisLoading(false);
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

    const sessionId = synthesisSessionIdRef.current;
    await window.echoAPI.db.submitResult({
      mode: 'synthesis',
      sentenceText: synthesisItem.text,
      units: synthesisItem.units,
      selectedUnitKeys: selectedKeys,
      selectedUnitsMeta: selectedMeta,
      targetNormalizedList: synthesisItem.targetNormalizedList,
    });
    void refreshData();
    if (synthesisSessionIdRef.current !== sessionId) return;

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

  const handleModeDoubleClick = (targetMode: AppMode) => {
    setMode(targetMode);
    if (targetMode === 'reading') {
      handleExitReading();
    } else if (targetMode === 'exam') {
      setExamResetSignal((n) => n + 1);
    } else if (targetMode === 'synthesis') {
      handleExitSynthesis();
    }
  };

  const handleReturnLastReading = useCallback(() => {
    if (readingQueue.length === 0) return;
    setReadingFinished(false);
    setReadingIndex(readingQueue.length - 1);
  }, [readingQueue.length]);

  // Disable native Tab focus-cycling across the entire app so Tab never jumps focus between buttons
  // (Tab is reserved for replay playback; do not stopPropagation so replay/recorder listeners still receive it).
  useEffect(() => {
    const onGlobalTabKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Tab' || e.key === 'Tab') {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        const active = document.activeElement as HTMLElement | null;
        if (
          active &&
          active !== document.body &&
          !active.isContentEditable &&
          !active.matches('input, textarea, select')
        ) {
          active.blur();
        }
      }
    };
    window.addEventListener('keydown', onGlobalTabKeyDown, true);
    return () => window.removeEventListener('keydown', onGlobalTabKeyDown, true);
  }, []);

  // Allow pressing rewind key (default R) on Reading Mode finished screen to return to the last sentence
  useEffect(() => {
    if (!settings || mode !== 'reading' || !readingFinished || bankOpen || settingsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (matchesKeyBinding(e, settings.keybindings.rewind)) {
        e.preventDefault();
        e.stopPropagation();
        handleReturnLastReading();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [settings, mode, readingFinished, bankOpen, settingsOpen, handleReturnLastReading]);

  if (!settings || !difficulties) {
    return (
      <div className="h-full w-full flex items-center justify-center bg-[#0D0E11] text-zinc-500">
        <Loader2 className="w-5 h-5 animate-spin" />
      </div>
    );
  }

  const currentReadingItem = readingQueue[readingIndex];
  const { experimental } = settings;
  const onDictionaryLookup = experimental.dictionaryLookup || experimental.offlineDictionary
    ? (word: string) => setDictionarySelection({ word })
    : undefined;
  const isModalOpen = bankOpen || settingsOpen || dictionarySelection !== null;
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
    <div className="h-full w-full flex flex-col bg-[#0D0E11] text-[#E6E8EE] overflow-hidden ring-1 ring-inset ring-white/[0.06]">
      <TopBar
        mode={mode}
        onModeChange={handleModeChange}
        onModeDoubleClick={handleModeDoubleClick}
        onOpenBank={() => setBankOpen(true)}
        onOpenSettings={() => openSettingsAt('llm')}
        weaknessCount={weaknesses.length}
        readingProgress={topProgress}
        ollamaOnline={settings.llm.provider === 'ollama' ? ollamaOnline : null}
      />

      {difficultySaveError && (
        <p role="alert" className="shrink-0 bg-amber-500/10 px-4 py-2 text-xs text-amber-300">
          {difficultySaveError === 'reading' ? '读句' : difficultySaveError === 'exam' ? '实战' : '造句'}难度未能保存，请重新选择后再退出应用。
        </p>
      )}

      {/* Main Content: Keep-Alive containers so switching tabs NEVER loses Exam/Reading/Synthesis state */}
      <div className={mode === 'reading' ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'hidden'}>
        {readingFinished ? (
          <div className="flex-1 flex items-center justify-center px-6">
            <div className="w-full max-w-md rounded-xl bg-[#14161B] border border-white/[0.08] p-6">
              <div className="flex items-center gap-2 text-emerald-400 text-[12px] font-medium">
                <Check className="w-4 h-4" />
                <span>本轮完成</span>
              </div>
              <h2 className="text-[17px] font-semibold text-zinc-100 mt-2">
                已完成 {readingTotal} 句精听
              </h2>
              <p className="text-[13px] text-zinc-400 mt-1.5 leading-relaxed">
                标记的生词与词组已加入强化库。按{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[11px] text-zinc-200">
                  {formatKeyCode(settings.keybindings.rewind)}
                </kbd>{' '}
                可回到最后一句。
              </p>
              <div className="mt-5 pt-4 border-t border-white/[0.06] flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleReturnLastReading}
                  className="px-3 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12.5px] text-zinc-200 transition-colors cursor-pointer"
                >
                  回到最后一句 ({formatKeyCode(settings.keybindings.rewind)})
                </button>
                <button
                  type="button"
                  onClick={handleExitReading}
                  className="px-3 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12.5px] text-zinc-200 transition-colors cursor-pointer"
                >
                  返回导入页
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleExitReading();
                    handleModeChange('synthesis');
                  }}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07130E] font-medium text-[12.5px] transition-colors cursor-pointer"
                >
                  <span>进入造句强化</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : readingTotal === 0 || readingLoading ? (
          <ReadingIntake
            difficulty={difficulties.reading}
            onDifficultyChange={(difficulty) => handleDifficultyChange('reading', difficulty)}
            rawText={readingRawText}
            onRawTextChange={setReadingRawText}
            onStart={handleStartReading}
            isLoading={readingLoading}
            loadingText={readingLoadingText}
            weaknessCount={weaknesses.length}
            onOpenPromptSettings={() => openSettingsAt('prompts')}
          />
        ) : currentReadingItem ? (
          <PracticeStage
            item={currentReadingItem}
            ttsSettings={settings.tts}
            keybindings={settings.keybindings}
            isActive={mode === 'reading'}
            isModalOpen={isModalOpen}
            onSubmit={handleReadingSubmit}
            offlineTranslation={experimental.offlineTranslation}
            supplementWordMeanings={Boolean(onDictionaryLookup)}
            onWordLookup={(word, sentence, gloss) => setDictionarySelection({
              word, sentence: experimental.localReading ? sentence : undefined, gloss,
            })}
            wordLookupAvailable={Boolean(onDictionaryLookup) || experimental.localReading}
            onPrevSentence={() => setReadingIndex((i) => Math.max(0, i - 1))}
            canGoPrev={readingIndex > 0}
            onExitReading={handleExitReading}
            exitLabel="重新导入"
            bufferHint={
              readingQueue.length < readingTotal
                ? `后台解析 ${readingQueue.length}/${readingTotal}`
                : undefined
            }
          />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center gap-2.5 text-zinc-400 text-[13px]">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
            <span>正在解析下一句…</span>
          </div>
        )}
      </div>

      <div className={mode === 'exam' ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'hidden'}>
        <ExamMode
          difficulty={difficulties.exam}
          onDifficultyChange={(difficulty) => handleDifficultyChange('exam', difficulty)}
          ttsSettings={settings.tts}
          keybindings={settings.keybindings}
          isActive={mode === 'exam'}
          isModalOpen={isModalOpen}
          onDictionaryLookup={onDictionaryLookup}
          weaknessCount={weaknesses.length}
          resetSignal={examResetSignal}
          onOpenPromptSettings={() => openSettingsAt('prompts')}
          onRandomVoiceChange={(cfg) => handleSaveRandomVoice('exam', cfg)}
        />
      </div>

      <div className={mode === 'synthesis' ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'hidden'}>
        {!synthesisActive ? (
          <SynthesisStart
            difficulty={difficulties.synthesis}
            onDifficultyChange={(difficulty) => handleDifficultyChange('synthesis', difficulty)}
            weaknessCount={weaknesses.length}
            ttsSettings={settings.tts}
            initialOptions={synthesisOptions}
            onStart={handleStartSynthesis}
            onGoReading={() => setMode('reading')}
            onRandomVoiceChange={(cfg) => handleSaveRandomVoice('synthesis', cfg)}
          />
        ) : synthesisFinished ? (
          <div className="flex-1 flex items-center justify-center px-6">
            <div className="w-full max-w-md rounded-xl bg-[#14161B] border border-white/[0.08] p-6">
              <div className="flex items-center gap-2 text-emerald-400 text-[12px] font-medium">
                <Check className="w-4 h-4" />
                <span>本轮完成</span>
              </div>
              <h2 className="text-[17px] font-semibold text-zinc-100 mt-2">
                已完成 {synthesisCompleted} 道造句强化
              </h2>
              <p className="text-[13px] text-zinc-400 mt-1.5 leading-relaxed">
                错词库正确率与连胜记录已更新。
              </p>
              <div className="mt-5 pt-4 border-t border-white/[0.06] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={handleExitSynthesis}
                  className="px-3.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12.5px] text-zinc-200 transition-colors cursor-pointer"
                >
                  返回配置
                </button>
                <button
                  type="button"
                  onClick={() => handleStartSynthesis(synthesisOptions)}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07130E] font-medium text-[12.5px] transition-colors cursor-pointer"
                >
                  <span>再来一轮</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : synthesisLoading && !synthesisItem ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2.5 text-zinc-400 text-[13px]">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
            <span>正在生成强化例句…</span>
          </div>
        ) : synthesisError ? (
          <div className="flex-1 flex items-center justify-center px-6">
            <div className="w-full max-w-md rounded-xl bg-[#14161B] border border-white/[0.08] p-6">
              <p className="text-[13.5px] text-zinc-300 leading-relaxed">{synthesisError}</p>
              <div className="mt-5 pt-4 border-t border-white/[0.06] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={handleExitSynthesis}
                  className="px-3.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12.5px] text-zinc-300 transition-colors cursor-pointer"
                >
                  返回配置
                </button>
                <button
                  type="button"
                  onClick={() => void loadNextSynthesis(synthesisCompleted === 0 ? synthesisOptions : undefined)}
                  className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07130E] font-medium text-[12.5px] transition-colors cursor-pointer"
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
            isActive={mode === 'synthesis'}
            isModalOpen={isModalOpen}
            onSubmit={handleSynthesisSubmit}
            onWordLookup={(word, _sentence, gloss) => setDictionarySelection({ word, gloss })}
            wordLookupAvailable={Boolean(onDictionaryLookup)}
            onExitReading={handleExitSynthesis}
            exitLabel="返回配置"
          />
        ) : null}
      </div>

      {/* Drawers & Modals */}
      <BankDrawer
        open={bankOpen}
        onClose={() => setBankOpen(false)}
        weaknesses={weaknesses}
        onDictionaryLookup={onDictionaryLookup}
        onDeleteWeakness={async (norm) => {
          await window.echoAPI.db.deleteWeakness(norm);
          void refreshData();
        }}
      />

      <SettingsModal
        open={settingsOpen}
        initialSection={settingsSection}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdate={handleUpdateSettings}
        onSettingsChange={setSettings}
        onResetKeybindings={handleResetKeybindings}
        onResetPrompts={handleResetPrompts}
        onOllamaStatusChange={setOllamaOnline}
      />

      {dictionarySelection && (
        <DictionaryLookup
          key={dictionarySelection.word}
          word={dictionarySelection.word}
          sentence={dictionarySelection.sentence}
          gloss={dictionarySelection.gloss}
          offlineEnabled={experimental.offlineDictionary}
          onlineEnabled={experimental.dictionaryLookup}
          dictionaryFallback={experimental.dictionaryFallback}
          cloudEnabled={settings.llm.provider === 'openai_compatible'}
          onClose={() => setDictionarySelection(null)}
        />
      )}
    </div>
  );
}

export default App;
