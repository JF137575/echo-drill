import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline as pipeStream } from 'node:stream/promises';
import type { TranslationPipeline } from '@huggingface/transformers';
import type { OfflineDownloadProgress, OfflineResourceStatus } from '../types';

const model = 'Xenova/opus-mt-en-zh';
const revision = '046f55aec303cdee3e0318604406d4df20f1e8ea';
const files = [
  ['config.json', 1503, '4727d1229a04f95bf6f39abf949d8080615433d99d6ebd85f81c09edd247d5fa'],
  ['generation_config.json', 293, 'b743baabb7da4c1a2f19fe558bd6b4c0c7c3b0762fcb5ca7a48fe5a2c2219803'],
  ['tokenizer.json', 6380952, 'd0c7da27056e8f42adce9e76d8e792e5daa64e15f5acd2e7aabf0121877dd4c1'],
  ['tokenizer_config.json', 282, 'a914596e6bff113a8428d4793b586da87cd0b95697a0e72aba90cc1d95858481'],
  ['onnx/encoder_model_quantized.onnx', 52899742, 'd3b7912bf6a9bd27e4c074c2df91d4ff3d5b4bc5f7f6c8d7cc9c805c98fbafee'],
  ['onnx/decoder_model_merged_quantized.onnx', 60212804, '023be4f841f4c47cd65fffcbaa81c0d99d7f7e0138f7ba0e03fa220a4e688aff'],
] as const;
const modelBytes = files.reduce((total, [, size]) => total + size, 0);

export class OfflineTranslation {
  private readonly modelDirectory: string;
  private installation?: Promise<void>;
  private removal?: Promise<void>;
  private readonly activeTranslations = new Set<Promise<string>>();
  downloadProgress?: OfflineDownloadProgress;
  private translator?: Promise<TranslationPipeline>;

  constructor(private readonly directory: string) {
    this.modelDirectory = path.join(directory, model);
  }

  status(): OfflineResourceStatus['translation'] {
    if (this.removal) return 'removing';
    if (this.installation) return 'installing';
    const ready = files.every(([file, size]) => fs.statSync(path.join(this.modelDirectory, file), { throwIfNoEntry: false })?.size === size);
    if (ready) return 'ready';
    return fs.existsSync(this.modelDirectory) ? 'partial' : 'missing';
  }

  install(): Promise<void> {
    if (this.removal) return Promise.reject(new Error('请等待离线翻译模型卸载完成。'));
    if (this.installation) return this.installation;
    if (this.status() === 'ready') return Promise.resolve();
    this.installation = this.download().finally(() => {
      this.installation = undefined;
      this.downloadProgress = undefined;
    });
    return this.installation;
  }

  uninstall(): Promise<void> {
    if (this.installation) return Promise.reject(new Error('请等待离线翻译模型安装完成。'));
    if (this.removal) return this.removal;
    this.removal = this.removeFiles().finally(() => { this.removal = undefined; });
    return this.removal;
  }

  private async removeFiles(): Promise<void> {
    await Promise.allSettled(this.activeTranslations);
    const translator = await this.translator?.catch(() => undefined);
    this.translator = undefined;
    await translator?.dispose();
    await fs.promises.rm(this.modelDirectory, { recursive: true, force: true });
  }

  private async download(): Promise<void> {
    let completed = 0;
    const report = (downloaded: number) => {
      this.downloadProgress = {
        downloaded, total: modelBytes, phase: downloaded === modelBytes ? 'preparing' : 'downloading',
      };
    };
    report(0);
    for (const [file, size, sha256] of files) {
      const destination = path.join(this.modelDirectory, file);
      if (fs.statSync(destination, { throwIfNoEntry: false })?.size === size) {
        const existing = await fs.promises.readFile(destination);
        if (createHash('sha256').update(existing).digest('hex') === sha256) {
          completed += size;
          report(completed);
          continue;
        }
      }

      const temporary = `${destination}.${process.pid}.tmp`;
      await fs.promises.mkdir(path.dirname(destination), { recursive: true });
      try {
        const response = await fetch(`https://huggingface.co/${model}/resolve/${revision}/${file}`, {
          signal: AbortSignal.timeout(300_000),
        });
        if (!response.ok || !response.body) throw new Error(`下载模型文件失败（HTTP ${response.status}）。`);
        const hash = createHash('sha256');
        let bytes = 0;
        const verify = new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            bytes += chunk.length;
            if (bytes > size) return callback(new Error('模型文件尺寸不匹配。'));
            hash.update(chunk);
            report(completed + bytes);
            callback(null, chunk);
          },
        });
        await pipeStream(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), verify, fs.createWriteStream(temporary));
        if (bytes !== size || hash.digest('hex') !== sha256) throw new Error('模型文件校验失败，请重试。');
        await fs.promises.rename(temporary, destination);
        completed += size;
      } finally {
        await fs.promises.rm(temporary, { force: true });
      }
    }
  }

  private async load(): Promise<TranslationPipeline> {
    const { env, pipeline } = await import('@huggingface/transformers');
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
    env.localModelPath = this.directory;
    return pipeline('translation', model, {
      device: 'cpu',
      dtype: 'q8',
      local_files_only: true,
      session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 },
    });
  }

  async translate(sentence: string): Promise<string> {
    if (this.status() !== 'ready') throw new Error('请先在「实验性功能」中下载离线翻译模型。');
    const pending = this.runTranslation(sentence);
    this.activeTranslations.add(pending);
    try {
      return await pending;
    } finally {
      this.activeTranslations.delete(pending);
    }
  }

  private async runTranslation(sentence: string): Promise<string> {
    this.translator ??= this.load().catch((error) => {
      this.translator = undefined;
      throw error;
    });
    const translate = await this.translator;
    const [result] = await translate(`>>cmn_Hans<< ${sentence}`);
    const text = Array.isArray(result) ? undefined : result?.translation_text?.trim();
    if (!text) throw new Error('模型未返回译文。');
    return text;
  }
}
