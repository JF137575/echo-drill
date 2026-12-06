import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { Readable } from 'node:stream';
import { parentPort, workerData } from 'node:worker_threads';
import { parse } from 'csv-parse';
import initSqlJs from 'sql.js';
import type { OfflineDownloadProgress } from '../types';

const source = 'https://raw.githubusercontent.com/skywind3000/ECDICT/39cfb9672c0906b63569e0453c2e6abfb9ab182a';
const csvHash = 'd1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc';
const csvBytes = 66009548;

interface Entry {
  word: string;
  phonetic: string;
  translation: string;
  exchange: string;
}

async function install(filename: string): Promise<void> {
  let downloaded = 0;
  let lastReport = 0;
  const report = (phase: OfflineDownloadProgress['phase']) => {
    parentPort?.postMessage({ downloaded, total: csvBytes, phase } satisfies OfflineDownloadProgress);
  };
  report('downloading');
  const temporary = `${filename}.${process.pid}.tmp`;
  const signal = AbortSignal.timeout(300_000);
  const [csv, license, sqlite] = await Promise.all([
    fetch(`${source}/ecdict.csv`, { signal }),
    fetch(`${source}/LICENSE`, { signal }),
    initSqlJs({ locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm') }),
  ]);
  if (!csv.ok || !csv.body || !license.ok) throw new Error('ECDICT 下载失败，请稍后重试。');
  const licenseText = await license.text();
  const db = new sqlite.Database();
  db.run(`
    CREATE TABLE words (word TEXT PRIMARY KEY, phonetic TEXT NOT NULL, meanings TEXT NOT NULL, lemma TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE forms (word TEXT PRIMARY KEY, lemma TEXT NOT NULL) WITHOUT ROWID;
    BEGIN;
  `);
  const addWord = db.prepare('INSERT OR IGNORE INTO words VALUES (?, ?, ?, ?)');
  const addForm = db.prepare('INSERT OR IGNORE INTO forms VALUES (?, ?)');
  const records = parse({ columns: true, bom: true, relax_column_count: true, max_record_size: 32000 });
  const input = Readable.fromWeb(csv.body as Parameters<typeof Readable.fromWeb>[0]);
  const hash = createHash('sha256');
  input.on('data', (chunk: Buffer) => {
    hash.update(chunk);
    downloaded += chunk.length;
    if (downloaded > csvBytes) input.destroy(new Error('ECDICT 词库大小不匹配。'));
    if (Date.now() - lastReport >= 150) {
      lastReport = Date.now();
      report('downloading');
    }
  });
  input.once('end', () => report('preparing'));
  input.on('error', (err) => records.destroy(err));
  input.pipe(records);
  let count = 0;
  try {
    for await (const row of records as AsyncIterable<Entry>) {
      const word = row.word?.trim().toLowerCase();
      const meanings = row.translation?.trim();
      if (!word || !meanings || word.length > 80) continue;
      const forms = (row.exchange || '').split('/');
      const lemma = forms.find((form) => form.startsWith('0:'))?.slice(2).trim().toLowerCase() || word;
      addWord.run([word, row.phonetic || '', meanings, lemma]);
      if (lemma === word) {
        for (const form of forms) {
          if (!/^[pdi3rts]:/.test(form)) continue;
          const variant = form.slice(2).trim().toLowerCase();
          if (variant && variant !== word) addForm.run([variant, word]);
        }
      }
      count++;
    }
    if (count < 100000 || downloaded !== csvBytes || hash.digest('hex') !== csvHash) {
      throw new Error('ECDICT 词库校验失败，请重试。');
    }
    db.run('COMMIT');
    fs.writeFileSync(path.join(path.dirname(filename), 'ECDICT-LICENSE.txt'), licenseText);
    fs.writeFileSync(temporary, db.export());
    fs.renameSync(temporary, filename);
  } finally {
    input.destroy();
    addWord.free();
    addForm.free();
    db.close();
    fs.rmSync(temporary, { force: true });
  }
}

void install(workerData as string).catch((error: Error) => {
  process.stderr.write(`[Offline dictionary] ${error.message}\n`);
  process.exitCode = 1;
});
