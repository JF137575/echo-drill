import { useState } from 'react';
import type { KokoroGpuFallback, KokoroInstallSettings } from '../types';

interface KokoroInstallOptionsProps {
  settings: KokoroInstallSettings;
  proxyUrl: string;
  installing: boolean;
  buttonLabel: string;
  onInstall: (settings: KokoroInstallSettings, proxyUrl: string) => void;
}

const fieldClass = 'mt-1 w-full rounded-lg border border-white/[0.08] bg-[#14161B] px-3 py-2 text-[12px] text-zinc-200 outline-none focus:border-emerald-500/50 disabled:opacity-50';

export function KokoroInstallOptions({ settings, proxyUrl, installing, buttonLabel, onInstall }: KokoroInstallOptionsProps) {
  const [options, setOptions] = useState(settings);
  const [proxy, setProxy] = useState(proxyUrl);

  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!installing) onInstall(options, proxy.trim());
    }}
    >
      <fieldset disabled={installing} className="mt-3 space-y-2.5 rounded-lg border border-white/[0.07] p-3">
        <legend className="px-1 text-[12px] text-zinc-300">Kokoro 安装选项</legend>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label className="text-[12px] text-zinc-400">
            Python 依赖源
            <select
              className={`echo-select ${fieldClass}`}
              value={options.packageSource}
              onChange={(event) => setOptions({
                ...options, packageSource: event.target.value as KokoroInstallSettings['packageSource'],
              })}
            >
              <option value="pypi">PyPI 官方</option>
              <option value="tuna">清华 TUNA 镜像</option>
            </select>
          </label>
          <label className="text-[12px] text-zinc-400">
            模型下载源
            <select
              className={`echo-select ${fieldClass}`}
              value={options.modelSource}
              onChange={(event) => setOptions({
                ...options, modelSource: event.target.value as KokoroInstallSettings['modelSource'],
              })}
            >
              <option value="github">GitHub 官方发布</option>
              <option value="huggingface">Hugging Face 镜像</option>
              <option value="custom">自定义镜像</option>
            </select>
          </label>
        </div>
        {options.modelSource === 'custom' && (
          <label className="block text-[12px] text-zinc-400">
            模型镜像目录地址
            <input
              type="url"
              required
              value={options.modelMirrorUrl}
              placeholder="https://example.com/kokoro/"
              onChange={(event) => setOptions({ ...options, modelMirrorUrl: event.target.value })}
              className={fieldClass}
            />
            <span className="mt-1 block text-zinc-500">目录下需包含 kokoro-v1.0.onnx 和 voices-v1.0.bin。</span>
          </label>
        )}
        <label className="flex w-fit cursor-pointer items-center gap-2 text-[12px] text-zinc-300">
          <input
            type="checkbox"
            checked={options.useProxy}
            onChange={(event) => setOptions({ ...options, useProxy: event.target.checked })}
            className="accent-emerald-500"
          />
          启用安装下载代理
        </label>
        {options.useProxy && (
          <label className="block text-[12px] text-zinc-400">
            HTTP 代理地址
            <input
              type="url"
              required
              value={proxy}
              placeholder="http://127.0.0.1:7897"
              onChange={(event) => setProxy(event.target.value)}
              className={fieldClass}
            />
          </label>
        )}
        <button
          type="submit"
          className="cursor-pointer rounded-md border border-white/[0.08] bg-white/[0.06] px-3 py-1.5 text-[12px] text-zinc-200 hover:bg-white/[0.11] disabled:cursor-wait disabled:opacity-50"
        >
          {installing ? '正在安装…' : buttonLabel}
        </button>
      </fieldset>
    </form>
  );
}

const fallbackMessages: Record<KokoroGpuFallback['reason'], { reason: string; fix: string }> = {
  unsupported_gpu: {
    reason: '当前 Kokoro 的 GPU 后端是 NVIDIA CUDA，检测到的显卡不支持此后端。',
    fix: '可继续使用 CPU。若设备另有 NVIDIA 显卡，安装驱动后运行 nvidia-smi 确认可见，再重新安装 Kokoro。',
  },
  unsupported_platform: {
    reason: '当前安装器仅在 Windows 或 Linux 的 x86-64 版本配置 CUDA。',
    fix: '可继续使用 CPU，或在受支持的系统和架构上安装 Kokoro。',
  },
  driver_unavailable: {
    reason: '系统识别到了 NVIDIA 显卡，但 nvidia-smi 无法读取它。',
    fix: '安装或更新 NVIDIA 显卡驱动。重启并确认终端中 nvidia-smi 能列出显卡，再重新安装 Kokoro。',
  },
  cuda_provider_missing: {
    reason: '当前 ONNX Runtime 未提供 CUDA 执行器。GPU 依赖安装失败后，安装器也会回退到 CPU 版。',
    fix: '先确认 NVIDIA 驱动正常，再重新安装 Kokoro。若依赖下载失败，可更换 Python 依赖镜像或启用安装代理。',
  },
  cuda_failed: {
    reason: 'ONNX Runtime 提供了 CUDA 执行器，但加载模型或合成时未能正常使用它。',
    fix: '检查 NVIDIA 驱动、ONNX Runtime 所需的 CUDA 版本和 cuDNN 9，确保系统可加载这些库。修复后重启应用；若仍使用 CPU，再重新安装 Kokoro。',
  },
};

export function KokoroGpuNotice({ fallback }: { fallback: KokoroGpuFallback }) {
  const { reason, fix } = fallbackMessages[fallback.reason];
  return (
    <div className="mt-3 space-y-1.5 rounded-lg border border-amber-400/15 bg-amber-400/[0.04] p-3 text-[12px] leading-relaxed">
      <p className="font-medium text-amber-200">检测到 {fallback.gpu}，Kokoro 正在使用 CPU</p>
      <p className="text-zinc-300">{reason}</p>
      {fallback.detail && <p className="break-words text-zinc-500">{fallback.detail}</p>}
      <p className="text-zinc-400">{fix}</p>
    </div>
  );
}
