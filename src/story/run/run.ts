// 連戦（ステージの中）の進行。
//   出撃準備 → 1戦目 → 戦いの間（アップグレード・並べ直し）→ 2戦目 → … → ボス戦 → クリア
// 毎戦、全員が全回復・全員復活した状態で始まる（HPは引き継がない）。1戦でも負けたら（引き分けも）失敗。
// 戦いの間の状態はセーブに入れられる（中断セーブ）。次の戦いの敵とアップグレードの3択は、戦いの間に入った時点で決まる。
import { PIECES, type PieceId, type Vec } from '../../core/pieces';
import { Rng } from '../../core/rng';
import type { MorphKey, Placement, TeamSetup, Technique, UnitMods } from '../../core/types';
import { SPELLS, type SpellId } from '../../core/abilities';
import { isStageId, stageById, type StageId, type StageRunDef } from '../stages';
import { isBossBattle, makeEnemy } from './enemy';
import { pieceCost, TEAM_MAX, type StatKey } from './tables';
import { makeOffer, type Upgrade } from './upgrades';
import { holderMods } from '../abilities/rules';
import type { AbilityHolder } from '../abilities/types';

const MORPH_KEYS: MorphKey[] = ['hp', 'atk', 'speed', 'near', 'far', 'stiff'];
const TECHNIQUES: Technique[] = ['ricochet', 'overwhelm', 'wallKick', 'hail', 'cannon', 'gale'];

/** 常駐駒：ステージに連れていける駒（1体ずつ別の個体） */
export interface RosterPiece {
  id: string;
  kind: PieceId;
  /** 付けているアビリティの id（付けた順。src/story/abilities） */
  abilities?: string[];
}

/** アビリティの判定に渡す常駐駒の姿 */
export function holderOf(p: RosterPiece): AbilityHolder {
  return { kind: p.kind, abilities: p.abilities ?? [] };
}

/** ステージに出ている駒（持ち込んだ常駐駒と助っ人）。位置は左チームの配置区域 */
export interface RunMember {
  /** 常駐駒の id（助っ人は h1, h2…） */
  id: string;
  kind: PieceId;
  royal?: boolean;
  helper?: boolean;
  /** 永続強化と、このステージの一時強化を合わせたもの */
  mods: UnitMods;
  x: number;
  y: number;
}

export interface RunState {
  stage: StageId;
  /** 次に戦う戦い（0 始まり） */
  battle: number;
  members: RunMember[];
  /** 陣営全体の強化 */
  team: Partial<Record<StatKey, number>>;
  /** 次の戦いの敵（決まっている） */
  enemy: Placement[];
  /** アップグレードの3択（選び終えたら・見送ったら null） */
  offer: Upgrade[] | null;
  /** これまでに起きた強化の記録（表示用） */
  log: string[];
  /** 乱数の状態（中断と再開を繰り返しても結果が変わらないように持つ） */
  seed: number;
}

/** 「はじめから」で最初に持っている常駐駒と、そこへ1つ加える駒の候補 */
export const STARTER_KINDS: PieceId[] = ['OU', 'FU', 'FU', 'FU'];
export const STARTER_CHOICES: PieceId[] = ['KY', 'KE', 'HI', 'KA'];

export function starterRoster(choice: PieceId): RosterPiece[] {
  return [...STARTER_KINDS, choice].map((kind, i) => ({ id: `p${i + 1}`, kind }));
}

/** 常駐駒に加える（報酬） */
export function addToRoster(roster: RosterPiece[], kinds: PieceId[]) {
  let n = roster.reduce((a, p) => Math.max(a, Number(p.id.slice(1)) || 0), 0);
  for (const kind of kinds) roster.push({ id: `p${++n}`, kind });
}

/** 乱数を使い、状態を進める */
export function withRng<T>(run: RunState, fn: (rng: Rng) => T): T {
  const rng = new Rng(run.seed);
  const v = fn(rng);
  run.seed = rng.int(4294967296) >>> 0;
  return v;
}

export function runDef(run: { stage: StageId }): StageRunDef {
  return stageById(run.stage).run!;
}

// ---------------- 配置 ----------------
/** 左チームの配置区域：前列 x=1、後列 x=0。中央から外へ */
const Y_ORDER = [4, 3, 5, 2, 6, 1, 7, 0, 8];
export const FRONT_X = 1;
export const BACK_X = 0;
export function inPlayerZone(x: number, y: number): boolean {
  return (x === FRONT_X || x === BACK_X) && y >= 0 && y < 9;
}

/** 空いているマス（王位の駒は後列、それ以外は前列を先に） */
export function freeCell(taken: { x: number; y: number }[], royal = false): { x: number; y: number } | null {
  const rows = royal ? [BACK_X, FRONT_X] : [FRONT_X, BACK_X];
  for (const x of rows) for (const y of Y_ORDER) if (!taken.some((t) => t.x === x && t.y === y)) return { x, y };
  return null;
}

/** 持ち込みのコストと体数（王位が固定の駒・助っ人は数えない。cost はアビリティの分を含めたその駒のコスト。省略は駒種のコスト） */
export function loadout(def: StageRunDef, members: { kind: PieceId; royal?: boolean; helper?: boolean; cost?: number }[]) {
  const fixed = def.royal !== 'choose' ? def.royal.fixed : null;
  const counted = members.filter((m) => !m.helper && !(m.royal && m.kind === fixed));
  return { count: counted.length, cost: counted.reduce((a, m) => a + (m.cost ?? pieceCost(m.kind)), 0) };
}

// ---------------- 進行 ----------------

/** 出撃：持ち込む駒と位置を決めて連戦を始める（enemy は1戦目の敵。出撃準備の間に見せていたもの） */
export function startRun(stage: StageId, picks: { piece: RosterPiece; x: number; y: number; royal: boolean }[], enemy: Placement[], seed: number): RunState {
  return {
    stage,
    battle: 0,
    members: picks.map((p) => ({ id: p.piece.id, kind: p.piece.kind, royal: p.royal || undefined, mods: holderMods(holderOf(p.piece)), x: p.x, y: p.y })),
    team: {},
    enemy,
    offer: null,
    log: [],
    seed,
  };
}

/** 戦いに勝った。最後の戦いならクリア、そうでなければ戦いの間へ（次の敵と3択を決める） */
export function afterWin(run: RunState): 'clear' | 'next' {
  const def = runDef(run);
  run.battle++;
  if (run.battle >= def.battles) return 'clear';
  withRng(run, (rng) => {
    run.enemy = makeEnemy(def, run.battle, rng);
    run.offer = makeOffer(run, def, rng);
  });
  return 'next';
}

/** 助っ人を空いたマスに加える */
export function addHelper(run: RunState, kind: PieceId): RunMember {
  const n = run.members.filter((m) => m.helper).length + 1;
  const cell = freeCell(run.members) ?? { x: FRONT_X, y: 4 };
  const m: RunMember = { id: `h${n}`, kind, helper: true, mods: {}, x: cell.x, y: cell.y };
  run.members.push(m);
  return m;
}

/** 陣営全体の強化を足した駒の強化 */
function withTeam(m: UnitMods, team: RunState['team']): UnitMods {
  const out: UnitMods = structuredClone(m);
  for (const k of ['hp', 'atk', 'speed'] as const) if (team[k]) out[k] = (out[k] ?? 0) + team[k]!;
  return out;
}

/** 次の戦いの両チームの配置 */
export function battleSetups(run: RunState): [TeamSetup, TeamSetup] {
  const left: Placement[] = run.members.map((m) => {
    const p: Placement = { kind: m.kind, x: m.x, y: m.y, mods: withTeam(m.mods, run.team) };
    if (m.royal) p.king = true;
    return p;
  });
  return [{ pieces: left }, { pieces: structuredClone(run.enemy) }];
}

export function isBoss(run: RunState): boolean {
  return isBossBattle(runDef(run), run.battle);
}

// ---------------- セーブの読み込み ----------------

const isKind = (v: unknown): v is PieceId => typeof v === 'string' && v in PIECES;
const isInt = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

function parseVecs(v: unknown): Vec[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((w): w is [number, number] => Array.isArray(w) && w.length === 2 && isInt(w[0], -8, 8) && isInt(w[1], -8, 8));
  return out.length ? out.map((w) => [w[0], w[1]] as Vec) : undefined;
}

export function parseMods(v: unknown): UnitMods {
  const out: UnitMods = {};
  if (!v || typeof v !== 'object') return out;
  const o = v as Record<string, unknown>;
  for (const k of ['hp', 'atk', 'speed'] as const) if (isNum(o[k])) out[k] = o[k] as number;
  for (const k of ['steps', 'slides', 'attacks'] as const) {
    const vs = parseVecs(o[k]);
    if (vs) out[k] = vs;
  }
  if (o.promo === 'standard' || o.promo === 'rich') out.promo = o.promo;
  if (isInt(o.promoEase, 0, 3)) out.promoEase = o.promoEase;
  if (o.awaken === true) out.awaken = true;
  for (const k of ['medals', 'honors'] as const) {
    const ks = Array.isArray(o[k]) ? (o[k] as unknown[]).filter(isKind) : [];
    if (ks.length) out[k] = ks;
  }
  if (o.onPromote && typeof o.onPromote === 'object') {
    const p = o.onPromote as Record<string, unknown>;
    const techs = Array.isArray(p.techniques) ? (p.techniques as unknown[]).filter((t): t is Technique => typeof t === 'string' && TECHNIQUES.includes(t as Technique)) : [];
    const spells = Array.isArray(p.spells) ? (p.spells as unknown[]).filter((s): s is SpellId => typeof s === 'string' && s in SPELLS) : [];
    if (techs.length || spells.length) out.onPromote = { ...(techs.length ? { techniques: techs } : {}), ...(spells.length ? { spells } : {}) };
  }
  if (isNum(o.rulumMax) && (o.rulumMax as number) > 0) out.rulumMax = o.rulumMax as number;
  for (const k of ['longingHeal', 'reviveHp', 'allyLottery', 'retaliate', 'goodDog'] as const) if (isNum(o[k]) && (o[k] as number) > 0) out[k] = o[k] as number;
  const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null);
  const bomb = obj(o.bomb);
  if (bomb) {
    const bm: NonNullable<UnitMods['bomb']> = {};
    if (bomb.touchy === true) bm.touchy = true;
    for (const k of ['zombie', 'radius', 'medic'] as const) if (isNum(bomb[k]) && (bomb[k] as number) > 0) bm[k] = bomb[k] as number;
    if (Object.keys(bm).length) out.bomb = bm;
  }
  const rem = obj(o.remains);
  if (rem) {
    const rm: NonNullable<UnitMods['remains']> = {};
    for (const k of ['mercy', 'wrath', 'living', 'gospel'] as const) if (rem[k] === true) rm[k] = true;
    if (Object.keys(rm).length) out.remains = rm;
  }
  const field = obj(o.field);
  if (field) {
    const fm: NonNullable<UnitMods['field']> = {};
    if (field.type === 'altar' || field.type === 'tower') fm.type = field.type;
    if (isNum(field.power) && (field.power as number) > 0) fm.power = field.power as number;
    if (Object.keys(fm).length) out.field = fm;
  }
  if (o.flame && typeof o.flame === 'object') {
    const f = o.flame as Record<string, unknown>;
    const on = Array.isArray(f.on) ? (f.on as unknown[]).filter(isKind) : [];
    if (on.length) {
      const fl: NonNullable<UnitMods['flame']> = { on };
      for (const k of ['orange', 'blue', 'green', 'silver'] as const) if (isNum(f[k]) && (f[k] as number) > 0) fl[k] = f[k] as number;
      if (f.gold === true) fl.gold = true;
      out.flame = fl;
    }
  }
  if (o.morph && typeof o.morph === 'object') {
    const mo: NonNullable<UnitMods['morph']> = {};
    for (const [k, v] of Object.entries(o.morph as Record<string, unknown>)) {
      const part = v as { amount?: unknown; on?: unknown };
      if (!MORPH_KEYS.includes(k as MorphKey) || !part || !isNum(part.amount) || !Array.isArray(part.on)) continue;
      mo[k as MorphKey] = { amount: part.amount as number, on: (part.on as unknown[]).filter(isKind) };
    }
    if (Object.keys(mo).length) out.morph = mo;
  }
  if (o.lotteryWeights && typeof o.lotteryWeights === 'object') {
    const w: Partial<Record<PieceId, number>> = {};
    for (const [k, v] of Object.entries(o.lotteryWeights)) if (isKind(k) && isNum(v) && (v as number) > 0) w[k] = v as number;
    if (Object.keys(w).length) out.lotteryWeights = w;
  }
  return out;
}

export function parseRoster(v: unknown): RosterPiece[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: RosterPiece[] = [];
  for (const p of v) {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !isKind(p.kind) || out.some((q) => q.id === p.id)) continue;
    const r: RosterPiece = { id: p.id, kind: p.kind };
    // 一覧に無い id も残しておく（アビリティを外したり名前を変えたりしても、セーブデータからは消さない）
    if (Array.isArray(p.abilities)) {
      const ids = [...new Set((p.abilities as unknown[]).filter((x): x is string => typeof x === 'string' && x.length > 0))];
      if (ids.length) r.abilities = ids;
    }
    out.push(r);
  }
  return out;
}

function parseOffer(v: unknown): Upgrade[] | null {
  if (!Array.isArray(v)) return null;
  const stat = (s: unknown): s is StatKey => s === 'hp' || s === 'atk' || s === 'speed';
  const out: Upgrade[] = [];
  for (const u of v) {
    if (!u || typeof u !== 'object') continue;
    switch (u.type) {
      case 'single': if (stat(u.stat)) out.push({ type: 'single', stat: u.stat }); break;
      case 'team': if (stat(u.stat)) out.push({ type: 'team', stat: u.stat }); break;
      case 'double': if (Array.isArray(u.stats) && u.stats.length === 2 && u.stats.every(stat)) out.push({ type: 'double', stats: [u.stats[0], u.stats[1]] }); break;
      case 'dir': if (['attack', 'step', 'slide'].includes(u.mode)) out.push({ type: 'dir', mode: u.mode }); break;
      case 'helper': if (isKind(u.kind)) out.push({ type: 'helper', kind: u.kind }); break;
      case 'promo': if (u.style === 'standard' || u.style === 'rich') out.push({ type: 'promo', style: u.style }); break;
      case 'ease': out.push({ type: 'ease' }); break;
      case 'awaken': out.push({ type: 'awaken' }); break;
    }
  }
  return out.length ? out : null;
}

/** 中断セーブの連戦の状態を読む（読めなければ null） */
export function parseRun(v: unknown): RunState | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!isStageId(o.stage) || !stageById(o.stage).run) return null;
  const def = stageById(o.stage).run!;
  if (!isInt(o.battle, 1, def.battles - 1) || !Array.isArray(o.members) || !Array.isArray(o.enemy)) return null;
  const members: RunMember[] = [];
  for (const m of o.members) {
    if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !isKind(m.kind) || !isInt(m.x, 0, 8) || !isInt(m.y, 0, 8)) return null;
    if (!inPlayerZone(m.x, m.y) || members.some((q) => q.x === m.x && q.y === m.y)) return null;
    const r: RunMember = { id: m.id, kind: m.kind, mods: parseMods(m.mods), x: m.x, y: m.y };
    if (m.royal === true) r.royal = true;
    if (m.helper === true) r.helper = true;
    members.push(r);
  }
  if (members.length > TEAM_MAX || members.filter((m) => m.royal).length !== 1) return null;
  const enemy: Placement[] = [];
  for (const p of o.enemy) {
    if (!p || typeof p !== 'object' || !isKind(p.kind) || !isInt(p.x, 7, 8) || !isInt(p.y, 0, 8)) return null;
    const e: Placement = { kind: p.kind, x: p.x, y: p.y };
    if (p.king === true) e.king = true;
    if (p.mods) e.mods = parseMods(p.mods);
    enemy.push(e);
  }
  if (enemy.filter((p) => p.king).length !== 1 || enemy.length < 2) return null;
  const team: RunState['team'] = {};
  if (o.team && typeof o.team === 'object') for (const k of ['hp', 'atk', 'speed'] as const) if (isNum((o.team as Record<string, unknown>)[k])) team[k] = (o.team as Record<string, number>)[k];
  return {
    stage: o.stage,
    battle: o.battle,
    members,
    team,
    enemy,
    offer: parseOffer(o.offer),
    log: Array.isArray(o.log) ? o.log.filter((s): s is string => typeof s === 'string') : [],
    seed: isInt(o.seed, 0, 4294967295) ? o.seed : 1,
  };
}
