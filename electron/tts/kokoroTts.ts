import { ChildProcess, ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { KokoroGpuFallback, KokoroInstallSettings, KokoroStatus } from '../types';
import { TTSProvider, TTSSynthesizeOptions, TTSVoiceOption } from './types';

// English entries in voices-v1.0.bin, grouped by accent and gender.
const ENGLISH_VOICE_GROUPS = [
  { prefix: 'af', accent: 'US', gender: 'Female', names: ['alloy', 'aoede', 'bella', 'heart', 'jessica', 'kore', 'nicole', 'nova', 'river', 'sarah', 'sky'] },
  { prefix: 'am', accent: 'US', gender: 'Male', names: ['adam', 'echo', 'eric', 'fenrir', 'liam', 'michael', 'onyx', 'puck', 'santa'] },
  { prefix: 'bf', accent: 'UK', gender: 'Female', names: ['alice', 'emma', 'isabella', 'lily'] },
  { prefix: 'bm', accent: 'UK', gender: 'Male', names: ['daniel', 'fable', 'george', 'lewis'] },
] as const;

const VOICES: TTSVoiceOption[] = ENGLISH_VOICE_GROUPS.flatMap(({ prefix, accent, gender, names }) =>
  names.map((name) => ({
    id: `${prefix}_${name}`,
    label: name[0].toUpperCase() + name.slice(1),
    accent,
    gender,
  }))
);

const CUDA_HOME = process.env.CUDA_PATH || process.env.CUDA_HOME || '/usr/local/cuda';
const PYPI = 'https://pypi.org/simple';
const TUNA_PYPI = 'https://pypi.tuna.tsinghua.edu.cn/simple';
// This revision contains both release assets with the same SHA-256 hashes.
const HUGGING_FACE_MODEL = 'https://huggingface.co/ExNihilus/kokoro-onnx/resolve/9f31909e46def1b473b178c9fd330e00801fa1f4/';

function runtimeEnvironment(proxyUrl?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (proxyUrl && proxyUrl.trim()) {
    env.HTTP_PROXY = env.HTTP_PROXY || proxyUrl.trim();
    env.HTTPS_PROXY = env.HTTPS_PROXY || proxyUrl.trim();
  }
  if (process.platform === 'linux') {
    const libraryPaths = ['lib64', 'lib'].map((name) => path.join(CUDA_HOME, name)).filter(fs.existsSync);
    if (libraryPaths.length > 0) {
      env.LD_LIBRARY_PATH = [env.LD_LIBRARY_PATH, ...libraryPaths].filter(Boolean).join(path.delimiter);
    }
  } else if (process.platform === 'win32') {
    const winCudaBins = [path.join(CUDA_HOME, 'bin'), path.join(CUDA_HOME, 'bin', 'x64')].filter(fs.existsSync);
    if (winCudaBins.length > 0) {
      env.PATH = [...winCudaBins, env.PATH].filter(Boolean).join(path.delimiter);
    }
  }
  return env;
}

function parseHttpUrl(value: string, message: string): URL {
  const url = URL.canParse(value.trim()) ? new URL(value.trim()) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.search || url.hash) {
    throw new Error(message);
  }
  return url;
}

function installerEnvironment(settings: KokoroInstallSettings, proxyUrl: string): NodeJS.ProcessEnv {
  let modelBase = '';
  if (settings.modelSource === 'custom') {
    const message = '模型镜像须为 HTTP 或 HTTPS 目录地址，例如 https://example.com/kokoro/。';
    const url = parseHttpUrl(settings.modelMirrorUrl, message);
    if (url.username || url.password) throw new Error(message);
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    modelBase = url.href;
  } else if (settings.modelSource === 'huggingface') {
    modelBase = HUGGING_FACE_MODEL;
  }

  let proxy = '';
  if (settings.useProxy) {
    const message = '请填写有效的 HTTP 代理地址，例如 http://127.0.0.1:7897。';
    const url = parseHttpUrl(proxyUrl, message);
    if (url.protocol !== 'http:' || url.pathname !== '/') throw new Error(message);
    proxy = url.href;
  }

  const index = settings.packageSource === 'tuna' ? TUNA_PYPI : PYPI;
  const env = { ...runtimeEnvironment() };
  for (const key of Object.keys(env)) {
    if (/^(?:http_proxy|https_proxy|all_proxy|no_proxy|pip_proxy|pip_no_index|pip_extra_index_url|uv_extra_index_url|uv_index)$/i.test(key)) {
      delete env[key];
    }
  }
  return {
    ...env,
    PIP_CONFIG_FILE: process.platform === 'win32' ? 'nul' : os.devNull,
    PIP_INDEX_URL: index,
    UV_DEFAULT_INDEX: index,
    UV_INDEX_URL: index,
    NO_PROXY: proxy ? '' : '*',
    ...(proxy ? { HTTP_PROXY: proxy, HTTPS_PROXY: proxy, PIP_PROXY: proxy } : {}),
    KOKORO_MODEL_BASE_URL: modelBase,
  };
}

function redactProxyCredentials(message: string): string {
  return message.replace(/(https?:\/\/)[^/\s@]+@/g, '$1***@');
}

interface WorkerResponse {
  id: number;
  device: 'cpu' | 'cuda';
  audio?: string;
  error?: string;
  gpuFallback?: KokoroGpuFallback;
}

type WorkerRequest = { operation: 'status' } | {
  operation: 'synthesize';
  text: string;
  voice: string;
  speed: number;
};

class KokoroWorker {
  private child: ChildProcessWithoutNullStreams;
  private id = 0;
  private pending = new Map<number, (error: Error | null, response?: WorkerResponse) => void>();
  device?: WorkerResponse['device'];
  gpuFallback?: KokoroGpuFallback;
  closed = false;
  readonly exited: Promise<void>;

  constructor(python: string, script: string, directory: string, cpuOnly: boolean) {
    this.child = spawn(python, ['-I', '-X', 'utf8', '-u', '-c', script, 'serve', directory,
      ...(cpuOnly ? ['--cpu'] : [])], { windowsHide: true, env: runtimeEnvironment() });
    this.exited = new Promise((resolve) => this.child.once('close', () => resolve()));
    this.child.stderr.on('data', (data: Buffer) => console.warn('[Kokoro]', data.toString().trim()));
    this.child.on('error', (error) => this.close(error));
    this.child.on('exit', () => this.close());
    this.child.stdin.on('error', (error) => this.close(error));
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      try {
        const response = JSON.parse(line) as WorkerResponse;
        this.device = response.device;
        this.gpuFallback = response.gpuFallback;
        this.pending.get(response.id)?.(response.error ? new Error(response.error) : null, response);
      } catch (error) {
        this.close(new Error('无法读取 Kokoro 响应', { cause: error }));
      }
    });
  }

  request(request: WorkerRequest): Promise<WorkerResponse> {
    if (this.closed) return Promise.reject(new Error('Kokoro 进程已退出'));
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.close(new Error('Kokoro 响应超时')), 120_000);
      this.pending.set(id, (error, response) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (error) reject(error);
        else resolve(response!);
      });
      this.child.stdin.write(`${JSON.stringify({ ...request, id })}\n`);
    });
  }

  close(error = new Error('Kokoro 进程已退出')): void {
    if (this.closed) return;
    this.closed = true;
    this.child.kill();
    for (const complete of this.pending.values()) complete(error);
  }
}

export class KokoroTTSAdapter implements TTSProvider {
  readonly name = 'kokoro';
  private readonly runtime: string;
  private readonly python: string;
  private readonly marker: string;
  private installer?: ChildProcess;
  private installation?: Promise<KokoroStatus>;
  private removal?: Promise<void>;
  private installProgress: { progress: number; stage: string; detail?: string } = {
    progress: 0,
    stage: '准备安装…',
  };
  private worker?: KokoroWorker;
  private starting?: Promise<KokoroWorker>;
  private failure?: string;
  private disposed = false;

  constructor(private readonly directory: string) {
    this.runtime = path.join(directory, 'runtime');
    this.python = path.join(this.runtime, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    this.marker = path.join(directory, 'installed-v1');
  }

  private setInstallProgress(progress: number, stage: string, detail?: string, allowReset = false): void {
    const clamped = Math.max(0, Math.min(100, progress));
    const nextProgress = allowReset ? clamped : Math.max(this.installProgress.progress, clamped);
    this.installProgress = { progress: nextProgress, stage, detail };
  }

  private static formatMB(bytes: number): string {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  listVoices(): TTSVoiceOption[] {
    return VOICES;
  }

  isInstalled(): boolean {
    return !this.removal && fs.existsSync(this.marker) && fs.existsSync(this.python)
      && fs.existsSync(path.join(this.directory, 'kokoro-v1.0.onnx'))
      && fs.existsSync(path.join(this.directory, 'voices-v1.0.bin'));
  }

  status(startIfInstalled: boolean): KokoroStatus {
    if (this.removal) return { state: 'uninstalling' };
    if (this.installation) {
      return {
        state: 'installing',
        progress: Math.round(this.installProgress.progress),
        stage: this.installProgress.stage,
        detail: this.installProgress.detail,
      };
    }
    if (this.failure) return { state: 'error', message: this.failure, hasFiles: fs.existsSync(this.directory) };
    if (!this.isInstalled()) return { state: fs.existsSync(this.directory) ? 'partial' : 'not_installed' };
    if (this.worker?.device && !this.worker.closed) {
      return { state: 'ready', device: this.worker.device, gpuFallback: this.worker.gpuFallback };
    }
    if (startIfInstalled) void this.getWorker().catch(() => undefined);
    return { state: this.starting ? 'starting' : 'installed' };
  }

  install(settings: KokoroInstallSettings, proxyUrl: string): Promise<KokoroStatus> {
    if (this.removal) return Promise.reject(new Error('请等待 Kokoro 卸载完成。'));
    if (!this.installation) {
      this.setInstallProgress(0, '准备安装…', undefined, true);
      this.installation = this.setup(settings, proxyUrl).finally(() => { this.installation = undefined; });
    }
    return this.installation;
  }

  uninstall(): Promise<void> {
    if (this.installation) return Promise.reject(new Error('请等待 Kokoro 安装完成。'));
    if (this.removal) return this.removal;
    this.removal = this.removeFiles().finally(() => { this.removal = undefined; });
    return this.removal;
  }

  private async removeFiles(): Promise<void> {
    const worker = this.worker;
    worker?.close();
    await this.starting?.catch(() => undefined);
    await worker?.exited;
    this.worker = undefined;
    this.failure = undefined;
    await fs.promises.rm(this.directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  }

  dispose(): void {
    this.disposed = true;
    this.installer?.kill();
    this.worker?.close();
  }

  private script(): string {
    return fs.readFileSync(path.join(__dirname, 'kokoroWorker.py'), 'utf8');
  }

  private run(command: string, args: string[], timeout: number, env = runtimeEnvironment()): Promise<string> {
    if (this.disposed) return Promise.reject(new Error('应用正在退出'));
    return new Promise((resolve, reject) => {
      this.installer = execFile(command, args, { timeout, windowsHide: true, env }, (error, stdout, stderr) => {
        this.installer = undefined;
        if (error) reject(new Error(stderr.trim() || error.message, { cause: error }));
        else resolve(stdout);
      });
    });
  }

  private runStreaming(
    command: string,
    args: string[],
    timeout: number,
    env: NodeJS.ProcessEnv,
    onLine: (line: string, stream: 'stdout' | 'stderr') => void
  ): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('应用正在退出'));
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, { windowsHide: true, env });
      this.installer = child;
      const stderrLines: string[] = [];
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, timeout);

      createInterface({ input: child.stdout }).on('line', (line) => {
        onLine(line, 'stdout');
      });
      createInterface({ input: child.stderr }).on('line', (line) => {
        if (line.trim()) {
          stderrLines.push(line.trim());
          if (stderrLines.length > 25) stderrLines.shift();
        }
        onLine(line, 'stderr');
      });

      child.on('error', (error) => {
        clearTimeout(timer);
        if (this.installer === child) this.installer = undefined;
        reject(error);
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        if (this.installer === child) this.installer = undefined;
        if (timedOut) {
          reject(new Error('安装步骤超时，请检查网络连接后重试'));
        } else if (code !== 0) {
          reject(new Error(stderrLines.join('\n') || `进程异常退出 (code ${code})`));
        } else {
          resolve();
        }
      });
    });
  }

  private async createRuntime(env: NodeJS.ProcessEnv): Promise<void> {
    this.setInstallProgress(2, '准备 Python 环境', '检测可用的 Python 版本…');
    const candidates = process.platform === 'win32'
      ? [['py', '-3.13'], ['py', '-3.12'], ['py', '-3.11'], ['python'], ['python3']]
      : [['python3.13'], ['python3.12'], ['python3.11'], ['python3'], ['python']];
    for (const [command, ...args] of candidates) {
      const version = 'import sys, venv, ensurepip; sys.exit(not (3, 11) <= sys.version_info[:2] <= (3, 13))';
      try {
        await this.run(command, [...args, '-I', '-c', version], 3_000);
      } catch {
        continue;
      }
      this.setInstallProgress(6, '准备 Python 环境', '正在创建独立虚拟环境…');
      await this.run(command, [...args, '-I', '-m', 'venv', this.runtime], 120_000);
      this.setInstallProgress(12, '准备 Python 环境', '运行环境已就绪');
      return;
    }
    try {
      await this.run('uv', ['--version'], 3_000);
    } catch {
      throw new Error('找不到可用的 Python。请安装 Python 3.11、3.12 或 3.13（含 pip 和 venv），或安装 uv，然后重试。');
    }
    this.setInstallProgress(6, '准备 Python 环境', '正在通过 uv 准备 Python 3.12…');
    await this.run('uv', ['--no-config', 'venv', '--python', '3.12', '--seed', this.runtime], 300_000, env);
    this.setInstallProgress(12, '准备 Python 环境', '运行环境已就绪');
  }

  private async gpuRuntime(): Promise<string | undefined> {
    if (process.arch !== 'x64' || !['win32', 'linux'].includes(process.platform)) return;
    const nvccCandidates = [
      path.join(CUDA_HOME, 'bin', process.platform === 'win32' ? 'nvcc.exe' : 'nvcc'),
      path.join(CUDA_HOME, 'bin', 'x64', 'nvcc.exe'),
      'nvcc',
    ];
    for (const command of nvccCandidates) {
      const version = await this.run(command, ['--version'], 3_000).catch(() => '');
      if (/release 13\./.test(version)) return 'onnxruntime-gpu==1.32.0';
      if (/release 12\./.test(version)) return 'onnxruntime-gpu==1.23.2';
    }
    const runtime = await this.run(this.python, ['-I', '-c', this.script(), 'cuda-version', this.directory], 3_000)
      .catch(() => '');
    if (runtime.trim() === '13') return 'onnxruntime-gpu==1.32.0';
    if (runtime.trim() === '12') return 'onnxruntime-gpu==1.23.2';
    const gpus = await this.run('nvidia-smi', ['-L'], 3_000).catch(() => '');
    if (gpus.includes('GPU 0:')) return 'onnxruntime-gpu==1.23.2';
  }

  private async pipInstall(
    packages: string[],
    startPct: number,
    endPct: number,
    stage: string,
    env: NodeJS.ProcessEnv
  ): Promise<void> {
    let cursor = startPct;
    const span = Math.max(1, endPct - startPct);
    const step = Math.max(1, span / Math.max(4, packages.length * 3));
    this.setInstallProgress(cursor, stage, `准备安装 ${packages[0]}`);

    await this.runStreaming(
      this.python,
      [
        '-I',
        '-u',
        '-m',
        'pip',
        'install',
        '--disable-pip-version-check',
        '--only-binary=:all:',
        '--timeout',
        '120',
        '--retries',
        '5',
        '--progress-bar=off',
        ...packages,
      ],
      900_000,
      env,
      (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        const collecting = trimmed.match(/^Collecting\s+([^\s(]+)/i);
        if (collecting) {
          cursor = Math.min(endPct - 2, cursor + step);
          this.setInstallProgress(cursor, stage, `解析依赖 ${collecting[1]}`);
          return;
        }
        const downloading = trimmed.match(/^Downloading\s+([^\s]+)(?:\s+\(([^)]+)\))?/i);
        if (downloading) {
          const pkgName = downloading[1].split('/').pop() || downloading[1];
          const size = downloading[2] ? ` (${downloading[2]})` : '';
          cursor = Math.min(endPct - 1.5, cursor + step * 1.2);
          this.setInstallProgress(cursor, stage, `下载 ${pkgName}${size}`);
          return;
        }
        if (/^Using cached/i.test(trimmed)) {
          cursor = Math.min(endPct - 1.5, cursor + step);
          this.setInstallProgress(cursor, stage, '复用本地缓存包…');
          return;
        }
        if (/^Installing collected packages/i.test(trimmed)) {
          cursor = Math.max(cursor, endPct - 1);
          this.setInstallProgress(cursor, stage, '正在解压并写入依赖…');
        }
      }
    );
    this.setInstallProgress(endPct, stage);
  }

  private async setup(settings: KokoroInstallSettings, proxyUrl: string): Promise<KokoroStatus> {
    try {
      const env = installerEnvironment(settings, proxyUrl);
      if (this.starting) await this.starting.catch(() => undefined);
      this.worker?.close();
      this.failure = undefined;
      this.setInstallProgress(1, '准备安装…', undefined, true);
      fs.rmSync(this.marker, { force: true });
      await fs.promises.rm(this.runtime, { recursive: true, force: true });
      await fs.promises.mkdir(this.directory, { recursive: true });
      await this.createRuntime(env);

      this.setInstallProgress(13, '安装推理依赖', '正在检测 GPU / CUDA 环境…');
      const gpuRuntime = await this.gpuRuntime();
      const gpuCudnn = gpuRuntime?.includes('1.32.0')
        ? 'nvidia-cudnn-cu13'
        : gpuRuntime
        ? 'nvidia-cudnn-cu12'
        : undefined;
      const cpuRuntime = 'onnxruntime==1.23.2';
      const dependencies = ['numpy>=2.0.2', 'espeakng-loader>=0.2.4', 'phonemizer>=3.4.0'];
      const gpuPackages = gpuRuntime ? [gpuRuntime, ...(gpuCudnn ? [gpuCudnn] : [])] : [cpuRuntime];
      await this.pipInstall([...gpuPackages, ...dependencies], 14, 44, '安装推理依赖', env).catch(async (error) => {
        if (!gpuRuntime) throw error;
        console.warn('[Kokoro] GPU runtime installation failed:', redactProxyCredentials(String(error)));
        this.setInstallProgress(20, '安装推理依赖', 'GPU 依赖不可用，改用 CPU 版本…', true);
        await this.pipInstall([cpuRuntime, ...dependencies], 20, 44, '安装推理依赖', env);
      });

      // The GPU distribution already supplies onnxruntime and its CPU provider.
      await this.pipInstall(['--no-deps', 'kokoro-onnx==0.6.1'], 44, 50, '安装语音组件', env);

      // Download ONNX model (~310 MB, 90% weight) + voices (~27 MB, 10% weight) -> 50%..92%
      this.setInstallProgress(50, '下载语音模型', '正在连接下载源…');
      const weights = [0.9, 0.1];
      await this.runStreaming(
        this.python,
        ['-I', '-u', '-c', this.script(), 'download', this.directory],
        900_000,
        env,
        (line, stream) => {
          if (stream !== 'stdout') return;
          try {
            const evt = JSON.parse(line) as {
              type?: string;
              file?: string;
              index?: number;
              downloaded?: number;
              total?: number;
              cached?: boolean;
            };
            if (evt.type !== 'progress' || typeof evt.index !== 'number') return;
            const base = weights.slice(0, evt.index).reduce((a, b) => a + b, 0);
            const weight = weights[evt.index] ?? 0.1;
            const ratio = evt.total && evt.total > 0 ? Math.min(1, (evt.downloaded ?? 0) / evt.total) : 0;
            const pct = 50 + (base + weight * ratio) * 42;
            const detail = evt.cached
              ? `${evt.file} · 已复用本地缓存`
              : evt.total && evt.total > 0
              ? `${evt.file} · ${KokoroTTSAdapter.formatMB(evt.downloaded ?? 0)} / ${KokoroTTSAdapter.formatMB(evt.total)}`
              : `${evt.file} · ${KokoroTTSAdapter.formatMB(evt.downloaded ?? 0)}`;
            this.setInstallProgress(pct, '下载语音模型', detail);
          } catch {
            // ignore non-JSON stdout
          }
        }
      );

      this.setInstallProgress(93, '验证语音引擎', '正在加载模型…');
      const worker = await this.getWorker();
      this.setInstallProgress(97, '验证语音引擎', '正在测试语音合成…');
      const response = await worker.request({ operation: 'synthesize', text: 'Hello.', voice: 'af_heart', speed: 1 });
      await fs.promises.writeFile(this.marker, '1');
      this.setInstallProgress(100, '安装完成');
      return { state: 'ready', device: response.device, gpuFallback: response.gpuFallback };
    } catch (error) {
      this.worker?.close();
      this.failure = redactProxyCredentials(error instanceof Error ? error.message : String(error));
      console.warn('[Kokoro] Setup failed:', this.failure);
      return { state: 'error', message: this.failure };
    }
  }

  private getWorker(): Promise<KokoroWorker> {
    if (this.disposed) return Promise.reject(new Error('应用正在退出'));
    if (this.removal) return Promise.reject(new Error('Kokoro 正在卸载。'));
    if (this.starting) return this.starting;
    if (this.worker && !this.worker.closed) return Promise.resolve(this.worker);
    const start = async (cpuOnly: boolean) => {
      if (this.disposed) throw new Error('应用正在退出');
      if (this.removal) throw new Error('Kokoro 正在卸载。');
      const worker = new KokoroWorker(this.python, this.script(), this.directory, cpuOnly);
      this.worker = worker;
      try {
        await worker.request({ operation: 'status' });
        return worker;
      } catch (error) {
        worker.close();
        throw error;
      }
    };
    this.starting = start(false).catch(() => start(true)).then((worker) => {
      this.failure = undefined;
      return worker;
    }).catch((error) => {
      this.failure = 'Kokoro 启动失败。请在语音设置中重新安装。';
      console.warn('[Kokoro] Startup failed:', error);
      throw new Error(this.failure, { cause: error });
    }).finally(() => { this.starting = undefined; });
    return this.starting;
  }

  async synthesizeToBuffer(text: string, options: TTSSynthesizeOptions): Promise<Buffer> {
    if (!text.trim()) throw new Error('TTS text cannot be empty');
    if (!this.isInstalled() || this.installation) throw new Error('请先在语音设置中安装 Kokoro');
    const worker = await this.getWorker();
    const speed = 1 + Math.max(-30, Math.min(30, options.rate || 0)) / 100;
    const { audio } = await worker.request({ operation: 'synthesize', text, voice: options.voice, speed });
    if (!audio) throw new Error('Kokoro 返回了空音频');
    return Buffer.from(audio, 'base64');
  }
}
