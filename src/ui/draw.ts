import { BOARD_SIZE, PIECES, type PieceId, type TileColor } from '../core/pieces';
import type { Team } from '../core/types';
import { drawBoardBase, drawBoardLines } from './boardStyle';
import { resolveSprite, shortName, tiltPieces, tinted, type Sprite } from './sprites';

export const CELL = 72;
export const PAD = 22;
export const BOARD_PX = CELL * BOARD_SIZE;
export const CANVAS_PX = BOARD_PX + PAD * 2;

export const TEAM_COLOR = ['#2f6fd6', '#d64545'] as const;
export const TEAM_TINT = ['rgba(47,111,214,0.16)', 'rgba(214,69,69,0.16)'] as const;
export const TEAM_PLATE = ['rgba(47,111,214,0.32)', 'rgba(214,69,69,0.32)'] as const;
/** 麻雀の色の表示色（白は麻雀牌の筒子のように青く見せる） */
export const TILE_COLOR_HEX: Record<TileColor, string> = { green: '#3fb35c', red: '#e8503a', white: '#5aa2ff' };

/** マス座標 → キャンバス上の中心座標 */
export function cellCenter(x: number, y: number): [number, number] {
  return [PAD + (x + 0.5) * CELL, PAD + (y + 0.5) * CELL];
}

export function setupCanvas(canvas: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

export function drawBoard(ctx: CanvasRenderingContext2D, opts: { zones?: boolean }) {
  ctx.fillStyle = '#1d1f24';
  ctx.fillRect(0, 0, CANVAS_PX, CANVAS_PX);
  drawBoardBase(ctx, PAD, PAD, BOARD_PX, CELL);

  if (opts.zones) {
    for (const team of [0, 1] as const) {
      ctx.fillStyle = TEAM_TINT[team];
      const x0 = team === 0 ? 0 : BOARD_SIZE - 2;
      ctx.fillRect(PAD + x0 * CELL, PAD, CELL * 2, BOARD_PX);
    }
  }

  // 成り区域の目印（全駒共通で最奥1列）
  ctx.save();
  ctx.setLineDash([4, 5]);
  ctx.lineWidth = 1.5;
  for (const [x, col] of [[1, TEAM_COLOR[1]], [BOARD_SIZE - 1, TEAM_COLOR[0]]] as const) {
    ctx.strokeStyle = col;
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.moveTo(PAD + x * CELL, PAD);
    ctx.lineTo(PAD + x * CELL, PAD + BOARD_PX);
    ctx.stroke();
  }
  ctx.restore();

  drawBoardLines(ctx, PAD, PAD, BOARD_PX, CELL);

  ctx.fillStyle = '#8b8778';
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < BOARD_SIZE; i++) {
    ctx.fillText(String(i + 1), PAD + (i + 0.5) * CELL, PAD / 2);
    ctx.fillText('abcdefghi'[i], PAD / 2, PAD + (i + 0.5) * CELL);
  }
}

export interface PieceDrawOpts {
  /** 成る前の駒の種類（unique 表示では成っても元のキャラクターで描く） */
  original?: PieceId;
  /** 成った駒か（ポーン・パダーティの成りは (prom) 画像を使う） */
  promoted?: boolean;
  /** 能力による見た目の差し替え */
  skin?: { image: string; label: boolean };
  /** シルエットに重ねる色（被弾フラッシュなど） */
  tint?: { color: string; alpha: number };
  /** 成り先の名前札を付けない（小さなアイコン用） */
  noLabel?: boolean;
  /** 番号付きの別パターンの絵から1つ選ぶための値（戦闘中の駒は uid） */
  variant?: number;
  /** 見た目のパターン番号（ナンバーズの札など。variant より優先） */
  look?: number;
  /** 持ち数（省略時は駒種の初期値。持ち数を持たない駒には出さない） */
  count?: number;
  /** 成長した直後の強調（0〜1。1 で最大） */
  countPop?: number;
  /** 翻（麻雀の駒。1 のときは札を出さない） */
  han?: number;
  /** 鳴きで翻が変わった直後の強調（0〜1） */
  hanPop?: number;
  /** 月（省略時は駒種の月。素札は駒ごとに渡す） */
  month?: number;
  /** 月の強化を受けているか */
  bloom?: boolean;
  /** 月の強化を受けた直後の強調（0〜1） */
  bloomPop?: number;
}

/** 作り置きした駒の絵（古いものから捨てる） */
const compCache = new Map<string, HTMLCanvasElement>();
const COMP_CACHE_MAX = 400;
const spriteIds = new WeakMap<Sprite, number>();
let nextSpriteId = 0;

/**
 * 駒の絵を、表示する大きさ（デバイスのピクセル単位）で1枚に描いておく。
 * outline なら color の縁取り＋本体、そうでなければ color 一色のシルエット（被弾表現用）。
 * 絵の範囲は縁取りの分 o だけ四方に広い。
 */
function composite(sp: Sprite, color: string, outline: boolean, w: number, h: number, o: number, dev: number): HTMLCanvasElement {
  let id = spriteIds.get(sp);
  if (id === undefined) spriteIds.set(sp, (id = nextSpriteId++));
  const fw = w + 2 * o, fh = h + 2 * o;
  const pw = Math.max(1, Math.round(fw * dev)), ph = Math.max(1, Math.round(fh * dev));
  const key = `${id}|${color}|${outline ? 1 : 0}|${pw}x${ph}|${Math.round(o * dev)}`;
  let c = compCache.get(key);
  if (c) {
    // よく使うものを後ろへ（捨てられにくくする）
    compCache.delete(key);
    compCache.set(key, c);
    return c;
  }
  c = document.createElement('canvas');
  c.width = pw;
  c.height = ph;
  const x = c.getContext('2d')!;
  x.imageSmoothingEnabled = !sp.pixel;
  x.imageSmoothingQuality = 'high';
  x.scale(pw / fw, ph / fh);
  const sil = tinted(sp, color);
  if (outline) {
    for (const [dx, dy] of [[-o, 0], [o, 0], [0, -o], [0, o], [-o, -o], [o, -o], [-o, o], [o, o]]) {
      x.drawImage(sil, o + dx, o + dy, w, h);
    }
    x.drawImage(sp.src, o, o, w, h);
  } else {
    x.drawImage(sil, o, o, w, h);
  }
  compCache.set(key, c);
  if (compCache.size > COMP_CACHE_MAX) compCache.delete(compCache.keys().next().value!);
  return c;
}

/**
 * 駒を1つ描く。画像の選び方は resolveSprite() を参照。所属チームは縁取りの色で示す。
 * typical の将棋駒の画像は前方（左チームは右、右チームは左）へ回転させる。
 */
export function drawPiece(
  ctx: CanvasRenderingContext2D, kind: PieceId, team: Team,
  cx: number, cy: number, size: number, opts: PieceDrawOpts = {},
) {
  const original = opts.original ?? kind;
  const { sprite: sp, label, counted } = resolveSprite(kind, original, opts.promoted ?? kind !== original, opts.skin, opts.variant, opts.look, opts.count);
  // 持ち数の描かれた絵（typical のエース・ナンバーズ）なら札は出さない
  const count = counted ? undefined : opts.count ?? PIECES[kind].countStart;
  const month = opts.month ?? PIECES[kind].month;
  if (!sp) {
    drawPiecePlaceholder(ctx, kind, team, cx, cy, size);
    if (count && !opts.noLabel) drawCountBadge(ctx, count, cx, cy, size, opts.countPop ?? 0);
    if (opts.han !== undefined && opts.han !== 1 && !opts.noLabel) drawHanBadge(ctx, opts.han, cx, cy, size, opts.hanPop ?? 0);
    if (month && !opts.noLabel) drawMonthBadge(ctx, month, cx, cy, size, !!opts.bloom, opts.bloomPop ?? 0);
    return;
  }
  const raw = size / Math.max(sp.w, sp.h);
  const scale = sp.pixel && raw >= 1 ? Math.floor(raw) : raw;
  const w = sp.w * scale, h = sp.h * scale;
  ctx.save();
  ctx.imageSmoothingEnabled = !sp.pixel;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(Math.round(cx), Math.round(cy));
  if (sp.rotate && tiltPieces()) ctx.rotate(team === 0 ? Math.PI / 2 : -Math.PI / 2);
  // キャラクター画像は右（斜め手前）向きに描かれているので、右チームは左右反転して前方を向かせる
  if (!sp.pixel && team === 1) ctx.scale(-1, 1);
  const x0 = -w / 2, y0 = -h / 2;
  const o = sp.pixel ? Math.max(1, scale) : Math.max(1.5, size * 0.025);
  // 縁取り込みの絵は表示する大きさで作り置きし、毎フレームは1回貼るだけにする（大きな画像の縮小を毎回しない）
  const m = ctx.getTransform();
  const dev = Math.hypot(m.a, m.b) || 1;
  ctx.drawImage(composite(sp, TEAM_COLOR[team], true, w, h, o, dev), x0 - o, y0 - o, w + 2 * o, h + 2 * o);
  if (opts.tint) {
    ctx.globalAlpha *= opts.tint.alpha;
    ctx.drawImage(composite(sp, opts.tint.color, false, w, h, o, dev), x0 - o, y0 - o, w + 2 * o, h + 2 * o);
  }
  ctx.restore();
  if (label && !opts.noLabel) drawPromoLabel(ctx, label, cx, cy + size * 0.36, size);
  if (count && !opts.noLabel) drawCountBadge(ctx, count, cx, cy, size, opts.countPop ?? 0);
  if (opts.han !== undefined && opts.han !== 1 && !opts.noLabel) drawHanBadge(ctx, opts.han, cx, cy, size, opts.hanPop ?? 0);
  if (month && !opts.noLabel) drawMonthBadge(ctx, month, cx, cy, size, !!opts.bloom, opts.bloomPop ?? 0);
}

/**
 * 絵を1枚、縁取り付きで描く（ストーリーモードの操作キャラクター用）。
 * scaleX は横の縮尺（1 で絵のまま、-1 で左右反転。その間は上下の軸で回っている途中の見た目）
 */
export function drawCharacter(ctx: CanvasRenderingContext2D, sp: Sprite, cx: number, cy: number, size: number, scaleX: number, outline: string) {
  const raw = size / Math.max(sp.w, sp.h);
  const scale = sp.pixel && raw >= 1 ? Math.floor(raw) : raw;
  const w = sp.w * scale, h = sp.h * scale;
  const o = sp.pixel ? Math.max(1, scale) : Math.max(1.5, size * 0.025);
  ctx.save();
  ctx.imageSmoothingEnabled = !sp.pixel;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(cx, cy);
  // 真横を向いた瞬間に消えないよう、ごく薄い幅は残す
  ctx.scale(Math.sign(scaleX || 1) * Math.max(0.02, Math.abs(scaleX)), 1);
  const m = ctx.getTransform();
  const dev = Math.hypot(m.c, m.d) || 1;
  ctx.drawImage(composite(sp, outline, true, w, h, o, dev), -w / 2 - o, -h / 2 - o, w + 2 * o, h + 2 * o);
  ctx.restore();
}

/** 月の札（駒の右上）。月の強化を受けている間は桃色に光る */
function drawMonthBadge(ctx: CanvasRenderingContext2D, month: number, cx: number, cy: number, size: number, bloom: boolean, pop: number) {
  const text = `${month}月`;
  ctx.save();
  const k = 1 + 0.35 * pop;
  const fs = Math.max(8, Math.round(size * 0.19));
  ctx.font = `bold ${Math.round(fs * k)}px system-ui, sans-serif`;
  const w = ctx.measureText(text).width + 6 * k, h = (fs + 3) * k;
  const x = cx + size * 0.46 - w, y = cy - size * 0.47;
  ctx.fillStyle = bloom ? '#ffe0ef' : '#f1eafb';
  ctx.strokeStyle = bloom ? '#d6337a' : '#6b4fa0';
  ctx.lineWidth = bloom || pop > 0 ? 2 : 1;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 3);
  ctx.fill();
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = bloom ? '#b0145a' : '#4b2f80';
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
  ctx.restore();
}

/** 翻の札（駒の右上。翻が 1 のときは出さない。上がっていれば赤、下がっていれば灰色） */
function drawHanBadge(ctx: CanvasRenderingContext2D, han: number, cx: number, cy: number, size: number, pop: number) {
  const text = `${han}翻`;
  ctx.save();
  const k = 1 + 0.35 * pop;
  const fs = Math.max(8, Math.round(size * 0.19));
  ctx.font = `bold ${Math.round(fs * k)}px system-ui, sans-serif`;
  const w = ctx.measureText(text).width + 6 * k, h = (fs + 3) * k;
  const x = cx + size * 0.46 - w, y = cy - size * 0.47;
  const up = han > 1;
  ctx.fillStyle = up ? '#fff3dc' : '#d9dde3';
  ctx.strokeStyle = pop > 0 ? '#ffcf6b' : up ? '#b4231a' : '#5b6270';
  ctx.lineWidth = pop > 0 ? 2 : 1;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 3);
  ctx.fill();
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = up ? '#b4231a' : '#3d434d';
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
  ctx.restore();
}

/** 持ち数の札（駒の右上。トランプの札の隅の数字のように） */
function drawCountBadge(ctx: CanvasRenderingContext2D, count: number, cx: number, cy: number, size: number, pop: number) {
  const text = String(count);
  ctx.save();
  const k = 1 + 0.35 * pop;
  const fs = Math.max(8, Math.round(size * 0.2));
  const w = (fs * (text.length > 1 ? 1.15 : 0.8) + 4) * k, h = (fs + 3) * k;
  const x = cx + size * 0.44 - w, y = cy - size * 0.47;
  ctx.fillStyle = '#f7fbff';
  ctx.strokeStyle = pop > 0 ? '#ffcf6b' : '#3b6aa8';
  ctx.lineWidth = pop > 0 ? 2 : 1;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 3);
  ctx.fill();
  ctx.stroke();
  ctx.font = `bold ${Math.round(fs * k)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#1f4f8f';
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
  ctx.restore();
}

/** unique 表示で成ったときに添える成り先の名前 */
function drawPromoLabel(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, size: number) {
  ctx.save();
  const fs = Math.max(9, Math.round(size * 0.19));
  ctx.font = `bold ${fs}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = Math.min(size * 1.1, ctx.measureText(text).width + 8), h = fs + 4;
  ctx.fillStyle = 'rgba(120,20,16,0.9)';
  ctx.strokeStyle = '#ffcf6b';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, cy - h / 2, w, h, 3);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffe9b0';
  ctx.fillText(text, cx, cy + 0.5, w - 4);
  ctx.restore();
}

const PLACEHOLDER_FILL: Record<string, string> = {
  shogi: '#f1d9a6', 'chess-black': '#3a3a40', 'chess-white': '#ecebe4', chaturanga: '#e3a965', trump: '#bcd7f2', mahjong: '#c3e6bd', hanafuda: '#dccbf0',
};

/** 画像がどこにも無い駒の代用：流派ごとの色の矩形＋駒名 */
function drawPiecePlaceholder(
  ctx: CanvasRenderingContext2D, kind: PieceId, team: Team,
  cx: number, cy: number, size: number,
) {
  const def = PIECES[kind];
  const s = size * 0.8;
  const fill = PLACEHOLDER_FILL[def.family === 'chess' ? `chess-${def.color}` : def.family];
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.roundRect(-s / 2, -s / 2, s, s, Math.max(2, s * 0.1));
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = Math.max(2, size * 0.05);
  ctx.strokeStyle = TEAM_COLOR[team];
  ctx.stroke();
  // 駒名（長い名前は2行に分ける）
  const name = shortName(kind);
  const lines = name.length > 3 ? [name.slice(0, Math.ceil(name.length / 2)), name.slice(Math.ceil(name.length / 2))] : [name];
  const longest = Math.max(...lines.map((l) => l.length));
  const fs = Math.max(7, Math.min(s * 0.4, (s * 0.88) / longest));
  ctx.font = `bold ${fs}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = def.promoted ? '#c0261c' : def.color === 'black' ? '#f3f0e6' : '#1b1b1b';
  lines.forEach((l, i) => ctx.fillText(l, 0, (i - (lines.length - 1) / 2) * fs * 1.1));
  ctx.restore();
}

/** 王駒の印（王冠）。(x,y) は左上 */
export function drawCrown(ctx: CanvasRenderingContext2D, x: number, y: number, w: number) {
  const h = w * 0.75;
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, h * 0.25);
  ctx.lineTo(w * 0.27, h * 0.6);
  ctx.lineTo(w * 0.5, 0);
  ctx.lineTo(w * 0.73, h * 0.6);
  ctx.lineTo(w, h * 0.25);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fillStyle = '#ffd34d';
  ctx.strokeStyle = '#5a3d00';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

export function hpColor(ratio: number): string {
  if (ratio > 0.6) return '#4cc26a';
  if (ratio > 0.3) return '#e2b93b';
  return '#e0503f';
}
