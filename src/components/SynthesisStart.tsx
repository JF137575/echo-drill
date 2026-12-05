import React, { useEffect, useState } from 'react';
import { ArrowRight, Shuffle, Infinity as InfinityIcon, Hash, Check, Volume2 } from 'lucide-react';
import { TTSProviderName, TTSVoiceOption } from '../types';

export interface SynthesisLaunchOptions {
  randomVoiceEnabled: boolean;
  voicePool: string[];
  /** null = infinite loop; positive integer = fixed number of drills */
  targetCount: number | null;
}

interface SynthesisStartProps {
  weaknessCount: number;
  provider: TTSProviderName;
  defaultVoice: string;
  initialOptions: SynthesisLaunchOptions;
  onStart: (options: SynthesisLaunchOptions) => void;
  onGoReading: () => void;
}

const PRESET_COUNTS = [5, 10, 15, 20];

export const SynthesisStart: React.FC<SynthesisStartProps> = ({
  weaknessCount,
  provider,
  defaultVoice,
  initialOptions,
  onStart,
  onGoReading,
}) => {
  const [voices, setVoices] = useState<TTSVoiceOption[]>([]);
  const [randomVoiceEnabled, setRandomVoiceEnabled] = useState(initialOptions.randomVoiceEnabled);
  const [voicePool, setVoicePool] = useState<string[]>(initialOptions.voicePool);
  const [countMode, setCountMode] = useState<'infinite' | 'custom'>(
    initialOptions.targetCount ? 'custom' : 'infinite'
  );
  const [customCount, setCustomCount] = useState<number>(initialOptions.targetCount || 10);

  useEffect(() => {
    let active = true;
    setVoices([]);
    void window.echoAPI.tts.listVoices().then((list) => {
      if (!active) return;
      setVoices(list);
      setVoicePool((prev) => {
        const validPool = prev.filter((id) => list.some((voice) => voice.id === id));
        if (validPool.length > 0) return validPool;
        // Default starter pool: Aria + Jenny + Guy
        const preferred = ['en-US-AriaNeural', 'en-US-JennyNeural', 'en-US-GuyNeural'].filter(
          (id) => list.some((v) => v.id === id)
        );
        return preferred.length > 0 ? preferred : list.slice(0, 3).map((v) => v.id);
      });
    });
    return () => { active = false; };
  }, [provider]);

  const toggleVoice = (id: string) => {
    setVoicePool((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev; // Keep at least 1 voice selected
        return prev.filter((v) => v !== id);
      }
      return [...prev, id];
    });
  };

  const handleLaunch = () => {
    if (weaknessCount === 0) return;
    const safeCount =
      countMode === 'custom' ? Math.max(1, Math.min(200, Math.floor(customCount) || 10)) : null;
    onStart({
      randomVoiceEnabled,
      voicePool: voicePool.length > 0 ? voicePool : [defaultVoice],
      targetCount: safeCount,
    });
  };

  if (weaknessCount === 0) {
    return (
      <div className="flex-1 flex items-center justify-center px-6">
        <div className="w-full max-w-md rounded-[20px] bg-[#16181D] border border-white/[0.07] p-8 text-center shadow-2xl">
          <h2 className="text-[17px] font-semibold text-zinc-100">错词与词组强化库为空</h2>
          <p className="text-[13px] text-zinc-400 mt-2 leading-relaxed">
            请先在「读句模式」中练习并标绿几个未听清的单词或词组，之后即可在这里开启针对性 AI 造句强化。
          </p>
          <button
            type="button"
            onClick={onGoReading}
            className="mt-6 px-5 py-2.5 rounded-2xl bg-emerald-500/90 hover:bg-emerald-400 text-[#09110D] font-semibold text-[13px] transition-all cursor-pointer"
          >
            前往读句模式
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex items-center justify-center px-6 py-4 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-[20px] bg-[#16181D] border border-white/[0.06] p-7 shadow-2xl shadow-black/40 space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-[18px] font-semibold text-zinc-100 tracking-tight">
              造句强化配置
            </h2>
            <p className="text-[13px] text-zinc-400 mt-1">
              当前强化库共有{' '}
              <span className="text-emerald-300 font-mono font-medium">{weaknessCount}</span>{' '}
              个待巩固词/词组，将按正确率由低到高加权出题。
            </p>
          </div>
        </div>

        {/* 1. Drill Count Mode */}
        <div className="rounded-2xl bg-[#0D0E11] border border-white/[0.06] p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[13px] font-medium text-zinc-200">练习题数</div>
            <div className="flex items-center p-0.5 rounded-xl bg-[#16181D] border border-white/[0.06]">
              <button
                type="button"
                onClick={() => setCountMode('infinite')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-[12px] transition-colors cursor-pointer ${
                  countMode === 'infinite'
                    ? 'bg-[#22262F] text-emerald-300'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <InfinityIcon className="w-3.5 h-3.5" />
                无限循环
              </button>
              <button
                type="button"
                onClick={() => setCountMode('custom')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-[12px] transition-colors cursor-pointer ${
                  countMode === 'custom'
                    ? 'bg-[#22262F] text-emerald-300'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Hash className="w-3.5 h-3.5" />
                自定义个数
              </button>
            </div>
          </div>

          {countMode === 'custom' && (
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                {PRESET_COUNTS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setCustomCount(n)}
                    className={`px-3 py-1.5 rounded-xl text-[12px] font-mono border transition-colors cursor-pointer ${
                      customCount === n
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#16181D] border-white/[0.06] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {n} 题
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-zinc-500">自定义</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={customCount}
                  onChange={(e) => setCustomCount(Math.max(1, Number(e.target.value) || 1))}
                  className="w-20 rounded-xl bg-[#16181D] border border-white/[0.09] px-3 py-1.5 text-[13px] text-zinc-100 font-mono text-center focus:outline-none focus:border-emerald-500/40 select-text"
                />
                <span className="text-[12px] text-zinc-500">题</span>
              </div>
            </div>
          )}
        </div>

        {/* 2. Random Voice Pool Configuration */}
        <div className="rounded-2xl bg-[#0D0E11] border border-white/[0.06] p-4 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-white/[0.04] border border-white/[0.06] flex items-center justify-center text-emerald-400/85">
                {randomVoiceEnabled ? (
                  <Shuffle className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4 text-zinc-400" />
                )}
              </div>
              <div>
                <div className="text-[13px] font-medium text-zinc-200">
                  每句随机切换发音人
                </div>
                <div className="text-[11px] text-zinc-500 mt-0.5">
                  {randomVoiceEnabled
                    ? `已选 ${voicePool.length} 位发音人，每道题随机抽取一位朗读`
                    : `固定使用默认发音人 (${defaultVoice})`}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setRandomVoiceEnabled((v) => !v)}
              className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                randomVoiceEnabled ? 'bg-emerald-500' : 'bg-zinc-700'
              }`}
            >
              <div
                className={`w-5 h-5 rounded-full bg-white transition-transform ${
                  randomVoiceEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {randomVoiceEnabled && (
            <div className="pt-3 border-t border-white/[0.05] space-y-2.5">
              <div className="flex items-center justify-between text-[11px] text-zinc-500">
                <span>勾选参与随机抽选的阅读人（至少保留 1 位）</span>
                <button
                  type="button"
                  onClick={() => setVoicePool(voices.map((v) => v.id))}
                  className="text-emerald-400/90 hover:text-emerald-300 cursor-pointer"
                >
                  全部选中
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {voices.map((v) => {
                  const active = voicePool.includes(v.id);
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => toggleVoice(v.id)}
                      className={`flex items-center justify-between px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                        active
                          ? 'bg-emerald-500/12 border-emerald-500/40 text-zinc-100'
                          : 'bg-[#16181D] border-white/[0.05] text-zinc-400 hover:border-white/[0.12] hover:text-zinc-200'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="text-[12px] font-medium truncate">{v.label}</div>
                        <div className="text-[10px] font-mono text-zinc-500">
                          {v.accent} · {v.gender === 'Female' ? '女声' : '男声'}
                        </div>
                      </div>
                      <span
                        className={`w-4 h-4 rounded-md flex items-center justify-center border shrink-0 ${
                          active
                            ? 'bg-emerald-500 border-emerald-400 text-[#09110D]'
                            : 'border-white/[0.14]'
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
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={handleLaunch}
            className="flex items-center gap-2 px-6 py-2.5 rounded-2xl bg-emerald-500/90 hover:bg-emerald-400 text-[#09110D] font-semibold text-[13px] transition-all cursor-pointer shadow-[0_0_20px_rgba(16,185,129,0.2)]"
          >
            <span>开始造句强化</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
