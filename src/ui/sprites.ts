// graphics/ フォルダの画像素材の読み込みと、駒ごとに使う画像の決定。
//
// フォルダの構成（上の段が表示スタイル、下の段は用途）：
//   graphics/ui/        タイトルロゴなど、駒以外
//   graphics/typical/   原作準拠のドット絵
//   graphics/unique/    キャラクター画像（既定の表示スタイル）
//     pieces/  編成で置ける駒種／forms/ 成り・変身・状態変化／summons/ 召喚・設置／motions/ モーション差分／
//     outsiders/ フィールドにだけ出て、戦闘の盤面には出ない駒の見た目（ファイル名は outsider_〇〇。outsider は仮の流派名）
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
  AC: 'trump_Ace(Count1)', JK: 'trump_Joker', TH: 'trump_Thirteen', TW: 'trump_Twelve', EL: 'trump_Eleven',
  RS: 'trump_RedSuits(Heart)', BS: 'trump_BlackSuits(Spade)', NU: 'trump_Numbers(Count2)',
  MS: 'mahjong_Sparrow', MN: 'mahjong_NineCraks', MJ: 'mahjong_Jianpai(Green)',
  MW: 'mahjong_Winds(East)', MF: 'mahjong_Flowers(Spring)', MD: 'mahjong_Dots_1', MR: 'mahjong_RedFive(Dots)',
  FS: 'hanafuda_Sakazuki', FC: 'hanafuda_Curtain', FM: 'hanafuda_FullMoon',
  FB: 'hanafuda_Boar', FD: 'hanafuda_Deer', FL: 'hanafuda_Butterfly', FJ: 'hanafuda_Junk',
  FA: 'hanafuda_RedRibbon(prom)', FO: 'hanafuda_BlueRibbon(prom)',
};
/**
 * typical で見た目を複数持つ駒（パターン番号 look → ファイル名）。
 * 編成で look が決まっていればそれ、無ければ駒ごとにランダム（uid から選ぶ）。図鑑やパレットでは TYPICAL の代表の絵。
 * 番号の並びはプリセット（src/core/formations.ts）が使うので、順番を変えるときはそちらも合わせる。
 * 成り・変身で駒の種類が変わった後は編成の look を使わない（成り先は uid からランダム）
 */
const TYPICAL_LOOKS: Partial<Record<PieceId, string[]>> = {
  // 0 ハート・スペード／1 ダイヤ・クローバー
  RS: ['trump_RedSuits(Heart)', 'trump_RedSuits(Diamond)'],
  BS: ['trump_BlackSuits(Spade)', 'trump_BlackSuits(Club)'],
  // 0 白／1 發／2 中
  MJ: ['mahjong_Jianpai(White)', 'mahjong_Jianpai(Green)', 'mahjong_Jianpai(Red)'],
  // 0 東／1 南／2 西／3 北
  MW: ['mahjong_Winds(East)', 'mahjong_Winds(South)', 'mahjong_Winds(West)', 'mahjong_Winds(North)'],
  // 0 春／1 夏／2 秋／3 冬
  MF: ['mahjong_Flowers(Spring)', 'mahjong_Flowers(Summer)', 'mahjong_Flowers(Autumn)', 'mahjong_Flowers(Winter)'],
  // 0〜8 → 一筒〜九筒（番号に意味は無い差分だが、プリセットでは見栄えのため順に並べる）
  MD: Array.from({ length: 9 }, (_, i) => `mahjong_Dots_${i + 1}`),
  // 赤牌：筒子・索子・萬子の絵から等確率（編成では置けないので、いつも uid から選ぶ）
  MR: ['mahjong_RedFive(Dots)', 'mahjong_RedFive(Bams)', 'mahjong_RedFive(Craks)'],
};
/**
 * typical で持ち数ごとに絵が変わる駒（持ち数 → ファイル名）。
 * この絵を使うときは、絵に持ち数が描かれているので駒の右上の持ち数の札は出さない（unique など、絵が無いときは出す）
 */
const TYPICAL_COUNTS: Partial<Record<PieceId, (count: number) => string>> = {
  AC: (n) => `trump_Ace(Count${n})`,
  NU: (n) => `trump_Numbers(Count${n})`,
};
/** 見た目のパターンの数（無ければ 0） */
export function lookCount(kind: PieceId): number {
  return TYPICAL_LOOKS[kind]?.length ?? 0;
}
/** 駒の種類 → unique 画像（キャラクター）のファイル名 */
const UNIQUE: Partial<Record<PieceId, string>> = {
  FU: 'shogi_Hohei-Chan', KY: 'shogi_Kyosha-Chan', KE: 'shogi_Keima-Chan', GI: 'shogi_Ginsho-Chan',
  KI: 'shogi_Kinsho-Chan', OU: 'shogi_Gyokusho-Chan', HI: 'shogi_Hisha-Chan', KA: 'shogi_Kakugyo-Chan',
  CP: 'chaturanga_Padati-Chan', CA: 'chaturanga_Ashva-Chan', CG: 'chaturanga_Gaja-Chan',
  CR: 'chaturanga_Ratha-Chan', CM: 'chaturanga_Mantri-Chan', CK: 'chaturanga_Raja-Chan',
  // トランプ・麻雀・花札は柄違いの絵が無く、各駒種1枚（持ち数・翻・月は駒の右上の札で示す）
  NU: 'trump_Numbers-Chan', RS: 'trump_RedSueto-Chan', BS: 'trump_BlackSueto-Chan', EL: 'trump_Eleven-Chan',
  TW: 'trump_Twelve-Chan', TH: 'trump_Thirteen-Chan', JK: 'trump_Joker-Chan', AC: 'trump_Ace-Chan',
  MD: 'mahjong_Pinz-Chan', MJ: 'mahjong_Sangenpai-Chan', MF: 'mahjong_Hanahai-Chan', MW: 'mahjong_Kazehai-Chan',
  MN: 'mahjong_Queman-Chan', MS: 'mahjong_Iysaw-Chan',
  FJ: 'hanafuda_Sufuda-Chan', FB: 'hanafuda_Inoshishi-Chan', FD: 'hanafuda_Shika-Chan', FL: 'hanafuda_Chou-Chan',
  FC: 'hanafuda_SakuraniMaku-Chan', FM: 'hanafuda_SusukiniTsuki-Chan', FS: 'hanafuda_KikuniSakazuki-Chan',
};
/**
 * 成り先・召喚物などの unique 画像（駒の種類 → ファイル名）。
 * 末尾に _1, _2 … と番号の付いたファイルがあれば、それらを同じ用途の別パターンとして扱う（例：shogi_Fruit_1, shogi_Fruit_2）。
 *
 * ファイル名の決まり：
 *   _1, _2 …     … どれを使っても同じ意味の別パターン。等確率で選ぶ（番号に意味は無い）
 *   (名前)       … 意味のある差分。どれを使うかはコードが状況で決める
 *                  （(prom) 成り、(Heart) スート、(Count5) 持ち数、(Normal) 裏面 など）
 */
const UNIQUE_EXTRA: Partial<Record<PieceId, string>> = {
  TO: 'shogi_Hohei-Chan_PromotedPawn', NY: 'shogi_Kyosha-Chan_PromotedLance',
  NK: 'shogi_Keima-Chan_PromotedKnight', NG: 'shogi_Ginsho-Chan_PromotedSilver',
  SE: 'shogi_Kyosha-Chan_SeaGhost', HS: 'shogi_Keima-Chan_HillSpirit',
  FR: 'shogi_Fruit',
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
  /** 前方へ90度傾けるか（typical の将棋・トランプ・麻雀・花札。「駒を傾ける」が外れていれば傾けない） */
  rotate: boolean;
}

const sprites = new Map<string, Sprite>();
/** unique 画像の元の大きさのもの（立ち絵用） */
const fullImages = new Map<string, HTMLImageElement>();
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
      if (unique) fullImages.set(key.slice(7), img);
      const src = unique ? shrink(img, UNIQUE_PX) : img;
      sprites.set(key, {
        src, w: src.width, h: src.height,
        pixel: !unique,
        rotate: !unique && /^typical\/(shogi|trump|mahjong|hanafuda)_/.test(key),
      });
      resolve();
    };
    img.onerror = () => resolve();
    img.src = url;
  })));
  // 番号付きの別パターンをまとめる（'unique/shogi_Fruit' → [_1, _2]）
  const groups = new Map<string, [number, Sprite][]>();
  for (const [key, sp] of sprites) {
    const m = key.match(/^(.*)_(\d+)$/);
    if (!m) continue;
    if (!groups.has(m[1])) groups.set(m[1], []);
    groups.get(m[1])!.push([+m[2], sp]);
  }
  for (const [base, list] of groups) variants.set(base, list.sort((a, b) => a[0] - b[0]).map((x) => x[1]));
}

const variants = new Map<string, Sprite[]>();

/** 整数をかき混ぜる（同じ値なら同じ結果。番号の並びに偏りが出ないようにする） */
function mix(n: number): number {
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return (n ^ (n >>> 16)) >>> 0;
}

/**
 * 画像を名前で探す。番号付きの別パターンがあれば variant で1つ選ぶ
 * （同じ駒は戦闘中ずっと同じ絵。variant が無ければ1番）。
 */
function spriteNamed(key: string, variant?: number): Sprite | undefined {
  const sp = sprites.get(key);
  if (sp) return sp;
  const list = variants.get(key);
  if (!list) return undefined;
  return list[variant === undefined ? 0 : mix(variant) % list.length];
}

// ---------------- 表示スタイル ----------------
const STYLE_KEY = 'wpiia.pieceStyle';
let style: PieceStyle = (() => {
  try { return localStorage.getItem(STYLE_KEY) === 'typical' ? 'typical' : 'unique'; } catch { return 'unique'; }
})();
/** 一時的に表示スタイルを固定する（ストーリーモードはキャラクター表示で描く）。null で元に戻す */
let styleOverride: PieceStyle | null = null;
export function pieceStyle(): PieceStyle { return styleOverride ?? style; }
export function setStyleOverride(s: PieceStyle | null) { styleOverride = s; }
export function setPieceStyle(s: PieceStyle) {
  style = s;
  try { localStorage.setItem(STYLE_KEY, s); } catch { /* 保存できなくても動作には影響しない */ }
}

// ---------------- 駒を傾けるか ----------------
// 将棋・トランプ・麻雀・花札の typical 画像を、チームの前方へ90度傾けて描くか（チェス・チャトランガ・unique は元から傾けない）
const TILT_KEY = 'wpiia.tilt';
let tilt = (() => {
  try { return localStorage.getItem(TILT_KEY) !== '0'; } catch { return true; }
})();
export function tiltPieces(): boolean { return tilt; }
export function setTiltPieces(on: boolean) {
  tilt = on;
  try { localStorage.setItem(TILT_KEY, on ? '1' : '0'); } catch { /* 保存できなくても動作には影響しない */ }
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
function typicalFor(kind: PieceId, promoted: boolean, variant?: number, look?: number): Sprite | undefined {
  const looks = TYPICAL_LOOKS[kind];
  if (looks && (look !== undefined || variant !== undefined)) {
    const i = look !== undefined ? look : mix(variant!) % looks.length;
    const sp = sprites.get(`typical/${looks[((i % looks.length) + looks.length) % looks.length]}`);
    if (sp) return sp;
  }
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
  /** 持ち数の描かれた絵か（そのときは持ち数の札を出さない） */
  counted?: boolean;
}

/** 持ち数ごとの typical の絵（count が無ければ持ち数の初期値の絵） */
function countSprite(kind: PieceId, count?: number): Sprite | undefined {
  const f = TYPICAL_COUNTS[kind];
  const n = count ?? PIECES[kind].countStart;
  return f && n !== undefined ? sprites.get(`typical/${f(n)}`) : undefined;
}

/**
 * 駒の描画に使う画像を決める。
 *   unique : 能力による見た目の差し替え → 成り先・召喚物の専用の絵（UNIQUE_EXTRA）→
 *            元の駒のキャラクター画像（成っていれば成り先の名前を添える）→ typical で代用。
 *   typical: 上の typicalFor() の順で探す。
 *   どちらも無ければ sprite なし（色付きの矩形＋駒名で描く）。
 * @param original 成る前の駒の種類（成っていなければ kind と同じ）
 */
export function resolveSprite(
  kind: PieceId, original: PieceId = kind, promoted = kind !== original,
  skin?: { image: string; label: boolean; name?: string }, variant?: number, look?: number, count?: number,
): Resolved {
  const style = pieceStyle();
  if (style === 'unique' && skin) {
    // 能力で見た目が変わった駒（【憧れ】の歩兵ちゃん、聖骸、開拓地、カウレヤカ、爆発待ち）
    const r = spriteNamed(`unique/${skin.image}`, variant);
    // 【憧れ】ではチェスの駒にもなるので、黒・白を省かない名前を添える
    if (r) return { sprite: r, label: skin.label ? PIECES[kind].name : undefined };
  }
  if (style === 'unique') {
    // 成り先・召喚物の専用の絵（と金・海霊・実りなど）。絵で分かるので名前の札は付けない
    const e = UNIQUE_EXTRA[kind];
    const x = e ? spriteNamed(`unique/${e}`, variant) : undefined;
    // 専用の絵がまだ無い見た目（祭壇・物見櫓など）は、代わりの絵に skin の名前の札を付ける
    if (x) return { sprite: x, label: skin?.name };
    const f = UNIQUE[original];
    const u = f ? sprites.get(`unique/${f}`) : undefined;
    if (u) return { sprite: u, label: skin?.name ?? (kind !== original ? shortName(kind) : undefined) };
  }
  const c = countSprite(kind, count);
  if (c) return { sprite: c, counted: true };
  // 編成の look は置いた駒の種類のもの。成り・変身の後（筒子 → 赤牌など）は使わない
  return { sprite: typicalFor(kind, promoted, variant, kind === original ? look : undefined), label: skin?.name };
}

/** 駒種の標準の unique 画像の名前（無ければ undefined） */
export function standardUniqueName(kind: PieceId): string | undefined {
  const name = UNIQUE[kind];
  return name && uniqueSprite(name) ? name : undefined;
}

/** unique 画像を名前で取り出す（ストーリーモードの操作キャラクターなど、駒の種類に結びつかない絵） */
export function uniqueSprite(name: string, variant?: number): Sprite | undefined {
  return spriteNamed(`unique/${name}`, variant);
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
export const SPRITE_FILES = { TYPICAL, UNIQUE, UNIQUE_EXTRA };

/** unique 画像の名前の一覧（ファイル名から拡張子を除いたもの。番号付きの別パターンもそれぞれ1つ） */
export function uniqueNames(): string[] {
  return [...byKey.keys()].filter((k) => k.startsWith('unique/')).map((k) => k.slice(7)).sort();
}

export interface PortraitImage {
  /** 高さ h に縮めた画像 */
  img: HTMLCanvasElement;
  /** その黒いシルエット（暗くするのに重ねる） */
  dark: HTMLCanvasElement;
}
const portraitCache = new Map<string, PortraitImage>();

/** 立ち絵用：unique 画像を元の大きさから高さ h（画素）に縮めたもの。見つからなければ undefined */
export function portraitImage(name: string, h: number): PortraitImage | undefined {
  const img = fullImages.get(name);
  if (!img || !img.naturalHeight) return undefined;
  h = Math.max(8, Math.round(Math.min(h, img.naturalHeight)));
  const key = `${name}|${h}`;
  let p = portraitCache.get(key);
  if (p) return p;
  let src: HTMLImageElement | HTMLCanvasElement = img;
  let w = img.naturalWidth, ch = img.naturalHeight;
  while (ch / 2 >= h) {
    const c = document.createElement('canvas');
    c.width = Math.round(w / 2);
    c.height = Math.round(ch / 2);
    const x = c.getContext('2d')!;
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, c.width, c.height);
    src = c; w = c.width; ch = c.height;
  }
  const out = document.createElement('canvas');
  out.width = Math.round(w * h / ch);
  out.height = h;
  const ox = out.getContext('2d')!;
  ox.imageSmoothingQuality = 'high';
  ox.drawImage(src, 0, 0, out.width, out.height);
  const dark = document.createElement('canvas');
  dark.width = out.width;
  dark.height = out.height;
  const dx = dark.getContext('2d')!;
  dx.drawImage(out, 0, 0);
  dx.globalCompositeOperation = 'source-in';
  dx.fillStyle = '#000';
  dx.fillRect(0, 0, dark.width, dark.height);
  p = { img: out, dark };
  if (portraitCache.size > 40) portraitCache.delete(portraitCache.keys().next().value!);
  portraitCache.set(key, p);
  return p;
}
