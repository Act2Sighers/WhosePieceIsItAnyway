// graphics/ フォルダの画像素材の読み込みと、駒ごとに使う画像の決定。
//
// フォルダの構成（上の段が表示スタイル、下の段は用途）：
//   graphics/ui/        タイトルロゴなど、駒以外
//   graphics/typical/   原作準拠のドット絵
//   graphics/unique/    キャラクター画像（既定の表示スタイル）
//     pieces/  編成で置ける駒種／forms/ 成り・変身・状態変化／summons/ 召喚・設置／motions/ モーション差分
// 読み込みでは表示スタイルとファイル名だけを見て、用途のフォルダは区別しない
// （用途のフォルダは管理のためのもの。同じ表示スタイルの中でファイル名が重ならなければよい）。
// どのルールでどの画像を使うかはコード側で決める。画像が無いときの代用の順番は resolveSprite() を参照。
import { PIECES, type PieceId } from '../core/pieces';

export type PieceStyle = 'unique' | 'typical';

/** 駒の種類 → typical 画像のファイル名（拡張子なし） */
const TYPICAL: Partial<Record<PieceId, string>> = {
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
/** 駒の種類 → unique 画像（キャラクター）のファイル名 */
const UNIQUE: Partial<Record<PieceId, string>> = {
  FU: 'shogi_Hohei-Chan', KY: 'shogi_Kyosha-Chan', KE: 'shogi_Keima-Chan', GI: 'shogi_Ginsho-Chan',
  KI: 'shogi_Kinsho-Chan', OU: 'shogi_Gyokusho-Chan', HI: 'shogi_Hisha-Chan', KA: 'shogi_Kakugyo-Chan',
  CP: 'chaturanga_Padati-Chan', CA: 'chaturanga_Ashva-Chan', CG: 'chaturanga_Gaja-Chan',
  CR: 'chaturanga_Ratha-Chan', CM: 'chaturanga_Mantri-Chan', CK: 'chaturanga_Raja-Chan',
};
for (const [c, chara] of [['Black', 'Chrono'], ['White', 'Syrono']]) {
  for (const [b, name] of [['P', 'Pawn'], ['N', 'Knight'], ['R', 'Rook'], ['B', 'Bishop'], ['Q', 'Queen'], ['K', 'King']]) {
    TYPICAL[(c[0] + b) as PieceId] = `chess_${c}${name}`;
    UNIQUE[(c[0] + b) as PieceId] = `chess_${chara}${name}-Chan`;
  }
}

const urls = import.meta.glob('../../graphics/**/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
/** 'typical/ファイル名' 'unique/ファイル名' 'ui/ファイル名' → URL（拡張子なし。用途のフォルダは省く） */
const byKey = new Map<string, string>();
for (const [path, url] of Object.entries(urls)) {
  const m = path.match(/graphics\/(typical|unique|ui)\/(?:.*\/)?([^/]+)\.png$/);
  if (!m) continue;
  const key = `${m[1]}/${m[2]}`;
  if (byKey.has(key)) console.warn(`graphics: ${key} が複数あります（${path}）`);
  byKey.set(key, url);
}

export const TITLE_URL = byKey.get('ui/gameTitle');

/** 描画に使う画像 */
export interface Sprite {
  src: HTMLImageElement | HTMLCanvasElement;
  w: number;
  h: number;
  /** ドット絵（拡大時にぼかさない）か */
  pixel: boolean;
  /** 前方へ回転させるか（typical の将棋駒） */
  rotate: boolean;
}

const sprites = new Map<string, Sprite>();
const tints = new WeakMap<Sprite, Map<string, HTMLCanvasElement>>();

/** キャラクター画像は大きいので、読み込み時に表示に十分な大きさまで縮めておく */
const UNIQUE_PX = 192;

function shrink(img: HTMLImageElement, px: number): HTMLCanvasElement {
  let src: HTMLImageElement | HTMLCanvasElement = img;
  let w = img.naturalWidth, h = img.naturalHeight;
  // 半分ずつ縮めると線がつぶれにくい
  while (w / 2 >= px) {
    const c = document.createElement('canvas');
    c.width = Math.round(w / 2);
    c.height = Math.round(h / 2);
    const x = c.getContext('2d')!;
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, c.width, c.height);
    src = c; w = c.width; h = c.height;
  }
  if (src instanceof HTMLCanvasElement) return src;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d')!.drawImage(src, 0, 0);
  return c;
}

/** 全画像を読み込む（読めなかった画像は無いものとして代用処理に回す） */
export async function loadSprites(): Promise<void> {
  await Promise.all([...byKey.entries()].map(([key, url]) => new Promise<void>((resolve) => {
    if (key.startsWith('ui/')) return resolve();
    const img = new Image();
    img.onload = () => {
      const unique = !key.startsWith('typical/');
      const src = unique ? shrink(img, UNIQUE_PX) : img;
      sprites.set(key, {
        src, w: src.width, h: src.height,
        pixel: !unique,
        rotate: !unique && key.startsWith('typical/shogi_'),
      });
      resolve();
    };
    img.onerror = () => resolve();
    img.src = url;
  })));
}

// ---------------- 表示スタイル ----------------
const STYLE_KEY = 'wpiia.pieceStyle';
let style: PieceStyle = (() => {
  try { return localStorage.getItem(STYLE_KEY) === 'typical' ? 'typical' : 'unique'; } catch { return 'unique'; }
})();
export function pieceStyle(): PieceStyle { return style; }
export function setPieceStyle(s: PieceStyle) {
  style = s;
  try { localStorage.setItem(STYLE_KEY, s); } catch { /* 保存できなくても動作には影響しない */ }
}

/** 表示用の短い駒名（「黒の」「白の」を省く） */
export function shortName(kind: PieceId): string {
  return PIECES[kind].name.replace(/^(黒|白)の/, '');
}

function typicalSprite(kind: PieceId): Sprite | undefined {
  const f = TYPICAL[kind];
  return f ? sprites.get(`typical/${f}`) : undefined;
}

const moveKey = (k: PieceId) => {
  const d = PIECES[k];
  const s = (v: readonly (readonly [number, number])[]) => v.map((p) => p.join(',')).sort().join(' ');
  return `${s(d.steps)}|${s(d.slides)}|${s(d.extraAttacks)}`;
};

/** 成り駒と同じ動きをする、画像付きの成っていない同じ流派の駒（同じ色を優先） */
function sameMoveSprite(kind: PieceId): Sprite | undefined {
  const d = PIECES[kind], key = moveKey(kind);
  const cands = (Object.keys(PIECES) as PieceId[])
    .filter((k) => k !== kind && !PIECES[k].promoted && PIECES[k].family === d.family && moveKey(k) === key && typicalSprite(k))
    .sort((a, b) => score(b) - score(a));
  function score(k: PieceId) {
    return PIECES[k].color === d.color ? 1 : 0;
  }
  return cands.length ? typicalSprite(cands[0]) : undefined;
}

/**
 * typical 表示の画像。
 * ポーン・パダーティから成った駒は (prom) 版 → 無ければその駒の通常版。
 * 成り駒の画像が無ければ、同じ流派で同じ動きの駒の画像で代用する（と金 → 金将 など）。
 */
function typicalFor(kind: PieceId, promoted: boolean): Sprite | undefined {
  const f = TYPICAL[kind];
  if (promoted && f && PIECES[kind].family !== 'shogi') {
    const p = sprites.get(`typical/${f}(prom)`);
    if (p) return p;
  }
  // 代用は本来の成り駒（と金 → 金将 など）だけ。寵愛の変身先（ラージャダーナ・ナーガ）や召喚物（鷹・燕）は
  // 動きが同じでも別の駒の絵にせず、画像が無ければ駒名の札で描く
  return typicalSprite(kind) ?? (PIECES[kind].promoted ? sameMoveSprite(kind) : undefined);
}

export interface Resolved {
  sprite?: Sprite;
  /** 画像の下に添える成り先の名前（unique 表示で成ったとき） */
  label?: string;
}

/**
 * 駒の描画に使う画像を決める。
 *   unique : 元の駒のキャラクター画像。成っても画像は変えず、成り先の名前を添える。
 *            キャラクター画像が無い駒は typical で代用。
 *   typical: 上の typicalFor() の順で探す。
 *   どちらも無ければ sprite なし（色付きの矩形＋駒名で描く）。
 * @param original 成る前の駒の種類（成っていなければ kind と同じ）
 */
export function resolveSprite(
  kind: PieceId, original: PieceId = kind, promoted = kind !== original,
  skin?: { image: string; label: boolean },
): Resolved {
  if (style === 'unique' && skin) {
    // 能力で見た目が変わった駒（【憧れ】の歩兵ちゃん、聖骸、開拓地、カウレヤカ、爆発待ち）
    const r = sprites.get(`unique/${skin.image}`);
    // 【憧れ】ではチェスの駒にもなるので、黒・白を省かない名前を添える
    if (r) return { sprite: r, label: skin.label ? PIECES[kind].name : undefined };
  }
  if (style === 'unique') {
    const f = UNIQUE[original];
    const u = f ? sprites.get(`unique/${f}`) : undefined;
    if (u) return { sprite: u, label: kind !== original ? shortName(kind) : undefined };
  }
  return { sprite: typicalFor(kind, promoted) };
}

/** 画像の不透明部分を単色で塗ったシルエット（縁取り・被弾表現用） */
export function tinted(sp: Sprite, color: string): HTMLCanvasElement {
  let m = tints.get(sp);
  if (!m) tints.set(sp, (m = new Map()));
  let c = m.get(color);
  if (!c) {
    c = document.createElement('canvas');
    c.width = sp.w;
    c.height = sp.h;
    const x = c.getContext('2d')!;
    x.drawImage(sp.src, 0, 0);
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = color;
    x.fillRect(0, 0, c.width, c.height);
    m.set(color, c);
  }
  return c;
}

/** 対応表（調査・確認用） */
export const SPRITE_FILES = { TYPICAL, UNIQUE };
