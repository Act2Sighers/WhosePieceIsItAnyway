// イベントのテキスト：特殊指示（@ の後に半角1文字）を読み、テキストボックスの中に並べる。
//   @r 改行／@w[ミリ秒] 待つ／@s[ミリ秒] 1文字あたりの表示の速さ（! で既定）／@v[割合] 文字の大きさ（既定を100。! で既定）／
//   @c[色] 文字色（#ff0000 など。! で既定）／@f[フォント名] フォント（! で既定）／@a[1/0] 半透明／@~[1/0] 揺らす／
//   @! 速さ・大きさなどを全部既定に戻す／@@ 「@」そのもの
// 書き方が崩れている指示は、そのまま文字として出す。

export interface TextStyle {
  /** 1文字あたりのミリ秒（0 なら一度に） */
  speed: number;
  /** 大きさ（既定を100とした割合） */
  size: number;
  /** 色（空なら既定） */
  color: string;
  /** フォント名（空なら既定） */
  font: string;
  alpha: boolean;
  shake: boolean;
}

/** 既定の表示の速さ（1文字あたりのミリ秒） */
export const DEFAULT_SPEED = 40;
export const DEFAULT_STYLE: TextStyle = { speed: DEFAULT_SPEED, size: 100, color: '', font: '', alpha: false, shake: false };

export type TextToken =
  | { kind: 'char'; ch: string; style: TextStyle }
  | { kind: 'br' }
  | { kind: 'wait'; ms: number };

/** よく使う名前で書けるフォント */
const FONT_ALIAS: Record<string, string> = {
  明朝: '"Hiragino Mincho ProN", "Yu Mincho", "YuMincho", "Noto Serif JP", serif',
  ゴシック: '"Hiragino Sans", "Yu Gothic", "Noto Sans JP", sans-serif',
  丸ゴシック: '"Hiragino Maru Gothic ProN", "Rounded Mplus 1c", "M PLUS Rounded 1c", sans-serif',
  等幅: 'ui-monospace, "Menlo", "Consolas", monospace',
};
export const DEFAULT_FONT = 'system-ui, "Hiragino Sans", "Yu Gothic", sans-serif';

export function fontFamily(name: string): string {
  if (!name) return DEFAULT_FONT;
  return FONT_ALIAS[name] ?? `"${name.replace(/"/g, '')}", ${DEFAULT_FONT}`;
}

/** テキストを読む */
export function parseText(src: string): TextToken[] {
  const out: TextToken[] = [];
  let st: TextStyle = { ...DEFAULT_STYLE };
  const chars = [...src];
  const literal = (s: string) => { for (const ch of s) out.push({ kind: 'char', ch, style: st }); };
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '\n') { out.push({ kind: 'br' }); continue; }
    if (ch === '\r') continue;
    if (ch !== '@' || i + 1 >= chars.length) { out.push({ kind: 'char', ch, style: st }); continue; }
    const c = chars[i + 1];
    if (c === '@') { literal('@'); i++; continue; }
    if (c === 'r') { out.push({ kind: 'br' }); i++; continue; }
    if (c === '!') { st = { ...DEFAULT_STYLE }; i++; continue; }
    if (!'wsvcfa~'.includes(c)) { literal('@'); continue; }
    // 角括弧の引数
    if (chars[i + 2] !== '[') { literal('@'); continue; }
    const end = chars.indexOf(']', i + 3);
    if (end < 0) { literal('@'); continue; }
    const arg = chars.slice(i + 3, end).join('').trim();
    const n = Number(arg);
    const reset = arg === '!';
    let ok = true;
    switch (c) {
      case 'w': if (Number.isFinite(n) && n >= 0) out.push({ kind: 'wait', ms: n }); else ok = false; break;
      case 's': if (reset) st = { ...st, speed: DEFAULT_SPEED }; else if (Number.isFinite(n) && n >= 0) st = { ...st, speed: n }; else ok = false; break;
      case 'v': if (reset) st = { ...st, size: 100 }; else if (Number.isFinite(n) && n > 0) st = { ...st, size: n }; else ok = false; break;
      case 'c': if (reset) st = { ...st, color: '' }; else if (arg) st = { ...st, color: arg }; else ok = false; break;
      case 'f': if (reset) st = { ...st, font: '' }; else if (arg) st = { ...st, font: arg }; else ok = false; break;
      case 'a': if (arg === '1' || arg === '0') st = { ...st, alpha: arg === '1' }; else ok = false; break;
      case '~': if (arg === '1' || arg === '0') st = { ...st, shake: arg === '1' }; else ok = false; break;
    }
    if (!ok) { literal('@'); continue; }
    i = end;
  }
  return out;
}

export interface Glyph {
  ch: string;
  /** 文字の左端・ベースライン（テキストの欄の左上から） */
  x: number;
  y: number;
  /** 文字の大きさ（px） */
  px: number;
  style: TextStyle;
  /** 表示し始めてから、この文字が出るまでのミリ秒 */
  t: number;
  /** 揺らし方をずらす番号 */
  i: number;
}

export interface TextLayout {
  glyphs: Glyph[];
  /** すべて出し終わるまでのミリ秒 */
  total: number;
}

/**
 * テキストを幅 width の欄に並べる（はみ出す文字は次の行へ送る）。
 * basePx は既定の文字の大きさ、lineGap は行の高さの文字の大きさに対する倍率
 */
export function layoutText(ctx: CanvasRenderingContext2D, tokens: TextToken[], width: number, basePx: number, lineGap = 1.38): TextLayout {
  type Line = { glyphs: Glyph[]; max: number };
  const lines: Line[] = [{ glyphs: [], max: 0 }];
  let x = 0, t = 0, idx = 0;
  const glyphs: Glyph[] = [];
  ctx.save();
  for (const tk of tokens) {
    if (tk.kind === 'br') { lines.push({ glyphs: [], max: 0 }); x = 0; continue; }
    if (tk.kind === 'wait') { t += tk.ms; continue; }
    const px = Math.max(4, basePx * tk.style.size / 100);
    ctx.font = `${px}px ${fontFamily(tk.style.font)}`;
    const w = ctx.measureText(tk.ch).width;
    let line = lines[lines.length - 1];
    if (x + w > width && line.glyphs.length) {
      line = { glyphs: [], max: 0 };
      lines.push(line);
      x = 0;
    }
    const g: Glyph = { ch: tk.ch, x, y: 0, px, style: tk.style, t, i: idx++ };
    t += tk.style.speed;
    x += w;
    line.glyphs.push(g);
    line.max = Math.max(line.max, px);
    glyphs.push(g);
  }
  ctx.restore();
  // 行の高さ：その行で一番大きい文字に合わせる（空の行は既定の大きさ）
  let y = 0;
  for (const l of lines) {
    const h = Math.max(l.max, basePx) * lineGap;
    const base = y + h / 2 + Math.max(l.max, basePx) * 0.36;
    for (const g of l.glyphs) g.y = base;
    y += h;
  }
  return { glyphs, total: t };
}
