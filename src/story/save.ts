// ストーリーモードのセーブデータ（ブラウザの localStorage に1つだけ持つ）。
// 観戦モードの編成の保存（wpiia.setups.v1）とは別のキー。
import { FIELD, FIELD_N, type FieldState } from './field';

const SAVE_KEY = 'wpiia.story.save';
/** セーブデータの形式の版。形式を変えたら上げて、古い版の読み替えを loadStory() に足す */
const SAVE_VERSION = 1;

export interface StorySave {
  v: number;
  /** 保存した日時（ISO 形式） */
  savedAt: string;
  field: FieldState;
}

/** ストーリーモードの進行（セーブする中身） */
export interface StoryProgress {
  field: FieldState;
}

/** セーブデータがあるか（読めるかどうかは問わない） */
export function hasStorySave(): boolean {
  try { return localStorage.getItem(SAVE_KEY) !== null; } catch { return false; }
}

export type LoadResult =
  | { ok: true; progress: StoryProgress; savedAt: string }
  | { ok: false; reason: 'none' | 'broken' | 'unavailable' };

export function loadStory(): LoadResult {
  let raw: string | null;
  try { raw = localStorage.getItem(SAVE_KEY); } catch { return { ok: false, reason: 'unavailable' }; }
  if (raw === null) return { ok: false, reason: 'none' };
  try {
    const s = JSON.parse(raw) as StorySave;
    if (s.v !== SAVE_VERSION || !validField(s.field)) return { ok: false, reason: 'broken' };
    return { ok: true, progress: { field: { ...s.field } }, savedAt: s.savedAt };
  } catch {
    return { ok: false, reason: 'broken' };
  }
}

/** 保存する。保存できなかったら false */
export function writeStory(p: StoryProgress): boolean {
  const s: StorySave = { v: SAVE_VERSION, savedAt: new Date().toISOString(), field: { ...p.field } };
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

function validField(f: unknown): f is FieldState {
  if (!f || typeof f !== 'object') return false;
  const o = f as Record<string, unknown>;
  if (typeof o.board !== 'string' || !Number.isInteger(o.x) || !Number.isInteger(o.y)) return false;
  if (o.facing !== 'left' && o.facing !== 'right') return false;
  const x = o.x as number, y = o.y as number;
  if (x < 0 || y < 0 || x >= FIELD_N || y >= FIELD_N) return false;
  // マップが変わって、保存した位置が無くなった・障害物になったときも読めないものとして扱う
  const w = FIELD.toWorld(o.board, x, y);
  return !!w && FIELD.walkable(w);
}

/** 進行が同じか（セーブ後に動いていないかの判定用） */
export function sameProgress(a: StoryProgress, b: StoryProgress): boolean {
  const f = a.field, g = b.field;
  return f.board === g.board && f.x === g.x && f.y === g.y && f.facing === g.facing;
}
