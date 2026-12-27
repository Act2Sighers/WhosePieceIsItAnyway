import { BOARD_SIZE, MONTH, PIECES, hanFactor, nakiDelta, pieceDefAt, slideMultiplier, tileColorOfKind, type PieceDef, type PieceId, type TileColor, type Vec } from './pieces';
import { bounds, farColumn, inBounds } from './bounds';
export { inBounds } from './bounds';
import { PAWN_CLASS, RICH, SPELLS, type SpellId } from './abilities';
import type { Action, CutAxis, FlameMods, MorphKey, MoveTable, Team, Technique, Unit, Via } from './types';

export interface BoardLike {
  at(x: number, y: number): Unit | null;
  readonly units: readonly Unit[];
  readonly time: number;
  /** 「星喰い」u が axis を選んで使えるか（回数・点滅中の星喰いの有無） */
  canCut?(u: Unit, axis: CutAxis): boolean;
}

/** 「喚起」の対象：自身を除く味方のポーン格と、敵のポーン格（どちらも王位を持っている駒は除く） */
export function evokeTargets(units: readonly Unit[], u: Unit): { allies: Unit[]; foes: Unit[] } {
  const allies: Unit[] = [], foes: Unit[] = [];
  for (const a of units) {
    if (a === u || a.isKing || !isCounted(a) || !PAWN_CLASS.includes(a.kind)) continue;
    (a.team === u.team ? allies : foes).push(a);
  }
  return { allies, foes };
}

/** 「喚起」による行動ゲージの倍率 */
export function evokeFactor(u: Unit, time: number): number {
  let r = 1;
  if (u.evokeHasteUntil !== undefined && time < u.evokeHasteUntil) r *= RICH.evokeHaste;
  if (u.evokeSlowUntil !== undefined && time < u.evokeSlowUntil) r *= RICH.evokeSlow;
  return r;
}

// ---------------- 法術の範囲 ----------------

/** 前後・左右・斜めの8方向 */
export const DIRS8: readonly [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** 法術 sp として選べる行動（向き・移動先ごと） */
export function spellActions(board: BoardLike, u: Unit, sp: SpellId): Action[] {
  const out: Action[] = [];
  switch (sp) {
    case 'evoke':
      out.push({ kind: 'spell', spell: sp });
      break;
    case 'slash':
    case 'strike': {
      const n = sp === 'slash' ? RICH.slashDist : RICH.strikeDist;
      for (const d of DIRS8) {
        const x = u.x + d[0] * n, y = u.y + d[1] * n;
        if (inBounds(x, y) && !board.at(x, y)) out.push({ kind: 'spell', spell: sp, dir: [d[0], d[1]], x, y });
      }
      break;
    }
    case 'blaze':
    case 'inferno':
      for (const d of DIRS8) if (inBounds(u.x + d[0] * 2, u.y + d[1] * 2)) out.push({ kind: 'spell', spell: sp, dir: [d[0], d[1]] });
      break;
    case 'torrent':
    case 'tide':
      for (const d of ORTHO4) out.push({ kind: 'spell', spell: sp, dir: [d[0], d[1]] });
      break;
    case 'bless':
    case 'bloom':
      out.push({ kind: 'spell', spell: sp });
      break;
    case 'gate':
      for (const d of DIRS8) {
        const g = gatePath(board, u, d);
        if (g) out.push({ kind: 'spell', spell: sp, dir: [d[0], d[1]], x: g.x, y: g.y });
      }
      break;
    case 'worldCut':
      for (const axis of ['v', 'h'] as const) if (board.canCut?.(u, axis)) out.push({ kind: 'spell', spell: sp, axis });
      break;
  }
  return out;
}

/** 「祝福」の範囲：自身からの最短距離（前後左右で数える）が 2 以内のマスと、その距離 */
export function blessCells(x: number, y: number): { x: number; y: number; d: number }[] {
  const out: { x: number; y: number; d: number }[] = [];
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const d = Math.abs(dx) + Math.abs(dy);
    if (d <= 2 && inBounds(x + dx, y + dy)) out.push({ x: x + dx, y: y + dy, d });
  }
  return out;
}

/** 「神眼」の移動：通ったマス（終点を含む）・終点・瞬間移動・攻撃する敵 */
export interface GatePath {
  cells: [number, number][];
  x: number;
  y: number;
  wrap?: [[number, number], [number, number]];
  target?: Unit;
}

/**
 * 「神眼」u が dir へ使ったときの移動。進めるだけ進み、盤の端に着いたら反対側の端へ1回だけ瞬間移動して、
 * もう一度進めるだけ進む（自身が元いたマスは通れる）。止まったマスの進む向きの隣が敵なら攻撃する。
 * 瞬間移動先に駒がいれば端で止まり、それが敵なら攻撃する。瞬間移動の後に端で止まったら攻撃しない。
 * 動けず攻撃もできない（元のマスに戻るだけを含む）なら null
 */
export function gatePath(board: BoardLike, u: Unit, dir: readonly [number, number]): GatePath | null {
  const b = bounds();
  const [dx, dy] = dir;
  const occ = (x: number, y: number) => {
    const o = board.at(x, y);
    return o && o !== u ? o : null;
  };
  const foe = (o: Unit) => (o.team !== u.team && isTargetable(o) ? o : undefined);
  const g: GatePath = { cells: [], x: u.x, y: u.y };
  for (let n = 0; n < 4 * BOARD_SIZE; n++) {
    const nx = g.x + dx, ny = g.y + dy;
    if (inBounds(nx, ny)) {
      const o = occ(nx, ny);
      if (o) { g.target = foe(o); break; }
      g.x = nx; g.y = ny;
      g.cells.push([nx, ny]);
      continue;
    }
    if (g.wrap) break;
    const wx = nx < b.x0 ? b.x1 : nx > b.x1 ? b.x0 : nx;
    const wy = ny < b.y0 ? b.y1 : ny > b.y1 ? b.y0 : ny;
    const o = occ(wx, wy);
    if (o) { g.target = foe(o); break; }
    g.wrap = [[g.x, g.y], [wx, wy]];
    g.x = wx; g.y = wy;
    g.cells.push([wx, wy]);
  }
  if (!g.target && (g.x === u.x && g.y === u.y)) return null;
  return g;
}

/** 「星喰い」axis を選んだときに消えるマス（今の盤の上下の端の行、または左右の端の列） */
export function cutCells(axis: CutAxis): [number, number][] {
  const b = bounds();
  const out: [number, number][] = [];
  if (axis === 'v') {
    for (let x = b.x0; x <= b.x1; x++) out.push([x, b.y0], [x, b.y1]);
  } else {
    for (let y = b.y0; y <= b.y1; y++) out.push([b.x0, y], [b.x1, y]);
  }
  return out;
}

/**
 * ナーガの移動：8方向へ1マスずつ、1〜3回続けて動ける（同じ向きは1回まで）。経路は全て空きマス（自身の元いたマスは通れる）。
 * 終点ごとに最も短い経路を1つ返す（終点を含む。元のマスに戻る経路は除く）
 */
export function serpentPaths(board: BoardLike, u: Unit, maxSteps = 3): [number, number][][] {
  const best = new Map<number, [number, number][]>();
  const free = (x: number, y: number) => inBounds(x, y) && (!board.at(x, y) || board.at(x, y) === u);
  const walk = (x: number, y: number, used: number, path: [number, number][]) => {
    if (path.length && (x !== u.x || y !== u.y)) {
      const k = y * BOARD_SIZE + x;
      const old = best.get(k);
      if (!old || old.length > path.length) best.set(k, path);
    }
    if (path.length >= maxSteps) return;
    for (let i = 0; i < DIRS8.length; i++) {
      if (used & (1 << i)) continue;
      const nx = x + DIRS8[i][0], ny = y + DIRS8[i][1];
      if (free(nx, ny)) walk(nx, ny, used | (1 << i), [...path, [nx, ny]]);
    }
  };
  walk(u.x, u.y, 0, []);
  return [...best.values()];
}

/** 「閃手」(x,y) から dir へ n マス進むときの途中のマス */
export function dashPath(x: number, y: number, dir: readonly [number, number], n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 1; k < n; k++) out.push([x + dir[0] * k, y + dir[1] * k]);
  return out;
}

/** 「閃撃」(x,y) から dir へ n マス進むとき、移動の線を盤の端から端まで伸ばしたマス（終点を除く） */
export function strikeLine(x: number, y: number, dir: readonly [number, number], n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let k = -BOARD_SIZE; k <= BOARD_SIZE; k++) {
    const cx = x + dir[0] * k, cy = y + dir[1] * k;
    if (k !== n && inBounds(cx, cy)) out.push([cx, cy]);
  }
  return out;
}

/** 「祭火」「劫火」の着弾点（2マス先）と飛び火点（祭火は着弾点の斜め、劫火は前後左右） */
export function blazeCells(x: number, y: number, dir: readonly [number, number], inferno: boolean): { core: [number, number]; sparks: [number, number][] } {
  const core: [number, number] = [x + dir[0] * 2, y + dir[1] * 2];
  const around = inferno ? ORTHO4 : DIAG4;
  const sparks = around.map(([dx, dy]) => [core[0] + dx, core[1] + dy] as [number, number]).filter(([cx, cy]) => inBounds(cx, cy));
  return { core, sparks };
}

/** 「操波」「操海」の波：通ったマス（止まったマスを含む）と、当たった敵・発生点からの距離 */
export interface Stream { cells: [number, number][]; hit?: Unit; dist: number }

/**
 * 「操波」「操海」の波。dir は波の進む向き。
 *   操波：自身の両脇（dir に垂直な隣の2マス）から、盤の端まで
 *   操海：dir の反対側の盤の端9マスから、RICH.tideDamage の長さ（距離 0〜4）まで
 * 波は最初に当たった駒で止まる（敵なら当たり、味方・自身・攻撃できない駒なら消える）
 */
export function waveStreams(board: BoardLike, u: Unit, sp: 'torrent' | 'tide', dir: readonly [number, number]): Stream[] {
  const gens: [number, number][] = [];
  if (sp === 'torrent') {
    const px = Math.abs(dir[1]), py = Math.abs(dir[0]);
    gens.push([u.x + px, u.y + py], [u.x - px, u.y - py]);
  } else {
    // 盤の今の端から（「星喰い」で縮んでいれば縮んだ盤の端）
    const b = bounds();
    if (dir[0] !== 0) for (let y = b.y0; y <= b.y1; y++) gens.push([dir[0] > 0 ? b.x0 : b.x1, y]);
    else for (let x = b.x0; x <= b.x1; x++) gens.push([x, dir[1] > 0 ? b.y0 : b.y1]);
  }
  const reach = sp === 'tide' ? RICH.tideDamage.length : BOARD_SIZE;
  const out: Stream[] = [];
  for (const [gx, gy] of gens) {
    if (!inBounds(gx, gy)) continue;
    const s: Stream = { cells: [], dist: 0 };
    for (let k = 0; k < reach; k++) {
      const x = gx + dir[0] * k, y = gy + dir[1] * k;
      if (!inBounds(x, y)) break;
      s.cells.push([x, y]);
      const o = board.at(x, y);
      if (!o) continue;
      if (o.team !== u.team && isTargetable(o)) { s.hit = o; s.dist = k; }
      break;
    }
    out.push(s);
  }
  return out;
}

/** 「操波」「操海」の波が発生点から dist マス進んで当てたときのダメージ */
export function waveDamage(sp: 'torrent' | 'tide', dist: number): number {
  return sp === 'torrent' ? RICH.torrentDamage * (1 + RICH.torrentPerCell * dist) : RICH.tideDamage[dist] ?? 0;
}

/** cells にいる、u が攻撃できる敵 */
export function foesOn(board: BoardLike, u: Unit, cells: readonly [number, number][]): Unit[] {
  const out: Unit[] = [];
  for (const [x, y] of cells) {
    const o = board.at(x, y);
    if (o && o !== u && o.team !== u.team && isTargetable(o) && !out.includes(o)) out.push(o);
  }
  return out;
}

/** 左チームは +x、右チームは -x が前方 */
export function forwardSign(team: Team): number {
  return team === 0 ? 1 : -1;
}

export function toWorld(v: Vec, team: Team): [number, number] {
  return [v[0] * forwardSign(team), v[1]];
}

/** 駒の今の定義（ルールの性能と、持ち数による動き方を反映） */
export function defOf(u: Unit): PieceDef {
  let d = pieceDefAt(u.kind, !!u.rich, u.count, u.team);
  if (u.moves) d = movedDef(u.moves, u.kind, d);
  return u.mods ? moddedDef(u, d) : d;
}

/** 駒種の動きを差し替えた定義（ストーリーモード。表に無い駒種はそのまま） */
const movedCache = new WeakMap<MoveTable, Map<PieceDef, PieceDef>>();
export function movedDef(table: MoveTable, kind: PieceId, d: PieceDef): PieceDef {
  const m = table[kind];
  if (!m) return d;
  let c = movedCache.get(table);
  if (!c) movedCache.set(table, (c = new Map()));
  let out = c.get(d);
  if (!out) {
    out = { ...d, steps: m.steps, slides: m.slides, extraAttacks: m.extraAttacks, pawnDouble: m.pawnDouble };
    c.set(d, out);
  }
  return out;
}

/** 変身系の強化の大きさ（今の駒種が変身先でなければ 0） */
export function morphOf(u: Unit, key: MorphKey): number {
  const m = u.mods?.morph?.[key];
  return m && m.on.includes(u.kind) ? m.amount : 0;
}

/** 技を持っているか */
export function hasTech(u: Unit | undefined, t: Technique): boolean {
  return !!u && (u.technique === t || !!u.techniques?.includes(t));
}

/**
 * 技が、向き (dx,dy) の行動に働くか。成りで修得した技（technique）は向きによらず働く。
 * 【昇格】専用で修得した技（techniques）は、圧倒は縦横の突進、壁蹴り・鎌鼬は斜めの行動、跳弾・氷雨は桂馬跳びの位置への行動にだけ働く
 */
export function techFor(u: Unit, t: Technique, dx: number, dy: number): boolean {
  if (u.technique === t) return true;
  if (!u.techniques?.includes(t)) return false;
  const ax = Math.abs(dx), ay = Math.abs(dy);
  switch (t) {
    case 'overwhelm': return ax === 0 || ay === 0;
    case 'wallKick':
    case 'gale': return ax !== 0 && ay !== 0 && ax === ay;
    case 'ricochet':
    case 'hail': return (ax === 1 && ay === 2) || (ax === 2 && ay === 1);
    default: return true;
  }
}

/** 聖骸の範囲効果（無ければ null）。聖骸のほか、生き仏の王駒は聖骸になる前から働く */
export interface RemainsAura {
  heal: number;
  /** 範囲内の敵の行動ゲージの倍率（1 なら遅くしない） */
  slow: number;
  /** 範囲内の敵への毎秒のダメージ */
  dmg: number;
  look: 'normal' | 'mercy' | 'wrath';
}
export function remainsAura(h: Unit): RemainsAura | null {
  if (!h.alive) return null;
  const r = h.mods?.remains;
  if (h.kind !== 'HR' && !(r?.living && h.isKing && !h.awakenUsed)) return null;
  if (r?.wrath) return { heal: 0, slow: 1, dmg: RICH.wrathDamage, look: 'wrath' };
  if (r?.mercy) return { heal: RICH.mercyHeal, slow: 1, dmg: 0, look: 'mercy' };
  return { heal: RICH.remainsHeal, slow: RICH.remainsSlow, dmg: 0, look: 'normal' };
}

/** 炎の強化（今の駒種が【成り】の成り先でなければ無し） */
export function flameOf(u: Unit): FlameMods | undefined {
  const f = u.mods?.flame;
  return f && f.on.includes(u.kind) ? f : undefined;
}

/** 行動ゲージの溜まる速さの倍率（ストーリーモードの強化） */
export function speedFactor(u: Unit): number {
  return 1 + (u.mods?.speed ?? 0) + morphOf(u, 'speed');
}

/** ストーリーモードの強化を足した駒の定義（駒種が変わるまで駒ごとに覚えておく） */
const moddedCache = new WeakMap<Unit, { base: PieceDef; def: PieceDef }>();
/** 戦いの途中で駒の強化（mods）を変えたときに、覚えておいた定義を捨てる（福音の使徒） */
export function forgetModded(u: Unit) {
  moddedCache.delete(u);
}
function moddedDef(u: Unit, d: PieceDef): PieceDef {
  const c = moddedCache.get(u);
  if (c && c.base === d) return c.def;
  const m = u.mods!;
  const add = (a: readonly Vec[], b: readonly Vec[] | undefined) => {
    if (!b?.length) return a as Vec[];
    const out = [...a];
    for (const v of b) if (!out.some((w) => w[0] === v[0] && w[1] === v[1])) out.push(v);
    return out;
  };
  const atk = 1 + (m.atk ?? 0) + morphOf(u, 'atk');
  const steps = add(d.steps, m.steps);
  const slides = add(d.slides, m.slides);
  // 「攻撃だけできる」方向は、同じ方向に移動と攻撃（突進なら隣のマス）ができるようになったら、そちらで上書きする
  const covered = (v: Vec) => steps.some((w) => w[0] === v[0] && w[1] === v[1]) || slides.some((w) => w[0] === v[0] && w[1] === v[1]);
  const def: PieceDef = {
    ...d,
    steps,
    slides,
    extraAttacks: add(d.extraAttacks, m.attacks).filter((v) => !covered(v)),
    atk: d.atk * atk,
    stepAtk: d.stepAtk * atk,
  };
  moddedCache.set(u, { base: d, def });
  return def;
}

/** 敵の攻撃・爆発の対象になるか（開拓地・爆発待ちは対象外） */
export function isTargetable(u: Unit): boolean {
  return u.alive && !PIECES[u.kind].untargetable && u.bombAt === undefined && u.zombieUntil === undefined;
}

/** 【フルオート・タレット】u が置いた、まだ壊れていないタレット */
export function liveTurrets(units: readonly Unit[], u: Unit): number {
  let n = 0;
  for (const t of units) if (t.kind === 'TR' && t.alive && t.summoner === u && t.team === u.team) n++;
  return n;
}

/** 【フルオート・タレット】今タレットを設置できるか */
export function canDeploy(board: BoardLike, u: Unit): boolean {
  return !!royalTrait(u).turret && liveTurrets(board.units, u) < RICH.turretMax && board.time >= (u.turretReadyAt ?? 0);
}

/** 【スタミナ・デリバリー】配達を受けられる味方か */
export function canReceive(u: Unit, a: Unit | null): a is Unit {
  return !!a && a !== u && a.team === u.team && isCounted(a) && !PIECES[a.kind].immobile;
}

/** 生き残っている駒として数えるか（開拓地・爆発待ちは数えない） */
export function isCounted(u: Unit): boolean {
  return u.alive && !PIECES[u.kind].uncounted && u.bombAt === undefined && u.zombieUntil === undefined;
}

/** 自分の番が来て行動するか（聖骸・開拓地・爆発待ちは行動しない） */
export function canAct(u: Unit): boolean {
  return u.alive && !PIECES[u.kind].immobile && u.bombAt === undefined;
}

export function slideDamage(def: PieceDef, dist: number): number {
  return def.atk * slideMultiplier(dist);
}

/** 王位覚醒で得た性質（王位を持っている間だけ有効） */
export function royalTrait(u: Unit): NonNullable<Unit['royal']> {
  return u.isKing && u.royal ? u.royal : {};
}

/** 回復の対象になる味方か */
export function canBeHealed(u: Unit): boolean {
  return isCounted(u) && u.hp < u.maxHp;
}

// ---------------- 【開発】【発見】の技の幾何 ----------------

/** 桂馬跳び8方向（【跳弾】の跳ね先） */
export const KNIGHT_JUMPS: readonly [number, number][] = [[2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];
/** 上下左右 */
export const ORTHO4: readonly [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export const DIAG4: readonly [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * (x,y) から (dx,dy) 方向へ突進するときに通るマス（盤の端まで）。
 * wallKick なら盤の端のマスで1回だけ折り返す（【壁蹴り】）。bounce は折り返した後の最初のマスの番号（無ければ -1）。
 * 隅に着いた場合など、来た道を戻るだけになる折り返しはしない。
 */
export function slideLine(x: number, y: number, dx: number, dy: number, wallKick: boolean): { cells: [number, number][]; bounce: number } {
  const cells: [number, number][] = [];
  let bounce = -1;
  for (;;) {
    if (!inBounds(x + dx, y + dy)) {
      if (!wallKick || bounce >= 0 || !cells.length) break;
      const b = bounds();
      const ndx = x + dx < b.x0 || x + dx > b.x1 ? -dx : dx;
      const ndy = y + dy < b.y0 || y + dy > b.y1 ? -dy : dy;
      if (ndx === -dx && ndy === -dy) break;
      dx = ndx;
      dy = ndy;
      bounce = cells.length;
      continue;
    }
    x += dx;
    y += dy;
    cells.push([x, y]);
  }
  return { cells, bounce };
}

/** 【氷雨】(fx,fy) から (tx,ty) へ跳んだときの、S字の角にあたる2マス（桂馬跳びでなければ空） */
export function hailCells(fx: number, fy: number, tx: number, ty: number): [number, number][] {
  const dx = tx - fx, dy = ty - fy;
  if (Math.abs(dx) === 2 && Math.abs(dy) === 1) return [[fx + dx / 2, fy], [fx + dx / 2, ty]];
  if (Math.abs(dx) === 1 && Math.abs(dy) === 2) return [[fx, fy + dy / 2], [tx, fy + dy / 2]];
  return [];
}

/** 【鎌鼬】移動の終点の上下左右（盤内） */
export function galeCells(x: number, y: number): [number, number][] {
  return ORTHO4.map(([dx, dy]) => [x + dx, y + dy] as [number, number]).filter(([cx, cy]) => inBounds(cx, cy));
}

/** 【鎌鼬】moved マス動いたときの1マスあたりのダメージ（乱数のゆらぎ前） */
export function galeDamage(base: number, moved: number): number {
  return base * slideMultiplier(moved);
}

/** 隣接8マスのどれかへ移動する手段（1マス型の隣接マス、または突進）を持つか */
export function hasAdjacentMove(def: PieceDef): boolean {
  return def.slides.length > 0 || def.steps.some((v) => Math.max(Math.abs(v[0]), Math.abs(v[1])) === 1);
}

/** 盤面上で駒 u が取りうる全行動（待機を含む） */
export function generateActions(board: BoardLike, u: Unit): Action[] {
  const out = generateAll(board, u);
  // 【無縫の稲妻】溜め始めの間は移動だけできる
  return u.channel ? out.filter((a) => a.kind === 'move' || a.kind === 'wait') : out;
}

function generateAll(board: BoardLike, u: Unit): Action[] {
  const def = defOf(u);
  const trait = royalTrait(u);
  const { passAllies } = trait;
  /** 【灯篭】攻撃に加えて、移動先の傷ついた味方の回復も選べる */
  const mender = !!u.canMend;
  const out: Action[] = [{ kind: 'wait' }];
  // 法術（法力が足りていれば使える）
  if (u.spells) for (const sp of u.spells) if ((u.rulum ?? 0) >= SPELLS[sp].cost) out.push(...spellActions(board, u, sp));
  /** empty / ally（味方）/ enemy（攻撃できる敵）/ block（攻撃できない敵：開拓地・爆発待ち） */
  const occupantIs = (x: number, y: number) => {
    const o = board.at(x, y);
    if (!o) return 'empty' as const;
    if (o.team === u.team) return 'ally' as const;
    return isTargetable(o) ? ('enemy' as const) : ('block' as const);
  };

  // 1マス型（跳躍含む）
  for (const v of def.steps) {
    const [dx, dy] = toWorld(v, u.team);
    const x = u.x + dx, y = u.y + dy;
    if (!inBounds(x, y)) continue;
    const occ = occupantIs(x, y);
    if (occ === 'empty') {
      if (!moveBlocked(u, dx, dy)) out.push({ kind: 'move', x, y, dist: 0, slide: false });
    } else if (occ === 'enemy') out.push({ kind: 'attack', mode: 'step', target: board.at(x, y)!, endX: u.x, endY: u.y, dist: 0 });
    else if (occ === 'ally' && mender && canBeHealed(board.at(x, y)!)) out.push({ kind: 'heal', target: board.at(x, y)! });
    // 【クリスタル・ハイファイブ】駒のいるマスを中継点にして、もう1回の移動で空きマスへ抜ける
    if (occ !== 'empty' && trait.relay) {
      const r = board.at(x, y)!;
      for (const w of def.steps) {
        const [ex, ey] = toWorld(w, u.team);
        const tx = x + ex, ty = y + ey;
        // 元いたマスは u 自身がいるので空きマスにならない
        if (inBounds(tx, ty) && !board.at(tx, ty)) out.push({ kind: 'move', x: tx, y: ty, dist: 0, slide: false, via: [x, y], relay: r });
      }
    }
  }

  // ナーガ：2〜3回続けて動く移動（1回だけの移動は上の1マス型に含まれる）
  if (def.serpent) {
    for (const path of serpentPaths(board, u)) {
      if (path.length < 2) continue;
      const [x, y] = path[path.length - 1];
      out.push({ kind: 'move', x, y, dist: path.length, slide: false, path });
    }
  }
  // デーヴァ：任意の空きマスへ瞬間移動
  if (def.warp) {
    const b = bounds();
    for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) {
      if (!board.at(x, y)) out.push({ kind: 'move', x, y, dist: 0, slide: false, warp: true });
    }
  }

  // 隣接マスへの移動手段を持たない駒（桂馬・ナイト・アシュヴァ・ガジャなど）は、
  // 最奥の1列手前から、最奥へ真っ直ぐ1マスだけ進める（移動のみ。リッチルール）
  if (u.rich && def.steps.length > 0 && !hasAdjacentMove(def)) {
    const x = u.x + forwardSign(u.team);
    if (x === farColumn(u.team) && !board.at(x, u.y)) out.push({ kind: 'move', x, y: u.y, dist: 0, slide: false });
  }

  // 【フルオート・タレット】
  if (canDeploy(board, u)) {
    for (const [dx, dy] of KNIGHT_JUMPS) {
      const x = u.x + dx, y = u.y + dy;
      if (inBounds(x, y) && !board.at(x, y)) out.push({ kind: 'deploy', x, y });
    }
  }

  // 攻撃専用マス
  for (const v of def.extraAttacks) {
    const [dx, dy] = toWorld(v, u.team);
    const x = u.x + dx, y = u.y + dy;
    if (inBounds(x, y) && occupantIs(x, y) === 'enemy') {
      out.push({ kind: 'attack', mode: 'extra', target: board.at(x, y)!, endX: u.x, endY: u.y, dist: 0 });
    }
  }

  // 初回の2マス前進（移動のみ）
  if (def.pawnDouble && !u.hasMoved) {
    const [dx] = toWorld([1, 0], u.team);
    const x1 = u.x + dx, x2 = u.x + 2 * dx;
    if (inBounds(x2, u.y) && occupantIs(x1, u.y) === 'empty' && occupantIs(x2, u.y) === 'empty') {
      out.push({ kind: 'move', x: x2, y: u.y, dist: 0, slide: false });
    }
  }

  // 突進型（【海峡渡り】の王駒は味方を飛び越えて進める。【壁蹴り】なら盤の端で1回折り返せる）
  for (const v of def.slides) {
    const [dx, dy] = toWorld(v, u.team);
    const { cells, bounce } = slideLine(u.x, u.y, dx, dy, techFor(u, 'wallKick', dx, dy));
    const via: Via | undefined = bounce > 0 ? cells[bounce - 1] : undefined;
    for (let i = 0; i < cells.length; i++) {
      const [x, y] = cells[i];
      const k = i + 1;
      const v2 = bounce >= 0 && i >= bounce ? via : undefined;
      const occ = occupantIs(x, y);
      if (occ === 'empty') {
        out.push({ kind: 'move', x, y, dist: k, slide: true, via: v2 });
        continue;
      }
      if (occ === 'ally' && passAllies) continue;
      const [ex, ey] = i === 0 ? [u.x, u.y] : cells[i - 1];
      if (occ === 'enemy') {
        // 攻撃の終点（標的の手前）に味方がいる場合は突進できない
        if (k === 1 || !board.at(ex, ey)) {
          out.push({ kind: 'attack', mode: 'slide', target: board.at(x, y)!, endX: ex, endY: ey, dist: k - 1, via: v2 });
        }
      } else if (occ === 'ally' && trait.delivery && canReceive(u, board.at(x, y)) && (k === 1 || !board.at(ex, ey))) {
        // 【スタミナ・デリバリー】突進の要領で味方へ配達
        out.push({ kind: 'deliver', mode: 'slide', target: board.at(x, y)!, endX: ex, endY: ey, dist: k - 1 });
      }
      break;
    }
    // 【シークレット・サーカス】スナップ（1マス以上進んだ終点から）
    if (trait.snap) out.push(...snapActions(board, u, cells, bounce, dx, dy, via));
  }

  // 【砲撃】上下左右それぞれで最も近い駒が敵なら、動かずに撃てる
  if (hasTech(u, 'cannon')) {
    for (const t of cannonTargets(board, u, u.x, u.y)) {
      out.push({ kind: 'attack', mode: 'cannon', target: t, endX: u.x, endY: u.y, dist: Math.max(Math.abs(t.x - u.x), Math.abs(t.y - u.y)) });
    }
    // 【スタミナ・デリバリー】砲撃の要領で味方へ配達
    if (trait.delivery) {
      for (const [dx, dy] of ORTHO4) {
        for (let x = u.x + dx, y = u.y + dy; inBounds(x, y); x += dx, y += dy) {
          const o = board.at(x, y);
          if (!o) continue;
          if (canReceive(u, o)) out.push({ kind: 'deliver', mode: 'cannon', target: o, endX: u.x, endY: u.y, dist: 0 });
          break;
        }
      }
    }
  }

  return out;
}

/** 【シークレット・サーカス】終点 (x,y) から向き (dx,dy) で進んでいたときのスナップのマス（横側・縦側） */
export function snapCells(x: number, y: number, dx: number, dy: number): [[number, number], [number, number]] {
  return [[x + dx, y], [x, y + dy]];
}

/**
 * 【シークレット・サーカス】突進の経路 cells 上の各終点からのスナップ（と、壁蹴りを修得していればスナップからの折り返し）。
 * 折り返せるのは、まだ盤の端で折り返しておらず、もう一方のずれた位置が盤内の空きマスのときだけ。
 */
function snapActions(board: BoardLike, u: Unit, cells: [number, number][], bounce: number, dx0: number, dy0: number, via: Via | undefined): Action[] {
  const out: Action[] = [];
  const foe = (x: number, y: number) => {
    if (!inBounds(x, y)) return null;
    const o = board.at(x, y);
    return o && o !== u && o.team !== u.team && isTargetable(o) ? o : null;
  };
  const free = (x: number, y: number) => inBounds(x, y) && (!board.at(x, y) || board.at(x, y) === u);
  for (let i = 0; i < cells.length; i++) {
    const [ex, ey] = cells[i];
    if (board.at(ex, ey)) break;
    const bounced = bounce >= 0 && i >= bounce;
    const dx = bounced ? cells[bounce][0] - (bounce > 0 ? cells[bounce - 1][0] : u.x) : dx0;
    const dy = bounced ? cells[bounce][1] - (bounce > 0 ? cells[bounce - 1][1] : u.y) : dy0;
    const v2 = bounced ? via : undefined;
    const k = i + 1;
    const snaps = snapCells(ex, ey, dx, dy);
    for (let s = 0; s < 2; s++) {
      const t = foe(snaps[s][0], snaps[s][1]);
      if (!t) continue;
      out.push({ kind: 'attack', mode: 'slide', target: t, endX: ex, endY: ey, dist: k, via: v2, snap: true });
      // 壁蹴り：スナップした敵を壁にして、その側の向きだけ反転する
      if (!techFor(u, 'wallKick', dx0, dy0) || bounced) continue;
      const other = snaps[1 - s];
      if (!free(other[0], other[1])) continue;
      const ndx = s === 0 ? -dx : dx, ndy = s === 1 ? -dy : dy;
      for (let j = 1; ; j++) {
        const cx = ex + ndx * j, cy = ey + ndy * j;
        if (!inBounds(cx, cy)) break;
        const o = board.at(cx, cy);
        if (!o || o === u) {
          out.push({ kind: 'attack', mode: 'slide', target: t, endX: ex, endY: ey, dist: k, via: v2, snap: true, kick: { x: cx, y: cy, dist: j } });
          for (const [sx, sy] of snapCells(cx, cy, ndx, ndy)) {
            const t2 = foe(sx, sy);
            if (t2 && t2 !== t) out.push({ kind: 'attack', mode: 'slide', target: t, endX: ex, endY: ey, dist: k, via: v2, snap: true, kick: { x: cx, y: cy, dist: j, target: t2, snap: true } });
          }
          continue;
        }
        const t2 = foe(cx, cy);
        if (t2 && t2 !== t) {
          out.push({ kind: 'attack', mode: 'slide', target: t, endX: ex, endY: ey, dist: k, via: v2, snap: true, kick: { x: cx - ndx, y: cy - ndy, dist: j - 1, target: t2 } });
        }
        break;
      }
    }
  }
  return out;
}

/** 【砲撃】(px,py) から上下左右それぞれで最も近い駒のうち、攻撃できる敵 */
export function cannonTargets(board: BoardLike, u: Unit, px: number, py: number): Unit[] {
  const out: Unit[] = [];
  for (const [dx, dy] of ORTHO4) {
    for (let x = px + dx, y = py + dy; inBounds(x, y); x += dx, y += dy) {
      const o = board.at(x, y);
      if (!o || o === u) continue;
      if (o.team !== u.team && isTargetable(o)) out.push(o);
      break;
    }
  }
  return out;
}

/** 【お喋り】(x,y) の隣接8マスにいる、数に入る味方の数（u 自身は除く） */
export function alliesAdjacent(board: BoardLike, u: Unit, x: number, y: number): number {
  let n = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const nx = x + dx, ny = y + dy;
    if (!inBounds(nx, ny)) continue;
    const o = board.at(nx, ny);
    if (o && o !== u && o.team === u.team && isCounted(o)) n++;
  }
  return n;
}

/** 【お喋り】(x,y) にいるときの攻撃力・行動ゲージの倍率（お喋りでなければ 1） */
export function chattyFactor(board: BoardLike, u: Unit, x = u.x, y = u.y): number {
  if (!u.chatty) return 1;
  return Math.max(0.1, 1 + RICH.chattyPerAlly * (alliesAdjacent(board, u, x, y) - RICH.chattyBase));
}

/** 【手管】の主人として、生きている歯車の数 */
export function liveCogs(u: Unit): number {
  if (!u.cogs) return 0;
  let n = 0;
  for (const c of u.cogs) if (c.alive && c.master === u) n++;
  return n;
}

// ---------------- 麻雀：色・鳴き・翻 ----------------

/** 駒の色（元の駒の地位で決まる。召喚物など地位の無い駒は undefined＝数えない） */
export function tileColorOf(u: Unit): TileColor | undefined {
  return tileColorOfKind(u.stats.originalKind);
}

/** 麻雀の駒（鳴きができ、待機ができない）か */
export function canNaki(u: Unit): boolean {
  return PIECES[u.kind].family === 'mahjong';
}

/** 時刻 time での翻（麻雀の駒でなければ undefined）。基本値に、効果中の鳴きの増減を足す（0 未満にはならない） */
export function hanOf(u: Unit, time: number): number | undefined {
  const base = PIECES[u.kind].han;
  if (base === undefined) return undefined;
  const d = u.naki && time < u.naki.until ? u.naki.delta : 0;
  return Math.max(0, base + d);
}

export interface NakiResult {
  delta: number;
  n: number;
  color: TileColor;
  line: 'row' | 'col';
  cells: [number, number][];
}

/** 鳴きの判定：同じ行・同じ列それぞれで同じ色の駒（自身を含む・敵味方を問わない）を数え、良い方を採る */
export function nakiResult(board: BoardLike, u: Unit): NakiResult | null {
  const color = tileColorOf(u);
  if (!color) return null;
  const rank = (d: number) => (d < 0 ? -1 : d);
  let best: NakiResult | null = null;
  for (const line of ['row', 'col'] as const) {
    const cells: [number, number][] = [];
    for (const a of board.units) {
      if (!a.alive || a.bombAt !== undefined) continue;
      if (line === 'row' ? a.y !== u.y : a.x !== u.x) continue;
      if (tileColorOf(a) === color) cells.push([a.x, a.y]);
    }
    const r: NakiResult = { delta: nakiDelta(cells.length), n: cells.length, color, line, cells };
    if (!best || rank(r.delta) > rank(best.delta)) best = r;
  }
  return best;
}

// ---------------- 花札：月 ----------------

/** 駒の月（花札の駒でなければ undefined）。素札は駒ごとの月 */
export function monthOf(u: Unit): number | undefined {
  const d = PIECES[u.kind];
  return d.month ?? (d.monthly ? u.month : undefined);
}

/** 時刻 time に月の強化を受けているか */
export function isBlooming(u: Unit, time: number): boolean {
  return u.bloomUntil !== undefined && time < u.bloomUntil;
}

/** 【菊に盃】直近の移動で使った向き（盤上の向きの符号）へは移動できない */
export function moveBlocked(u: Unit, dx: number, dy: number): boolean {
  if (!u.recentDirs?.length) return false;
  const sx = Math.sign(dx), sy = Math.sign(dy);
  return u.recentDirs.some(([a, b]) => a === sx && b === sy);
}

/** 攻撃力の倍率（【手管】の歯車・主人、【お喋り】、翻、月の強化）。(x,y) は攻撃の始点 */
export function attackMultiplier(board: BoardLike, u: Unit, x = u.x, y = u.y): number {
  let m = 1;
  if (isBlooming(u, board.time)) m *= 1 + MONTH.atk;
  const han = hanOf(u, board.time);
  if (han !== undefined && han !== 1) m *= hanFactor(han);
  if (u.master?.alive && u.master.team === u.team) m *= 1 + RICH.cogAtk;
  if (u.cogs) m *= 1 + RICH.masterAtkPerCog * liveCogs(u);
  if (u.chatty) m *= chattyFactor(board, u, x, y);
  if (u.lunar) m *= lunarFactor(board.units, u);
  return m;
}

// ---------------- 黒・白のキング ----------------

/** 駒の数の差（敵 − 味方。どちらも王駒を含む） */
export function countDeficit(units: readonly Unit[], team: Team): number {
  let d = 0;
  for (const a of units) if (isCounted(a)) d += a.team === team ? -1 : 1;
  return d;
}

/** 【月光】攻撃力・行動ゲージの倍率（負けているほど極端に上がり、勝っているほど下がる） */
export function lunarFactor(units: readonly Unit[], u: Unit): number {
  if (!u.lunar) return 1;
  const d = countDeficit(units, u.team);
  if (d > 0) return Math.min(RICH.lunarCap, Math.pow(RICH.lunarGrowth, d));
  return Math.max(RICH.lunarFloor, 1 + RICH.lunarPerLead * d);
}

/** 【陽光】(sx,sy) から見て8方向の線上（盤の端まで、途中の駒は無視）に (x,y) があるか */
export function onSunLine(sx: number, sy: number, x: number, y: number): boolean {
  const dx = x - sx, dy = y - sy;
  if (!dx && !dy) return false;
  return dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy);
}

/**
 * 【夜の足音】【朝の眼差し】時刻 t の区間。開始から phaseLength 秒ごとに区切り、
 * 0番目（開始直後）は何も来ず、奇数番目が夜、2以上の偶数番目が朝。
 */
export function dayPhase(t: number): { phase: 'none' | 'night' | 'morning'; index: number; left: number } {
  const L = RICH.phaseLength;
  const index = Math.floor(t / L);
  const left = (index + 1) * L - t;
  if (index === 0) return { phase: 'none', index, left };
  return { phase: index % 2 === 1 ? 'night' : 'morning', index, left };
}

/** 盤の外周（角・辺）のマスか（【朝の眼差し】の聖域） */
export function isEdgeCell(x: number, y: number): boolean {
  const b = bounds();
  return inBounds(x, y) && (x === b.x0 || y === b.y0 || x === b.x1 || y === b.y1);
}

/** 【鬼神の一撃】(x,y) を通る4本の線（左右・前後・2本の斜め）。どれも盤の端から端まで（(x,y) 自身を含む） */
export function onslaughtLines(x: number, y: number): [number, number][][] {
  const dirs: [number, number][] = [[1, 0], [0, 1], [1, 1], [1, -1]];
  return dirs.map(([dx, dy]) => {
    let sx = x, sy = y;
    while (inBounds(sx - dx, sy - dy)) { sx -= dx; sy -= dy; }
    const out: [number, number][] = [];
    for (let cx = sx, cy = sy; inBounds(cx, cy); cx += dx, cy += dy) out.push([cx, cy]);
    return out;
  });
}

/** 【鬼神の一撃】(x,y) を通る4本の線から、線上の敵が多い2本を選ぶ（同数なら rng で、無ければ先頭側） */
export function aimOnslaught(
  board: BoardLike, u: Unit, x: number, y: number, rng?: { pick<T>(a: readonly T[]): T },
): [number, number][][] {
  const lines = onslaughtLines(x, y);
  const foes = lines.map((l) => l.filter(([cx, cy]) => {
    const o = board.at(cx, cy);
    return !!o && o !== u && o.team !== u.team && isTargetable(o);
  }).length);
  let best: [number, number][] = [];
  let bestN = -1;
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
    // 2本が重なるのは (x,y) だけなので、敵の数は単純に足せる（(x,y) の駒は u 自身）
    const n = foes[i] + foes[j];
    if (n > bestN) { best = [[i, j]]; bestN = n; } else if (n === bestN) best.push([i, j]);
  }
  const [i, j] = rng && best.length > 1 ? rng.pick(best) : best[0];
  return [lines[i], lines[j]];
}

/** 盤の中心（範囲は対称にしか縮まないので常に同じ） */
export function boardCenter(): [number, number] {
  const b = bounds();
  return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
}

/** 【無縫の稲妻】(x,y) から dir の向きへ放つ稲妻の範囲（自身のマスは除く） */
/** 【無縫の稲妻】向きの候補（盤面の中央側を先に並べる） */
function centerwardDirs(x: number, y: number): [number, number][] {
  const [cx, cy] = boardCenter();
  const dx = cx - x, dy = cy - y;
  const all: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const lead: [number, number][] = [];
  if (Math.abs(dx) >= Math.abs(dy) && dx !== 0) lead.push([Math.sign(dx), 0]);
  if (Math.abs(dy) >= Math.abs(dx) && dy !== 0) lead.push([0, Math.sign(dy)]);
  return [...lead, ...all.filter((d) => !lead.some((l) => l[0] === d[0] && l[1] === d[1]))];
}

/**
 * 【無縫の稲妻】(x,y) にいる u が放つ向き：範囲内の敵が最も多い向き。同数なら味方が少ない向き、
 * それも同じなら今の向き（keep）→ 盤面の中央側の順。中央側が複数あるときは rng があればランダムに選ぶ。
 */
export function aimLightning(
  board: BoardLike, u: Unit, x: number, y: number, keep?: [number, number], rng?: { pick<T>(a: readonly T[]): T },
): [number, number] {
  const order = centerwardDirs(x, y);
  let best: [number, number][] = [];
  let bestKey = [-1, 0];
  for (const d of order) {
    let foes = 0, friends = 0;
    for (const [cx, cy] of lightningCells(x, y, d, RICH.unleashWidth)) {
      const o = board.at(cx, cy);
      if (!o || o === u || !isTargetable(o)) continue;
      if (o.team !== u.team) foes++;
      else if (isCounted(o)) friends++;
    }
    const key = [foes, -friends];
    if (key[0] > bestKey[0] || (key[0] === bestKey[0] && key[1] > bestKey[1])) { best = [d]; bestKey = key; }
    else if (key[0] === bestKey[0] && key[1] === bestKey[1]) best.push(d);
  }
  if (keep && best.some((d) => d[0] === keep[0] && d[1] === keep[1])) return keep;
  // 中央側の候補（order の先頭側）で同点のもの
  const [cx, cy] = boardCenter();
  const lead = best.filter((d) => (d[0] !== 0 && Math.sign(cx - x) === d[0]) || (d[1] !== 0 && Math.sign(cy - y) === d[1]));
  if (rng && lead.length > 1) return rng.pick(lead);
  if (rng && !lead.length && x === cx && y === cy && best.length > 1) return rng.pick(best);
  return lead[0] ?? best[0];
}

/** 【無縫の稲妻】(x,y) から dir へ放った稲妻が (px,py) に与えるダメージ（両端の1列は弱い） */
export function lightningDamageAt(x: number, y: number, dir: [number, number], px: number, py: number): number {
  const off = dir[0] === 0 ? Math.abs(px - x) : Math.abs(py - y);
  return off >= Math.floor(RICH.unleashWidth / 2) ? RICH.unleashEdgeDamage : RICH.unleashDamage;
}

export function lightningCells(x: number, y: number, dir: [number, number], width: number): [number, number][] {
  const half = Math.floor(width / 2);
  const out: [number, number][] = [];
  const [dx, dy] = dir;
  for (let k = 0; ; k++) {
    const cx = x + dx * k, cy = y + dy * k;
    if (!inBounds(cx, cy)) break;
    for (let s = -half; s <= half; s++) {
      const px = cx + (dx === 0 ? s : 0), py = cy + (dy === 0 ? s : 0);
      if (!inBounds(px, py) || (px === x && py === y)) continue;
      out.push([px, py]);
    }
  }
  return out;
}
