import { BOARD_SIZE, PIECES, type PieceId } from '../core/pieces';
import type { Team } from '../core/types';

export const CELL = 68;
export const PAD = 22;
export const BOARD_PX = CELL * BOARD_SIZE;
export const CANVAS_PX = BOARD_PX + PAD * 2;

export const TEAM_COLOR = ['#2f6fd6', '#d64545'] as const;
export const TEAM_TINT = ['rgba(47,111,214,0.16)', 'rgba(214,69,69,0.16)'] as const;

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

  // 成り区域の目印（将棋3列 / チェス1列）
  ctx.save();
  ctx.setLineDash([4, 5]);
  ctx.lineWidth = 1.5;
  for (const [x, col] of [[3, TEAM_COLOR[1]], [6, TEAM_COLOR[0]]] as const) {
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

/**
 * 駒を1つ描く。
 * 将棋駒は前方を向いた五角形、チェス駒は台座の円＋記号。所属チームは縁の色で示す。
 */
export function drawPiece(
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

export function hpColor(ratio: number): string {
  if (ratio > 0.6) return '#4cc26a';
  if (ratio > 0.3) return '#e2b93b';
  return '#e0503f';
}
