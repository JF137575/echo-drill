import React, { useState } from 'react';
import { X, Loader2, ArrowRight, FileText } from 'lucide-react';
import { ExamQuestion, MaterialGenerateRequest } from '../types';
import { soundEngine } from '../utils/sound';
import { DifficultyDrawer } from './DifficultyDrawer';

interface MaterialGeneratorModalProps {
  open: boolean;
  mode: 'reading' | 'exam';
  difficulty: MaterialGenerateRequest['difficulty'];
  onDifficultyChange: (difficulty: MaterialGenerateRequest['difficulty']) => void;
  weaknessCount: number;
  onClose: () => void;
  onGenerated: (text: string, questions?: ExamQuestion[]) => void;
  onOpenPromptSettings?: () => void;
}

const TOPIC_PRESETS = [
  '校园学习',
  '日常计划',
  '交通出行',
  '购物餐饮',
  '健康生活',
  '科普文化',
];

const DIFFICULTIES: Record<MaterialGenerateRequest['difficulty'], string> = {
  a1: 'A1',
  a1_a2: 'A1–A2',
  a2: 'A2',
  a2_b1: 'A2–B1',
  b1: 'B1',
  b1_b2: 'B1–B2',
  b2: 'B2',
  b2_c1: 'B2–C1',
  c1: 'C1',
  c1_c2: 'C1–C2',
  c2: 'C2',
  nether: 'Nether',
};

const READING_STYLES: Array<{ id: MaterialGenerateRequest['style']; label: string }> = [
  { id: 'sentences', label: '单句精听' },
  { id: 'dialogue', label: '短对话 (W/M)' },
];

const EXAM_STYLES: Array<{ id: MaterialGenerateRequest['style']; label: string }> = [
  { id: 'dialogue', label: '短对话 (Text 1–5)' },
  { id: 'long_dialogue', label: '长对话 (Text 6–9)' },
  { id: 'monologue', label: '独白 (Text 10)' },
  { id: 'mixed', label: '套卷混合' },
];

const READING_COUNTS = [5, 8, 10, 15];
const EXAM_COUNTS = [2, 3, 5, 10];

export const MaterialGeneratorModal: React.FC<MaterialGeneratorModalProps> = ({
  open,
  mode,
  difficulty,
  onDifficultyChange,
  weaknessCount,
  onClose,
  onGenerated,
  onOpenPromptSettings,
}) => {
  const [topic, setTopic] = useState('');
  const [style, setStyle] = useState<MaterialGenerateRequest['style']>(
    mode === 'reading' ? 'sentences' : 'mixed'
  );
  const [count, setCount] = useState<number>(mode === 'reading' ? 8 : 5);
  const [includeQuestions, setIncludeQuestions] = useState(mode === 'exam');
  const [includeWeaknesses, setIncludeWeaknesses] = useState(false);
  const [extraInstruction, setExtraInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const styleOptions = mode === 'reading' ? READING_STYLES : EXAM_STYLES;
  const countOptions = mode === 'reading' ? READING_COUNTS : EXAM_COUNTS;
  const withQuiz = mode === 'exam' && includeQuestions;

  const handleGenerate = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await window.echoAPI.llm.generateMaterial({
        mode,
        topic: mode === 'reading' ? topic.trim() || undefined : undefined,
        difficulty,
        count,
        style,
        includeQuestions: withQuiz,
        includeWeaknesses: weaknessCount > 0 && includeWeaknesses,
        extraInstruction: extraInstruction.trim() || undefined,
      });
      soundEngine.playSubmit();
      onGenerated(res.text, res.questions);
      onClose();
    } catch (err: any) {
      setError(err?.message || '生成失败，请检查模型连接或设置');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      onClick={() => !busy && onClose()}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl bg-[#14161B] border border-white/[0.09] shadow-[0_20px_60px_rgba(0,0,0,0.6)] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
          <div>
            <div className="text-[14px] font-semibold text-zinc-100">
              {mode === 'reading'
                ? '生成精听句子'
                : withQuiz
                ? '生成实战听力与题目'
                : '生成实战听力稿'}
            </div>
            <div className="text-[11.5px] text-zinc-500 mt-0.5">
              {mode === 'reading'
                ? '使用当前配置的模型生成英文材料，填入后可继续手动修改'
                : withQuiz
                ? '同步生成听力稿与高考 A/B/C 选择题，生成后可预览和修改'
                : '使用当前配置的模型生成英文听力稿，填入后可继续手动修改'}
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto max-h-[72vh]">
          {/* Topic (Reading mode only, optional — Exam mode rotates diverse scenarios automatically) */}
          {mode === 'reading' && (
            <div>
              <label className="block text-[12px] text-zinc-400 mb-2">
                主题 / 场景（可选，留空自动混合多场景）
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {TOPIC_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={busy}
                    onClick={() => setTopic((prev) => (prev === preset ? '' : preset))}
                    className={`px-2.5 py-1 rounded-md text-[12px] border transition-colors cursor-pointer ${
                      topic === preset
                        ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#0D0E11] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={topic}
                disabled={busy}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="留空随机切换高中常考场景，或手动指定如：图书馆借书、航班改签…"
                className="w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] focus:border-emerald-500/50 focus:outline-none px-3 py-2 text-[13px] text-zinc-100 placeholder:text-zinc-600 select-text"
              />
            </div>
          )}

          {/* Difficulty */}
          <DifficultyDrawer label="难度" selectedLabel={DIFFICULTIES[difficulty]}>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {(Object.keys(DIFFICULTIES) as MaterialGenerateRequest['difficulty'][]).map((level) => {
                const isNether = level === 'nether';
                const selected = difficulty === level;
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={selected}
                    disabled={busy}
                    onClick={() => onDifficultyChange(level)}
                    className={`py-2 px-2 rounded-lg border text-center font-mono text-[12px] font-medium transition-colors cursor-pointer focus-visible:ring-1 focus-visible:ring-emerald-500/60 ${
                      selected
                        ? isNether
                          ? 'bg-rose-500/15 border-rose-500/45 text-rose-300'
                          : 'bg-emerald-500/12 border-emerald-500/40 text-emerald-300'
                        : isNether
                        ? 'bg-[#0D0E11] border-rose-500/20 text-rose-400/80 hover:text-rose-300 hover:border-rose-500/35'
                        : 'bg-[#0D0E11] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {DIFFICULTIES[level]}
                  </button>
                );
              })}
            </div>
          </DifficultyDrawer>

          {/* Style + Count */}
          <div className="space-y-3.5">
            <div>
              <label className="block text-[12px] text-zinc-400 mb-2">题型</label>
              <div className="flex flex-wrap gap-1.5">
                {styleOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={busy}
                    onClick={() => setStyle(opt.id)}
                    className={`px-2.5 py-1.5 rounded-lg border text-[12px] transition-colors cursor-pointer ${
                      style === opt.id
                        ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#0D0E11] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[12px] text-zinc-400 mb-2">
                {mode === 'reading' ? '句数' : '段数（完整高考卷为 10 段）'}
              </label>
              <div className="flex items-center gap-1.5">
                {countOptions.map((n) => (
                  <button
                    key={n}
                    type="button"
                    disabled={busy}
                    onClick={() => setCount(n)}
                    className={`px-3 py-1.5 rounded-lg border text-[12px] font-mono tabular-nums transition-colors cursor-pointer ${
                      count === n
                        ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#0D0E11] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {n} {mode === 'reading' ? '句' : '段'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Auto-generate Gaokao multiple-choice questions (Exam Mode) */}
          {mode === 'exam' && (
            <div className="rounded-lg bg-[#0D0E11] border border-white/[0.07] px-3.5 py-2.5 flex items-center justify-between gap-4">
              <div>
                <div className="text-[12.5px] text-zinc-200">同步生成配套选择题</div>
                <div className="text-[11px] text-zinc-500 mt-0.5">
                  按高考规范每段配 1–4 道 A/B/C 单选与解析
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setIncludeQuestions((v) => !v)}
                className={`w-10 h-5.5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                  includeQuestions ? 'bg-emerald-500' : 'bg-zinc-700'
                }`}
              >
                <div
                  className={`w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                    includeQuestions ? 'translate-x-4.5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          )}

          {/* Optional weakness injection */}
          {weaknessCount > 0 && (
            <div className="rounded-lg bg-[#0D0E11] border border-white/[0.07] px-3.5 py-2.5 flex items-center justify-between gap-4">
              <div>
                <div className="text-[12.5px] text-zinc-200">融入强化库薄弱词</div>
                <div className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
                  优先抽取正确率较低的词或词组编入材料（当前共 {weaknessCount} 项）
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setIncludeWeaknesses((v) => !v)}
                className={`w-10 h-5.5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                  includeWeaknesses ? 'bg-emerald-500' : 'bg-zinc-700'
                }`}
              >
                <div
                  className={`w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                    includeWeaknesses ? 'translate-x-4.5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          )}

          {/* Extra instruction */}
          <div>
            <label className="block text-[12px] text-zinc-400 mb-1.5">补充要求（可选）</label>
            <input
              type="text"
              value={extraInstruction}
              disabled={busy}
              onChange={(e) => setExtraInstruction(e.target.value)}
              placeholder="例如：多加入时间/价格转折干扰、侧重高考高频动词短语…"
              className="w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] focus:border-emerald-500/50 focus:outline-none px-3 py-2 text-[12.5px] text-zinc-200 placeholder:text-zinc-600 select-text"
            />
          </div>

          {error && (
            <p role="alert" className="text-[12px] text-amber-300 leading-relaxed">
              {error}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-white/[0.07] flex items-center justify-between gap-3">
          {onOpenPromptSettings ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                onClose();
                onOpenPromptSettings();
              }}
              className="flex items-center gap-1.5 text-[12px] text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer disabled:opacity-40"
            >
              <FileText className="w-3.5 h-3.5 text-zinc-500" />
              <span>自定义提示词</span>
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12.5px] text-zinc-300 transition-colors cursor-pointer disabled:opacity-40"
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGenerate()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#07130E] font-medium text-[12.5px] transition-colors cursor-pointer disabled:cursor-wait"
            >
              {busy ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{withQuiz ? '正在生成听力与题目…' : '正在生成…'}</span>
                </>
              ) : (
                <>
                  <span>{withQuiz ? '生成并预览' : '生成并填入'}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
