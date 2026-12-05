import { ChildProcess, ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { KokoroStatus } from '../types';
import { TTSProvider, TTSSynthesizeOptions, TTSVoiceOption } from './types';

const VOICES: TTSVoiceOption[] = [
  { id: 'af_heart', label: 'Heart · 美式女声', accent: 'US', gender: 'Female' },
  { id: 'af_bella', label: 'Bella · 美式女声', accent: 'US', gender: 'Female' },
  { id: 'am_michael', label: 'Michael · 美式男声', accent: 'US', gender: 'Male' },
  { id: 'am_adam', label: 'Adam · 美式男声', accent: 'US', gender: 'Male' },
  { id: 'bf_emma', label: 'Emma · 英式女声', accent: 'UK', gender: 'Female' },
  { id: 'bm_george', label: 'George · 英式男声', accent: 'UK', gender: 'Male' },
];

const CUDA_HOME = process.env.CUDA_PATH || process.env.CUDA_HOME || '/usr/local/cuda';

function runtimeEnvironment(): NodeJS.ProcessEnv {
  if (process.platform !== 'linux') return process.env;
  const libraryPaths = ['lib64', 'lib'].map((name) => path.join(CUDA_HOME, name)).filter(fs.existsSync);
  if (libraryPaths.length === 0) return process.env;
  return {
    ...process.env,
    LD_LIBRARY_PATH: [process.env.LD_LIBRARY_PATH, ...libraryPaths].filter(Boolean).join(path.delimiter),
  };
}

interface WorkerResponse {
  id: number;
  device: 'cpu' | 'cuda';
  audio?: string;
  error?: string;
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
  closed = false;

  constructor(python: string, script: string, directory: string, cpuOnly: boolean) {
    this.child = spawn(python, ['-I', '-X', 'utf8', '-u', '-c', script, 'serve', directory,
      ...(cpuOnly ? ['--cpu'] : [])], { windowsHide: true, env: runtimeEnvironment() });
    this.child.stderr.on('data', (data: Buffer) => console.warn('[Kokoro]', data.toString().trim()));
    this.child.on('error', (error) => this.close(error));
    this.child.on('exit', () => this.close());
    this.child.stdin.on('error', (error) => this.close(error));
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      try {
        const response = JSON.parse(line) as WorkerResponse;
        this.device = response.device;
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
  private worker?: KokoroWorker;
  private starting?: Promise<KokoroWorker>;
  private failure?: string;
  private disposed = false;

  constructor(private readonly directory: string) {
    this.runtime = path.join(directory, 'runtime');
    this.python = path.join(this.runtime, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    this.marker = path.join(directory, 'installed-v1');
  }

  listVoices(): TTSVoiceOption[] {
    return VOICES;
  }

  isInstalled(): boolean {
    return fs.existsSync(this.marker) && fs.existsSync(this.python)
      && fs.existsSync(path.join(this.directory, 'kokoro-v1.0.onnx'))
      && fs.existsSync(path.join(this.directory, 'voices-v1.0.bin'));
  }

  status(startIfInstalled: boolean): KokoroStatus {
    if (this.installation) return { state: 'installing' };
    if (this.failure) return { state: 'error', message: this.failure };
    if (!this.isInstalled()) return { state: 'not_installed' };
    if (this.worker?.device && !this.worker.closed) return { state: 'ready', device: this.worker.device };
    if (startIfInstalled) void this.getWorker().catch(() => undefined);
    return { state: this.starting ? 'starting' : 'installed' };
  }

  install(): Promise<KokoroStatus> {
    if (!this.installation) {
      this.installation = this.setup().finally(() => { this.installation = undefined; });
    }
    return this.installation;
  }

  dispose(): void {
    this.disposed = true;
    this.installer?.kill();
    this.worker?.close();
  }

  private script(): string {
    return fs.readFileSync(path.join(__dirname, 'kokoroWorker.py'), 'utf8');
  }

  private run(command: string, args: string[], timeout: number): Promise<string> {
    if (this.disposed) return Promise.reject(new Error('应用正在退出'));
    return new Promise((resolve, reject) => {
      this.installer = execFile(command, args, { timeout, windowsHide: true, env: runtimeEnvironment() }, (error, stdout, stderr) => {
        this.installer = undefined;
        if (error) reject(new Error(stderr.trim() || error.message, { cause: error }));
        else resolve(stdout);
      });
    });
  }

  private async createRuntime(): Promise<void> {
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
      await this.run(command, [...args, '-I', '-m', 'venv', this.runtime], 120_000);
      return;
    }
    try {
      await this.run('uv', ['--version'], 3_000);
    } catch {
      throw new Error('找不到可用的 Python。请安装 Python 3.11、3.12 或 3.13（含 pip 和 venv），或安装 uv，然后重试。');
    }
    await this.run('uv', ['venv', '--python', '3.12', '--seed', this.runtime], 300_000);
  }

  private async gpuRuntime(): Promise<string | undefined> {
    if (process.arch !== 'x64' || !['win32', 'linux'].includes(process.platform)) return;
    const nvcc = path.join(CUDA_HOME, 'bin', process.platform === 'win32' ? 'nvcc.exe' : 'nvcc');
    for (const command of [nvcc, 'nvcc']) {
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

  private async setup(): Promise<KokoroStatus> {
    if (this.starting) await this.starting.catch(() => undefined);
    this.worker?.close();
    this.failure = undefined;
    try {
      fs.rmSync(this.marker, { force: true });
      await fs.promises.rm(this.runtime, { recursive: true, force: true });
      await fs.promises.mkdir(this.directory, { recursive: true });
      await this.createRuntime();
      const pip = (packages: string[]) => this.run(this.python, ['-I', '-m', 'pip', 'install',
        '--disable-pip-version-check', '--only-binary=:all:', ...packages], 900_000);
      const gpuRuntime = await this.gpuRuntime();
      const cpuRuntime = 'onnxruntime==1.23.2';
      const dependencies = ['numpy>=2.0.2', 'espeakng-loader>=0.2.4', 'phonemizer>=3.4.0'];
      await pip([gpuRuntime ?? cpuRuntime, ...dependencies]).catch(async (error) => {
        if (!gpuRuntime) throw error;
        console.warn('[Kokoro] GPU runtime installation failed:', error);
        await pip([cpuRuntime, ...dependencies]);
      });
      // The GPU distribution already supplies onnxruntime and its CPU provider.
      await pip(['--no-deps', 'kokoro-onnx==0.6.1']);
      await this.run(this.python, ['-I', '-c', this.script(), 'download', this.directory], 900_000);
      const worker = await this.getWorker();
      const response = await worker.request({ operation: 'synthesize', text: 'Hello.', voice: 'af_heart', speed: 1 });
      await fs.promises.writeFile(this.marker, '1');
      return { state: 'ready', device: response.device };
    } catch (error) {
      this.worker?.close();
      this.failure = error instanceof Error ? error.message : String(error);
      console.warn('[Kokoro] Setup failed:', error);
      return { state: 'error', message: this.failure };
    }
  }

  private getWorker(): Promise<KokoroWorker> {
    if (this.disposed) return Promise.reject(new Error('应用正在退出'));
    if (this.starting) return this.starting;
    if (this.worker && !this.worker.closed) return Promise.resolve(this.worker);
    const start = async (cpuOnly: boolean) => {
      if (this.disposed) throw new Error('应用正在退出');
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
