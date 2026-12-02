// 全駒共通の行動AI。
// 取りうる行動をすべて列挙し、「得られるもの − 危険」を点数化して最も高い行動を選ぶ。
import { BOARD_SIZE, PIECES, STIFF_PER_SQUARE } from './pieces';
import { defOf, generateActions, inBounds, inPromoZone, slideDamage, toWorld, type BoardLike } from './rules';
import type { Rng } from './rng';
import type { Action, Unit } from './types';

export interface AiContext extends BoardLike {
  readonly units: Unit[];
  readonly time: number;
  readonly rng: Rng;
}

export const AI = {
  /** 敵へ近づくことの重み（1マスあたり） */
  approachNearest: 1.6,
  approachKing: 0.8,
  /** 1行動あたりの接近評価の上限（突進で一気に詰めすぎないように） */
  approachCap: 2,
  /** 次の行動で攻撃できる位置に就くことの重み */
  opportunity: 0.45,
  /** 危険の重み（通常駒 / 王駒） */
  risk: 0.9,
  kingRisk: 1.6,
  /** 王駒が自分自身を評価するときの価値 */
  kingSelfValue: 250,
  /** 敵王を倒すことの価値 */
  kingKillBonus: 10000,
  /** 撃破ボーナス（駒価値に対する倍率） */
  killBonus: 0.6,
  /** 成りの価値（成り前後の駒価値差に対する倍率） */
  promote: 0.5,
  /** 突進後の硬直に対するコスト（秒あたり） */
  stiffCost: 2.0,
  /** 王駒が味方に寄り添う重み（隣接味方1体あたり） */
  kingHuddle: 0.6,
  /** 自王の近くにいる敵を優先する度合い（距離の補正） */
  defendKing: 2,
  /** 味方の数がこれ以下になると王駒も戦いに出る */
  kingEngageAllies: 1,
  /** 戦いに出た王駒の危険評価の割り算係数 */
  kingEngageRiskDiv: 3,
  /** 行動選択のゆらぎ */
  noise: 1.5,
  /** この時間を過ぎると徐々に攻撃的になる */
  aggressionStart: 50,
  aggressionRamp: 30,
};

const N = BOARD_SIZE;
const idx = (x: number, y: number) => y * N + x;
const cheb = (ax: number, ay: number, bx: number, by: number) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

/** 駒 t に dmg を与えることの価値 */
function attackValue(dmg: number, t: Unit): number {
  const tv = PIECES[t.kind].value;
  let v = (Math.min(dmg, t.hp) / t.maxHp) * tv;
  if (dmg >= t.hp) v += PIECES[t.kind].isKing ? AI.kingKillBonus : tv * AI.killBonus;
  return v;
}

/**
 * 敵（mover の敵）が次の行動で各マスに与えうるダメージの見積もり。
 * mover 自身は盤上から取り除いた状態で計算する（自分の元いたマスは空きとみなす）。
 */
function threatMap(ctx: AiContext, mover: Unit): Float32Array {
  const map = new Float32Array(N * N);
  const myNext = defOf(mover).interval;
  const blocked = (x: number, y: number) => {
    const o = ctx.at(x, y);
    return o !== null && o !== mover;
  };
  for (const e of ctx.units) {
    if (!e.alive || e.team === mover.team) continue;
    const def = defOf(e);
    // 自分より先に動く敵ほど脅威
    const w = e.cd <= myNext ? 1 : 0.5;
    for (const v of def.steps.concat(def.extraAttacks)) {
      const [dx, dy] = toWorld(v, e.team);
      const x = e.x + dx, y = e.y + dy;
      if (inBounds(x, y)) map[idx(x, y)] += def.stepAtk * w;
    }
    for (const v of def.slides) {
      const [dx, dy] = toWorld(v, e.team);
      for (let k = 1; ; k++) {
        const x = e.x + dx * k, y = e.y + dy * k;
        if (!inBounds(x, y)) break;
        map[idx(x, y)] += slideDamage(def, k - 1) * w;
        if (blocked(x, y)) break;
      }
    }
  }
  return map;
}

/** u が (px,py) にいるとき、次の行動で得られる最大の攻撃価値 */
function bestOpportunity(ctx: AiContext, u: Unit, px: number, py: number): number {
  const def = defOf(u);
  let best = 0;
  const enemyAt = (x: number, y: number) => {
    const o = ctx.at(x, y);
    return o && o !== u && o.team !== u.team ? o : null;
  };
  for (const v of def.steps.concat(def.extraAttacks)) {
    const [dx, dy] = toWorld(v, u.team);
    const x = px + dx, y = py + dy;
    if (!inBounds(x, y)) continue;
    const t = enemyAt(x, y);
    if (t) best = Math.max(best, attackValue(def.stepAtk, t));
  }
  for (const v of def.slides) {
    const [dx, dy] = toWorld(v, u.team);
    for (let k = 1; ; k++) {
      const x = px + dx * k, y = py + dy * k;
      if (!inBounds(x, y)) break;
      const o = ctx.at(x, y);
      if (!o || o === u) continue;
      if (o.team !== u.team) best = Math.max(best, attackValue(slideDamage(def, k - 1), o));
      break;
    }
  }
  return best;
}

/** 危険（被ダメージ見積もり）を価値に換算 */
function dangerCost(dmg: number, u: Unit, selfValue: number, risk: number): number {
  if (dmg <= 0) return 0;
  let c = (Math.min(dmg, u.hp) / u.maxHp) * selfValue * risk;
  if (dmg >= u.hp) c += selfValue * 0.8 * risk;
  return c;
}

export function chooseAction(ctx: AiContext, u: Unit): Action {
  const actions = generateActions(ctx, u);
  if (actions.length === 1) return actions[0];

  const def = defOf(u);
  const isKing = !!def.isKing;
  const selfValue = isKing ? AI.kingSelfValue : def.value;
  const aggression = 1 + Math.max(0, ctx.time - AI.aggressionStart) / AI.aggressionRamp;
  // 味方がほぼいなくなった王駒は前に出て戦う
  const allies = ctx.units.filter((a) => a.alive && a.team === u.team && a !== u).length;
  const kingEngaged = isKing && (allies <= AI.kingEngageAllies || ctx.time > AI.aggressionStart);
  const risk = isKing
    ? AI.kingRisk / (kingEngaged ? AI.kingEngageRiskDiv * aggression : 1)
    : AI.risk / aggression;
  const threat = threatMap(ctx, u);

  const enemies = ctx.units.filter((e) => e.alive && e.team !== u.team);
  const myKing = ctx.units.find((k) => k.alive && k.team === u.team && PIECES[k.kind].isKing);
  const enemyKing = enemies.find((k) => PIECES[k.kind].isKing);

  // 接近の目標距離：最も近い敵（自王に迫る敵ほど近いとみなす）と敵王
  const nearestDist = (x: number, y: number) => {
    let d = Infinity;
    for (const e of enemies) {
      let de = cheb(x, y, e.x, e.y);
      if (myKing && !isKing && cheb(e.x, e.y, myKing.x, myKing.y) <= 2) de -= AI.defendKing;
      if (de < d) d = de;
    }
    return d;
  };
  const kingDist = (x: number, y: number) => (enemyKing ? cheb(x, y, enemyKing.x, enemyKing.y) : 0);
  const approachW = (isKing && !kingEngaged ? 0.15 : AI.approachNearest) * aggression;
  const approachKW = (isKing && !kingEngaged ? 0 : AI.approachKing) * aggression;
  const curNear = nearestDist(u.x, u.y);
  const curKing = kingDist(u.x, u.y);

  const alliesAround = (x: number, y: number) => {
    let c = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (!inBounds(nx, ny)) continue;
      const o = ctx.at(nx, ny);
      if (o && o !== u && o.team === u.team) c++;
    }
    return c;
  };

  const positional = (x: number, y: number, stiff: number) => {
    let s = 0;
    const cap = AI.approachCap;
    s += Math.max(-cap, Math.min(cap, curNear - nearestDist(x, y))) * approachW;
    s += Math.max(-cap, Math.min(cap, curKing - kingDist(x, y))) * approachKW;
    s += bestOpportunity(ctx, u, x, y) * AI.opportunity;
    s -= dangerCost(threat[idx(x, y)] * (1 + stiff * 0.5), u, selfValue, risk);
    s -= stiff * AI.stiffCost;
    if (isKing) s += alliesAround(x, y) * AI.kingHuddle;
    if (inPromoZone(def, u.team, x)) {
      const gain = Math.max(...def.promoteTo!.map((p) => PIECES[p].value)) - def.value;
      s += gain * AI.promote;
    }
    return s;
  };

  let best: Action = actions[0];
  let bestScore = -Infinity;
  for (const a of actions) {
    let s: number;
    if (a.kind === 'wait') {
      s = -dangerCost(threat[idx(u.x, u.y)], u, selfValue, risk) + (isKing ? alliesAround(u.x, u.y) * AI.kingHuddle : 0);
      s += bestOpportunity(ctx, u, u.x, u.y) * AI.opportunity * 0.5;
    } else if (a.kind === 'move') {
      s = positional(a.x, a.y, a.slide ? STIFF_PER_SQUARE * a.dist : 0);
    } else {
      const dmg = a.mode === 'slide' ? slideDamage(def, a.dist) : def.stepAtk;
      const stiff = a.mode === 'slide' ? STIFF_PER_SQUARE * a.dist : 0;
      s = attackValue(dmg, a.target) * aggression;
      // 攻撃後の位置の危険（倒せる相手からの脅威は差し引かない簡易評価）
      s -= dangerCost(threat[idx(a.endX, a.endY)] * (1 + stiff * 0.5), u, selfValue, risk);
      s -= stiff * AI.stiffCost * 0.5;
      s += 2; // 攻撃そのものを少し好む
    }
    s += ctx.rng.next() * AI.noise;
    if (s > bestScore) {
      bestScore = s;
      best = a;
    }
  }
  return best;
}
