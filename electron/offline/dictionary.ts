import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import initSqlJs, { type Database } from 'sql.js';
import type { OfflineDownloadProgress, OfflineResourceStatus } from '../types';

interface DictionaryWord {
  lemma: string;
  phonetic: string;
  meanings: string[];
}

function splitMeanings(text: unknown): string[] {
  return String(text).replace(/\\r/g, '').split(/\\n|\r?\n/).map((meaning) => meaning.trim()).filter(Boolean);
}

export class OfflineDictionary {
  private database?: Promise<Database>;
  private installation?: Promise<void>;
  private removal?: Promise<void>;
  downloadProgress?: OfflineDownloadProgress;
  private readonly filename: string;

  constructor(directory: string) {
    this.filename = path.join(directory, 'ecdict.sqlite');
  }

  status(): OfflineResourceStatus['dictionary'] {
    if (this.removal) return 'removing';
    if (this.installation) return 'installing';
    return fs.existsSync(this.filename) ? 'ready' : 'missing';
  }

  install(): Promise<void> {
    if (this.removal) return Promise.reject(new Error('请等待离线词库卸载完成。'));
    if (this.installation) return this.installation;
    if (this.status() === 'ready') return Promise.resolve();
    fs.mkdirSync(path.dirname(this.filename), { recursive: true });
    this.installation = new Promise<void>((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'dictionaryWorker.js'), { workerData: this.filename });
      worker.on('message', (progress: OfflineDownloadProgress) => { this.downloadProgress = progress; });
      worker.on('error', reject);
      worker.on('exit', (code) => {
        if (code === 0 && fs.existsSync(this.filename)) resolve();
        else reject(new Error('离线词库安装失败，请检查网络后重试。'));
      });
      worker.unref();
    }).finally(() => {
      this.installation = undefined;
      this.downloadProgress = undefined;
    });
    return this.installation;
  }

  uninstall(): Promise<void> {
    if (this.installation) return Promise.reject(new Error('请等待离线词库安装完成。'));
    if (this.removal) return this.removal;
    this.removal = this.removeFiles().finally(() => { this.removal = undefined; });
    return this.removal;
  }

  private async removeFiles(): Promise<void> {
    const database = await this.database?.catch(() => undefined);
    database?.close();
    this.database = undefined;
    await fs.promises.rm(this.filename, { force: true });
    await fs.promises.rm(path.join(path.dirname(this.filename), 'ECDICT-LICENSE.txt'), { force: true });
  }

  private open(): Promise<Database> {
    this.database ??= Promise.all([
      fs.promises.readFile(this.filename),
      initSqlJs({ locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm') }),
    ]).then(([data, sqlite]) => new sqlite.Database(data)).catch((error) => {
      this.database = undefined;
      throw error;
    });
    return this.database;
  }

  async lookup(input: string): Promise<DictionaryWord | undefined> {
    const word = input.trim().toLowerCase().replaceAll('’', "'");
    if (!/^[a-z][a-z' -]{0,79}$/.test(word) || this.status() !== 'ready') return;
    const db = await this.open();
    const rowFor = (value: string) => {
      const statement = db.prepare(`
        SELECT lemma, phonetic, meanings FROM words
        WHERE word = COALESCE(
          (SELECT word FROM words WHERE word = ?),
          (SELECT lemma FROM forms WHERE word = ?)
        )
      `);
      try {
        statement.bind([value, value]);
        return statement.step() ? statement.getAsObject() : undefined;
      } finally {
        statement.free();
      }
    };
    const row = rowFor(word);
    if (!row) return;
    const lemma = String(row.lemma);
    const lemmaRow = lemma !== word ? rowFor(lemma) : undefined;
    const surfaceMeanings = splitMeanings(row.meanings);
    if (!lemmaRow) return { lemma, phonetic: String(row.phonetic), meanings: surfaceMeanings.slice(0, 5) };

    const redirectsToLemma = /^[a-z' -]+的(?:过去式|过去分词|现在分词|第三人称单数|复数|比较级|最高级)/i;
    const directMeanings = surfaceMeanings.filter((meaning) => !redirectsToLemma.test(meaning));
    const lemmaMeanings = splitMeanings(lemmaRow.meanings);
    if (!directMeanings.length && surfaceMeanings.some((meaning) => /过去式|分词|第三人称单数/.test(meaning))) {
      lemmaMeanings.sort((a, b) => Number(/^v[ti]?\./.test(b)) - Number(/^v[ti]?\./.test(a)));
    }
    const meanings = [...new Set([...directMeanings, ...lemmaMeanings])].slice(0, 5);
    return { lemma, phonetic: String(row.phonetic || lemmaRow.phonetic || ''), meanings };
  }
}
