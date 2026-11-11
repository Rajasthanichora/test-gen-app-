// Single MCQ mechanism shared by Electrician and every subject.
// The namespace (ns) picks the storage — the logic is identical for all banks:
//   ns === 'electrician' → electrician_mcq.db + examforge_mcq_data / examforge_mcq_tags, tag ids "ecq_<rowId>"
//   otherwise            → subject_<ns>.db     + examforge_subject_<ns>_mcq_data / _mcq_tags, tag ids "sub_<rowId>"
// electrician-db.ts and subject-db.ts are thin wrappers over this file.

import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { FlagColor, normalizeFlag, isSettableFlag } from './utils';

export interface MCQRow {
  id: number;
  question: string;
  a_hindi: string;
  b_hindi: string;
  c_hindi: string;
  d_hindi: string;
  answer: string;
  e_hindi: string;
  explanation: string;
  question_en: string;
  a_eng: string;
  b_eng: string;
  c_eng: string;
  d_eng: string;
  e_engl: string;
  answer_en: string;
  explaination_en: string;
  index: string;
  flag: FlagColor;
  n8n_id: number;
  created_at: string;
  updated_at: string;
}

const IS_NATIVE = Platform.OS === 'android' || Platform.OS === 'ios';

const isElectrician = (ns: string) => ns === 'electrician';
const dbFileName = (ns: string) => isElectrician(ns) ? 'electrician_mcq.db' : `subject_${ns}.db`;
const storageKey = (ns: string) => isElectrician(ns) ? 'examforge_mcq_data' : `examforge_subject_${ns}_mcq_data`;
const tagsStorageKey = (ns: string) => isElectrician(ns) ? 'examforge_mcq_tags' : `examforge_subject_${ns}_mcq_tags`;
const tagId = (ns: string, rowId: number) => isElectrician(ns) ? `ecq_${rowId}` : `sub_${rowId}`;
const rowIdFromTagId = (ns: string, tagIdStr: string) =>
  parseInt(tagIdStr.replace(isElectrician(ns) ? /^ecq_/ : /^sub_/, ''), 10);

// ─── Memory cache for web fallback ───
const memoryCaches: Record<string, MCQRow[]> = {};

async function loadCache(ns: string): Promise<MCQRow[]> {
  if (memoryCaches[ns]) return memoryCaches[ns];
  try {
    const json = await AsyncStorage.getItem(storageKey(ns));
    memoryCaches[ns] = json ? JSON.parse(json) : [];
  } catch {
    memoryCaches[ns] = [];
  }
  return memoryCaches[ns];
}

async function saveCache(ns: string, rows: MCQRow[]): Promise<void> {
  memoryCaches[ns] = rows;
  await AsyncStorage.setItem(storageKey(ns), JSON.stringify(rows));
}

function normalizeRow(row: any, idx: number): MCQRow {
  return {
    id: row.id || row.n8n_id || idx + 1,
    question: String(row.question || ''),
    a_hindi: String(row.a_hindi || ''),
    b_hindi: String(row.b_hindi || ''),
    c_hindi: String(row.c_hindi || ''),
    d_hindi: String(row.d_hindi || ''),
    answer: String(row.answer || ''),
    e_hindi: String(row.e_hindi || ''),
    explanation: String(row.explanation || ''),
    question_en: String(row.question_en || ''),
    a_eng: String(row.a_eng || ''),
    b_eng: String(row.b_eng || ''),
    c_eng: String(row.c_eng || ''),
    d_eng: String(row.d_eng || ''),
    e_engl: String(row.e_engl || ''),
    answer_en: String(row.answer_en || ''),
    explaination_en: String(row.explaination_en || ''),
    index: String(row.index || ''),
    flag: normalizeFlag(row.flag),
    n8n_id: row.id || row.n8n_id || null,
    created_at: String(row.createdAt || new Date().toISOString()),
    updated_at: String(row.updatedAt || new Date().toISOString()),
  };
}

// ─── Native: lazy-loaded SQLite (one handle per namespace) ───
const nativeDbs: Record<string, any> = {};
const nativeDbReady: Record<string, boolean> = {};

async function getNativeDb(ns: string) {
  if (!IS_NATIVE || nativeDbs[ns] === null) return null;
  if (nativeDbs[ns] && nativeDbReady[ns]) return nativeDbs[ns];
  try {
    const SQLite = require('expo-sqlite');
    const db = await SQLite.openDatabaseAsync(dbFileName(ns));
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS mcq_questions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        question TEXT NOT NULL DEFAULT '',
        a_hindi TEXT NOT NULL DEFAULT '',
        b_hindi TEXT NOT NULL DEFAULT '',
        c_hindi TEXT NOT NULL DEFAULT '',
        d_hindi TEXT NOT NULL DEFAULT '',
        answer TEXT NOT NULL DEFAULT '',
        e_hindi TEXT NOT NULL DEFAULT '',
        explanation TEXT NOT NULL DEFAULT '',
        question_en TEXT NOT NULL DEFAULT '',
        a_eng TEXT NOT NULL DEFAULT '',
        b_eng TEXT NOT NULL DEFAULT '',
        c_eng TEXT NOT NULL DEFAULT '',
        d_eng TEXT NOT NULL DEFAULT '',
        e_engl TEXT NOT NULL DEFAULT '',
        answer_en TEXT NOT NULL DEFAULT '',
        explaination_en TEXT NOT NULL DEFAULT '',
        "index" TEXT NOT NULL DEFAULT '',
        flag TEXT NOT NULL DEFAULT 'gray',
        n8n_id INTEGER,
        created_at TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT ''
      );
    `);
    // CREATE TABLE IF NOT EXISTS skips existing DBs — add the column to banks made before flags
    try { await db.execAsync(`ALTER TABLE mcq_questions ADD COLUMN flag TEXT NOT NULL DEFAULT 'gray'`); } catch {}
    nativeDbs[ns] = db;
    nativeDbReady[ns] = true;
    return db;
  } catch (e) {
    console.warn(`[mcq-db] SQLite init failed for ${ns}:`, e);
    nativeDbs[ns] = null; // remember the failure — don't retry a broken native module every call
    return null;
  }
}

async function getNativeTagsDb(ns: string) {
  const db = await getNativeDb(ns);
  if (!db) return null;
  try {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS mcq_tags (
        question_id TEXT PRIMARY KEY,
        tags TEXT NOT NULL DEFAULT ''
      );
    `);
  } catch {}
  return db;
}

// Exact tag-segment SQL — 'edit' must NOT match 'preedit' (bare LIKE '%edit%' did).
function tagMatchParams(tag: string): string[] {
  return [tag, `${tag},%`, `%,${tag}`, `%,${tag},%`];
}
const TAG_MATCH_SQL =
  'tags = ? OR tags LIKE ? OR tags LIKE ? OR tags LIKE ?';

// ─── Public API (every function takes ns first) ───

export async function insertRows(ns: string, rows: any[]): Promise<number> {
  const db = await getNativeDb(ns);
  if (db) {
    let inserted = 0;
    await db.withExclusiveTransactionAsync(async (txn: any) => {
      for (const row of rows) {
        try {
          await txn.runAsync(
            `INSERT INTO mcq_questions (
              question, a_hindi, b_hindi, c_hindi, d_hindi, answer, e_hindi, explanation,
              question_en, a_eng, b_eng, c_eng, d_eng, e_engl, answer_en, explaination_en,
              "index", flag, n8n_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              String(row.question || ''), String(row.a_hindi || ''), String(row.b_hindi || ''),
              String(row.c_hindi || ''), String(row.d_hindi || ''), String(row.answer || ''),
              String(row.e_hindi || ''), String(row.explanation || ''), String(row.question_en || ''),
              String(row.a_eng || ''), String(row.b_eng || ''), String(row.c_eng || ''),
              String(row.d_eng || ''), String(row.e_engl || ''), String(row.answer_en || ''),
              String(row.explaination_en || ''), String(row.index || ''),
              normalizeFlag(row.flag),
              row.id || row.n8n_id || null,
              String(row.createdAt || new Date().toISOString()),
              String(row.updatedAt || new Date().toISOString()),
            ]
          );
          inserted++;
        } catch {}
      }
    });
    return inserted;
  }
  const existing = await loadCache(ns);
  const normalized = rows.map((r, i) => normalizeRow(r, existing.length + i));
  await saveCache(ns, [...existing, ...normalized]);
  return normalized.length;
}

export async function getCount(ns: string): Promise<number> {
  const db = await getNativeDb(ns);
  if (db) {
    const r = await db.getFirstAsync('SELECT COUNT(*) as cnt FROM mcq_questions');
    return r?.cnt ?? 0;
  }
  const cache = await loadCache(ns);
  return cache.length;
}

export async function getRows(ns: string, offset: number, limit: number): Promise<MCQRow[]> {
  const db = await getNativeDb(ns);
  if (db) {
    return await db.getAllAsync(
      'SELECT * FROM mcq_questions ORDER BY id ASC LIMIT ? OFFSET ?', [limit, offset]
    );
  }
  const cache = await loadCache(ns);
  return cache.slice(offset, offset + limit);
}

export async function getById(ns: string, id: number): Promise<MCQRow | null> {
  const db = await getNativeDb(ns);
  if (db) {
    return await db.getFirstAsync('SELECT * FROM mcq_questions WHERE id = ?', [id]);
  }
  const cache = await loadCache(ns);
  return cache.find(r => r.id === id) || null;
}

export async function getByIndex(ns: string, indexName: string): Promise<MCQRow[]> {
  const db = await getNativeDb(ns);
  if (db) {
    return await db.getAllAsync(
      'SELECT * FROM mcq_questions WHERE "index" = ? ORDER BY id ASC', [indexName]
    );
  }
  const cache = await loadCache(ns);
  return cache.filter(r => r.index === indexName);
}

export async function search(ns: string, query: string): Promise<MCQRow[]> {
  const db = await getNativeDb(ns);
  if (db) {
    const like = `%${query}%`;
    return await db.getAllAsync(
      `SELECT * FROM mcq_questions WHERE question LIKE ? OR question_en LIKE ? OR answer LIKE ? OR answer_en LIKE ? ORDER BY id ASC LIMIT 200`,
      [like, like, like, like]
    );
  }
  const cache = await loadCache(ns);
  const q = query.toLowerCase();
  return cache.filter(r =>
    r.question.toLowerCase().includes(q) ||
    r.question_en.toLowerCase().includes(q) ||
    r.answer.toLowerCase().includes(q) ||
    r.answer_en.toLowerCase().includes(q)
  ).slice(0, 200);
}

export async function clearTable(ns: string): Promise<void> {
  const db = await getNativeDb(ns);
  if (db) {
    await db.execAsync('DELETE FROM mcq_questions');
    // Orphan tag rows would point at deleted questions — clean them too
    await getNativeTagsDb(ns);
    await db.execAsync('DELETE FROM mcq_tags');
    return;
  }
  memoryCaches[ns] = [];
  await AsyncStorage.removeItem(storageKey(ns));
  await AsyncStorage.removeItem(tagsStorageKey(ns));
}

export async function getDistinctIndexes(ns: string): Promise<string[]> {
  const db = await getNativeDb(ns);
  if (db) {
    const rows = await db.getAllAsync(
      'SELECT DISTINCT "index" FROM mcq_questions WHERE "index" != "" ORDER BY "index" ASC'
    );
    return rows.map((r: any) => r.index);
  }
  const cache = await loadCache(ns);
  const set = new Set(cache.map(r => r.index).filter(Boolean));
  return Array.from(set).sort();
}

export async function getTopicCounts(ns: string): Promise<{ name: string; count: number }[]> {
  const db = await getNativeDb(ns);
  if (db) {
    return await db.getAllAsync(
      'SELECT "index" as name, COUNT(*) as count FROM mcq_questions WHERE "index" != "" GROUP BY "index" ORDER BY "index" ASC'
    );
  }
  const cache = await loadCache(ns);
  const map = new Map<string, number>();
  for (const r of cache) {
    if (r.index) map.set(r.index, (map.get(r.index) || 0) + 1);
  }
  return Array.from(map.entries()).map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function dropTable(ns: string): Promise<void> {
  const db = await getNativeDb(ns);
  if (db) {
    await db.execAsync('DROP TABLE IF EXISTS mcq_tags');
    await db.execAsync('DROP TABLE IF EXISTS mcq_questions');
    delete nativeDbs[ns];
    delete nativeDbReady[ns];
    return;
  }
  memoryCaches[ns] = [];
  await AsyncStorage.removeItem(storageKey(ns));
  await AsyncStorage.removeItem(tagsStorageKey(ns));
}

// ─── Tags API ───

export async function getQuestionTags(ns: string, questionId: string): Promise<string[]> {
  const db = await getNativeTagsDb(ns);
  if (db) {
    const row = await db.getFirstAsync('SELECT tags FROM mcq_tags WHERE question_id = ?', [questionId]);
    return row?.tags ? row.tags.split(',').filter(Boolean) : [];
  }
  try {
    const json = await AsyncStorage.getItem(tagsStorageKey(ns));
    const all: Record<string, string[]> = json ? JSON.parse(json) : {};
    return all[questionId] || [];
  } catch { return []; }
}

export async function setQuestionTags(ns: string, questionId: string, tags: string[]): Promise<void> {
  const db = await getNativeTagsDb(ns);
  if (db) {
    const tagsStr = [...new Set(tags)].join(',');
    if (tagsStr) {
      await db.runAsync(
        'INSERT OR REPLACE INTO mcq_tags (question_id, tags) VALUES (?, ?)',
        [questionId, tagsStr]
      );
    } else {
      await db.runAsync('DELETE FROM mcq_tags WHERE question_id = ?', [questionId]);
    }
    return;
  }
  try {
    const json = await AsyncStorage.getItem(tagsStorageKey(ns));
    const all: Record<string, string[]> = json ? JSON.parse(json) : {};
    const cleaned = [...new Set(tags)].filter(Boolean);
    if (cleaned.length > 0) all[questionId] = cleaned;
    else delete all[questionId];
    await AsyncStorage.setItem(tagsStorageKey(ns), JSON.stringify(all));
  } catch {}
}

export async function addQuestionTag(ns: string, questionId: string, tag: string): Promise<string[]> {
  const current = await getQuestionTags(ns, questionId);
  if (!current.includes(tag)) current.push(tag);
  await setQuestionTags(ns, questionId, current);
  return current;
}

export async function removeQuestionTag(ns: string, questionId: string, tag: string): Promise<string[]> {
  const current = await getQuestionTags(ns, questionId);
  const updated = current.filter(t => t !== tag);
  await setQuestionTags(ns, questionId, updated);
  return updated;
}

export async function getQuestionIdsByTag(ns: string, tag: string): Promise<string[]> {
  const db = await getNativeTagsDb(ns);
  if (db) {
    const rows = await db.getAllAsync(
      `SELECT question_id FROM mcq_tags WHERE ${TAG_MATCH_SQL}`, tagMatchParams(tag)
    );
    return rows.map((r: any) => r.question_id);
  }
  try {
    const json = await AsyncStorage.getItem(tagsStorageKey(ns));
    const all: Record<string, string[]> = json ? JSON.parse(json) : {};
    return Object.entries(all).filter(([, tags]) => tags.includes(tag)).map(([id]) => id);
  } catch { return []; }
}

export async function deleteById(ns: string, mcqRowId: number): Promise<boolean> {
  const db = await getNativeDb(ns);
  if (db) {
    await getNativeTagsDb(ns);
    let deleted = false;
    await db.withExclusiveTransactionAsync(async (txn: any) => {
      const res = await txn.runAsync('DELETE FROM mcq_questions WHERE id = ?', [mcqRowId]);
      if (res.changes > 0) deleted = true;
      await txn.runAsync('DELETE FROM mcq_tags WHERE question_id = ?', [tagId(ns, mcqRowId)]);
    });
    return deleted;
  }
  const existing = await loadCache(ns);
  const idx = existing.findIndex(r => r.id === mcqRowId);
  if (idx === -1) return false;
  existing.splice(idx, 1);
  await saveCache(ns, existing);
  try {
    const json = await AsyncStorage.getItem(tagsStorageKey(ns));
    const all: Record<string, string[]> = json ? JSON.parse(json) : {};
    delete all[tagId(ns, mcqRowId)];
    await AsyncStorage.setItem(tagsStorageKey(ns), JSON.stringify(all));
  } catch {}
  return true;
}

export async function getRowsByTag(ns: string, tag: string): Promise<MCQRow[]> {
  const db = await getNativeTagsDb(ns);
  if (db) {
    const tagged = await db.getAllAsync(
      `SELECT question_id FROM mcq_tags WHERE ${TAG_MATCH_SQL}`, tagMatchParams(tag)
    );
    if (!tagged.length) return [];
    const ids = tagged.map((r: any) => rowIdFromTagId(ns, r.question_id as string)).filter((n: number) => !isNaN(n));
    if (!ids.length) return [];
    const ph = ids.map(() => '?').join(',');
    return await db.getAllAsync(`SELECT * FROM mcq_questions WHERE id IN (${ph}) ORDER BY id ASC`, ids);
  }
  const cache = await loadCache(ns);
  const json = await AsyncStorage.getItem(tagsStorageKey(ns));
  const all: Record<string, string[]> = json ? JSON.parse(json) : {};
  const taggedIds = Object.entries(all)
    .filter(([, tags]) => tags.includes(tag))
    .map(([qid]) => rowIdFromTagId(ns, qid))
    .filter(n => !isNaN(n));
  return cache.filter(r => taggedIds.includes(r.id));
}

export async function updateRow(ns: string, mcqRowId: number, fields: Partial<MCQRow>): Promise<boolean> {
  const db = await getNativeDb(ns);
  if (db) {
    const allowed = ['question', 'a_hindi', 'b_hindi', 'c_hindi', 'd_hindi', 'e_hindi', 'answer', 'explanation',
      'question_en', 'a_eng', 'b_eng', 'c_eng', 'd_eng', 'e_engl', 'answer_en', 'explaination_en'] as const;
    const sets: string[] = [];
    const vals: any[] = [];
    for (const key of allowed) {
      if (key in fields) {
        sets.push(`"${key}" = ?`);
        vals.push(String((fields as any)[key] || ''));
      }
    }
    if ('flag' in fields) {
      sets.push('"flag" = ?');
      vals.push(normalizeFlag((fields as any).flag));
    }
    if (!sets.length) return false;
    sets.push('updated_at = ?');
    vals.push(new Date().toISOString());
    vals.push(mcqRowId);
    await db.runAsync(`UPDATE mcq_questions SET ${sets.join(', ')} WHERE id = ?`, vals);
    delete memoryCaches[ns];
    return true;
  }
  const existing = await loadCache(ns);
  const idx = existing.findIndex(r => r.id === mcqRowId);
  if (idx === -1) return false;
  for (const [k, v] of Object.entries(fields)) {
    if (k in existing[idx]) (existing[idx] as any)[k] = String(v || '');
  }
  // Cached rows written before flags existed have no `flag` key — the `in` check above would drop it
  if ('flag' in fields) (existing[idx] as any).flag = normalizeFlag((fields as any).flag);
  existing[idx].updated_at = new Date().toISOString();
  await saveCache(ns, existing);
  return true;
}

/** Change a question's flag (red/blue/green). Gray is the "no flag" bug marker, never settable. */
export async function updateFlag(ns: string, mcqRowId: number, flag: unknown): Promise<boolean> {
  if (!isSettableFlag(flag)) return false;
  return updateRow(ns, mcqRowId, { flag });
}
