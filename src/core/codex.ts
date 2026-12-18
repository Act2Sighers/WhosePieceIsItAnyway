// 図鑑：画面に出す説明文（リッチルール）を1か所にまとめる。
//
// 説明は2段構え：
//   SUMMARY   … 編成で置ける駒種それぞれの「大まかに伝わる説明」（特徴・成り・王位を1行ずつ）
//   詳細      … 成り・王位覚醒は「条件」と「効果」に分け、効果の中に出てくる別の要素
//               （成り先・変身先の駒、召喚・設置される駒、技、法術、地形効果、用語）は
//               それぞれ独立した項目として書き、参照（Ref）でつなぐ。
// 数値は RICH などから埋め込むので、調整すると説明も自動で変わる。
import { LONGING_POOL, PAWN_CLASS, RICH, RULUM_MAX, SPELLS, awakeningOf, promotionOf, type SpellId } from './abilities';
import {
  COUNT_MAX, GROWTH, MONTH, NAKI, PIECES, PLACEABLE_IDS, ROYAL_HP_BONUS, STANDING_LABEL, STANDING_ORDER, TILE_COLOR_LABEL, TILE_COLOR_OF, hanFactor, kindsOfStanding,
  type PieceId,
} from './pieces';
import type { Technique } from './types';

const pct = (v: number) => `${Math.round(v * 100)}%`;
const P = (k: PieceId) => PIECES[k].name;

/** 【憧れ】の候補の名前（チェスの駒は黒・白を省く） */
const LONGING_NAMES = LONGING_POOL.map((k) => (k.length === 1 ? P(`B${k}` as PieceId).replace(/^黒の/, '') : P(k as PieceId)));

/** 成長の条件の説明 */
export function growthText(): string {
  if (GROWTH.mode === 'time') return `${GROWTH.every} 秒経過するごと`;
  const n = GROWTH.every === 1 ? '' : ` ${GROWTH.every} 回`;
  return GROWTH.mode === 'action' ? `行動（待機を含む）を${n || '1回'}するごと` : `待機以外の行動を${n || '1回'}するごと`;
}

/** 図鑑の分類 */
export type CodexCat = 'kind' | 'form' | 'summon' | 'technique' | 'spell' | 'terrain' | 'term';
export interface Ref { cat: Exclude<CodexCat, 'kind'>; id: string }

export const CAT_LABEL: Record<CodexCat, string> = {
  kind: '駒種', form: '成り先・変身先', summon: '召喚・設置', technique: '技', spell: '法術', terrain: '地形効果', term: '用語',
};

// ---------------------------------------------------------------- 大まかな説明

export interface Summary {
  /** 動き・役割 */
  role: string;
  /** 成り（リッチルール） */
  promo: string;
  /** 王位を持っているとき */
  royal: string;
}

export const SUMMARY: Record<PieceId, Summary> = {
  FU: { role: '前へ1マスずつ進む先兵。数で並べて押し上げる。', promo: `最奥で【憧れ】：飛車・クイーン・ラージャ・エースなど${LONGING_POOL.length}種のどれかに変身。`, royal: '【目覚め】：一度だけ自陣で復活する（未発動なら憧れも発動）。' },
  KY: { role: '前へまっすぐ突進する。', promo: '最奥で「海霊」に（前・斜め・後ろへ突進）。', royal: '最初から海霊。味方を飛び越えて動け、跳んだ跡に「水脈」を残す。' },
  KE: { role: '前方へ跳ぶ。間の駒を飛び越えられる。', promo: '最奥で「山霊」に（縦にも横にも跳べる）。', royal: '最初から山霊。動いた跡に味方を回復する「実り」が生える。' },
  GI: { role: '前と斜めに動く守り手。', promo: '【献身】王駒の隣で契約し、王駒へのダメージを肩代わりする。', royal: '【鏡の使命】味方が多くのダメージを受けると、全員に装甲を付ける。' },
  KI: { role: '前・横・後ろに動ける守り手。', promo: '【灯篭】最初から、攻撃の代わりに味方を回復できる。', royal: '【灯の導き】味方の半数が傷つくと、全員を大きく回復する。' },
  HI: { role: '縦横に突進する主力。', promo: '最奥で「龍王」に（斜め1マスも動ける）。', royal: '【羽の王国】駒が減ってくると、羽の民（鷹・燕）を5体召喚する。' },
  KA: { role: '斜めに突進する主力。', promo: '最奥で「龍馬」に（縦横1マスも動ける）。', royal: '【鬼神の一撃】劣勢になると、2本の線を予告して盤の端まで切り裂く。' },
  OU: { role: '全方向へ1マス。将棋の王。', promo: '【調略】倒した敵を味方として復活させる。', royal: '【獅子の先制】試合開始と同時に、全ての敵へダメージを与える。' },
  BP: { role: '前へ進み、斜め前を攻撃する。', promo: '最奥で黒のナイト・ルーク・ビショップ・クイーンのどれかに。', royal: '【インナー・ボム】倒れると王位を味方に譲り、周りを爆破する。' },
  BN: { role: '桂馬跳びで8方向へ跳ぶ。', promo: '【開発】8回動くと技「跳弾」：攻撃が近くの敵へ跳ね返る。', royal: '【フルオート・タレット】自動で敵を撃つタレットを設置できる。' },
  BR: { role: '縦横に突進する。', promo: '【開発】8回動くと技「圧倒」：突進が強くなり、相手を押し出す。', royal: '【マキヅノ・インパクト】盤の端まで突っ込むと、落石を起こす。' },
  BB: { role: '斜めに突進する。', promo: '【開発】8回動くと技「壁蹴り」：盤の端で折り返して進める。', royal: '【シークレット・サーカス】突進で、すぐ横にいる敵も攻撃できる。' },
  BQ: { role: '全方向に突進する。', promo: '【手管】味方2体を「歯車」にして、互いに攻撃力を上げる。', royal: '【人形教典】歯車が4体に増え、主従ともHPが回復し続ける。' },
  BK: { role: '全方向へ1マス。チェス（黒）の王。', promo: '【月光】駒の数で負けているほど強く、勝っているほど弱くなる。', royal: '【夜の足音】夜が来ると、駒が倒れたマスが敵を傷つける暗闇になる。' },
  WP: { role: '前へ進み、斜め前を攻撃する。', promo: '最奥で白のナイト・ルーク・ビショップ・クイーンのどれかに。', royal: '【聖骸】倒れると動かない聖骸になり、周りの味方を癒やし続ける。' },
  WN: { role: '桂馬跳びで8方向へ跳ぶ。', promo: '【発見】8回動くと技「氷雨」：移動の途中のマスの敵を傷つける。', royal: '【クリスタル・ハイファイブ】駒を中継点にして、もう一度跳べる。' },
  WR: { role: '縦横に突進する。', promo: '【発見】8回動くと技「砲撃」：動かずに縦横の敵を撃てる。', royal: '【スタミナ・デリバリー】攻撃の要領で味方を回復・加速させる。' },
  WB: { role: '斜めに突進する。', promo: '【発見】8回動くと技「鎌鼬」：移動先の周りの敵を傷つける。', royal: '【マタタビ・アクロバット】移動するたび、残りの斜め3方向へ突風を飛ばす。' },
  WQ: { role: '全方向に突進する。', promo: '【お喋り】隣の味方が多いほど強く速く、少ないと弱くなる。', royal: '【無縫の稲妻】劣勢になると、溜めてから幅5マスの稲妻を放つ。' },
  WK: { role: '全方向へ1マス。チェス（白）の王。', promo: '【陽光】8方向の線上の味方が、待機するとHPを回復できる。', royal: '【朝の眼差し】朝が来ると、盤の外周が味方を回復する聖域になる。' },
  CP: { role: '前へ進み、斜め前を攻撃する。法力を持つ。', promo: '【開拓】最奥で「開拓地」になり、味方全員を速くする。', royal: '「カウレヤカ」に変身し、法術「喚起」でポーン格の速さを操る。' },
  CA: { role: '桂馬跳びで8方向へ跳ぶ。法力を持つ。', promo: '【神託】法力が満ちると法術「閃手」：駒をすり抜けて斬る。', royal: '「シュリガーラ」に変身。大技「閃撃」で縦一列を斬る。' },
  CG: { role: '8方向のちょうど2マス先へ跳ぶ。法力を持つ。', promo: '【神託】法力が満ちると法術「祭火」：2マス先へ火の玉を撃つ。', royal: '「バッルーカ」に変身。大技「劫火」で燃え続ける残火を残す。' },
  CR: { role: '縦横に突進する。法力を持つ。', promo: '【神託】法力が満ちると法術「操波」：両脇から波を走らせる。', royal: '「ラージャダーナ」に変身（全方向に突進）。大技「操海」で盤の端から大波。' },
  CM: { role: '斜めに1マス動く。法力を持つ。', promo: '【天啓】最初から法術「祝福」：周りの味方を回復する。', royal: '「ナーガ」に変身（曲がりながら最大3マス）。大技「祝宴」で盤に花畑。' },
  CK: { role: '全方向へ1マス。チャトランガの王。法力を持つ。', promo: '【天啓】最初から法術「神眼」：端まで進み、反対側へ抜けて攻撃する。', royal: '「デーヴァ」に変身（どこへでも瞬間移動）。大技「星喰い」で盤の端を消す。' },
  NU: { role: '持ち数2から成長し、数が増えるほど動ける向きが増える先兵。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  RS: { role: '前後に突進するか、斜めへ1マス。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  BS: { role: '左右に突進するか、斜めへ1マス。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  EL: { role: '桂馬跳びで8方向へ跳ぶか、前・左右へ1マス。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  TW: { role: '前後左右の2マス先へ跳ぶか、全方向へ1マス。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  TH: { role: '前・斜めの2マス先へ跳ぶか、全方向へ1マス。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  JK: { role: '全方向に突進する。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  AC: { role: '持ち数1から成長し、数が増えるほど動ける向きが増える。トランプの王。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  MD: { role: '前へ進み、斜め前を攻撃する。待機の代わりに鳴いて翻を上げる。', promo: '最奥で「赤牌」に（翻の基本値が2）。', royal: 'まだ無い（未定）。' },
  MJ: { role: '桂馬跳びで8方向へ跳ぶ。待機の代わりに鳴いて翻を上げる。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  MF: { role: '斜めに突進する。待機の代わりに鳴いて翻を上げる。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  MW: { role: '縦横に突進する。待機の代わりに鳴いて翻を上げる。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  MN: { role: '全方向へ1マス。待機の代わりに鳴いて翻を上げる。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  MS: { role: '全方向に突進する。麻雀の王。待機の代わりに鳴いて翻を上げる。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  FJ: { role: '前へ進み、斜め前を攻撃する。月は駒ごとに1〜12月のどれか。', promo: '最奥で「赤短」か「青短」に（半々）。', royal: 'まだ無い（未定）。' },
  FL: { role: '全方向のちょうど2マス先へ跳ぶ。6月の札。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  FD: { role: '桂馬跳びで8方向へ跳ぶ。10月の札。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  FB: { role: '縦横に突進する。7月の札。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  FM: { role: '前斜め左・左右・後斜め右へ1マスか2マス先へ跳ぶ（左右非対称）。8月の札。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  FC: { role: '前・前斜め右・後斜め左・後ろへ1マスか2マス先へ跳ぶ（左右非対称）。3月の札。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
  FS: { role: '全方向へ1マス。ただし直近3回の移動で使った向きへは動けない。花札の王。9月の札。', promo: 'まだ無い（未定）。', royal: 'まだ無い（未定）。' },
} as Record<PieceId, Summary>;

// ---------------------------------------------------------------- 成り・王位覚醒（詳細）

export interface AbilityText {
  name: string;
  /** 発動条件 */
  cond: string;
  /** 効果（箇条書き） */
  effect: string[];
  /** 効果に出てくる別の項目 */
  refs: Ref[];
}

const LAST = '相手陣営の最奥1列に到達したとき';
const ROYAL = '王位を得たとき（試合開始時を含む）';
const READY = (k: PieceId) => `すぐ（試合開始時、または【憧れ】などで${P(k)}になったとき）`;
const ACTIONS = `攻撃または移動を合計 ${RICH.exploitActions} 回行ったとき`;
const OUTNUMBERED = (n: number) => `味方の駒の数が、敵の駒の数より ${n} 以上少ないとき（どちらも王駒を含む）`;
const RULUM_FULL = '法力が初めて上限に達したとき';
const SAGE = (spell: SpellId, big: SpellId, oracle: string) =>
  `【${oracle}】で法術「${SPELLS[spell].name}」を修得すると、あわせて大技「${SPELLS[big].name}」を修得する（王位を得る前に修得していれば、王位を得たときに修得する）`;
const r = (cat: Ref['cat'], ...ids: string[]): Ref[] => ids.map((id) => ({ cat, id }));

type Texts = { promo: Omit<AbilityText, 'name'>; royal: Omit<AbilityText, 'name'> };

const TEXTS: Partial<Record<PieceId, Texts>> = {
  FU: {
    promo: {
      cond: LAST,
      effect: [
        `次の${LONGING_POOL.length}種からランダムに1つになり、HPを最大HPの ${pct(RICH.longingHeal)} 回復する：${LONGING_NAMES.join('・')}（チェスの駒は黒・白のどちらか）`,
        'エースになったときは持ち数1から始まり、成長する（王位を持っているかどうかに関わらない）',
        'なった先の駒の成りは使えない。ただし王位を持っている歩兵なら使える（【献身】だけは王位を持っている間は使えない）',
      ],
      refs: [],
    },
    royal: {
      cond: '王位を持ったまま倒れたとき（1回だけ）',
      effect: [
        `最大HPの ${pct(RICH.reviveHp)} で、自陣の最も手前の列の中央に復活する（埋まっていれば、手前2列のなるべく手前・中央寄り）`,
        '【憧れ】が未発動なら、すぐに発動する',
      ],
      refs: [],
    },
  },
  KY: {
    promo: { cond: LAST, effect: ['「海霊」になる'], refs: r('form', 'SE') },
    royal: {
      cond: ROYAL,
      effect: [
        '【熟達】がすぐに発動する（海霊になる）',
        '王位を持っている間、移動で味方の駒を飛び越えられる（敵は越えられない。終点に駒がいるマスへは進めない）',
        '飛び越えた味方のいたマスに「水脈」が残る',
      ],
      refs: [...r('form', 'SE'), ...r('terrain', 'vein')],
    },
  },
  KE: {
    promo: { cond: LAST, effect: ['「山霊」になる'], refs: r('form', 'HS') },
    royal: {
      cond: ROYAL,
      effect: ['【熟達】がすぐに発動する（山霊になる）', '王位を持っている間、移動すると元いたマスに「実り」が生える'],
      refs: [...r('form', 'HS'), ...r('summon', 'FR')],
    },
  },
  GI: {
    promo: {
      cond: '味方の王駒の隣に着いたとき（自身が王位を持っている間は使えない）',
      effect: [
        `その王駒と契約し、自身の最大HPとHPが ${RICH.devotionBonus} 増える`,
        '以後、その王駒が受けるダメージは全て自身が代わりに受ける（自身のHPを超えた分は消える）',
        'どちらかが倒れる・寝返るなどすると契約は切れ、別の銀将が改めて契約できる。王駒を守れる銀将は同時に1体だけ',
        '二人王冠モードでは、契約できる王駒のうち近い方（同じ距離なら残りHPの少ない方）と契約する。王駒1体につき銀将1体まで',
      ],
      refs: [],
    },
    royal: {
      cond: `味方全体の被ダメージの合計が ${RICH.mirrorDamage} に達したとき`,
      effect: [`味方全員に「装甲」を ${RICH.armorCount} 枚付ける`],
      refs: r('term', 'armor'),
    },
  },
  KI: {
    promo: {
      cond: READY('KI'),
      effect: ['攻撃の代わりに「回復」も選べるようになる', `回復：移動先に傷ついた味方がいれば、そのHPを ${RICH.lamplightHeal} 回復する（攻撃と同じく、その場から動かない）`],
      refs: [],
    },
    royal: {
      cond: `ポーン格を除く味方（自身を含む）の ${pct(RICH.glowRatio)} 以上が、HP ${pct(RICH.glowWoundedHp)} 以下になったとき`,
      effect: [`味方全員のHPを、最大HPの ${pct(RICH.glowHeal)} 回復する`],
      refs: r('term', 'pawn'),
    },
  },
  HI: {
    promo: { cond: LAST, effect: ['「龍王」になる'], refs: r('form', 'RY') },
    royal: {
      cond: `盤上の駒が合計 ${RICH.wingdomPopulation} 体以下になったとき`,
      effect: [`盤上のランダムな空きマスに、味方として「羽の民」を ${RICH.wingCount} 体召喚する`, '羽の民は1体ごとに「鷹」か「燕」のどちらかになる'],
      refs: r('summon', 'TK', 'TB'),
    },
  },
  KA: {
    promo: { cond: LAST, effect: ['「龍馬」になる'], refs: r('form', 'UM') },
    royal: {
      cond: OUTNUMBERED(RICH.onslaughtDeficit),
      effect: [
        '自身のいるマスを通る4本の線（前後・左右・2本の斜め）から、線上の敵が多い2本を選んで予告する（自身は予告の間も動ける）',
        '予告した瞬間に線上にいた敵は「竦み」、斬撃まで行動ゲージが止まる',
        `${RICH.onslaughtDelay} 秒後、その2本を盤の端から端まで切り裂き、線上の敵全てに ${RICH.onslaughtDamage} ダメージ`,
        `1試合に ${RICH.comebackUses} 回まで。2回目は、切り裂いてから ${RICH.comebackRearm} 秒以上経ってまだ条件を満たしていれば発動する`,
      ],
      refs: [],
    },
  },
  OU: {
    promo: {
      cond: RICH.headhuntKills > 1 ? `敵を合計 ${RICH.headhuntKills} 体倒したとき` : '敵を倒したとき',
      effect: [
        `倒した敵を、自陣営の駒としてHP ${pct(RICH.headhuntHp)} でその場に復活させる（成りの使用状況は引き継ぐ）`,
        '王駒と、倒れたときに発動する能力を持つ駒（歩兵・黒のポーン・白のポーン）は対象外。その場合は、次に倒した対象にできる駒で発動する',
      ],
      refs: [],
    },
    royal: { cond: ROYAL, effect: [`全ての敵に、それぞれの最大HPの ${pct(RICH.lionDamage)} のダメージを与える`], refs: [] },
  },
  BP: {
    promo: { cond: LAST, effect: ['黒のナイト・ルーク・ビショップ・クイーンのいずれか（ランダム）になる', 'なった先の駒の成りは使えない'], refs: [] },
    royal: {
      cond: '王位を持ったまま倒れたとき',
      effect: [
        '王位を、最も価値が高く残りHPの多い味方に譲る',
        `自身は ${RICH.bombDelay} 秒後に爆発し、周囲5×5マスの敵全てに ${RICH.bombDamage} ダメージ`,
        '譲った結果、王駒以外の味方が残っていなければ、その時点で負けになる',
        '二人王冠モードでは、もう1体の王駒と、それと同名（配置したときの駒種が同じ）の駒には譲らない',
      ],
      refs: [],
    },
  },
  BN: {
    promo: { cond: ACTIONS, effect: ['技「跳弾」を修得する'], refs: r('technique', 'ricochet') },
    royal: {
      cond: ROYAL,
      effect: [
        '王位を持っている間、移動・攻撃の代わりに「タレット設置」ができる：自身から桂馬跳びの位置の空きマスに「タレット」を置く',
        `同時に置けるのは ${RICH.turretMax} 体まで。自分のタレットが壊されてから ${RICH.turretCooldown} 秒経つと再設置できる`,
        '「跳弾」を修得していれば、タレットの攻撃でも跳弾が起きる',
      ],
      refs: [...r('summon', 'TR'), ...r('technique', 'ricochet')],
    },
  },
  BR: {
    promo: { cond: ACTIONS, effect: ['技「圧倒」を修得する'], refs: r('technique', 'overwhelm') },
    royal: {
      cond: ROYAL,
      effect: [
        '王位を持っている間、一度に2マス以上移動して、その終点から移動の方向に1マス先が盤の外なら「崩落」が起きる',
        '「圧倒」を修得していれば、2マス以上進んだ突進攻撃で相手を押し出したときにも崩落が起きる',
        `崩落：盤上のランダムな ${RICH.rockCells} マスに落石が起き、そこにいる敵に ${RICH.rockDamage} ダメージ`,
      ],
      refs: r('technique', 'overwhelm'),
    },
  },
  BB: {
    promo: { cond: ACTIONS, effect: ['技「壁蹴り」を修得する'], refs: r('technique', 'wallKick') },
    royal: {
      cond: ROYAL,
      effect: [
        '王位を持っている間、1マス以上進む突進攻撃で、本来のマス（終点の斜め前）の代わりに、本来のマスと終点のどちらにも隣接する2マスにいる敵も攻撃できる（スナップ）',
        '「壁蹴り」を修得していれば、スナップした敵を壁にして折り返せる（もう一方のずれた位置が空いているときだけ。壁蹴りは1回の移動で1回まで）。折り返した後も進み続け、先にいる敵にも突進攻撃できる',
      ],
      refs: r('technique', 'wallKick'),
    },
  },
  BQ: {
    promo: {
      cond: READY('BQ'),
      effect: [
        `自身を除く味方からランダムに ${RICH.wilesCogs} 体を選んで「歯車」にし、自身はその「主人」になる`,
        `歯車は攻撃力が ${pct(RICH.cogAtk)} 増える。主人は生きている歯車1体につき攻撃力が ${pct(RICH.masterAtkPerCog)} 増える`,
        `歯車を失う（倒れる・寝返るなど）たびに、主人は最大HPの ${pct(RICH.cogLossDamage)} のダメージを受ける。歯車は補充しない`,
      ],
      refs: r('term', 'cogs'),
    },
    royal: {
      cond: ROYAL,
      effect: [
        `【手管】の歯車を ${RICH.dolledCogs} 体にする（【手管】を使用済みなら、生きている歯車が ${RICH.dolledCogs} 体になるまで補充する）`,
        '歯車になった駒は、成り条件を無視して成りが発動する',
        `主人と歯車は、毎秒 ${RICH.dolledRegen} ずつHPが回復し続ける`,
      ],
      refs: r('term', 'cogs'),
    },
  },
  BK: {
    promo: {
      cond: READY('BK'),
      effect: [
        '攻撃力と行動ゲージの溜まる速さが、駒の数の差で変わる（どちらも王駒を含む）。互角なら等倍',
        `負けているとき：差1つごとに ×${RICH.lunarGrowth}（掛け合わせ、最大 ×${RICH.lunarCap}）`,
        `勝っているとき：差1つごとに ${pct(RICH.lunarPerLead)} 下がる（最小 ×${RICH.lunarFloor}）`,
      ],
      refs: r('term', 'count'),
    },
    royal: {
      cond: ROYAL,
      effect: [
        `王位を持っている間、盤上に「夜」が訪れる（試合開始から ${RICH.phaseLength}〜${RICH.phaseLength * 2} 秒、${RICH.phaseLength * 3}〜${RICH.phaseLength * 4} 秒、…）`,
        '夜の間、それまでに駒（敵味方・駒種を問わない）が倒れたマスが「暗闇」になる',
      ],
      refs: r('terrain', 'darkness'),
    },
  },
  WP: {
    promo: { cond: LAST, effect: ['白のナイト・ルーク・ビショップ・クイーンのいずれか（ランダム）になる', 'なった先の駒の成りは使えない'], refs: [] },
    royal: { cond: '王位を持ったまま倒れたとき', effect: ['王位を持ったまま「聖骸」になる'], refs: r('form', 'HR') },
  },
  WN: {
    promo: { cond: ACTIONS, effect: ['技「氷雨」を修得する'], refs: r('technique', 'hail') },
    royal: {
      cond: ROYAL,
      effect: [
        '王位を持っている間、「跳躍」ができる：本来の移動先に駒（敵味方を問わない）がいても、そのマスを中継点にして、そこからもう1回の移動で空きマスへ抜けられるなら、その経路を通って移動する',
        `中継点の駒が敵なら ${RICH.relayDamage} ダメージ、味方なら ${RICH.relayHeal} 回復`,
        '「氷雨」を修得していれば、跳躍の2回の移動それぞれで氷雨が起きる',
      ],
      refs: r('technique', 'hail'),
    },
  },
  WR: {
    promo: { cond: ACTIONS, effect: ['技「砲撃」を修得する'], refs: r('technique', 'cannon') },
    royal: {
      cond: ROYAL,
      effect: [
        '王位を持っている間、敵への攻撃と同じ方法で、味方に「配達」できる',
        `配達された味方はHPが ${RICH.deliveryHeal} 回復し（突進の要領なら1マス進むごとに ${pct(RICH.deliveryPerCell)} 増える）、${RICH.deliveryDuration} 秒間、行動ゲージが ×${RICH.deliveryHaste} で溜まる`,
        '「砲撃」を修得していれば、砲撃の要領でも配達できる（距離による増加は無い）',
      ],
      refs: r('technique', 'cannon'),
    },
  },
  WB: {
    promo: { cond: ACTIONS, effect: ['技「鎌鼬」を修得する'], refs: r('technique', 'gale') },
    royal: {
      cond: ROYAL,
      effect: [
        '王位を持っている間、移動（突進攻撃での移動を含む）すると、移動の始点で「風影」が起きる',
        '風影：斜め4方向のうち移動した向き以外の3方向へ、移動したのと同じ距離だけ突風が飛ぶ',
        `突風は最初に当たった駒で止まり、それが敵なら ${RICH.gustDamage} ダメージ（突風が1マス進むごとに ${pct(RICH.gustPerCell)} 増える）`,
      ],
      refs: [],
    },
  },
  WQ: {
    promo: {
      cond: READY('WQ'),
      effect: [
        `隣接8マスにいる味方の数で、攻撃力と行動ゲージの溜まる速さが変わる：${RICH.chattyBase} 体で等倍、1体増えるごとに ${pct(RICH.chattyPerAlly)} 上がり、1体減るごとに ${pct(RICH.chattyPerAlly)} 下がる`,
        '突進攻撃は、始点での味方の数で決まる',
      ],
      refs: [],
    },
    royal: {
      cond: OUTNUMBERED(RICH.unleashDeficit),
      effect: [
        `${RICH.unleashDelay} 秒間溜めてから、上下左右のうち範囲内の敵が最も多い向き（同数なら味方が少ない向き、それも同じなら盤面の中央側）へ、幅 ${RICH.unleashWidth} マスの「稲妻」を盤の端まで放つ`,
        `溜め始めてから ${RICH.unleashFree} 秒間は移動でき、向きもそのつど選び直す。残りの時間はその場で溜め、向きは変わらない`,
        `範囲内の全ての駒（敵味方を問わない）に、中央の3列は ${RICH.unleashDamage}、両端の1列ずつは ${RICH.unleashEdgeDamage} のダメージ。放った後 ${RICH.unleashStiff} 秒間は動けない`,
        `1試合に ${RICH.comebackUses} 回まで。2回目は、放ってから ${RICH.comebackRearm} 秒以上経ってまだ条件を満たしていれば溜め始める`,
      ],
      refs: [],
    },
  },
  WK: {
    promo: {
      cond: READY('WK'),
      effect: [
        `自身から見て8方向（前後・左右・斜め）の線上にいる味方は、盤の端まで（途中に駒がいても）「待機」するとHPが回復する（待機1秒あたり最大HPの ${pct(RICH.sunshineRate)}）`,
        `そのたびに自身も、回復した量の ${pct(RICH.sunshineShare)} を回復する`,
      ],
      refs: [],
    },
    royal: {
      cond: ROYAL,
      effect: [
        `王位を持っている間、盤上に「朝」が訪れる（試合開始から ${RICH.phaseLength * 2}〜${RICH.phaseLength * 3} 秒、${RICH.phaseLength * 4}〜${RICH.phaseLength * 5} 秒、…。開始直後の ${RICH.phaseLength} 秒間は来ない）`,
        '朝の間、盤の外周のマスが「聖域」になる',
      ],
      refs: r('terrain', 'sanctuary'),
    },
  },
  CP: {
    promo: { cond: LAST, effect: ['「開拓地」になる'], refs: r('form', 'CV') },
    royal: { cond: ROYAL, effect: ['「カウレヤカ」になる', '法術「喚起」を修得する'], refs: [...r('form', 'KL'), ...r('spell', 'evoke')] },
  },
  CA: {
    promo: { cond: RULUM_FULL, effect: ['法術「閃手」を修得する'], refs: [...r('spell', 'slash'), ...r('term', 'rulum')] },
    royal: { cond: ROYAL, effect: ['「シュリガーラ」になる', SAGE('slash', 'strike', '神託')], refs: [...r('form', 'SG'), ...r('spell', 'strike')] },
  },
  CG: {
    promo: { cond: RULUM_FULL, effect: ['法術「祭火」を修得する'], refs: [...r('spell', 'blaze'), ...r('term', 'rulum')] },
    royal: { cond: ROYAL, effect: ['「バッルーカ」になる', SAGE('blaze', 'inferno', '神託')], refs: [...r('form', 'BH'), ...r('spell', 'inferno')] },
  },
  CR: {
    promo: { cond: RULUM_FULL, effect: ['法術「操波」を修得する'], refs: [...r('spell', 'torrent'), ...r('term', 'rulum')] },
    royal: { cond: ROYAL, effect: ['「ラージャダーナ」になる', SAGE('torrent', 'tide', '神託')], refs: [...r('form', 'RD'), ...r('spell', 'tide')] },
  },
  CM: {
    promo: { cond: READY('CM'), effect: ['法術「祝福」を修得する'], refs: [...r('spell', 'bless'), ...r('term', 'rulum')] },
    royal: { cond: ROYAL, effect: ['「ナーガ」になる', `【天啓】で法術「${SPELLS.bless.name}」を修得していれば、あわせて大技「${SPELLS.bloom.name}」を修得する`], refs: [...r('form', 'NA'), ...r('spell', 'bloom')] },
  },
  CK: {
    promo: { cond: READY('CK'), effect: ['法術「神眼」を修得する'], refs: [...r('spell', 'gate'), ...r('term', 'rulum')] },
    royal: { cond: ROYAL, effect: ['「デーヴァ」になる', '法術「神眼」と大技「星喰い」を修得する'], refs: [...r('form', 'DV'), ...r('spell', 'gate', 'worldCut')] },
  },
};

/** 駒種の成り・王位覚醒の詳しい説明（リッチルール） */
export function abilityTexts(kind: PieceId): { promo: AbilityText | null; royal: AbilityText | null } {
  const t = TEXTS[kind];
  const p = promotionOf('rich', kind), a = awakeningOf('rich', kind);
  return {
    promo: t && p ? { name: p.name, ...t.promo } : null,
    royal: t && a ? { name: a.name, ...t.royal } : null,
  };
}

// ---------------------------------------------------------------- 独立した項目

export interface Entry {
  id: string;
  name: string;
  /** 出どころ（どの駒のどの能力で現れるか） */
  from?: string;
  text: string[];
  /** 駒の項目なら、その駒（動きの図・性能を出す） */
  piece?: PieceId;
  /** 法術なら、その法術 */
  spell?: SpellId;
  refs?: Ref[];
}

const forms: Entry[] = [
  { id: 'SE', piece: 'SE', name: P('SE'), from: '香車の成り（【熟達】）', text: ['前・前斜め・後斜め・後ろへ突進する（左右には動けない）。'] },
  { id: 'HS', piece: 'HS', name: P('HS'), from: '桂馬の成り（【熟達】）', text: ['前後2マス＋左右1マス、または左右2マスの位置へ跳躍する。'] },
  { id: 'RY', piece: 'RY', name: P('RY'), from: '飛車の成り（【龍化】）', text: ['前後左右へ突進、または斜めへ1マス。'] },
  { id: 'UM', piece: 'UM', name: P('UM'), from: '角行の成り（【龍化】）', text: ['斜めへ突進、または前後左右へ1マス。'] },
  { id: 'KL', piece: 'KL', name: P('KL'), from: 'パダーティの王位覚醒（【名犬】）', text: ['前後左右へ突進、または (2,2)(2,1)(1,2) の位置へ跳躍する。'] },
  { id: 'SG', piece: 'SG', name: P('SG'), from: 'アシュヴァの王位覚醒（【牙の寵愛】）', text: ['桂馬跳び8方向へ跳躍、または前後左右へ1マス。'] },
  { id: 'BH', piece: 'BH', name: P('BH'), from: 'ガジャの王位覚醒（【爪の寵愛】）', text: ['前後左右・斜めのちょうど2マス先へ跳躍、または斜めへ1マス。'] },
  { id: 'RD', piece: 'RD', name: P('RD'), from: 'ラタの王位覚醒（【釘の寵愛】）', text: ['前後左右・斜めへ突進する（クイーンと同じ）。'] },
  { id: 'NA', piece: 'NA', name: P('NA'), from: 'マントリの王位覚醒（【棘の加護】）', text: ['前後・左右・斜めへ1マスずつ、1回の移動で1〜3回続けて動ける（同じ向きは1回の移動に1回まで。経路は全て空きマスでなければならない）。', '攻撃は隣接8マス。'] },
  { id: 'DV', piece: 'DV', name: P('DV'), from: 'ラージャの王位覚醒（【理への到達】）', text: [`盤上の任意の空きマスへ瞬間移動できる（移動のみ。瞬間移動した後は、行動ゲージが ${RICH.warpFactor} 倍の時間をかけて溜まる）。`, '攻撃は前後・左右・斜めの2マス先と、桂馬跳びの位置。'] },
  { id: 'HR', piece: 'HR', name: P('HR'), from: '白のポーンの王位覚醒（【聖骸】）', text: ['動かず、攻撃もしない。', `周囲5×5マスの味方を毎秒 ${RICH.remainsHeal} 回復し、範囲内の敵の行動ゲージの溜まりを ${pct(RICH.remainsSlow)} に遅くする。`] },
  { id: 'CV', piece: 'CV', name: P('CV'), from: 'パダーティの成り（【開拓】）', text: ['攻撃されず、駒の数にも数えない。', `開拓地1つにつき、味方全員の行動ゲージが ${pct(RICH.cultivateHaste)} 速く溜まる。法力を持つ味方は、法力を得るときに ${pct(RICH.cultivateRulum)} の確率で一度に2得る（どちらも重なる）。`], refs: r('term', 'rulum') },
  { id: 'TO', piece: 'TO', name: P('TO'), from: '歩兵の成り（スタンダードルール）', text: ['金将と同じ動き。'] },
  { id: 'NY', piece: 'NY', name: P('NY'), from: '香車の成り（スタンダードルール）', text: ['金将と同じ動き。'] },
  { id: 'NK', piece: 'NK', name: P('NK'), from: '桂馬の成り（スタンダードルール）', text: ['金将と同じ動き。'] },
  { id: 'NG', piece: 'NG', name: P('NG'), from: '銀将の成り（スタンダードルール）', text: ['金将と同じ動き。'] },
  {
    id: 'MR', piece: 'MR', name: P('MR'), from: '筒子の成り（最奥1列に到達したとき）',
    text: [
      '前・前斜め・後斜めへ1マス（銀将と同じ動き）。',
      `翻の基本値が ${PIECES.MR.han}（鳴かなくても攻撃力が ${pct(hanFactor(PIECES.MR.han!))}）。鳴きによる翻の増減はこの ${PIECES.MR.han} に足される。`,
      '色は元の駒（筒子）と同じ白のまま。成る前に鳴いた効果は、成った後も残る。',
    ],
    refs: r('term', 'naki'),
  },
  {
    id: 'FA', piece: 'FA', name: P('FA'), from: '素札の成り（最奥1列に到達したとき。青短と半々）',
    text: [
      '前方・前斜め右・後斜め左・後方へ1マス（桜に幕の1マス版）。',
      '月は元の素札の月のまま。',
    ],
    refs: r('term', 'month', 'direction'),
  },
  {
    id: 'FO', piece: 'FO', name: P('FO'), from: '素札の成り（最奥1列に到達したとき。赤短と半々）',
    text: [
      '前斜め左・左右・後斜め右へ1マス（芒に月の1マス版）。',
      '月は元の素札の月のまま。',
    ],
    refs: r('term', 'month', 'direction'),
  },
];

const summons: Entry[] = [
  { id: 'FR', piece: 'FR', name: P('FR'), from: '桂馬の王位覚醒（【果樹の宴】）', text: ['王位を持つ桂馬（山霊）が移動すると、元いたマスに生える。マスを占有するが、攻撃されず、駒の数にも数えない。', `${RICH.fruitInterval} 秒ごとに ${RICH.fruitTicks} 回、上下左右の味方のHPを ${RICH.fruitHeal} 回復してから消える。`] },
  { id: 'TR', piece: 'TR', name: P('TR'), from: '黒のナイトの王位覚醒（【フルオート・タレット】）', text: ['移動せず、桂馬跳びの位置にいる敵からランダムに1体を攻撃する（いなければ待機）。', '駒の数には数えないが、攻撃でき、壊すと撃破に数える。'] },
  { id: 'TK', piece: 'TK', name: P('TK'), from: '飛車の王位覚醒（【羽の王国】）で召喚される羽の民', text: ['前後左右へ突進する。最大HPはかなり低いが、攻撃力は少し高い。'] },
  { id: 'TB', piece: 'TB', name: P('TB'), from: '飛車の王位覚醒（【羽の王国】）で召喚される羽の民', text: ['斜めへ突進する。最大HPはかなり低いが、攻撃力は少し高い。'] },
];

const techniques: Record<Technique, Entry> = {
  ricochet: { id: 'ricochet', name: '跳弾', from: '黒のナイトの成り（【開発】）', text: [`攻撃が当たると、当たったマスから桂馬跳びの位置にいる敵からランダムに1体を選び、本体の攻撃の ${pct(RICH.ricochetRatio)} のダメージを与える。`] },
  overwhelm: { id: 'overwhelm', name: '圧倒', from: '黒のルークの成り（【開発】）', text: [`1マス以上進んでから当てる突進攻撃で、ダメージが ${pct(RICH.overwhelmBonus)} 増え、当たった駒を突進と同じ方向へ1マス押し出す（押し出す先に駒がいるか盤の外なら押し出さない）。`] },
  wallKick: { id: 'wallKick', name: '壁蹴り', from: '黒のビショップの成り（【開発】）', text: ['移動と突進攻撃で、盤の端のマスで1回だけ、くの字に折り返して進める。'] },
  hail: { id: 'hail', name: '氷雨', from: '白のナイトの成り（【発見】）', text: [`移動すると、移動前のマスから移動後のマスへ向かうS字の角にあたる2マスにいる敵全てに ${RICH.hailDamage} ダメージを与える。`] },
  cannon: { id: 'cannon', name: '砲撃', from: '白のルークの成り（【発見】）', text: [`行動として「砲撃」も選べる：その場から動かずに、上下左右それぞれで最も近くにいる駒が敵なら、その駒に ${RICH.cannonDamage} ダメージを与える（距離によらず一定。手前の駒を越えては撃てない）。`] },
  gale: { id: 'gale', name: '鎌鼬', from: '白のビショップの成り（【発見】）', text: [`移動（突進攻撃での移動を含む）すると、移動の終点の上下左右4マスにいる敵全てに小さなダメージ（基本 ${RICH.galeBase}。突進と同じく移動距離に応じて増える）を与える。`] },
};

const spellText: Record<SpellId, string[]> = {
  evoke: [`敵の全てのポーン格の行動ゲージの溜まりを ${pct(1 - RICH.evokeSlow)} 遅くし、自身を除く味方の全てのポーン格の行動ゲージの溜まりを ${pct(RICH.evokeHaste - 1)} 速くする（${RICH.evokeDuration} 秒間。使い直すと時間が延びる）。`, '王位を持っているポーン格は対象外。'],
  slash: [`前後・左右・斜めのいずれかへ ${RICH.slashDist} マス進んだ先が空いていれば、途中の駒を通り抜けてそこへ移動する。`, `通り抜けた ${RICH.slashDist - 1} マスにいる敵全てに ${RICH.slashDamage} ダメージ。`],
  strike: [`前後・左右・斜めのいずれかへ ${RICH.strikeDist} マス進んだ先が空いていれば、途中の駒を通り抜けてそこへ移動する。`, `移動の線を盤の端から端まで前後へ伸ばし、その線上の敵全てに ${RICH.strikeDamage} ダメージ。`],
  blaze: ['前後・左右・斜めのいずれかの2マス先を「着弾点」、その斜め4マスを「飛び火点」とする。自身は動かない。', `着弾点の敵に ${RICH.blazeCore}、飛び火点の敵全てに ${RICH.blazeSpark} ダメージ。`],
  inferno: ['前後・左右・斜めのいずれかの2マス先を「着弾点」、その前後左右4マスを「飛び火点」とする。自身は動かない。', `着弾点の敵に ${RICH.blazeCore}、飛び火点の敵全てに ${RICH.blazeSpark} ダメージ。`, '着弾点と飛び火点には試合の終わりまで「残火」が残る。'],
  torrent: ['前後左右のいずれかの向きを選び、自身の両脇（向きに対して垂直な隣の2マス）からその向きへ波を走らせる。', `波は最初に当たった駒で止まり、それが敵なら ${RICH.torrentDamage} ダメージ（波が1マス進むごとに ${pct(RICH.torrentPerCell)} 増える。発生点の上の敵にも当たる）。味方に当たると消える。`],
  tide: [`前後左右のいずれかの向きを選び、その反対側の盤の端の全てのマスからその向きへ波を走らせる。波は発生点から ${RICH.tideDamage.length - 1} マス先まで届く。`, `波は最初に当たった駒で止まり、それが敵なら、発生点からの距離 0〜${RICH.tideDamage.length - 1} に応じて ${RICH.tideDamage.join('／')} ダメージ。味方（自身を含む）に当たると消える。`],
  bless: ['自身は動かない。', `自身と、最短距離1（前後左右の移動で数え、斜めは考えない）のマスにいる味方を ${RICH.blessLarge}、最短距離2のマスにいる味方を ${RICH.blessMedium} 回復する。`],
  bloom: [`盤上のランダムな空きマス ${RICH.bloomCount} 個（それまでに自分の花畑が消費された数だけ減る）に「花畑」を咲かせる。前回の祝宴の花畑は消える（消費には数えない）。自身は動かない。`],
  gate: ['前後・左右・斜めのいずれかへ進めるだけ進む。盤の端に着いたら、反対側の端へ瞬間移動して、同じ向きにもう一度進めるだけ進む（瞬間移動は1回まで。瞬間移動先に駒がいれば端で止まる）。', `止まったマスの進む向きの隣に敵がいれば、${RICH.gateDamage} ダメージ（距離による補正は無い）。敵がいなくても移動として使える。`, `移動したマス数（最大 ${RICH.gateStiffCap}）に応じて、突進と同じ硬直がある。`],
  worldCut: [
    `「縦」（画面の上下の端の行）か「横」（画面の左右の端の列）を選ぶ。そのマスが黒く点滅し、${RICH.cutDelay} 秒後に盤から消える（どの地形効果よりも強く、そこにあった地形効果も消える）。`,
    `消えたマスにいた駒は、敵味方を問わず、成りが未発動のポーン格・開拓地・実りなら倒れた扱いで消え、それ以外は ${RICH.cutDamage} ダメージを受けてから新しい盤の近くの空きマスへ移される。王位を持っている駒（自身を含む）はダメージを受けずに移されるだけ。`,
    `王駒1体につき1試合 ${RICH.cutPerKing} 回まで。縦・横はそれぞれ両陣営あわせて ${RICH.cutPerAxis} 回まで（盤は最小 5×5 まで縮む）。`,
    '盤の端を参照する全ての効果（最奥1列・【目覚め】の復活位置・壁蹴り・崩落・聖域・操海・神眼など）は、新しい盤の端を使う。移された駒が新しい最奥1列にいれば、成りがその場で発動する。',
  ],
};
const spellRefs: Partial<Record<SpellId, Ref[]>> = {
  evoke: r('term', 'pawn'), inferno: r('terrain', 'embers'), bloom: r('terrain', 'flowers'), worldCut: r('term', 'pawn'),
};

/** その法術を修得する駒と能力 */
function spellSource(id: SpellId): string {
  const out: string[] = [];
  for (const k of PLACEABLE_IDS) {
    const p = promotionOf('rich', k), a = awakeningOf('rich', k);
    if (p?.spell === id) out.push(`${P(k)}の成り（【${p.name}】）`);
    if (a?.spell === id || a?.bigSpell === id) out.push(`${P(k)}の王位覚醒（【${a.name}】）`);
  }
  return out.join('・');
}

const spells: Entry[] = (Object.keys(spellText) as SpellId[]).map((id) => ({
  id, spell: id, name: SPELLS[id].name, from: spellSource(id), text: spellText[id], refs: spellRefs[id],
}));

const terrains: Entry[] = [
  { id: 'vein', name: '水脈', from: '香車の王位覚醒（【海峡渡り】）', text: [`王位を持つ香車が飛び越えた味方のマスに ${RICH.veinDuration} 秒残る。`, `敵がそのマスで止まると ${RICH.veinDamage} ダメージを与えて消える（通り過ぎるだけでは反応しない）。敵のAIには見えない。`] },
  { id: 'darkness', name: '暗闇', from: '黒のキングの王位覚醒（【夜の足音】）', text: ['夜の間、それまでに駒が倒れたマスが暗闇になる。', `移動・突進・押し出しでそのマスに入った敵に、それまでに倒れた駒の総数 × ${RICH.darknessPerFall} のダメージを1回だけ与える。一度でも敵にダメージを与えたマスは、以後の夜には暗闇にならない。`] },
  { id: 'sanctuary', name: '聖域', from: '白のキングの王位覚醒（【朝の眼差し】）', text: ['朝の間、盤の外周のマスが聖域になる。', `移動・突進でそのマスに入った味方のHPを、最大HPの ${pct(RICH.sanctuaryHeal)} 回復する。HPが減っていない駒と、同じ朝のうちに聖域で回復した駒には反応しない。一度でも味方を回復したマスは、以後の朝には聖域にならない。`] },
  { id: 'embers', name: '残火', from: 'ガジャの大技「劫火」', text: [`試合の終わりまで残り、敵が移動・突進・押し出しで入るたびに ${RICH.emberDamage} ダメージを与える。`, '他の地形効果（水脈・暗闇・聖域）を上書きし、他の地形効果（相手の残火を含む）には上書きされない。'] },
  { id: 'flowers', name: '花畑', from: 'マントリの大技「祝宴」', text: [`試合の終わりまで残る。味方が移動・突進・押し出しで入ると消費されて ${RICH.flowerHeal} 回復し、敵が入ると消費されて ${RICH.flowerDamage} ダメージを受ける。`, '他の地形効果（水脈・暗闇・聖域・相手の花畑）を上書きするが、残火のマスには咲かない。'] },
];

const rulumList = (Object.entries(RULUM_MAX) as [PieceId, number][]).filter(([k]) => PLACEABLE_IDS.includes(k)).map(([k, v]) => `${P(k)} ${v}`).join('・');
const terms: Entry[] = [
  { id: 'royal', name: '王駒・王位', text: [`各チームに1体ずつの、倒されると負けになる駒。王駒であることは駒種とは別の「王位」として扱い、王位を持つ駒は最大HPに +${ROYAL_HP_BONUS} の補正を受ける。成っても王位は引き継ぐ。`, '王駒以外の駒が全て倒れても負けになる。', '1回の行動・爆発・稲妻・斬撃などで両チームが同時に負けの条件を満たしたら、引き分け（相打ち）になる。', 'リッチルールでは、どの駒種でも王駒にでき、王位を持つと駒種ごとの「王位覚醒」が働く。', '二人王冠モード（お遊び用）：1チームに王駒を2体まで指定できる（同名の駒は不可）。王駒が2体とも倒れるか、生き残りが王駒1体だけになると負け（王駒が2体とも残っていれば、王駒だけでも戦い続ける）。数値は通常と同じ。'] },
  {
    id: 'direction', name: '向き',
    text: [
      '駒の動きは、駒から見た向きで決まる。前は敵陣の方向、右・左は駒が前を向いたときの右手・左手。',
      '右チームの駒は、左チームの駒を盤上で180度回した向きになる（桜に幕などの左右非対称な動きも同じ）。',
      '図鑑の動きの図は、左チームの駒として描いている（右が前方・下が駒の右手）。',
    ],
  },
  { id: 'count', name: '駒の数', text: ['勝敗や【月光】【鬼神の一撃】【無縫の稲妻】などで数える駒の数。開拓地・実り・タレット・爆発待ちの駒は数えない。'] },
  {
    id: 'standing', name: '地位',
    text: [
      '駒種ごとに決まっている格付けのタグ。実際の強さや活躍とは必ずしも一致しない。',
      ...STANDING_ORDER.map((st) => `${STANDING_LABEL[st]}：${kindsOfStanding(st).map(P).join('・')}`),
      '成り先・変身先・召喚物は地位を持たない（成ると元の地位から外れる）。',
    ],
    refs: r('term', 'pawn'),
  },
  {
    id: 'holding', name: '持ち数・成長',
    text: [
      `${P('AC')}と${P('NU')}が持つ数。初期値は${P('AC')} ${PIECES.AC.countStart}・${P('NU')} ${PIECES.NU.countStart}。${growthText()}に「成長」して1増える（最大 ${COUNT_MAX}）。`,
      '持ち数で変わるのは動き方（＝攻撃できるマス）だけで、HP・攻撃力・行動間隔は変わらない。持ち数ごとの動き方は、トランプの各数の札のスートの並びがモチーフ。',
      `持ち数 11〜13 の動きは${P('EL')}・${P('TW')}・${P('TH')}と同じ。2マス先への動きは全て跳躍（間の駒を飛び越える）。`,
      'どちらのルールでも使う。【調略】で寝返っても持ち数は引き継ぐ。【憧れ】でエースになった歩兵は持ち数1から。',
    ],
  },
  {
    id: 'naki', name: '鳴き・翻・色',
    text: [
      `翻（Han）：麻雀の駒が持つ「価値」。基本値は 1（${P('MR')}は ${PIECES.MR.han}）。翻が 1 より高いと攻撃力が上がり、低いと下がる（翻1つにつき ${pct(NAKI.atkPerHan)}。翻2 で ${pct(hanFactor(2))}・翻3 で ${pct(hanFactor(3))}・翻0 で ${pct(hanFactor(0))}）。`,
      '鳴き：麻雀の駒だけが行える行動。麻雀の駒は待機できず、待機する場面では代わりに必ず鳴く（待機と同じく、行動間隔の半分の時間で次の行動に移る）。',
      `色：鳴くときだけ、駒の地位を色に読み替える（${STANDING_ORDER.map((st) => `${STANDING_LABEL[st]}＝${TILE_COLOR_LABEL[TILE_COLOR_OF[st]]}`).join('・')}。麻雀牌の絵柄の色がモチーフ）。駒そのものが色を持つわけではない。`,
      '鳴くと、自身と同じ行・同じ列それぞれで、自身と同じ色に読み替えられる駒（自身を含む。敵味方・流派を問わない）を数え、良い方の結果を採る：2体なら翻 +1、3体なら翻 +2、4体以上なら翻 −1、自分だけなら増減なし。',
      `結果は ${NAKI.duration} 秒続く。効果中にもう一度鳴くと新しい結果で上書きされる（増減なしの結果になれば、それまでの効果は消える）。`,
      '読み替えには元の駒（配置した駒）の地位を使うので、成っても変身しても王位を得ても変わらない。地位を持たない召喚物・設置物（実り・タレット・羽の民など）と、爆発待ちの駒は数えない。',
      `【憧れ】で麻雀の駒になった歩兵も、王位の有無に関わらず翻を持ち、待機の代わりに鳴く（鳴きでは元の歩兵の地位で${TILE_COLOR_LABEL.white}として数える）。`,
      '【調略】で寝返った駒は、鳴きの効果を引き継がない（翻は基本値に戻る）。',
      'どちらのルールでも使う。',
    ],
    refs: r('term', 'standing'),
  },
  {
    id: 'month', name: '月',
    text: [
      `試合開始から ${MONTH.seconds} 秒ごとに 1月→2月→…→12月→1月 と回る（開始時は1月）。花札の駒が盤上にいる間は、戦闘画面に今の月を出す。`,
      `花札の駒はそれぞれ月を持つ（${(['FS', 'FC', 'FM', 'FB', 'FD', 'FL'] as PieceId[]).map((k) => `${P(k)} ${PIECES[k].month}月`).join('・')}）。${P('FJ')}は駒ごとに1〜12月のどれかで、プリセット「花札風」では固定、それ以外ではランダム。`,
      `自身の月が回ってきた瞬間、敵味方を問わずその月の花札の駒が ${MONTH.duration} 秒間の強化を受ける（その月が過ぎても続く）。強化中は攻撃力が ${pct(MONTH.atk)}、行動ゲージの溜まる速さが ${pct(MONTH.haste)} 上がる。`,
      `【憧れ】で花札の駒になった歩兵も、その駒種の月を持つ。【調略】で寝返った駒は、月の強化を引き継がない。`,
      'どちらのルールでも使う。',
    ],
  },
  { id: 'pawn', name: 'ポーン格', text: [`地位の1つ。${PAWN_CLASS.map(P).join('・')}のこと。【灯の導き】の判定、「喚起」の対象、「星喰い」で消える駒などで区別される。`], refs: r('term', 'standing') },
  { id: 'rulum', name: '法力・法術', text: [`チャトランガの駒（と変身先）が持つ力。移動・攻撃するたびに1得る（法術を使った行動では得ない）。上限は駒ごとに決まっている（${rulumList}）。`, '法術は法力を払って使う特殊な行動。決まった法力を払う「小技」（成りで修得）と、上限まで溜まった法力を全て払う「大技」（王位覚醒で修得）がある。', '使った後は通常の行動間隔だけ待つ。移動を伴う法術は突進と同じく移動したマス数ぶんの硬直があり、大技はさらに1秒の硬直が加わる。'] },
  { id: 'armor', name: '装甲', from: '銀将の王位覚醒（【鏡の使命】）', text: [`攻撃を受けると1枚使い、ダメージを最大 ${RICH.armorBlock} 軽減する。${RICH.armorDuration} 秒で消える。`] },
  { id: 'cogs', name: '歯車・主人', from: '黒のクイーンの成り（【手管】）', text: ['黒のクイーン（主人）と、選ばれた味方（歯車）の関係。主人と歯車は紫の線で結ばれる。歯車が倒れる・寝返るなどすると関係は切れる。'] },
  { id: 'slide', name: '突進', text: ['飛車・ルーク・クイーンなどの「進めるだけ進む」動き。進んだマス数が多いほど攻撃のダメージが増え、そのぶん止まった後の硬直も長くなる。'] },
];

export const ENTRIES: Record<Exclude<CodexCat, 'kind'>, Entry[]> = {
  form: forms, summon: summons, technique: Object.values(techniques), spell: spells, terrain: terrains, term: terms,
};

export function findEntry(ref: Ref): Entry | undefined {
  return ENTRIES[ref.cat].find((e) => e.id === ref.id);
}
