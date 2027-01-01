// イベント中の画面：黒帯・立ち絵・テキストボックス（発言者名の札）を、フィールドの上に重ねて描く。
// 重なり順：盤面・オブジェクト → 暗転 → 黒帯 → 立ち絵 → テキストボックス。
import { BOUNCE_T, SWAP_T, tweenValue, type EventStage, type Portrait } from '../story/eventRunner';
import { DEFAULT_FONT, fontFamily, layoutText, type TextLayout, type TextToken } from '../story/text';
import { BOARD_PX, CANVAS_PX, CELL, PAD } from './draw';
import { roundRect } from './fieldArt';
import { portraitImage } from './sprites';


/** テキストボックス：盤面の下端から2.5マスの高さ、盤面の幅いっぱい（少し内側） */
const BOX_H = CELL * 2.5;
const BOX_X = PAD + 6;
const BOX_W = BOARD_PX - 12;
const BOX_Y = PAD + BOARD_PX - BOX_H - 6;
const BOX_PAD_X = 22;
const BOX_PAD_Y = 14;
/** 3行で丁度埋まる文字の大きさ */
const LINE_GAP = 1.38;
const BASE_PX = Math.floor((BOX_H - BOX_PAD_Y * 2) / 3 / LINE_GAP);
const TEXT_W = BOX_W - BOX_PAD_X * 2;
const TEXT_COLOR = '#f6f1e4';
/** 黒帯の太さ */
const BAR_H = PAD + CELL * 0.32;
/** 立ち絵の高さ（盤面の高さの8割）と、5つの位置の中心（盤面の幅に対する割合） */
const PORTRAIT_H = BOARD_PX * 0.8;
const PORTRAIT_X = [0.13, 0.31, 0.5, 0.69, 0.87];

let measureCtx: CanvasRenderingContext2D | null = null;

/** テキストをテキストボックスの欄に並べる */
export function layoutEventText(tokens: TextToken[]): TextLayout {
  measureCtx ??= document.createElement('canvas').getContext('2d')!;
  return layoutText(measureCtx, tokens, TEXT_W, BASE_PX, LINE_GAP);
}

/** テキストが3行（テキストボックスの欄）に収まらないか */
export function textOverflows(l: TextLayout): boolean {
  return l.glyphs.some((g) => g.y + g.px * 0.3 > BOX_H - BOX_PAD_Y * 2 + 2);
}

/** テキストボックスの見本を描く（エディター用。ctx の原点にテキストボックスの左上から 50px 上が来る） */
export function drawTextPreview(ctx: CanvasRenderingContext2D, s: EventStage, now: number) {
  ctx.save();
  ctx.translate(-BOX_X, -(BOX_Y - 50));
  drawTextBox(ctx, s, now);
  ctx.restore();
}
export const PREVIEW_W = BOX_W;
export const PREVIEW_H = BOX_H + 56;

function posX(x: number): number {
  const i = Math.max(0, Math.min(4, x));
  const lo = Math.floor(i), hi = Math.min(4, lo + 1), f = i - lo;
  return PAD + BOARD_PX * (PORTRAIT_X[lo] * (1 - f) + PORTRAIT_X[hi] * f);
}

function drawPortrait(ctx: CanvasRenderingContext2D, p: Portrait, now: number) {
  const dpr = window.devicePixelRatio || 1;
  const scale = ctx.getTransform().d || dpr;
  const alpha = tweenValue(p.alpha, now);
  if (alpha <= 0.001) return;
  const sx = tweenValue(p.sx, now);
  const dim = tweenValue(p.dim, now);
  const cx = posX(tweenValue(p.x, now));
  let lift = 0;
  if (p.bounce >= 0) {
    const t = (now - p.bounce) / BOUNCE_T;
    if (t >= 0 && t < 1) lift = Math.sin(Math.PI * t) * PORTRAIT_H * 0.035;
  }
  const bottom = PAD + BOARD_PX - lift;
  const layer = (image: string, a: number) => {
    const pi = portraitImage(image, PORTRAIT_H * scale);
    if (!pi) return;
    const h = PORTRAIT_H, w = pi.img.width * (h / pi.img.height);
    ctx.save();
    ctx.globalAlpha = alpha * a;
    ctx.translate(cx, bottom);
    ctx.scale(Math.sign(sx || 1) * Math.max(0.02, Math.abs(sx)), 1);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(pi.img, -w / 2, -h, w, h);
    if (dim > 0.001) {
      ctx.globalAlpha = alpha * a * dim * 0.5;
      ctx.drawImage(pi.dark, -w / 2, -h, w, h);
    }
    ctx.restore();
  };
  if (p.prev) {
    const t = (now - p.prev.start) / SWAP_T;
    if (t >= 1) p.prev = null;
    else {
      layer(p.prev.image, 1 - t);
      layer(p.image, t);
      return;
    }
  }
  layer(p.image, 1);
}

export function drawEventLayer(ctx: CanvasRenderingContext2D, s: EventStage, now: number) {
  // 暗転（フィールドだけを暗くする。立ち絵とテキストボックスはこの上に出る）
  const dark = tweenValue(s.dark, now);
  if (dark > 0.001) {
    ctx.save();
    ctx.fillStyle = `rgba(0,0,0,${Math.min(1, dark)})`;
    ctx.fillRect(0, 0, CANVAS_PX, CANVAS_PX);
    ctx.restore();
  }
  // 黒帯（盤面の表示の上端と下端）
  const b = tweenValue(s.bars, now);
  if (b > 0.001) {
    ctx.save();
    ctx.globalAlpha = b;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, CANVAS_PX, BAR_H);
    ctx.fillRect(0, CANVAS_PX - BAR_H, CANVAS_PX, BAR_H);
    ctx.restore();
  }
  // 立ち絵（z が小さいものから。同じなら先に出たものから）
  const list = [...s.portraits.values()].sort((a, c) => a.z - c.z || a.order - c.order);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, CANVAS_PX, CANVAS_PX);
  ctx.clip();
  for (const p of list) drawPortrait(ctx, p, now);
  ctx.restore();
  if (s.box) drawTextBox(ctx, s, now);
}

function drawTextBox(ctx: CanvasRenderingContext2D, s: EventStage, now: number) {
  ctx.save();
  ctx.fillStyle = 'rgba(14,16,22,0.86)';
  roundRect(ctx, BOX_X, BOX_Y, BOX_W, BOX_H, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,231,176,0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();
  const t = s.text;
  if (t?.speaker) {
    ctx.font = `bold 24px ${DEFAULT_FONT}`;
    const w = Math.max(96, ctx.measureText(t.speaker).width + 32), h = 38;
    const x = BOX_X + 14, y = BOX_Y - h + 6;
    ctx.fillStyle = 'rgba(42,34,20,0.95)';
    roundRect(ctx, x, y, w, h, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,211,77,0.8)';
    ctx.stroke();
    ctx.fillStyle = '#ffe7b0';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(t.speaker, x + w / 2, y + h / 2 + 1);
  }
  if (t) {
    const elapsed = t.skipped ? Infinity : (now - t.start) * 1000;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const ox = BOX_X + BOX_PAD_X, oy = BOX_Y + BOX_PAD_Y;
    ctx.beginPath();
    ctx.rect(BOX_X, BOX_Y, BOX_W, BOX_H);
    ctx.clip();
    for (const g of t.layout.glyphs) {
      if (g.t > elapsed) break;
      const st = g.style;
      ctx.font = `${g.px}px ${st.font ? fontFamily(st.font) : DEFAULT_FONT}`;
      ctx.fillStyle = st.color || TEXT_COLOR;
      ctx.globalAlpha = st.alpha ? 0.5 : 1;
      let dx = 0, dy = 0;
      if (st.shake) {
        dx = Math.sin(now * 11.5 + g.i * 1.7) * g.px * 0.025;
        dy = Math.cos(now * 9.5 + g.i * 2.3) * g.px * 0.03;
      }
      ctx.fillText(g.ch, ox + g.x + dx, oy + g.y + dy);
    }
    ctx.globalAlpha = 1;
    // 出し終えたら、押されるのを待つ印
    if (s.textDone(now)) {
      const a = 0.55 + 0.45 * Math.sin(now * 6);
      ctx.fillStyle = `rgba(255,231,176,${a})`;
      const x = BOX_X + BOX_W - 26, y = BOX_Y + BOX_H - 22 + Math.sin(now * 6) * 2;
      ctx.beginPath();
      ctx.moveTo(x - 8, y - 5);
      ctx.lineTo(x + 8, y - 5);
      ctx.lineTo(x, y + 6);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}
