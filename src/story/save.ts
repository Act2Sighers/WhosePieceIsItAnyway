// ストーリーモードのセーブデータ（ブラウザの localStorage に1つだけ持つ）。
// 観戦モードの編成の保存（wpiia.setups.v1）とは別のキー。
import type { FieldState, World } from './field';
import type { RouteProgress } from './routes';
import { newProgress, StoryRuntime, type Bought, type ObjState, type StoryProgress } from './runtime';
import { parseRoster, parseRun, type RosterPiece, type RunState } from './run/run';
import { isStageId, type StageId } from './stages';

export { cloneProgress, type StoryProgress } from './runtime';

const SAVE_KEY = 'wpiia.story.save';
/**
 * セーブデータの形式の版。形式を変えたら上げる。
 * 古い版を読み替えられないとき（マップが変わって位置が意味を失うときなど）は、起動時に purgeOldStorySave() で片付ける。
 *   1：仮のマップ（9枚の盤面だけ）の位置
 *   2：区域（拠点・最初の場所・将棋編）付きの位置
 *   3：クリアしたステージを足した（版2はクリアしたステージ無しとして読む）
 *   4：フラグ・起きたイベント・訪れた場所・イベントで変わったオブジェクトを足した（版3まではどれも無しとして読む）
 *   5：移動ルートの進み具合と、オブジェクトの向きを足した（版4までは無しとして読む）
 *   6：常駐駒・プライズ（PZ）・中断した連戦を足した（版5までは、常駐駒をまだ選んでいない・PZ 0 として読む）
 *   7：アビリティ（手持ち・常駐駒に付けたもの）と購入した回数を足した（版6までは、どちらも無いものとして読む。
 *      版6の常駐駒の mods は使われていなかったので読まない）
 *   8：操作キャラクターの見た目を足した（版7までは既定の見た目として読む）
 */
const SAVE_VERSION = 8;
/** 読み替えられる一番古い版（これより古いものは起動時に消す） */
const OLDEST_READABLE = 2;

export interface StorySave {
  v: number;
  /** 保存した日時（ISO 形式） */
  savedAt: string;
  field: FieldState;
  /** クリアしたステージ */
  cleared?: StageId[];
  flags?: string[];
  done?: string[];
  visited?: string[];
  objects?: Record<string, ObjState>;
  routes?: Record<string, RouteProgress>;
  roster?: RosterPiece[];
  abilities?: Record<string, number>;
  bought?: Bought;
  pz?: number;
  run?: RunState;
  look?: string;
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

/** 読む。world は今のストーリーデータ（位置がその上で正しいかを確かめる） */
export function loadStory(world: World): LoadResult {
  let raw: string | null;
  try { raw = localStorage.getItem(SAVE_KEY); } catch { return { ok: false, reason: 'unavailable' }; }
  if (raw === null) return { ok: false, reason: 'none' };
  try {
    const s = JSON.parse(raw) as StorySave;
    if (typeof s.v !== 'number' || s.v < OLDEST_READABLE || s.v > SAVE_VERSION) return { ok: false, reason: 'broken' };
    const cleared = s.v >= 3 ? s.cleared : [];
    if (!Array.isArray(cleared) || !cleared.every(isStageId)) return { ok: false, reason: 'broken' };
    const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    const progress = newProgress(s.field, [...new Set(cleared)], strs(s.flags));
    progress.done = strs(s.done);
    progress.visited = strs(s.visited);
    if (s.objects && typeof s.objects === 'object') {
      for (const [k, v] of Object.entries(s.objects)) {
        if (!v || typeof v !== 'object' || !world.object(k)) continue;
        const o: ObjState = {};
        if (v.gone === true) o.gone = true;
        if (v.shown === true) o.shown = true;
        if (typeof v.board === 'string' && Number.isInteger(v.x) && Number.isInteger(v.y)) { o.board = v.board; o.x = v.x; o.y = v.y; }
        if (v.facing === 'left' || v.facing === 'right') o.facing = v.facing;
        progress.objects[k] = o;
      }
    }
    if (s.routes && typeof s.routes === 'object') {
      for (const [k, v] of Object.entries(s.routes)) {
        if (!v || typeof v !== 'object' || !world.object(k)) continue;
        const r: RouteProgress = { step: Number.isInteger(v.step) && v.step >= 0 ? v.step : 0, moved: Number.isInteger(v.moved) && v.moved >= 0 ? v.moved : 0 };
        if (v.done === true) r.done = true;
        progress.routes[k] = r;
      }
    }
    const roster = parseRoster(s.roster);
    if (roster?.length) progress.roster = roster;
    progress.pz = Number.isInteger(s.pz) && s.pz! >= 0 ? s.pz! : 0;
    const counts = parseCounts(s.abilities);
    if (counts) progress.abilities = counts;
    if (s.bought && typeof s.bought === 'object') {
      const pieces = parseCounts(s.bought.pieces) ?? {}, abilities = parseCounts(s.bought.abilities) ?? {};
      if (Object.keys(pieces).length || Object.keys(abilities).length) progress.bought = { pieces, abilities };
    }
    // 中断した連戦は、常駐駒があり、読める形のときだけ続ける（読めなければ連戦は無かったことにする）
    const run = s.run !== undefined && progress.roster ? parseRun(s.run) : null;
    if (run) progress.run = run;
    if (typeof s.look === 'string' && s.look) progress.look = s.look;
    if (!validField(world, s.field, progress)) return { ok: false, reason: 'broken' };
    return { ok: true, progress, savedAt: s.savedAt };
  } catch {
    return { ok: false, reason: 'broken' };
  }
}

/** 名前 → 数（1 以上の整数のものだけ） */
function parseCounts(v: unknown): Record<string, number> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v)) if (k && Number.isInteger(n) && (n as number) > 0) out[k] = n as number;
  return Object.keys(out).length ? out : undefined;
}

/** 保存する。保存できなかったら false */
export function writeStory(p: StoryProgress): boolean {
  const s: StorySave = {
    v: SAVE_VERSION, savedAt: new Date().toISOString(), field: { ...p.field }, cleared: [...p.cleared],
    flags: [...p.flags], done: [...p.done], visited: [...p.visited], objects: p.objects, routes: p.routes,
    roster: p.roster, abilities: p.abilities, bought: p.bought, pz: p.pz, run: p.run, look: p.look,
  };
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

function validField(world: World, f: unknown, p: StoryProgress): f is FieldState {
  if (!f || typeof f !== 'object') return false;
  const o = f as Record<string, unknown>;
  if (typeof o.area !== 'string' || typeof o.board !== 'string' || !Number.isInteger(o.x) || !Number.isInteger(o.y)) return false;
  if (o.facing !== 'left' && o.facing !== 'right') return false;
  // マップが変わって、保存した位置が無くなった・障害物になったときも読めないものとして扱う
  return world.validPosition(o as unknown as FieldState, new StoryRuntime(p));
}

/** 進行が同じか（セーブ後に動いていないかの判定用） */
export function sameProgress(a: StoryProgress, b: StoryProgress): boolean {
  const f = a.field, g = b.field;
  const same = (x: string[], y: string[]) => x.length === y.length && x.every((s) => y.includes(s));
  return f.area === g.area && f.board === g.board && f.x === g.x && f.y === g.y && f.facing === g.facing
    && same(a.cleared, b.cleared) && same(a.flags, b.flags) && same(a.done, b.done) && same(a.visited, b.visited)
    && JSON.stringify(a.objects) === JSON.stringify(b.objects) && JSON.stringify(a.routes) === JSON.stringify(b.routes)
    && JSON.stringify(a.roster) === JSON.stringify(b.roster) && a.pz === b.pz && JSON.stringify(a.run) === JSON.stringify(b.run) && a.look === b.look;
}
