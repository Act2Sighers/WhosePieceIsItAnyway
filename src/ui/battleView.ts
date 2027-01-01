import type { Battle } from '../core/battle';
import { RICH, SPELLS, promotionProgress, rulumMax, unitPromotion } from '../core/abilities';
import { BOARD_SIZE as BOARD_N, PIECES, TILE_COLOR_LABEL } from '../core/pieces';
import { bloomOf, dayPhase, hanOf, isCounted, monthOf, isEdgeCell, lightningCells, lightningDamageAt, liveCogs, onSunLine, remainsAura, royalTrait } from '../core/rules';
import type { BattleEvent, Unit } from '../core/types';
import { CANVAS_PX, CELL, PAD, TEAM_COLOR, TEAM_PLATE, TILE_COLOR_HEX, cellCenter, drawBoard, drawCrown, drawPiece, hpColor } from './draw';
import { resolveSprite, shortName } from './sprites';

/** 駒の移動アニメーション（via があればそこで折り返す：【壁蹴り】。hop なら等速で2回跳ぶ：【クリスタル・ハイファイブ】） */
interface Slide {
  fx: number; fy: number; tx: number; ty: number; t0: number; dur: number; via?: [number, number]; hop?: boolean;
  /** 折れ線（始点を含む。ナーガの連続移動・「神眼」）。gap 番目の区間は一瞬で飛ぶ（「神眼」の瞬間移動） */
  pts?: [number, number][];
  gap?: number;
  /** デーヴァの瞬間移動（消えてから現れる） */
  warp?: boolean;
}
interface Visual {
  slide?: Slide;
  bump?: { dx: number; dy: number; t0: number };
  hitT?: number;
  promoteT?: number;
  /** 撃破された駒が消え始める時刻（攻撃の着弾に合わせる） */
  deathT?: number;
  /** タレットの砲身の向き（ラジアン） */
  aim?: number;
  /** 持ち数が成長した時刻（札を一瞬大きく見せる） */
  growT?: number;
  /** 鳴きで翻が変わった時刻 */
  nakiT?: number;
  /** 月の強化を受けた時刻 */
  bloomT?: number;
}

/** 攻撃演出。座標はキャンバス上のピクセル */
type Fx =
  /** 突進の軌跡：S から A まで駒と一緒に伸び（V があればそこで折り返す）、着弾時に T まで突き抜ける */
  | { kind: 'streak'; sx: number; sy: number; ax: number; ay: number; tx: number; ty: number; color: string; t0: number; travel: number; vx?: number; vy?: number }
  /** 【砲撃】A から T へまっすぐ飛ぶ弾 */
  | { kind: 'shot'; ax: number; ay: number; tx: number; ty: number; color: string; t0: number; travel: number }
  /** 【氷雨】降り注ぐ氷の粒 */
  | { kind: 'hail'; x: number; y: number; t0: number; seed: number }
  /** 【鎌鼬】マスを切り裂く風の刃 */
  | { kind: 'gale'; x: number; y: number; t0: number; seed: number }
  /** 【無縫の稲妻】範囲のマス（ピクセル中心）と向き */
  | { kind: 'bolt'; cells: [number, number][]; sx: number; sy: number; dir: [number, number]; t0: number; seed: number }
  /** 跳躍攻撃の弧：A から T へ弧を描いて飛ぶ */
  | { kind: 'arc'; ax: number; ay: number; tx: number; ty: number; color: string; t0: number; travel: number }
  /** 隣接攻撃の突き */
  | { kind: 'jab'; ax: number; ay: number; tx: number; ty: number; color: string; t0: number }
  /** 着弾の波紋 */
  | { kind: 'ring'; x: number; y: number; color: string; t0: number }
  /** 爆発（中心マスから radius マスの正方形） */
  | { kind: 'blast'; cx: number; cy: number; radius: number; t0: number; medic?: boolean }
  /** 復活・王位継承の光の柱 */
  | { kind: 'pillar'; x: number; y: number; color: string; t0: number }
  /** 攻撃した駒の光 */
  | { kind: 'glow'; x: number; y: number; color: string; t0: number }
  /** 水脈の水柱としぶき */
  | { kind: 'splash'; x: number; y: number; t0: number }
  /** 【獅子の先制】王駒から盤面全体へ広がる咆哮の波 */
  | { kind: 'roar'; x: number; y: number; color: string; t0: number }
  /** 【鬼神の一撃】盤面を横切る×印 */
  | { kind: 'cross'; t0: number; lines: [number, number][][] }
  /** 羽の民が舞い降りる羽 */
  | { kind: 'feathers'; x: number; y: number; t0: number; seed: number }
  /** 【夜の足音】暗闇から立ち上る影 */
  | { kind: 'shade'; x: number; y: number; t0: number; seed: number }
  /** 【陽光】白のキングから味方へ届く細い光 */
  | { kind: 'ray'; ax: number; ay: number; tx: number; ty: number; t0: number }
  /** 【マキヅノ・インパクト】落石 */
  | { kind: 'rock'; x: number; y: number; t0: number; seed: number }
  /** 【マタタビ・アクロバット】突風 */
  | { kind: 'wind'; sx: number; sy: number; tx: number; ty: number; t0: number; travel: number; color?: string; accent?: string }
  /** 「閃手」「閃撃」A から T への閃き（線上の斬撃） */
  | { kind: 'flash'; ax: number; ay: number; tx: number; ty: number; t0: number; width: number }
  /** 「祭火」「劫火」の炎（big なら着弾点） */
  | { kind: 'fire'; x: number; y: number; t0: number; big: boolean; seed: number }
  /** マスを塗って消える（「祝福」の範囲・「星喰い」で消えたマスの閃光） */
  | { kind: 'cells'; cells: [number, number][]; color: string; t0: number; dur: number; alpha: number }
  /** 「祝宴」花びらが舞う */
  | { kind: 'petals'; x: number; y: number; t0: number; seed: number };

const FX_FADE = 0.4;
/** 【夜の足音】暗闇の色／【朝の眼差し】聖域の色 */
const NIGHT_COLOR = '#b48cff';
const SUN_COLOR = '#ffd75e';
/** 朝・夜の切り替わりのフェード（秒） */
const PHASE_FADE = 0.4;
/** 【スタミナ・デリバリー】【クリスタル・ハイファイブ】の色 */
const DELIVERY_COLOR = '#ff9ec7';
const CRYSTAL_COLOR = '#9fe8ff';
/** 法力のランプ・法術の色／「喚起」で速くなった味方・遅くなった敵の印の色 */
const RULUM_COLOR = '#ffb44a';
const EVOKE_UP = '#8be36b';
const EVOKE_DOWN = '#7fb2ff';
/** 「閃手」「閃撃」／「祭火」「劫火」・残火／「操波」「操海」の色 */
const SLASH_COLOR = '#ffe7a8';
const FIRE_COLOR = '#ff7a2e';
const WAVE_COLOR = '#5cc8ff';
/** 「祝福」・花畑／デーヴァ・「神眼」・「星喰い」の色 */
const BLESS_COLOR = '#9dffb0';
const FLOWER_COLOR = '#ff9fd2';
const DEVA_COLOR = '#c9a8ff';

/** 折れ線 pts 上で、長さの割合 k の位置（gap 番目の区間は長さ 0 として飛び越す） */
function alongPts(pts: [number, number][], gap: number | undefined, k: number): [number, number] {
  const lens = pts.slice(1).map((q, i) => (i === gap ? 0 : Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1])));
  const total = lens.reduce((a, b) => a + b, 0);
  let d = total * k;
  for (let i = 0; i < lens.length; i++) {
    if (lens[i] === 0) continue;
    if (d <= lens[i]) {
      const q = d / lens[i];
      return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * q, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * q];
    }
    d -= lens[i];
  }
  return pts[pts.length - 1];
}
/** 灯った法力のランプ1つ（光の滲みつき）の作り置き。pad は中心から絵の端までの長さ */
const lampCache = new Map<string, { c: HTMLCanvasElement; pad: number }>();
function litLamp(blur: number, dev: number, r: number): { c: HTMLCanvasElement; pad: number } {
  const key = `${blur}|${dev}`;
  let l = lampCache.get(key);
  if (l) return l;
  // shadowBlur は座標の拡大縮小を受けないので、作り置きでも同じ値を使えば元の描き方と同じ見た目になる
  const pad = r + 1 + (blur * 1.5) / dev;
  const c = document.createElement('canvas');
  c.width = c.height = Math.ceil(pad * 2 * dev);
  const x = c.getContext('2d')!;
  x.scale(c.width / (pad * 2), c.height / (pad * 2));
  x.translate(pad, pad);
  x.beginPath();
  x.moveTo(0, -r); x.lineTo(r, 0); x.lineTo(0, r); x.lineTo(-r, 0); x.closePath();
  x.fillStyle = RULUM_COLOR;
  x.shadowColor = RULUM_COLOR;
  x.shadowBlur = blur;
  x.fill();
  x.shadowBlur = 0;
  x.strokeStyle = '#fff2d6';
  x.lineWidth = 0.8;
  x.stroke();
  lampCache.set(key, (l = { c, pad }));
  return l;
}

/** 法力のランプ：(right, y) を右端・中心の高さとして、菱形を max 個並べ、右から n 個灯す */
function drawRulum(ctx: CanvasRenderingContext2D, right: number, y: number, n: number, max: number, t: number) {
  const step = 8, r = 3.6;
  const full = n >= max;
  ctx.save();
  for (let i = 0; i < max; i++) {
    const x = right - r - (max - 1 - i) * step;
    ctx.beginPath();
    ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
    if (i >= max - n) {
      // 光の滲み（shadowBlur）は重いので、灯ったランプは作り置きの絵を貼る
      const blur = full ? 4 + 3 * (0.5 + 0.5 * Math.sin(t * 6)) : 3;
      const m = ctx.getTransform();
      const lamp = litLamp(Math.round(blur * 2) / 2, Math.hypot(m.a, m.b) || 1, r);
      ctx.drawImage(lamp.c, x - lamp.pad, y - lamp.pad, lamp.pad * 2, lamp.pad * 2);
    } else {
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,190,110,0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** 落石が地面に着くまでの秒数 */
const ROCK_FALL = 0.45;
/** 【手管】主人と歯車の色 */
const COG_COLOR = '#9b5cff';

/** 折れ線 F→V→T（V が無ければ直線）の長さ（マス） */
function pathLen(fx: number, fy: number, tx: number, ty: number, via: [number, number]): number {
  return Math.max(Math.abs(via[0] - fx), Math.abs(via[1] - fy)) + Math.max(Math.abs(tx - via[0]), Math.abs(ty - via[1]));
}
/** 折れ線 F→V→T の長さ（ピクセル） */
function pathLenPx(fx: number, fy: number, tx: number, ty: number, via?: [number, number]): number {
  return via ? Math.hypot(via[0] - fx, via[1] - fy) + Math.hypot(tx - via[0], ty - via[1]) : Math.hypot(tx - fx, ty - fy);
}
/** 折れ線 F→V→T 上で、長さの割合 k の位置 */
function alongPath(fx: number, fy: number, tx: number, ty: number, via: [number, number] | undefined, k: number): [number, number] {
  if (!via) return [fx + (tx - fx) * k, fy + (ty - fy) * k];
  const a = Math.hypot(via[0] - fx, via[1] - fy), b = Math.hypot(tx - via[0], ty - via[1]);
  const d = (a + b) * k;
  if (d <= a || b === 0) {
    const q = a ? d / a : 1;
    return [fx + (via[0] - fx) * q, fy + (via[1] - fy) * q];
  }
  const q = (d - a) / b;
  return [via[0] + (tx - via[0]) * q, via[1] + (ty - via[1]) * q];
}
interface Popup { x: number; y: number; text: string; color: string; t0: number; big?: boolean; small?: boolean }

const DEATH_FADE = 0.7;
const ease = (t: number) => 1 - (1 - t) * (1 - t);

export interface LogEntry { time: number; text: string; cls: string }

/** 【フルオート・タレット】タレット（台座と、標的へ向く砲身） */
function drawTurret(ctx: CanvasRenderingContext2D, cx: number, cy: number, team: 0 | 1, aim: number, scale: number, tint?: { color: string; alpha: number }) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.fillStyle = '#2b2d33';
  ctx.strokeStyle = TEAM_COLOR[team];
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const px = Math.cos(a) * 20, py = Math.sin(a) * 20;
    if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.rotate(aim);
  ctx.fillStyle = '#5b5f6b';
  ctx.fillRect(0, -4, 24, 8);
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(0, -4, 24, 8);
  ctx.beginPath();
  ctx.arc(0, 0, 10, 0, Math.PI * 2);
  ctx.fillStyle = TEAM_COLOR[team];
  ctx.fill();
  ctx.stroke();
  if (tint) {
    ctx.globalAlpha = tint.alpha;
    ctx.fillStyle = tint.color;
    ctx.beginPath(); ctx.arc(0, 0, 20, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

/** 戦闘イベントを受け取り、アニメーション付きで盤面を描く */
export class BattleView {
  private vis = new Map<number, Visual>();
  private popups: Popup[] = [];
  private fx: Fx[] = [];
  /** 直近の【獅子の先制】（被弾の表示を波の到達に合わせる） */
  private roar: { uid: number; time: number; x: number; y: number } | null = null;
  /** 直近の攻撃の着弾時刻（【跳弾】【圧倒】を着弾に合わせる） */
  private lastImpact = 0;
  /** 直近の移動の到着時刻（【氷雨】【鎌鼬】を到着に合わせる） */
  private lastArrive: { uid: number; time: number; at: number } | null = null;
  /** 直近の【手管】歯車の喪失（主人の被弾の表示を演出に合わせる） */
  private cogLostAt: { uid: number; time: number; at: number } | null = null;
  /** 直近の【氷雨】【鎌鼬】（被弾の表示を演出に合わせる） */
  private sweepAt: { uid: number; time: number; at: number } | null = null;
  /** 【マキヅノ・インパクト】【マタタビ・アクロバット】駒ごとの被弾の表示時刻（落石・突風の到着に合わせる） */
  private hitAt = new Map<number, { time: number; at: number }>();
  hoverUid: number | null = null;
  /** 「星喰い」で消えたマス（y*9+x）と、消えた時刻 */
  private voidSince = new Map<number, number>();

  /** 駒の上に出す文字の位置 */
  private at(u: Unit): { x: number; y: number } {
    const [x, y] = cellCenter(u.x, u.y);
    return { x, y: y - 30 };
  }

  constructor(private battle: Battle, private onLog: (e: LogEntry) => void) {}

  private v(uid: number): Visual {
    let v = this.vis.get(uid);
    if (!v) this.vis.set(uid, (v = {}));
    return v;
  }

  /** ダメージを表示する。【献身】で肩代わりされたら、白い弧で銀将に飛ばしてから表示する */
  private hit(target: number, guard: number | undefined, px: number, py: number, impact: number, text: string, color: string, big: boolean) {
    if (guard === undefined) {
      this.v(target).hitT = impact;
      this.popups.push({ x: px, y: py - 10, text, color, t0: impact, big });
      return;
    }
    const g = this.unit(guard);
    const [gx, gy] = cellCenter(g.x, g.y);
    const travel = 0.2;
    this.popups.push({ x: px + 16, y: py + 4, text: '献身', color: '#e6e9f0', t0: impact, small: true });
    this.fx.push({ kind: 'arc', ax: px, ay: py, tx: gx, ty: gy, color: '#e6e9f0', t0: impact, travel });
    this.fx.push({ kind: 'ring', x: gx, y: gy, color: '#e6e9f0', t0: impact + travel });
    this.v(guard).hitT = impact + travel;
    this.popups.push({ x: gx, y: gy - 10, text, color, t0: impact + travel, big });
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
          if (e.warp) {
            // デーヴァ：光の中に消えて、移動先に現れる
            const dur = 0.36;
            this.v(e.uid).slide = { fx: e.fx, fy: e.fy, tx: e.tx, ty: e.ty, t0: e.time, dur, warp: true };
            const [ax, ay] = cellCenter(e.fx, e.fy), [bx, by] = cellCenter(e.tx, e.ty);
            this.fx.push({ kind: 'ring', x: ax, y: ay, color: DEVA_COLOR, t0: e.time });
            this.fx.push({ kind: 'pillar', x: bx, y: by, color: DEVA_COLOR, t0: e.time + dur * 0.4 });
            this.lastArrive = { uid: e.uid, time: e.time, at: e.time + dur };
            break;
          }
          if (e.path) {
            // ナーガ：1マスずつ折れ曲がりながら進む
            const pts: [number, number][] = [[e.fx, e.fy], ...e.path];
            const dur = 0.1 + 0.07 * e.path.length;
            this.v(e.uid).slide = { fx: e.fx, fy: e.fy, tx: e.tx, ty: e.ty, t0: e.time, dur, pts };
            this.lastArrive = { uid: e.uid, time: e.time, at: e.time + dur };
            break;
          }
          const dist = e.via ? pathLen(e.fx, e.fy, e.tx, e.ty, e.via) : Math.max(Math.abs(e.tx - e.fx), Math.abs(e.ty - e.fy));
          const dur = e.slide ? 0.07 + 0.035 * dist : 0.16;
          const t0 = e.chain ? Math.max(e.time, this.lastImpact) : e.time;
          this.v(e.uid).slide = { fx: e.fx, fy: e.fy, tx: e.tx, ty: e.ty, t0, dur, via: e.via };
          this.lastArrive = { uid: e.uid, time: e.time, at: t0 + dur };
          break;
        }
        case 'rockfall': {
          // 【マキヅノ・インパクト】崩落：影が広がってから岩が落ちる
          const u = this.unit(e.uid);
          for (const [x, y] of e.cells) {
            const [px, py] = cellCenter(x, y);
            this.fx.push({ kind: 'rock', x: px, y: py, t0: e.time, seed: x * 9 + y });
            const o = this.battle.at(x, y);
            if (o) this.hitAt.set(o.uid, { time: e.time, at: e.time + ROCK_FALL });
          }
          this.popups.push({ ...this.at(u), text: '崩落', color: '#d9b38c', t0: e.time, small: true });
          this.onLog({ time: e.time, text: `${this.label(u)} の突進で崩落が起きた`, cls: u.team === 0 ? 'l' : 'r' });
          break;
        }
        case 'gust': {
          // 【マタタビ・アクロバット】風影：始点から斜めに突風が飛ぶ
          const [sx, sy] = cellCenter(e.fx, e.fy);
          for (const p of e.paths) {
            const [lx, ly] = p.cells[p.cells.length - 1];
            const [tx, ty] = cellCenter(lx, ly);
            const travel = 0.05 + 0.05 * p.cells.length;
            this.fx.push({ kind: 'wind', sx, sy, tx, ty, t0: e.time, travel });
            if (p.hit !== undefined) this.hitAt.set(p.hit, { time: e.time, at: e.time + travel });
          }
          break;
        }
        case 'deliver': {
          // 【スタミナ・デリバリー】（突進の要領なら動いてから）包みを投げる
          let delay = 0;
          if (e.ax !== e.fx || e.ay !== e.fy) {
            delay = 0.07 + 0.035 * Math.max(Math.abs(e.ax - e.fx), Math.abs(e.ay - e.fy));
            this.v(e.uid).slide = { fx: e.fx, fy: e.fy, tx: e.ax, ty: e.ay, t0: e.time, dur: delay };
          }
          const t = this.unit(e.target);
          const [ax, ay] = cellCenter(e.ax, e.ay);
          const [px, py] = cellCenter(t.x, t.y);
          const travel = 0.12 + 0.03 * Math.max(Math.abs(t.x - e.ax), Math.abs(t.y - e.ay));
          this.fx.push({ kind: 'arc', ax, ay, tx: px, ty: py, color: DELIVERY_COLOR, t0: e.time + delay, travel });
          this.fx.push({ kind: 'ring', x: px, y: py, color: DELIVERY_COLOR, t0: e.time + delay + travel });
          if (e.amount > 0) this.popups.push({ x: px, y: py - 10, text: `+${e.amount}`, color: '#7dffa0', t0: e.time + delay + travel, big: true });
          this.popups.push({ x: px + 18, y: py + 6, text: '配達', color: DELIVERY_COLOR, t0: e.time + delay + travel, small: true });
          break;
        }
        case 'relay': {
          // 【クリスタル・ハイファイブ】中継点の駒に触れて、空きマスへ抜ける
          const dur = 0.34;
          const via: [number, number] = [e.rx, e.ry];
          this.v(e.uid).slide = { fx: e.fx, fy: e.fy, tx: e.tx, ty: e.ty, t0: e.time, dur, via, hop: true };
          const first = Math.hypot(e.rx - e.fx, e.ry - e.fy);
          const mid = e.time + dur * first / pathLenPx(e.fx, e.fy, e.tx, e.ty, via);
          const [px, py] = cellCenter(e.rx, e.ry);
          this.fx.push({ kind: 'ring', x: px, y: py, color: CRYSTAL_COLOR, t0: mid });
          this.popups.push({ x: px + 16, y: py + 6, text: '跳躍', color: CRYSTAL_COLOR, t0: mid, small: true });
          if (e.heal !== undefined) {
            if (e.heal > 0) this.popups.push({ x: px, y: py - 10, text: `+${e.heal}`, color: '#7dffa0', t0: mid, big: true });
          } else {
            this.hitAt.set(e.target, { time: e.time, at: mid });
          }
          this.lastArrive = { uid: e.uid, time: e.time, at: e.time + dur };
          break;
        }
        case 'attack': {
          // 【シークレット・サーカス】折り返した後の攻撃は、直前の着弾に続けて動く
          const t0 = e.chain ? Math.max(e.time, this.lastImpact) : e.time;
          let delay = 0;
          if (e.ax !== e.fx || e.ay !== e.fy) {
            const dist = e.via ? pathLen(e.fx, e.fy, e.ax, e.ay, e.via) : Math.max(Math.abs(e.ax - e.fx), Math.abs(e.ay - e.fy));
            delay = 0.07 + 0.035 * dist;
            this.v(e.uid).slide = { fx: e.fx, fy: e.fy, tx: e.ax, ty: e.ay, t0: t0, dur: delay, via: e.via };
          }
          this.lastArrive = { uid: e.uid, time: t0, at: t0 + delay };
          const dx = Math.sign(e.tx - e.ax), dy = Math.sign(e.ty - e.ay);
          this.v(e.uid).bump = { dx, dy, t0: t0 + delay };
          const color = TEAM_COLOR[this.unit(e.uid).team];
          const [sx, sy] = cellCenter(e.fx, e.fy);
          const [ax, ay] = cellCenter(e.ax, e.ay);
          const [px, py] = cellCenter(e.tx, e.ty);
          const reach = Math.max(Math.abs(e.tx - e.ax), Math.abs(e.ty - e.ay));
          let impact: number;
          if (e.mode === 'slide') {
            impact = t0 + delay + 0.06;
            const [vx, vy] = e.via ? cellCenter(e.via[0], e.via[1]) : [undefined, undefined];
            this.fx.push({ kind: 'streak', sx, sy, ax, ay, tx: px, ty: py, color, t0: t0, travel: delay, vx, vy });
          } else if (e.mode === 'cannon') {
            // 【砲撃】その場から弾を撃つ
            const travel = 0.08 + 0.03 * reach;
            impact = t0 + travel;
            this.fx.push({ kind: 'shot', ax, ay, tx: px, ty: py, color, t0: t0, travel });
          } else if (reach >= 2) {
            // 桂馬・ナイト・ガジャなど離れたマスへの攻撃は弧を描いて飛ぶ
            const travel = 0.12 + 0.05 * reach;
            impact = t0 + travel;
            this.fx.push({ kind: 'arc', ax, ay, tx: px, ty: py, color, t0: t0, travel });
          } else {
            impact = t0 + 0.06;
            this.fx.push({ kind: 'jab', ax, ay, tx: px, ty: py, color, t0: t0 });
          }
          this.fx.push({ kind: 'glow', x: ax, y: ay, color, t0: t0 + delay });
          this.fx.push({ kind: 'ring', x: px, y: py, color, t0: impact });
          const big = e.mode === 'slide' && e.dist >= 3;
          this.hit(e.target, e.guard, px, py, impact, String(e.dmg), big ? '#ffd34d' : '#fff', big);
          // 【鏡の使命】
          if (e.armored) this.popups.push({ x: px + 18, y: py + 4, text: '装甲', color: '#cfe8ff', t0: impact, small: true });
          // 【圧倒】
          if (e.overwhelm) this.popups.push({ x: px - 18, y: py + 4, text: '圧倒', color: '#ffb36b', t0: impact, small: true });
          // 【シークレット・サーカス】
          if (e.snap) this.popups.push({ x: px - 18, y: py + 4, text: 'スナップ', color: '#e2a6ff', t0: impact, small: true });
          // タレットの砲身を標的へ向ける
          if (this.unit(e.uid).kind === 'TR') this.v(e.uid).aim = Math.atan2(py - ay, px - ax);
          this.lastImpact = impact;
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
        case 'grow': {
          this.v(e.uid).growT = e.time;
          break;
        }
        case 'bloom': {
          // 毎秒のように起きるので、札と光だけで知らせる（ポップアップ・ログは出さない）
          for (const uid of e.uids) this.v(uid).bloomT = e.time;
          break;
        }
        case 'naki': {
          // 鳴きは待機の代わりに何度も起きるので、翻が変わったときだけ知らせる
          if (e.han === e.prev) break;
          const u = this.unit(e.uid);
          this.v(e.uid).nakiT = e.time;
          const [px, py] = cellCenter(u.x, u.y);
          const up = e.han > e.prev;
          this.popups.push({ x: px, y: py - 26, text: `鳴き ${e.han}翻`, color: up ? '#ffd36b' : '#b9c2d0', t0: e.time });
          if (e.n >= 2) for (const [cx, cy] of e.cells) {
            const [qx, qy] = cellCenter(cx, cy);
            this.fx.push({ kind: 'ring', x: qx, y: qy, color: TILE_COLOR_HEX[e.color], t0: e.time });
          }
          const how = e.n >= 2 ? `${e.line === 'row' ? '行' : '列'}の${TILE_COLOR_LABEL[e.color]}が${e.n}体` : '揃わず';
          this.onLog({ time: e.time, text: `${this.label(u)} が鳴いた（${how}）→ ${e.han}翻`, cls: u.team === 0 ? 'l' : 'r' });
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
          // 二人王冠ルールで王駒が倒れても試合が続くときは、王駒だったことを添える
          const royal = u.isKing && !this.battle.result ? '（王駒）' : '';
          this.onLog({ time: e.time, text: `${this.label(k)} が ${this.label(u)}${royal} を撃破`, cls: k.team === 0 ? 'l' : 'r' });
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
          this.fx.push({ kind: 'blast', cx: px, cy: py, radius: e.radius, t0: e.time, medic: e.medic });
          this.v(e.uid).deathT = e.time;
          this.onLog({ time: e.time, text: `${this.label(this.unit(e.uid))} が${e.medic ? '弾けて味方を回復した' : '爆発した'}`, cls: 'royal' });
          break;
        }
        case 'hurt': {
          const t = this.unit(e.target);
          const [px, py] = cellCenter(t.x, t.y);
          let impact = e.time + 0.08;
          const sw = this.sweepAt;
          if (sw && sw.uid === e.uid && sw.time === e.time) impact = sw.at;
          const ha = this.hitAt.get(e.target);
          if (ha && ha.time === e.time) impact = ha.at;
          const cl = this.cogLostAt;
          if (cl && cl.uid === e.uid && cl.time === e.time) impact = cl.at;
          const r = this.roar;
          if (r && r.uid === e.uid && r.time === e.time) {
            // 波（0.6秒で半径 盤面×1.45 まで広がる）が届く頃に当てる
            const q = Math.min(1, Math.hypot(px - r.x, py - r.y) / (CELL * BOARD_N * 1.45));
            impact = e.time + 0.6 * (1 - Math.sqrt(1 - q));
          }
          this.hit(e.target, e.guard, px, py, impact, String(e.dmg), '#ffb36b', true);
          break;
        }
        case 'mend': {
          // 【灯篭】【灯の導き】実りの回復：緑の弧を飛ばす
          const s = this.unit(e.uid), t = this.unit(e.target);
          const [ax, ay] = cellCenter(s.x, s.y);
          const [px, py] = cellCenter(t.x, t.y);
          const travel = 0.25;
          this.fx.push({ kind: 'arc', ax, ay, tx: px, ty: py, color: '#4fd67a', t0: e.time, travel });
          this.fx.push({ kind: 'ring', x: px, y: py, color: '#7dffa0', t0: e.time + travel });
          this.popups.push({ x: px, y: py - 10, text: `+${e.amount}`, color: '#7dffa0', t0: e.time + travel, big: true });
          break;
        }
        case 'vein': {
          const [px, py] = cellCenter(e.x, e.y);
          this.fx.push({ kind: 'ring', x: px, y: py, color: '#4fb6ff', t0: e.time + 0.1 });
          break;
        }
        case 'veinBurst': {
          const t = this.unit(e.target);
          const [px, py] = cellCenter(t.x, t.y);
          const impact = e.time + 0.12;
          this.fx.push({ kind: 'splash', x: px, y: py, t0: e.time });
          this.hit(e.target, e.guard, px, py, impact, String(e.dmg), '#8fd6ff', true);
          this.onLog({ time: e.time, text: `${this.label(t)} が水脈を踏んだ（${e.dmg}ダメージ）`, cls: t.team === 0 ? 'r' : 'l' });
          break;
        }
        case 'spawn': {
          const u = this.unit(e.uid);
          const [px, py] = cellCenter(u.x, u.y);
          if (u.kind === 'FR') {
            this.fx.push({ kind: 'ring', x: px, y: py, color: '#8be06a', t0: e.time + 0.1 });
          } else if (u.kind === 'TR') {
            this.fx.push({ kind: 'ring', x: px, y: py, color: TEAM_COLOR[u.team], t0: e.time + 0.05 });
            this.popups.push({ x: px, y: py - 26, text: 'タレット設置', color: '#e8f1ff', t0: e.time + 0.1, small: true });
            this.v(e.uid).aim = u.team === 0 ? 0 : Math.PI;
          } else {
            this.fx.push({ kind: 'pillar', x: px, y: py, color: '#f2f7ff', t0: e.time });
            this.fx.push({ kind: 'feathers', x: px, y: py, t0: e.time, seed: e.uid });
            this.popups.push({ x: px, y: py - 26, text: PIECES[u.kind].name, color: '#e8f1ff', t0: e.time + 0.2 });
          }
          break;
        }
        case 'expire': {
          this.v(e.uid).deathT = e.time;
          break;
        }
        case 'roar': {
          const u = this.unit(e.uid);
          const [px, py] = cellCenter(u.x, u.y);
          this.fx.push({ kind: 'roar', x: px, y: py, color: TEAM_COLOR[u.team], t0: e.time });
          this.roar = { uid: e.uid, time: e.time, x: px, y: py };
          break;
        }
        case 'ricochet': {
          // 【跳弾】着弾したマスから、跳ね先へ弧を描く
          const u = this.unit(e.uid);
          const [hx, hy] = cellCenter(e.fx, e.fy);
          const [px, py] = cellCenter(e.tx, e.ty);
          const t0 = this.lastImpact, travel = 0.22;
          this.fx.push({ kind: 'arc', ax: hx, ay: hy, tx: px, ty: py, color: TEAM_COLOR[u.team], t0, travel });
          this.fx.push({ kind: 'ring', x: px, y: py, color: TEAM_COLOR[u.team], t0: t0 + travel });
          if (e.target !== undefined) {
            this.hit(e.target, e.guard, px, py, t0 + travel, String(e.dmg), '#fff', false);
            if (e.armored) this.popups.push({ x: px + 18, y: py + 4, text: '装甲', color: '#cfe8ff', t0: t0 + travel, small: true });
          }
          this.popups.push({ x: px - 18, y: py + 4, text: '跳弾', color: '#d7c6ff', t0: t0 + travel, small: true });
          break;
        }
        case 'push': {
          // 【圧倒】着弾に合わせて押し出される
          this.v(e.uid).slide = { fx: e.fx, fy: e.fy, tx: e.tx, ty: e.ty, t0: this.lastImpact + 0.04, dur: 0.16 };
          break;
        }
        case 'sweep': {
          // 【氷雨】【鎌鼬】移動の到着に合わせる
          const r = this.lastArrive;
          const t0 = r && r.uid === e.uid && r.time === e.time ? r.at : e.time;
          this.sweepAt = { uid: e.uid, time: e.time, at: t0 + 0.12 };
          e.cells.forEach(([x, y], i) => {
            const [px, py] = cellCenter(x, y);
            this.fx.push({ kind: e.tech, x: px, y: py, t0, seed: e.uid * 7 + i * 13 + Math.round(e.time * 60) });
          });
          break;
        }
        case 'cogs': {
          // 【手管】主人から歯車へ紫の弧
          const m = this.unit(e.uid);
          const [mx, my] = cellCenter(m.x, m.y);
          for (const id of e.cogs) {
            const c = this.unit(id);
            const [px, py] = cellCenter(c.x, c.y);
            this.fx.push({ kind: 'arc', ax: mx, ay: my, tx: px, ty: py, color: COG_COLOR, t0: e.time, travel: 0.3 });
            this.fx.push({ kind: 'ring', x: px, y: py, color: COG_COLOR, t0: e.time + 0.3 });
          }
          break;
        }
        case 'cogLost': {
          // 【手管】失った歯車から主人へ、ちぎれた糸が跳ね返る
          const c = this.unit(e.uid), m = this.unit(e.master);
          const [px, py] = cellCenter(c.x, c.y);
          const [mx, my] = cellCenter(m.x, m.y);
          const t0 = Math.max(e.time, this.lastImpact), travel = 0.25;
          this.fx.push({ kind: 'arc', ax: px, ay: py, tx: mx, ty: my, color: COG_COLOR, t0, travel });
          this.cogLostAt = { uid: e.uid, time: e.time, at: t0 + travel };
          this.popups.push({ x: mx + 18, y: my + 4, text: '歯車', color: '#d9b8ff', t0: t0 + travel, small: true });
          this.onLog({ time: e.time, text: `${this.label(m)} が歯車（${PIECES[c.kind].name}）を失った`, cls: m.team === 0 ? 'l' : 'r' });
          break;
        }
        case 'charge':
          // 予告は描画時に駒の状態（channel）から描く
          break;
        case 'lightning': {
          const u = this.unit(e.uid);
          const [sx, sy] = cellCenter(u.x, u.y);
          this.fx.push({ kind: 'bolt', cells: e.cells.map(([x, y]) => cellCenter(x, y)), sx, sy, dir: e.dir, t0: e.time, seed: e.uid });
          break;
        }
        case 'onslaughtCharge':
          // 予告の線は描画時に盤の状態（onslaughts）から描く。竦んだ敵に印を出す
          for (const id of e.held) {
            const h = this.unit(id);
            const [hx, hy] = cellCenter(h.x, h.y);
            this.popups.push({ x: hx + 16, y: hy - 18, text: '竦み', color: '#ff8a70', t0: e.time + 0.1, small: true });
          }
          break;
        case 'onslaught': {
          this.fx.push({ kind: 'cross', t0: e.time, lines: e.lines });
          break;
        }
        case 'spell': {
          // 法術（始点で光の柱。閃手・閃撃は移動前のマス）
          const u = this.unit(e.uid);
          const [px, py] = cellCenter(e.fx ?? u.x, e.fy ?? u.y);
          const name = SPELLS[e.spell].name;
          this.fx.push({ kind: 'pillar', x: px, y: py, color: RULUM_COLOR, t0: e.time });
          this.popups.push({ x: px, y: py - 34, text: `法術「${name}」`, color: RULUM_COLOR, t0: e.time, big: true });
          const cls = u.team === 0 ? 'l' : 'r';
          const hitCells = (cells: readonly [number, number][], at: number) => {
            for (const [x, y] of cells) {
              const o = this.battle.at(x, y);
              if (o && o.team !== u.team) this.hitAt.set(o.uid, { time: e.time, at });
            }
          };
          if (e.spell === 'evoke') {
            const allies = e.allies ?? [], foes = e.foes ?? [];
            for (const [ids, color] of [[allies, EVOKE_UP], [foes, EVOKE_DOWN]] as const) {
              for (const id of ids) {
                const t = this.unit(id);
                const [tx, ty] = cellCenter(t.x, t.y);
                this.fx.push({ kind: 'ring', x: tx, y: ty, color, t0: e.time + 0.15 });
              }
            }
            this.onLog({ time: e.time, text: `${this.label(u)} の法術「${name}」（${e.cost}R）：味方のポーン格 ${allies.length} 体を速く、敵のポーン格 ${foes.length} 体を遅くした`, cls });
          } else if (e.spell === 'slash' || e.spell === 'strike') {
            // 素早く移動し、閃きが経路（閃撃は盤の端から端まで）を走る
            const dur = 0.14;
            this.v(e.uid).slide = { fx: e.fx!, fy: e.fy!, tx: e.tx!, ty: e.ty!, t0: e.time, dur };
            const cells = e.cells ?? [];
            const ends = e.spell === 'slash' ? [[e.fx!, e.fy!], [e.tx!, e.ty!]] : [cells[0], cells[cells.length - 1]];
            const [ax, ay] = cellCenter(ends[0][0], ends[0][1]);
            const [tx, ty] = cellCenter(ends[1][0], ends[1][1]);
            this.fx.push({ kind: 'flash', ax, ay, tx, ty, t0: e.time + dur * 0.5, width: e.spell === 'slash' ? 8 : 12 });
            hitCells(cells, e.time + dur);
            this.onLog({ time: e.time, text: `${this.label(u)} の法術「${name}」（${e.cost}R）`, cls });
          } else if (e.spell === 'blaze' || e.spell === 'inferno') {
            // 火の玉が着弾点へ飛び、飛び火点にも燃え広がる
            const [cx, cy] = cellCenter(e.core![0], e.core![1]);
            const travel = 0.22;
            this.fx.push({ kind: 'arc', ax: px, ay: py, tx: cx, ty: cy, color: FIRE_COLOR, t0: e.time, travel });
            this.fx.push({ kind: 'fire', x: cx, y: cy, t0: e.time + travel, big: true, seed: e.uid });
            for (const [x, y] of e.cells ?? []) {
              const [sx, sy] = cellCenter(x, y);
              this.fx.push({ kind: 'fire', x: sx, y: sy, t0: e.time + travel + 0.08, big: false, seed: x * 9 + y });
            }
            hitCells([e.core!], e.time + travel);
            hitCells(e.cells ?? [], e.time + travel + 0.08);
            this.onLog({ time: e.time, text: `${this.label(u)} の法術「${name}」（${e.cost}R）`, cls });
          } else if (e.spell === 'bless') {
            // 祝福：範囲が淡く光る（回復は mend で届く）
            this.fx.push({ kind: 'cells', cells: e.cells ?? [], color: BLESS_COLOR, t0: e.time, dur: 0.6, alpha: 0.35 });
            this.onLog({ time: e.time, text: `${this.label(u)} の法術「${name}」（${e.cost}R）：味方 ${(e.allies ?? []).length} 体を回復した`, cls });
          } else if (e.spell === 'bloom') {
            // 祝宴：盤のあちこちに花が咲く
            (e.flowers ?? []).forEach((f, i) => {
              const [fx2, fy2] = cellCenter(f.x, f.y);
              this.fx.push({ kind: 'petals', x: fx2, y: fy2, t0: e.time + 0.1 + i * 0.02, seed: f.id });
            });
            const gone = (e.gone ?? []).length;
            this.onLog({ time: e.time, text: `${this.label(u)} の法術「${name}」（${e.cost}R）：花畑が ${(e.flowers ?? []).length} マスに咲いた${gone ? `（前回の ${gone} マスは消えた）` : ''}`, cls });
          } else if (e.spell === 'gate') {
            // 神眼：進めるだけ進む（盤の端で反対側へ瞬間移動する）
            const cells = e.cells ?? [];
            const pts: [number, number][] = [[e.fx!, e.fy!], ...cells];
            let gap: number | undefined;
            if (e.wrap) gap = cells.findIndex(([x, y]) => x === e.wrap![1][0] && y === e.wrap![1][1]);
            const dur = cells.length ? 0.12 + 0.03 * cells.length : 0;
            if (cells.length) this.v(e.uid).slide = { fx: e.fx!, fy: e.fy!, tx: e.tx!, ty: e.ty!, t0: e.time, dur, pts, gap };
            // 通り道の閃き（瞬間移動の前後で2本）
            const legs: [number, number][][] = gap !== undefined && gap >= 0 ? [pts.slice(0, gap + 1), pts.slice(gap + 1)] : [pts];
            for (const leg of legs) {
              if (leg.length < 2) continue;
              const [ax, ay] = cellCenter(leg[0][0], leg[0][1]);
              const [bx, by] = cellCenter(leg[leg.length - 1][0], leg[leg.length - 1][1]);
              this.fx.push({ kind: 'flash', ax, ay, tx: bx, ty: by, t0: e.time + dur * 0.5, width: 6 });
            }
            if (e.wrap) {
              for (const [x, y] of e.wrap) {
                const [qx, qy] = cellCenter(x, y);
                this.fx.push({ kind: 'ring', x: qx, y: qy, color: DEVA_COLOR, t0: e.time + dur * 0.5 });
              }
            }
            for (const id of e.foes ?? []) {
              const t = this.unit(id);
              const [tx, ty] = cellCenter(t.x, t.y);
              const [ex, ey] = cellCenter(e.tx!, e.ty!);
              this.fx.push({ kind: 'jab', ax: ex, ay: ey, tx, ty, color: DEVA_COLOR, t0: e.time + dur });
              this.hitAt.set(id, { time: e.time, at: e.time + dur + 0.06 });
            }
            this.onLog({ time: e.time, text: `${this.label(u)} の法術「${name}」（${e.cost}R）${e.wrap ? '：盤の端から反対側へ渡った' : ''}`, cls });
          } else if (e.spell === 'worldCut') {
            // 星喰い：点滅は描画時に pendingCut から描く
            this.onLog({ time: e.time, text: `${this.label(u)} の法術「${name}」（${e.cost}R）：盤の${e.axis === 'v' ? '上下' : '左右'}の端が ${RICH.cutDelay} 秒後に消える`, cls: 'royal' });
          } else {
            // 操波・操海：発生点から波が走る
            for (const w of e.streams ?? []) {
              const [x0, y0] = w.cells[0];
              const [x1, y1] = w.cells[w.cells.length - 1];
              const [sx, sy] = cellCenter(x0, y0);
              const [tx, ty] = cellCenter(x1, y1);
              const travel = 0.08 + 0.05 * w.cells.length;
              this.fx.push({ kind: 'wind', sx, sy, tx, ty, t0: e.time + 0.1, travel, color: WAVE_COLOR, accent: '#e6f8ff' });
              if (w.hit !== undefined) this.hitAt.set(w.hit, { time: e.time, at: e.time + 0.1 + travel });
            }
            this.onLog({ time: e.time, text: `${this.label(u)} の法術「${name}」（${e.cost}R）`, cls });
          }
          break;
        }
        case 'ember': {
          const [px, py] = cellCenter(e.x, e.y);
          this.fx.push({ kind: 'ring', x: px, y: py, color: FIRE_COLOR, t0: e.time + 0.35 });
          break;
        }
        case 'emberBurn': {
          const t = this.unit(e.target);
          const [px, py] = cellCenter(t.x, t.y);
          this.fx.push({ kind: 'fire', x: px, y: py, t0: e.time, big: false, seed: e.id });
          this.hit(e.target, e.guard, px, py, e.time + 0.12, String(e.dmg), '#ffb36b', true);
          this.onLog({ time: e.time, text: `${this.label(t)} が残火を踏んだ（${e.dmg}ダメージ）`, cls: t.team === 0 ? 'r' : 'l' });
          break;
        }
        case 'flowerStep': {
          const t = this.unit(e.target);
          const [px, py] = cellCenter(t.x, t.y);
          this.fx.push({ kind: 'petals', x: px, y: py, t0: e.time, seed: e.id });
          if (e.heal) {
            if (e.amount > 0) this.popups.push({ x: px, y: py - 10, text: `+${e.amount}`, color: '#7dffa0', t0: e.time + 0.1, big: true });
          } else {
            this.hit(e.target, e.guard, px, py, e.time + 0.12, String(e.amount), FLOWER_COLOR, true);
            this.onLog({ time: e.time, text: `${this.label(t)} が花畑を踏んだ（${e.amount}ダメージ）`, cls: t.team === 0 ? 'r' : 'l' });
          }
          break;
        }
        case 'worldCut': {
          // 星喰い：盤の端が消え、巻き込まれた駒が内側へ移される
          for (let y = 0; y < BOARD_N; y++) for (let x = 0; x < BOARD_N; x++) {
            const inside = x >= e.bounds.x0 && x <= e.bounds.x1 && y >= e.bounds.y0 && y <= e.bounds.y1;
            if (!inside && !this.voidSince.has(y * BOARD_N + x)) this.voidSince.set(y * BOARD_N + x, e.time);
          }
          for (const m of e.moves) {
            this.v(m.uid).slide = { fx: m.fx, fy: m.fy, tx: m.tx, ty: m.ty, t0: e.time + 0.05, dur: 0.3 };
          }
          const u = this.unit(e.uid);
          const [px, py] = cellCenter(u.x, u.y);
          this.popups.push({ x: px, y: py - 34, text: '星喰い', color: DEVA_COLOR, t0: e.time, big: true });
          const w = e.bounds.x1 - e.bounds.x0 + 1, h = e.bounds.y1 - e.bounds.y0 + 1;
          this.onLog({ time: e.time, text: `盤の${e.axis === 'v' ? '上下' : '左右'}の端が消えた（${w}×${h}）`, cls: 'royal' });
          break;
        }
        case 'rulum': {
          // 【開拓】の恩恵で一度に2得たときだけ知らせる
          if (e.amount < 2) break;
          const u = this.unit(e.uid);
          const [px, py] = cellCenter(u.x, u.y);
          this.popups.push({ x: px + 16, y: py - 22, text: `法力+${e.amount}`, color: RULUM_COLOR, t0: e.time + 0.1, small: true });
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
        case 'darkness': {
          // 【夜の足音】暗闇から影が立ち上って噛みつく
          const t = this.unit(e.target);
          const [px, py] = cellCenter(e.x, e.y);
          this.fx.push({ kind: 'shade', x: px, y: py, t0: e.time, seed: e.target });
          this.hit(e.target, e.guard, px, py, e.time + 0.15, String(e.dmg), NIGHT_COLOR, true);
          this.onLog({ time: e.time, text: `${this.label(t)} が暗闇を踏んだ（${e.dmg}ダメージ）`, cls: t.team === 0 ? 'r' : 'l' });
          break;
        }
        case 'sanctuary': {
          const t = this.unit(e.target);
          const [px, py] = cellCenter(e.x, e.y);
          this.fx.push({ kind: 'pillar', x: px, y: py, color: SUN_COLOR, t0: e.time });
          this.popups.push({ x: px, y: py - 10, text: `+${e.amount}`, color: '#fff1a8', t0: e.time + 0.1, big: true });
          this.onLog({ time: e.time, text: `${this.label(t)} が聖域で回復した（+${e.amount}）`, cls: t.team === 0 ? 'l' : 'r' });
          break;
        }
        case 'sunshine': {
          // 【陽光】回数が多いので、細い光と小さな数字だけにする
          const s = this.unit(e.uid), t = this.unit(e.target);
          const [ax, ay] = cellCenter(s.x, s.y);
          const [px, py] = cellCenter(t.x, t.y);
          this.fx.push({ kind: 'ray', ax, ay, tx: px, ty: py, t0: e.time });
          this.popups.push({ x: px + 14, y: py - 4, text: `+${e.amount}`, color: SUN_COLOR, t0: e.time + 0.1, small: true });
          if (e.self > 0) this.popups.push({ x: ax + 14, y: ay - 4, text: `+${e.self}`, color: SUN_COLOR, t0: e.time + 0.2, small: true });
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
        if (s.warp) [x, y] = p < 0.5 ? [s.fx, s.fy] : [s.tx, s.ty];
        else if (s.pts) [x, y] = alongPts(s.pts, s.gap, ease(p));
        else [x, y] = alongPath(s.fx, s.fy, s.tx, s.ty, s.via, s.hop ? p : ease(p));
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
      case 'splash': return f.t0 + 0.8;
      case 'cross': return f.t0 + 1.1;
      case 'roar': return f.t0 + 0.9;
      case 'feathers': return f.t0 + 1.2;
      case 'shade': return f.t0 + 0.9;
      case 'ray': return f.t0 + 0.5;
      case 'rock': return f.t0 + ROCK_FALL + 0.45;
      case 'wind': return f.t0 + f.travel + 0.3;
      case 'flash': return f.t0 + 0.45;
      case 'fire': return f.t0 + 0.7;
      case 'cells': return f.t0 + f.dur;
      case 'petals': return f.t0 + 0.7;
      case 'shot': return f.t0 + f.travel + 0.3;
      case 'hail': return f.t0 + 0.6;
      case 'gale': return f.t0 + 0.45;
      case 'bolt': return f.t0 + 0.9;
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
          const via = f.vx !== undefined ? [f.vx, f.vy!] as [number, number] : undefined;
          const len = Math.hypot(f.tx - f.ax, f.ty - f.ay) || 1;
          const ux = (f.tx - f.ax) / len, uy = (f.ty - f.ay) / len;
          const fadeStart = f.t0 + f.travel + 0.08;
          const alpha = t < fadeStart ? 1 : 1 - (t - fadeStart) / FX_FADE;
          const back = CELL * 0.3;
          // 尾は駒の少し後ろまで（折り返していれば折り返し地点を通る）
          const total = Math.max(1, pathLenPx(f.sx, f.sy, f.ax, f.ay, via));
          const pb = Math.max(0, p - back / total);
          const [bx, by] = alongPath(f.sx, f.sy, f.ax, f.ay, via, pb);
          if (pb > 0) {
            const passed = via && pb * total > Math.hypot(via[0] - f.sx, via[1] - f.sy);
            stroke2(f.color, alpha * 0.8, 12, () => {
              ctx.moveTo(f.sx, f.sy);
              if (passed) ctx.lineTo(via![0], via![1]);
              ctx.lineTo(bx, by);
            });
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
          // 緊急投薬の爆発は、回復らしい緑
          g.addColorStop(0, f.medic ? '#eaffe8' : '#fff6c8');
          g.addColorStop(0.4, f.medic ? '#5fd67a' : '#ffb03a');
          g.addColorStop(1, f.medic ? 'rgba(30,150,70,0.2)' : 'rgba(200,40,20,0.2)');
          ctx.fillStyle = g;
          ctx.fillRect(f.cx - half, f.cy - half, half * 2, half * 2);
          ctx.globalAlpha = Math.max(0, 1 - p);
          ctx.strokeStyle = f.medic ? '#a8f0b4' : '#ffe08a';
          ctx.lineWidth = 3;
          ctx.strokeRect(f.cx - half, f.cy - half, half * 2, half * 2);
          ctx.restore();
          break;
        }
        case 'shot': {
          // 【砲撃】光る弾と短い尾
          const p = clamp01((t - f.t0) / f.travel);
          const alpha = t < f.t0 + f.travel ? 1 : 1 - (t - f.t0 - f.travel) / 0.3;
          const hx = f.ax + (f.tx - f.ax) * p, hy = f.ay + (f.ty - f.ay) * p;
          const len = Math.hypot(f.tx - f.ax, f.ty - f.ay) || 1;
          const ux = (f.tx - f.ax) / len, uy = (f.ty - f.ay) / len;
          const tail = Math.min(CELL * 1.2, len * p);
          stroke2(f.color, alpha, 6, () => { ctx.moveTo(hx - ux * tail, hy - uy * tail); ctx.lineTo(hx, hy); });
          if (p < 1) {
            ctx.save();
            ctx.fillStyle = '#fff';
            ctx.strokeStyle = f.color;
            ctx.lineWidth = 3;
            ctx.beginPath(); ctx.arc(hx, hy, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            ctx.restore();
          }
          break;
        }
        case 'hail': {
          // 【氷雨】斜めに降る氷の粒
          const p = (t - f.t0) / 0.6;
          ctx.save();
          ctx.globalAlpha = Math.max(0, 1 - p);
          ctx.strokeStyle = '#d8f3ff';
          ctx.fillStyle = 'rgba(150,215,255,0.4)';
          ctx.fillRect(f.x - CELL / 2 + 4, f.y - CELL / 2 + 4, CELL - 8, CELL - 8);
          ctx.lineWidth = 3;
          ctx.lineCap = 'round';
          ctx.shadowColor = '#9fdcff';
          ctx.shadowBlur = 6;
          for (let i = 0; i < 10; i++) {
            const r1 = Math.sin(f.seed * 12.9898 + i * 78.233) * 43758.5453;
            const rx = (r1 - Math.floor(r1)) - 0.5;
            const delay = (i % 4) * 0.06;
            const q = clamp01((t - f.t0 - delay) / 0.25);
            if (q <= 0 || q >= 1) continue;
            const x = f.x + rx * CELL * 0.8 + (1 - q) * CELL * 0.25;
            const y = f.y - CELL * 0.6 + q * CELL * 0.9;
            ctx.beginPath(); ctx.moveTo(x + 6, y - 10); ctx.lineTo(x, y); ctx.stroke();
          }
          ctx.restore();
          break;
        }
        case 'gale': {
          // 【鎌鼬】三日月形の斬撃が走る
          const p = (t - f.t0) / 0.45;
          const r1 = Math.sin(f.seed * 12.9898) * 43758.5453;
          const ang = ((r1 - Math.floor(r1)) - 0.5) * 1.2 - 0.6;
          const q = clamp01(p * 2.2);
          ctx.save();
          ctx.translate(f.x, f.y - 4);
          ctx.rotate(ang);
          ctx.globalAlpha = Math.max(0, 1 - p);
          ctx.strokeStyle = '#eafff2';
          ctx.shadowColor = '#7dffc0';
          ctx.shadowBlur = 8;
          ctx.lineWidth = 3;
          ctx.lineCap = 'round';
          const R = CELL * 0.42;
          ctx.beginPath();
          ctx.arc(0, R * 0.6, R, -Math.PI * 0.85, -Math.PI * 0.85 + Math.PI * 0.7 * q);
          ctx.stroke();
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(0, R * 0.75, R * 0.9, -Math.PI * 0.8, -Math.PI * 0.8 + Math.PI * 0.6 * q);
          ctx.stroke();
          ctx.restore();
          break;
        }
        case 'bolt': {
          // 【無縫の稲妻】範囲全体の閃光と、向きに沿って走る稲妻
          const p = (t - f.t0) / 0.9;
          ctx.save();
          ctx.globalAlpha = Math.max(0, 1 - p) * (p < 0.08 ? 1 : 0.7);
          ctx.fillStyle = p < 0.08 ? '#ffffff' : '#fff3a8';
          for (const [x, y] of f.cells) ctx.fillRect(x - CELL / 2, y - CELL / 2, CELL, CELL);
          ctx.globalAlpha = Math.max(0, 1 - p);
          ctx.strokeStyle = '#ffffff';
          ctx.shadowColor = '#ffe14d';
          ctx.shadowBlur = 16;
          ctx.lineWidth = 4;
          ctx.lineJoin = 'round';
          const [dx, dy] = f.dir;
          const len = CELL * BOARD_N * 1.2;
          let seed = f.seed * 9.7 + Math.floor((t - f.t0) * 20);
          const rnd = () => { const r = Math.sin(seed++ * 12.9898) * 43758.5453; return r - Math.floor(r); };
          for (const off of [-2, -1, 0, 1, 2]) {
            ctx.beginPath();
            const ox = f.sx + (dx === 0 ? off * CELL : 0), oy = f.sy + (dy === 0 ? off * CELL : 0);
            ctx.moveTo(ox, oy);
            for (let k = 1; k <= 12; k++) {
              const d = (len * k) / 12, j = (rnd() - 0.5) * CELL * 0.5;
              ctx.lineTo(ox + dx * d + (dx === 0 ? j : 0), oy + dy * d + (dy === 0 ? j : 0));
            }
            ctx.stroke();
          }
          ctx.restore();
          break;
        }
        case 'shade': {
          // 黒紫の靄が膨らみ、影の手が数本伸び上がる
          const age = t - f.t0;
          const p = age / 0.9;
          ctx.save();
          ctx.globalAlpha = 1 - p;
          const g = ctx.createRadialGradient(f.x, f.y, 2, f.x, f.y, CELL * (0.35 + 0.25 * p));
          g.addColorStop(0, 'rgba(20,0,40,0.95)');
          g.addColorStop(1, 'rgba(60,20,110,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(f.x, f.y, CELL * (0.35 + 0.25 * p), 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = NIGHT_COLOR;
          ctx.lineWidth = 3;
          ctx.lineCap = 'round';
          for (let i = 0; i < 5; i++) {
            const a = -Math.PI / 2 + (i - 2) * 0.45 + Math.sin(f.seed * 7 + i) * 0.15;
            const len = CELL * 0.55 * Math.min(1, age / 0.25);
            ctx.beginPath();
            ctx.moveTo(f.x, f.y + CELL * 0.2);
            ctx.quadraticCurveTo(f.x + Math.cos(a + 0.6) * len * 0.5, f.y + Math.sin(a + 0.6) * len * 0.5, f.x + Math.cos(a) * len, f.y + Math.sin(a) * len);
            ctx.stroke();
          }
          ctx.restore();
          break;
        }
        case 'rock': {
          // 影が広がり、岩が落ちて砕ける
          const age = t - f.t0;
          ctx.save();
          if (age < ROCK_FALL) {
            const p = age / ROCK_FALL;
            ctx.fillStyle = `rgba(0,0,0,${0.15 + 0.3 * p})`;
            ctx.beginPath();
            ctx.ellipse(f.x, f.y + 10, CELL * 0.18 * (0.4 + 0.6 * p), CELL * 0.08 * (0.4 + 0.6 * p), 0, 0, Math.PI * 2);
            ctx.fill();
            const ry = f.y + 6 - (1 - p * p) * CELL * 1.6;
            ctx.fillStyle = '#7b6a58';
            ctx.strokeStyle = '#3d3229';
            ctx.lineWidth = 2;
            ctx.beginPath();
            for (let i = 0; i < 7; i++) {
              const a = (i / 7) * Math.PI * 2 + f.seed;
              const r = CELL * (0.17 + 0.04 * Math.sin(f.seed * 3 + i * 2));
              const px = f.x + Math.cos(a) * r, py = ry + Math.sin(a) * r * 0.85;
              if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
            }
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          } else {
            const p = (age - ROCK_FALL) / 0.45;
            ctx.globalAlpha = 1 - p;
            ctx.fillStyle = '#8a7763';
            for (let i = 0; i < 6; i++) {
              const a = -Math.PI * (0.1 + 0.8 * (i / 5));
              const d = CELL * 0.45 * p;
              ctx.fillRect(f.x + Math.cos(a) * d - 3, f.y + 8 + Math.sin(a) * d * 0.7 + p * p * 20, 6, 6);
            }
            ctx.strokeStyle = 'rgba(220,200,170,0.7)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.ellipse(f.x, f.y + 10, CELL * 0.45 * p, CELL * 0.18 * p, 0, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
          break;
        }
        case 'wind': {
          // 先頭の渦と、尾を引く風の線
          const p = clamp01((t - f.t0) / f.travel);
          const fade = t - f.t0 > f.travel ? 1 - (t - f.t0 - f.travel) / 0.3 : 1;
          const hx = f.sx + (f.tx - f.sx) * p, hy = f.sy + (f.ty - f.sy) * p;
          const tail = Math.max(0, p - 0.5);
          const lx = f.sx + (f.tx - f.sx) * tail, ly = f.sy + (f.ty - f.sy) * tail;
          stroke2(f.color ?? '#9ff0c0', fade, 7, () => { ctx.moveTo(lx, ly); ctx.lineTo(hx, hy); });
          ctx.save();
          ctx.globalAlpha = fade;
          ctx.strokeStyle = f.accent ?? '#e8fff0';
          ctx.lineWidth = 2;
          for (let i = 0; i < 2; i++) {
            const a0 = t * 14 + i * Math.PI;
            ctx.beginPath();
            ctx.arc(hx, hy, 8 + 4 * i, a0, a0 + Math.PI * 1.2);
            ctx.stroke();
          }
          ctx.restore();
          break;
        }
        case 'flash': {
          // 細く鋭い閃きが走り抜け、すぐに消える
          const p = clamp01((t - f.t0) / 0.12);
          const fade = 1 - clamp01((t - f.t0 - 0.12) / 0.33);
          const hx = f.ax + (f.tx - f.ax) * p, hy = f.ay + (f.ty - f.ay) * p;
          stroke2(SLASH_COLOR, fade, f.width, () => { ctx.moveTo(f.ax, f.ay); ctx.lineTo(hx, hy); });
          break;
        }
        case 'fire': {
          // 炎：広がる火の玉と、立ち上る火の粉
          const p = clamp01((t - f.t0) / 0.7);
          const r = CELL * (f.big ? 0.5 : 0.34) * (0.5 + 0.5 * Math.sqrt(p));
          ctx.save();
          ctx.globalAlpha = 1 - p;
          const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
          g.addColorStop(0, '#fff4c2');
          g.addColorStop(0.45, FIRE_COLOR);
          g.addColorStop(1, 'rgba(180,30,10,0)');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(f.x, f.y, r, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#ffd27a';
          for (let i = 0; i < (f.big ? 7 : 4); i++) {
            const a = (f.seed * 1.7 + i * 2.39) % (Math.PI * 2);
            const d = r * (0.4 + 0.5 * ((i * 0.37) % 1));
            ctx.beginPath();
            ctx.arc(f.x + Math.cos(a) * d, f.y + Math.sin(a) * d * 0.6 - p * CELL * 0.35, 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
          break;
        }
        case 'ray': {
          const p = (t - f.t0) / 0.5;
          ctx.save();
          ctx.globalAlpha = 0.7 * (1 - p);
          ctx.strokeStyle = SUN_COLOR;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(f.ax, f.ay);
          ctx.lineTo(f.tx, f.ty);
          ctx.stroke();
          ctx.restore();
          break;
        }
        case 'splash': {
          // 水柱と、放物線を描いて落ちるしぶき
          const p = (t - f.t0) / 0.8;
          ctx.save();
          const h = CELL * 1.4 * Math.sin(Math.min(1, p * 1.6) * Math.PI);
          const w = CELL * 0.45;
          const g = ctx.createLinearGradient(0, f.y - h, 0, f.y + CELL * 0.3);
          g.addColorStop(0, 'rgba(220,245,255,0.9)');
          g.addColorStop(1, 'rgba(40,140,230,0.85)');
          ctx.globalAlpha = Math.max(0, 1 - p);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.ellipse(f.x, f.y + CELL * 0.25 - h / 2, w / 2, h / 2 + 4, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#bfe8ff';
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2;
            const sp = CELL * (0.55 + 0.25 * ((i * 7) % 3));
            const dx = Math.cos(a) * sp * p;
            const dy = -Math.abs(Math.sin(a)) * sp * 1.2 * p + CELL * 1.6 * p * p;
            ctx.beginPath();
            ctx.arc(f.x + dx, f.y + dy, 3.5 * (1 - p) + 1, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
          break;
        }
        case 'roar': {
          // 王駒を中心に、金色の波が3重に盤面全体へ広がる
          const age = t - f.t0;
          const maxR = CELL * BOARD_N * 1.45;
          ctx.save();
          for (let i = 0; i < 3; i++) {
            const q = clamp01((age - i * 0.1) / 0.6);
            if (q <= 0 || q >= 1) continue;
            ctx.globalAlpha = (1 - q) * 0.9;
            ctx.strokeStyle = i === 0 ? '#ffd34d' : f.color;
            ctx.lineWidth = 10 * (1 - q) + 2;
            ctx.beginPath();
            ctx.arc(f.x, f.y, maxR * ease(q), 0, Math.PI * 2);
            ctx.stroke();
          }
          if (age < 0.25) {
            ctx.globalAlpha = 0.2 * (1 - age / 0.25);
            ctx.fillStyle = '#ffd34d';
            ctx.fillRect(PAD, PAD, CELL * BOARD_N, CELL * BOARD_N);
          }
          ctx.restore();
          break;
        }
        case 'cross': {
          // 予告した2本の線を1本ずつ端から端まで切り裂き、少し残ってから消える
          const m = CELL * 0.5;
          const lines: [number, number, number, number][] = [];
          for (const d of f.lines) {
            if (!d.length) continue;
            const [x0, y0] = d[0], [x1, y1] = d[d.length - 1];
            const sx = Math.sign(x1 - x0), sy = Math.sign(y1 - y0);
            const [ax0, ay0] = cellCenter(x0, y0), [bx0, by0] = cellCenter(x1, y1);
            lines.push([ax0 - sx * m, ay0 - sy * m, bx0 + sx * m, by0 + sy * m]);
          }
          const age = t - f.t0;
          const alpha = age < 0.5 ? 1 : Math.max(0, 1 - (age - 0.5) / 0.6);
          lines.forEach(([ax, ay, bx, by], i) => {
            const q = ease(clamp01((age - i * 0.15) / 0.18));
            if (q <= 0) return;
            const ex = ax + (bx - ax) * q, ey = ay + (by - ay) * q;
            stroke2('#d1202a', alpha, 26 * (1 - 0.4 * clamp01(age - 0.3)), () => { ctx.moveTo(ax, ay); ctx.lineTo(ex, ey); });
            stroke2('#ff6a3a', alpha, 10, () => { ctx.moveTo(ax, ay); ctx.lineTo(ex, ey); });
          });
          if (age < 0.35) {
            ctx.save();
            ctx.globalAlpha = 0.25 * (1 - age / 0.35);
            ctx.fillStyle = '#ff3020';
            ctx.fillRect(PAD, PAD, CELL * BOARD_N, CELL * BOARD_N);
            ctx.restore();
          }
          break;
        }
        case 'feathers': {
          const p = (t - f.t0) / 1.2;
          ctx.save();
          ctx.globalAlpha = Math.max(0, 1 - p);
          ctx.fillStyle = '#f4f8ff';
          ctx.strokeStyle = 'rgba(120,150,200,0.8)';
          ctx.lineWidth = 1;
          for (let i = 0; i < 7; i++) {
            const r = ((f.seed * 31 + i * 17) % 100) / 100;
            const x = f.x + (r - 0.5) * CELL * 1.2 + Math.sin(t * 5 + i) * 6;
            const y = f.y - CELL * (1.1 - 1.3 * p) - i * 4;
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(Math.sin(t * 4 + i * 2) * 0.8);
            ctx.beginPath();
            ctx.ellipse(0, 0, 3, 8, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }
          ctx.restore();
          break;
        }
        case 'cells': {
          const p = (t - f.t0) / f.dur;
          if (p < 0) break;
          ctx.save();
          ctx.globalAlpha = f.alpha * (1 - p);
          ctx.fillStyle = f.color;
          for (const [x, y] of f.cells) {
            const [cx, cy] = cellCenter(x, y);
            ctx.fillRect(cx - CELL / 2 + 2, cy - CELL / 2 + 2, CELL - 4, CELL - 4);
          }
          ctx.restore();
          break;
        }
        case 'petals': {
          const p = (t - f.t0) / 0.7;
          if (p < 0) break;
          ctx.save();
          ctx.globalAlpha = Math.max(0, 1 - p);
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2 + f.seed * 0.7;
            const r = CELL * 0.12 + CELL * 0.32 * ease(Math.min(1, p));
            ctx.save();
            ctx.translate(f.x + Math.cos(a) * r, f.y + Math.sin(a) * r - p * 10);
            ctx.rotate(a + p * 3);
            ctx.fillStyle = i % 2 ? FLOWER_COLOR : '#ffe1f0';
            ctx.beginPath();
            ctx.ellipse(0, 0, 4.5, 2.6, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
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

  /** 「星喰い」消えたマス（星の散る闇） */
  private drawVoid(ctx: CanvasRenderingContext2D, t: number) {
    if (this.voidSince.size) {
      ctx.save();
      for (const [i, t0] of this.voidSince) {
        const x = i % BOARD_N, y = Math.floor(i / BOARD_N);
        const [cx, cy] = cellCenter(x, y);
        const q = Math.max(0, Math.min(1, (t - t0) / 0.35));
        ctx.globalAlpha = q;
        ctx.fillStyle = '#06050b';
        ctx.fillRect(cx - CELL / 2, cy - CELL / 2, CELL, CELL);
        // 小さな星
        for (let k = 0; k < 3; k++) {
          const r = ((i * 37 + k * 53) % 97) / 97, r2 = ((i * 61 + k * 29) % 89) / 89;
          const tw = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(t * 2 + i + k * 2));
          ctx.globalAlpha = q * tw * 0.8;
          ctx.fillStyle = k === 0 ? DEVA_COLOR : '#e8e6ff';
          ctx.fillRect(cx - CELL / 2 + 6 + r * (CELL - 12), cy - CELL / 2 + 6 + r2 * (CELL - 12), 2, 2);
        }
        // 消えた瞬間の閃光
        if (t - t0 < 0.4 && t >= t0) {
          ctx.globalAlpha = 0.7 * (1 - (t - t0) / 0.4);
          ctx.fillStyle = '#f2e8ff';
          ctx.fillRect(cx - CELL / 2, cy - CELL / 2, CELL, CELL);
        }
      }
      ctx.restore();
    }
  }

  /** 「星喰い」消える前の点滅・【鬼神の一撃】切り裂く線の予告（地形効果より上に描く） */
  private drawPendingCut(ctx: CanvasRenderingContext2D, t: number) {
    for (const o of this.battle.onslaughts) {
      const left = Math.max(0, o.at - t);
      const urgency = 1 - Math.min(1, left / RICH.onslaughtDelay);
      const blink = 0.5 + 0.5 * Math.sin(t * (8 + 26 * urgency));
      ctx.save();
      for (const line of o.lines) {
        for (const [x, y] of line) {
          const [cx, cy] = cellCenter(x, y);
          ctx.fillStyle = `rgba(209,32,42,${0.12 + 0.22 * blink * (0.5 + 0.5 * urgency)})`;
          ctx.fillRect(cx - CELL / 2 + 1, cy - CELL / 2 + 1, CELL - 2, CELL - 2);
        }
        if (line.length < 2) continue;
        const [ax, ay] = cellCenter(line[0][0], line[0][1]);
        const [bx, by] = cellCenter(line[line.length - 1][0], line[line.length - 1][1]);
        ctx.strokeStyle = `rgba(255,90,60,${0.35 + 0.5 * blink})`;
        ctx.lineWidth = 2 + 2 * urgency;
        ctx.setLineDash([10, 7]);
        ctx.lineDashOffset = -t * 40;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      // 竦んで動けない敵（赤い枠が脈打つ）
      ctx.setLineDash([]);
      for (const h of o.held) {
        if (!h.alive) continue;
        const [hx, hy] = cellCenter(h.x, h.y);
        ctx.strokeStyle = `rgba(255,70,50,${0.55 + 0.4 * blink})`;
        ctx.lineWidth = 3;
        const r = CELL / 2 - 4 - 2 * blink;
        ctx.strokeRect(hx - r, hy - r, r * 2, r * 2);
      }
      ctx.restore();
    }
    const c = this.battle.pendingCut;
    if (c) {
      // 消えるまでの残り時間が短いほど速く点滅する
      const left = Math.max(0, c.at - t);
      const urgency = 1 - Math.min(1, left / RICH.cutDelay);
      const blink = 0.5 + 0.5 * Math.sin(t * (8 + 26 * urgency));
      ctx.save();
      for (const [x, y] of c.cells) {
        const [cx, cy] = cellCenter(x, y);
        ctx.fillStyle = `rgba(6,5,11,${0.45 + 0.45 * blink * (0.5 + 0.5 * urgency)})`;
        ctx.fillRect(cx - CELL / 2 + 1, cy - CELL / 2 + 1, CELL - 2, CELL - 2);
        ctx.strokeStyle = `rgba(201,168,255,${0.4 + 0.5 * blink})`;
        ctx.lineWidth = 2;
        ctx.strokeRect(cx - CELL / 2 + 2, cy - CELL / 2 + 2, CELL - 4, CELL - 4);
      }
      ctx.restore();
    }
  }

  /**
   * 【夜の足音】【朝の眼差し】盤面の朝・夜。
   * 夜は盤を暗くして暗闇のマスに黒紫の靄を出し、夜以外は次の夜に暗闇になるマスを小さな印で示す。
   * 朝は盤を明るくして聖域のマスを金色に光らせる（朝以外は何も出さない）。
   */
  private drawPhase(ctx: CanvasRenderingContext2D, t: number) {
    const b = this.battle;
    if (b.rule !== 'rich') return;
    const owners = ([0, 1] as const).flatMap((team) => b.kings(team));
    const nightTeams = owners.filter((k) => royalTrait(k).nocturne).map((k) => k.team);
    const haloTeams = owners.filter((k) => royalTrait(k).halo).map((k) => k.team);
    if (!nightTeams.length && !haloTeams.length) return;
    const p = dayPhase(t);
    const since = t - p.index * RICH.phaseLength;
    const fade = Math.min(1, since / PHASE_FADE, p.left / PHASE_FADE);
    const board = (color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(PAD, PAD, CELL * BOARD_N, CELL * BOARD_N);
    };
    const cellRect = (i: number) => {
      const [cx, cy] = cellCenter(i % BOARD_N, Math.floor(i / BOARD_N));
      return [cx, cy] as const;
    };
    ctx.save();
    // 暗闇
    const night = p.phase === 'night' && nightTeams.length > 0;
    if (night) board(`rgba(14,12,40,${0.4 * fade})`);
    for (const team of nightTeams) {
      for (const i of b.darkCells(team)) {
        const [cx, cy] = cellRect(i);
        if (!night) {
          // 次の夜の予告（小さな印）
          ctx.fillStyle = 'rgba(60,30,100,0.35)';
          ctx.beginPath();
          ctx.arc(cx, cy + CELL * 0.3, 4, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }
        ctx.globalAlpha = fade;
        const r = CELL * 0.46;
        const g = ctx.createRadialGradient(cx, cy, 3, cx, cy, r);
        g.addColorStop(0, 'rgba(8,0,20,0.9)');
        g.addColorStop(0.65, 'rgba(45,15,85,0.65)');
        g.addColorStop(1, 'rgba(90,50,160,0.05)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - CELL / 2, cy - CELL / 2, CELL, CELL);
        // 渦巻く靄
        ctx.strokeStyle = 'rgba(180,140,255,0.45)';
        ctx.lineWidth = 1.5;
        for (let k = 0; k < 2; k++) {
          const a0 = t * (1.2 + k * 0.5) + i + k * Math.PI;
          ctx.beginPath();
          ctx.arc(cx, cy, r * (0.45 + 0.25 * k), a0, a0 + Math.PI * 0.9);
          ctx.stroke();
        }
        ctx.strokeStyle = TEAM_COLOR[team];
        ctx.globalAlpha = 0.5 * fade;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(cx - CELL / 2 + 3, cy - CELL / 2 + 3, CELL - 6, CELL - 6);
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }
    }
    // 聖域
    const morning = p.phase === 'morning' && haloTeams.length > 0;
    if (morning) {
      board(`rgba(255,236,170,${0.16 * fade})`);
      for (let y = 0; y < BOARD_N; y++) for (let x = 0; x < BOARD_N; x++) {
        if (!isEdgeCell(x, y)) continue;
        const open = haloTeams.filter((team) => b.sanctuaryAt(team, x, y));
        if (!open.length) continue;
        const [cx, cy] = cellCenter(x, y);
        const pulse = 0.5 + 0.5 * Math.sin(t * 3 + x + y);
        ctx.globalAlpha = fade;
        const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, CELL * 0.5);
        g.addColorStop(0, `rgba(255,250,210,${0.55 + 0.2 * pulse})`);
        g.addColorStop(1, 'rgba(255,200,60,0.08)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - CELL / 2 + 1, cy - CELL / 2 + 1, CELL - 2, CELL - 2);
        ctx.strokeStyle = open.length === 1 ? TEAM_COLOR[open[0]] : SUN_COLOR;
        ctx.globalAlpha = 0.6 * fade;
        ctx.lineWidth = 2;
        ctx.strokeRect(cx - CELL / 2 + 3, cy - CELL / 2 + 3, CELL - 6, CELL - 6);
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }

  render(ctx: CanvasRenderingContext2D, t: number) {
    drawBoard(ctx, {});
    const b = this.battle;
    const size = 60;

    this.fx = this.fx.filter((f) => t < this.fxEnd(f));
    this.drawPhase(ctx, t);
    this.drawVoid(ctx, t);
    this.drawFx(ctx, t, 'under');

    // 【無縫の稲妻】溜め中の予告（範囲が点滅し、放つ直前ほど速く濃くなる）
    for (const u of b.units) {
      if (!u.alive || !u.channel) continue;
      const left = Math.max(0, u.channel.fireAt - t);
      const urgency = 1 - Math.min(1, left / RICH.unleashDelay);
      const blink = 0.5 + 0.5 * Math.sin(t * (6 + 24 * urgency));
      const cells = lightningCells(u.x, u.y, u.channel.dir, RICH.unleashWidth);
      if (!cells.length) continue;
      ctx.save();
      const glow = 0.22 + 0.4 * urgency * blink;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of cells) {
        const [cx, cy] = cellCenter(x, y);
        // 両端の1列はダメージが小さいので淡く
        const edge = lightningDamageAt(u.x, u.y, u.channel.dir, x, y) < RICH.unleashDamage;
        ctx.fillStyle = `rgba(255,255,255,${edge ? glow * 0.55 : glow})`;
        ctx.fillRect(cx - CELL / 2 + 1, cy - CELL / 2 + 1, CELL - 2, CELL - 2);
        x0 = Math.min(x0, cx - CELL / 2); y0 = Math.min(y0, cy - CELL / 2);
        x1 = Math.max(x1, cx + CELL / 2); y1 = Math.max(y1, cy + CELL / 2);
      }
      // 範囲の外枠（流れる破線）
      ctx.strokeStyle = `rgba(255,${Math.round(140 - 60 * urgency)},0,${0.6 + 0.4 * blink})`;
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 6]);
      ctx.lineDashOffset = -t * 30;
      ctx.strokeRect(x0 + 2, y0 + 2, x1 - x0 - 4, y1 - y0 - 4);
      ctx.restore();
    }

    // 聖骸の範囲（救いの偶像は緑、怒りの偶像は赤に寄せる。生き仏は聖骸になる前から王駒の周りに）
    for (const h of b.units) {
      const aura = remainsAura(h);
      if (!aura) continue;
      const [hx, hy] = cellCenter(h.x, h.y);
      const half = CELL * (RICH.remainsRadius + 0.5);
      const pulse = 0.5 + 0.5 * Math.sin(t * 3);
      const rgb = aura.look === 'mercy' ? '170,255,180' : aura.look === 'wrath' ? '255,120,100' : '255,250,220';
      ctx.save();
      ctx.fillStyle = `rgba(${rgb},${0.12 + 0.06 * pulse})`;
      ctx.fillRect(hx - half, hy - half, half * 2, half * 2);
      ctx.strokeStyle = TEAM_COLOR[h.team];
      ctx.globalAlpha = 0.5 + 0.3 * pulse;
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 2;
      ctx.strokeRect(hx - half + 1, hy - half + 1, half * 2 - 2, half * 2 - 2);
      ctx.restore();
    }

    // 「劫火」残火：くすぶる炭火とゆらめく炎
    for (const f of b.tiles) {
      if (f.kind !== 'ember') continue;
      const [ex, ey] = cellCenter(f.x, f.y);
      const r = CELL * 0.44;
      ctx.save();
      const flick = 0.75 + 0.25 * Math.sin(t * 7 + f.id * 1.3);
      const g = ctx.createRadialGradient(ex, ey + 6, 2, ex, ey, r);
      g.addColorStop(0, `rgba(255,150,60,${0.75 * flick})`);
      g.addColorStop(0.6, `rgba(190,50,20,${0.5 * flick})`);
      g.addColorStop(1, 'rgba(90,20,10,0.12)');
      ctx.fillStyle = g;
      ctx.fillRect(ex - CELL / 2 + 1, ey - CELL / 2 + 1, CELL - 2, CELL - 2);
      ctx.strokeStyle = TEAM_COLOR[f.team];
      ctx.globalAlpha = 0.8;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(ex - CELL / 2 + 3, ey - CELL / 2 + 3, CELL - 6, CELL - 6);
      ctx.setLineDash([]);
      // 小さな炎
      for (let i = 0; i < 3; i++) {
        const q = (t * 0.9 + i / 3 + f.id * 0.17) % 1;
        const fx2 = ex + (i - 1) * CELL * 0.22, fy2 = ey + CELL * 0.25 - q * CELL * 0.45;
        ctx.globalAlpha = 0.85 * (1 - q);
        ctx.fillStyle = q < 0.5 ? '#ffd27a' : FIRE_COLOR;
        ctx.beginPath();
        ctx.ellipse(fx2, fy2, 3.5 * (1 - q * 0.5), 6 * (1 - q * 0.5), 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 「祝宴」花畑：小さな花が揺れる（枠は花畑を咲かせた陣営の色）
    for (const f of b.tiles) {
      if (f.kind !== 'flower') continue;
      const [fx0, fy0] = cellCenter(f.x, f.y);
      ctx.save();
      ctx.fillStyle = 'rgba(255,170,215,0.16)';
      ctx.fillRect(fx0 - CELL / 2 + 2, fy0 - CELL / 2 + 2, CELL - 4, CELL - 4);
      ctx.strokeStyle = TEAM_COLOR[f.team];
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 4]);
      ctx.strokeRect(fx0 - CELL / 2 + 3, fy0 - CELL / 2 + 3, CELL - 6, CELL - 6);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      for (let i = 0; i < 3; i++) {
        const ox = fx0 + (i - 1) * CELL * 0.24 + ((f.id * 7 + i * 5) % 5 - 2);
        const oy = fy0 + CELL * 0.22 - (i % 2) * CELL * 0.16;
        const sway = Math.sin(t * 2 + f.id + i) * 0.25;
        ctx.save();
        ctx.translate(ox, oy);
        ctx.rotate(sway);
        ctx.fillStyle = i === 1 ? '#ffd1ea' : FLOWER_COLOR;
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2;
          ctx.beginPath();
          ctx.ellipse(Math.cos(a) * 3.2, Math.sin(a) * 3.2, 2.8, 1.9, a, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#ffe36b';
        ctx.beginPath();
        ctx.arc(0, 0, 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    // 【海峡渡り】水脈
    for (const f of b.tiles) {
      if (f.kind !== 'vein' || t >= f.until) continue;
      const [vx, vy] = cellCenter(f.x, f.y);
      const left = f.until - t;
      ctx.save();
      ctx.globalAlpha = Math.min(1, left / 3);
      const r = CELL * 0.42;
      const g = ctx.createRadialGradient(vx, vy, 2, vx, vy, r);
      g.addColorStop(0, 'rgba(10,40,90,0.85)');
      g.addColorStop(0.7, 'rgba(30,110,200,0.6)');
      g.addColorStop(1, 'rgba(60,160,240,0.15)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(vx, vy, r, r * 0.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = TEAM_COLOR[f.team];
      ctx.lineWidth = 2;
      ctx.stroke();
      // 波紋
      for (let i = 0; i < 2; i++) {
        const q = (t * 0.6 + i * 0.5 + f.id * 0.13) % 1;
        ctx.strokeStyle = `rgba(190,235,255,${0.6 * (1 - q)})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(vx, vy, r * q, r * 0.8 * q, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      // 潜む魚の背びれ
      const a = t * 1.8 + f.id;
      const fx = vx + Math.cos(a) * r * 0.5, fy = vy + Math.sin(a) * r * 0.4;
      ctx.fillStyle = 'rgba(5,20,40,0.9)';
      ctx.beginPath();
      ctx.moveTo(fx - 5 * Math.sin(a), fy + 5 * Math.cos(a) * 0.8);
      ctx.lineTo(fx, fy - 7);
      ctx.lineTo(fx + 5 * Math.sin(a), fy - 5 * Math.cos(a) * 0.8);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 実りが回復する範囲（上下左右）
    for (const f of b.units) {
      if (!f.alive || !f.fruit) continue;
      ctx.save();
      ctx.fillStyle = `rgba(140,230,110,${0.1 + 0.06 * Math.sin(t * 4)})`;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = f.x + dx, y = f.y + dy;
        const bb = b.bounds;
        if (x < bb.x0 || y < bb.y0 || x > bb.x1 || y > bb.y1) continue;
        const [qx, qy] = cellCenter(x, y);
        ctx.fillRect(qx - CELL / 2 + 2, qy - CELL / 2 + 2, CELL - 4, CELL - 4);
      }
      ctx.restore();
    }

    this.drawPendingCut(ctx, t);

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
      let [cx, cy] = cellCenter(x, y);
      // 【クリスタル・ハイファイブ】跳躍中は2回の移動それぞれで弧を描いて跳ぶ
      const sl = v?.slide;
      // デーヴァの瞬間移動：いったん消えてから現れる
      if (sl?.warp && t >= sl.t0 && t < sl.t0 + sl.dur) alpha *= Math.abs(1 - 2 * (t - sl.t0) / sl.dur);
      if (sl?.via && sl.hop && t >= sl.t0 && t < sl.t0 + sl.dur) {
        const total = pathLenPx(sl.fx, sl.fy, sl.tx, sl.ty, sl.via);
        const first = Math.hypot(sl.via[0] - sl.fx, sl.via[1] - sl.fy) / total;
        const k = (t - sl.t0) / sl.dur;
        const q = k < first ? k / first : (k - first) / (1 - first);
        cy -= Math.sin(Math.PI * q) * CELL * 0.3;
      }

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
      // 花札：月の強化を受けている間は、台座の上に桃色の光（終わり際は薄れる）
      if (u.alive && v?.bloomT !== undefined && t >= v.bloomT && t < v.bloomT + bloomOf(u).duration) {
        const left = v.bloomT + bloomOf(u).duration - t;
        const a = Math.min(1, left / 0.6, (t - v.bloomT) / 0.15) * (0.75 + 0.25 * Math.sin(t * 6));
        const g = ctx.createRadialGradient(cx, cy - 4, CELL * 0.12, cx, cy - 4, CELL * 0.5);
        g.addColorStop(0, `rgba(255,160,205,${0.55 * a})`);
        g.addColorStop(1, 'rgba(255,160,205,0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - CELL / 2, cy - CELL / 2, CELL, CELL);
      }
      // 被弾フラッシュ
      const hit = v?.hitT !== undefined && t >= v.hitT && t - v.hitT < 0.15;
      // 爆発待ちは赤く点滅する
      const bombing = u.alive && u.bombAt !== undefined;
      const tint = hit ? { color: '#ff3c28', alpha: 0.6 }
        : bombing ? { color: '#ff3c28', alpha: 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * (10 + 20 * Math.max(0, 1 - (u.bombAt! - t))))) }
        : undefined;
      if (u.kind === 'TR') drawTurret(ctx, cx, cy - 2, u.team, v?.aim ?? (u.team === 0 ? 0 : Math.PI), scale, tint);
      else {
        drawPiece(ctx, u.kind, u.team, cx, cy - 5, size * scale, {
          original: u.stats.originalKind,
          promoted: u.stats.promotedAt !== null,
          skin: u.skin,
          tint,
          variant: u.uid,
          look: u.look,
          count: u.count,
          countPop: v?.growT !== undefined && t >= v.growT && t - v.growT < 0.35 ? 1 - (t - v.growT) / 0.35 : 0,
          han: u.alive ? hanOf(u, t) : undefined,
          month: monthOf(u),
          bloom: u.alive && v?.bloomT !== undefined && t >= v.bloomT && t < v.bloomT + bloomOf(u).duration,
          bloomPop: v?.bloomT !== undefined && t >= v.bloomT && t - v.bloomT < 0.35 ? 1 - (t - v.bloomT) / 0.35 : 0,
          hanPop: v?.nakiT !== undefined && t >= v.nakiT && t - v.nakiT < 0.35 ? 1 - (t - v.nakiT) / 0.35 : 0,
        });
      }
      // 【スタミナ・デリバリー】行動ゲージが速く溜まっている間の印
      if (u.alive && u.hasteUntil !== undefined && t < u.hasteUntil) {
        ctx.save();
        ctx.strokeStyle = DELIVERY_COLOR;
        ctx.lineWidth = 2.5;
        const ox = cx - CELL * 0.4, oy = cy + 4;
        for (let i = 0; i < 2; i++) {
          const k = ((t * 3 + i * 0.5) % 1);
          ctx.globalAlpha = 1 - k;
          ctx.beginPath();
          ctx.moveTo(ox + 6 - k * 6, oy - 8 + i * 10);
          ctx.lineTo(ox - k * 6, oy - 3 + i * 10);
          ctx.lineTo(ox + 6 - k * 6, oy + 2 + i * 10);
          ctx.stroke();
        }
        ctx.restore();
      }
      // 「喚起」で行動ゲージが速く／遅く溜まっている間の印
      if (u.alive) {
        const up = u.evokeHasteUntil !== undefined && t < u.evokeHasteUntil;
        const down = u.evokeSlowUntil !== undefined && t < u.evokeSlowUntil;
        if (up || down) {
          ctx.save();
          ctx.lineWidth = 2.5;
          ctx.lineJoin = 'round';
          const ox = cx + CELL * 0.36, oy = cy - 2;
          for (const [on, dir, color] of [[up, -1, EVOKE_UP], [down, 1, EVOKE_DOWN]] as const) {
            if (!on) continue;
            ctx.strokeStyle = color;
            for (let i = 0; i < 2; i++) {
              const k = (t * 2 + i * 0.5) % 1;
              ctx.globalAlpha = 1 - k;
              const y0 = oy + dir * (k * 10 - 5);
              ctx.beginPath();
              ctx.moveTo(ox - 5, y0 - dir * 3);
              ctx.lineTo(ox, y0 + dir * 2);
              ctx.lineTo(ox + 5, y0 - dir * 3);
              ctx.stroke();
            }
          }
          ctx.restore();
        }
      }
      if (u.isKing) drawCrown(ctx, cx - CELL * 0.33, cy - CELL * 0.36, 16);
      if (u.alive) {
        // 【手管】歯車の印／主人は生きている歯車の数
        const cogMark = u.master?.alive && u.master.team === u.team;
        const masterN = u.cogs ? liveCogs(u) : 0;
        if (cogMark || masterN) {
          ctx.save();
          ctx.fillStyle = COG_COLOR;
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 1.5;
          const gx = cx + CELL * 0.33, gy = cy - CELL * 0.34;
          ctx.beginPath(); ctx.arc(gx, gy, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 11px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(cogMark ? '⚙' : String(masterN), gx, gy + 0.5);
          ctx.restore();
        }
        // 【無縫の稲妻】溜め中の残り秒数
        if (u.channel) {
          const left = Math.max(0, u.channel.fireAt - t);
          ctx.save();
          ctx.font = 'bold 18px sans-serif';
          ctx.textAlign = 'center';
          ctx.lineWidth = 4;
          ctx.strokeStyle = 'rgba(0,0,0,0.7)';
          ctx.fillStyle = '#ffe14d';
          ctx.strokeText(left.toFixed(1), cx, cy - CELL * 0.55);
          ctx.fillText(left.toFixed(1), cx, cy - CELL * 0.55);
          ctx.restore();
        }
      }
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

      if (u.alive && (isCounted(u) || u.kind === 'TR')) {
        // 成りゲージ（リッチルールで成りが残っている駒だけ）
        const promo = b.rule === 'rich' ? unitPromotion(b.rule, u) : null;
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
        // 法力のランプ（ゲージの上に右詰め）
        const rmax = b.rule === 'rich' ? rulumMax(u) : 0;
        if (rmax) {
          // 駒名の札（画像の無い駒・成った駒）があれば、その上に出す
          const tag = resolveSprite(u.kind, u.stats.originalKind, u.stats.promotedAt !== null, u.skin).label;
          drawRulum(ctx, bx + bw, tag ? cy + 4 : by - 6, u.rulum ?? 0, rmax, t);
        }
      }
      ctx.restore();
    }

    // 【陽光】マウスを乗せた白のキングの8方向の線
    const sunHov = this.hoverUid !== null ? b.units.find((u) => u.uid === this.hoverUid && u.alive && u.sunshine) : undefined;
    if (sunHov) {
      ctx.save();
      for (let y = 0; y < BOARD_N; y++) for (let x = 0; x < BOARD_N; x++) {
        if (!onSunLine(sunHov.x, sunHov.y, x, y) || x < b.bounds.x0 || x > b.bounds.x1 || y < b.bounds.y0 || y > b.bounds.y1) continue;
        const [qx, qy] = cellCenter(x, y);
        const a = b.at(x, y);
        const lit = a && a.team === sunHov.team && isCounted(a);
        ctx.fillStyle = lit ? 'rgba(255,215,94,0.32)' : 'rgba(255,215,94,0.12)';
        ctx.fillRect(qx - CELL / 2 + 1, qy - CELL / 2 + 1, CELL - 2, CELL - 2);
      }
      ctx.restore();
    }

    // 【手管】マウスを乗せた主人・歯車について、主人と歯車を結ぶ線
    const hov = this.hoverUid !== null ? b.units.find((u) => u.uid === this.hoverUid) : undefined;
    const master = hov?.cogs ? hov : hov?.master?.alive ? hov.master : undefined;
    if (master?.alive && master.cogs) {
      const [ax, ay] = cellCenter(...this.position(master, t));
      ctx.save();
      ctx.strokeStyle = 'rgba(190,140,255,0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 5]);
      for (const c of master.cogs) {
        if (!c.alive || c.master !== master) continue;
        const [bx2, by2] = cellCenter(...this.position(c, t));
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx2, by2); ctx.stroke();
      }
      ctx.restore();
    }

    // 【献身】銀将と守っている駒を結ぶ線
    for (const m0 of b.units) {
      const m1 = m0.guarding;
      if (!m0.alive || !m1 || !m1.alive) continue;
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
