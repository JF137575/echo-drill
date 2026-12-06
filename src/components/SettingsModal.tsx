import React, { useEffect, useRef, useState } from 'react';
import { X, RefreshCw, Volume2, Keyboard, Cpu, RotateCcw, Power, FileText, Check, Monitor, FlaskConical } from 'lucide-react';
import { DEFAULT_ZOOM_PERCENT, DISPLAY_ZOOM_OPTIONS } from '../../electron/displayZoom';
import {
  AppSettings,
  AppSettingsPatch,
  KeyBindings,
  KokoroInstallSettings,
  KokoroStatus,
  OllamaModelInfo,
  PromptKey,
  TTSSettings,
} from '../types';
import { formatKeyCode, recordKeyBindingFromEvent } from '../utils/keymatch';
import { soundEngine } from '../utils/sound';
import { KokoroGpuNotice, KokoroInstallOptions } from './KokoroInstallOptions';
import { ExperimentalSettings } from './ExperimentalSettings';
import { VoiceControls } from './VoiceControls';

export type SettingsSection = 'llm' | 'prompts' | 'keybindings' | 'audio' | 'display' | 'experimental';

interface SettingsModalProps {
  open: boolean;
  initialSection?: SettingsSection;
  onClose: () => void;
  settings: AppSettings;
  onUpdate: (patch: AppSettingsPatch) => Promise<void>;
  onSettingsChange: (settings: AppSettings) => void;
  onResetKeybindings: () => Promise<void>;
  onResetPrompts: (key?: PromptKey) => Promise<void>;
  onOllamaStatusChange?: (online: boolean) => void;
}

const PROMPT_ITEMS: Array<{ key: PromptKey; label: string; desc: string }> = [
  {
    key: 'readingGenerate',
    label: '读句生成',
    desc: '读句模式「生成材料」的系统提示词。修改时请保留返回 JSON 中的 "lines" 字符串数组格式。',
  },
  {
    key: 'examGenerate',
    label: '实战生成',
    desc: '实战模式「生成材料」的系统提示词。修改时请保留 "sections"（含 "script" 与 "questions"）或 "content" 的 JSON 结构。',
  },
  {
    key: 'synthesis',
    label: '造句强化',
    desc: '造句模式按错词库生成新语境例句并同步切词的系统提示词（需保留 "sentence" 与 "units" JSON 结构）。',
  },
  {
    key: 'parse',
    label: '词组切分',
    desc: '读句模式拆分语义单元与生成中文释义的系统提示词（需保留 "units" JSON 结构）。',
  },
  {
    key: 'examFormat',
    label: '格式整理',
    desc: '实战模式整理原始听力文本的系统提示词（需保留 "formatted" JSON 字段）。',
  },
];

type RecordingAction = keyof KeyBindings | null;

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialSection,
  onClose,
  settings,
  onUpdate,
  onSettingsChange,
  onResetKeybindings,
  onResetPrompts,
  onOllamaStatusChange,
}) => {
  const [section, setSection] = useState<SettingsSection>(initialSection || 'llm');
  const [activePromptKey, setActivePromptKey] = useState<PromptKey>('readingGenerate');
  const [promptDraft, setPromptDraft] = useState<string>(settings.prompts.readingGenerate);
  const [promptSaved, setPromptSaved] = useState(false);
  const [kokoroStatus, setKokoroStatus] = useState<KokoroStatus | null>(null);
  const [showKokoroReinstall, setShowKokoroReinstall] = useState(false);
  const kokoroOperationPendingRef = useRef(false);
  const [kokoroRemoveError, setKokoroRemoveError] = useState(false);
  const tts = settings.tts;
  const pendingTtsUpdates = useRef(0);
  const latestTts = useRef(tts);
  useEffect(() => {
    if (pendingTtsUpdates.current === 0) latestTts.current = tts;
  }, [tts]);

  const updateTts = async (update: (current: TTSSettings) => TTSSettings) => {
    const previous = latestTts.current;
    const next = update(previous);
    latestTts.current = next;
    pendingTtsUpdates.current++;
    try {
      await onUpdate({ tts: next });
    } catch (error) {
      if (latestTts.current === next) latestTts.current = previous;
      throw error;
    } finally {
      pendingTtsUpdates.current--;
    }
  };

  const installKokoro = async (kokoroInstall: KokoroInstallSettings, proxyUrl: string) => {
    if (kokoroOperationPendingRef.current) return;
    kokoroOperationPendingRef.current = true;
    setKokoroRemoveError(false);
    setKokoroStatus({ state: 'installing', progress: 0, stage: '准备安装…' });
    try {
      await updateTts((current) => ({ ...current, kokoroInstall, proxyUrl }));
      const status = await window.echoAPI.tts.installKokoro();
      setKokoroStatus(status);
      if (status.state === 'ready') setShowKokoroReinstall(false);
    } catch {
      setKokoroStatus({ state: 'error', message: '安装请求失败，请重试。' });
    } finally {
      kokoroOperationPendingRef.current = false;
    }
  };

  const uninstallKokoro = async () => {
    if (kokoroOperationPendingRef.current) return;
    kokoroOperationPendingRef.current = true;
    setKokoroRemoveError(false);
    setKokoroStatus({ state: 'uninstalling' });
    try {
      const result = await window.echoAPI.tts.uninstallKokoro();
      onSettingsChange(result.settings);
      setKokoroStatus(result.status);
      setShowKokoroReinstall(false);
    } catch {
      setKokoroRemoveError(true);
      void window.echoAPI.settings.get().then(onSettingsChange, () => undefined);
    } finally {
      kokoroOperationPendingRef.current = false;
    }
  };

  const kokoroInstalled = kokoroStatus?.state === 'installed' || kokoroStatus?.state === 'starting'
    || kokoroStatus?.state === 'ready';
  const gpuFallback = kokoroStatus?.state === 'ready' && kokoroStatus.device === 'cpu'
    ? kokoroStatus.gpuFallback : undefined;
  const kokoroLabel = kokoroStatus?.state === 'ready'
    ? `Kokoro · ${kokoroStatus.device === 'cuda' ? 'NVIDIA GPU' : 'CPU'}`
    : ({ not_installed: 'Kokoro 未安装', partial: 'Kokoro 安装未完成', installing: '正在安装 Kokoro…',
      uninstalling: '正在卸载 Kokoro…', installed: 'Kokoro 已安装',
      starting: '正在启动 Kokoro…', error: 'Kokoro 不可用' }[kokoroStatus?.state ?? 'not_installed']);
  const kokoroRemovable = kokoroInstalled || kokoroStatus?.state === 'partial' ||
    (kokoroStatus?.state === 'error' && kokoroStatus.hasFiles);
  const [ollamaModels, setOllamaModels] = useState<OllamaModelInfo[]>([]);
  const [ollamaOnline, setOllamaOnline] = useState<boolean | null>(null);
  const [checkingOllama, setCheckingOllama] = useState(false);
  const [togglingOllama, setTogglingOllama] = useState(false);
  const [recording, setRecording] = useState<RecordingAction>(null);

  const checkOllama = async (url?: string) => {
    setCheckingOllama(true);
    try {
      const res = await window.echoAPI.llm.listOllamaModels(url || settings.llm.ollamaBaseUrl);
      setOllamaOnline(res.online);
      setOllamaModels(res.models);
      onOllamaStatusChange?.(res.online);
    } finally {
      setCheckingOllama(false);
    }
  };

  const handleToggleOllama = async () => {
    setTogglingOllama(true);
    try {
      if (ollamaOnline) {
        await window.echoAPI.llm.stopOllama();
      } else {
        await window.echoAPI.llm.startOllama();
      }
      await checkOllama();
    } finally {
      setTogglingOllama(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    if (initialSection) setSection(initialSection);
    void checkOllama();
  }, [open, initialSection]);

  useEffect(() => {
    setPromptDraft(settings.prompts[activePromptKey] || '');
    setPromptSaved(false);
  }, [activePromptKey, settings.prompts]);

  const isPromptDirty = promptDraft !== (settings.prompts[activePromptKey] || '');

  const handleSavePrompt = async () => {
    await onUpdate({
      prompts: {
        ...settings.prompts,
        [activePromptKey]: promptDraft,
      },
    });
    soundEngine.playSelect();
    setPromptSaved(true);
    setTimeout(() => setPromptSaved(false), 1600);
  };

  useEffect(() => {
    if (!open || section !== 'audio') return;
    let active = true;
    const refresh = async () => {
      const pending = kokoroOperationPendingRef.current;
      const status = await window.echoAPI.tts.kokoroStatus();
      if (active && pending === kokoroOperationPendingRef.current &&
          (!pending || status.state === 'installing' || status.state === 'uninstalling')) setKokoroStatus(status);
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 400);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [open, section]);

  // Keybinding recorder listener (supports single keys and Ctrl/Alt/Shift combos)
  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setRecording(null);
        return;
      }
      const recorded = recordKeyBindingFromEvent(e);
      if (!recorded) return;
      const next = { ...settings.keybindings, [recording]: recorded };
      setRecording(null);
      void onUpdate({ keybindings: next });
      soundEngine.playSelect();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recording, settings.keybindings, onUpdate]);

  if (!open) return null;

  const navItems: Array<{ id: SettingsSection; label: string; icon: React.ReactNode }> = [
    {
      id: 'llm',
      label: '模型引擎',
      icon: <Cpu className={`w-4 h-4 ${section === 'llm' ? 'text-emerald-400' : 'text-zinc-500'}`} />,
    },
    {
      id: 'prompts',
      label: '提示词',
      icon: <FileText className={`w-4 h-4 ${section === 'prompts' ? 'text-emerald-400' : 'text-zinc-500'}`} />,
    },
    {
      id: 'keybindings',
      label: '按键映射',
      icon: <Keyboard className={`w-4 h-4 ${section === 'keybindings' ? 'text-emerald-400' : 'text-zinc-500'}`} />,
    },
    {
      id: 'audio',
      label: '语音与音效',
      icon: <Volume2 className={`w-4 h-4 ${section === 'audio' ? 'text-emerald-400' : 'text-zinc-500'}`} />,
    },
    {
      id: 'display',
      label: '界面',
      icon: <Monitor className={`w-4 h-4 ${section === 'display' ? 'text-emerald-400' : 'text-zinc-500'}`} />,
    },
    {
      id: 'experimental',
      label: '实验性功能',
      icon: <FlaskConical className={`w-4 h-4 ${section === 'experimental' ? 'text-emerald-400' : 'text-zinc-500'}`} />,
    },
  ];
  const activeNav = navItems.find((item) => item.id === section) || navItems[0];

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl h-[min(640px,84vh)] rounded-xl bg-[#14161B] border border-white/[0.09] shadow-[0_20px_60px_rgba(0,0,0,0.6)] flex overflow-hidden"
      >
        {/* Left Sidebar */}
        <aside className="w-[180px] shrink-0 bg-[#101216] border-r border-white/[0.07] p-3 flex flex-col">
          <div className="px-2.5 pt-1 pb-3 text-[12px] font-semibold text-zinc-400">
            设置
          </div>
          <nav className="space-y-0.5">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${
                  section === item.id
                    ? 'bg-[#1F222A] text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        </aside>

        {/* Right Content Area */}
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="px-6 py-3.5 border-b border-white/[0.07] flex items-center justify-between shrink-0">
            <h3 className="text-[14px] font-semibold text-zinc-100">{activeNav.label}</h3>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {section === 'llm' && (
            <>
              <div>
                <label className="block text-[12px] text-zinc-400 mb-2">推理引擎</label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdate({ llm: { ...settings.llm, provider: 'ollama' } })
                    }
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      settings.llm.provider === 'ollama'
                        ? 'bg-emerald-500/10 border-emerald-500/40 text-zinc-100'
                        : 'bg-[#0D0E11] border-white/[0.07] text-zinc-400 hover:border-white/[0.14]'
                    }`}
                  >
                    <div className="text-[13px] font-medium">本地 Ollama</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">
                      本地模型推理，无需 API 费用
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdate({ llm: { ...settings.llm, provider: 'openai_compatible' } })
                    }
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      settings.llm.provider === 'openai_compatible'
                        ? 'bg-emerald-500/10 border-emerald-500/40 text-zinc-100'
                        : 'bg-[#0D0E11] border-white/[0.07] text-zinc-400 hover:border-white/[0.14]'
                    }`}
                  >
                    <div className="text-[13px] font-medium">OpenAI 兼容 API</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">
                      支持 DeepSeek / Gemini / OpenAI 等接口
                    </div>
                  </button>
                </div>
              </div>

              {settings.llm.provider === 'ollama' ? (
                <div className="space-y-4">
                  {/* Ollama Service Lifecycle Control */}
                  <div className="rounded-lg bg-[#0D0E11] border border-white/[0.07] divide-y divide-white/[0.06]">
                    <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            ollamaOnline ? 'bg-emerald-400' : 'bg-zinc-600'
                          }`}
                        />
                        <div>
                          <div className="text-[13px] font-medium text-zinc-200">
                            Ollama 后台服务
                          </div>
                          <div className="text-[11px] text-zinc-500 mt-0.5">
                            {ollamaOnline
                              ? '运行中 · 本地模型已就绪'
                              : '已停止 · 不占用显存'}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={togglingOllama}
                        onClick={() => void handleToggleOllama()}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                          ollamaOnline
                            ? 'bg-rose-500/10 hover:bg-rose-500/18 border-rose-500/30 text-rose-300'
                            : 'bg-emerald-500/12 hover:bg-emerald-500/20 border-emerald-500/35 text-emerald-300'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>
                          {togglingOllama
                            ? '处理中…'
                            : ollamaOnline
                            ? '停止服务'
                            : '启动服务'}
                        </span>
                      </button>
                    </div>

                    <div className="px-4 py-3 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[12.5px] text-zinc-300">
                          退出时自动停止 Ollama
                        </div>
                        <div className="text-[11px] text-zinc-500 mt-0.5">
                          关闭应用后自动释放显存
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdate({
                            llm: {
                              ...settings.llm,
                              stopOllamaOnExit: !settings.llm.stopOllamaOnExit,
                            },
                          })
                        }
                        className={`w-10 h-5.5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                          settings.llm.stopOllamaOnExit ? 'bg-emerald-500' : 'bg-zinc-700'
                        }`}
                      >
                        <div
                          className={`w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                            settings.llm.stopOllamaOnExit ? 'translate-x-4.5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-[12px] text-zinc-400">服务地址</label>
                      <button
                        type="button"
                        onClick={() => void checkOllama()}
                        className="flex items-center gap-1 text-[11.5px] text-emerald-400 hover:text-emerald-300 cursor-pointer"
                      >
                        <RefreshCw className={`w-3 h-3 ${checkingOllama ? 'animate-spin' : ''}`} />
                        <span>重新检测</span>
                      </button>
                    </div>
                    <input
                      type="text"
                      value={settings.llm.ollamaBaseUrl}
                      onChange={(e) =>
                        void onUpdate({
                          llm: { ...settings.llm, ollamaBaseUrl: e.target.value },
                        })
                      }
                      className="w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] px-3 py-2 text-[13px] text-zinc-200 font-mono focus:outline-none focus:border-emerald-500/50 select-text"
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1.5">
                      本地模型{' '}
                      {ollamaOnline === true && (
                        <span className="text-emerald-400 tabular-nums">
                          （已连接，{ollamaModels.length} 个模型）
                        </span>
                      )}
                      {ollamaOnline === false && (
                        <span className="text-amber-400">（未检测到运行中的 Ollama）</span>
                      )}
                    </label>
                    {ollamaModels.length > 0 ? (
                      <select
                        value={settings.llm.ollamaModel}
                        onChange={(e) =>
                          void onUpdate({
                            llm: { ...settings.llm, ollamaModel: e.target.value },
                          })
                        }
                        className="echo-select w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] px-3 py-2 text-[13px] text-zinc-200 font-mono focus:outline-none focus:border-emerald-500/50"
                      >
                        {!ollamaModels.some((m) => m.name === settings.llm.ollamaModel) && (
                          <option value={settings.llm.ollamaModel}>
                            {settings.llm.ollamaModel}（自定义）
                          </option>
                        )}
                        {ollamaModels.map((m) => (
                          <option key={m.name} value={m.name}>
                            {m.name} {m.parameterSize ? `(${m.parameterSize})` : ''}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={settings.llm.ollamaModel}
                        onChange={(e) =>
                          void onUpdate({
                            llm: { ...settings.llm, ollamaModel: e.target.value },
                          })
                        }
                        placeholder="例如 qwen2.5:7b"
                        className="w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] px-3 py-2 text-[13px] text-zinc-200 font-mono focus:outline-none focus:border-emerald-500/50 select-text"
                      />
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3.5">
                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1.5">Base URL</label>
                    <input
                      type="text"
                      value={settings.llm.apiBaseUrl}
                      onChange={(e) =>
                        void onUpdate({ llm: { ...settings.llm, apiBaseUrl: e.target.value } })
                      }
                      className="w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] px-3 py-2 text-[13px] text-zinc-200 font-mono focus:outline-none focus:border-emerald-500/50 select-text"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1.5">API Key</label>
                    <input
                      type="password"
                      value={settings.llm.apiKey}
                      onChange={(e) =>
                        void onUpdate({ llm: { ...settings.llm, apiKey: e.target.value } })
                      }
                      placeholder="sk-..."
                      className="w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] px-3 py-2 text-[13px] text-zinc-200 font-mono focus:outline-none focus:border-emerald-500/50 select-text"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1.5">Model Name</label>
                    <input
                      type="text"
                      value={settings.llm.apiModel}
                      onChange={(e) =>
                        void onUpdate({ llm: { ...settings.llm, apiModel: e.target.value } })
                      }
                      className="w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] px-3 py-2 text-[13px] text-zinc-200 font-mono focus:outline-none focus:border-emerald-500/50 select-text"
                    />
                  </div>
                </div>
              )}
            </>
          )}

          {section === 'prompts' && (() => {
            const activeMeta = PROMPT_ITEMS.find((p) => p.key === activePromptKey) || PROMPT_ITEMS[0];
            return (
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {PROMPT_ITEMS.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setActivePromptKey(item.key)}
                      className={`px-2.5 py-1.5 rounded-lg border text-[12px] transition-colors cursor-pointer ${
                        activePromptKey === item.key
                          ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-300 font-medium'
                          : 'bg-[#0D0E11] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <p className="text-[12px] text-zinc-400 leading-relaxed">
                  {activeMeta.desc}
                </p>

                <textarea
                  value={promptDraft}
                  onChange={(e) => {
                    setPromptDraft(e.target.value);
                    if (promptSaved) setPromptSaved(false);
                  }}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                      e.preventDefault();
                      if (isPromptDirty) void handleSavePrompt();
                    }
                  }}
                  rows={13}
                  spellCheck={false}
                  className="w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] focus:border-emerald-500/50 focus:outline-none px-3.5 py-3 text-[12.5px] leading-relaxed text-zinc-200 font-mono resize-y select-text"
                />

                <div className="flex items-center justify-between gap-3 pt-0.5">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void onResetPrompts(activePromptKey)}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-[12px] text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>恢复当前默认</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onResetPrompts()}
                      className="px-2.5 py-1.5 rounded-md text-[12px] text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
                    >
                      全部重置
                    </button>
                  </div>

                  <div className="flex items-center gap-2.5">
                    {promptSaved && (
                      <span className="flex items-center gap-1 text-[12px] text-emerald-400">
                        <Check className="w-3.5 h-3.5" />
                        已保存
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={!isPromptDirty}
                      onClick={() => void handleSavePrompt()}
                      className="px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-[#07130E] font-medium text-[12.5px] transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      保存提示词
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {section === 'keybindings' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12px] text-zinc-400">
                  点击右侧按键框后，按键盘键、组合键或鼠标侧键即可绑定（Esc 取消）。
                </p>
                <button
                  type="button"
                  onClick={() => void onResetKeybindings()}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-[11.5px] text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  恢复默认
                </button>
              </div>

              <div className="rounded-lg bg-[#0D0E11] border border-white/[0.07] divide-y divide-white/[0.06]">
                {(
                  [
                    {
                      key: 'playPause',
                      label: '播放 / 暂停',
                      desc: '全模式通用：暂停或继续当前音频（实战模式兼作开始键）',
                    },
                    {
                      key: 'playFromStart',
                      label: '从头播放（打断重播）',
                      desc: '每次按下都会打断当前音频并从开头重新播放（默认 Tab）',
                    },
                    {
                      key: 'confirmNext',
                      label: '揭示原句 / 下一题',
                      desc: '读句与造句模式：盲听态揭示原句，揭示态提交并切题',
                    },
                    {
                      key: 'rewind',
                      label: '回退上一句 / 段首响铃',
                      desc: '读句模式回到上一句，实战模式在应用窗口内回退段首（等待期连按退上一段）',
                    },
                    {
                      key: 'replay',
                      label: '瞬时重播当前句',
                      desc: '在应用窗口内立即重播当前单句',
                    },
                    {
                      key: 'skip',
                      label: '跳过本段（Ctrl+该键 跳过单句）',
                      desc: '实战模式窗口内跳过整段；按住 Ctrl 加该键跳过当前单句',
                    },
                  ] as const
                ).map((row) => (
                  <div
                    key={row.key}
                    className="px-4 py-3 flex items-center justify-between gap-4"
                  >
                    <div>
                      <div className="text-[13px] font-medium text-zinc-200">{row.label}</div>
                      <div className="text-[11px] text-zinc-500 mt-0.5">{row.desc}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRecording(row.key)}
                      className={`min-w-[98px] px-3 py-1.5 rounded-md border font-mono text-[12px] transition-colors cursor-pointer shrink-0 ${
                        recording === row.key
                          ? 'bg-emerald-500/15 border-emerald-400 text-emerald-300'
                          : 'bg-[#14161B] border-white/[0.09] text-zinc-200 hover:border-white/[0.2]'
                      }`}
                    >
                      {recording === row.key
                        ? '等待输入…'
                        : formatKeyCode(settings.keybindings[row.key])}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {section === 'display' && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-[#0D0E11] p-4">
              <label htmlFor="display-zoom" className="text-[13px] font-medium text-zinc-200">
                页面缩放
              </label>
              <div className="flex items-center gap-2">
                <select
                  id="display-zoom"
                  value={settings.display.zoomPercent}
                  onChange={(event) => void onUpdate({ display: { zoomPercent: Number(event.target.value) } })}
                  className="echo-select min-w-24 rounded-lg border border-white/[0.08] bg-[#14161B] py-2 pl-3 pr-8 text-[13px] font-medium tabular-nums text-zinc-200 focus:border-emerald-500/50 focus:outline-none"
                >
                  {DISPLAY_ZOOM_OPTIONS.map((percent) => <option key={percent} value={percent}>{percent}%</option>)}
                </select>
                <button
                  type="button"
                  disabled={settings.display.zoomPercent === DEFAULT_ZOOM_PERCENT}
                  onClick={() => void onUpdate({ display: { zoomPercent: DEFAULT_ZOOM_PERCENT } })}
                  className="cursor-pointer rounded-lg border border-white/[0.08] px-3 py-2 text-[12px] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200 disabled:cursor-default disabled:opacity-50"
                >
                  恢复 100%
                </button>
              </div>
            </div>
          )}

          {section === 'experimental' && (
            <ExperimentalSettings
              settings={settings.experimental}
              onUpdate={onUpdate}
              onRemove={async (resource) => {
                try {
                  const result = await window.echoAPI.offline.uninstall(resource);
                  onSettingsChange(result.settings);
                  return result.status;
                } catch (error) {
                  void window.echoAPI.settings.get().then(onSettingsChange, () => undefined);
                  throw error;
                }
              }}
            />
          )}

          {section === 'audio' && (
            <div className="space-y-4">
              {/* TTS Voices */}
              <div className="rounded-lg bg-[#0D0E11] border border-white/[0.07] p-4 space-y-4">
                <VoiceControls settings={tts} kokoroAvailable={kokoroInstalled} onUpdate={updateTts} />
                <div className="border-t border-white/[0.06] pt-2">
                  <div className="mt-2 flex items-center justify-between gap-3 text-[12px] text-zinc-400">
                    <span role="status">{kokoroStatus ? kokoroLabel : '正在检查 Kokoro…'}</span>
                    <div className="flex items-center gap-2">
                      {gpuFallback && gpuFallback.reason !== 'unsupported_gpu' && gpuFallback.reason !== 'unsupported_platform' && (
                        <button
                          type="button"
                          aria-expanded={showKokoroReinstall}
                          onClick={() => setShowKokoroReinstall((show) => !show)}
                          className="shrink-0 rounded-md bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] px-2.5 py-1 text-[12px] text-zinc-200 transition-colors cursor-pointer"
                        >
                          {showKokoroReinstall ? '收起安装选项' : '重新安装选项'}
                        </button>
                      )}
                      {kokoroRemovable && (
                        <button
                          type="button"
                          onClick={() => void uninstallKokoro()}
                          className="shrink-0 cursor-pointer rounded-md border border-white/[0.08] px-2.5 py-1 text-xs text-zinc-400 hover:border-rose-400/30 hover:text-rose-300"
                        >
                          卸载 Kokoro
                        </button>
                      )}
                    </div>
                  </div>
                  {gpuFallback && <KokoroGpuNotice fallback={gpuFallback} />}
                  {kokoroStatus && kokoroStatus.state !== 'uninstalling' && (!kokoroInstalled || showKokoroReinstall) && (
                    <KokoroInstallOptions
                      settings={tts.kokoroInstall}
                      proxyUrl={tts.proxyUrl}
                      installing={kokoroStatus.state === 'installing'}
                      buttonLabel={kokoroInstalled ? '重新安装 Kokoro' : kokoroStatus.state === 'error' ? '重试安装' : '安装 Kokoro'}
                      onInstall={(options, proxy) => void installKokoro(options, proxy)}
                    />
                  )}
                  {kokoroStatus?.state === 'installing' && (() => {
                    const pct = Math.max(0, Math.min(100, kokoroStatus.progress ?? 0));
                    return (
                      <div className="mt-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11.5px]">
                          <span className="text-zinc-300 truncate">
                            {kokoroStatus.stage || '准备安装…'}
                          </span>
                          <span className="font-mono tabular-nums text-emerald-400 shrink-0">
                            {pct}%
                          </span>
                        </div>
                        <div
                          role="progressbar"
                          aria-valuenow={pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          className="h-1.5 w-full rounded-full bg-white/[0.07] overflow-hidden"
                        >
                          <div
                            className="h-full rounded-full bg-emerald-500 transition-[width] duration-300 ease-out"
                            style={{ width: `${Math.max(pct, 2)}%` }}
                          />
                        </div>
                        <p className="text-[11px] font-mono text-zinc-500 truncate">
                          {kokoroStatus.detail || '正在下载模型并准备本地运行环境，完成后可切换引擎。'}
                        </p>
                      </div>
                    );
                  })()}
                  {kokoroStatus?.state === 'error' && (
                    <p role="alert" className="mt-2 max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-[12px] text-amber-300">
                      {kokoroStatus.message}
                    </p>
                  )}
                  {kokoroRemoveError && <p role="alert" className="mt-2 text-xs text-amber-300">Kokoro 卸载失败，请重试。</p>}
                </div>

                <div>
                  <div className="flex items-center justify-between text-[12px] text-zinc-400 mb-2">
                    <span>语速</span>
                    <span className="font-mono tabular-nums text-zinc-300">
                      {settings.tts.rate >= 0 ? `+${settings.tts.rate}%` : `${settings.tts.rate}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-30}
                    max={30}
                    step={5}
                    value={settings.tts.rate}
                    onChange={(e) =>
                      void updateTts((current) => ({ ...current, rate: Number(e.target.value) }))
                    }
                    className="echo-range w-full cursor-pointer"
                  />
                </div>

                {/* Exam Mode Pause Timings */}
                <div className="pt-3.5 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center justify-between text-[12px] text-zinc-400 mb-2">
                      <label htmlFor="exam-think-pause">实战 · 段间思考停顿</label>
                      <span className="font-mono tabular-nums text-zinc-300">
                        {(settings.tts.examThinkPauseSec ?? 3.5).toFixed(1)}s
                      </span>
                    </div>
                    <input
                      id="exam-think-pause"
                      type="range"
                      min={0}
                      max={12}
                      step={0.1}
                      value={settings.tts.examThinkPauseSec ?? 3.5}
                      onChange={(e) =>
                        void updateTts((current) => ({ ...current, examThinkPauseSec: Number(e.target.value) }))
                      }
                      className="echo-range w-full cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[12px] text-zinc-400 mb-2">
                      <label htmlFor="exam-react-pause">实战 · 响铃后停顿</label>
                      <span className="font-mono tabular-nums text-zinc-300">
                        {(settings.tts.examReactPauseSec ?? 1.2).toFixed(1)}s
                      </span>
                    </div>
                    <input
                      id="exam-react-pause"
                      type="range"
                      min={0}
                      max={5}
                      step={0.1}
                      value={settings.tts.examReactPauseSec ?? 1.2}
                      onChange={(e) =>
                        void updateTts((current) => ({ ...current, examReactPauseSec: Number(e.target.value) }))
                      }
                      className="echo-range w-full cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              {/* Subtle UI Sound Effects */}
              <div className="rounded-lg bg-[#0D0E11] border border-white/[0.07] p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-[13px] font-medium text-zinc-200">交互音效</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">
                      揭示、标词与提交时的轻提示音
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = { ...settings.sound, enabled: !settings.sound.enabled };
                      soundEngine.updateSettings(next);
                      void onUpdate({ sound: next });
                      if (next.enabled) soundEngine.playSelect();
                    }}
                    className={`w-10 h-5.5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                      settings.sound.enabled ? 'bg-emerald-500' : 'bg-zinc-700'
                    }`}
                  >
                    <div
                      className={`w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                        settings.sound.enabled ? 'translate-x-4.5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {settings.sound.enabled && (
                  <div className="pt-1">
                    <div className="flex items-center justify-between text-[12px] text-zinc-400 mb-2">
                      <span>音量</span>
                      <span className="font-mono tabular-nums text-zinc-300">
                        {Math.round(settings.sound.volume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.05}
                      value={settings.sound.volume}
                      onChange={(e) => {
                        const next = { ...settings.sound, volume: Number(e.target.value) };
                        soundEngine.updateSettings(next);
                        void onUpdate({ sound: next });
                      }}
                      onMouseUp={() => soundEngine.playSelect()}
                      className="echo-range w-full cursor-pointer"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  );
};
