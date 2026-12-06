import React, { useEffect, useState } from 'react';
import { ArrowRight, Infinity as InfinityIcon, Hash, Check } from 'lucide-react';
import { DifficultyDrawer } from './DifficultyDrawer';
import { RandomVoiceConfig, SynthesisDifficulty, SynthesisSessionConfig, TTSSettings, TTSVoiceOption } from '../types';
import { getVoiceForSpeaker, isVoiceEnabled, TTS_PROVIDER_LABELS, voiceKey } from '../utils/tts';

export interface SynthesisLaunchOptions extends SynthesisSessionConfig {
  difficulty: SynthesisDifficulty;
  /** null = infinite loop; positive integer = fixed number of drills */
  targetCount: number | null;
}

interface SynthesisStartProps {
  difficulty: SynthesisDifficulty;
  onDifficultyChange: (difficulty: SynthesisDifficulty) => void;
  weaknessCount: number;
  ttsSettings: TTSSettings;
  initialOptions: SynthesisLaunchOptions;
  onStart: (options: SynthesisLaunchOptions) => void;
  onGoReading: () => void;
  onRandomVoiceChange?: (config: RandomVoiceConfig) => void;
}

const PRESET_COUNTS = [5, 10, 15, 20];
const DIFFICULTIES: Record<SynthesisDifficulty, { label: string; description: string }> = {
  adaptive: { label: '自适应', description: '参考近期练习记录调整句长。' },
  a1: { label: 'A1', description: '约 5–8 词，入门核心基础词汇与极简短句。' },
  a1_a2: { label: 'A1–A2', description: '约 7–11 词，常用词汇和简单句。' },
  a2: { label: 'A2', description: '约 9–13 词，日常基础表达与简单连接词。' },
  a2_b1: { label: 'A2–B1', description: '约 10–15 词，校园生活对话与基础短语动词。' },
  b1: { label: 'B1', description: '约 11–16 词，日常口语和简单从句。' },
  b1_b2: { label: 'B1–B2', description: '约 12–18 词，自然口语和更丰富的句式。' },
  b2: { label: 'B2', description: '约 14–22 词，较复杂的从句和更丰富的词汇。' },
  b2_c1: { label: 'B2–C1', description: '约 15–24 词，地道固定搭配与较快语流表达。' },
  c1: { label: 'C1', description: '约 17–26 词，高阶词汇、多重从句与隐含态度。' },
  c1_c2: { label: 'C1–C2', description: '约 18–28 词，高密度信息流与精准修辞变化。' },
  c2: { label: 'C2', description: '约 20–30 词，母语学术/深度讨论级别的复杂长难句。' },
  nether: { label: 'Nether', description: '约 22–34 词，高密度习语、语体切换与隐晦反讽。' },
};

export const SynthesisStart: React.FC<SynthesisStartProps> = ({
  difficulty,
  onDifficultyChange,
  weaknessCount,
  ttsSettings,
  initialOptions,
  onStart,
  onGoReading,
  onRandomVoiceChange,
}) => {
  const [voiceCatalog, setVoiceCatalog] = useState<TTSVoiceOption[]>([]);
  const [randomVoiceEnabled, setRandomVoiceEnabled] = useState(initialOptions.randomVoiceEnabled);
  const [voicePool, setVoicePool] = useState<string[]>(initialOptions.voicePool);
  const [countMode, setCountMode] = useState<'infinite' | 'custom'>(
    initialOptions.targetCount ? 'custom' : 'infinite'
  );
  const [customCount, setCustomCount] = useState<number>(initialOptions.targetCount || 10);
  const voices = voiceCatalog.filter((voice) => isVoiceEnabled(ttsSettings, voice));
  const selectedPool = voicePool.filter((key) => voices.some((voice) => voiceKey(voice) === key));
  const activePool = selectedPool.length > 0 ? selectedPool : voices.slice(0, 3).map(voiceKey);
  const defaultVoice = getVoiceForSpeaker(ttsSettings);

  useEffect(() => {
    let active = true;
    void window.echoAPI.tts.listVoices().then((list) => {
      if (active) setVoiceCatalog(list);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  const toggleVoice = (key: string) => {
    let nextPool = activePool;
    if (activePool.includes(key)) {
      if (activePool.length > 1) {
        nextPool = activePool.filter((voice) => voice !== key);
      } else {
        return;
      }
    } else {
      nextPool = [...activePool, key];
    }
    setVoicePool(nextPool);
    onRandomVoiceChange?.({ enabled: randomVoiceEnabled, voicePool: nextPool });
  };

  const handleToggleRandomVoice = () => {
    const nextEnabled = !randomVoiceEnabled;
    setRandomVoiceEnabled(nextEnabled);
    onRandomVoiceChange?.({ enabled: nextEnabled, voicePool: activePool });
  };

  const handleSelectAllVoices = () => {
    const nextPool = voices.map(voiceKey);
    setVoicePool(nextPool);
    onRandomVoiceChange?.({ enabled: randomVoiceEnabled, voicePool: nextPool });
  };

  const handleLaunch = () => {
    if (weaknessCount === 0) return;
    const safeCount =
      countMode === 'custom' ? Math.max(1, Math.min(200, Math.floor(customCount) || 10)) : null;
    onStart({
      difficulty,
      randomVoiceEnabled,
      voicePool: activePool,
      targetCount: safeCount,
    });
  };

  if (weaknessCount === 0) {
    return (
      <div className="flex-1 flex items-center justify-center px-6">
        <div className="w-full max-w-md rounded-xl bg-[#14161B] border border-white/[0.08] p-6">
          <h2 className="text-[16px] font-semibold text-zinc-100">强化库为空</h2>
          <p className="text-[13px] text-zinc-400 mt-1.5 leading-relaxed">
            请先在「读句模式」中标记未听清的单词或词组，再回到这里进行针对性造句练习。
          </p>
          <div className="mt-5 pt-4 border-t border-white/[0.06] flex justify-end">
            <button
              type="button"
              onClick={onGoReading}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07130E] font-medium text-[13px] transition-colors cursor-pointer"
            >
              <span>前往读句模式</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col items-center px-6 py-4 overflow-y-auto overscroll-y-contain">
      {/* Auto margins center a short card and leave a tall card aligned with the scroll start. */}
      <div className="my-auto w-full max-w-2xl shrink-0 rounded-xl bg-[#14161B] border border-white/[0.08] divide-y divide-white/[0.06]">
        {/* Header */}
        <div className="px-6 py-5">
          <h2 className="text-[16px] font-semibold text-zinc-100 tracking-tight">
            造句强化
          </h2>
          <p className="text-[12.5px] text-zinc-400 mt-1">
            当前强化库共{' '}
            <span className="text-emerald-400 font-mono font-medium tabular-nums">
              {weaknessCount}
            </span>{' '}
            项，按正确率由低到高加权出题。
          </p>
        </div>

        <div className="px-6 py-4">
          <DifficultyDrawer
            label="造句难度"
            labelId="synthesis-difficulty-label"
            selectedLabel={DIFFICULTIES[difficulty].label}
          >
            <div
              role="radiogroup"
              aria-labelledby="synthesis-difficulty-label"
              aria-describedby="synthesis-difficulty-description"
              className="grid grid-cols-3 sm:grid-cols-4 gap-2"
            >
              {(Object.keys(DIFFICULTIES) as SynthesisDifficulty[]).map((level) => {
                const isNether = level === 'nether';
                const isAdaptive = level === 'adaptive';
                return (
                  <label
                    key={level}
                    className={`cursor-pointer ${isAdaptive ? 'col-span-3 sm:col-span-4' : ''}`}
                  >
                    <input
                      type="radio"
                      name="synthesis-difficulty"
                      value={level}
                      checked={difficulty === level}
                      onChange={() => onDifficultyChange(level)}
                      className="peer sr-only"
                    />
                    <span
                      className={`block rounded-lg border px-2 py-1.5 text-center text-[12px] font-medium transition-colors peer-focus-visible:ring-1 peer-focus-visible:ring-emerald-500/60 ${
                        isNether
                          ? 'border-rose-500/25 bg-[#0D0E11] text-rose-400/85 hover:border-rose-500/40 hover:text-rose-300 peer-checked:border-rose-500/50 peer-checked:bg-rose-500/15 peer-checked:text-rose-300'
                          : 'border-white/[0.07] bg-[#0D0E11] text-zinc-400 hover:text-zinc-200 peer-checked:border-emerald-500/40 peer-checked:bg-emerald-500/12 peer-checked:text-emerald-300'
                      }`}
                    >
                      {DIFFICULTIES[level].label}
                    </span>
                  </label>
                );
              })}
            </div>
            <p id="synthesis-difficulty-description" className="mt-2 text-[11.5px] text-zinc-400">
              {DIFFICULTIES[difficulty].description}
            </p>
          </DifficultyDrawer>
        </div>

        {/* Drill Count Mode */}
        <div className="px-6 py-4 space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[13px] font-medium text-zinc-200">练习题数</div>
            <div className="flex items-center p-0.5 rounded-lg bg-[#0D0E11] border border-white/[0.07]">
              <button
                type="button"
                onClick={() => setCountMode('infinite')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] transition-colors cursor-pointer ${
                  countMode === 'infinite'
                    ? 'bg-[#21242D] text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <InfinityIcon className={`w-3.5 h-3.5 ${countMode === 'infinite' ? 'text-emerald-400' : ''}`} />
                无限循环
              </button>
              <button
                type="button"
                onClick={() => setCountMode('custom')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] transition-colors cursor-pointer ${
                  countMode === 'custom'
                    ? 'bg-[#21242D] text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Hash className={`w-3.5 h-3.5 ${countMode === 'custom' ? 'text-emerald-400' : ''}`} />
                自定义
              </button>
            </div>
          </div>

          {countMode === 'custom' && (
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-1.5">
                {PRESET_COUNTS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setCustomCount(n)}
                    className={`px-3 py-1.5 rounded-lg text-[12px] font-mono tabular-nums border transition-colors cursor-pointer ${
                      customCount === n
                        ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#0D0E11] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {n} 题
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-zinc-500">数量</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={customCount}
                  onChange={(e) => setCustomCount(Math.max(1, Number(e.target.value) || 1))}
                  className="w-18 rounded-lg bg-[#0D0E11] border border-white/[0.09] px-2.5 py-1.5 text-[12.5px] text-zinc-100 font-mono tabular-nums text-center focus:outline-none focus:border-emerald-500/50 select-text"
                />
                <span className="text-[12px] text-zinc-500">题</span>
              </div>
            </div>
          )}
        </div>

        {/* Random Voice Pool Configuration */}
        <div className="px-6 py-4 space-y-3.5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div id="synthesis-random-voice-label" className="text-[13px] font-medium text-zinc-200">
                每句随机切换发音人
              </div>
              <div className="text-[11.5px] text-zinc-500 mt-0.5">
                {!defaultVoice
                  ? '请先在语音设置中启用音色'
                  : randomVoiceEnabled
                    ? `已选 ${activePool.length} 位发音人，每题随机抽取`
                    : `固定使用默认发音人（${defaultVoice.id}）`}
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-labelledby="synthesis-random-voice-label"
              aria-checked={randomVoiceEnabled}
              disabled={voices.length === 0}
              onClick={handleToggleRandomVoice}
              className={`w-10 h-5.5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                randomVoiceEnabled ? 'bg-emerald-500' : 'bg-zinc-700'
              }`}
            >
              <div
                className={`w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                  randomVoiceEnabled ? 'translate-x-4.5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {randomVoiceEnabled && (
            <div className="pt-3 border-t border-white/[0.05] space-y-2.5">
              <div className="flex items-center justify-between text-[11.5px] text-zinc-500">
                <span>选择参与随机抽选的发音人（至少 1 位）</span>
                <button
                  type="button"
                  onClick={handleSelectAllVoices}
                  className="text-emerald-400 hover:text-emerald-300 cursor-pointer"
                >
                  全选
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {voices.map((v) => {
                  const key = voiceKey(v);
                  const active = activePool.includes(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => toggleVoice(key)}
                      className={`flex items-center justify-between px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-emerald-500/10 border-emerald-500/40 text-zinc-100'
                          : 'bg-[#0D0E11] border-white/[0.07] text-zinc-400 hover:border-white/[0.14] hover:text-zinc-200'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="text-[12px] font-medium truncate">{v.label}</div>
                        <div className="text-[10.5px] font-mono text-zinc-500">
                          {TTS_PROVIDER_LABELS[v.provider]} · {v.accent} · {v.gender === 'Female' ? '女声' : '男声'}
                        </div>
                      </div>
                      <span
                        className={`w-4 h-4 rounded-[4px] flex items-center justify-center border shrink-0 ${
                          active
                            ? 'bg-emerald-500 border-emerald-400 text-[#07130E]'
                            : 'border-white/[0.15]'
                        }`}
                      >
                        {active && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer Launch Button */}
        <div className="px-6 py-4 flex items-center justify-end">
          <button
            type="button"
            onClick={handleLaunch}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07130E] font-medium text-[13px] transition-colors cursor-pointer"
          >
            <span>开始强化</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
