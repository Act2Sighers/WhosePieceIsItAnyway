import { inDeployZone } from '../core/formations';
import { MAX_NON_KING, PIECES, pieceDefAt, type PieceId } from '../core/pieces';
import type { Placement, Team, TeamSetup } from '../core/types';
import { CELL, PAD, cellCenter, drawBoard, drawCrown, drawPiece } from './draw';
import { lookCount } from './sprites';

/** パレットのツール：駒の配置／消しゴム／王冠（王駒の指定） */
export type Tool = PieceId | 'erase' | 'crown';

/** 編成画面の状態と操作 */
export class Editor {
  tool: Tool = 'FU';
  hover: { x: number; y: number } | null = null;
  drag: { team: Team; x: number; y: number; px: number; py: number; moved: boolean } | null = null;

  /** 王冠を付けられる駒か（スタンダードルールでは原作の王だけ） */
  canCrown: (kind: PieceId) => boolean = () => true;
  /** 1チームの王冠の数の上限（二人王冠モードなら 2） */
  crowns: 1 | 2 = 1;
  /** 各チームで最後に王冠を付けた駒（二人王冠モードで3体目に付けたとき、もう一方の王冠を移す） */
  private lastCrowned: [Placement | null, Placement | null] = [null, null];
  /** 操作が決まりに反して何もしなかったときに呼ぶ（理由を画面に出す） */
  onRefuse: (msg: string) => void = () => {};

  constructor(public setups: [TeamSetup, TeamSetup], private onChange: () => void) {}

  pieceAt(x: number, y: number): { team: Team; p: Placement } | null {
    for (const team of [0, 1] as const) {
      const p = this.setups[team].pieces.find((q) => q.x === x && q.y === y);
      if (p) return { team, p };
    }
    return null;
  }

  teamOfCell(x: number): Team | null {
    if (inDeployZone(0, x)) return 0;
    if (inDeployZone(1, x)) return 1;
    return null;
  }

  nonKingCount(team: Team) {
    return this.setups[team].pieces.filter((p) => !p.king).length;
  }

  kingOf(team: Team): Placement | undefined {
    return this.setups[team].pieces.find((p) => p.king);
  }

  kingsOf(team: Team): Placement[] {
    return this.setups[team].pieces.filter((p) => p.king);
  }

  /** 王冠の数の上限を変える。減らしたときは、後から付けた王冠を外す */
  setCrowns(n: 1 | 2) {
    this.crowns = n;
    if (n === 1) {
      for (const team of [0, 1] as const) {
        const ks = this.kingsOf(team);
        if (ks.length < 2) continue;
        const drop = this.lastCrowned[team] && ks.includes(this.lastCrowned[team]!) ? this.lastCrowned[team]! : ks[ks.length - 1];
        drop.king = false;
      }
    }
    this.lastCrowned = [null, null];
    this.onChange();
  }

  /** チームの編成を丸ごと置き換える（プリセット適用など） */
  replace(team: Team, setup: TeamSetup) {
    this.setups[team] = setup;
    this.lastCrowned[team] = null;
    this.onChange();
  }

  /**
   * (x,y) の駒を王駒にする（同じチームの他の駒からは王位を外す）。
   * 二人王冠モードでは2体まで付けられ、3体目に付けると先に付けた方の王冠が移る。王駒が2体のときに王駒を選ぶと王冠を外す。
   * 同名の駒を2体とも王駒にはできない
   */
  crown(x: number, y: number) {
    const hit = this.pieceAt(x, y);
    if (!hit || !this.canCrown(hit.p.kind)) return;
    const team = hit.team;
    if (this.crowns === 1) {
      for (const p of this.setups[team].pieces) p.king = p === hit.p;
    } else {
      const ks = this.kingsOf(team);
      if (hit.p.king) {
        if (ks.length < 2) return;
        hit.p.king = false;
        if (this.lastCrowned[team] === hit.p) this.lastCrowned[team] = null;
      } else {
        // 残す王駒：2体いれば最後に付けた方（分からなければ先に並んでいる方）
        const keep = ks.length < 2 ? ks[0] : (this.lastCrowned[team] && ks.includes(this.lastCrowned[team]!) ? this.lastCrowned[team]! : ks[0]);
        if (keep && keep.kind === hit.p.kind) {
          this.onRefuse('同名の駒を2体とも王駒にはできません');
          return;
        }
        for (const p of this.setups[team].pieces) p.king = p === hit.p || p === keep;
        this.lastCrowned[team] = hit.p;
      }
    }
    this.onChange();
  }

  /** クリック（ドラッグなし）でのツール適用 */
  applyTool(x: number, y: number) {
    const team = this.teamOfCell(x);
    if (team === null) return;
    const hit = this.pieceAt(x, y);
    if (this.tool === 'erase') {
      this.remove(x, y);
      return;
    }
    if (this.tool === 'crown') {
      this.crown(x, y);
      return;
    }
    // 見た目が複数ある駒（ナンバーズ）は、置いたときにパターンをランダムに選ぶ。素札は月をランダムに選ぶ
    const n = lookCount(this.tool);
    const look = n > 0 ? Math.floor(Math.random() * n) : undefined;
    const month = PIECES[this.tool].monthly ? 1 + Math.floor(Math.random() * 12) : undefined;
    if (hit) {
      // 二人王冠モードで、もう1体の王駒と同名になる置き換えはしない
      if (hit.p.king && this.kingsOf(team).some((k) => k !== hit.p && k.kind === this.tool)) {
        this.onRefuse('同名の駒を2体とも王駒にはできません');
        return;
      }
      hit.p.kind = this.tool; // 王駒の上に置いた場合は、王位を保ったまま駒の種類が変わる
      if (look !== undefined) hit.p.look = look;
      else delete hit.p.look;
      if (month !== undefined) hit.p.month = month;
      else delete hit.p.month;
    } else {
      if (this.nonKingCount(team) >= MAX_NON_KING) return;
      const p: Placement = { kind: this.tool, x, y };
      if (look !== undefined) p.look = look;
      if (month !== undefined) p.month = month;
      this.setups[team].pieces.push(p);
    }
    this.onChange();
  }

  remove(x: number, y: number) {
    const hit = this.pieceAt(x, y);
    if (!hit || hit.p.king) return; // 王駒は消せない（先に王冠を別の駒へ移す）
    const arr = this.setups[hit.team].pieces;
    arr.splice(arr.indexOf(hit.p), 1);
    this.onChange();
  }

  /** 同じ陣営内で駒を移動（移動先に駒があれば入れ替え） */
  moveOrSwap(fx: number, fy: number, tx: number, ty: number) {
    const from = this.pieceAt(fx, fy);
    if (!from || this.teamOfCell(tx) !== from.team) return;
    const to = this.pieceAt(tx, ty);
    if (to) {
      to.p.x = fx;
      to.p.y = fy;
    }
    from.p.x = tx;
    from.p.y = ty;
    this.onChange();
  }

  render(ctx: CanvasRenderingContext2D) {
    drawBoard(ctx, { zones: true });
    const h = this.hover;
    if (h && this.teamOfCell(h.x) !== null) {
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fillRect(PAD + h.x * CELL, PAD + h.y * CELL, CELL, CELL);
    }
    for (const team of [0, 1] as const) {
      for (const p of this.setups[team].pieces) {
        if (this.drag?.moved && this.drag.x === p.x && this.drag.y === p.y) continue;
        const [cx, cy] = cellCenter(p.x, p.y);
        // 見た目のパターンがまだ決まっていない駒（ランダム編成のナンバーズなど）はここで決めて、戦闘にも引き継ぐ
        if (p.look === undefined && lookCount(p.kind) > 0) p.look = Math.floor(Math.random() * lookCount(p.kind));
        if (p.month === undefined && PIECES[p.kind].monthly) p.month = 1 + Math.floor(Math.random() * 12);
        drawPiece(ctx, p.kind, team, cx, cy, 60, { look: p.look, month: p.month });
        if (p.king) drawCrown(ctx, cx - CELL * 0.33, cy - CELL * 0.36, 16);
      }
    }
    if (this.drag?.moved) {
      const hit = this.pieceAt(this.drag.x, this.drag.y);
      if (hit) {
        ctx.globalAlpha = 0.85;
        drawPiece(ctx, hit.p.kind, hit.team, this.drag.px, this.drag.py, 60, { look: hit.p.look, month: hit.p.month });
        ctx.globalAlpha = 1;
      }
    }
  }
}

/** 駒の動き方の図（前方 = 右）を描く */
/** 動き方の図。count を渡すと、その持ち数のときの動きを描く（持ち数を持つ駒のみ） */
export function drawMoveDiagram(ctx: CanvasRenderingContext2D, kind: PieceId, px: number, count?: number) {
  const def = pieceDefAt(kind, false, count);
  const n = 5, c = px / n, mid = 2;
  ctx.fillStyle = '#e9d3a3';
  ctx.fillRect(0, 0, px, px);
  ctx.strokeStyle = '#8a6a35';
  ctx.lineWidth = 1;
  for (let i = 0; i <= n; i++) {
    ctx.beginPath(); ctx.moveTo(i * c, 0); ctx.lineTo(i * c, px); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * c); ctx.lineTo(px, i * c); ctx.stroke();
  }
  const center = (f: number, s: number): [number, number] => [(mid + f + 0.5) * c, (mid + s + 0.5) * c];

  // 突進方向：線と矢印
  ctx.strokeStyle = '#2f6fd6';
  ctx.fillStyle = '#2f6fd6';
  ctx.lineWidth = 3;
  for (const [f, s] of def.slides) {
    const [x0, y0] = center(0, 0);
    const [x1, y1] = center(f * 2.3, s * 2.3);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    const ang = Math.atan2(y1 - y0, x1 - x0);
    ctx.beginPath();
    ctx.moveTo(x1 + Math.cos(ang) * 6, y1 + Math.sin(ang) * 6);
    ctx.lineTo(x1 + Math.cos(ang + 2.5) * 8, y1 + Math.sin(ang + 2.5) * 8);
    ctx.lineTo(x1 + Math.cos(ang - 2.5) * 8, y1 + Math.sin(ang - 2.5) * 8);
    ctx.fill();
  }
  // 1マス型：塗りの丸
  ctx.fillStyle = '#1d8a3a';
  for (const [f, s] of def.steps) {
    const [x, y] = center(f, s);
    ctx.beginPath(); ctx.arc(x, y, c * 0.22, 0, Math.PI * 2); ctx.fill();
  }
  // 初回2マス：白抜きの丸
  if (def.pawnDouble) {
    const [x, y] = center(2, 0);
    ctx.strokeStyle = '#1d8a3a';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, c * 0.22, 0, Math.PI * 2); ctx.stroke();
  }
  // 攻撃専用：×
  ctx.strokeStyle = '#c0261c';
  ctx.lineWidth = 3;
  for (const [f, s] of def.extraAttacks) {
    const [x, y] = center(f, s);
    const r = c * 0.2;
    ctx.beginPath(); ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke();
  }
  const [cx, cy] = center(0, 0);
  drawPiece(ctx, kind, 0, cx, cy, c * 0.95, { noLabel: true });
}
