import { BOARD_SIZE, PIECES, type PieceId } from '../core/pieces';
import type { Team } from '../core/types';
import { spriteFor, tinted } from './sprites';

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
  /** ポーンから成った駒か（(prom) 画像を使う） */
  promoted?: boolean;
  /** シルエットに重ねる色（被弾フラッシュなど） */
  tint?: { color: string; alpha: number };
}

/**
 * 駒を1つ描く。画像素材があればそれを使い、所属チームは縁取りの色で示す。
 * 将棋駒の画像は前方（左チームは右、右チームは左）へ回転させる。
 */
export function drawPiece(
  ctx: CanvasRenderingContext2D, kind: PieceId, team: Team,
  cx: number, cy: number, size: number, opts: PieceDrawOpts = {},
) {
  const img = spriteFor(kind, opts.promoted);
  if (!img) {
    drawPieceVector(ctx, kind, team, cx, cy, size);
    return;
  }
  const raw = size / img.naturalWidth;
  const scale = raw >= 1 ? Math.floor(raw) : raw;
  const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.translate(Math.round(cx), Math.round(cy));
  if (PIECES[kind].family === 'shogi') ctx.rotate(team === 0 ? Math.PI / 2 : -Math.PI / 2);
  const x0 = -w / 2, y0 = -h / 2;
  const sil = tinted(img, TEAM_COLOR[team]);
  const o = Math.max(1, scale);
  for (const [dx, dy] of [[-o, 0], [o, 0], [0, -o], [0, o], [-o, -o], [o, -o], [-o, o], [o, o]]) {
    ctx.drawImage(sil, x0 + dx, y0 + dy, w, h);
  }
  ctx.drawImage(img, x0, y0, w, h);
  if (opts.tint) {
    ctx.globalAlpha *= opts.tint.alpha;
    ctx.drawImage(tinted(img, opts.tint.color), x0, y0, w, h);
  }
  ctx.restore();
}

/** 画像が無い場合の図形による描画 */
function drawPieceVector(
  ctx: CanvasRenderingContext2D, kind: PieceId, team: Team,
  cx: number, cy: number, size: number,
) {
  const def = PIECES[kind];
  const fwd = team === 0 ? 1 : -1;
  const s = size;
  ctx.save();
  ctx.translate(cx, cy);

  if (def.family === 'shogi') {
    ctx.beginPath();
    const p: [number, number][] = [[0.47, 0], [0.18, -0.36], [-0.4, -0.4], [-0.4, 0.4], [0.18, 0.36]];
    p.forEach(([fx, sy], i) => (i ? ctx.lineTo(fx * s * fwd, sy * s) : ctx.moveTo(fx * s * fwd, sy * s)));
    ctx.closePath();
    ctx.fillStyle = '#f4dcaa';
    ctx.fill();
    ctx.lineWidth = Math.max(2, s * 0.05);
    ctx.strokeStyle = TEAM_COLOR[team];
    ctx.stroke();
    ctx.fillStyle = def.promoted ? '#c0261c' : '#1b1b1b';
    ctx.font = `bold ${Math.round(s * 0.44)}px 'Hiragino Mincho ProN', 'Yu Mincho', 'Noto Serif JP', serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(def.glyph, -s * 0.03 * fwd, s * 0.02);
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.4, 0, Math.PI * 2);
    ctx.fillStyle = def.color === 'white' ? '#7d7a72' : '#efe6cf';
    ctx.fill();
    ctx.lineWidth = Math.max(2, s * 0.05);
    ctx.strokeStyle = TEAM_COLOR[team];
    ctx.stroke();
    // 前方の目印
    ctx.beginPath();
    ctx.moveTo(s * 0.5 * fwd, 0);
    ctx.lineTo(s * 0.38 * fwd, -s * 0.09);
    ctx.lineTo(s * 0.38 * fwd, s * 0.09);
    ctx.closePath();
    ctx.fillStyle = TEAM_COLOR[team];
    ctx.fill();

    ctx.font = `${Math.round(s * 0.52)}px 'Segoe UI Symbol', 'DejaVu Sans', 'Noto Sans Symbols2', serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const g = def.glyph + '︎';
    ctx.lineWidth = Math.max(1.5, s * 0.035);
    ctx.strokeStyle = def.color === 'white' ? '#111' : '#f7f2e2';
    ctx.strokeText(g, 0, s * 0.03);
    ctx.fillStyle = def.color === 'white' ? '#fbfbf7' : '#141414';
    ctx.fillText(g, 0, s * 0.03);
  }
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
