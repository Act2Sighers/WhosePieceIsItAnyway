// graphics/ フォルダのドット絵素材の読み込みと、色付きシルエットの生成。
import { PIECES, type PieceId } from '../core/pieces';

/** 駒の種類 → 画像ファイル名（拡張子なし） */
const FILES: Partial<Record<PieceId, string>> = {
  FU: 'shogi_Pawn', TO: 'shogi_PromotedPawn(prom)',
  KY: 'shogi_Lance', NY: 'shogi_PromotedLance(prom)',
  KE: 'shogi_Knight', NK: 'shogi_PromotedKnight(prom)',
  GI: 'shogi_Silver', NG: 'shogi_PromotedSilver(prom)',
  KI: 'shogi_Gold', OU: 'shogi_King',
  HI: 'shogi_Rook', RY: 'shogi_Dragon(prom)',
  KA: 'shogi_Bishop', UM: 'shogi_Horse(prom)',
  CP: 'chaturanga_Padati', CA: 'chaturanga_Ashva', CG: 'chaturanga_Gaja',
  CR: 'chaturanga_Ratha', CM: 'chaturanga_Mantri', CK: 'chaturanga_Raja',
};
for (const c of ['Black', 'White']) {
  for (const [b, name] of [['P', 'Pawn'], ['N', 'Knight'], ['R', 'Rook'], ['B', 'Bishop'], ['Q', 'Queen'], ['K', 'King']]) {
    FILES[(c[0] + b) as PieceId] = `chess_${c}${name}`;
  }
}

const urls = import.meta.glob('../../graphics/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const byName = new Map<string, string>();
for (const [path, url] of Object.entries(urls)) byName.set(path.replace(/^.*\//, '').replace(/\.png$/, ''), url);

export const TITLE_URL = byName.get('gameTitle');

const images = new Map<string, HTMLImageElement>();
const tints = new Map<string, HTMLCanvasElement>();

/** 全画像を読み込む（失敗した画像は従来の図形描画で代用） */
export async function loadSprites(): Promise<void> {
  await Promise.all([...byName.entries()].map(([name, url]) => new Promise<void>((resolve) => {
    const img = new Image();
    img.onload = () => { images.set(name, img); resolve(); };
    img.onerror = () => resolve();
    img.src = url;
  })));
}

/**
 * 駒の画像。ポーン・パダーティから成った駒は (prom) 版があればそれを使う。
 */
export function spriteFor(kind: PieceId, promotedFromPawn = false): HTMLImageElement | undefined {
  const base = FILES[kind];
  if (!base) return undefined;
  if (promotedFromPawn && PIECES[kind].family !== 'shogi') {
    const p = images.get(`${base}(prom)`);
    if (p) return p;
  }
  return images.get(base);
}

/** 画像の不透明部分を単色で塗ったシルエット（縁取り・被弾表現用） */
export function tinted(img: HTMLImageElement, color: string): HTMLCanvasElement {
  const key = `${img.src}|${color}`;
  let c = tints.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const x = c.getContext('2d')!;
    x.drawImage(img, 0, 0);
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = color;
    x.fillRect(0, 0, c.width, c.height);
    tints.set(key, c);
  }
  return c;
}
