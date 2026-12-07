// 全駒共通の行動AI。
// 取りうる行動をすべて列挙し、「得られるもの − 危険」を点数化して最も高い行動を選ぶ。
import { BOARD_SIZE, PIECES, ROYAL_VALUE, STIFF_PER_SQUARE, type PieceDef } from './pieces';
import { canAct, canBeHealed, defOf, forwardSign, generateActions, inBounds, isCounted, isTargetable, royalTrait, slideDamage, toWorld, type BoardLike } from './rules';
import { RICH, devotionTarget, lastColumn, promotionGain, promotionOf } from './abilities';
import type { Rng } from './rng';
import type { Action, RuleSet, Tile, Unit } from './types';

export interface AiContext extends BoardLike {
  readonly units: Unit[];
  readonly time: number;
  readonly rng: Rng;
  readonly rule: RuleSet;
  readonly tiles: readonly Tile[];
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
  /**
   * 前にしか進めない駒（歩兵・香車・桂馬・ポーン・パダーティ）の調整。
   * 成りを目指して前進する重み（1列あたり、成りで得る価値に比例して増える）
   */
  promoPull: 1.5,
  /** 上記のうち、前方に戦う相手がいて攻撃も受けていない平時の倍率 */
  promoPullCalm: 0.25,
  /** 攻撃を受けているのに立ち止まることへの追加の危険評価（倍率） */
  stuckUnderFire: 0.8,
  /** 成れず、以後どこへも動けなくなるマスへ進むことのコスト */
  deadEnd: 30,
  /** 成ると負けにつながる（開拓で王駒のみになる）ときの成りの価値 */
  badPromotion: -40,
  /** 【献身】の対象へ近づく重み（1マスあたり） */
  devotionPull: 1.2,
  /** 行動選択のゆらぎ */
  noise: 1.5,
  /** この時間を過ぎると徐々に攻撃的になる */
  aggressionStart: 50,
  aggressionRamp: 30,
};

const N = BOARD_SIZE;
const idx = (x: number, y: number) => y * N + x;
const cheb = (ax: number, ay: number, bx: number, by: number) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

/** 倒すと終局する敵（敵チーム最後の王駒以外の駒）。chooseAction ごとに更新 */
let decisive: Unit | null = null;

const unitValue = (t: Unit) => (t.isKing ? ROYAL_VALUE : PIECES[t.kind].value);

/** 【獅子の先制】src が t を攻撃するときのダメージ倍率 */
function lionMul(src: Unit, t: Unit): number {
  let m = 1;
  if (royalTrait(src).lion && t.isKing) m *= RICH.lionAttack;
  if (royalTrait(t).lion && src.isKing) m *= RICH.lionGuard;
  return m;
}

/** 駒 t に dmg を与えることの価値（【献身】で契約した駒は2体分） */
function attackValue(dmg: number, t: Unit, src?: Unit): number {
  if (src) dmg *= lionMul(src, t);
  const members = t.bond ? t.bond.members : [t];
  let tv = 0;
  for (const m of members) tv += unitValue(m);
  let v = (Math.min(dmg, t.hp) / t.maxHp) * tv;
  if (dmg >= t.hp) {
    for (const m of members) v += m.isKing || m === decisive ? AI.kingKillBonus : unitValue(m) * AI.killBonus;
  }
  return v;
}

/** 前方にしか移動できない駒か */
export function isForwardOnly(def: PieceDef): boolean {
  const moves = def.steps.concat(def.slides);
  return moves.length > 0 && moves.every((v) => v[0] > 0);
}

/** (x,y) から、盤内に1つでも移動先（占有は無視）があるか */
function hasAnyMoveFrom(def: PieceDef, team: Unit['team'], x: number, y: number): boolean {
  return def.steps.concat(def.slides).some((v) => {
    const [dx, dy] = toWorld(v, team);
    return inBounds(x + dx, y + dy);
  });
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
    if (e.team === mover.team || !canAct(e)) continue;
    const trait = royalTrait(e);
    const def = defOf(e);
    // 自分より先に動く敵ほど脅威（【獅子の先制】の倍率も反映）
    const w = (e.cd <= myNext ? 1 : 0.5) * lionMul(e, mover);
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
        if (blocked(x, y)) {
          if (trait.passAllies && ctx.at(x, y)!.team === e.team) continue; // 【海峡渡り】味方は飛び越える
          break;
        }
      }
    }
  }
  return map;
}

/** u が (px,py) にいるとき、次の行動で得られる最大の攻撃価値 */
function bestOpportunity(ctx: AiContext, u: Unit, px: number, py: number): number {
  const def = defOf(u);
  const { passAllies } = royalTrait(u);
  let best = 0;
  if (u.canMend) {
    // 【灯篭】回復できる味方の近くにいることの価値
    for (const v of def.steps) {
      const [dx, dy] = toWorld(v, u.team);
      const x = px + dx, y = py + dy;
      if (!inBounds(x, y)) continue;
      const a = ctx.at(x, y);
      if (a && a !== u && a.team === u.team && canBeHealed(a)) best = Math.max(best, healValue(a, RICH.lamplightHeal));
    }
  }
  const enemyAt = (x: number, y: number) => {
    const o = ctx.at(x, y);
    return o && o !== u && o.team !== u.team && isTargetable(o) ? o : null;
  };
  for (const v of def.steps.concat(def.extraAttacks)) {
    const [dx, dy] = toWorld(v, u.team);
    const x = px + dx, y = py + dy;
    if (!inBounds(x, y)) continue;
    const t = enemyAt(x, y);
    if (t) best = Math.max(best, attackValue(def.stepAtk, t, u));
  }
  for (const v of def.slides) {
    const [dx, dy] = toWorld(v, u.team);
    for (let k = 1; ; k++) {
      const x = px + dx * k, y = py + dy * k;
      if (!inBounds(x, y)) break;
      const o = ctx.at(x, y);
      if (!o || o === u) continue;
      if (o.team === u.team && passAllies) continue;
      if (o.team !== u.team && isTargetable(o)) best = Math.max(best, attackValue(slideDamage(def, k - 1), o, u));
      break;
    }
  }
  return best;
}

/** 味方 a を amount 回復することの価値（契約した駒は2体分） */
function healValue(a: Unit, amount: number): number {
  const members = a.bond ? a.bond.members : [a];
  let v = 0;
  for (const m of members) v += unitValue(m);
  return (Math.min(amount, a.maxHp - a.hp) / a.maxHp) * v * 1.5;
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
  const isKing = u.isKing;
  // 攻撃できる敵だけを相手にする（開拓地・爆発待ちは除く）
  const enemies = ctx.units.filter((e) => e.team !== u.team && isTargetable(e));
  const enemyNonKings = enemies.filter((e) => !e.isKing && isCounted(e));
  decisive = enemyNonKings.length === 1 ? enemyNonKings[0] : null;
  // 自分が味方最後の王駒以外の駒なら、倒されると終局するので王駒並みに身を守る
  const lastStanding = !isKing && !ctx.units.some((a) => isCounted(a) && a.team === u.team && a !== u && !a.isKing);
  const selfValue = isKing || lastStanding ? AI.kingSelfValue : def.value;
  const aggression = 1 + Math.max(0, ctx.time - AI.aggressionStart) / AI.aggressionRamp;
  // 味方がほぼいなくなった王駒は前に出て戦う
  const allies = ctx.units.filter((a) => isCounted(a) && a.team === u.team && a !== u).length;
  const kingEngaged = isKing && (allies <= AI.kingEngageAllies || ctx.time > AI.aggressionStart);
  const risk = isKing
    ? AI.kingRisk / (kingEngaged ? AI.kingEngageRiskDiv * aggression : 1)
    : AI.risk / aggression;
  const threat = threatMap(ctx, u);

  const myKing = ctx.units.find((k) => k.alive && k.team === u.team && k.isKing);
  const enemyKing = enemies.find((k) => k.isKing);

  // 接近の目標距離：最も近い敵（自王に迫る敵ほど近いとみなす）と敵王
  const fwdOnly = isForwardOnly(def);
  const fs = forwardSign(u.team);
  const nearestDist = (x: number, y: number) => {
    let d = Infinity;
    for (const e of enemies) {
      // 前にしか進めない駒は、自分より前にいる敵だけを目標にする
      if (fwdOnly && (e.x - x) * fs < 1) continue;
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

  // 成りで得られる価値（成り先が複数なら平均）。開拓で王駒のみになってしまう場合は避ける
  const promo = u.promoKind ? promotionOf(ctx.rule, u.promoKind) : null;
  let promoGain = promo ? promotionGain(ctx.rule, u.promoKind!) : 0;
  if (promo?.id === 'cultivate' && lastStanding) promoGain = AI.badPromotion;
  const promoCol = lastColumn(u.team);
  // 「やることが無い（前方に敵がいない）」か「攻撃を受けているのに反撃できない」状態
  const hereThreat = threat[idx(u.x, u.y)];
  const helpless = fwdOnly && (!Number.isFinite(curNear) || (hereThreat > 0 && bestOpportunity(ctx, u, u.x, u.y) === 0));
  const delta = (a: number, b: number) => (a === b ? 0 : Math.max(-AI.approachCap, Math.min(AI.approachCap, a - b)));

  // 【献身】の対象
  const devotee = promo?.trigger === 'adjacent' ? devotionTarget(ctx.rule, u, ctx.units) : null;
  /** この移動・突進で成りの条件を満たすか */
  const promotesBy = (x: number, y: number) => {
    if (!promo || promoGain <= 0) return false;
    switch (promo.trigger) {
      case 'lastColumn': return x === promoCol;
      case 'adjacent': return !!devotee && cheb(x, y, devotee.x, devotee.y) <= 1;
      default: return false;
    }
  };

  // 敵の水脈（止まると踏む）
  const veins = new Set<number>();
  for (const f of ctx.tiles) if (f.kind === 'vein' && f.team !== u.team && f.until > ctx.time) veins.add(idx(f.x, f.y));
  const veinCost = (x: number, y: number) => (veins.has(idx(x, y)) ? dangerCost(RICH.veinDamage, u, selfValue, risk) + 1 : 0);

  const positional = (x: number, y: number, stiff: number) => {
    let s = -veinCost(x, y);
    const cap = AI.approachCap;
    s += delta(curNear, nearestDist(x, y)) * approachW;
    s += Math.max(-cap, Math.min(cap, curKing - kingDist(x, y))) * approachKW;
    s += bestOpportunity(ctx, u, x, y) * AI.opportunity;
    s -= dangerCost(threat[idx(x, y)] * (1 + stiff * 0.5), u, selfValue, risk);
    s -= stiff * AI.stiffCost;
    if (isKing) s += alliesAround(x, y) * AI.kingHuddle;
    const promotes = promotesBy(x, y);
    if (promotes) s += promoGain * AI.promote;
    else if (devotee) s += delta(cheb(u.x, u.y, devotee.x, devotee.y), cheb(x, y, devotee.x, devotee.y)) * AI.devotionPull;
    else if (promo && promoGain < 0 && x === promoCol) s += promoGain;
    if (fwdOnly && promoGain > 0) {
      // 成りを目指して前へ
      s += (x - u.x) * fs * AI.promoPull * (helpless ? 1 : AI.promoPullCalm) * (1 + promoGain / 20);
    }
    if (!promotes && !hasAnyMoveFrom(def, u.team, x, y)) s -= AI.deadEnd;
    return s;
  };

  let best: Action = actions[0];
  let bestScore = -Infinity;
  for (const a of actions) {
    let s: number;
    if (a.kind === 'wait') {
      const hereDanger = dangerCost(hereThreat, u, selfValue, risk);
      s = -hereDanger + (isKing ? alliesAround(u.x, u.y) * AI.kingHuddle : 0);
      // 前にしか進めない駒が攻撃を受けながら立ち止まるのは避ける
      if (helpless) s -= hereDanger * AI.stuckUnderFire;
      s += bestOpportunity(ctx, u, u.x, u.y) * AI.opportunity * 0.5;
    } else if (a.kind === 'move') {
      s = positional(a.x, a.y, a.slide ? STIFF_PER_SQUARE * a.dist : 0);
    } else if (a.kind === 'heal') {
      s = healValue(a.target, RICH.lamplightHeal) * aggression + 1;
      s -= dangerCost(hereThreat, u, selfValue, risk) * 0.5;
    } else {
      const dmg = a.mode === 'slide' ? slideDamage(def, a.dist) : def.stepAtk;
      const stiff = a.mode === 'slide' ? STIFF_PER_SQUARE * a.dist : 0;
      s = attackValue(dmg, a.target, u) * aggression;
      // 攻撃後の位置の危険（倒せる相手からの脅威は差し引かない簡易評価）
      s -= dangerCost(threat[idx(a.endX, a.endY)] * (1 + stiff * 0.5), u, selfValue, risk);
      if (a.mode === 'slide' && a.dist > 0) s -= veinCost(a.endX, a.endY);
      s -= stiff * AI.stiffCost * 0.5;
      s += 2; // 攻撃そのものを少し好む
      if (a.mode === 'slide' && a.dist > 0 && promotesBy(a.endX, a.endY)) s += promoGain * AI.promote;
    }
    s += ctx.rng.next() * AI.noise;
    if (s > bestScore) {
      bestScore = s;
      best = a;
    }
  }
  return best;
}
