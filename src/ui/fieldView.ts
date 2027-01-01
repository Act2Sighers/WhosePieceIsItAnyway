// ストーリーモードのフィールドの描画（盤面・障害物・操作キャラクター・盤面の切り替わりの演出）。
import type { Facing } from '../story/data';
import { easeBy, type ObjectFx } from '../story/eventRunner';
import type { MoveEase } from '../story/eventTypes';
import { FIELD_N, type FieldArea, type FieldState, type MoveResult, type World, type WorldPos } from '../story/field';
import type { ObjectView } from '../story/runtime';
import { drawBoardBase, drawBoardLines } from './boardStyle';
import { CANVAS_PX, CELL, PAD, BOARD_PX, TEAM_COLOR, drawCharacter } from './draw';
import { drawObject, drawShadow, roundRect } from './fieldArt';
import { uniqueSprite } from './sprites';
import { STEP_HOP } from '../story/routes';

/** 操作キャラクターの既定の見た目（イベントの処理「操作キャラクターの見た目を変える」で変えられる） */
export const PLAYER_LOOK = 'shogi_Hohei-Chan_Longing(Agile)';
/** 軍師（ストーリーモードの主人公）の見た目。試作 */
export const STRATEGIST_LOOK = 'outsider_Strategist';

/** 隣の盤面との間の隙間（ふだんは画面の外。盤面が切り替わるときに、境目として見える） */
const GAP = PAD * 2;
/** 盤面1枚ぶんの送り幅 */
const STRIDE = BOARD_PX + GAP;
/** 1マス進む動きの時間 */
const MOVE_T = STEP_HOP;
/** 盤面が切り替わるときに画面が隣へ流れる時間 */
const PAN_T = 0.38;
/** 左右の向きが変わるときに、くるっと回る時間 */
const FLIP_T = 0.28;
/** 進めなかったときに小さく押し返される動きの時間 */
const BUMP_T = 0.16;
/** 盤面の名前を大きく出しておく時間 */
const BANNER_T = 1.4;
/** イベント以外で（条件が変わって）オブジェクトが現れる・消えるときの時間 */
const FX_T = 0.6;
/** 別の区域へ移ったときに、暗転から明けるまでの時間 */
const FADE_T = 0.45;
/** 1マス進むときに跳ねる高さ（マスの大きさに対する割合） */
const HOP_H = 0.08;

const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));


interface Tween { from: number; to: number; start: number; dur: number; ease?: MoveEase }
const tween = (v: number, now: number): Tween => ({ from: v, to: v, start: now, dur: 0 });
/** ease はその値の既定の動き方（Tween に動き方があればそちら） */
function valueOf(t: Tween, now: number, ease: (t: number) => number): number {
  if (t.dur <= 0) return t.to;
  const k = clamp01((now - t.start) / t.dur);
  return t.from + (t.to - t.from) * (t.ease ? easeBy(t.ease, k) : ease(k));
}
const angleOf = (f: Facing | undefined) => (f === 'left' ? Math.PI : 0);

export class FieldView {
  /** 操作キャラクターの見た目（unique 画像の名前） */
  look = PLAYER_LOOK;
  private px = tween(0, 0);
  private py = tween(0, 0);
  private camX = tween(0, 0);
  private camY = tween(0, 0);
  /** 向きの角度（0 = 右向き、π = 左向き）。上下の軸で回る */
  private angle = 0;
  private angleTarget = 0;
  private bump: { dx: number; dy: number; start: number } | null = null;
  private banner: { text: string; start: number } | null = null;
  /** 盤面の名前を大きく出したい（イベントの間は、終わるまで待ってから出す） */
  private bannerWanted = false;
  /** イベントの間（盤面の名前を大きく出さない） */
  quiet = false;
  /** イベントがカメラを合わせている盤面（null なら操作キャラクターを追う） */
  private camBoard: string | null = null;
  private moveStart = -1;
  private moveDur = MOVE_T;
  /** オブジェクトの向きの角度（id → 今の角度。0 = 右向き、π = 左向き） */
  private objAngle = new Map<string, number>();
  private lastNow = 0;
  private fadeStart = -1;
  /** オブジェクトの見た目の動き（id → 動き・始まった時刻） */
  private objFx = new Map<string, ObjectFx & { start: number }>();
  /** 前のフレームでオブジェクトがあったか（変わったら現れる・消える動きを付ける） */
  private lastPresent = new Map<string, boolean>();
  private map: FieldArea;

  constructor(private readonly world: World) {
    this.map = world.area(world.data.start.area);
  }

  /** 位置・向きを演出なしで合わせる（開始・再開時） */
  reset(state: FieldState, now: number) {
    this.map = this.world.area(state.area);
    const w = this.map.toWorld(state.board, state.x, state.y)!;
    const [x, y] = this.worldPx(w);
    const [cx, cy] = this.boardOrigin(w);
    this.px = tween(x, now);
    this.py = tween(y, now);
    this.camX = tween(cx, now);
    this.camY = tween(cy, now);
    this.angle = this.angleTarget = angleOf(state.facing);
    this.bump = null;
    this.banner = null;
    this.bannerWanted = true;
    this.camBoard = null;
    this.lastNow = now;
    this.moveStart = -1;
    this.objFx.clear();
    this.lastPresent.clear();
    this.objAngle.clear();
  }

  /** カメラを盤面へ動かす（null なら操作キャラクターの盤面へ戻して、また追うようにする） */
  setCamera(board: string | null, state: FieldState, ms: number, ease: MoveEase, now: number) {
    const w = board === null ? this.map.toWorld(state.board, state.x, state.y) : this.map.toWorld(board, 0, 0);
    if (!w) return;
    this.camBoard = board;
    const [cx, cy] = this.boardOrigin(w);
    const dur = ease === 'instant' ? 0 : ms / 1000;
    this.camX = { from: valueOf(this.camX, now, easeInOut), to: cx, start: now, dur, ease };
    this.camY = { from: valueOf(this.camY, now, easeInOut), to: cy, start: now, dur, ease };
  }

  /** 操作キャラクターの向きを変える（くるっと回る） */
  face(facing: Facing) {
    this.angleTarget = angleOf(facing);
  }

  /** イベントが操作キャラクターを隣のマスへ歩かせた（hop 秒で跳ねて進む） */
  walk(state: FieldState, changedBoard: boolean, hop: number, now: number) {
    this.angleTarget = angleOf(state.facing);
    const to = this.map.toWorld(state.board, state.x, state.y);
    if (!to) return;
    this.glide(to, hop, now);
    if (changedBoard) this.follow(to, state, now);
  }

  /** 操作キャラクターの描く位置を、to へ dur 秒で動かす */
  private glide(to: WorldPos, dur: number, now: number) {
    const [fx, fy] = [valueOf(this.px, now, easeOut), valueOf(this.py, now, easeOut)];
    const [tx, ty] = this.worldPx(to);
    this.px = { from: fx, to: tx, start: now, dur };
    this.py = { from: fy, to: ty, start: now, dur };
    this.moveStart = dur > 0 ? now : -1;
    this.moveDur = dur;
    this.bump = null;
  }

  /** 操作キャラクターが別の盤面へ移った：カメラが追っていれば流し、盤面の名前を出す */
  private follow(to: WorldPos, _state: FieldState, now: number) {
    this.bannerWanted = true;
    if (this.camBoard !== null) return;
    const [cx, cy] = this.boardOrigin(to);
    this.camX = { from: valueOf(this.camX, now, easeInOut), to: cx, start: now, dur: PAN_T };
    this.camY = { from: valueOf(this.camY, now, easeInOut), to: cy, start: now, dur: PAN_T };
  }

  /** イベントがオブジェクトを置いた・動かした・取り除いた */
  onObjectFx(id: string, fx: ObjectFx, now: number) {
    this.objFx.set(id, { ...fx, start: now });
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
    this.glide(r.to, MOVE_T, now);
    if (r.changedBoard) this.follow(r.to, state, now);
  }

  /** 全体の位置 → 描画用の座標（盤面の間の隙間を含めた座標。マスの中心） */
  private worldPx(w: WorldPos): [number, number] {
    const bx = Math.floor(w.wx / FIELD_N), by = Math.floor(w.wy / FIELD_N);
    return [bx * STRIDE + (w.wx - bx * FIELD_N + 0.5) * CELL, by * STRIDE + (w.wy - by * FIELD_N + 0.5) * CELL];
  }
  private boardOrigin(w: WorldPos): [number, number] {
    return [Math.floor(w.wx / FIELD_N) * STRIDE, Math.floor(w.wy / FIELD_N) * STRIDE];
  }

  render(ctx: CanvasRenderingContext2D, state: FieldState, view: ObjectView, now: number) {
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
    const visible = (x0: number, y0: number) => !(x0 > CANVAS_PX || y0 > CANVAS_PX || x0 + BOARD_PX < 0 || y0 + BOARD_PX < 0);
    for (let by = 0; by < this.map.rows; by++) {
      for (let bx = 0; bx < this.map.cols; bx++) {
        if (this.map.board(bx, by) === null) continue;
        const x0 = ox + bx * STRIDE, y0 = oy + by * STRIDE;
        if (!visible(x0, y0)) continue;
        drawBoardBase(ctx, x0, y0, BOARD_PX, CELL);
        drawBoardLines(ctx, x0, y0, BOARD_PX, CELL);
      }
    }

    // オブジェクトと操作キャラクターを、画面の上にあるものから順に描く（下のものが手前）
    let cx = ox + valueOf(this.px, now, easeOut), cy = oy + valueOf(this.py, now, easeOut);
    const draws: { y: number; draw: () => void }[] = [];
    const cellPx = (p: { board: string; x: number; y: number }): [number, number] | null => {
      const bp = this.map.boardPos(p.board);
      return bp ? [ox + bp[0] * STRIDE + p.x * CELL, oy + bp[1] * STRIDE + p.y * CELL] : null;
    };
    for (const o of this.map.objects) {
      const present = view.present(o);
      const was = this.lastPresent.get(o.id);
      this.lastPresent.set(o.id, present);
      let fx = this.objFx.get(o.id);
      if (was !== undefined && was !== present && (!fx || fx.type === 'move')) {
        // イベントの処理によらず（条件が変わって）現れた・消えた
        const nf: ObjectFx & { start: number } = { type: present ? 'appear' : 'vanish', dur: FX_T, start: now };
        this.objFx.set(o.id, nf);
        fx = nf;
      }
      const t = fx ? (fx.dur > 0 ? clamp01((now - fx.start) / fx.dur) : 1) : 1;
      if (fx && t >= 1) this.objFx.delete(o.id);
      const active = fx && t < 1 ? fx : null;
      if (!present && active?.type !== 'vanish') continue;
      const p = view.pos(o);
      let at = cellPx(p);
      if (!at) continue;
      let lift = 0;
      if (active?.type === 'move') {
        const from = cellPx(active.from);
        if (from) {
          // 歩いている途中は、操作キャラクターと同じように跳ねて進む
          const k = active.walk ? easeOut(t) : easeBy(active.ease, t);
          at = [from[0] + (at[0] - from[0]) * k, from[1] + (at[1] - from[1]) * k];
        }
        if (active.walk) lift = Math.sin(Math.PI * t) * CELL * HOP_H;
      } else if (active?.type === 'leave') {
        // 歩き去る途中：1マスずつ跳ねて進む（盤面の外へも出る）
        const el = (now - active.start);
        const i = Math.min(active.n - 1, Math.floor(el / active.step));
        const u = active.hop > 0 ? clamp01((el - i * active.step) / active.hop) : 1;
        const [ax, ay] = this.worldPx({ wx: active.from.wx + active.dx * i, wy: active.from.wy + active.dy * i });
        const [bx2, by2] = this.worldPx({ wx: active.from.wx + active.dx * (i + 1), wy: active.from.wy + active.dy * (i + 1) });
        const k = easeOut(u);
        at = [ox + ax + (bx2 - ax) * k - CELL / 2, oy + ay + (by2 - ay) * k - CELL / 2];
        lift = u < 1 ? Math.sin(Math.PI * u) * CELL * HOP_H : 0;
      }
      const [x, y] = at;
      // 向き：変わったら、くるっと回って変わる
      const facing = view.facing(o);
      const target = angleOf(facing);
      let ang = this.objAngle.get(o.id) ?? target;
      if (ang !== target) {
        const stepA = (Math.PI / FLIP_T) * dt;
        ang = Math.abs(target - ang) <= stepA ? target : ang + Math.sign(target - ang) * stepA;
      }
      this.objAngle.set(o.id, ang);
      if (x > CANVAS_PX || y > CANVAS_PX || x + CELL < 0 || y + CELL < 0) continue;
      // 模様は元の位置で決める（動いても模様は変わらない）
      const bp0 = this.map.boardPos(o.board) ?? [0, 0];
      const seed = ((bp0[1] * FIELD_N + o.y) * 131 + (bp0[0] * FIELD_N + o.x) * 17);
      let alpha = 1, sink = 0;
      const shown = facing === (o.facing ?? 'right') ? o : { ...o, facing };
      const pose = { scaleX: Math.cos(ang), lift };
      if (active?.type === 'vanish') { alpha = 1 - easeOut(t); sink = CELL * 0.25 * easeOut(t); }
      else if (active?.type === 'appear') { alpha = easeOut(t); sink = CELL * 0.25 * (1 - easeOut(t)); }
      draws.push({ y: y + CELL / 2, draw: () => {
        if (alpha >= 1 && sink === 0) { drawObject(ctx, shown, x, y, CELL, seed, pose); return; }
        ctx.save();
        ctx.globalAlpha = alpha;
        drawObject(ctx, shown, x, y + sink, CELL, seed, pose);
        ctx.restore();
      } });
    }
    const mt = this.moveStart >= 0 && this.moveDur > 0 ? clamp01((now - this.moveStart) / this.moveDur) : 1;
    const hop = mt < 1 ? Math.sin(Math.PI * mt) * CELL * HOP_H : 0;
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
    draws.push({ y: cy + 0.01, draw: () => {
      drawShadow(ctx, cx, cy, CELL, 1 - hop / CELL);
      const sp = uniqueSprite(this.look) ?? uniqueSprite(PLAYER_LOOK);
      if (sp) drawCharacter(ctx, sp, cx, cy - hop, CELL * 0.92, Math.cos(this.angle), TEAM_COLOR[0]);
      else {
        ctx.fillStyle = TEAM_COLOR[0];
        ctx.beginPath();
        ctx.arc(cx, cy - hop, CELL * 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
    } });
    draws.sort((a, b) => a.y - b.y);
    for (const d of draws) d.draw();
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
    // カメラを合わせている盤面があれば、その盤面の名前
    const shownBoard = this.camBoard !== null && this.map.hasBoard(this.camBoard) ? this.camBoard : state.board;
    ctx.fillText(this.world.placeLabel(state.area, shownBoard), CANVAS_PX / 2, PAD / 2);
    if (this.bannerWanted && !this.quiet) {
      this.bannerWanted = false;
      this.banner = { text: this.world.placeLabel(state.area, state.board), start: now };
    }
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
