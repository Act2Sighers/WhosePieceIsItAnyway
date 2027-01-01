// フィールドのオブジェクト（碁石・画像）の絵。ゲームのフィールドとストーリーエディターで共用する。
import type { StoryObject } from '../story/data';
import { drawCharacter } from './draw';
import { uniqueSprite } from './sprites';

/** 画像のオブジェクトの縁取りの色 */
const OBJECT_OUTLINE = '#3a3530';

/** 決まった種から同じ並びを返す乱数（碁石の置き方を毎回同じにする） */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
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

/** 積み上げられた碁石（マスの左上 x, y・一辺 s）。下の段から3・2・1個の山にする */
export function drawStones(ctx: CanvasRenderingContext2D, white: boolean, x: number, y: number, s: number, seed: number) {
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

/**
 * キャラクターなどの影（足もと）。unique 画像の台座は、どの画像も同じ位置（画像の横の中央、上から約94%の高さ）にあり、
 * 絵を一辺 s の 0.92 倍で描くと、台座の中心はマスの中心から s の約0.40倍下になる。影はその少し下に、台座の左右と下から少しはみ出す大きさで置く
 */
export function drawShadow(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, k = 1) {
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + s * 0.425, s * 0.31 * k, s * 0.07, 0, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * オブジェクト1つ（マスの左上 x, y・一辺 s）。透明なオブジェクト（none）は描かない。
 * 画像が見つからなければ、名前の頭文字を書いた丸で代用する
 */
/**
 * オブジェクトを描く。pose は画像のオブジェクトの姿勢：
 * scaleX 左右の向き（1 右向き・-1 左向き。途中はくるっと回る途中。無ければ o.facing）、lift 跳ねて浮いている高さ（影は地面に残る）
 */
export function drawObject(ctx: CanvasRenderingContext2D, o: StoryObject, x: number, y: number, s: number, seed: number, pose?: { scaleX?: number; lift?: number }) {
  if (o.kind === 'black' || o.kind === 'white') return drawStones(ctx, o.kind === 'white', x, y, s, seed);
  if (o.kind !== 'image') return;
  const cx = x + s / 2, cy = y + s / 2, lift = pose?.lift ?? 0;
  drawShadow(ctx, cx, cy, s, 1 - lift / s);
  const sp = o.image ? uniqueSprite(o.image) : undefined;
  if (sp) {
    drawCharacter(ctx, sp, cx, cy - lift, s * 0.92, pose?.scaleX ?? (o.facing === 'left' ? -1 : 1), OBJECT_OUTLINE);
    return;
  }
  ctx.fillStyle = '#7a6a9a';
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${Math.round(s * 0.3)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText((o.image ?? '?').slice(0, 1), cx, cy + 1);
}
