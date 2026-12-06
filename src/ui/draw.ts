import { BOARD_SIZE, PIECES, type PieceId } from '../core/pieces';
import type { Team } from '../core/types';
import { resolveSprite, shortName, tinted } from './sprites';

export const CELL = 72;
export const PAD = 22;
export const BOARD_PX = CELL * BOARD_SIZE;
export const CANVAS_PX = BOARD_PX + PAD * 2;

export const TEAM_COLOR = ['#2f6fd6', '#d64545'] as const;
export const TEAM_TINT = ['rgba(47,111,214,0.16)', 'rgba(214,69,69,0.16)'] as const;
export const TEAM_PLATE = ['rgba(47,111,214,0.32)', 'rgba(214,69,69,0.32)'] as const;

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
  ctx.fillStyle = '#dcb978';
  ctx.fillRect(PAD, PAD, BOARD_PX, BOARD_PX);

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

  ctx.strokeStyle = '#6b4f22';
  ctx.lineWidth = 1;
  for (let i = 0; i <= BOARD_SIZE; i++) {
    ctx.beginPath();
    ctx.moveTo(PAD + i * CELL + 0.5, PAD);
    ctx.lineTo(PAD + i * CELL + 0.5, PAD + BOARD_PX);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(PAD, PAD + i * CELL + 0.5);
    ctx.lineTo(PAD + BOARD_PX, PAD + i * CELL + 0.5);
    ctx.stroke();
  }
  ctx.lineWidth = 2;
  ctx.strokeRect(PAD, PAD, BOARD_PX, BOARD_PX);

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
  const { sprite: sp, label } = resolveSprite(kind, original, opts.promoted ?? kind !== original, opts.skin);
  if (!sp) {
    drawPiecePlaceholder(ctx, kind, team, cx, cy, size);
    return;
  }
  const raw = size / Math.max(sp.w, sp.h);
  const scale = sp.pixel && raw >= 1 ? Math.floor(raw) : raw;
  const w = sp.w * scale, h = sp.h * scale;
  ctx.save();
  ctx.imageSmoothingEnabled = !sp.pixel;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(Math.round(cx), Math.round(cy));
  if (sp.rotate) ctx.rotate(team === 0 ? Math.PI / 2 : -Math.PI / 2);
  // キャラクター画像は右（斜め手前）向きに描かれているので、右チームは左右反転して前方を向かせる
  if (!sp.pixel && team === 1) ctx.scale(-1, 1);
  const x0 = -w / 2, y0 = -h / 2;
  const sil = tinted(sp, TEAM_COLOR[team]);
  const o = sp.pixel ? Math.max(1, scale) : Math.max(1.5, size * 0.025);
  for (const [dx, dy] of [[-o, 0], [o, 0], [0, -o], [0, o], [-o, -o], [o, -o], [-o, o], [o, o]]) {
    ctx.drawImage(sil, x0 + dx, y0 + dy, w, h);
  }
  ctx.drawImage(sp.src, x0, y0, w, h);
  if (opts.tint) {
    ctx.globalAlpha *= opts.tint.alpha;
    ctx.drawImage(tinted(sp, opts.tint.color), x0, y0, w, h);
  }
  ctx.restore();
  if (label) drawPromoLabel(ctx, label, cx, cy + size * 0.36, size);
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
  shogi: '#f1d9a6', 'chess-black': '#3a3a40', 'chess-white': '#ecebe4', chaturanga: '#e3a965',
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
