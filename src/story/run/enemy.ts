// 連戦の敵の生成：駒種ごとの使用コストに基づく予算でプールから駒を選び、配置の型に当てはめる。
// 敵の構成は戦いごとに毎回変わる（同じステージに入り直しても同じにはならない）。
import { BOARD_SIZE, standingOf, type PieceId, type Standing } from '../../core/pieces';
import type { Rng } from '../../core/rng';
import type { Placement, UnitMods } from '../../core/types';
import type { StageRunDef } from '../stages';
import { ENEMY_BOOST, ENEMY_MAX, pieceCost, type StatKey } from './tables';

/**
 * 配置の型。駒種ではなく地位で書く（右チームから見て、上から9マスずつ）。
 *   K＝王位の席　G＝副将格　M＝中層格　P＝ポーン格　.＝席なし（席が足りないときに使う空きマス）
 * front は前列（盤の中央寄り）、back は後列（盤の端）
 */
export interface FormationTemplate { name: string; front: string; back: string }

export const ENEMY_FORMATIONS: FormationTemplate[] = [
  { name: '横陣', front: '..PPPPP..', back: '.M.GKG.M.' },
  { name: '中央厚め', front: '...PPP...', back: '..MGKGM..' },
  { name: '両翼', front: 'PP.....PP', back: 'M.G.K.G.M' },
  { name: '前衛', front: '.PPMPMPP.', back: '...GKG...' },
  { name: '縦深', front: '..P.M.P..', back: '.PMGKGMP.' },
  { name: '鶴翼', front: 'P.M...M.P', back: '.P.GKG.P.' },
];

const SEAT: Record<string, Standing | 'royal-seat'> = { K: 'royal-seat', G: 'vice', M: 'middle', P: 'pawn' };
/** 席が足りないとき、どの地位の席へ回すか（近い順） */
const FALLBACK: Record<Standing, Standing[]> = {
  royal: ['vice', 'middle', 'pawn'],
  vice: ['vice', 'middle', 'pawn'],
  middle: ['middle', 'vice', 'pawn'],
  pawn: ['pawn', 'middle', 'vice'],
};

interface EnemyPiece { kind: PieceId; royal: boolean; mods?: UnitMods }

/** 何戦目（0 始まり）がボス戦か */
export function isBossBattle(def: StageRunDef, index: number): boolean {
  return index === def.battles - 1;
}

/** index 戦目の敵（右チームの配置）を作る */
export function makeEnemy(def: StageRunDef, index: number, rng: Rng): Placement[] {
  const boss = isBossBattle(def, index);
  let budget = boss ? def.budget.boss : def.budget.start + def.budget.step * index;
  // 後半の戦いでは、一部の敵にシステム側の強化を付ける（その分は予算から引く）
  const half = Math.floor(def.battles / 2);
  const boosts = index >= half ? Math.min(ENEMY_BOOST.max, index - half + 1) : 0;
  budget -= boosts * ENEMY_BOOST.cost;

  const pieces: EnemyPiece[] = [];
  if (boss) pieces.push({ kind: def.boss.kind, royal: true, mods: def.boss.mods ? structuredClone(def.boss.mods) : undefined });
  const room = ENEMY_MAX - pieces.length;
  const picked: PieceId[] = [];
  while (picked.length < room) {
    const ok = def.pool.filter((k) => pieceCost(k) <= budget + 1e-9);
    if (!ok.length) break;
    const k = rng.pick(ok);
    picked.push(k);
    budget -= pieceCost(k);
  }
  // 王位の駒以外が1体もいないと始まった瞬間に終わるので、最低限の数は必ず置く
  const cheapest = [...def.pool].sort((a, b) => pieceCost(a) - pieceCost(b))[0];
  while (picked.length < (boss ? 1 : 2)) picked.push(cheapest);
  for (const k of picked) pieces.push({ kind: k, royal: false });
  // ボス戦以外の王位は、コストなどにこだわらず無作為に1体
  if (!boss) pieces[rng.int(pieces.length)].royal = true;

  // システム側の強化（ボスには付けない）
  const plain = rng.shuffle(pieces.filter((p) => !(boss && p.royal)));
  for (const p of plain.slice(0, boosts)) {
    const stat = rng.pick<StatKey>(['hp', 'atk', 'speed']);
    p.mods = { ...p.mods, [stat]: stat === 'speed' ? ENEMY_BOOST.amount / 2 : ENEMY_BOOST.amount };
  }
  return arrange(pieces, rng.pick(ENEMY_FORMATIONS), rng);
}

/** 配置の型に当てはめる（構成と完全には合わなくても、近い席や空いたマスへ回す） */
export function arrange(pieces: EnemyPiece[], t: FormationTemplate, rng: Rng): Placement[] {
  const front = BOARD_SIZE - 2, back = BOARD_SIZE - 1;
  const seats: { x: number; y: number; seat: Standing | 'royal-seat' | null; used: boolean }[] = [];
  for (let y = 0; y < BOARD_SIZE; y++) {
    seats.push({ x: front, y, seat: SEAT[t.front[y]] ?? null, used: false });
    seats.push({ x: back, y, seat: SEAT[t.back[y]] ?? null, used: false });
  }
  const take = (want: (s: typeof seats[number]) => boolean) => {
    const free = rng.shuffle(seats.filter((s) => !s.used && want(s)));
    if (!free.length) return null;
    free[0].used = true;
    return free[0];
  };
  const out: Placement[] = [];
  // 王位の駒を先に、残りは副将格 → 中層格 → ポーン格の順に席を取る
  const order: Standing[] = ['vice', 'middle', 'pawn'];
  const sorted = [...pieces].sort((a, b) => {
    if (a.royal !== b.royal) return a.royal ? -1 : 1;
    return order.indexOf(standingOf(a.kind) ?? 'pawn') - order.indexOf(standingOf(b.kind) ?? 'pawn');
  });
  for (const p of sorted) {
    const st = standingOf(p.kind) ?? 'pawn';
    let s = p.royal ? take((q) => q.seat === 'royal-seat') : null;
    for (const want of FALLBACK[st]) s ??= take((q) => q.seat === want);
    // 席が足りなければ空きマス（ポーン格は前列、それ以外は後列を先に）
    s ??= take((q) => q.seat === null && q.x === (st === 'pawn' ? front : back));
    s ??= take(() => true);
    if (!s) break;
    const pl: Placement = { kind: p.kind, x: s.x, y: s.y };
    if (p.royal) pl.king = true;
    if (p.mods) pl.mods = p.mods;
    out.push(pl);
  }
  return out;
}

/** 敵の使用コストの合計（強化の分を含む。表示・調整用） */
export function enemyCost(pieces: Placement[]): number {
  return pieces.reduce((a, p) => a + pieceCost(p.kind) + (p.mods && !p.king ? ENEMY_BOOST.cost : 0), 0);
}
