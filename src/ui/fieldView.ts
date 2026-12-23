// ストーリーモードのフィールドの描画（盤面・障害物・操作キャラクター・盤面の切り替わりの演出）。
import type { StageId } from '../story/stages';
import { AREAS, FIELD_N, gateStoneStage, placeLabel, type Cell, type FieldMap, type FieldState, type MoveResult, type WorldPos } from '../story/field';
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
/** 白い碁石が退いて消えるまでの時間 */
const CLEAR_T = 0.9;
/** 別の区域へ移ったときに、暗転から明けるまでの時間 */
const FADE_T = 0.45;

const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));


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
  private fadeStart = -1;
  /** 退いている途中の白い碁石（ステージ → 始まった時刻） */
  private vanishing = new Map<StageId, number>();
  private map: FieldMap = AREAS.base.map;

  /** 位置・向きを演出なしで合わせる（開始・再開時） */
  reset(state: FieldState, now: number) {
    this.map = AREAS[state.area].map;
    const w = this.map.toWorld(state.board, state.x, state.y)!;
    const [x, y] = this.worldPx(w);
    const [cx, cy] = this.boardOrigin(w);
    this.px = tween(x, now);
    this.py = tween(y, now);
    this.camX = tween(cx, now);
    this.camY = tween(cy, now);
    this.angle = this.angleTarget = state.facing === 'left' ? Math.PI : 0;
    this.bump = null;
    this.banner = { text: placeLabel(state.area, state.board), start: now };
    this.lastNow = now;
    this.moveStart = -1;
  }

  /** ステージが解放された：出入口を塞いでいた白い碁石を退かせる */
  onUnlock(stages: StageId[], now: number) {
    for (const s of stages) this.vanishing.set(s, now);
  }

  /** 1マス進んだ（または進めなかった）ことを演出に反映する */
  onStep(r: MoveResult, state: FieldState, dx: number, dy: number, now: number) {
    this.angleTarget = state.facing === 'left' ? Math.PI : 0;
    if (!r.moved) {
      this.bump = { dx, dy, start: now };
      return;
    }
    if (r.changedArea) {
      // 別の区域：暗転から明けて、出入口のマスに立っている
      const facing = this.angle;
      this.reset(state, now);
      this.angle = facing;
      this.fadeStart = now;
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
      this.banner = { text: placeLabel(state.area, state.board), start: now };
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

  render(ctx: CanvasRenderingContext2D, state: FieldState, unlocked: ReadonlySet<StageId>, now: number) {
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
          for (let x = 0; x < FIELD_N; x++) {
            const c = b.cells[y][x];
            if (!c) continue;
            const seed = (by * FIELD_N + y) * 131 + (bx * FIELD_N + x) * 17;
            const gate = c === 2 ? gateStoneStage(state.area, b.id, x, y) : null;
            if (gate && unlocked.has(gate)) {
              // 解放されたステージの出入口：退いている途中なら薄れながら沈む。退いた後は描かない
              const st = this.vanishing.get(gate);
              const t = st === undefined ? 1 : (now - st) / CLEAR_T;
              if (t >= 1) continue;
              ctx.save();
              ctx.globalAlpha = 1 - easeOut(t);
              drawStones(ctx, c, x0 + x * CELL, y0 + y * CELL + CELL * 0.25 * easeOut(t), CELL, seed);
              ctx.restore();
              continue;
            }
            drawStones(ctx, c, x0 + x * CELL, y0 + y * CELL, CELL, seed);
          }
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
    // 別の区域へ移った直後の暗転
    if (this.fadeStart >= 0) {
      const t = (now - this.fadeStart) / FADE_T;
      if (t >= 1) this.fadeStart = -1;
      else {
        ctx.fillStyle = `rgba(10,11,13,${1 - easeOut(t)})`;
        ctx.fillRect(0, 0, CANVAS_PX, CANVAS_PX);
      }
    }
    ctx.restore();

    // 今いる盤面の名前（上の余白）。切り替わった直後は大きく出す
    ctx.save();
    ctx.fillStyle = '#c9c4b5';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(placeLabel(state.area, state.board), CANVAS_PX / 2, PAD / 2);
    if (this.banner) {
      const t = (now - this.banner.start) / BANNER_T;
      if (t >= 1) this.banner = null;
      else {
        const a = t < 0.15 ? t / 0.15 : t > 0.7 ? (1 - t) / 0.3 : 1;
        ctx.globalAlpha = a;
        ctx.font = 'bold 26px system-ui, sans-serif';
        const w = Math.max(220, ctx.measureText(this.banner.text).width + 48), h = 54, y = PAD + CELL * 0.9;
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

/** 決まった種から同じ並びを返す乱数（碁石の置き方を毎回同じにする） */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 碁石1つ（少し上から見た円盤） */
function drawStone(ctx: CanvasRenderingContext2D, white: boolean, cx: number, cy: number, r: number) {
  const ry = r * 0.62;
  // 厚み（側面）
  ctx.fillStyle = white ? '#b9b5aa' : '#050506';
  ctx.beginPath();
  ctx.ellipse(cx, cy + r * 0.16, r, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  // 上面
  const g = ctx.createRadialGradient(cx - r * 0.35, cy - ry * 0.45, r * 0.08, cx, cy, r * 1.05);
  if (white) {
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.55, '#ecebe4');
    g.addColorStop(1, '#c9c6bb');
  } else {
    g.addColorStop(0, '#6a6d73');
    g.addColorStop(0.35, '#2a2c30');
    g.addColorStop(1, '#0b0c0e');
  }
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(cx, cy, r, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = white ? 'rgba(120,115,100,0.55)' : 'rgba(0,0,0,0.7)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** 積み上げられた碁石（1 黒・2 白）。下の段から3・2・1個の山にする */
function drawStones(ctx: CanvasRenderingContext2D, cell: Cell, x: number, y: number, s: number, seed: number) {
  const white = cell === 2;
  const rnd = seeded(seed);
  const r = s * 0.2;
  // 山の影
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.ellipse(x + s / 2, y + s * 0.8, s * 0.46, s * 0.14, 0, 0, Math.PI * 2);
  ctx.fill();
  const rows: [number, number][] = [[3, 0.72], [2, 0.52], [1, 0.32]];
  for (const [n, fy] of rows) {
    for (let i = 0; i < n; i++) {
      const fx = 0.5 + (i - (n - 1) / 2) * 0.3;
      const jx = (rnd() - 0.5) * s * 0.06, jy = (rnd() - 0.5) * s * 0.04;
      drawStone(ctx, white, x + s * fx + jx, y + s * fy + jy, r * (0.94 + rnd() * 0.1));
    }
  }
}
