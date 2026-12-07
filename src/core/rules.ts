import { BOARD_SIZE, PIECES, slideMultiplier, type PieceDef, type Vec } from './pieces';
import type { Action, Team, Unit } from './types';

export interface BoardLike {
  at(x: number, y: number): Unit | null;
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
  return PIECES[u.kind];
}

/** 敵の攻撃・爆発の対象になるか（開拓地・爆発待ちは対象外） */
export function isTargetable(u: Unit): boolean {
  return u.alive && !PIECES[u.kind].untargetable && u.bombAt === undefined;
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

/** 盤面上で駒 u が取りうる全行動（待機を含む） */
export function generateActions(board: BoardLike, u: Unit): Action[] {
  const def = defOf(u);
  const { passAllies, healer } = royalTrait(u);
  /** 味方を回復できる（【山越え】は攻撃の代わりに、【灯篭】は攻撃に加えて） */
  const mender = healer || !!u.canMend;
  const out: Action[] = [{ kind: 'wait' }];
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
    else if (occ === 'enemy' && !healer) out.push({ kind: 'attack', mode: 'step', target: board.at(x, y)!, endX: u.x, endY: u.y, dist: 0 });
    else if (occ === 'ally' && mender && canBeHealed(board.at(x, y)!)) out.push({ kind: 'heal', target: board.at(x, y)! });
  }

  // 攻撃専用マス
  if (!healer) {
    for (const v of def.extraAttacks) {
      const [dx, dy] = toWorld(v, u.team);
      const x = u.x + dx, y = u.y + dy;
      if (inBounds(x, y) && occupantIs(x, y) === 'enemy') {
        out.push({ kind: 'attack', mode: 'extra', target: board.at(x, y)!, endX: u.x, endY: u.y, dist: 0 });
      }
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

  // 突進型（【海渡り】の王駒は味方を飛び越えて進める）
  for (const v of def.slides) {
    const [dx, dy] = toWorld(v, u.team);
    for (let k = 1; ; k++) {
      const x = u.x + dx * k, y = u.y + dy * k;
      if (!inBounds(x, y)) break;
      const occ = occupantIs(x, y);
      if (occ === 'empty') {
        out.push({ kind: 'move', x, y, dist: k, slide: true });
        continue;
      }
      if (occ === 'ally' && passAllies) continue;
      if (occ === 'enemy' && !healer) {
        const ex = u.x + dx * (k - 1), ey = u.y + dy * (k - 1);
        // 攻撃の終点（標的の手前）に味方がいる場合は突進できない
        if (k === 1 || !board.at(ex, ey)) {
          out.push({ kind: 'attack', mode: 'slide', target: board.at(x, y)!, endX: ex, endY: ey, dist: k - 1 });
        }
      }
      break;
    }
  }

  return out;
}
