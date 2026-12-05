import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, Cloud, Cpu, Loader2, Square, Volume2 } from 'lucide-react';
import type { TTSProviderName, TTSSettings, TTSVoiceOption, VoiceSelection } from '../types';
import { getVoiceForSpeaker, TTS_PROVIDER_LABELS, TTS_PROVIDERS, voiceKey } from '../utils/tts';

interface VoiceControlsProps {
  settings: TTSSettings;
  kokoroAvailable: boolean;
  onUpdate: (update: (current: TTSSettings) => TTSSettings) => Promise<void>;
}

const ROLES = [
  { key: 'default', label: '默认发音人', color: 'text-zinc-400' },
  { key: 'W', label: 'W 女声', color: 'text-emerald-300/85' },
  { key: 'M', label: 'M 男声', color: 'text-sky-300/85' },
] as const;

const PROVIDER_ICONS = { edge_neural: Cloud, kokoro: Cpu };

interface PreviewButtonProps {
  action: '试听' | '停止' | '取消';
  label: string;
  disabled: boolean;
  onClick: () => void;
}

function PreviewButton({ action, label, disabled, onClick }: PreviewButtonProps) {
  return (
    <button
      type="button"
      aria-label={`${action}${label}`}
      disabled={disabled}
      onClick={onClick}
      className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.08] px-2.5 py-1.5 text-[12px] text-zinc-300 hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40"
    >
      {action === '取消' ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
        : action === '停止' ? <Square className="h-3.5 w-3.5" />
          : <Volume2 className="h-3.5 w-3.5" />}
      {action}
    </button>
  );
}

export function VoiceControls({ settings, kokoroAvailable, onUpdate }: VoiceControlsProps) {
  const [catalog, setCatalog] = useState<TTSVoiceOption[]>([]);
  const [catalogError, setCatalogError] = useState(false);
  const [preview, setPreview] = useState<{ key: string; loading: boolean } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const requestRef = useRef(0);

  useEffect(() => {
    let active = true;
    void window.echoAPI.tts.listVoices().then((voices) => {
      if (active) setCatalog(voices);
    }).catch(() => {
      if (active) setCatalogError(true);
    });
    return () => { active = false; };
  }, []);

  const stopPreview = useCallback(() => {
    requestRef.current++;
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audioRef.current = null;
    }
  }, []);

  useEffect(() => {
    setPreview(null);
    setPreviewError(null);
    return stopPreview;
  }, [settings.rate, settings.proxyUrl, kokoroAvailable, stopPreview]);

  const previewVoice = async (voice: VoiceSelection) => {
    const key = voiceKey(voice);
    stopPreview();
    setPreviewError(null);
    if (preview?.key === key) {
      setPreview(null);
      return;
    }

    const request = requestRef.current;
    setPreview({ key, loading: true });
    const finish = (failed: boolean) => {
      if (request !== requestRef.current) return;
      stopPreview();
      setPreview(null);
      if (failed) setPreviewError(`${TTS_PROVIDER_LABELS[voice.provider]}试听失败，请重试。`);
    };

    try {
      const src = await window.echoAPI.tts.previewVoice(voice);
      if (request !== requestRef.current) return;
      const audio = new Audio(src);
      audioRef.current = audio;
      audio.onended = () => finish(false);
      audio.onerror = () => finish(true);
      await audio.play();
      if (request === requestRef.current) setPreview({ key, loading: false });
    } catch {
      finish(true);
    }
  };

  const toggleProvider = (provider: TTSProviderName) => {
    void onUpdate((current) => ({
      ...current,
      enabledProviders: current.enabledProviders.includes(provider)
        ? current.enabledProviders.filter((id) => id !== provider)
        : [...current.enabledProviders, provider],
    }));
  };

  const updateVoice = (voice: VoiceSelection, enabled: boolean) => {
    void onUpdate((current) => {
      const ids = current.enabledVoices[voice.provider];
      return {
        ...current,
        enabledVoices: {
          ...current.enabledVoices,
          [voice.provider]: enabled ? [...new Set([...ids, voice.id])] : ids.filter((id) => id !== voice.id),
        },
      };
    });
  };

  const enabledGroups = TTS_PROVIDERS.filter((provider) => settings.enabledProviders.includes(provider))
    .map((provider) => ({
      provider,
      voices: settings.enabledVoices[provider].map((id) => ({ provider, id })),
    }));
  const choices = enabledGroups.flatMap((group) => group.voices);
  const catalogByKey = new Map(catalog.map((voice) => [voiceKey(voice), voice]));
  const actionFor = (voice?: VoiceSelection) =>
    voice && preview?.key === voiceKey(voice) ? preview.loading ? '取消' : '停止' : '试听';
  const voiceAvailable = (voice?: VoiceSelection) => Boolean(voice && (voice.provider !== 'kokoro' || kokoroAvailable));

  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium text-zinc-200">语音引擎</legend>
        <div className="grid grid-cols-2 gap-2.5">
          {TTS_PROVIDERS.map((provider) => {
            const enabled = settings.enabledProviders.includes(provider);
            const unavailable = provider === 'kokoro' && !enabled && !kokoroAvailable;
            const Icon = PROVIDER_ICONS[provider];
            return (
              <button
                key={provider}
                type="button"
                aria-pressed={enabled}
                disabled={unavailable}
                title={unavailable ? '请先安装 Kokoro' : undefined}
                onClick={() => toggleProvider(provider)}
                className="group flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border border-white/[0.09] bg-[#14161B] px-3 py-2 text-left text-[13px] font-medium text-zinc-300 transition-colors hover:border-white/[0.18] hover:bg-white/[0.05] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400/75 aria-pressed:border-emerald-500/50 aria-pressed:bg-emerald-500/[0.13] aria-pressed:text-emerald-100 aria-pressed:hover:border-emerald-400/65 aria-pressed:hover:bg-emerald-500/[0.18] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-white/[0.04] text-zinc-400 group-aria-pressed:bg-emerald-500/15 group-aria-pressed:text-emerald-300">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                {TTS_PROVIDER_LABELS[provider]}
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {ROLES.map(({ key, label, color }) => {
          const voice = getVoiceForSpeaker(settings, key);
          return (
            <div key={key} className={key === 'default' ? 'sm:col-span-2' : undefined}>
              <label htmlFor={`tts-role-${key}`} className={`mb-1.5 block text-[12px] ${color}`}>{label}</label>
              <div className="flex gap-2">
                <select
                  id={`tts-role-${key}`}
                  value={voice ? voiceKey(voice) : ''}
                  disabled={!voice}
                  onChange={(event) => {
                    const selected = choices.find((choice) => voiceKey(choice) === event.target.value);
                    if (selected) void onUpdate((current) => ({
                      ...current,
                      roleVoices: { ...current.roleVoices, [key]: selected },
                    }));
                  }}
                  className="echo-select min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#14161B] px-3 py-2 text-[12.5px] text-zinc-200 focus:border-emerald-500/50 focus:outline-none disabled:opacity-50"
                >
                  {!voice && <option value="">请先启用音色</option>}
                  {enabledGroups.map(({ provider, voices }) => voices.length > 0 && (
                    <optgroup key={provider} label={TTS_PROVIDER_LABELS[provider]}>
                      {voices.map((option) => {
                        const id = voiceKey(option);
                        return <option key={id} value={id}>{catalogByKey.get(id)?.label ?? option.id}</option>;
                      })}
                    </optgroup>
                  ))}
                </select>
                <PreviewButton action={actionFor(voice)} label={label} disabled={!voiceAvailable(voice)}
                  onClick={() => { if (voice) void previewVoice(voice); }} />
              </div>
            </div>
          );
        })}
      </div>

      <details className="group/library rounded-lg border border-white/[0.08]">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[13px] text-zinc-200">
          <ChevronRight className="h-3.5 w-3.5 text-zinc-500 group-open/library:rotate-90" />
          管理音色
          <span className="ml-auto text-[12px] text-zinc-400">可选 {choices.length} 个</span>
        </summary>
        <div className="space-y-2 border-t border-white/[0.06] p-2.5">
          {catalogError && <p role="alert" className="text-[12px] text-amber-300">音色列表加载失败。请重新打开设置。</p>}
          {TTS_PROVIDERS.map((provider) => {
            const voices = catalog.filter((voice) => voice.provider === provider);
            return (
              <details key={provider} className="group/engine rounded-md bg-[#14161B]">
                <summary className="flex cursor-pointer list-none items-center gap-2 px-2.5 py-2 text-[12.5px] text-zinc-300">
                  <ChevronRight className="h-3.5 w-3.5 text-zinc-500 group-open/engine:rotate-90" />
                  {TTS_PROVIDER_LABELS[provider]}
                  <span className="ml-auto text-[12px] text-zinc-500">{voices.length} 个音色</span>
                </summary>
                <ul className="grid gap-x-3 gap-y-1 px-2.5 pb-2.5 sm:grid-cols-2">
                  {voices.map((voice) => (
                    <li key={voiceKey(voice)} className="flex min-w-0 items-center justify-between gap-2 border-t border-white/[0.05] py-1.5">
                      <label className="flex min-w-0 cursor-pointer items-center gap-2 text-[12px] text-zinc-200">
                        <input
                          type="checkbox"
                          className="shrink-0 accent-emerald-500"
                          aria-label={`启用 ${TTS_PROVIDER_LABELS[provider]} ${voice.label}`}
                          checked={settings.enabledVoices[provider].includes(voice.id)}
                          onChange={(event) => updateVoice(voice, event.target.checked)}
                        />
                        <span className="min-w-0">
                          <span className="block truncate">{voice.label}</span>
                          {provider === 'kokoro' && (
                            <span className="block text-[11px] text-zinc-500">
                              {voice.accent === 'UK' ? '英式' : '美式'}{voice.gender === 'Female' ? '女声' : '男声'}
                            </span>
                          )}
                        </span>
                      </label>
                      <PreviewButton action={actionFor(voice)} label={` ${TTS_PROVIDER_LABELS[provider]} ${voice.label}`}
                        disabled={!voiceAvailable(voice)} onClick={() => void previewVoice(voice)} />
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
        </div>
      </details>
      {previewError && <p role="alert" className="text-[12px] text-amber-300">{previewError}</p>}
    </div>
  );
}
