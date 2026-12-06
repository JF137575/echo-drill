import { useEffect, useState } from 'react';
import type { AppSettingsPatch, ExperimentalSettings as Preferences, OfflineResource, OfflineResourceStatus } from '../types';

const resources = [
  { id: 'dictionary', key: 'offlineDictionary', name: 'ECDICT 离线词库', detail: '约 66 MB 下载。读句、字幕和强化库共用英汉释义。' },
  { id: 'translation', key: 'offlineTranslation', name: 'OPUS-MT 离线翻译', detail: '约 120 MB 下载。揭示原句后可按需翻译整句。' },
] as const;

function Switch({ id, enabled, disabled, onClick }: {
  id: string; enabled: boolean; disabled?: boolean; onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-labelledby={id}
      disabled={disabled}
      onClick={onClick}
      className={`relative h-5 w-9 shrink-0 cursor-pointer rounded-full border transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-emerald-400 disabled:cursor-wait ${enabled ? 'border-emerald-500/40 bg-emerald-500/25' : 'border-white/[0.1] bg-white/[0.06]'}`}
    >
      <span className={`absolute left-0.5 top-0.5 size-3.5 rounded-full transition-transform ${enabled ? 'translate-x-4 bg-emerald-300' : 'bg-zinc-500'}`} />
    </button>
  );
}

export function ExperimentalSettings({ settings, onUpdate, onRemove }: {
  settings: Preferences;
  onUpdate: (patch: AppSettingsPatch) => Promise<void>;
  onRemove: (resource: OfflineResource) => Promise<OfflineResourceStatus>;
}) {
  const [status, setStatus] = useState<OfflineResourceStatus>();
  const [pending, setPending] = useState<keyof Preferences>();
  const [error, setError] = useState('');
  const resourceInProgress = [status?.dictionary, status?.translation].some((state) =>
    state === 'installing' || state === 'removing'
  );

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void window.echoAPI.offline.status().then(
        (next) => { if (active) setStatus(next); },
        () => { if (active) setError('无法读取离线资源状态。'); }
      );
    };
    refresh();
    const timer = resourceInProgress ? window.setInterval(refresh, 350) : undefined;
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [resourceInProgress]);

  const update = async (key: keyof Preferences, resource?: OfflineResource) => {
    setPending(key);
    setError('');
    try {
      if (resource) {
        setStatus((current) => current && { ...current, [resource]: 'installing' });
        setStatus(await window.echoAPI.offline.install(resource));
      }
      await onUpdate({ experimental: { [key]: resource ? true : !settings[key] } });
    } catch {
      setError(resource ? '离线资源安装或启用失败，请检查网络后重试。' : '设置未能保存，请重试。');
      if (resource) {
        void window.echoAPI.offline.status().then(setStatus, () => setStatus(undefined));
      }
    } finally {
      setPending(undefined);
    }
  };

  const remove = async (key: keyof Preferences, resource: OfflineResource) => {
    setPending(key);
    setError('');
    setStatus((current) => current && { ...current, [resource]: 'removing' });
    try {
      setStatus(await onRemove(resource));
    } catch {
      setError('卸载失败，请重试。');
      void window.echoAPI.offline.status().then(setStatus, () => setStatus(undefined));
    } finally {
      setPending(undefined);
    }
  };

  return (
    <div className="space-y-3">
      {([
        ['dictionaryLookup', '在线查词与点读', '使用有道词典。启用离线词库后，词典卡仍可手动查在线义项和播放发音。'],
        ['dictionaryFallback', '离线未查到时自动联网', '启用离线词库后，仅在缺少释义时向有道查询单词。'],
        ['localReading', '读句优先使用本地解析', '用本地规则切词。揭示原句后可按需查询语境义。'],
      ] as const).map(([key, title, description]) => (
        <div key={key} className="flex items-start justify-between gap-4 rounded-lg border border-white/[0.07] bg-[#0D0E11] p-4">
          <div>
            <h4 id={key} className="text-[13px] font-medium text-zinc-200">{title}</h4>
            <p className="mt-1 text-xs leading-relaxed text-zinc-400">{description}</p>
          </div>
          <Switch id={key} enabled={settings[key]} disabled={Boolean(pending)} onClick={() => void update(key)} />
        </div>
      ))}
      {resources.map(({ id, key, name, detail }) => {
        const state = status?.[id];
        const progress = status?.progress?.[id];
        const percent = progress ? Math.min(100, Math.floor(100 * progress.downloaded / progress.total)) : 0;
        const busy = state === 'installing' || state === 'removing';
        return (
          <div key={id} className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-white/[0.07] bg-[#0D0E11] p-4">
            <div>
              <h4 id={key} className="text-[13px] font-medium text-zinc-200">{name}</h4>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">{detail}</p>
            </div>
            <div className="flex items-center gap-2">
              {state === 'ready' ? (
                <Switch id={key} enabled={settings[key]} disabled={Boolean(pending)} onClick={() => void update(key)} />
              ) : (
                <button
                  type="button"
                  aria-label={`下载并启用${name}`}
                  disabled={Boolean(pending) || !state || busy}
                  onClick={() => void update(key, id)}
                  className="shrink-0 cursor-pointer rounded-md border border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.06] disabled:cursor-default disabled:text-zinc-500"
                >
                  {state === 'removing' ? '正在卸载…' : state === 'installing' ? '正在安装…' : '下载并启用'}
                </button>
              )}
              {(state === 'ready' || state === 'partial') && (
                <button
                  type="button"
                  aria-label={`卸载${name}`}
                  disabled={Boolean(pending)}
                  onClick={() => void remove(key, id)}
                  className="shrink-0 cursor-pointer rounded-md border border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-400 hover:border-rose-400/30 hover:text-rose-300 disabled:cursor-default"
                >
                  卸载
                </button>
              )}
            </div>
            {state === 'installing' && (
              <div className="w-full space-y-1.5 text-xs text-zinc-400">
                <div className="flex justify-between gap-2 tabular-nums">
                  <span>{progress?.phase === 'preparing' ? '正在校验并安装…' : progress ? '正在下载…' : '正在连接…'}</span>
                  {progress && <span>{(progress.downloaded / 1e6).toFixed(1)} / {(progress.total / 1e6).toFixed(1)} MB · {percent}%</span>}
                </div>
                <progress
                  aria-label={`${name}下载进度`}
                  className="block h-1.5 w-full appearance-none overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-white/[0.08] [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-emerald-500"
                  max={100}
                  value={progress ? percent : undefined}
                />
              </div>
            )}
          </div>
        );
      })}
      {error && <p role="alert" className="px-1 text-xs text-amber-300">{error}</p>}
    </div>
  );
}
