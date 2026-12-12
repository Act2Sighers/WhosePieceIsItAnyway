import { BOARD_SIZE, PIECES, pieceDef, slideMultiplier, type PieceDef, type Vec } from './pieces';
import { PAWN_CLASS, RICH, SPELLS, type SpellId } from './abilities';
import type { Action, Team, Unit, Via } from './types';

export interface BoardLike {
  at(x: number, y: number): Unit | null;
  readonly units: readonly Unit[];
  readonly time: number;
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
  }
  return out;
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
    for (let i = 0; i < BOARD_SIZE; i++) {
      if (dir[0] !== 0) gens.push([dir[0] > 0 ? 0 : BOARD_SIZE - 1, i]);
      else gens.push([i, dir[1] > 0 ? 0 : BOARD_SIZE - 1]);
    }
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

export function inBounds(x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < BOARD_SIZE && y < BOARD_SIZE;
}

export function defOf(u: Unit): PieceDef {
  return pieceDef(u.kind, !!u.rich);
}

/** 敵の攻撃・爆発の対象になるか（開拓地・爆発待ちは対象外） */
export function isTargetable(u: Unit): boolean {
  return u.alive && !PIECES[u.kind].untargetable && u.bombAt === undefined;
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
  return u.alive && !PIECES[u.kind].uncounted && u.bombAt === undefined;
}

/** 自分の番が来て行動するか（聖骸・開拓地・爆発待ちは行動しない） */
export function canAct(u: Unit): boolean {
  return u.alive && !PIECES[u.kind].immobile && u.bombAt === undefined;
}

/** 成り区域に入っているか */
export function inPromoZone(def: PieceDef, team: Team, x: number): boolean {
  if (!def.promoteTo || !def.promoZone) return false;
  return team === 0 ? x >= BOARD_SIZE - def.promoZone : x <= def.promoZone - 1;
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
      const ndx = x + dx < 0 || x + dx >= BOARD_SIZE ? -dx : dx;
      const ndy = y + dy < 0 || y + dy >= BOARD_SIZE ? -dy : dy;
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
    if (occ === 'empty') out.push({ kind: 'move', x, y, dist: 0, slide: false });
    else if (occ === 'enemy') out.push({ kind: 'attack', mode: 'step', target: board.at(x, y)!, endX: u.x, endY: u.y, dist: 0 });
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

  // 隣接マスへの移動手段を持たない駒（桂馬・ナイト・アシュヴァ・ガジャなど）は、
  // 最奥の1列手前から、最奥へ真っ直ぐ1マスだけ進める（移動のみ。リッチルール）
  if (u.rich && def.steps.length > 0 && !hasAdjacentMove(def)) {
    const x = u.x + forwardSign(u.team);
    if (x === (u.team === 0 ? BOARD_SIZE - 1 : 0) && !board.at(x, u.y)) out.push({ kind: 'move', x, y: u.y, dist: 0, slide: false });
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
  const wallKick = u.technique === 'wallKick';
  for (const v of def.slides) {
    const [dx, dy] = toWorld(v, u.team);
    const { cells, bounce } = slideLine(u.x, u.y, dx, dy, wallKick);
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
  if (u.technique === 'cannon') {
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
      if (u.technique !== 'wallKick' || bounced) continue;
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

/** 攻撃力の倍率（【手管】の歯車・主人、【お喋り】）。(x,y) は攻撃の始点 */
export function attackMultiplier(board: BoardLike, u: Unit, x = u.x, y = u.y): number {
  let m = 1;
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
  return x === 0 || y === 0 || x === BOARD_SIZE - 1 || y === BOARD_SIZE - 1;
}

/** 【無縫の稲妻】(x,y) から dir の向きへ放つ稲妻の範囲（自身のマスは除く） */
/** 【無縫の稲妻】向きの候補（盤面の中央側を先に並べる） */
function centerwardDirs(x: number, y: number): [number, number][] {
  const c = (BOARD_SIZE - 1) / 2;
  const dx = c - x, dy = c - y;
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
  const c = (BOARD_SIZE - 1) / 2;
  const lead = best.filter((d) => (d[0] !== 0 && Math.sign(c - x) === d[0]) || (d[1] !== 0 && Math.sign(c - y) === d[1]));
  if (rng && lead.length > 1) return rng.pick(lead);
  if (rng && !lead.length && x === c && y === c && best.length > 1) return rng.pick(best);
  return lead[0] ?? best[0];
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
