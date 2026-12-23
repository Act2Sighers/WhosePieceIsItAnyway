// ストーリーモードのセーブデータ（ブラウザの localStorage に1つだけ持つ）。
// 観戦モードの編成の保存（wpiia.setups.v1）とは別のキー。
import { FIELD_N, cellAt, isAreaId, AREAS, type FieldState } from './field';
import { isStageId, unlockedStages, type StageId } from './stages';

const SAVE_KEY = 'wpiia.story.save';
/**
 * セーブデータの形式の版。形式を変えたら上げる。
 * 古い版を読み替えられないとき（マップが変わって位置が意味を失うときなど）は、起動時に purgeOldStorySave() で片付ける。
 *   1：仮のマップ（9枚の盤面だけ）の位置
 *   2：区域（拠点・最初の場所・将棋編）付きの位置
 *   3：クリアしたステージを足した（版2はクリアしたステージ無しとして読む）
 */
const SAVE_VERSION = 3;
/** 読み替えられる一番古い版（これより古いものは起動時に消す） */
const OLDEST_READABLE = 2;

export interface StorySave {
  v: number;
  /** 保存した日時（ISO 形式） */
  savedAt: string;
  field: FieldState;
  /** クリアしたステージ */
  cleared?: StageId[];
}

/** ストーリーモードの進行（セーブする中身） */
export interface StoryProgress {
  field: FieldState;
  /** クリアしたステージ */
  cleared: StageId[];
}

/** 進行の複製 */
export function cloneProgress(p: StoryProgress): StoryProgress {
  return { field: { ...p.field }, cleared: [...p.cleared] };
}

/**
 * 今の版で読めない古いセーブデータを消す（起動時に呼ぶ）。消したら true。
 * 版1は区域の無い仮のマップの位置で、今のマップに当てはめると本来行けない場所に閉じ込められることがあるため読み替えない
 */
export function purgeOldStorySave(): boolean {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw === null) return false;
    let v: unknown;
    try { v = (JSON.parse(raw) as StorySave).v; } catch { return false; }
    if (typeof v === 'number' && v < OLDEST_READABLE) {
      localStorage.removeItem(SAVE_KEY);
      return true;
    }
  } catch { /* 保存領域が使えなければ何もしない */ }
  return false;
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
    if (typeof s.v !== 'number' || s.v < OLDEST_READABLE || s.v > SAVE_VERSION) return { ok: false, reason: 'broken' };
    const cleared = s.v >= 3 ? s.cleared : [];
    if (!Array.isArray(cleared) || !cleared.every(isStageId)) return { ok: false, reason: 'broken' };
    if (!validField(s.field, new Set(cleared))) return { ok: false, reason: 'broken' };
    return { ok: true, progress: { field: { ...s.field }, cleared: [...new Set(cleared)] }, savedAt: s.savedAt };
  } catch {
    return { ok: false, reason: 'broken' };
  }
}

/** 保存する。保存できなかったら false */
export function writeStory(p: StoryProgress): boolean {
  const s: StorySave = { v: SAVE_VERSION, savedAt: new Date().toISOString(), field: { ...p.field }, cleared: [...p.cleared] };
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

function validField(f: unknown, cleared: ReadonlySet<StageId>): f is FieldState {
  if (!f || typeof f !== 'object') return false;
  const o = f as Record<string, unknown>;
  if (!isAreaId(o.area) || typeof o.board !== 'string' || !Number.isInteger(o.x) || !Number.isInteger(o.y)) return false;
  if (o.facing !== 'left' && o.facing !== 'right') return false;
  const x = o.x as number, y = o.y as number;
  if (x < 0 || y < 0 || x >= FIELD_N || y >= FIELD_N) return false;
  // マップが変わって、保存した位置が無くなった・障害物になったときも読めないものとして扱う
  const w = AREAS[o.area].map.toWorld(o.board, x, y);
  return !!w && cellAt(o.area, w, unlockedStages(cleared)) === 0;
}

/** 進行が同じか（セーブ後に動いていないかの判定用） */
export function sameProgress(a: StoryProgress, b: StoryProgress): boolean {
  const f = a.field, g = b.field;
  return f.area === g.area && f.board === g.board && f.x === g.x && f.y === g.y && f.facing === g.facing
    && a.cleared.length === b.cleared.length && a.cleared.every((s) => b.cleared.includes(s));
}
