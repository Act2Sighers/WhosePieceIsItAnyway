// ストーリーデータのイベントまわりの形（イベント・起動条件・条件・処理・キャラクター・フラグ）と、その読み込み。
// 実行は src/story/eventRunner.ts、編集は src/editor/eventEditor.ts。
import type { RouteStep } from './routes';
import { isStageId, type StageId } from './stages';

// ---------------- 条件 ----------------
/** 条件（並べたものは「すべて満たす」） */
export type Cond =
  | { type: 'flag'; flag: string; on: boolean }
  | { type: 'stage'; stage: StageId; is: StageIs };
export type StageIs = 'cleared' | 'notCleared' | 'unlocked' | 'locked';
export const STAGE_IS_LABEL: Record<StageIs, string> = { cleared: 'クリア済み', notCleared: 'まだクリアしていない', unlocked: '解放されている', locked: 'まだ解放されていない' };

// ---------------- 起動条件 ----------------
/**
 * interact 話しかける（進もうとした先にこのオブジェクトがある）／
 * enter 範囲に入る（盤面の中の長方形。repeat なら入るたび、そうでなければ最初の1回）／
 * visit その盤面・区域を初めて訪れたとき（オブジェクトのある盤面・区域）／
 * auto 条件を満たしたとき自動で（その区域にいる間。1回だけ）
 */
export type Trigger =
  | { type: 'interact' }
  | { type: 'enter'; board: string; x1: number; y1: number; x2: number; y2: number; repeat: boolean }
  | { type: 'visit'; scope: 'board' | 'area' }
  | { type: 'auto' };

// ---------------- 処理 ----------------
/** 移動のしかた：滑らか（ゆっくり始まりゆっくり止まる）／直線的（一定の速さ）／瞬間的 */
export type MoveEase = 'smooth' | 'linear' | 'instant';
export type FlipChange = 'keep' | 'toggle' | 'normal' | 'mirrored';
export type Toggle = 'keep' | 'on' | 'off';

/** 「歩かせる」「向きを変える」の対象で、操作キャラクターを指すもの（オブジェクトの id の代わり） */
export const PLAYER_TARGET = '@player';
/** 「歩かせる」の歩：移動ルートの歩（動く・待つ・向きを変える）と、歩き去る（その向きへカメラに映る範囲の外まで歩いて、取り除かれる。最後にだけ置ける） */
export type WalkStep = RouteStep | { type: 'leave'; dx: number; dy: number };
/** 「歩かせる」の速さ（1マス動くのにかかるミリ秒）の選択肢 */
export const WALK_SPEEDS: [number, string][] = [[800, 'ゆっくり'], [400, 'ふつう'], [250, '速い'], [200, '操作キャラクターと同じ'], [150, 'とても速い']];
export const DEFAULT_WALK_SPEED = 400;
export type FaceTo = 'left' | 'right' | 'toggle';

/** 立ち絵の位置（0 左端・1 左寄り・2 中央・3 右寄り・4 右端） */
export const PORTRAIT_POS_LABEL = ['左端', '左寄り', '中央', '右寄り', '右端'] as const;

export type Command =
  /** テキストを出す（テキストボックスが無ければ出す）。出し終えたら押されるのを待つ */
  | { type: 'text'; speaker: string; text: string }
  /** テキストボックスを消す */
  | { type: 'textClose' }
  /** 立ち絵の登場（time ミリ秒で浮かび上がる。0 なら瞬間的に） */
  | { type: 'show'; character: string; variant: string; pos: number; z: number; flip: boolean; time: number; wait: boolean }
  /** 立ち絵の遷移（null は変えない） */
  | { type: 'change'; character: string; variant: string | null; pos: number | null; z: number | null; flip: FlipChange; ease: MoveEase; time: number; wait: boolean }
  /** 立ち絵の退場（character が空ならすべて） */
  | { type: 'hide'; character: string; time: number; wait: boolean }
  /** 立ち絵の演出の切り替え（発言者が跳ねる・発言者以外が暗くなる） */
  | { type: 'fx'; bounce: Toggle; dim: Toggle }
  /** オブジェクトを置く（その区域の盤面のマスに。time ミリ秒で浮かび上がる） */
  | { type: 'place'; target: string; board: string; x: number; y: number; time: number; wait: boolean; keep: boolean }
  /** オブジェクトを滑らせる（同じ区域の盤面のマスへ、まっすぐ動かす） */
  | { type: 'move'; target: string; board: string; x: number; y: number; ease: MoveEase; time: number; wait: boolean; keep: boolean }
  /** オブジェクトを取り除く（time ミリ秒で薄れて沈む） */
  | { type: 'remove'; target: string; time: number; wait: boolean; keep: boolean }
  /** 歩かせる（操作キャラクターかオブジェクト。1マスずつ跳ねて進む。ぶつかるものは通り抜ける。出入口は踏んでも働かない） */
  | { type: 'walk'; target: string; steps: WalkStep[]; speed: number; wait: boolean; keep: boolean }
  /** 向きを変える（操作キャラクターかオブジェクト。くるっと回って変わる） */
  | { type: 'face'; target: string; facing: FaceTo; wait: boolean; keep: boolean }
  /** カメラを動かす（今いる区域の盤面を映す。board が空なら操作キャラクターへ戻す。イベントが終わると自動で戻る） */
  | { type: 'camera'; board: string; ease: MoveEase; time: number; wait: boolean }
  /** 画面（フィールド）を暗くする・明るくする。暗いままイベントが終わると自動で明るくなる */
  | { type: 'screen'; dark: boolean; time: number; wait: boolean }
  /** 待つ */
  | { type: 'wait'; ms: number }
  /** フラグを ON／OFF にする */
  | { type: 'flag'; flag: string; on: boolean }
  /** 条件で分ける（満たすとき then、満たさないとき else。終わったら合流） */
  | { type: 'if'; conds: Cond[]; then: Command[]; else: Command[] }
  /** 店を開く（閉じるまで待つ） */
  | { type: 'shop'; shop: string }
  /** アビリティの付け外しの窓口を開く（閉じるまで待つ） */
  | { type: 'attach' }
  /** 操作キャラクターの見た目を選ぶ画面を開く（閉じるまで待つ） */
  | { type: 'look' };

export type CommandType = Command['type'];

export const COMMAND_LABEL: Record<CommandType, string> = {
  text: 'テキストを出す', textClose: 'テキストボックスを消す',
  show: '立ち絵の登場', change: '立ち絵の遷移', hide: '立ち絵の退場', fx: '立ち絵の演出の切り替え',
  place: 'オブジェクトを置く', move: 'オブジェクトを滑らせる', remove: 'オブジェクトを取り除く',
  walk: '歩かせる', face: '向きを変える', camera: 'カメラを動かす', screen: '画面の暗転',
  wait: 'ウェイト', flag: 'フラグの ON／OFF', if: '条件分岐',
  shop: '店を開く', attach: '付け外しの窓口を開く', look: '操作キャラクターの見た目を変える',
};

export interface StoryEvent {
  /** ストーリー全体で重ならない名前（「1回だけ」の記録に使う） */
  id: string;
  /** 表示用の名前 */
  name: string;
  trigger: Trigger;
  /** 実行の条件（すべて満たすときだけ起きる） */
  conds: Cond[];
  /** 1回だけ起きる（起きたことはセーブに残る）。visit・auto はいつも1回だけ */
  once: boolean;
  /** 実行中、他のオブジェクトの自律的な動きを止める */
  freeze: boolean;
  /** 立ち絵の演出の始めの状態：発言者が跳ねる・発言者以外が暗くなる */
  bounce: boolean;
  dim: boolean;
  commands: Command[];
}

/** キャラクターリスト：名前と、立ち絵の差分（差分の名前 → unique 画像） */
export interface Character {
  id: string;
  name: string;
  variants: { id: string; image: string }[];
}

export interface FlagDef { id: string; name: string }

export function newEvent(id: string): StoryEvent {
  return { id, name: '', trigger: { type: 'interact' }, conds: [], once: false, freeze: true, bounce: true, dim: true, commands: [] };
}

/** 処理の初期値 */
export function newCommand(type: CommandType): Command {
  switch (type) {
    case 'text': return { type, speaker: '', text: '' };
    case 'textClose': return { type };
    case 'show': return { type, character: '', variant: '', pos: 2, z: 0, flip: false, time: 300, wait: true };
    case 'change': return { type, character: '', variant: null, pos: null, z: null, flip: 'keep', ease: 'smooth', time: 400, wait: true };
    case 'hide': return { type, character: '', time: 300, wait: true };
    case 'fx': return { type, bounce: 'keep', dim: 'keep' };
    case 'place': return { type, target: '', board: '', x: 0, y: 0, time: 300, wait: true, keep: true };
    case 'move': return { type, target: '', board: '', x: 0, y: 0, ease: 'smooth', time: 500, wait: true, keep: true };
    case 'remove': return { type, target: '', time: 600, wait: true, keep: true };
    case 'walk': return { type, target: '', steps: [], speed: DEFAULT_WALK_SPEED, wait: true, keep: true };
    case 'face': return { type, target: '', facing: 'toggle', wait: true, keep: true };
    case 'camera': return { type, board: '', ease: 'smooth', time: 400, wait: true };
    case 'screen': return { type, dark: true, time: 500, wait: true };
    case 'wait': return { type, ms: 1000 };
    case 'flag': return { type, flag: '', on: true };
    case 'if': return { type, conds: [], then: [], else: [] };
    case 'shop': return { type, shop: '' };
    case 'attach': return { type };
    case 'look': return { type };
  }
}

// ---------------- 読み込み ----------------
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
const num = (v: unknown, d: number, lo = -Infinity, hi = Infinity) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? v as T : d);
const nullable = <T>(v: unknown, f: (v: unknown) => T): T | null => (v === null || v === undefined ? null : f(v));

export class EventFormatError extends Error {}

export function parseConds(v: unknown, where: string): Cond[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new EventFormatError(`${where}の条件が正しくありません`);
  return v.map((c): Cond => {
    if (!isObj(c)) throw new EventFormatError(`${where}の条件が正しくありません`);
    if (c.type === 'flag') return { type: 'flag', flag: str(c.flag), on: bool(c.on, true) };
    if (c.type === 'stage' && isStageId(c.stage)) return { type: 'stage', stage: c.stage, is: oneOf(c.is, ['cleared', 'notCleared', 'unlocked', 'locked'] as const, 'cleared') };
    throw new EventFormatError(`${where}の条件の種類が正しくありません`);
  });
}

function parseTrigger(v: unknown, where: string): Trigger {
  if (!isObj(v)) throw new EventFormatError(`${where}の起動条件が正しくありません`);
  switch (v.type) {
    case 'interact': return { type: 'interact' };
    case 'enter': {
      const x1 = num(v.x1, 0, 0, 8), y1 = num(v.y1, 0, 0, 8), x2 = num(v.x2, x1, 0, 8), y2 = num(v.y2, y1, 0, 8);
      return { type: 'enter', board: str(v.board), x1: Math.min(x1, x2), y1: Math.min(y1, y2), x2: Math.max(x1, x2), y2: Math.max(y1, y2), repeat: bool(v.repeat, false) };
    }
    case 'visit': return { type: 'visit', scope: oneOf(v.scope, ['board', 'area'] as const, 'board') };
    case 'auto': return { type: 'auto' };
  }
  throw new EventFormatError(`${where}の起動条件の種類が正しくありません`);
}

const unit = (v: unknown) => num(v, 0, -1, 1);

/** 「歩かせる」の歩を読む（形がおかしい歩は飛ばす。歩き去るは最後の1つだけ残す） */
export function parseWalkSteps(v: unknown): WalkStep[] {
  if (!Array.isArray(v)) return [];
  const out: WalkStep[] = [];
  for (const s of v) {
    if (!isObj(s)) continue;
    if (s.type === 'move' || s.type === 'leave') {
      const dx = unit(s.dx), dy = unit(s.dy);
      if (dx === 0 && dy === 0) continue;
      out.push(s.type === 'move' ? { type: 'move', dx, dy, n: num(s.n, 1, 1, 99) } : { type: 'leave', dx, dy });
    } else if (s.type === 'wait') out.push({ type: 'wait', ms: num(s.ms, 1000, 0, 600000) });
    else if (s.type === 'face') out.push({ type: 'face', facing: s.facing === 'left' ? 'left' : 'right' });
  }
  const leave = out.findIndex((s) => s.type === 'leave');
  return leave >= 0 ? out.slice(0, leave + 1) : out;
}

export function parseCommands(v: unknown, where: string): Command[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new EventFormatError(`${where}の処理が正しくありません`);
  return v.map((c): Command => {
    if (!isObj(c)) throw new EventFormatError(`${where}の処理が正しくありません`);
    const ease = oneOf(c.ease, ['smooth', 'linear', 'instant'] as const, 'smooth');
    switch (c.type) {
      case 'text': return { type: 'text', speaker: str(c.speaker), text: str(c.text) };
      case 'textClose': return { type: 'textClose' };
      case 'show': return { type: 'show', character: str(c.character), variant: str(c.variant), pos: num(c.pos, 2, 0, 4), z: num(c.z, 0, -99, 99), flip: bool(c.flip, false), time: num(c.time, 300, 0, 60000), wait: bool(c.wait, true) };
      case 'change': return {
        type: 'change', character: str(c.character), variant: nullable(c.variant, (x) => str(x)), pos: nullable(c.pos, (x) => num(x, 2, 0, 4)),
        z: nullable(c.z, (x) => num(x, 0, -99, 99)), flip: oneOf(c.flip, ['keep', 'toggle', 'normal', 'mirrored'] as const, 'keep'), ease, time: num(c.time, 400, 0, 60000), wait: bool(c.wait, true),
      };
      case 'hide': return { type: 'hide', character: str(c.character), time: num(c.time, 300, 0, 60000), wait: bool(c.wait, true) };
      case 'fx': return { type: 'fx', bounce: oneOf(c.bounce, ['keep', 'on', 'off'] as const, 'keep'), dim: oneOf(c.dim, ['keep', 'on', 'off'] as const, 'keep') };
      case 'place': return { type: 'place', target: str(c.target), board: str(c.board), x: num(c.x, 0, 0, 8), y: num(c.y, 0, 0, 8), time: num(c.time, 300, 0, 60000), wait: bool(c.wait, true), keep: bool(c.keep, true) };
      case 'move': return { type: 'move', target: str(c.target), board: str(c.board), x: num(c.x, 0, 0, 8), y: num(c.y, 0, 0, 8), ease, time: num(c.time, 500, 0, 60000), wait: bool(c.wait, true), keep: bool(c.keep, true) };
      case 'remove': return { type: 'remove', target: str(c.target), time: num(c.time, 600, 0, 60000), wait: bool(c.wait, true), keep: bool(c.keep, true) };
      case 'walk': return { type: 'walk', target: str(c.target), steps: parseWalkSteps(c.steps), speed: num(c.speed, DEFAULT_WALK_SPEED, 50, 10000), wait: bool(c.wait, true), keep: bool(c.keep, true) };
      case 'face': return { type: 'face', target: str(c.target), facing: oneOf(c.facing, ['left', 'right', 'toggle'] as const, 'toggle'), wait: bool(c.wait, true), keep: bool(c.keep, true) };
      case 'camera': return { type: 'camera', board: str(c.board), ease: oneOf(c.ease, ['smooth', 'linear', 'instant'] as const, 'smooth'), time: num(c.time, 400, 0, 60000), wait: bool(c.wait, true) };
      case 'screen': return { type: 'screen', dark: bool(c.dark, true), time: num(c.time, 500, 0, 60000), wait: bool(c.wait, true) };
      case 'wait': return { type: 'wait', ms: num(c.ms, 1000, 0, 600000) };
      case 'flag': return { type: 'flag', flag: str(c.flag), on: bool(c.on, true) };
      case 'if': return { type: 'if', conds: parseConds(c.conds, where), then: parseCommands(c.then, where), else: parseCommands(c.else, where) };
      case 'shop': return { type: 'shop', shop: str(c.shop) };
      case 'attach': return { type: 'attach' };
      case 'look': return { type: 'look' };
    }
    throw new EventFormatError(`${where}の処理の種類「${String(c.type)}」が分かりません`);
  });
}

export function parseEvent(v: unknown, where: string): StoryEvent {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id) throw new EventFormatError(`${where}のイベントの id が正しくありません`);
  const w = `${where}のイベント「${v.id}」`;
  return {
    id: v.id, name: str(v.name), trigger: parseTrigger(v.trigger, w), conds: parseConds(v.conds, w),
    once: bool(v.once, false), freeze: bool(v.freeze, true), bounce: bool(v.bounce, true), dim: bool(v.dim, true),
    commands: parseCommands(v.commands, w),
  };
}

export function parseCharacters(v: unknown): Character[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new EventFormatError('キャラクターリストが正しくありません');
  const ids = new Set<string>();
  return v.map((c): Character => {
    if (!isObj(c) || typeof c.id !== 'string' || !c.id) throw new EventFormatError('キャラクターの id が正しくありません');
    if (ids.has(c.id)) throw new EventFormatError(`キャラクターの id「${c.id}」が重なっています`);
    ids.add(c.id);
    const variants = Array.isArray(c.variants) ? c.variants.filter(isObj).map((x) => ({ id: str(x.id), image: str(x.image) })) : [];
    return { id: c.id, name: str(c.name), variants };
  });
}

export function parseFlags(v: unknown): FlagDef[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new EventFormatError('フラグの一覧が正しくありません');
  const ids = new Set<string>();
  return v.map((f): FlagDef => {
    if (!isObj(f) || typeof f.id !== 'string' || !f.id) throw new EventFormatError('フラグの id が正しくありません');
    if (ids.has(f.id)) throw new EventFormatError(`フラグの id「${f.id}」が重なっています`);
    ids.add(f.id);
    return { id: f.id, name: str(f.name, f.id) };
  });
}

// ---------------- 店 ----------------
/** 店の品：駒（常駐駒に加わる）・アビリティ（手持ちに加わる）・アビリティの分類（その分類のアビリティすべて）。conds をすべて満たすときだけ並ぶ */
export type ShopItem =
  | { type: 'piece'; kind: string; conds: Cond[] }
  | { type: 'ability'; ability: string; conds: Cond[] }
  | { type: 'abilityGroup'; group: string; conds: Cond[] };

export interface ShopDef {
  id: string;
  /** 店の名前（画面の見出し） */
  name: string;
  items: ShopItem[];
}

export function parseShops(v: unknown, isKind: (k: string) => boolean): ShopDef[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new EventFormatError('店の一覧が正しくありません');
  const ids = new Set<string>();
  return v.map((s): ShopDef => {
    if (!isObj(s) || typeof s.id !== 'string' || !s.id) throw new EventFormatError('店の id が正しくありません');
    if (ids.has(s.id)) throw new EventFormatError(`店の id「${s.id}」が重なっています`);
    ids.add(s.id);
    const w = `店「${s.id}」`;
    const items: ShopItem[] = [];
    for (const it of Array.isArray(s.items) ? s.items : []) {
      if (!isObj(it)) continue;
      const conds = parseConds(it.conds, w);
      // 駒種の名前が分からないもの（無くなった駒種）は読み飛ばす。アビリティはまだ無いものも残す（後で足すため）
      if (it.type === 'piece' && typeof it.kind === 'string' && isKind(it.kind)) items.push({ type: 'piece', kind: it.kind, conds });
      else if (it.type === 'ability' && typeof it.ability === 'string') items.push({ type: 'ability', ability: it.ability, conds });
      else if (it.type === 'abilityGroup' && typeof it.group === 'string') items.push({ type: 'abilityGroup', group: it.group, conds });
    }
    return { id: s.id, name: str(s.name, s.id), items };
  });
}

/** 処理を木の順にたどる（条件分岐の中も） */
export function* walkCommands(list: Command[]): Generator<Command> {
  for (const c of list) {
    yield c;
    if (c.type === 'if') {
      yield* walkCommands(c.then);
      yield* walkCommands(c.else);
    }
  }
}
