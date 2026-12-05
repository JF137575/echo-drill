import React, { useEffect, useState } from 'react';
import { X, RefreshCw, Volume2, Keyboard, Cpu, RotateCcw, Power } from 'lucide-react';
import { AppSettings, KokoroStatus, OllamaModelInfo, TTSProviderName, TTSVoiceOption } from '../types';
import { formatKeyCode } from '../utils/keymatch';
import { soundEngine } from '../utils/sound';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onUpdate: (patch: Partial<AppSettings>) => Promise<void>;
  onResetKeybindings: () => Promise<void>;
  onOllamaStatusChange?: (online: boolean) => void;
}

type RecordingAction = 'replay' | 'reveal' | 'submit' | null;

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  settings,
  onUpdate,
  onResetKeybindings,
  onOllamaStatusChange,
}) => {
  const [section, setSection] = useState<'llm' | 'keybindings' | 'audio'>('llm');
  const [voices, setVoices] = useState<TTSVoiceOption[]>([]);
  const [kokoroStatus, setKokoroStatus] = useState<KokoroStatus | null>(null);
  const tts = settings.tts;
  const voiceSettings = tts.provider === 'kokoro' ? tts.kokoro : tts;

  const updateVoice = (key: 'voice' | 'voiceW' | 'voiceM', value: string) =>
    onUpdate({ tts: tts.provider === 'kokoro'
      ? { ...tts, kokoro: { ...tts.kokoro, [key]: value } }
      : { ...tts, [key]: value } });

  const installKokoro = async () => {
    setKokoroStatus({ state: 'installing' });
    try {
      setKokoroStatus(await window.echoAPI.tts.installKokoro());
    } catch {
      setKokoroStatus({ state: 'error', message: '安装请求失败，请重试。' });
    }
  };

  const kokoroInstalled = kokoroStatus?.state === 'installed' || kokoroStatus?.state === 'starting'
    || kokoroStatus?.state === 'ready';
  const kokoroLabel = kokoroStatus?.state === 'ready'
    ? `Kokoro · ${kokoroStatus.device === 'cuda' ? 'NVIDIA GPU' : 'CPU'}`
    : ({ not_installed: 'Kokoro 未安装', installing: '正在安装 Kokoro…', installed: 'Kokoro 已安装',
      starting: '正在启动 Kokoro…', error: 'Kokoro 不可用' }[kokoroStatus?.state ?? 'not_installed']);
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
    void checkOllama();
  }, [open]);

  useEffect(() => {
    if (!open || section !== 'audio') return;
    let active = true;
    setVoices([]);
    void window.echoAPI.tts.listVoices().then((list) => { if (active) setVoices(list); });
    const refresh = async () => {
      const status = await window.echoAPI.tts.kokoroStatus();
      if (active) setKokoroStatus(status);
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 1_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [open, section, tts.provider]);

  // Keybinding recorder listener
  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setRecording(null);
        return;
      }
      const next = { ...settings.keybindings, [recording]: e.code };
      setRecording(null);
      void onUpdate({ keybindings: next });
      soundEngine.playSelect();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recording, settings.keybindings, onUpdate]);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[84vh] rounded-[20px] bg-[#16181D] border border-white/[0.08] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
          <div className="flex items-center gap-2 p-1 rounded-2xl bg-[#0D0E11] border border-white/[0.05]">
            <button
              type="button"
              onClick={() => setSection('llm')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-[13px] font-medium transition-colors cursor-pointer ${
                section === 'llm' ? 'bg-[#22262F] text-emerald-300' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              本地 AI / 模型
            </button>
            <button
              type="button"
              onClick={() => setSection('keybindings')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-[13px] font-medium transition-colors cursor-pointer ${
                section === 'keybindings'
                  ? 'bg-[#22262F] text-emerald-300'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" />
              按键映射
            </button>
            <button
              type="button"
              onClick={() => setSection('audio')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-[13px] font-medium transition-colors cursor-pointer ${
                section === 'audio' ? 'bg-[#22262F] text-emerald-300' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Volume2 className="w-3.5 h-3.5" />
              语音与音效
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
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
                    className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                      settings.llm.provider === 'ollama'
                        ? 'bg-emerald-500/10 border-emerald-500/40 text-zinc-100'
                        : 'bg-[#0D0E11] border-white/[0.06] text-zinc-400 hover:border-white/[0.14]'
                    }`}
                  >
                    <div className="text-[13px] font-medium">本地 Ollama（推荐）</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">
                      RTX 5060 Ti 本地高速推理，零 API 费用
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdate({ llm: { ...settings.llm, provider: 'openai_compatible' } })
                    }
                    className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                      settings.llm.provider === 'openai_compatible'
                        ? 'bg-emerald-500/10 border-emerald-500/40 text-zinc-100'
                        : 'bg-[#0D0E11] border-white/[0.06] text-zinc-400 hover:border-white/[0.14]'
                    }`}
                  >
                    <div className="text-[13px] font-medium">OpenAI 兼容 API</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">
                      支持 DeepSeek / Gemini / OpenAI 等云端接口
                    </div>
                  </button>
                </div>
              </div>

              {settings.llm.provider === 'ollama' ? (
                <div className="space-y-4">
                  {/* Ollama Service Lifecycle Control Card */}
                  <div className="rounded-2xl bg-[#0D0E11] border border-white/[0.06] p-4 space-y-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            ollamaOnline
                              ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                              : 'bg-zinc-600'
                          }`}
                        />
                        <div>
                          <div className="text-[13px] font-medium text-zinc-200">
                            本地 AI 后台服务（Ollama）
                          </div>
                          <div className="text-[11px] text-zinc-500">
                            {ollamaOnline
                              ? '运行中 · 正在使用 RTX 5060 Ti 加速推理'
                              : '已停止 · 不占用任何显卡显存'}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={togglingOllama}
                        onClick={() => void handleToggleOllama()}
                        className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border text-[12px] font-medium transition-all cursor-pointer disabled:opacity-50 ${
                          ollamaOnline
                            ? 'bg-rose-500/10 hover:bg-rose-500/20 border-rose-500/30 text-rose-300'
                            : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-300'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>
                          {togglingOllama
                            ? '处理中…'
                            : ollamaOnline
                            ? '停止后台'
                            : '启动后台'}
                        </span>
                      </button>
                    </div>

                    <div className="pt-3 border-t border-white/[0.05] flex items-center justify-between">
                      <div>
                        <div className="text-[12px] text-zinc-300">
                          退出 EchoDrill 时自动关闭本地 AI 后台
                        </div>
                        <div className="text-[11px] text-zinc-500 mt-0.5">
                          关闭本软件后自动停止 Ollama 并立即释放 GPU 显存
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
                        className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                          settings.llm.stopOllamaOnExit ? 'bg-emerald-500' : 'bg-zinc-700'
                        }`}
                      >
                        <div
                          className={`w-5 h-5 rounded-full bg-white transition-transform ${
                            settings.llm.stopOllamaOnExit ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-[12px] text-zinc-400">Ollama 服务地址</label>
                      <button
                        type="button"
                        onClick={() => void checkOllama()}
                        className="flex items-center gap-1 text-[11px] text-emerald-400 hover:text-emerald-300 cursor-pointer"
                      >
                        <RefreshCw className={`w-3 h-3 ${checkingOllama ? 'animate-spin' : ''}`} />
                        <span>检测本地模型</span>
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
                      className="w-full rounded-xl bg-[#0D0E11] border border-white/[0.08] px-3.5 py-2.5 text-[13px] text-zinc-200 font-mono focus:outline-none focus:border-emerald-500/40 select-text"
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1.5">
                      本地模型{' '}
                      {ollamaOnline === true && (
                        <span className="text-emerald-400">（已连接，发现 {ollamaModels.length} 个模型）</span>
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
                        className="w-full rounded-xl bg-[#0D0E11] border border-white/[0.08] px-3.5 py-2.5 text-[13px] text-zinc-200 font-mono focus:outline-none focus:border-emerald-500/40"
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
                        className="w-full rounded-xl bg-[#0D0E11] border border-white/[0.08] px-3.5 py-2.5 text-[13px] text-zinc-200 font-mono focus:outline-none focus:border-emerald-500/40 select-text"
                      />
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1.5">Base URL</label>
                    <input
                      type="text"
                      value={settings.llm.apiBaseUrl}
                      onChange={(e) =>
                        void onUpdate({ llm: { ...settings.llm, apiBaseUrl: e.target.value } })
                      }
                      className="w-full rounded-xl bg-[#0D0E11] border border-white/[0.08] px-3.5 py-2.5 text-[13px] text-zinc-200 font-mono focus:outline-none focus:border-emerald-500/40 select-text"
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
                      className="w-full rounded-xl bg-[#0D0E11] border border-white/[0.08] px-3.5 py-2.5 text-[13px] text-zinc-200 font-mono focus:outline-none focus:border-emerald-500/40 select-text"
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
                      className="w-full rounded-xl bg-[#0D0E11] border border-white/[0.08] px-3.5 py-2.5 text-[13px] text-zinc-200 font-mono focus:outline-none focus:border-emerald-500/40 select-text"
                    />
                  </div>
                </div>
              )}
            </>
          )}

          {section === 'keybindings' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-[12px] text-zinc-400">
                  点击右侧按键框后按下目标键盘按键即可重新映射（按 Esc 取消录制）。
                </p>
                <button
                  type="button"
                  onClick={() => void onResetKeybindings()}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  恢复默认
                </button>
              </div>

              {(
                [
                  { key: 'replay', label: '重播当前句音频', desc: '盲听态与揭示态均可随时重播' },
                  { key: 'reveal', label: '揭示原句与释义', desc: '盲听遮罩态下按下平滑展开（默认 Space）' },
                  { key: 'submit', label: '确认并下一题', desc: '揭示态下按下提交并进入下一句（默认 Space）' },
                ] as const
              ).map((row) => (
                <div
                  key={row.key}
                  className="rounded-2xl bg-[#0D0E11] border border-white/[0.06] px-4 py-3.5 flex items-center justify-between"
                >
                  <div>
                    <div className="text-[13px] font-medium text-zinc-200">{row.label}</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">{row.desc}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRecording(row.key)}
                    className={`min-w-[100px] px-3.5 py-2 rounded-xl border font-mono text-[12px] transition-all cursor-pointer ${
                      recording === row.key
                        ? 'bg-emerald-500/15 border-emerald-400 text-emerald-300 animate-pulse'
                        : 'bg-[#16181D] border-white/[0.09] text-zinc-200 hover:border-white/[0.2]'
                    }`}
                  >
                    {recording === row.key
                      ? '请按键…'
                      : formatKeyCode(settings.keybindings[row.key])}
                  </button>
                </div>
              ))}

              {/* Mouse Side Button Configuration */}
              <div className="rounded-2xl bg-[#0D0E11] border border-white/[0.06] px-4 py-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[13px] font-medium text-zinc-200">
                      鼠标侧键提交并下一题
                    </div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">
                      原生拦截鼠标前进/后退侧键，防止页面误跳
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdate({
                        keybindings: {
                          ...settings.keybindings,
                          mouseSideSubmit: !settings.keybindings.mouseSideSubmit,
                        },
                      })
                    }
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer ${
                      settings.keybindings.mouseSideSubmit ? 'bg-emerald-500' : 'bg-zinc-700'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white transition-transform ${
                        settings.keybindings.mouseSideSubmit ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {settings.keybindings.mouseSideSubmit && (
                  <div className="flex items-center gap-2 pt-1">
                    {(
                      [
                        { id: 'any', label: '任意侧键' },
                        { id: 'back', label: '仅后退侧键' },
                        { id: 'forward', label: '仅前进侧键' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          void onUpdate({
                            keybindings: { ...settings.keybindings, mouseSideButton: opt.id },
                          })
                        }
                        className={`px-3 py-1.5 rounded-xl text-[12px] border transition-colors cursor-pointer ${
                          settings.keybindings.mouseSideButton === opt.id
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                            : 'bg-[#16181D] border-white/[0.06] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'audio' && (
            <div className="space-y-5">
              {/* TTS Voices */}
              <div className="rounded-2xl bg-[#0D0E11] border border-white/[0.06] p-4 space-y-4">
                <div>
                  <label htmlFor="tts-provider" className="block text-[12px] text-zinc-400 mb-1.5">语音引擎</label>
                  <select
                    id="tts-provider"
                    value={tts.provider}
                    onChange={(e) => void onUpdate({ tts: { ...tts, provider: e.target.value as TTSProviderName } })}
                    className="w-full rounded-xl bg-[#16181D] border border-white/[0.08] px-3.5 py-2.5 text-[13px] text-zinc-200 focus:outline-none focus:border-emerald-500/40"
                  >
                    <option value="edge_neural">微软神经语音（Edge / Bing）</option>
                    <option value="kokoro" disabled={!kokoroInstalled}>Kokoro（本地英语语音）</option>
                  </select>
                  <div className="mt-2 flex items-center justify-between gap-3 text-[12px] text-zinc-400">
                    <span role="status">{kokoroStatus ? kokoroLabel : '正在检查 Kokoro…'}</span>
                    {kokoroStatus && !kokoroInstalled && kokoroStatus.state !== 'installing' && (
                      <button
                        type="button"
                        onClick={() => void installKokoro()}
                        className="shrink-0 rounded-lg bg-white/[0.06] px-3 py-1.5 text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
                      >
                        {kokoroStatus.state === 'error' ? '重试安装' : '安装 Kokoro'}
                      </button>
                    )}
                  </div>
                  {kokoroStatus?.state === 'installing' && (
                    <p className="mt-1 text-[12px] text-zinc-500">正在下载模型并准备本地运行环境。安装完成后可切换引擎。</p>
                  )}
                  {kokoroStatus?.state === 'error' && (
                    <p role="alert" className="mt-2 max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-[12px] text-amber-300">
                      {kokoroStatus.message}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1.5">
                    默认发音人（读句 / 造句模式 & 实战无前缀行）
                  </label>
                  <select
                    value={voiceSettings.voice}
                    onChange={(e) => void updateVoice('voice', e.target.value)}
                    className="w-full rounded-xl bg-[#16181D] border border-white/[0.08] px-3.5 py-2.5 text-[13px] text-zinc-200 focus:outline-none focus:border-emerald-500/40"
                  >
                    {voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} ({v.id})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] text-emerald-300/85 mb-1.5">
                      实战模式 · W: 女声发音人
                    </label>
                    <select
                      value={voiceSettings.voiceW}
                      onChange={(e) => void updateVoice('voiceW', e.target.value)}
                      className="w-full rounded-xl bg-[#16181D] border border-white/[0.08] px-3 py-2 text-[12px] text-zinc-200 focus:outline-none focus:border-emerald-500/40"
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[12px] text-sky-300/85 mb-1.5">
                      实战模式 · M: 男声发音人
                    </label>
                    <select
                      value={voiceSettings.voiceM}
                      onChange={(e) => void updateVoice('voiceM', e.target.value)}
                      className="w-full rounded-xl bg-[#16181D] border border-white/[0.08] px-3 py-2 text-[12px] text-zinc-200 focus:outline-none focus:border-emerald-500/40"
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[12px] text-zinc-400 mb-1.5">
                    <span>语速微调</span>
                    <span className="font-mono text-zinc-300">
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
                      void onUpdate({ tts: { ...settings.tts, rate: Number(e.target.value) } })
                    }
                    className="w-full accent-emerald-400 cursor-pointer"
                  />
                </div>

                {/* Exam Mode Pause Timings */}
                <div className="pt-3 border-t border-white/[0.05] grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center justify-between text-[12px] text-zinc-400 mb-1.5">
                      <span>实战 · 分段前思考停顿</span>
                      <span className="font-mono text-zinc-300">
                        {(settings.tts.examThinkPauseSec ?? 3.5).toFixed(1)}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1.5}
                      max={8}
                      step={0.5}
                      value={settings.tts.examThinkPauseSec ?? 3.5}
                      onChange={(e) =>
                        void onUpdate({
                          tts: { ...settings.tts, examThinkPauseSec: Number(e.target.value) },
                        })
                      }
                      className="w-full accent-emerald-400 cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[12px] text-zinc-400 mb-1.5">
                      <span>实战 · 响铃后反应停顿</span>
                      <span className="font-mono text-zinc-300">
                        {(settings.tts.examReactPauseSec ?? 1.2).toFixed(1)}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.6}
                      max={3}
                      step={0.2}
                      value={settings.tts.examReactPauseSec ?? 1.2}
                      onChange={(e) =>
                        void onUpdate({
                          tts: { ...settings.tts, examReactPauseSec: Number(e.target.value) },
                        })
                      }
                      className="w-full accent-emerald-400 cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              {/* Subtle UI Sound Effects */}
              <div className="rounded-2xl bg-[#0D0E11] border border-white/[0.06] p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[13px] font-medium text-zinc-200">极简交互音效</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">
                      揭示、标绿选中、取消与提交时的克制微声反馈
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
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer ${
                      settings.sound.enabled ? 'bg-emerald-500' : 'bg-zinc-700'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white transition-transform ${
                        settings.sound.enabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {settings.sound.enabled && (
                  <div>
                    <div className="flex items-center justify-between text-[12px] text-zinc-400 mb-1.5">
                      <span>音效音量</span>
                      <span className="font-mono text-zinc-300">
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
                      className="w-full accent-emerald-400 cursor-pointer"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
