// 全駒共通の行動AI。
// 取りうる行動をすべて列挙し、「得られるもの − 危険」を点数化して最も高い行動を選ぶ。
import { BOARD_SIZE, PIECES, ROYAL_VALUE, STIFF_PER_SQUARE, WAIT_FACTOR, type PieceDef } from './pieces';
import {
  KNIGHT_JUMPS, ORTHO4, aimLightning, blessCells, cutCells, gatePath, attackMultiplier, canAct, canBeHealed, cannonTargets, blazeCells, chattyFactor, dashPath, defOf, evokeTargets, foesOn, lightningCells, lightningDamageAt, strikeLine, waveDamage, waveStreams, forwardSign, galeCells, galeDamage, generateActions, hailCells, hasAdjacentMove, inBounds,
  hasTech, isCounted, isTargetable, techFor, onSunLine, royalTrait, slideDamage, slideLine, toWorld, type BoardLike,
} from './rules';
import { boardHeight, boardWidth, farColumn } from './bounds';
import { PAWN_CLASS, RICH, SPELLS, devotionTarget, inPromotionZone, promotionGain, unitPromotion } from './abilities';
import type { Rng } from './rng';
import type { Action, RuleSet, Team, Tile, Unit } from './types';

export interface AiContext extends BoardLike {
  readonly units: Unit[];
  readonly time: number;
  readonly rng: Rng;
  readonly rule: RuleSet;
  readonly tiles: readonly Tile[];
  /** 【夜の足音】【朝の眼差し】【陽光】 */
  nightOwner(team: Team): Unit | null;
  darkCells(owner: Team): number[];
  darknessDamage(): number;
  morningOwner(team: Team): Unit | null;
  sanctuaryAt(team: Team, x: number, y: number): boolean;
  sanctuaryFresh(u: Unit): boolean;
  /** 「星喰い」点滅中のマス */
  readonly pendingCut: { cells: [number, number][] } | null;
  /** 【鬼神の一撃】予告中の斬撃 */
  readonly onslaughts: readonly { src: Unit; lines: [number, number][][] }[];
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
  /** 【献身】で王駒と契約した駒が相方のそばにいる重み（1マスあたり） */
  /** 【献身】の対象へ近づく重み（1マスあたり） */
  devotionPull: 1.2,
  /** 【お喋り】倍率が 1.0 上がることの価値 */
  chattyValue: 25,
  /** 【朝の眼差し】聖域で回復することの価値（回復の価値に対する倍率） */
  sanctuary: 1,
  /** 【陽光】待機で回復することの価値（回復の価値に対する倍率） */
  sunshineWait: 1,
  /** 【陽光】傷ついた駒が陽光の届くマスへ移る重み（失ったHPの割合に掛ける） */
  sunshineLine: 3,
  /** 【フルオート・タレット】タレットを置くこと自体の価値 */
  turretPlace: 10,
  /** 【クリスタル・ハイファイブ】駒に重なって身を守ることの価値／味方の動きを止めてしまうことのコスト */
  /** 【スタミナ・デリバリー】行動ゲージを速めることの価値／傷ついた駒が配達の届くマスへ移る重み */
  deliveryHaste: 4,
  /** 【無縫の稲妻】溜め始めに移動するとき、稲妻の当たり具合を重視する度合い */
  unleashAim: 1,
  deliveryLine: 2,
  /** 「喚起」ポーン格1体の行動ゲージを速める／遅くすることの価値（効果が残っている分は割り引く） */
  evokePawn: 4,
  /** 法術で法力を1支払うことのコスト（大技を修得している駒が小技に使う場合は rulumSave 倍） */
  rulumPerR: 2.5,
  rulumSave: 1.6,
  /** 「劫火」残火を1マス作ることの価値 */
  emberCell: 1.5,
  /** 「祝宴」花畑を1マス咲かせることの価値（前回の花畑が消える分は差し引く） */
  flowerCell: 1.2,
  /** 行動選択のゆらぎ */
  noise: 1.5,
  /** この時間を過ぎると徐々に攻撃的になる */
  aggressionStart: 50,
  aggressionRamp: 30,
};

const N = BOARD_SIZE;
const idx = (x: number, y: number) => y * N + x;
const cheb = (ax: number, ay: number, bx: number, by: number) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

/** 倒すと終局する敵（王駒の最後の1体、敵チーム最後の王駒以外の駒など）。chooseAction ごとに更新 */
let decisive: Set<Unit> = new Set();

/** team の駒 t が倒れると team の負けになるか（王駒が残らない／生き残りが王駒1体だけになる） */
function losesWithout(units: readonly Unit[], t: Unit): boolean {
  const rest = units.filter((a) => a !== t && a.team === t.team && isCounted(a));
  const kings = rest.filter((a) => a.isKing).length;
  return kings === 0 || (rest.length === 1 && kings === 1);
}

const unitValue = (t: Unit) => (t.isKing ? ROYAL_VALUE : defOf(t).value);

/** 【献身】t の代わりにダメージを受ける銀将（いなければ null） */
function guardOf(t: Unit): Unit | null {
  const g = t.guardedBy;
  return g && g.alive && g.team === t.team && isTargetable(g) ? g : null;
}

/** 駒 t に dmg を与えることの価値（【献身】で守られていれば、代わりに受ける銀将への価値） */
function attackValue(dmg: number, t: Unit): number {
  t = guardOf(t) ?? t;
  let v = (Math.min(dmg, t.hp) / t.maxHp) * unitValue(t);
  if (dmg >= t.hp) v += decisive.has(t) ? AI.kingKillBonus : unitValue(t) * AI.killBonus;
  return v;
}

/** 【無縫の稲妻】(x,y) から放つ稲妻の価値（巻き込む敵への価値 − 巻き込む味方の損失） */
function lightningValue(ctx: AiContext, u: Unit, x: number, y: number): number {
  const dir = aimLightning(ctx, u, x, y, u.channel?.dir);
  let v = 0;
  for (const [cx, cy] of lightningCells(x, y, dir, RICH.unleashWidth)) {
    const o = ctx.at(cx, cy);
    if (!o || o === u || !isTargetable(o)) continue;
    const dmg = lightningDamageAt(x, y, dir, cx, cy);
    if (o.team !== u.team) v += attackValue(dmg, o);
    else if (isCounted(o)) v -= Math.min(dmg, o.hp) / o.maxHp * unitValue(o) * (1 + AI.killBonus);
  }
  return v;
}

/** 「喚起」を使うことの価値（対象がいなければ 0） */
function evokeValue(ctx: AiContext, u: Unit): number {
  const { allies, foes } = evokeTargets(ctx.units, u);
  const fresh = (until: number | undefined) => 1 - Math.max(0, Math.min(1, ((until ?? 0) - ctx.time) / RICH.evokeDuration));
  let v = 0;
  for (const a of allies) v += AI.evokePawn * fresh(a.evokeHasteUntil);
  for (const e of foes) v += AI.evokePawn * fresh(e.evokeSlowUntil);
  return v;
}

/** 前方にしか移動できない駒か */
export function isForwardOnly(def: PieceDef): boolean {
  const moves = def.steps.concat(def.slides);
  return moves.length > 0 && moves.every((v) => v[0] > 0);
}

/** (x,y) から、盤内に1つでも移動先（占有は無視）があるか */
function hasAnyMoveFrom(def: PieceDef, team: Unit['team'], x: number, y: number, rich = false): boolean {
  if (def.warp) return true;
  // 隣接マスへ動けない駒は、最奥の1列手前から最奥へ1マス進める（リッチルール）
  if (rich && def.steps.length > 0 && !hasAdjacentMove(def) && x + forwardSign(team) === farColumn(team)) return true;
  return def.steps.concat(def.slides).some((v) => {
    const [dx, dy] = toWorld(v, team);
    return inBounds(x + dx, y + dy);
  });
}

/** 突進で i マス進んでから当てたときのダメージ（【壁蹴り】【圧倒】込み） */
function slideHit(u: Unit, i: number, bounced: boolean, dx: number, dy: number): number {
  let d = slideDamage(defOf(u), i);
  if (bounced) d *= RICH.wallKickSlide;
  if (i > 0 && techFor(u, 'overwhelm', dx, dy)) d *= 1 + RICH.overwhelmBonus;
  return d;
}

/** 行動 a の攻撃で与えるダメージの見積もり */
function attackDamage(ctx: AiContext, u: Unit, a: Extract<Action, { kind: 'attack' }>): number {
  const mul = attackMultiplier(ctx, u);
  if (a.mode === 'cannon') return RICH.cannonDamage * mul;
  if (a.mode === 'slide') return slideHit(u, a.dist, !!a.via, a.target.x - u.x, a.target.y - u.y) * mul * (a.snap ? RICH.snapRatio : 1);
  return defOf(u).stepAtk * mul;
}

/** 【マタタビ・アクロバット】(fx,fy) から (tx,ty) へ moved マス動いたときに突風が当たる敵と、突風の距離 */
function gustHits(ctx: AiContext, u: Unit, fx: number, fy: number, tx: number, ty: number, moved: number): { e: Unit; d: number }[] {
  const out: { e: Unit; d: number }[] = [];
  const sx = Math.sign(tx - fx), sy = Math.sign(ty - fy);
  for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    if (dx === sx && dy === sy) continue;
    for (let j = 1; j <= moved; j++) {
      const x = fx + dx * j, y = fy + dy * j;
      if (!inBounds(x, y)) break;
      const o = ctx.at(x, y);
      if (!o || o === u) continue;
      if (o.team !== u.team && isTargetable(o)) out.push({ e: o, d: j });
      break;
    }
  }
  return out;
}
const gustValue = (ctx: AiContext, u: Unit, fx: number, fy: number, tx: number, ty: number, moved: number) =>
  gustHits(ctx, u, fx, fy, tx, ty, moved).reduce((acc, { e, d }) => acc + attackValue(RICH.gustDamage * (1 + RICH.gustPerCell * (d - 1)), e), 0);

/** 敵 e の脅威の重み（mover より先に動く敵ほど脅威） */
const threatWeight = (e: Unit, mover: Unit) => (e.cd <= defOf(mover).interval ? 1 : 0.5);

/** 敵 e が (ex,ey) にいるとき、次の行動で各マスに与えうるダメージを map に足す（mover と e 自身は障害物とみなさない） */
function addThreat(ctx: AiContext, map: Float32Array, e: Unit, ex: number, ey: number, mover: Unit, w: number) {
  const trait = royalTrait(e);
  const def = defOf(e);
  // 【手管】【お喋り】の攻撃力の倍率
  w *= attackMultiplier(ctx, e, ex, ey);
  const blocked = (x: number, y: number) => {
    const o = ctx.at(x, y);
    return o !== null && o !== mover && o !== e;
  };
  for (const v of def.steps.concat(def.extraAttacks)) {
    const [dx, dy] = toWorld(v, e.team);
    const x = ex + dx, y = ey + dy;
    if (inBounds(x, y)) map[idx(x, y)] += def.stepAtk * w;
  }
  for (const v of def.slides) {
    const [dx, dy] = toWorld(v, e.team);
    const { cells, bounce } = slideLine(ex, ey, dx, dy, techFor(e, 'wallKick', dx, dy));
    for (let i = 0; i < cells.length; i++) {
      const [x, y] = cells[i];
      map[idx(x, y)] += slideHit(e, i, bounce >= 0 && i >= bounce, dx, dy) * w;
      if (blocked(x, y)) {
        if (trait.passAllies && ctx.at(x, y)!.team === e.team) continue; // 【海峡渡り】味方は飛び越える
        break;
      }
    }
  }
  // 【シークレット・サーカス】突進の途中の各マスから、ずれた位置の2マスへ
  if (trait.snap) {
    for (const v of def.slides) {
      const [dx, dy] = toWorld(v, e.team);
      const { cells, bounce } = slideLine(ex, ey, dx, dy, techFor(e, 'wallKick', dx, dy));
      for (let i = 0; i < cells.length; i++) {
        const [x, y] = cells[i];
        if (blocked(x, y)) break;
        const b = bounce >= 0 && i >= bounce;
        const cdx = b ? cells[bounce][0] - cells[bounce - 1][0] : dx, cdy = b ? cells[bounce][1] - cells[bounce - 1][1] : dy;
        const d = slideHit(e, i + 1, b, dx, dy) * RICH.snapRatio * w;
        for (const [sx, sy] of [[x + cdx, y], [x, y + cdy]]) if (inBounds(sx, sy)) map[idx(sx, sy)] += d;
      }
    }
  }
  // 【砲撃】上下左右の最も近い駒まで届く
  if (hasTech(e, 'cannon')) {
    for (const [dx, dy] of ORTHO4) {
      for (let x = ex + dx, y = ey + dy; inBounds(x, y); x += dx, y += dy) {
        map[idx(x, y)] += RICH.cannonDamage * w;
        if (blocked(x, y)) break;
      }
    }
  }
}

/**
 * 敵（mover の敵）が次の行動で各マスに与えうるダメージの見積もり。
 * mover 自身は盤上から取り除いた状態で計算する（自分の元いたマスは空きとみなす）。
 */
function threatMap(ctx: AiContext, mover: Unit): Float32Array {
  const map = new Float32Array(N * N);
  for (const e of ctx.units) {
    if (e.team === mover.team || !canAct(e)) continue;
    addThreat(ctx, map, e, e.x, e.y, mover, threatWeight(e, mover));
  }
  // 【無縫の稲妻】溜め中の稲妻の範囲（敵味方を問わない）
  for (const q of ctx.units) {
    if (!q.channel || !q.alive || q === mover) continue;
    for (const [x, y] of lightningCells(q.x, q.y, q.channel.dir, RICH.unleashWidth)) map[idx(x, y)] += lightningDamageAt(q.x, q.y, q.channel.dir, x, y);
  }
  // 【鬼神の一撃】予告された線（敵の斬撃だけが当たる）
  for (const o of ctx.onslaughts) {
    if (o.src.team === mover.team) continue;
    for (const line of o.lines) for (const [x, y] of line) map[idx(x, y)] += RICH.onslaughtDamage;
  }
  // 「劫火」敵の残火・「祝宴」敵の花畑（入ると傷つくので、今いるマスは除く）
  for (const f of ctx.tiles) {
    if (f.kind === 'vein' || f.team === mover.team || (f.x === mover.x && f.y === mover.y)) continue;
    map[idx(f.x, f.y)] += f.kind === 'ember' ? RICH.emberDamage : RICH.flowerDamage;
  }
  // 「星喰い」点滅中のマス（消えると、ポーン格などは倒れ、それ以外はダメージを受ける。王位を持っていれば移されるだけ）
  if (ctx.pendingCut && !mover.isKing) {
    const d = vanishes(mover) ? mover.hp + 1 : RICH.cutDamage;
    for (const [x, y] of ctx.pendingCut.cells) map[idx(x, y)] += d;
  }
  // 【夜の足音】夜の暗闇（入ったときだけ傷つくので、今いるマスは除く）
  const night = ctx.rule === 'rich' ? ctx.nightOwner(mover.team) : null;
  if (night) {
    const d = ctx.darknessDamage();
    const here = idx(mover.x, mover.y);
    for (const i of ctx.darkCells(night.team)) if (i !== here) map[i] += d;
  }
  return map;
}

/** 「星喰い」で消えるマスにいたら倒れた扱いで消える駒か */
function vanishes(t: Unit): boolean {
  return !t.isKing && t.bombAt === undefined && (PAWN_CLASS.includes(t.kind) || t.kind === 'CV' || t.kind === 'FR');
}

/** 「星喰い」axis を選んだときの価値（巻き込む敵への価値 − 巻き込む味方の損失） */
function worldCutValue(ctx: AiContext, u: Unit, axis: 'v' | 'h'): number {
  let v = 0;
  for (const [x, y] of cutCells(axis)) {
    const o = ctx.at(x, y);
    if (!o || o.isKing) continue;
    const foe = o.team !== u.team;
    let gain: number;
    if (vanishes(o)) gain = o.kind === 'CV' ? RICH.cultivateValue : o.kind === 'FR' ? 2 : foe ? attackValue(o.hp + 1, o) : unitValue(o) * (1 + AI.killBonus);
    else if (!isTargetable(o)) gain = 0;
    else gain = foe ? attackValue(RICH.cutDamage, o) : (Math.min(RICH.cutDamage, o.hp) / o.maxHp) * unitValue(o) + (RICH.cutDamage >= o.hp ? unitValue(o) * AI.killBonus : 0);
    v += foe ? gain : -gain;
  }
  return v;
}

/** cells にいる、u が攻撃できる敵（skip は除く）。【跳弾】【鎌鼬】【氷雨】の見積もり用 */
function foesAt(ctx: AiContext, u: Unit, cells: [number, number][], skip?: Unit): Unit[] {
  const out: Unit[] = [];
  for (const [x, y] of cells) {
    const o = ctx.at(x, y);
    if (o && o !== u && o !== skip && o.team !== u.team && isTargetable(o)) out.push(o);
  }
  return out;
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
  const mul = attackMultiplier(ctx, u, px, py);
  const enemyAt = (x: number, y: number) => {
    const o = ctx.at(x, y);
    return o && o !== u && o.team !== u.team && isTargetable(o) ? o : null;
  };
  for (const v of def.steps.concat(def.extraAttacks)) {
    const [dx, dy] = toWorld(v, u.team);
    const x = px + dx, y = py + dy;
    if (!inBounds(x, y)) continue;
    const t = enemyAt(x, y);
    if (t) best = Math.max(best, attackValue(def.stepAtk * mul, t));
  }
  for (const v of def.slides) {
    const [dx, dy] = toWorld(v, u.team);
    const { cells, bounce } = slideLine(px, py, dx, dy, techFor(u, 'wallKick', dx, dy));
    for (let i = 0; i < cells.length; i++) {
      const o = ctx.at(cells[i][0], cells[i][1]);
      if (!o || o === u) continue;
      if (o.team === u.team && passAllies) continue;
      if (o.team !== u.team && isTargetable(o)) best = Math.max(best, attackValue(slideHit(u, i, bounce >= 0 && i >= bounce, dx, dy) * mul, o));
      break;
    }
  }
  // 【砲撃】
  if (hasTech(u, 'cannon')) {
    for (const t of cannonTargets(ctx, u, px, py)) best = Math.max(best, attackValue(RICH.cannonDamage * mul, t));
  }
  return best;
}

/** 味方 a を amount 回復することの価値 */
function healValue(a: Unit, amount: number): number {
  return (Math.min(amount, a.maxHp - a.hp) / a.maxHp) * unitValue(a) * 1.5;
}

/** 危険（被ダメージ見積もり）を価値に換算 */
function dangerCost(dmg: number, u: Unit, selfValue: number, risk: number): number {
  if (dmg <= 0) return 0;
  let c = (Math.min(dmg, u.hp) / u.maxHp) * selfValue * risk;
  if (dmg >= u.hp) c += selfValue * 0.8 * risk;
  return c;
}

/**
 * ゾンビ爆弾：歩き続ける間の行動。いちばん近い敵（緊急投薬なら味方）に、移動だけで近づく。
 * 近づける移動が無ければ待機する
 */
export function zombieAction(ctx: AiContext, u: Unit, toAllies: boolean): Action {
  const goals = ctx.units.filter((o) => o !== u && (toAllies ? o.team === u.team && isCounted(o) : o.team !== u.team && isTargetable(o)));
  const near = (x: number, y: number) => goals.reduce((m, o) => Math.min(m, Math.max(Math.abs(o.x - x), Math.abs(o.y - y))), Infinity);
  const now = near(u.x, u.y);
  let best: Action = { kind: 'wait' };
  let bestD = now;
  for (const a of generateActions(ctx, u)) {
    if (a.kind !== 'move') continue;
    const d = near(a.x, a.y);
    if (d < bestD) { best = a; bestD = d; }
  }
  return best;
}

export function chooseAction(ctx: AiContext, u: Unit): Action {
  const actions = generateActions(ctx, u);
  if (actions.length === 1) return actions[0];
  // 【フルオート・タレット】タレットは攻撃できる敵からランダムに選ぶ
  if (u.kind === 'TR') {
    const attacks = actions.filter((a) => a.kind === 'attack');
    return attacks.length ? ctx.rng.pick(attacks) : actions[0];
  }

  const def = defOf(u);
  const isKing = u.isKing;
  // 【献身】で守られている駒が受けるダメージは銀将に入る。王駒に守られている駒は王駒と同じように身を守る
  const guard = guardOf(u);
  const body = guard ?? u;
  const royalMind = isKing || !!guard?.isKing;
  // 攻撃できる敵だけを相手にする（開拓地・爆発待ちは除く）
  const enemies = ctx.units.filter((e) => e.team !== u.team && isTargetable(e));
  // 王駒は味方のものも含める（敵から狙われる危険の見積もりに使う）
  decisive = new Set(ctx.units.filter((e) => isCounted(e) && (e.isKing || e.team !== u.team) && losesWithout(ctx.units, e)));
  // 自分が倒されると終局する駒（味方最後の王駒以外の駒など）なら、王駒並みに身を守る
  const lastStanding = !isKing && losesWithout(ctx.units, u);
  const selfValue = royalMind || lastStanding ? AI.kingSelfValue : def.value;
  const aggression = 1 + Math.max(0, ctx.time - AI.aggressionStart) / AI.aggressionRamp;
  // 味方がほぼいなくなった王駒は前に出て戦う
  const allies = ctx.units.filter((a) => isCounted(a) && a.team === u.team && a !== u).length;
  const kingEngaged = royalMind && (allies <= AI.kingEngageAllies || ctx.time > AI.aggressionStart);
  const risk = royalMind
    ? AI.kingRisk / (kingEngaged ? AI.kingEngageRiskDiv * aggression : 1)
    : AI.risk / aggression;
  const threat = threatMap(ctx, u);

  // 二人王冠ルールでは王駒が2体いることがある：守るのはどちらも、狙うのは近い方
  const myKings = ctx.units.filter((k) => k.alive && k.team === u.team && k.isKing);
  const enemyKings = enemies.filter((k) => k.isKing);

  // 接近の目標距離：最も近い敵（自王に迫る敵ほど近いとみなす）と敵王
  const fwdOnly = isForwardOnly(def);
  const fs = forwardSign(u.team);
  const nearestDist = (x: number, y: number) => {
    let d = Infinity;
    for (const e of enemies) {
      // 前にしか進めない駒は、自分より前にいる敵だけを目標にする
      if (fwdOnly && (e.x - x) * fs < 1) continue;
      let de = cheb(x, y, e.x, e.y);
      if (!isKing && myKings.some((k) => cheb(e.x, e.y, k.x, k.y) <= 2)) de -= AI.defendKing;
      if (de < d) d = de;
    }
    return d;
  };
  const kingDist = (x: number, y: number) => (enemyKings.length ? Math.min(...enemyKings.map((k) => cheb(x, y, k.x, k.y))) : 0);
  const approachW = (royalMind && !kingEngaged ? 0.15 : AI.approachNearest) * aggression;
  const approachKW = (royalMind && !kingEngaged ? 0 : AI.approachKing) * aggression;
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
  const promo = unitPromotion(ctx.rule, u);
  let promoGain = promo ? promotionGain(u.mods?.promo === 'standard' ? 'standard' : ctx.rule, u.promoKind!) : 0;
  if (promo?.id === 'cultivate' && lastStanding) promoGain = AI.badPromotion;
  // 「やることが無い（前方に敵がいない）」か「攻撃を受けているのに反撃できない」状態
  const hereThreat = threat[idx(u.x, u.y)];
  const helpless = fwdOnly && (!Number.isFinite(curNear) || (hereThreat > 0 && bestOpportunity(ctx, u, u.x, u.y) === 0));
  const delta = (a: number, b: number) => (a === b ? 0 : Math.max(-AI.approachCap, Math.min(AI.approachCap, a - b)));
  const chattyNow = u.chatty ? chattyFactor(ctx, u) : 1;
  // 【朝の眼差し】朝に傷ついた駒が聖域へ入る価値
  const wounded = u.hp < u.maxHp && ctx.rule === 'rich';
  const sanctuaryGain = wounded && ctx.morningOwner(u.team) && ctx.sanctuaryFresh(u)
    ? healValue(u, u.maxHp * RICH.sanctuaryHeal) : 0;
  const sanctuaryBonus = (x: number, y: number) =>
    sanctuaryGain && (x !== u.x || y !== u.y) && ctx.sanctuaryAt(u.team, x, y) ? sanctuaryGain * AI.sanctuary : 0;
  // 「祝宴」傷ついた駒は味方の花畑を踏みに行く
  const flowerGain = wounded && isCounted(u) ? healValue(u, RICH.flowerHeal) : 0;
  const flowerBonus = (x: number, y: number) =>
    flowerGain && (x !== u.x || y !== u.y) && ctx.tiles.some((f) => f.kind === 'flower' && f.team === u.team && f.x === x && f.y === y) ? flowerGain : 0;
  // 【陽光】傷ついた駒は陽光の届くマスを好み、そこで待機して回復する
  const suns = wounded ? ctx.units.filter((h) => h !== u && h.sunshine && h.team === u.team && isCounted(h)) : [];
  const sunLit = (x: number, y: number) => suns.some((h) => onSunLine(h.x, h.y, x, y));
  const sunNow = sunLit(u.x, u.y);
  const missing = 1 - u.hp / u.maxHp;
  // 【スタミナ・デリバリー】傷ついた駒は、味方の白のルークから配達が届くマスを好む
  const couriers = wounded ? ctx.units.filter((r) => r !== u && r.team === u.team && canAct(r) && royalTrait(r).delivery) : [];
  const reachable = (x: number, y: number) => couriers.some((r) => {
    if (r.x !== x && r.y !== y) return false;
    const dx = Math.sign(x - r.x), dy = Math.sign(y - r.y);
    for (let cx = r.x + dx, cy = r.y + dy; cx !== x || cy !== y; cx += dx, cy += dy) {
      const o = ctx.at(cx, cy);
      if (o && o !== u) return false;
    }
    return true;
  });
  const reachNow = couriers.length > 0 && reachable(u.x, u.y);
  // 【マキヅノ・インパクト】崩落1回の期待値（落石のマスはランダム）
  const bull = royalTrait(u).bullfight;
  const collapseValue = bull
    ? enemies.reduce((acc, e) => acc + attackValue(RICH.rockDamage, e), 0) * RICH.rockCells / (boardWidth() * boardHeight()) : 0;
  const gusty = !!royalTrait(u).gust;

  // 【献身】の対象
  const devotee = promo?.trigger === 'adjacent' ? devotionTarget(ctx.rule, u, ctx.units) : null;
  /** この移動・突進で成りの条件を満たすか */
  const promotesBy = (x: number, y: number) => {
    if (!promo || promoGain <= 0) return false;
    switch (promo.trigger) {
      case 'lastColumn': return inPromotionZone(promo, u.team, x);
      case 'adjacent': return !!devotee && cheb(x, y, devotee.x, devotee.y) <= 1;
      default: return false;
    }
  };

  // 水脈は「潜んでいる」ので、敵のAIには見えていない扱い（避けない）
  const positional = (x: number, y: number, stiff: number) => {
    let s = 0;
    const cap = AI.approachCap;
    s += delta(curNear, nearestDist(x, y)) * approachW;
    s += Math.max(-cap, Math.min(cap, curKing - kingDist(x, y))) * approachKW;
    s += bestOpportunity(ctx, u, x, y) * AI.opportunity;
    s -= dangerCost(threat[idx(x, y)] * (1 + stiff * 0.5), body, selfValue, risk);
    s -= stiff * AI.stiffCost;
    if (isKing) s += alliesAround(x, y) * AI.kingHuddle;
    // 【お喋り】味方に囲まれたマスに居座る
    if (u.chatty) s += (chattyFactor(ctx, u, x, y) - chattyNow) * AI.chattyValue;
    s += sanctuaryBonus(x, y) + flowerBonus(x, y);
    if (wounded && sunLit(x, y) !== sunNow) s += (sunNow ? -1 : 1) * missing * AI.sunshineLine;
    if (couriers.length && reachable(x, y) !== reachNow) s += (reachNow ? -1 : 1) * missing * AI.deliveryLine;
    const promotes = promotesBy(x, y);
    if (promotes) s += promoGain * AI.promote;
    else if (devotee) s += delta(cheb(u.x, u.y, devotee.x, devotee.y), cheb(x, y, devotee.x, devotee.y)) * AI.devotionPull;
    else if (promo && promoGain < 0 && promo.trigger === 'lastColumn' && inPromotionZone(promo, u.team, x)) s += promoGain;
    if (fwdOnly && promoGain > 0) {
      // 成りを目指して前へ
      s += (x - u.x) * fs * AI.promoPull * (helpless ? 1 : AI.promoPullCalm) * (1 + promoGain / 20);
    }
    if (!promotes && !hasAnyMoveFrom(def, u.team, x, y, !!u.rich)) s -= AI.deadEnd;
    return s;
  };

  let best: Action = actions[0];
  let bestScore = -Infinity;
  for (const a of actions) {
    let s: number;
    if (a.kind === 'wait') {
      const hereDanger = dangerCost(hereThreat, body, selfValue, risk);
      s = -hereDanger + (isKing ? alliesAround(u.x, u.y) * AI.kingHuddle : 0);
      // 前にしか進めない駒が攻撃を受けながら立ち止まるのは避ける
      if (helpless) s -= hereDanger * AI.stuckUnderFire;
      s += bestOpportunity(ctx, u, u.x, u.y) * AI.opportunity * 0.5;
      if (sunNow) s += healValue(u, u.maxHp * RICH.sunshineRate * def.interval * WAIT_FACTOR) * AI.sunshineWait;
      if (u.channel) s += lightningValue(ctx, u, u.x, u.y) * AI.unleashAim;
    } else if (a.kind === 'move') {
      s = positional(a.x, a.y, a.warp ? def.interval * (RICH.warpFactor - 1) : a.slide || a.path ? STIFF_PER_SQUARE * a.dist : 0);
      // 【無縫の稲妻】溜め始めの間は、稲妻をよく当てられる位置へ動く
      if (u.channel) s += lightningValue(ctx, u, a.x, a.y) * AI.unleashAim;
      // 【クリスタル・ハイファイブ】中継点の敵へダメージ／味方を回復
      const r = a.relay;
      if (r) {
        if (r.team !== u.team) { if (isTargetable(r)) s += attackValue(RICH.relayDamage, r) * aggression; }
        else if (canBeHealed(r)) s += healValue(r, RICH.relayHeal);
      }
      // 【氷雨】【鎌鼬】移動で巻き込む敵
      if (techFor(u, 'hail', a.x - u.x, a.y - u.y) || (r && a.via && hasTech(u, 'hail'))) {
        const cells = r && a.via ? [...hailCells(u.x, u.y, a.via[0], a.via[1]), ...hailCells(a.via[0], a.via[1], a.x, a.y)] : hailCells(u.x, u.y, a.x, a.y);
        for (const e of new Set(foesAt(ctx, u, cells))) s += attackValue(RICH.hailDamage, e) * aggression;
      }
      if (techFor(u, 'gale', a.x - u.x, a.y - u.y)) {
        const d = galeDamage(RICH.galeBase, a.slide ? a.dist : cheb(u.x, u.y, a.x, a.y));
        for (const e of foesAt(ctx, u, galeCells(a.x, a.y))) s += attackValue(d, e) * aggression;
      }
      const moved = a.slide ? a.dist : cheb(u.x, u.y, a.x, a.y);
      if (gusty) s += gustValue(ctx, u, u.x, u.y, a.x, a.y, moved) * aggression;
      if (bull && moved >= 2 && !inBounds(a.x + Math.sign(a.x - u.x), a.y + Math.sign(a.y - u.y))) s += collapseValue * aggression;
    } else if (a.kind === 'deploy') {
      // 【フルオート・タレット】自身はその場に留まる
      s = -dangerCost(hereThreat, body, selfValue, risk) + (isKing ? alliesAround(u.x, u.y) * AI.kingHuddle : 0) + AI.turretPlace;
      let opp = 0;
      for (const [dx, dy] of KNIGHT_JUMPS) {
        const x = a.x + dx, y = a.y + dy;
        if (!inBounds(x, y)) continue;
        const o = ctx.at(x, y);
        if (o && o.team !== u.team && isTargetable(o)) opp = Math.max(opp, attackValue(PIECES.TR.stepAtk, o));
      }
      s += opp * 0.6;
      // 壊されやすいマスは避ける
      s -= Math.min(1, threat[idx(a.x, a.y)] / PIECES.TR.hp) * PIECES.TR.value * 0.5;
    } else if (a.kind === 'deliver') {
      // 【スタミナ・デリバリー】
      const t = a.target;
      const moved = a.mode === 'slide' ? a.dist : 0;
      const stiff = STIFF_PER_SQUARE * moved;
      const hasted = t.hasteUntil !== undefined && t.hasteUntil > ctx.time + 1;
      s = healValue(t, RICH.deliveryHeal * (1 + RICH.deliveryPerCell * moved)) + (hasted ? 0 : AI.deliveryHaste * (t.isKing ? 0.5 : 1));
      s -= dangerCost(threat[idx(a.endX, a.endY)] * (1 + stiff * 0.5), body, selfValue, risk);
      s -= stiff * AI.stiffCost;
    } else if (a.kind === 'spell') {
      const sp = SPELLS[a.spell];
      if (a.spell === 'evoke') {
        // 喚起：その場に留まって使う。効果を受ける駒がいなければ使わない
        const v = evokeValue(ctx, u);
        if (v <= 0) continue;
        s = v - dangerCost(hereThreat, body, selfValue, risk) + (isKing ? alliesAround(u.x, u.y) * AI.kingHuddle : 0);
      } else {
        // 支払う法力のコスト（大技を修得していれば、小技に使うのは控えめに）
        const saving = !sp.big && u.spells!.some((x) => SPELLS[x].big);
        const spend = sp.cost * AI.rulumPerR * (saving ? AI.rulumSave : 1);
        const gate = a.spell === 'gate' ? gatePath(ctx, u, a.dir!) : null;
        const dash = a.spell === 'slash' ? RICH.slashDist : a.spell === 'strike' ? RICH.strikeDist : gate ? Math.min(gate.cells.length, RICH.gateStiffCap) : 0;
        const stiff = (sp.big ? RICH.bigSpellStiff : 0) + STIFF_PER_SQUARE * dash;
        let hit = 0;
        const stay = (v: number) => v * aggression - spend - stiff * AI.stiffCost
          - dangerCost(hereThreat * (1 + stiff * 0.5), body, selfValue, risk) + (isKing ? alliesAround(u.x, u.y) * AI.kingHuddle : 0) + 2;
        if (gate) {
          // 神眼：移動手段としても使う
          if (gate.target) hit += attackValue(RICH.gateDamage, gate.target);
          s = (gate.x !== u.x || gate.y !== u.y ? positional(gate.x, gate.y, stiff) : -dangerCost(hereThreat * (1 + stiff * 0.5), body, selfValue, risk) - stiff * AI.stiffCost)
            + hit * aggression - spend + 2;
        } else if (a.spell === 'bless') {
          // 祝福：回復できる味方がいなければ使わない
          for (const c of blessCells(u.x, u.y)) {
            const t = ctx.at(c.x, c.y);
            if (t && t.team === u.team && canBeHealed(t)) hit += healValue(t, c.d <= 1 ? RICH.blessLarge : RICH.blessMedium);
          }
          if (hit <= 0) continue;
          s = stay(hit / aggression);
        } else if (a.spell === 'bloom') {
          // 祝宴：新しく咲く花畑から、消える前回の花畑を差し引く
          const old = ctx.tiles.filter((f) => f.kind === 'flower' && f.src === u).length;
          const n = Math.max(0, RICH.bloomCount - (u.bloomSpent ?? 0));
          hit = (n - old * 0.9) * AI.flowerCell;
          if (hit <= 0) continue;
          s = stay(hit / aggression);
        } else if (a.spell === 'worldCut') {
          // 星喰い：巻き込む敵の方が多いときだけ使う
          hit = worldCutValue(ctx, u, a.axis!);
          if (hit <= 0) continue;
          s = stay(hit);
        } else if (a.spell === 'slash' || a.spell === 'strike') {
          const n = a.spell === 'slash' ? RICH.slashDist : RICH.strikeDist;
          const cells = a.spell === 'slash' ? dashPath(u.x, u.y, a.dir!, n) : strikeLine(u.x, u.y, a.dir!, n);
          const d = a.spell === 'slash' ? RICH.slashDamage : RICH.strikeDamage;
          for (const e of foesOn(ctx, u, cells)) hit += attackValue(d, e);
          // 閃手は移動手段としても使えるが、閃撃は当たる敵がいなければ使わない
          if (a.spell === 'strike' && hit <= 0) continue;
          s = positional(a.x!, a.y!, stiff) + hit * aggression - spend + 2;
        } else {
          if (a.spell === 'blaze' || a.spell === 'inferno') {
            const { core, sparks } = blazeCells(u.x, u.y, a.dir!, a.spell === 'inferno');
            for (const e of foesOn(ctx, u, [core])) hit += attackValue(RICH.blazeCore, e);
            for (const e of foesOn(ctx, u, sparks)) hit += attackValue(RICH.blazeSpark, e);
            if (a.spell === 'inferno' && hit > 0) {
              for (const [x, y] of [core, ...sparks]) if (!ctx.tiles.some((f) => f.kind === 'ember' && f.x === x && f.y === y)) hit += AI.emberCell;
            }
          } else {
            for (const w of waveStreams(ctx, u, a.spell as 'torrent' | 'tide', a.dir!)) if (w.hit) hit += attackValue(waveDamage(a.spell as 'torrent' | 'tide', w.dist), w.hit);
          }
          // その場から動かずに使う。当たる敵がいなければ使わない
          if (hit <= 0) continue;
          s = hit * aggression - spend - stiff * AI.stiffCost
            - dangerCost(hereThreat * (1 + stiff * 0.5), body, selfValue, risk) + (isKing ? alliesAround(u.x, u.y) * AI.kingHuddle : 0) + 2;
        }
      }
    } else if (a.kind === 'heal') {
      s = healValue(a.target, RICH.lamplightHeal) * aggression + 1;
      s -= dangerCost(hereThreat, body, selfValue, risk) * 0.5;
    } else {
      const dmg = attackDamage(ctx, u, a);
      const stiff = a.mode === 'slide' ? STIFF_PER_SQUARE * (a.dist + (a.kick?.dist ?? 0)) : 0;
      const t = a.target;
      s = attackValue(dmg, t) * aggression;
      // 【シークレット・サーカス】折り返した先での攻撃
      if (a.kick?.target) {
        const d2 = slideDamage(def, a.dist + a.kick.dist) * RICH.wallKickSlide * attackMultiplier(ctx, u) * (a.kick.snap ? RICH.snapRatio : 1);
        s += attackValue(d2, a.kick.target) * aggression;
      }
      if (gusty && a.mode === 'slide' && a.dist > 0) s += gustValue(ctx, u, u.x, u.y, a.endX, a.endY, a.dist) * aggression;
      // 【跳弾】跳ね先の候補への価値の平均
      if (techFor(u, 'ricochet', t.x - u.x, t.y - u.y)) {
        const foes = foesAt(ctx, u, KNIGHT_JUMPS.map(([dx, dy]) => [t.x + dx, t.y + dy] as [number, number]), t);
        if (foes.length) s += foes.reduce((acc, e) => acc + attackValue(dmg * RICH.ricochetRatio, e), 0) / foes.length * aggression;
      }
      // 【鎌鼬】突進攻撃の終点の周り
      if (a.mode === 'slide' && a.dist > 0 && techFor(u, 'gale', t.x - u.x, t.y - u.y)) {
        const d = galeDamage(RICH.galeBase, a.dist);
        for (const e of foesAt(ctx, u, galeCells(a.endX, a.endY), t)) s += attackValue(d, e) * aggression;
      }
      // 攻撃後の位置の危険（倒せる相手からの脅威は差し引かない簡易評価）
      let endThreat = a.kick ? threat[idx(a.kick.x, a.kick.y)] : threat[idx(a.endX, a.endY)];
      // 【圧倒】押し出した相手からの脅威は、押し出した先から見積もり直す（隣にしか攻撃できない相手なら届かなくなる）
      if (a.mode === 'slide' && a.dist > 0 && techFor(u, 'overwhelm', t.x - u.x, t.y - u.y) && canAct(t) && !PIECES[t.kind].immobile) {
        const px = t.x + Math.sign(t.x - a.endX), py = t.y + Math.sign(t.y - a.endY);
        if (inBounds(px, py) && !ctx.at(px, py)) {
          const w = threatWeight(t, u);
          const before = new Float32Array(N * N), after = new Float32Array(N * N);
          addThreat(ctx, before, t, t.x, t.y, u, w);
          addThreat(ctx, after, t, px, py, u, w);
          endThreat = Math.max(0, endThreat - before[idx(a.endX, a.endY)] + after[idx(a.endX, a.endY)]);
        }
      }
      s -= dangerCost(endThreat * (1 + stiff * 0.5), body, selfValue, risk);
      s -= stiff * AI.stiffCost * 0.5;
      s += 2; // 攻撃そのものを少し好む
      if (a.mode === 'slide' && a.dist > 0 && promotesBy(a.endX, a.endY)) s += promoGain * AI.promote;
      if (a.mode === 'slide' && a.dist > 0) s += sanctuaryBonus(a.endX, a.endY);
    }
    s += ctx.rng.next() * AI.noise;
    if (s > bestScore) {
      bestScore = s;
      best = a;
    }
  }
  return best;
}
