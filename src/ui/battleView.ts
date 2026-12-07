import type { Battle } from '../core/battle';
import { RICH, promotionOf, promotionProgress } from '../core/abilities';
import { PIECES } from '../core/pieces';
import { isCounted } from '../core/rules';
import type { BattleEvent, Unit } from '../core/types';
import { CANVAS_PX, CELL, PAD, TEAM_COLOR, TEAM_PLATE, cellCenter, drawBoard, drawCrown, drawPiece, hpColor } from './draw';
import { shortName } from './sprites';

interface Slide { fx: number; fy: number; tx: number; ty: number; t0: number; dur: number }
interface Visual {
  slide?: Slide;
  bump?: { dx: number; dy: number; t0: number };
  hitT?: number;
  promoteT?: number;
  /** 撃破された駒が消え始める時刻（攻撃の着弾に合わせる） */
  deathT?: number;
}

/** 攻撃演出。座標はキャンバス上のピクセル */
type Fx =
  /** 突進の軌跡：S から A まで駒と一緒に伸び、着弾時に T まで突き抜ける */
  | { kind: 'streak'; sx: number; sy: number; ax: number; ay: number; tx: number; ty: number; color: string; t0: number; travel: number }
  /** 跳躍攻撃の弧：A から T へ弧を描いて飛ぶ */
  | { kind: 'arc'; ax: number; ay: number; tx: number; ty: number; color: string; t0: number; travel: number }
  /** 隣接攻撃の突き */
  | { kind: 'jab'; ax: number; ay: number; tx: number; ty: number; color: string; t0: number }
  /** 着弾の波紋 */
  | { kind: 'ring'; x: number; y: number; color: string; t0: number }
  /** 爆発（中心マスから radius マスの正方形） */
  | { kind: 'blast'; cx: number; cy: number; radius: number; t0: number }
  /** 復活・王位継承の光の柱 */
  | { kind: 'pillar'; x: number; y: number; color: string; t0: number }
  /** 攻撃した駒の光 */
  | { kind: 'glow'; x: number; y: number; color: string; t0: number };

const FX_FADE = 0.4;
interface Popup { x: number; y: number; text: string; color: string; t0: number; big?: boolean; small?: boolean }

const DEATH_FADE = 0.7;
const ease = (t: number) => 1 - (1 - t) * (1 - t);

export interface LogEntry { time: number; text: string; cls: string }

/** 戦闘イベントを受け取り、アニメーション付きで盤面を描く */
export class BattleView {
  private vis = new Map<number, Visual>();
  private popups: Popup[] = [];
  private fx: Fx[] = [];
  hoverUid: number | null = null;

  constructor(private battle: Battle, private onLog: (e: LogEntry) => void) {}

  private v(uid: number): Visual {
    let v = this.vis.get(uid);
    if (!v) this.vis.set(uid, (v = {}));
    return v;
  }

  private unit(uid: number): Unit {
    return this.battle.units.find((u) => u.uid === uid)!;
  }

  private label(u: Unit, kind = u.kind) {
    return `${u.team === 0 ? '左' : '右'}の${PIECES[kind].name}`;
  }

  consume(events: BattleEvent[]) {
    for (const e of events) {
      switch (e.type) {
        case 'move': {
          const dist = Math.max(Math.abs(e.tx - e.fx), Math.abs(e.ty - e.fy));
          const dur = e.slide ? 0.07 + 0.035 * dist : 0.16;
          this.v(e.uid).slide = { fx: e.fx, fy: e.fy, tx: e.tx, ty: e.ty, t0: e.time, dur };
          break;
        }
        case 'attack': {
          let delay = 0;
          if (e.ax !== e.fx || e.ay !== e.fy) {
            const dist = Math.max(Math.abs(e.ax - e.fx), Math.abs(e.ay - e.fy));
            delay = 0.07 + 0.035 * dist;
            this.v(e.uid).slide = { fx: e.fx, fy: e.fy, tx: e.ax, ty: e.ay, t0: e.time, dur: delay };
          }
          const dx = Math.sign(e.tx - e.ax), dy = Math.sign(e.ty - e.ay);
          this.v(e.uid).bump = { dx, dy, t0: e.time + delay };
          const color = TEAM_COLOR[this.unit(e.uid).team];
          const [sx, sy] = cellCenter(e.fx, e.fy);
          const [ax, ay] = cellCenter(e.ax, e.ay);
          const [px, py] = cellCenter(e.tx, e.ty);
          const reach = Math.max(Math.abs(e.tx - e.ax), Math.abs(e.ty - e.ay));
          let impact: number;
          if (e.mode === 'slide') {
            impact = e.time + delay + 0.06;
            this.fx.push({ kind: 'streak', sx, sy, ax, ay, tx: px, ty: py, color, t0: e.time, travel: delay });
          } else if (reach >= 2) {
            // 桂馬・ナイト・ガジャなど離れたマスへの攻撃は弧を描いて飛ぶ
            const travel = 0.12 + 0.05 * reach;
            impact = e.time + travel;
            this.fx.push({ kind: 'arc', ax, ay, tx: px, ty: py, color, t0: e.time, travel });
          } else {
            impact = e.time + 0.06;
            this.fx.push({ kind: 'jab', ax, ay, tx: px, ty: py, color, t0: e.time });
          }
          this.fx.push({ kind: 'glow', x: ax, y: ay, color, t0: e.time + delay });
          this.fx.push({ kind: 'ring', x: px, y: py, color, t0: impact });
          if (e.evaded) {
            // 【飛行術】回避
            this.popups.push({ x: px, y: py - 10, text: '回避', color: '#9fe3ff', t0: impact, big: true });
            break;
          }
          this.v(e.target).hitT = impact;
          const big = e.mode === 'slide' && e.dist >= 3;
          this.popups.push({ x: px, y: py - 10, text: String(e.dmg), color: big ? '#ffd34d' : '#fff', t0: impact, big });
          // 【獅子の先制】【鏡の使命】
          if (e.lion) this.popups.push({ x: px, y: py - 30, text: '獅子', color: '#ffb347', t0: impact, small: true });
          if (e.armored) this.popups.push({ x: px + 18, y: py + 4, text: '装甲', color: '#cfe8ff', t0: impact, small: true });
          break;
        }
        case 'bond': {
          const u = this.unit(e.uid), k = this.unit(e.target);
          const [px, py] = cellCenter(u.x, u.y);
          this.fx.push({ kind: 'ring', x: px, y: py, color: '#e6e9f0', t0: e.time });
          const [kx, ky] = cellCenter(k.x, k.y);
          this.fx.push({ kind: 'ring', x: kx, y: ky, color: '#e6e9f0', t0: e.time });
          break;
        }
        case 'convert': {
          const u = this.unit(e.uid), k = this.unit(e.by);
          const v = this.v(e.uid);
          v.hitT = undefined;
          const [px, py] = cellCenter(u.x, u.y);
          this.fx.push({ kind: 'pillar', x: px, y: py, color: TEAM_COLOR[u.team], t0: e.time + 0.1 });
          this.popups.push({ x: px, y: py - 26, text: '寝返り', color: '#ffb347', t0: e.time + 0.2 });
          this.onLog({ time: e.time, text: `${this.label(k)} が ${u.team === 0 ? '右' : '左'}の${PIECES[u.kind].name} を寝返らせた`, cls: k.team === 0 ? 'l' : 'r' });
          break;
        }
        case 'death': {
          const u = this.unit(e.uid), k = this.unit(e.by);
          const v = this.v(e.uid);
          v.deathT = Math.max(v.hitT ?? 0, e.time + 0.06);
          this.onLog({ time: e.time, text: `${this.label(k)} が ${this.label(u)} を撃破`, cls: k.team === 0 ? 'l' : 'r' });
          break;
        }
        case 'promote': {
          const u = this.unit(e.uid);
          this.v(e.uid).promoteT = e.time;
          const [px, py] = cellCenter(u.x, u.y);
          const cls = u.team === 0 ? 'l' : 'r';
          if (e.name) {
            // リッチルールの成り・王位覚醒による変化
            this.popups.push({ x: px, y: py - 26, text: `【${e.name}】${shortName(e.to)}`, color: '#ff9b6b', t0: e.time + 0.15 });
            this.onLog({ time: e.time, text: `${this.label(u, e.from)} の【${e.name}】→ ${PIECES[e.to].name}`, cls });
          } else {
            this.popups.push({ x: px, y: py - 26, text: `成り：${PIECES[e.to].name}`, color: '#ff9b6b', t0: e.time + 0.15 });
            this.onLog({ time: e.time, text: `${this.label(u, e.from)} が ${PIECES[e.to].name} に成った`, cls });
          }
          break;
        }
        case 'ability': {
          const u = this.unit(e.uid);
          const [px, py] = cellCenter(u.x, u.y);
          if (e.royal) {
            this.popups.push({ x: px, y: py - 40, text: `王位覚醒【${e.name}】`, color: '#ffd34d', t0: e.time, big: true });
            this.onLog({ time: e.time, text: `${this.label(u, u.stats.originalKind)} の王位覚醒【${e.name}】：${e.text}`, cls: 'royal' });
          } else {
            this.v(e.uid).promoteT = e.time;
            this.popups.push({ x: px, y: py - 26, text: `【${e.name}】`, color: '#ff9b6b', t0: e.time + 0.15 });
            this.onLog({ time: e.time, text: `${this.label(u)} の【${e.name}】：${e.text}`, cls: u.team === 0 ? 'l' : 'r' });
          }
          break;
        }
        case 'revive': {
          const v = this.v(e.uid);
          v.slide = undefined;
          v.hitT = undefined;
          const [px, py] = cellCenter(e.tx, e.ty);
          this.fx.push({ kind: 'pillar', x: px, y: py, color: '#ffe9a0', t0: e.time });
          break;
        }
        case 'crown': {
          const u = this.unit(e.uid);
          const [px, py] = cellCenter(u.x, u.y);
          this.fx.push({ kind: 'pillar', x: px, y: py, color: '#ffd34d', t0: e.time });
          this.popups.push({ x: px, y: py - 26, text: '王位継承', color: '#ffd34d', t0: e.time + 0.2 });
          this.onLog({ time: e.time, text: `${this.label(u)} が王位を継いだ`, cls: 'royal' });
          break;
        }
        case 'explode': {
          const [px, py] = cellCenter(e.x, e.y);
          this.fx.push({ kind: 'blast', cx: px, cy: py, radius: e.radius, t0: e.time });
          this.v(e.uid).deathT = e.time;
          this.onLog({ time: e.time, text: `${this.label(this.unit(e.uid))} が爆発した`, cls: 'royal' });
          break;
        }
        case 'hurt': {
          const t = this.unit(e.target);
          const [px, py] = cellCenter(t.x, t.y);
          const impact = e.time + 0.08;
          this.v(e.target).hitT = impact;
          this.popups.push({ x: px, y: py - 10, text: String(e.dmg), color: '#ffb36b', t0: impact, big: true });
          break;
        }
        case 'mend': {
          // 【山越え】の回復：緑の弧を飛ばす
          const s = this.unit(e.uid), t = this.unit(e.target);
          const [ax, ay] = cellCenter(s.x, s.y);
          const [px, py] = cellCenter(t.x, t.y);
          const travel = 0.25;
          this.fx.push({ kind: 'arc', ax, ay, tx: px, ty: py, color: '#4fd67a', t0: e.time, travel });
          this.fx.push({ kind: 'ring', x: px, y: py, color: '#7dffa0', t0: e.time + travel });
          this.popups.push({ x: px, y: py - 10, text: `+${e.amount}`, color: '#7dffa0', t0: e.time + travel, big: true });
          break;
        }
        case 'smash': {
          const t = this.unit(e.target);
          const [px, py] = cellCenter(t.x, t.y);
          this.popups.push({ x: px, y: py - 30, text: '衝撃', color: '#c9a2ff', t0: e.time + 0.1, big: true });
          break;
        }
        case 'heal': {
          const u = this.unit(e.uid);
          const [px, py] = cellCenter(u.x, u.y);
          this.popups.push({ x: px + 14, y: py - 4, text: `+${e.amount}`, color: '#7dffa0', t0: e.time, small: true });
          break;
        }
        case 'end': {
          const text = e.winner === null ? `引き分け（${e.reason}）` : `${e.winner === 0 ? '左' : '右'}チームの勝利（${e.reason}）`;
          this.onLog({ time: e.time, text, cls: 'end' });
          break;
        }
        case 'wait':
          break;
      }
    }
  }

  /** 駒の描画位置（マス単位、アニメーション込み） */
  private position(u: Unit, t: number): [number, number] {
    const v = this.vis.get(u.uid);
    let x = u.x, y = u.y;
    if (v?.slide) {
      const s = v.slide;
      const p = (t - s.t0) / s.dur;
      if (p < 0) { x = s.fx; y = s.fy; } else if (p < 1) {
        const k = ease(p);
        x = s.fx + (s.tx - s.fx) * k;
        y = s.fy + (s.ty - s.fy) * k;
      }
    }
    if (v?.bump) {
      const p = (t - v.bump.t0) / 0.2;
      if (p >= 0 && p < 1) {
        const k = Math.sin(p * Math.PI) * 0.28;
        x += v.bump.dx * k;
        y += v.bump.dy * k;
      }
    }
    return [x, y];
  }

  unitAtPixel(px: number, py: number, t: number): Unit | null {
    for (const u of this.battle.units) {
      if (!u.alive) continue;
      const [x, y] = this.position(u, t);
      const [cx, cy] = cellCenter(x, y);
      if (Math.abs(px - cx) < CELL / 2 && Math.abs(py - cy) < CELL / 2) return u;
    }
    return null;
  }

  private fxEnd(f: Fx): number {
    switch (f.kind) {
      case 'streak': return f.t0 + f.travel + 0.08 + FX_FADE;
      case 'arc': return f.t0 + f.travel + FX_FADE;
      case 'jab': return f.t0 + 0.08 + 0.3;
      case 'ring':
      case 'glow': return f.t0 + 0.4;
      case 'blast': return f.t0 + 0.7;
      case 'pillar': return f.t0 + 0.8;
    }
  }

  /** 攻撃演出を描く。'under' は駒の下（攻撃した駒の光）、'over' は駒の上 */
  private drawFx(ctx: CanvasRenderingContext2D, t: number, layer: 'under' | 'over') {
    const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
    const stroke2 = (color: string, alpha: number, width: number, path: () => void) => {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = alpha * 0.55;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath(); path(); ctx.stroke();
      ctx.globalAlpha = alpha * 0.9;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = Math.max(1.5, width * 0.3);
      ctx.beginPath(); path(); ctx.stroke();
      ctx.restore();
    };

    for (const f of this.fx) {
      if (t < f.t0) continue;
      if (layer === 'under') {
        if (f.kind !== 'glow') continue;
        const p = (t - f.t0) / 0.4;
        ctx.save();
        ctx.globalAlpha = 1 - p;
        ctx.fillStyle = f.color;
        ctx.beginPath(); ctx.arc(f.x, f.y, CELL * 0.5, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        continue;
      }
      switch (f.kind) {
        case 'streak': {
          // 移動中は駒の後ろに尾を引き、着弾時に標的まで突き抜ける
          const p = f.travel > 0 ? ease(clamp01((t - f.t0) / f.travel)) : 1;
          const hx = f.sx + (f.ax - f.sx) * p, hy = f.sy + (f.ay - f.sy) * p;
          const len = Math.hypot(f.tx - f.ax, f.ty - f.ay) || 1;
          const ux = (f.tx - f.ax) / len, uy = (f.ty - f.ay) / len;
          const fadeStart = f.t0 + f.travel + 0.08;
          const alpha = t < fadeStart ? 1 : 1 - (t - fadeStart) / FX_FADE;
          const back = CELL * 0.3;
          if (Math.hypot(hx - f.sx, hy - f.sy) > back) {
            stroke2(f.color, alpha * 0.8, 12, () => { ctx.moveTo(f.sx, f.sy); ctx.lineTo(hx - ux * back, hy - uy * back); });
          }
          const q = clamp01((t - f.t0 - f.travel) / 0.08);
          if (q > 0) {
            const x0 = f.ax + ux * CELL * 0.4, y0 = f.ay + uy * CELL * 0.4;
            const x1 = x0 + (f.tx - ux * CELL * 0.15 - x0) * q, y1 = y0 + (f.ty - uy * CELL * 0.15 - y0) * q;
            stroke2(f.color, alpha, 9, () => { ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); });
          }
          break;
        }
        case 'arc': {
          // 二次曲線で弧を描き、先頭に光る玉
          const mx = (f.ax + f.tx) / 2, my = (f.ay + f.ty) / 2;
          let nx = f.ty - f.ay, ny = -(f.tx - f.ax);
          if (ny > 0 || (ny === 0 && nx < 0)) { nx = -nx; ny = -ny; } // 画面の上側へふくらませる
          const cx = mx + nx * 0.35, cy = my + ny * 0.35;
          const pt = (k: number): [number, number] => [
            (1 - k) * (1 - k) * f.ax + 2 * (1 - k) * k * cx + k * k * f.tx,
            (1 - k) * (1 - k) * f.ay + 2 * (1 - k) * k * cy + k * k * f.ty,
          ];
          const p = clamp01((t - f.t0) / f.travel);
          const alpha = t < f.t0 + f.travel ? 1 : 1 - (t - f.t0 - f.travel) / FX_FADE;
          const k0 = 0.12, k1 = k0 + (1 - k0) * p;
          stroke2(f.color, alpha, 7, () => {
            for (let i = 0; i <= 16; i++) {
              const [x, y] = pt(k0 + ((k1 - k0) * i) / 16);
              if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
            }
          });
          if (p < 1) {
            const [hx, hy] = pt(k1);
            ctx.save();
            ctx.fillStyle = '#fff';
            ctx.strokeStyle = f.color;
            ctx.lineWidth = 3;
            ctx.beginPath(); ctx.arc(hx, hy, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            ctx.restore();
          }
          break;
        }
        case 'jab': {
          const len = Math.hypot(f.tx - f.ax, f.ty - f.ay) || 1;
          const ux = (f.tx - f.ax) / len, uy = (f.ty - f.ay) / len;
          const q = clamp01((t - f.t0) / 0.08);
          const alpha = t < f.t0 + 0.08 ? 1 : 1 - (t - f.t0 - 0.08) / 0.3;
          const x0 = f.ax + ux * CELL * 0.35, y0 = f.ay + uy * CELL * 0.35;
          const x1 = x0 + (f.tx - ux * CELL * 0.2 - x0) * q, y1 = y0 + (f.ty - uy * CELL * 0.2 - y0) * q;
          stroke2(f.color, alpha, 8, () => { ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); });
          break;
        }
        case 'ring': {
          const p = (t - f.t0) / 0.4;
          ctx.save();
          ctx.globalAlpha = 1 - p;
          ctx.strokeStyle = f.color;
          ctx.lineWidth = 5 * (1 - p) + 1;
          ctx.beginPath(); ctx.arc(f.x, f.y - 5, CELL * (0.2 + 0.35 * p), 0, Math.PI * 2); ctx.stroke();
          ctx.restore();
          break;
        }
        case 'glow':
          break;
        case 'blast': {
          const p = (t - f.t0) / 0.7;
          const half = CELL * (f.radius + 0.5) * (0.4 + 0.6 * ease(Math.min(1, p * 2)));
          ctx.save();
          ctx.globalAlpha = Math.max(0, 1 - p) * 0.75;
          const g = ctx.createRadialGradient(f.cx, f.cy, 0, f.cx, f.cy, half * 1.2);
          g.addColorStop(0, '#fff6c8');
          g.addColorStop(0.4, '#ffb03a');
          g.addColorStop(1, 'rgba(200,40,20,0.2)');
          ctx.fillStyle = g;
          ctx.fillRect(f.cx - half, f.cy - half, half * 2, half * 2);
          ctx.globalAlpha = Math.max(0, 1 - p);
          ctx.strokeStyle = '#ffe08a';
          ctx.lineWidth = 3;
          ctx.strokeRect(f.cx - half, f.cy - half, half * 2, half * 2);
          ctx.restore();
          break;
        }
        case 'pillar': {
          const p = (t - f.t0) / 0.8;
          ctx.save();
          ctx.globalAlpha = Math.max(0, 1 - p) * 0.8;
          const w = CELL * 0.7 * (1 - p * 0.5);
          const g = ctx.createLinearGradient(0, f.y - CELL * 1.5, 0, f.y + CELL / 2);
          g.addColorStop(0, 'rgba(255,255,255,0)');
          g.addColorStop(1, f.color);
          ctx.fillStyle = g;
          ctx.fillRect(f.x - w / 2, f.y - CELL * 1.5, w, CELL * 2);
          ctx.restore();
          break;
        }
      }
    }
  }

  render(ctx: CanvasRenderingContext2D, t: number) {
    drawBoard(ctx, {});
    const b = this.battle;
    const size = 60;

    this.fx = this.fx.filter((f) => t < this.fxEnd(f));
    this.drawFx(ctx, t, 'under');

    // 聖骸の範囲
    for (const h of b.units) {
      if (!h.alive || h.kind !== 'HR') continue;
      const [hx, hy] = cellCenter(h.x, h.y);
      const half = CELL * (RICH.remainsRadius + 0.5);
      const pulse = 0.5 + 0.5 * Math.sin(t * 3);
      ctx.save();
      ctx.fillStyle = `rgba(255,250,220,${0.12 + 0.06 * pulse})`;
      ctx.fillRect(hx - half, hy - half, half * 2, half * 2);
      ctx.strokeStyle = TEAM_COLOR[h.team];
      ctx.globalAlpha = 0.5 + 0.3 * pulse;
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 2;
      ctx.strokeRect(hx - half + 1, hy - half + 1, half * 2 - 2, half * 2 - 2);
      ctx.restore();
    }

    // 生存駒を後に描いて、倒れた駒の残像が下になるようにする
    const order = [...b.units].sort((a, c) => Number(a.alive) - Number(c.alive));
    for (const u of order) {
      let alpha = 1;
      const v = this.vis.get(u.uid);
      const deathT = v?.deathT ?? (u.diedAt ?? t) + 0.06;
      if (!u.alive) {
        const since = t - deathT;
        if (since > DEATH_FADE) continue;
        alpha = since < 0 ? 1 : 1 - since / DEATH_FADE;
      }
      const [x, y] = this.position(u, t);
      const [cx, cy] = cellCenter(x, y);

      ctx.save();
      ctx.globalAlpha = alpha;
      if (u.uid === this.hoverUid) {
        ctx.fillStyle = 'rgba(255,255,255,0.25)';
        ctx.fillRect(cx - CELL / 2, cy - CELL / 2, CELL, CELL);
      }
      // 成りの光
      if (v?.promoteT !== undefined && t - v.promoteT < 0.6 && t >= v.promoteT) {
        const p = (t - v.promoteT) / 0.6;
        ctx.beginPath();
        ctx.arc(cx, cy, CELL * (0.3 + 0.4 * p), 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255,170,90,${1 - p})`;
        ctx.lineWidth = 4;
        ctx.stroke();
      }
      const scale = !u.alive ? 1 - Math.max(0, t - deathT) * 0.3 : 1;
      // 所属チームの台座
      ctx.fillStyle = TEAM_PLATE[u.team];
      ctx.beginPath();
      ctx.roundRect(cx - CELL / 2 + 3, cy - CELL / 2 + 3, CELL - 6, CELL - 6, 8);
      ctx.fill();
      // 被弾フラッシュ
      const hit = v?.hitT !== undefined && t >= v.hitT && t - v.hitT < 0.15;
      // 爆発待ちは赤く点滅する
      const bombing = u.alive && u.bombAt !== undefined;
      const tint = hit ? { color: '#ff3c28', alpha: 0.6 }
        : bombing ? { color: '#ff3c28', alpha: 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * (10 + 20 * Math.max(0, 1 - (u.bombAt! - t))))) }
        : undefined;
      drawPiece(ctx, u.kind, u.team, cx, cy - 5, size * scale, {
        original: u.stats.originalKind,
        promoted: u.stats.promotedAt !== null,
        skin: u.skin,
        tint,
      });
      if (u.isKing) drawCrown(ctx, cx - CELL * 0.33, cy - CELL * 0.36, 16);
      // 【鏡の使命】装甲
      if (u.alive && u.armor && t < u.armor.until && u.armor.count > 0) {
        ctx.save();
        ctx.strokeStyle = 'rgba(207,232,255,0.9)';
        ctx.shadowColor = '#8fc8ff';
        ctx.shadowBlur = 8;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.roundRect(cx - CELL / 2 + 5, cy - CELL / 2 + 5, CELL - 10, CELL - 10, 7);
        ctx.stroke();
        ctx.restore();
      }

      if (u.alive && isCounted(u)) {
        // 成りゲージ（リッチルールで成りが残っている駒だけ）
        const promo = b.rule === 'rich' && u.promoKind ? promotionOf(b.rule, u.promoKind) : null;
        const bw = CELL * 0.78, bx = cx - bw / 2, by = cy + CELL / 2 - (promo ? 13 : 10);
        const r = u.hp / u.maxHp;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(bx - 1, by - 1, bw + 2, promo ? 12 : 9);
        ctx.fillStyle = hpColor(r);
        ctx.fillRect(bx, by, bw * r, 4);
        const ready = 1 - Math.max(0, u.cd) / Math.max(0.01, u.cdTotal);
        ctx.fillStyle = TEAM_COLOR[u.team];
        ctx.fillRect(bx, by + 5, bw * Math.min(1, ready), 2);
        if (promo) {
          ctx.fillStyle = '#e8b93c';
          ctx.fillRect(bx, by + 8, bw * promotionProgress(promo, u, b.units, b.rule), 2);
        }
        // 【衝撃術】で行動ゲージが遅くなっている
        if (u.slowUntil !== undefined && t < u.slowUntil) {
          ctx.save();
          ctx.strokeStyle = '#b388ff';
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 4]);
          ctx.lineDashOffset = -t * 20;
          ctx.beginPath();
          ctx.arc(cx, cy - 5, CELL * 0.42, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.restore();
    }

    // 【献身】で契約した2体を結ぶ線
    const linked = new Set<Unit['bond']>();
    for (const u of b.units) {
      const bond = u.bond;
      if (!u.alive || !bond || linked.has(bond)) continue;
      linked.add(bond);
      const [m0, m1] = bond.members;
      const [ax, ay] = cellCenter(...this.position(m0, t));
      const [bx2, by2] = cellCenter(...this.position(m1, t));
      ctx.save();
      ctx.strokeStyle = 'rgba(230,233,240,0.8)';
      ctx.shadowColor = '#ffffff';
      ctx.shadowBlur = 6;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.lineDashOffset = -t * 15;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx2, by2);
      ctx.stroke();
      // 両端の結び目
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(240,242,248,0.95)';
      for (const [px, py] of [[ax, ay], [bx2, by2]]) {
        ctx.beginPath();
        ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    this.drawFx(ctx, t, 'over');

    // ダメージ数値など
    this.popups = this.popups.filter((p) => t - p.t0 < 0.9);
    for (const p of this.popups) {
      const age = t - p.t0;
      if (age < 0) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - age / 0.9);
      ctx.font = `bold ${p.big ? 22 : p.small ? 12 : 16}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      // 盤の端で文字が見切れないよう横位置を収める
      const half = ctx.measureText(p.text).width / 2 + 4;
      const x = Math.min(CANVAS_PX - half, Math.max(half, p.x));
      ctx.strokeText(p.text, x, p.y - age * 28);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, x, p.y - age * 28);
      ctx.restore();
    }

    if (b.result && t - b.result.time > 0.5) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(PAD, CANVAS_PX / 2 - 50, CANVAS_PX - PAD * 2, 100);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const w = b.result.winner;
      ctx.fillStyle = w === null ? '#eee' : TEAM_COLOR[w];
      ctx.font = 'bold 34px system-ui, sans-serif';
      ctx.fillText(w === null ? '引き分け' : `${w === 0 ? '左' : '右'}チームの勝利！`, CANVAS_PX / 2, CANVAS_PX / 2 - 12);
      ctx.fillStyle = '#ddd';
      ctx.font = '15px system-ui, sans-serif';
      ctx.fillText(`${b.result.reason}　/　${b.result.time.toFixed(1)}秒`, CANVAS_PX / 2, CANVAS_PX / 2 + 24);
      ctx.restore();
    }
  }
}
