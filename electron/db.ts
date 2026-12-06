import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import initSqlJs, { Database } from 'sql.js';
import { CorpusSentence, SemanticUnit, SubmitResultPayload, UnitType, WeaknessItem } from './types';

const STREAK_GAINS = [10, 15, 25, 35];
const MISS_PENALTY = 20;

export function calcAccuracyGain(nextStreak: number): number {
  const idx = Math.max(0, Math.min(nextStreak - 1, STREAK_GAINS.length - 1));
  return STREAK_GAINS[idx];
}

export class LocalDatabase {
  private db!: Database;
  private dbPath: string;
  private initialized = false;

  constructor() {
    const userDir = app.getPath('userData');
    fs.mkdirSync(userDir, { recursive: true });
    this.dbPath = path.join(userDir, 'echo-drill.sqlite');
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
    const SQL = await initSqlJs({
      locateFile: () => wasmPath,
    });

    if (fs.existsSync(this.dbPath)) {
      const fileBuffer = fs.readFileSync(this.dbPath);
      this.db = new SQL.Database(fileBuffer);
    } else {
      this.db = new SQL.Database();
    }

    this.db.run(`
      CREATE TABLE IF NOT EXISTS weakness_bank (
        normalized TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        unit_type TEXT NOT NULL,
        accuracy INTEGER NOT NULL DEFAULT 0,
        consecutive_correct INTEGER NOT NULL DEFAULT 0,
        total_seen INTEGER NOT NULL DEFAULT 0,
        total_missed INTEGER NOT NULL DEFAULT 0,
        last_practiced_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS corpus_memory (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        units_json TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_weakness_accuracy ON weakness_bank(accuracy);
      CREATE INDEX IF NOT EXISTS idx_corpus_created ON corpus_memory(created_at DESC);

      CREATE TABLE IF NOT EXISTS reading_context_cache (
        cache_key TEXT PRIMARY KEY,
        meaning TEXT NOT NULL,
        saved_at INTEGER NOT NULL
      );
    `);

    this.persist();
    this.initialized = true;
  }

  private persist(): void {
    const data = this.db.export();
    const tmpPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.dbPath);
  }

  getReadingContext(key: string): string | undefined {
    const statement = this.db.prepare('SELECT meaning FROM reading_context_cache WHERE cache_key = ?');
    try {
      statement.bind([key]);
      return statement.step() ? String(statement.getAsObject().meaning) : undefined;
    } finally {
      statement.free();
    }
  }

  saveReadingContext(key: string, meaning: string): void {
    this.db.run('INSERT OR REPLACE INTO reading_context_cache VALUES (?, ?, ?)', [key, meaning, Date.now()]);
    this.db.run(`DELETE FROM reading_context_cache WHERE cache_key IN (
      SELECT cache_key FROM reading_context_cache ORDER BY saved_at DESC LIMIT -1 OFFSET 1000
    )`);
    this.persist();
  }

  listWeaknesses(): WeaknessItem[] {
    const stmt = this.db.prepare(
      `SELECT text, normalized, unit_type, accuracy, consecutive_correct, total_seen, total_missed, last_practiced_at
       FROM weakness_bank
       ORDER BY accuracy ASC, total_missed DESC, last_practiced_at DESC`
    );
    const rows: WeaknessItem[] = [];
    while (stmt.step()) {
      const r = stmt.getAsObject() as any;
      rows.push({
        text: String(r.text),
        normalized: String(r.normalized),
        unit_type: (r.unit_type === 'phrase' ? 'phrase' : 'word') as UnitType,
        accuracy: Number(r.accuracy),
        consecutive_correct: Number(r.consecutive_correct),
        total_seen: Number(r.total_seen),
        total_missed: Number(r.total_missed),
        last_practiced_at: String(r.last_practiced_at),
      });
    }
    stmt.free();
    return rows;
  }

  getWeakness(normalized: string): WeaknessItem | null {
    const stmt = this.db.prepare(
      `SELECT text, normalized, unit_type, accuracy, consecutive_correct, total_seen, total_missed, last_practiced_at
       FROM weakness_bank WHERE normalized = ?`
    );
    stmt.bind([normalized]);
    let item: WeaknessItem | null = null;
    if (stmt.step()) {
      const r = stmt.getAsObject() as any;
      item = {
        text: String(r.text),
        normalized: String(r.normalized),
        unit_type: (r.unit_type === 'phrase' ? 'phrase' : 'word') as UnitType,
        accuracy: Number(r.accuracy),
        consecutive_correct: Number(r.consecutive_correct),
        total_seen: Number(r.total_seen),
        total_missed: Number(r.total_missed),
        last_practiced_at: String(r.last_practiced_at),
      };
    }
    stmt.free();
    return item;
  }

  deleteWeakness(normalized: string): void {
    this.db.run(`DELETE FROM weakness_bank WHERE normalized = ?`, [normalized]);
    this.persist();
  }

  listCorpus(limit = 100): CorpusSentence[] {
    const stmt = this.db.prepare(
      `SELECT id, text, units_json, source, created_at
       FROM corpus_memory
       ORDER BY created_at DESC
       LIMIT ?`
    );
    stmt.bind([limit]);
    const rows: CorpusSentence[] = [];
    while (stmt.step()) {
      const r = stmt.getAsObject() as any;
      let units: SemanticUnit[] = [];
      try {
        units = JSON.parse(String(r.units_json));
      } catch {
        units = [];
      }
      rows.push({
        id: String(r.id),
        text: String(r.text),
        units,
        source: r.source === 'synthesis_mode' ? 'synthesis_mode' : 'reading_mode',
        created_at: String(r.created_at),
      });
    }
    stmt.free();
    return rows;
  }

  deleteCorpus(id: string): void {
    this.db.run(`DELETE FROM corpus_memory WHERE id = ?`, [id]);
    this.persist();
  }

  saveCorpusSentence(
    text: string,
    units: SemanticUnit[],
    source: 'reading_mode' | 'synthesis_mode'
  ): CorpusSentence {
    const id = `sent_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    this.db.run(
      `INSERT INTO corpus_memory (id, text, units_json, source, created_at) VALUES (?, ?, ?, ?, ?)`,
      [id, text, JSON.stringify(units), source, now]
    );
    this.persist();
    return { id, text, units, source, created_at: now };
  }

  recordPracticeResult(payload: SubmitResultPayload): {
    updatedWeaknesses: WeaknessItem[];
  } {
    const now = new Date().toISOString();
    const selectedSet = new Set(
      payload.selectedUnitKeys.map((k) => k.trim().toLowerCase()).filter(Boolean)
    );
    const metaMap = new Map<string, { text: string; normalized: string; unit_type: UnitType }>();
    for (const m of payload.selectedUnitsMeta) {
      const norm = m.normalized.trim().toLowerCase();
      if (norm) metaMap.set(norm, { ...m, normalized: norm });
    }

    const updated: WeaknessItem[] = [];

    // 1. Handle missed / selected items (both reading and synthesis modes)
    for (const norm of selectedSet) {
      const meta = metaMap.get(norm);
      const existing = this.getWeakness(norm);
      if (existing) {
        const nextAcc = Math.max(0, existing.accuracy - MISS_PENALTY);
        const nextItem: WeaknessItem = {
          ...existing,
          accuracy: nextAcc,
          consecutive_correct: 0,
          total_seen: existing.total_seen + 1,
          total_missed: existing.total_missed + 1,
          last_practiced_at: now,
        };
        this.upsertWeakness(nextItem);
        updated.push(nextItem);
      } else {
        const newItem: WeaknessItem = {
          text: meta?.text || norm,
          normalized: norm,
          unit_type: meta?.unit_type || (norm.includes(' ') ? 'phrase' : 'word'),
          accuracy: 0,
          consecutive_correct: 0,
          total_seen: 1,
          total_missed: 1,
          last_practiced_at: now,
        };
        this.upsertWeakness(newItem);
        updated.push(newItem);
      }
    }

    // 2. In synthesis mode, target items that were NOT selected count as PASSED (streak acceleration)
    if (payload.mode === 'synthesis' && payload.targetNormalizedList?.length) {
      for (const rawTarget of payload.targetNormalizedList) {
        const norm = rawTarget.trim().toLowerCase();
        if (!norm || selectedSet.has(norm)) continue;
        const existing = this.getWeakness(norm);
        if (!existing) continue;
        const nextStreak = existing.consecutive_correct + 1;
        const gain = calcAccuracyGain(nextStreak);
        const nextAcc = Math.min(100, existing.accuracy + gain);
        const nextItem: WeaknessItem = {
          ...existing,
          accuracy: nextAcc,
          consecutive_correct: nextStreak,
          total_seen: existing.total_seen + 1,
          last_practiced_at: now,
        };
        this.upsertWeakness(nextItem);
        updated.push(nextItem);
      }
    }

    // 3. In reading mode, archive full sentence to CorpusMemory
    if (payload.mode === 'reading') {
      this.saveCorpusSentence(payload.sentenceText, payload.units, 'reading_mode');
    }

    this.persist();
    return { updatedWeaknesses: updated };
  }

  private upsertWeakness(item: WeaknessItem): void {
    this.db.run(
      `INSERT INTO weakness_bank
        (normalized, text, unit_type, accuracy, consecutive_correct, total_seen, total_missed, last_practiced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(normalized) DO UPDATE SET
        text = excluded.text,
        unit_type = excluded.unit_type,
        accuracy = excluded.accuracy,
        consecutive_correct = excluded.consecutive_correct,
        total_seen = excluded.total_seen,
        total_missed = excluded.total_missed,
        last_practiced_at = excluded.last_practiced_at`,
      [
        item.normalized,
        item.text,
        item.unit_type,
        item.accuracy,
        item.consecutive_correct,
        item.total_seen,
        item.total_missed,
        item.last_practiced_at,
      ]
    );
  }
}
