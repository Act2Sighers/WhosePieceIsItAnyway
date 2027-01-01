// 駒の定義データ。数値調整は基本的にこのファイルだけで完結するようにしている。
//
// ここ（と abilities.ts などの能力の数値）は「観戦モード用の基準データ」：全駒種がそれぞれ活躍できるように調整してきたもの。
// ストーリーモードの都合ではここを書き換えない。ストーリーモード用の数値が要るときは、これを土台にした
// 別の層（src/story/ 側の「基準からの上書き」）に置き、観戦モードは常にここだけを使う。
//
// ベクトルは [前方, 横] のローカル座標。
//   前方 = 敵陣方向（左チームなら画面右、右チームなら画面左）
//   横   = 画面の上下（全駒が左右対称なので符号は区別しない）

export type Vec = readonly [number, number];

export type PieceId =
  // 将棋
  | 'FU' | 'KY' | 'KE' | 'GI' | 'KI' | 'OU' | 'HI' | 'KA'
  | 'TO' | 'NY' | 'NK' | 'NG' | 'RY' | 'UM'
  // チェス（黒）
  | 'BP' | 'BN' | 'BR' | 'BB' | 'BQ' | 'BK'
  // チェス（白）
  | 'WP' | 'WN' | 'WR' | 'WB' | 'WQ' | 'WK'
  // チャトランガ
  | 'CP' | 'CA' | 'CG' | 'CR' | 'CM' | 'CK'
  // リッチルールの特殊な駒（カウレヤカ・シュリガーラ・バッルーカ・ラージャダーナ・ナーガ・デーヴァ・聖骸・開拓地）
  | 'KL' | 'SG' | 'BH' | 'RD' | 'NA' | 'DV' | 'HR' | 'CV'
  // リッチルールの成り先（海霊＝SeaGhost・山霊＝HillSpirit）
  | 'SE' | 'HS'
  // リッチルールの王位覚醒で現れる駒（実り・鷹・燕）
  | 'FR' | 'TK' | 'TB'
  // 【フルオート・タレット】のタレット
  | 'TR'
  // トランプ（原作の無いオリジナルの流派）：エース・ジョーカー・サーティーン・トゥウェルヴ・イレヴン・レッドスート・ブラックスート・ナンバーズ
  | 'AC' | 'JK' | 'TH' | 'TW' | 'EL' | 'RS' | 'BS' | 'NU'
  // 麻雀（原作の無いオリジナルの流派）：一索・九萬・三元牌・花牌・風牌・筒子、筒子の成り先の赤牌
  | 'MS' | 'MN' | 'MJ' | 'MF' | 'MW' | 'MD' | 'MR'
  // 花札（原作の無いオリジナルの流派）：菊に盃・桜に幕・芒に月・猪・鹿・蝶・素札
  | 'FS' | 'FC' | 'FM' | 'FB' | 'FD' | 'FL' | 'FJ'
  // 素札の成り先（赤短＝RedRibbon・青短＝BlueRibbon）
  | 'FA' | 'FO';

export type Family = 'shogi' | 'chess' | 'chaturanga' | 'trump' | 'mahjong' | 'hanafuda';

export interface PieceDef {
  id: PieceId;
  /** 正式名称（UI表示用） */
  name: string;
  /** 盤上に描く1文字 */
  glyph: string;
  family: Family;
  /** チェス駒の色（将棋駒は undefined） */
  color?: 'black' | 'white';
  /** 成り駒かどうか（表示色の切り替え用） */
  promoted?: boolean;

  /** 1マス型の移動先（移動先に敵がいれば攻撃に変わる）。桂馬・ナイトの跳躍もここに入れる */
  steps: Vec[];
  /** 突進型の移動方向（任意マス数） */
  slides: Vec[];
  /** 攻撃専用マス（歩兵・香車・ポーンの前斜め） */
  extraAttacks: Vec[];
  /** 最初の移動に限り前方2マス進める */
  pawnDouble?: boolean;
  /**
   * 持ち数（Count）の初期値（エース・ナンバーズ）。持ち数を持つ駒は「成長」するたびに持ち数が1増え（最大 COUNT_MAX）、
   * 動き方が持ち数ごとの表（COUNT_STEPS）に変わる。steps には初期値の動きを入れておく。
   */
  countStart?: number;
  /** 翻（Han）の基本値（麻雀の駒だけが持つ。鳴きで一時的に上下する） */
  han?: number;
  /** 月（花札の駒。1〜12）。その月が回ってくると強化を受ける */
  month?: number;
  /** 月を駒ごとに持つ（素札。編成で決めるか、ランダム） */
  monthly?: boolean;
  /**
   * 左右非対称の動き（桜に幕・芒に月・赤短・青短）。横の成分は「駒が前を向いたときの右手」を正とする。
   * 動きは駒から見た向きなので、右チームの駒は左チームの駒を180度回した向きになる（実装では横の符号も反転する）
   */
  chiral?: boolean;
  /** 直近 n 回の移動で使った向きへは移動できない（菊に盃。攻撃は制限しない） */
  avoidRecent?: number;

  /** 成り先（複数ならランダム） */
  promoteTo?: PieceId[];
  /** 成り区域の列数（敵陣側の奥から数える） */
  promoZone?: number;


  hp: number;
  /** 突進攻撃の基準攻撃力（1マス突進時のダメージ） */
  atk: number;
  /** 1マス型の攻撃・攻撃専用マスへの攻撃の攻撃力 */
  stepAtk: number;
  /** 行動間隔（秒） */
  interval: number;
  /** AIが用いる駒の価値 */
  value: number;

  /** ナーガ：8方向へ1マスずつ、1回の移動で1〜3回続けて動ける（同じ向きは1回まで。経路は空きマスのみ） */
  serpent?: boolean;
  /** デーヴァ：盤上の任意の空きマスへ瞬間移動できる（移動のみ） */
  warp?: boolean;
  /** 能力などで生まれる特殊な駒（パレットに出さない） */
  special?: boolean;
  /** 動かず攻撃もしない */
  immobile?: boolean;
  /** 敵から攻撃されない（爆発なども含めて一切のダメージを受けない） */
  untargetable?: boolean;
  /** 生き残っている駒の数に数えない（HPなどの表示もしない） */
  uncounted?: boolean;
}

// ---- 移動パターン ----
const F: Vec = [1, 0];
const ORTHO: Vec[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG: Vec[] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ALL8: Vec[] = [...ORTHO, ...DIAG];
const GOLD: Vec[] = [[1, 0], [1, 1], [1, -1], [0, 1], [0, -1], [-1, 0]];
const SILVER: Vec[] = [[1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const FWD_DIAG: Vec[] = [[1, 1], [1, -1]];
const KEIMA: Vec[] = [[2, 1], [2, -1]];
const KNIGHT: Vec[] = [[2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];
const ELEPHANT: Vec[] = [[2, 2], [2, -2], [-2, 2], [-2, -2]];
const ORTHO2: Vec[] = [[2, 0], [-2, 0], [0, 2], [0, -2]];
/** ガジャ：8方向ちょうど2マス（跳躍） */
const GAJA: Vec[] = [...ORTHO2, ...ELEPHANT];
const B: Vec = [-1, 0];
const SIDE: Vec[] = [[0, 1], [0, -1]];
const BACK_DIAG: Vec[] = [[-1, 1], [-1, -1]];
/** 前後2マス＋左右1マス（跳躍） */
const KEIMA_FB: Vec[] = [[2, 1], [2, -1], [-2, 1], [-2, -1]];

// ---- トランプ ----
// 2マス先への動きは全て跳躍（間の駒を飛び越える）。攻撃できるマスは動けるマスと同じ。
/** イレヴン：桂馬跳び8方向、または前方・左右に1マス */
const ELEVEN: Vec[] = [...KNIGHT, F, ...SIDE];
/** トゥウェルヴ：前方・左右・後方に2マス、または8方向に1マス */
const TWELVE: Vec[] = [[2, 0], [-2, 0], [0, 2], [0, -2], ...ALL8];
/** サーティーン：前方・前斜め・後斜めに2マス、または8方向に1マス */
const THIRTEEN: Vec[] = [[2, 0], [2, 2], [2, -2], [-2, 2], [-2, -2], ...ALL8];
/**
 * 持ち数ごとの動き方（添字＝持ち数。0 は使わない）。トランプの各数の札のスートの並びがモチーフ。
 * 11〜13 はイレヴン・トゥウェルヴ・サーティーンと同じ。
 */
export const COUNT_STEPS: readonly Vec[][] = [
  [],
  /* 1 */ [F],
  /* 2 */ [F, B],
  /* 3 */ [[2, 0], F, B],
  /* 4 */ [...DIAG],
  /* 5 */ [...KEIMA, F, ...BACK_DIAG],
  /* 6 */ [...FWD_DIAG, ...SIDE, ...BACK_DIAG],
  /* 7 */ [...KEIMA, F, ...SIDE, ...BACK_DIAG],
  /* 8 */ [...KEIMA_FB, F, ...SIDE, B],
  /* 9 */ [...KEIMA, F, ...FWD_DIAG, ...SIDE, ...BACK_DIAG],
  /* 10 */ [...KEIMA_FB, F, ...FWD_DIAG, ...BACK_DIAG, B],
  /* 11 */ ELEVEN,
  /* 12 */ TWELVE,
  /* 13 */ THIRTEEN,
];
/** 持ち数の上限 */
export const COUNT_MAX = 13;
/**
 * 成長の条件（どちらのルールでも使う）。
 *   time   … every 秒経過するごとに1成長
 *   action … 行動（待機を含む）を every 回するごとに1成長
 *   deed   … 待機以外の行動（移動・攻撃など）を every 回するごとに1成長
 */
export const GROWTH: { mode: 'time' | 'action' | 'deed'; every: number } = { mode: 'time', every: 2.5 };

// ---- 数値テンプレート ----
const S_PAWN = { hp: 70, atk: 10, stepAtk: 10, interval: 1.0, value: 10 };
const S_LANCE = { hp: 80, atk: 12, stepAtk: 10, interval: 1.2, value: 15 };
const S_KEIMA = { hp: 80, atk: 16, stepAtk: 16, interval: 1.1, value: 15 };
const S_KNIGHT = { hp: 90, atk: 17, stepAtk: 17, interval: 1.1, value: 18 };
const S_SILVER = { hp: 90, atk: 13, stepAtk: 13, interval: 1.0, value: 22 };
const S_GOLD = { hp: 100, atk: 13, stepAtk: 13, interval: 1.0, value: 24 };
const S_ROOK = { hp: 120, atk: 14, stepAtk: 14, interval: 1.25, value: 35 };
const S_BISHOP = { hp: 110, atk: 14, stepAtk: 14, interval: 1.25, value: 33 };
const S_QUEEN = { hp: 140, atk: 17, stepAtk: 17, interval: 1.3, value: 45 };
/** 玉将・キング・ラージャ（王駒でないときの素の性能） */
const S_KING = { hp: 100, atk: 13, stepAtk: 13, interval: 1.0, value: 26 };
const S_DRAGON = { hp: 130, atk: 15, stepAtk: 16, interval: 1.25, value: 45 };
const S_HORSE = { hp: 120, atk: 15, stepAtk: 16, interval: 1.25, value: 43 };
const S_GAJA = { hp: 140, atk: 20, stepAtk: 20, interval: 1.1, value: 22 };
const S_MANTRI = { hp: 105, atk: 15, stepAtk: 15, interval: 1.0, value: 20 };
const S_SEA_GHOST = { hp: 100, atk: 14, stepAtk: 14, interval: 1.25, value: 38 };
const S_HILL_SPIRIT = { hp: 90, atk: 16, stepAtk: 16, interval: 1.1, value: 26 };
const S_KAULEYAKA = { hp: 110, atk: 15, stepAtk: 17, interval: 1.2, value: 40 };
/** シュリガーラ（狐）・バッルーカ（熊）・ラージャダーナ（城）：王駒のアシュヴァ・ガジャ・ラタだけがなるので、王位補正込みで調整する */
const S_SRGARA = { hp: 100, atk: 17, stepAtk: 18, interval: 1.1, value: 36 };
const S_BHALLUKA = { hp: 150, atk: 20, stepAtk: 21, interval: 1.15, value: 38 };
const S_RAJADHANA = { hp: 130, atk: 16, stepAtk: 16, interval: 1.3, value: 48 };
/** ナーガ（蛇）・デーヴァ（神）：王駒のマントリ・ラージャだけがなるので、王位補正込みで調整する */
const S_NAGA = { hp: 110, atk: 15, stepAtk: 16, interval: 1.1, value: 38 };
const S_DEVA = { hp: 110, atk: 16, stepAtk: 17, interval: 1.2, value: 50 };
/** 聖骸の HP は王位補正を足さずにこの値そのものになる */
const S_REMAINS = { hp: 900, atk: 0, stepAtk: 0, interval: 1.0, value: 60 };
/** 羽の民（鷹・燕）：最大HPはかなり低く、攻撃力は少し高い */
const S_WING = { hp: 50, atk: 17, stepAtk: 17, interval: 1.2, value: 20 };
/** タレット：HPは中程度。移動せず、桂馬跳びの位置の敵をランダムに撃つ */
const S_TURRET = { hp: 60, atk: 10, stepAtk: 10, interval: 1.4, value: 14 };
// ---- トランプ（試験的な調整：スタンダードルールでの各流派プリセットとの勝率が五分前後になるように） ----
// 2マス先へ跳んで攻撃できる駒は反撃を受けにくく、持ち数の成長で動きも増えるので、性能は他の流派より低めにしている。
/** エース（王駒でないときの素の性能） */
const S_ACE = { hp: 80, atk: 11, stepAtk: 11, interval: 1.0, value: 26 };
const S_THIRTEEN = { hp: 95, atk: 12, stepAtk: 12, interval: 1.25, value: 30 };
const S_TWELVE = { hp: 95, atk: 12, stepAtk: 12, interval: 1.25, value: 28 };
const S_ELEVEN = { hp: 90, atk: 14, stepAtk: 14, interval: 1.15, value: 22 };
/** レッドスート・ブラックスート */
const S_SUITS = { hp: 110, atk: 14, stepAtk: 14, interval: 1.2, value: 28 };
const S_NUMBERS = { hp: 55, atk: 8, stepAtk: 8, interval: 1.1, value: 10 };
// ---- 麻雀（試験的な調整：スタンダードルールでの各流派プリセットとの勝率が五分前後になるように） ----
// 鳴きで翻が上がると攻撃力が上がるので、筒子以外は同じ動きの駒より攻撃力を1低くしている。
/** 一索（王駒でないときの素の性能）：王格だが8方向へ突進する */
const S_SPARROW = { hp: 100, atk: 12, stepAtk: 12, interval: 1.25, value: 30 };
/** 九萬：副将格だが8方向へ1マス */
const S_NINE = { hp: 100, atk: 12, stepAtk: 12, interval: 1.0, value: 26 };
const S_JIANPAI = { ...S_KNIGHT, atk: 16, stepAtk: 16 };
const S_FLOWERS = { ...S_BISHOP, atk: 13, stepAtk: 13 };
const S_WINDS = { ...S_ROOK, atk: 13, stepAtk: 13 };
const S_RED_FIVE = { hp: 90, atk: 12, stepAtk: 12, interval: 1.0, value: 24 };
// ---- 花札（試験的な調整：スタンダードルールでの各流派プリセットとの勝率が五分前後になるように） ----
// 桜に幕・芒に月は2マス先への跳躍で反撃を受けにくいので、低めにしている。
/** 菊に盃（王駒でないときの素の性能） */
const S_SAKAZUKI = { hp: 100, atk: 13, stepAtk: 13, interval: 1.0, value: 26 };
/** 桜に幕・芒に月：4方向へ1マスか2マス先へ跳躍 */
const S_BRIGHT = { hp: 95, atk: 12, stepAtk: 12, interval: 1.25, value: 28 };
const S_JUNK = { hp: 60, atk: 9, stepAtk: 9, interval: 1.0, value: 10 };
/** 赤短・青短：桜に幕・芒に月の1マス版 */
const S_RIBBON = { hp: 85, atk: 12, stepAtk: 12, interval: 1.0, value: 22 };

const SHOGI_ZONE = 1;
const CHESS_ZONE = 1;
const CHATURANGA_ZONE = 1;

const none: Vec[] = [];

function shogi(
  id: PieceId, name: string, glyph: string,
  move: Pick<PieceDef, 'steps' | 'slides' | 'extraAttacks'> & Partial<PieceDef>,
  stats: typeof S_PAWN,
): PieceDef {
  return { id, name, glyph, family: 'shogi', ...stats, ...move };
}

function chessPair(
  base: 'P' | 'N' | 'R' | 'B' | 'Q' | 'K', name: string, glyph: string,
  move: Pick<PieceDef, 'steps' | 'slides' | 'extraAttacks'> & Partial<PieceDef>,
  stats: typeof S_PAWN,
): PieceDef[] {
  return (['B', 'W'] as const).map((c) => {
    const id = (c + base) as PieceId;
    const def: PieceDef = {
      id,
      name: `${c === 'B' ? '黒' : '白'}の${name}`,
      glyph,
      family: 'chess',
      color: c === 'B' ? 'black' : 'white',
      ...stats,
      ...move,
    };
    if (base === 'P') {
      def.promoteTo = (['N', 'R', 'B', 'Q'] as const).map((b) => (c + b) as PieceId);
      def.promoZone = CHESS_ZONE;
    }
    return def;
  });
}

function chaturanga(
  id: PieceId, name: string, glyph: string,
  move: Pick<PieceDef, 'steps' | 'slides' | 'extraAttacks'> & Partial<PieceDef>,
  stats: typeof S_PAWN,
): PieceDef {
  return { id, name, glyph, family: 'chaturanga', ...stats, ...move };
}

function mahjong(
  id: PieceId, name: string, glyph: string,
  move: Pick<PieceDef, 'steps' | 'slides' | 'extraAttacks'> & Partial<PieceDef>,
  stats: typeof S_PAWN,
): PieceDef {
  return { id, name, glyph, family: 'mahjong', han: 1, ...stats, ...move };
}

function hanafuda(
  id: PieceId, name: string, glyph: string,
  move: Pick<PieceDef, 'steps' | 'slides' | 'extraAttacks'> & Partial<PieceDef>,
  stats: typeof S_PAWN,
): PieceDef {
  return { id, name, glyph, family: 'hanafuda', ...stats, ...move };
}

/** 各向きへの1マスと、その向きの2マス先への跳躍 */
const oneOrTwo = (dirs: Vec[]): Vec[] => dirs.flatMap(([f, s]) => [[f, s], [2 * f, 2 * s]] as Vec[]);

function trump(
  id: PieceId, name: string, glyph: string,
  move: Pick<PieceDef, 'steps' | 'slides' | 'extraAttacks'> & Partial<PieceDef>,
  stats: typeof S_PAWN,
): PieceDef {
  return { id, name, glyph, family: 'trump', ...stats, ...move };
}

const list: PieceDef[] = [
  shogi('FU', '歩兵', '歩', { steps: [F], slides: none, extraAttacks: FWD_DIAG, pawnDouble: true, promoteTo: ['TO'], promoZone: SHOGI_ZONE }, S_PAWN),
  shogi('KY', '香車', '香', { steps: none, slides: [F], extraAttacks: FWD_DIAG, promoteTo: ['NY'], promoZone: SHOGI_ZONE }, S_LANCE),
  shogi('KE', '桂馬', '桂', { steps: KEIMA, slides: none, extraAttacks: none, promoteTo: ['NK'], promoZone: SHOGI_ZONE }, S_KEIMA),
  shogi('GI', '銀将', '銀', { steps: SILVER, slides: none, extraAttacks: none, promoteTo: ['NG'], promoZone: SHOGI_ZONE }, S_SILVER),
  shogi('KI', '金将', '金', { steps: GOLD, slides: none, extraAttacks: none }, S_GOLD),
  shogi('OU', '玉将', '玉', { steps: ALL8, slides: none, extraAttacks: none }, S_KING),
  shogi('HI', '飛車', '飛', { steps: none, slides: ORTHO, extraAttacks: none, promoteTo: ['RY'], promoZone: SHOGI_ZONE }, S_ROOK),
  shogi('KA', '角行', '角', { steps: none, slides: DIAG, extraAttacks: none, promoteTo: ['UM'], promoZone: SHOGI_ZONE }, S_BISHOP),
  shogi('TO', 'と金', 'と', { steps: GOLD, slides: none, extraAttacks: none, promoted: true }, { ...S_PAWN, stepAtk: 11, value: 20 }),
  shogi('NY', '成香', '杏', { steps: GOLD, slides: none, extraAttacks: none, promoted: true }, { ...S_LANCE, stepAtk: 12, interval: 1.0, value: 20 }),
  shogi('NK', '成桂', '圭', { steps: GOLD, slides: none, extraAttacks: none, promoted: true }, { ...S_KEIMA, stepAtk: 14, interval: 1.0, value: 20 }),
  shogi('NG', '成銀', '全', { steps: GOLD, slides: none, extraAttacks: none, promoted: true }, { ...S_SILVER, value: 23 }),
  shogi('RY', '龍王', '龍', { steps: DIAG, slides: ORTHO, extraAttacks: none, promoted: true }, S_DRAGON),
  shogi('UM', '龍馬', '馬', { steps: ORTHO, slides: DIAG, extraAttacks: none, promoted: true }, S_HORSE),
  ...chessPair('P', 'ポーン', '♟', { steps: [F], slides: none, extraAttacks: FWD_DIAG, pawnDouble: true }, S_PAWN),
  ...chessPair('N', 'ナイト', '♞', { steps: KNIGHT, slides: none, extraAttacks: none }, S_KNIGHT),
  ...chessPair('R', 'ルーク', '♜', { steps: none, slides: ORTHO, extraAttacks: none }, S_ROOK),
  ...chessPair('B', 'ビショップ', '♝', { steps: none, slides: DIAG, extraAttacks: none }, S_BISHOP),
  ...chessPair('Q', 'クイーン', '♛', { steps: none, slides: ALL8, extraAttacks: none }, S_QUEEN),
  ...chessPair('K', 'キング', '♚', { steps: ALL8, slides: none, extraAttacks: none }, S_KING),
  chaturanga('CP', 'パダーティ', '兵', { steps: [F], slides: none, extraAttacks: FWD_DIAG, pawnDouble: true, promoteTo: ['CG', 'CA', 'CR', 'CM'], promoZone: CHATURANGA_ZONE }, S_PAWN),
  chaturanga('CA', 'アシュヴァ', '馬', { steps: KNIGHT, slides: none, extraAttacks: none }, S_KNIGHT),
  // ガジャ：前後左右・斜めのちょうど2マス先へ跳躍
  chaturanga('CG', 'ガジャ', '象', { steps: GAJA, slides: none, extraAttacks: none }, S_GAJA),
  chaturanga('CR', 'ラタ', '船', { steps: none, slides: ORTHO, extraAttacks: none }, S_ROOK),
  chaturanga('CM', 'マントリ', '臣', { steps: DIAG, slides: none, extraAttacks: none }, S_MANTRI),
  chaturanga('CK', 'ラージャ', '王', { steps: ALL8, slides: none, extraAttacks: none }, S_KING),
  // ---- リッチルールの特殊な駒 ----
  // 海霊：前・前斜め・後斜め・後へ突進（左右には動けない）
  shogi('SE', '海霊', '海', { steps: none, slides: [[1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1], [-1, 0]], extraAttacks: none, promoted: true, special: true }, S_SEA_GHOST),
  // 山霊：前後2マス＋左右1マス、または左右2マスへ跳躍
  shogi('HS', '山霊', '山', { steps: [[2, 1], [2, -1], [-2, 1], [-2, -1], [0, 2], [0, -2]], slides: none, extraAttacks: none, promoted: true, special: true }, S_HILL_SPIRIT),
  // カウレヤカ：前後左右へ突進、または (2,2)(2,1)(1,2) へ跳躍。王駒のパダーティだけがなるので、王位補正込みで調整する
  chaturanga('KL', 'カウレヤカ', '犬', { steps: [...ELEPHANT, ...KNIGHT], slides: ORTHO, extraAttacks: none, special: true }, S_KAULEYAKA),
  // シュリガーラ：桂馬跳び8方向、または前後左右1マス
  chaturanga('SG', 'シュリガーラ', '狐', { steps: [...KNIGHT, ...ORTHO], slides: none, extraAttacks: none, special: true }, S_SRGARA),
  // バッルーカ：8方向ちょうど2マス先へ跳躍、または斜め1マス
  chaturanga('BH', 'バッルーカ', '熊', { steps: [...GAJA, ...DIAG], slides: none, extraAttacks: none, special: true }, S_BHALLUKA),
  // ラージャダーナ：8方向へ突進（クイーンと同じ）
  chaturanga('RD', 'ラージャダーナ', '城', { steps: none, slides: ALL8, extraAttacks: none, special: true }, S_RAJADHANA),
  // ナーガ：8方向へ1マスずつ1〜3回続けて動く（同じ向きは1回まで）。攻撃は隣接8マス
  chaturanga('NA', 'ナーガ', '蛇', { steps: ALL8, slides: none, extraAttacks: none, special: true, serpent: true }, S_NAGA),
  // デーヴァ：任意の空きマスへ瞬間移動。攻撃は8方向の2マス先と桂馬跳びの位置
  chaturanga('DV', 'デーヴァ', '神', { steps: none, slides: none, extraAttacks: [...GAJA, ...KNIGHT], special: true, warp: true }, S_DEVA),
  // 聖骸：白のポーン（王駒）が倒れると置き換わる。動かず攻撃もしないが、HPが膨大
  { id: 'HR', name: '聖骸', glyph: '骸', family: 'chess', color: 'white', steps: none, slides: none, extraAttacks: none,
    ...S_REMAINS, special: true, immobile: true },
  // 開拓地：パダーティが最奥で置き換わる。攻撃されず、駒の数にも数えない
  chaturanga('CV', '開拓地', '拓', { steps: none, slides: none, extraAttacks: none, special: true, immobile: true, untargetable: true, uncounted: true },
    { hp: 1, atk: 0, stepAtk: 0, interval: 1, value: 0 }),
  // 実り：【果樹の宴】で王駒の桂馬が通ったマスに少しの間だけ生える。マスを占有し、周りの味方を回復する
  shogi('FR', '実り', '実', { steps: none, slides: none, extraAttacks: none, special: true, immobile: true, untargetable: true, uncounted: true },
    { hp: 1, atk: 0, stepAtk: 0, interval: 1, value: 0 }),
  // 羽の民：【羽の王国】で召喚される。鷹は前後左右、燕は斜めへ突進
  shogi('TK', '鷹', '鷹', { steps: none, slides: ORTHO, extraAttacks: none, special: true }, S_WING),
  shogi('TB', '燕', '燕', { steps: none, slides: DIAG, extraAttacks: none, special: true }, S_WING),
  // タレット：【フルオート・タレット】で黒のナイトが設置する。駒の数には数えないが、攻撃でき撃破にも数える
  { id: 'TR', name: 'タレット', glyph: '砲', family: 'chess', color: 'black', steps: none, slides: none, extraAttacks: KNIGHT,
    ...S_TURRET, special: true, uncounted: true },
  // ---- トランプ ----
  // エース：持ち数1から成長する。王格
  trump('AC', 'エース', 'A', { steps: COUNT_STEPS[1], slides: none, extraAttacks: none, countStart: 1 }, S_ACE),
  // ジョーカー：8方向へ突進（クイーンと同じ）
  trump('JK', 'ジョーカー', 'J', { steps: none, slides: ALL8, extraAttacks: none }, S_QUEEN),
  trump('TH', 'サーティーン', 'K', { steps: THIRTEEN, slides: none, extraAttacks: none }, S_THIRTEEN),
  trump('TW', 'トゥウェルヴ', 'Q', { steps: TWELVE, slides: none, extraAttacks: none }, S_TWELVE),
  trump('EL', 'イレヴン', 'E', { steps: ELEVEN, slides: none, extraAttacks: none }, S_ELEVEN),
  // レッドスート：前後へ突進、または斜め1マス／ブラックスート：左右へ突進、または斜め1マス
  trump('RS', 'レッドスート', 'R', { steps: DIAG, slides: [F, B], extraAttacks: none }, S_SUITS),
  trump('BS', 'ブラックスート', 'B', { steps: DIAG, slides: SIDE, extraAttacks: none }, S_SUITS),
  // ナンバーズ：持ち数2から成長する。ポーン格だが、初回2マス・斜め前への攻撃は無い
  trump('NU', 'ナンバーズ', 'N', { steps: COUNT_STEPS[2], slides: none, extraAttacks: none, countStart: 2 }, S_NUMBERS),
  // ---- 麻雀 ----
  // 一索：8方向へ突進する王格
  mahjong('MS', '一索', '索', { steps: none, slides: ALL8, extraAttacks: none }, S_SPARROW),
  // 九萬：8方向へ1マスの副将格
  mahjong('MN', '九萬', '萬', { steps: ALL8, slides: none, extraAttacks: none }, S_NINE),
  // 三元牌：前後2マス＋左右1マス、左右2マス＋前後1マスへ跳躍（發＝跳ねる・中＝当たる）
  mahjong('MJ', '三元牌', '元', { steps: KNIGHT, slides: none, extraAttacks: none }, S_JIANPAI),
  // 花牌：斜めへ突進（四季）／風牌：前後左右へ突進（方角）
  mahjong('MF', '花牌', '花', { steps: none, slides: DIAG, extraAttacks: none }, S_FLOWERS),
  mahjong('MW', '風牌', '風', { steps: none, slides: ORTHO, extraAttacks: none }, S_WINDS),
  // 筒子：前へ1マス（初回のみ2マス）、斜め前を攻撃。最奥で赤牌に
  mahjong('MD', '筒子', '筒', { steps: [F], slides: none, extraAttacks: FWD_DIAG, pawnDouble: true, promoteTo: ['MR'], promoZone: 1 }, S_PAWN),
  // 赤牌：前・前斜め・後斜めへ1マス。翻の基本値が 2
  mahjong('MR', '赤牌', '赤', { steps: SILVER, slides: none, extraAttacks: none, promoted: true, han: 2 }, S_RED_FIVE),
  // ---- 花札（横の成分は駒の右手が正） ----
  // 菊に盃（9月）：8方向へ1マス。ただし直近3回の移動で使った向きへは移動できない
  hanafuda('FS', '菊に盃', '盃', { steps: ALL8, slides: none, extraAttacks: none, month: 9, avoidRecent: 3 }, S_SAKAZUKI),
  // 桜に幕（3月）：前方・前斜め右・後斜め左・後方へ1マス、または2マス先へ跳躍
  hanafuda('FC', '桜に幕', '幕', { steps: oneOrTwo([[1, 0], [1, 1], [-1, -1], [-1, 0]]), slides: none, extraAttacks: none, month: 3, chiral: true }, S_BRIGHT),
  // 芒に月（8月）：前斜め左・左右・後斜め右へ1マス、または2マス先へ跳躍
  hanafuda('FM', '芒に月', '月', { steps: oneOrTwo([[1, -1], [0, -1], [0, 1], [-1, 1]]), slides: none, extraAttacks: none, month: 8, chiral: true }, S_BRIGHT),
  // 猪（7月）：前後左右へ突進／鹿（10月）：桂馬跳び8方向／蝶（6月）：8方向ちょうど2マス先へ跳躍（チャトランガのラタ・アシュヴァ・ガジャと同じ）
  hanafuda('FB', '猪', '猪', { steps: none, slides: ORTHO, extraAttacks: none, month: 7 }, S_ROOK),
  hanafuda('FD', '鹿', '鹿', { steps: KNIGHT, slides: none, extraAttacks: none, month: 10 }, S_KNIGHT),
  hanafuda('FL', '蝶', '蝶', { steps: GAJA, slides: none, extraAttacks: none, month: 6 }, S_GAJA),
  // 素札：前へ1マス（最初だけ2マス）・斜め前を攻撃。最奥1列で赤短か青短に成る。月は駒ごとに 1〜12
  hanafuda('FJ', '素札', '素', { steps: [F], slides: none, extraAttacks: FWD_DIAG, pawnDouble: true, promoteTo: ['FA', 'FO'], promoZone: 1, monthly: true }, S_JUNK),
  // 赤短・青短（素札の成り。どちらになるかは半々）：桜に幕・芒に月の1マス版。月は元の素札のまま
  hanafuda('FA', '赤短', '赤', { steps: [[1, 0], [1, 1], [-1, -1], [-1, 0]], slides: none, extraAttacks: none, promoted: true, monthly: true, chiral: true }, S_RIBBON),
  hanafuda('FO', '青短', '青', { steps: [[1, -1], [0, -1], [0, 1], [-1, 1]], slides: none, extraAttacks: none, promoted: true, monthly: true, chiral: true }, S_RIBBON),
];

export const PIECES: Record<PieceId, PieceDef> = Object.fromEntries(list.map((d) => [d.id, d])) as Record<PieceId, PieceDef>;

/** 原作で王の役割を持つ駒（プリセットの王駒や旧保存データの移行に使う。地位の「王格」と同じ顔ぶれ） */
export const NATIVE_KING_IDS: PieceId[] = ['OU', 'BK', 'WK', 'CK', 'AC', 'MS', 'FS'];

// ---- 王位（王駒であること）による補正 ----
/** 王駒になった駒の最大HPに加算される値 */
export const ROYAL_HP_BONUS = 140;
/** AIが敵の王駒を評価するときの価値 */
export const ROYAL_VALUE = 100;

// ---- リッチルール専用の基本性能 ----
export type PieceStats = Pick<PieceDef, 'hp' | 'atk' | 'stepAtk' | 'interval' | 'value'>;
/**
 * リッチルールでの基本性能の上書き（書いていない項目は PIECES＝スタンダードルールと同じ）。
 * スタンダードルールでは同じ動きの駒は同じ性能だが、リッチルールでは駒種ごとに別々に調整する。
 */
export const RICH_STATS: Partial<Record<PieceId, Partial<PieceStats>>> = {
  FU: { hp: 78 },
  KY: { hp: 110, atk: 15, stepAtk: 12 },
  KE: { hp: 100, atk: 18, stepAtk: 18 },
  KA: { hp: 130 },
  BP: { hp: 80, atk: 11, stepAtk: 11 },
  WP: { hp: 80, atk: 11, stepAtk: 11 },
  CP: { hp: 80 },
  BR: { hp: 130 },
  BB: { hp: 135, interval: 1.15 },
  WB: { hp: 120, interval: 1.15 },
  BQ: { hp: 125 },
  BK: { atk: 12, stepAtk: 12 },
  WK: { atk: 12, stepAtk: 12 },
  CA: { atk: 15, stepAtk: 15 },
  CG: { hp: 125, atk: 18, stepAtk: 18 },
  CK: { atk: 12, stepAtk: 12 },
  // 特殊な駒・成り先
  SE: { hp: 125, atk: 15, stepAtk: 15 },
  HS: { hp: 135, atk: 19, stepAtk: 19 },
  KL: { hp: 140, atk: 18, stepAtk: 20, interval: 1.1 },
  SG: { atk: 16, stepAtk: 17 },
  BH: { hp: 135 },
  RD: { hp: 110, atk: 15, stepAtk: 15 },
  DV: { hp: 140, atk: 19, stepAtk: 20 },
};
const richCache = new Map<PieceId, PieceDef>();
/** ルールに応じた駒の定義（リッチルールなら RICH_STATS の上書きを反映） */
export function pieceDef(kind: PieceId, rich: boolean): PieceDef {
  if (!rich) return PIECES[kind];
  let d = richCache.get(kind);
  if (!d) {
    d = { ...PIECES[kind], ...RICH_STATS[kind] };
    richCache.set(kind, d);
  }
  return d;
}
/** 調整用：RICH_STATS を書き換えたあとに呼ぶ */
export function clearRichCache() {
  richCache.clear();
  countCache.clear();
  mirrorCache.clear();
}

const countCache = new Map<string, PieceDef>();
const mirrorCache = new Map<string, PieceDef>();
const mirror = (vs: Vec[]): Vec[] => vs.map(([f, s]) => [f, -s] as Vec);
/**
 * 持ち数 count のときの駒の定義（持ち数を持たない駒・初期値のままなら pieceDef と同じ）。
 * team を渡すと、左右非対称の駒は右チームで横の向きを反転した定義を返す（左チーム・省略時はそのまま）
 */
export function pieceDefAt(kind: PieceId, rich: boolean, count: number | undefined, team?: 0 | 1): PieceDef {
  const d = pieceDef(kind, rich);
  if (d.chiral && team === 1) {
    const key = `${kind}|${rich ? 1 : 0}`;
    let m = mirrorCache.get(key);
    if (!m) {
      m = { ...d, steps: mirror(d.steps), slides: mirror(d.slides), extraAttacks: mirror(d.extraAttacks) };
      mirrorCache.set(key, m);
    }
    return m;
  }
  if (!d.countStart || count === undefined || count === d.countStart) return d;
  const key = `${kind}|${rich ? 1 : 0}|${count}`;
  let c = countCache.get(key);
  if (!c) {
    c = { ...d, steps: COUNT_STEPS[Math.max(1, Math.min(COUNT_MAX, count))] };
    countCache.set(key, c);
  }
  return c;
}

/** 駒の最大HP（王駒なら王位補正込み） */
export function maxHpOf(kind: PieceId, isKing: boolean, rich = false): number {
  return pieceDef(kind, rich).hp + (isKing ? ROYAL_HP_BONUS : 0);
}

/** 編成画面のパレット（どの駒も王駒に指定できる） */
export const PALETTE_GROUPS: { label: string; ids: PieceId[] }[] = [
  { label: '将棋', ids: ['FU', 'KY', 'KE', 'GI', 'KI', 'HI', 'KA', 'OU'] },
  { label: 'チェス（黒）', ids: ['BP', 'BN', 'BR', 'BB', 'BQ', 'BK'] },
  { label: 'チェス（白）', ids: ['WP', 'WN', 'WR', 'WB', 'WQ', 'WK'] },
  { label: 'チャトランガ', ids: ['CP', 'CA', 'CG', 'CR', 'CM', 'CK'] },
  { label: 'トランプ', ids: ['NU', 'RS', 'BS', 'EL', 'TW', 'TH', 'JK', 'AC'] },
  { label: '麻雀', ids: ['MD', 'MJ', 'MF', 'MW', 'MN', 'MS'] },
  { label: '花札', ids: ['FJ', 'FL', 'FD', 'FB', 'FM', 'FC', 'FS'] },
];

export const PLACEABLE_IDS: PieceId[] = PALETTE_GROUPS.flatMap((g) => g.ids);

// ---- 地位 ----
/**
 * 地位：駒種の格付けのタグ。実際の強さや貢献度とは別に、駒種ごとに決まっている。
 * 能力の対象の区別（「喚起」はポーン格だけ、など）に使う。
 * 編成で置ける駒種だけが持ち、成り先・変身先・召喚物には無い（今の駒種で判定するので、成ると外れる）。
 */
export type Standing = 'royal' | 'vice' | 'middle' | 'pawn';
export const STANDING_ORDER: Standing[] = ['royal', 'vice', 'middle', 'pawn'];
export const STANDING_LABEL: Record<Standing, string> = { royal: '王格', vice: '副将格', middle: '中層格', pawn: 'ポーン格' };
export const STANDING: Partial<Record<PieceId, Standing>> = {
  OU: 'royal', BK: 'royal', WK: 'royal', CK: 'royal',
  KI: 'vice', GI: 'vice', BQ: 'vice', WQ: 'vice', CM: 'vice',
  AC: 'royal',
  JK: 'vice', TH: 'vice', TW: 'vice', EL: 'vice',
  RS: 'middle', BS: 'middle', NU: 'pawn',
  MS: 'royal', MN: 'vice', MJ: 'middle', MF: 'middle', MW: 'middle', MD: 'pawn',
  FS: 'royal', FC: 'vice', FM: 'vice', FB: 'middle', FD: 'middle', FL: 'middle', FJ: 'pawn',
  KY: 'middle', KE: 'middle', HI: 'middle', KA: 'middle',
  BN: 'middle', BR: 'middle', BB: 'middle', WN: 'middle', WR: 'middle', WB: 'middle',
  CA: 'middle', CG: 'middle', CR: 'middle',
  FU: 'pawn', BP: 'pawn', WP: 'pawn', CP: 'pawn',
};
export function standingOf(kind: PieceId): Standing | undefined {
  return STANDING[kind];
}
/** その地位の駒種（パレットの並び順） */
export function kindsOfStanding(st: Standing): PieceId[] {
  return PLACEABLE_IDS.filter((k) => STANDING[k] === st);
}

// ---- 麻雀：色・鳴き・翻 ----
/**
 * 色：麻雀の駒が鳴くときだけ、盤上の駒（流派を問わない）の地位を読み替えて数える区別（麻雀牌の絵柄の色がモチーフ）。
 * 駒そのものの性質ではない。元の駒（配置した駒）の地位を使うので、成っても変身しても王位を得ても変わらない。
 * 地位の無い召喚物は数えない。
 */
export type TileColor = 'green' | 'red' | 'white';
export const TILE_COLOR_OF: Record<Standing, TileColor> = { royal: 'green', vice: 'green', middle: 'red', pawn: 'white' };
export const TILE_COLOR_LABEL: Record<TileColor, string> = { green: '緑', red: '赤', white: '白' };
/** 元の駒種の色（地位の無い駒種＝召喚物などは undefined） */
export function tileColorOfKind(kind: PieceId): TileColor | undefined {
  const st = STANDING[kind];
  return st ? TILE_COLOR_OF[st] : undefined;
}
/**
 * 鳴き：麻雀の駒が待機の代わりに行う（麻雀の駒は待機できない）。
 * 自身と同じ行・同じ列（敵味方を問わない）で、自身と同じ色の駒を自身も含めて数え、良い方の結果を採る。
 *   2体 → 翻 +1／3体 → 翻 +2／1体（自分だけ）→ ±0／4体以上 → 翻 −1
 * 結果は duration 秒続き、次に鳴くと上書きされる（±0 なら元に戻る）。
 */
export const NAKI = {
  duration: 6,
  /** 翻1つごとの攻撃力の増減（翻1が基準） */
  atkPerHan: 0.2,
  /** 攻撃力の倍率の下限 */
  minFactor: 0.4,
};
/** 同じ色の駒の数 → 翻の増減（table：ストーリーモードの鳴き狂い。1体から順の表で、表より多い数は最後の値） */
export function nakiDelta(n: number, table?: readonly number[]): number {
  if (table?.length) return n < 1 ? 0 : table[Math.min(n, table.length) - 1];
  if (n >= 4) return -1;
  if (n === 3) return 2;
  if (n === 2) return 1;
  return 0;
}
// ---- 花札：月 ----
/**
 * 月：試合開始から seconds 秒ごとに 1月→2月→…→12月→1月 と回る（開始時は1月）。どちらのルールでも使う。
 * 月が回ってきた瞬間、その月の花札の駒（敵味方とも）が duration 秒の強化を受ける（その月が過ぎても続く）。
 * 強化中は攻撃力が atk、行動ゲージの溜まる速さが haste の割合だけ上がる。
 */
export const MONTH = { seconds: 1, duration: 3, atk: 0.1, haste: 0.1 };
/** 時刻 time の月（1〜12） */
export function monthAt(time: number): number {
  return (Math.floor(time / MONTH.seconds) % 12) + 1;
}

/** 翻による攻撃力の倍率 */
export function hanFactor(han: number): number {
  return Math.max(NAKI.minFactor, 1 + NAKI.atkPerHan * (han - 1));
}

// ---- ルール定数 ----
export const BOARD_SIZE = 9;
/** 各陣営の配置可能列数 */
export const DEPLOY_COLS = 2;
/** 王駒以外の最大配置数 */
export const MAX_NON_KING = 17;
/** 突進移動1マスあたりの硬直（秒） */
export const STIFF_PER_SQUARE = 0.12;
/** 待機時のクールダウン（行動間隔に対する倍率） */
export const WAIT_FACTOR = 0.5;
/** 試合の制限時間（秒、ゲーム内時間） */
export const TIME_LIMIT = 180;
/** 開始時の行動タイミングのばらつき（秒） */
export const START_JITTER = 0.5;
/** ダメージの乱数幅（±） */
export const DAMAGE_SPREAD = 0.1;

/** 突進攻撃のダメージ倍率。n = 攻撃前に移動したマス数（0 は隣接への「突き」） */
export function slideMultiplier(n: number): number {
  return n === 0 ? 0.75 : 0.6 + SLIDE_PER_SQUARE * n;
}
/** 突進攻撃で、移動したマス1つごとに増えるダメージ倍率 */
export const SLIDE_PER_SQUARE = 0.4;
