// ストーリーモードのフィールドの描画（盤面・障害物・操作キャラクター・盤面の切り替わりの演出）。
import { FIELD, FIELD_N, type FieldMap, type FieldState, type MoveResult, type WorldPos } from '../story/field';
import { drawBoardBase, drawBoardLines } from './boardStyle';
import { CANVAS_PX, CELL, PAD, BOARD_PX, TEAM_COLOR, drawCharacter } from './draw';
import { uniqueSprite } from './sprites';

/** 操作キャラクターの見た目（後で選べるようにする予定。今は固定） */
export const PLAYER_LOOK = 'shogi_Hohei-Chan_Longing(Agile)';

/** 隣の盤面との間の隙間（ふだんは画面の外。盤面が切り替わるときに、境目として見える） */
const GAP = PAD * 2;
/** 盤面1枚ぶんの送り幅 */
const STRIDE = BOARD_PX + GAP;
/** 1マス進む動きの時間 */
const MOVE_T = 0.15;
/** 盤面が切り替わるときに画面が隣へ流れる時間 */
const PAN_T = 0.38;
/** 左右の向きが変わるときに、くるっと回る時間 */
const FLIP_T = 0.28;
/** 進めなかったときに小さく押し返される動きの時間 */
const BUMP_T = 0.16;
/** 盤面の名前を大きく出しておく時間 */
const BANNER_T = 1.4;

const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

/** 全角の盤面名（Ａ〜Ｉ） */
export function boardLabel(id: string): string {
  return `盤面${String.fromCharCode(id.charCodeAt(0) + 0xfee0)}`;
}

interface Tween { from: number; to: number; start: number; dur: number }
const tween = (v: number, now: number): Tween => ({ from: v, to: v, start: now, dur: 0 });
function valueOf(t: Tween, now: number, ease: (t: number) => number): number {
  if (t.dur <= 0) return t.to;
  return t.from + (t.to - t.from) * ease(clamp01((now - t.start) / t.dur));
}

export class FieldView {
  private px = tween(0, 0);
  private py = tween(0, 0);
  private camX = tween(0, 0);
  private camY = tween(0, 0);
  /** 向きの角度（0 = 右向き、π = 左向き）。上下の軸で回る */
  private angle = 0;
  private angleTarget = 0;
  private bump: { dx: number; dy: number; start: number } | null = null;
  private banner: { text: string; start: number } | null = null;
  private moveStart = -1;
  private lastNow = 0;

  constructor(private readonly map: FieldMap = FIELD) {}

  /** 位置・向きを演出なしで合わせる（開始・再開時） */
  reset(state: FieldState, now: number) {
    const w = this.map.toWorld(state.board, state.x, state.y)!;
    const [x, y] = this.worldPx(w);
    const [cx, cy] = this.boardOrigin(w);
    this.px = tween(x, now);
    this.py = tween(y, now);
    this.camX = tween(cx, now);
    this.camY = tween(cy, now);
    this.angle = this.angleTarget = state.facing === 'left' ? Math.PI : 0;
    this.bump = null;
    this.banner = { text: boardLabel(state.board), start: now };
    this.lastNow = now;
  }

  /** 1マス進んだ（または進めなかった）ことを演出に反映する */
  onStep(r: MoveResult, state: FieldState, dx: number, dy: number, now: number) {
    this.angleTarget = state.facing === 'left' ? Math.PI : 0;
    if (!r.moved) {
      this.bump = { dx, dy, start: now };
      return;
    }
    const [fx, fy] = [valueOf(this.px, now, easeOut), valueOf(this.py, now, easeOut)];
    const [tx, ty] = this.worldPx(r.to);
    this.px = { from: fx, to: tx, start: now, dur: MOVE_T };
    this.py = { from: fy, to: ty, start: now, dur: MOVE_T };
    this.moveStart = now;
    this.bump = null;
    if (r.changedBoard) {
      const [cx, cy] = this.boardOrigin(r.to);
      this.camX = { from: valueOf(this.camX, now, easeInOut), to: cx, start: now, dur: PAN_T };
      this.camY = { from: valueOf(this.camY, now, easeInOut), to: cy, start: now, dur: PAN_T };
      this.banner = { text: boardLabel(state.board), start: now };
    }
  }

  /** 全体の位置 → 描画用の座標（盤面の間の隙間を含めた座標。マスの中心） */
  private worldPx(w: WorldPos): [number, number] {
    const bx = Math.floor(w.wx / FIELD_N), by = Math.floor(w.wy / FIELD_N);
    return [bx * STRIDE + (w.wx - bx * FIELD_N + 0.5) * CELL, by * STRIDE + (w.wy - by * FIELD_N + 0.5) * CELL];
  }
  private boardOrigin(w: WorldPos): [number, number] {
    return [Math.floor(w.wx / FIELD_N) * STRIDE, Math.floor(w.wy / FIELD_N) * STRIDE];
  }

  render(ctx: CanvasRenderingContext2D, state: FieldState, now: number) {
    const dt = Math.min(0.1, Math.max(0, now - this.lastNow));
    this.lastNow = now;
    // 向き：目標の角度へ一定の速さで回る
    const da = this.angleTarget - this.angle;
    if (da !== 0) {
      const stepA = (Math.PI / FLIP_T) * dt;
      this.angle = Math.abs(da) <= stepA ? this.angleTarget : this.angle + Math.sign(da) * stepA;
    }

    ctx.save();
    ctx.fillStyle = '#16181c';
    ctx.fillRect(0, 0, CANVAS_PX, CANVAS_PX);
    ctx.beginPath();
    ctx.rect(0, 0, CANVAS_PX, CANVAS_PX);
    ctx.clip();
    const camX = valueOf(this.camX, now, easeInOut), camY = valueOf(this.camY, now, easeInOut);
    const ox = PAD - camX, oy = PAD - camY;
    // 画面に入る盤面だけ描く
    for (let by = 0; by < this.map.rows; by++) {
      for (let bx = 0; bx < this.map.cols; bx++) {
        const b = this.map.board(bx, by);
        if (!b) continue;
        const x0 = ox + bx * STRIDE, y0 = oy + by * STRIDE;
        if (x0 > CANVAS_PX || y0 > CANVAS_PX || x0 + BOARD_PX < 0 || y0 + BOARD_PX < 0) continue;
        drawBoardBase(ctx, x0, y0, BOARD_PX, CELL);
        drawBoardLines(ctx, x0, y0, BOARD_PX, CELL);
        for (let y = 0; y < FIELD_N; y++) {
          for (let x = 0; x < FIELD_N; x++) if (b.blocked[y][x]) drawObstacle(ctx, x0 + x * CELL, y0 + y * CELL, CELL);
        }
      }
    }

    // 操作キャラクター
    let cx = ox + valueOf(this.px, now, easeOut), cy = oy + valueOf(this.py, now, easeOut);
    const mt = this.moveStart >= 0 ? clamp01((now - this.moveStart) / MOVE_T) : 1;
    const hop = mt < 1 ? Math.sin(Math.PI * mt) * CELL * 0.08 : 0;
    if (this.bump) {
      const bt = (now - this.bump.start) / BUMP_T;
      if (bt >= 1) this.bump = null;
      else {
        const k = Math.sin(Math.PI * bt) * CELL * 0.1;
        const n = Math.hypot(this.bump.dx, this.bump.dy) || 1;
        cx += (this.bump.dx / n) * k;
        cy += (this.bump.dy / n) * k;
      }
    }
    // 影
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + CELL * 0.36, CELL * 0.3 * (1 - hop / CELL), CELL * 0.08, 0, 0, Math.PI * 2);
    ctx.fill();
    const sp = uniqueSprite(PLAYER_LOOK);
    if (sp) drawCharacter(ctx, sp, cx, cy - hop, CELL * 0.92, Math.cos(this.angle), TEAM_COLOR[0]);
    else {
      ctx.fillStyle = TEAM_COLOR[0];
      ctx.beginPath();
      ctx.arc(cx, cy - hop, CELL * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 今いる盤面の名前（上の余白）。切り替わった直後は大きく出す
    ctx.save();
    ctx.fillStyle = '#c9c4b5';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(boardLabel(state.board), CANVAS_PX / 2, PAD / 2);
    if (this.banner) {
      const t = (now - this.banner.start) / BANNER_T;
      if (t >= 1) this.banner = null;
      else {
        const a = t < 0.15 ? t / 0.15 : t > 0.7 ? (1 - t) / 0.3 : 1;
        ctx.globalAlpha = a;
        const w = 220, h = 54, y = PAD + CELL * 0.9;
        ctx.fillStyle = 'rgba(20,22,26,0.78)';
        roundRect(ctx, CANVAS_PX / 2 - w / 2, y - h / 2, w, h, 10);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,211,77,0.7)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#ffe7b0';
        ctx.font = 'bold 26px system-ui, sans-serif';
        ctx.fillText(this.banner.text, CANVAS_PX / 2, y + 1);
      }
    }
    ctx.restore();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 障害物（仮の見た目：石のブロック） */
function drawObstacle(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  const m = 3;
  ctx.fillStyle = '#4b4741';
  roundRect(ctx, x + m, y + m, s - 2 * m, s - 2 * m, 6);
  ctx.fill();
  ctx.fillStyle = '#625d55';
  roundRect(ctx, x + m, y + m, s - 2 * m, (s - 2 * m) * 0.42, 6);
  ctx.fill();
  ctx.strokeStyle = '#2b2925';
  ctx.lineWidth = 2;
  roundRect(ctx, x + m, y + m, s - 2 * m, s - 2 * m, 6);
  ctx.stroke();
  // ひび
  ctx.strokeStyle = 'rgba(30,28,25,0.6)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x + s * 0.32, y + s * 0.5);
  ctx.lineTo(x + s * 0.45, y + s * 0.62);
  ctx.lineTo(x + s * 0.4, y + s * 0.78);
  ctx.moveTo(x + s * 0.62, y + s * 0.2);
  ctx.lineTo(x + s * 0.7, y + s * 0.34);
  ctx.stroke();
}
