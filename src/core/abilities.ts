// 「成り」と「王位覚醒」の定義（名前・発動条件・説明・数値）。
// 効果そのものの処理は battle.ts にある。
//
//   成り     … 各駒が1試合に1回まで。進み具合は成りゲージで見せる
//   王位覚醒 … 王駒になっている駒だけが1試合に1回まで（【鬼神の一撃】【無縫の稲妻】は2回まで）。進み具合は見せない
//   法術     … 成り・王位覚醒で修得し、法力（Rulum）を支払って何度でも使える特殊行動（チャトランガの駒）
//
// スタンダードルールでは従来の成り（最奥1列で promoteTo へ）だけが働き、王位覚醒は無い。
// リッチルールで内容が決まっていない駒種は、従来の成りを「通常の成り」として使う。
import { PIECES, kindsOfStanding, pieceDef, type PieceId } from './pieces';
import { bounds, boardWidth, farColumn, homeColumn } from './bounds';
import type { RuleSet, Team, Technique, Unit } from './types';

export type PromotionId =
  | 'standard' | 'longing' | 'promotion' | 'cultivate' | 'mastery' | 'dragonize'
  | 'devotion' | 'lamplight' | 'headhunt' | 'exploit' | 'explore' | 'wiles' | 'chatty'
  | 'lunarlight' | 'sunshine' | 'oracle' | 'revelation';
export type AwakeningId =
  | 'awakening' | 'innerBomb' | 'holyRemains' | 'goodBoy'
  | 'bonVoyage' | 'sweetsSeller' | 'wingdom' | 'onslaught'
  | 'mirror' | 'glow' | 'lion' | 'dolled' | 'unleash'
  | 'nocturne' | 'halo'
  | 'turret' | 'bullfight' | 'masquerade' | 'polarStar' | 'delivery' | 'crossKnock'
  | 'sageFang' | 'sageClaw' | 'sageNail' | 'thorn' | 'nirvana';

export interface PromotionInfo {
  id: PromotionId;
  name: string;
  en: string;
  /**
   * 発動条件：lastColumn＝相手陣営の最奥1列に到達／ready＝使えるようになったらすぐ（試合開始時、またはその駒種になったとき）／
   * adjacent＝対象の隣に到達／kills＝撃破数が閾値以上／actions＝攻撃または移動を規定の回数行う／rulumFull＝法力を規定の量（RICH.oracleRulum）溜める
   */
  trigger: 'lastColumn' | 'ready' | 'adjacent' | 'kills' | 'actions' | 'rulumFull';
  /** lastColumn の範囲（最奥から何列か。省略時は1列） */
  zone?: number;
  /** actions の必要回数（省略時は RICH.exploitActions）・rulumFull の必要な法力（省略時は RICH.oracleRulum）。ストーリーモードの成り条件の緩和で減る */
  need?: number;
  /** 成り先（決まっている場合） */
  to?: PieceId[];
  /** 【開発】【発見】で得る技 */
  technique?: Technique;
  /** 修得する法術 */
  spell?: SpellId;
}

/**
 * 法術（法力を支払って使う特殊行動）
 *   evoke＝喚起（パダーティ）／slash＝閃手・strike＝閃撃（アシュヴァ）／
 *   blaze＝祭火・inferno＝劫火（ガジャ）／torrent＝操波・tide＝操海（ラタ）／
 *   bless＝祝福・bloom＝祝宴（マントリ）／gate＝神眼・worldCut＝星喰い（ラージャ）
 */
export type SpellId = 'evoke' | 'slash' | 'strike' | 'blaze' | 'inferno' | 'torrent' | 'tide' | 'bless' | 'bloom' | 'gate' | 'worldCut';

export interface SpellInfo {
  id: SpellId;
  name: string;
  en?: string;
  /** 支払う法力 */
  cost: number;
  /** 法力を全て支払う大技（王位覚醒で修得する） */
  big?: boolean;
}

export interface AwakeningInfo {
  id: AwakeningId;
  name: string;
  en: string;
  /**
   * death：王駒の状態で倒れたとき／royal：王位を得たとき（試合開始時を含む）
   * population：盤上の駒の総数が閾値以下／outnumbered：味方の駒の数が敵の駒の数より閾値以上少ない
   * teamDamage：味方全体の被ダメージ合計が閾値以上／wounded：傷ついた味方の割合が閾値以上
   */
  trigger: 'death' | 'royal' | 'population' | 'outnumbered' | 'teamDamage' | 'wounded';
  /** 修得する法術 */
  spell?: SpellId;
  /** 成り（【神託】）で法術を修得したときに、あわせて修得する法術 */
  bigSpell?: SpellId;
  /** 置き換わる特殊な駒 */
  becomes?: PieceId;
}

// ---------------- 数値（調整用） ----------------
export const RICH = {
  /** 【憧れ】成った後に回復する量（最大HPに対する割合。HPの残り割合を引き継いだ上で加える） */
  longingHeal: 0.4,
  /** 【目覚め】復活時のHP（最大HPに対する割合） */
  reviveHp: 0.8,
  /** 【インナー・ボム】倒れてから爆発するまでの秒数 */
  bombDelay: 1.2,
  /** 【インナー・ボム】爆発のダメージ */
  bombDamage: 45,
  /** 【インナー・ボム】爆発の範囲（中心からのマス数。2 なら 5×5） */
  bombRadius: 2,
  /** 【聖骸】範囲（2 なら 5×5） */
  remainsRadius: 2,
  /** 【聖骸】範囲内の味方の回復量（毎秒） */
  remainsHeal: 2,
  /** 【聖骸】範囲内の敵の行動ゲージが溜まる速さの倍率 */
  remainsSlow: 0.8,
  /** 救いの偶像：範囲内の味方の回復量（毎秒） */
  mercyHeal: 4,
  /** 怒りの偶像：範囲内の敵へのダメージ（毎秒） */
  wrathDamage: 3,
  /** 福音：使徒の強化（HP・攻撃力・行動速度の割合）と、選ばれたときの回復（最大HPに対する割合） */
  apostleBoost: 0.1,
  apostleHeal: 0.3,
  /** 捧げたがり：祭壇1つあたり、味方が敵を倒したときの味方全員の回復量 */
  altarHeal: 3,
  /** 狩り専門：物見櫓と同じ行（同じ y 座標の横一列）に入った敵へのダメージ */
  towerDamage: 5,
  /** 【開拓】開拓地1つあたり、味方全員の行動ゲージが溜まる速さの増加分 */
  cultivateHaste: 0.08,
  /** AI：開拓地を作ることの価値 */
  cultivateValue: 18,
  /** 【開拓】開拓地1つあたり、法力を得るときに一度に2得る確率（重なる。上限は100%） */
  cultivateRulum: 0.15,
  /** 「喚起」敵のポーン格の行動ゲージの倍率／味方のポーン格の倍率／持続秒数 */
  evokeSlow: 0.8,
  evokeHaste: 1.2,
  evokeDuration: 6,
  /** 「閃手」移動するマス数・経路上の敵へのダメージ */
  slashDist: 3,
  slashDamage: 20,
  /** 「閃撃」移動するマス数・線上の敵へのダメージ */
  strikeDist: 2,
  strikeDamage: 25,
  /** 「祭火」「劫火」着弾点・飛び火点の敵へのダメージ */
  blazeCore: 28,
  blazeSpark: 12,
  /** 「劫火」残火を踏んだ敵へのダメージ */
  emberDamage: 12,
  /** 「操波」ダメージの基本値（発生点の上）と、1マス進むごとの増加分（割合） */
  torrentDamage: 15,
  torrentPerCell: 0.08,
  /** 「操海」発生点からの距離ごとのダメージ（この長さが届く距離＋1） */
  tideDamage: [38, 29, 20, 13, 7],
  /** 「祝福」自身と最短距離1（前後左右）のマスの味方の回復量／最短距離2のマスの味方の回復量 */
  blessLarge: 13,
  blessMedium: 6,
  /** 「祝宴」花畑の数（それまでに消費された数だけ減る）・味方の回復量・敵へのダメージ */
  bloomCount: 24,
  flowerHeal: 10,
  flowerDamage: 15,
  /** 「神眼」のダメージ・硬直を数える移動マス数の上限 */
  gateDamage: 18,
  gateStiffCap: 8,
  /** 「星喰い」消えるまでの秒数・巻き込まれた駒へのダメージ・王駒1体あたりの回数・縦／横それぞれの回数（両陣営で共有） */
  cutDelay: 1.5,
  cutDamage: 60,
  cutPerKing: 2,
  cutPerAxis: 2,
  /** デーヴァ：瞬間移動した後の行動間隔の倍率 */
  warpFactor: 1.25,
  /** 大技（閃撃・劫火・操海・祝宴・星喰い）の後の硬直（秒。行動間隔に足す） */
  bigSpellStiff: 1,
  /** 【海峡渡り】水脈が残る秒数と、踏んだ敵へのダメージ */
  veinDuration: 20,
  veinDamage: 45,
  /** 【果樹の宴】実りの回復の間隔（秒）・回数・1回の回復量 */
  fruitInterval: 1.2,
  fruitTicks: 3,
  fruitHeal: 8,
  /** 【羽の王国】盤上の駒（両陣営の合計、開拓地・実り・爆発待ちは除く）がこの数以下で発動 */
  wingdomPopulation: 20,
  /** 【羽の王国】召喚する羽の民の数 */
  wingCount: 5,
  /** 【鬼神の一撃】味方の駒の数が敵の駒の数よりこれだけ以上少なくなると発動（どちらも王駒を含む） */
  onslaughtDeficit: 3,
  /** 【鬼神の一撃】線上の敵へのダメージ・予告から斬撃までの秒数 */
  onslaughtDamage: 100,
  onslaughtDelay: 1.5,
  /** 【鬼神の一撃】【無縫の稲妻】使える回数と、2回目以降に必要な前回からの間隔（秒） */
  comebackUses: 2,
  comebackRearm: 6,
  /** 【献身】共有HPに上乗せする量 */
  devotionBonus: 60,
  /** AI：【献身】で契約することの価値 */
  devotionValue: 15,
  /** 【鏡の使命】発動に必要な味方全体の被ダメージ合計 */
  mirrorDamage: 350,
  /** 【鏡の使命】装甲の枚数・1枚あたりの軽減量・持続秒数 */
  armorCount: 3,
  armorBlock: 8,
  armorDuration: 20,
  /** 【灯篭】回復量 */
  lamplightHeal: 12,
  /** 【灯の導き】HPがこの割合以下の味方を「傷ついた」とみなす */
  glowWoundedHp: 0.6,
  /** 【灯の導き】傷ついた味方（ポーン格を除く）がこの割合以上で発動 */
  glowRatio: 0.5,
  /** 【灯の導き】回復量（最大HPに対する割合） */
  glowHeal: 0.33,
  /** 【調略】に必要な撃破数と、寝返った駒のHP（最大HPに対する割合） */
  headhuntKills: 1,
  headhuntHp: 0.5,
  /** 【獅子の先制】全ての敵に与えるダメージ（その駒の最大HPに対する割合） */
  lionDamage: 0.1,
  /** 【跳弾】本体の攻撃に対するダメージの割合 */
  ricochetRatio: 0.6,
  /** 【圧倒】突進攻撃のダメージの増加分（割合） */
  overwhelmBonus: 0.45,
  /** 【壁蹴り】折り返した突進攻撃のダメージの倍率 */
  wallKickSlide: 1.2,
  /** 【氷雨】1マスあたりのダメージ */
  hailDamage: 8,
  /** 【砲撃】のダメージ（距離によらず一定） */
  cannonDamage: 18,
  /** 【鎌鼬】ダメージの基本値（突進と同じく移動距離の倍率がかかる） */
  galeBase: 5,
  /** 【開発】【発見】発動に必要な攻撃・移動の回数 */
  exploitActions: 8,
  /** 【神託】発動に必要な法力（上限の5と同じ。法力の上限が上がっても変わらない） */
  oracleRulum: 5,
  /** AI：【開発】【発見】で技を得ることの価値 */
  techniqueValue: 12,
  /** 【手管】【人形教典】歯車にする数 */
  wilesCogs: 2,
  dolledCogs: 4,
  /** 【手管】歯車の攻撃力の増加分（割合） */
  cogAtk: 0.1,
  /** 【手管】主人の攻撃力の増加分（生きている歯車1体あたりの割合） */
  masterAtkPerCog: 0.07,
  /** 【手管】歯車を失ったときに主人が受けるダメージ（主人の最大HPに対する割合） */
  cogLossDamage: 0.12,
  /** 【人形教典】主人と歯車の回復量（毎秒） */
  dolledRegen: 1,
  /** 【お喋り】隣の味方がこの数で等倍。1体増えるごとの攻撃力・行動ゲージの速さの増加分 */
  chattyBase: 2,
  chattyPerAlly: 0.12,
  /** 【無縫の稲妻】味方の駒の数が敵の駒の数よりこれだけ以上少なくなると発動（どちらも王駒を含む） */
  unleashDeficit: 2,
  /** 【無縫の稲妻】溜めの秒数・放った後の硬直・幅（マス） */
  unleashDelay: 3,
  /** 【無縫の稲妻】溜め始めてからこの秒数の間は、移動と向きの変更ができる */
  unleashFree: 1.5,
  unleashStiff: 1,
  unleashWidth: 5,
  /** 【無縫の稲妻】ダメージ（中央の3列／両端の1列ずつ） */
  unleashDamage: 220,
  unleashEdgeDamage: 150,
  /** 【月光】駒の数で負けているとき：差1つごとに掛ける倍率（上限あり） */
  lunarGrowth: 1.25,
  lunarCap: 3,
  /** 【月光】駒の数で勝っているとき：差1つごとに下げる割合（下限あり） */
  lunarPerLead: 0.05,
  lunarFloor: 0.6,
  /** 【陽光】待機1秒あたりの回復量（最大HPに対する割合）／持ち主が受け取る割合 */
  sunshineRate: 0.03,
  sunshineShare: 0.2,
  /** 【夜の足音】【朝の眼差し】朝・夜それぞれの長さ（秒）。開始からの1区間目（0〜5秒）は朝も夜も来ない */
  phaseLength: 5,
  /** 【夜の足音】暗闇のダメージ（それまでに倒れた駒1体あたり） */
  darknessPerFall: 7,
  /** 【朝の眼差し】聖域の回復量（最大HPに対する割合） */
  sanctuaryHeal: 0.16,
  /** 【フルオート・タレット】同時に設置できる数／壊されてから再設置できるまでの秒数（性能は pieces.ts の TR） */
  turretMax: 2,
  turretCooldown: 3,
  /** 【マキヅノ・インパクト】崩落で落石が起きるマスの数・落石のダメージ */
  rockCells: 4,
  rockDamage: 60,
  /** 【シークレット・サーカス】スナップで当てたときのダメージ倍率（壁蹴りの倍率は wallKickSlide） */
  snapRatio: 1.0,
  /** 【クリスタル・ハイファイブ】跳躍で中継点にした敵へ与えるダメージ／味方を回復する量 */
  relayDamage: 8,
  relayHeal: 8,
  /** 【スタミナ・デリバリー】配達の回復量（突進の要領なら1マスごとに増える割合）・行動ゲージの倍率と秒数 */
  deliveryHeal: 11,
  deliveryPerCell: 0.15,
  deliveryHaste: 1.4,
  deliveryDuration: 3,
  /** 【マタタビ・アクロバット】突風のダメージ（突風が1マス進むごとに増える割合） */
  gustDamage: 16,
  gustPerCell: 0.15,
};

/** 法力の上限（チャトランガの駒。カウレヤカはパダーティと同じ） */
export const RULUM_MAX: Partial<Record<PieceId, number>> = { CP: 3, KL: 3, CA: 5, SG: 5, CG: 5, BH: 5, CR: 5, RD: 5, CM: 6, NA: 6, CK: 7, DV: 7 };

/** 法力を持つなら、その上限（持たないなら 0） */
export function rulumMax(u: Unit): number {
  const base = u.rich ? RULUM_MAX[u.kind] : undefined;
  if (!base) return 0;
  // 法力体質（ストーリーモード）：上限は元の上限と比べて大きい方
  const m = Math.max(base, u.mods?.rulumMax ?? 0);
  if (u.spells?.length) return m;
  const o = u.stats.originalKind;
  // 【憧れ】でなった駒：王位を持っていれば、なった先の駒の成りで法術を修得できる
  if (o === 'FU') return u.isKing && RICH_PROMOTIONS[u.kind]?.spell ? m : 0;
  // 元からの駒：成りか王位覚醒（王位はあとから得ることもある）で法術を修得できる
  const aw = RICH_AWAKENINGS[o];
  return RICH_PROMOTIONS[o]?.spell || aw?.spell || aw?.bigSpell ? m : 0;
}

/** 地位がポーン格の駒種（【灯の導き】の判定から外す、「喚起」の対象など） */
export const PAWN_CLASS: PieceId[] = kindsOfStanding('pawn');
/** 倒れたときに発動する能力を持つ駒種（【調略】の対象にできない） */
export const DEATH_ABILITY_KINDS: PieceId[] = ['FU', 'BP', 'WP'];

/** 【憧れ】の候補。どの駒種も同じ確率で、1回の抽選で選ぶ（チェスの駒も黒・白を別の駒種として並べる） */
export const LONGING_POOL: readonly PieceId[] = [
  'HI', 'KA', 'GI', 'KI', 'OU',
  'BN', 'BR', 'BB', 'BQ', 'BK', 'WN', 'WR', 'WB', 'WQ', 'WK',
  'CA', 'CG', 'CR', 'CM', 'CK',
  'AC', 'JK', 'TH', 'TW', 'EL',
  'MS', 'MN', 'MJ', 'MF', 'MW',
  'FC', 'FM', 'FB', 'FD', 'FL',
];

export type LongingLook = 'Agile' | 'Charge' | 'Veteran' | 'Legend';

/** 【憧れ】で置き換わった駒種に応じた歩兵ちゃんの見た目 */
/** 動きからは決めない見た目（トランプ・麻雀・花札の駒） */
const LONGING_LOOK: Partial<Record<PieceId, LongingLook>> = {
  // ストーリーモードの【憧れ】だけで加わる5種
  KE: 'Agile', KY: 'Charge', RS: 'Charge', BS: 'Charge', FS: 'Legend',
  AC: 'Legend', JK: 'Charge', TH: 'Veteran', TW: 'Veteran', EL: 'Agile',
  MS: 'Legend', MN: 'Veteran', MJ: 'Agile', MF: 'Charge', MW: 'Charge',
  FC: 'Veteran', FM: 'Veteran', FB: 'Charge', FD: 'Agile', FL: 'Agile',
};

export function longingLook(kind: PieceId): LongingLook {
  const fixed = LONGING_LOOK[kind];
  if (fixed) return fixed;
  if (['OU', 'BK', 'WK', 'CK'].includes(kind)) return 'Legend';
  const d = PIECES[kind];
  if (d.slides.length) return 'Charge';
  // 2マス以上先を攻撃できる駒（ナイト・アシュヴァ・ガジャ）
  if (d.steps.some((v) => Math.max(Math.abs(v[0]), Math.abs(v[1])) >= 2)) return 'Agile';
  return 'Veteran';
}

function standardPromotion(kind: PieceId): PromotionInfo | null {
  if (!PIECES[kind].promoteTo) return null;
  return {
    id: 'standard', name: '成り', en: 'Promotion', trigger: 'lastColumn',
  };
}

const RICH_PROMOTIONS: Partial<Record<PieceId, PromotionInfo>> = {
  FU: {
    id: 'longing', name: '憧れ', en: 'Longing', trigger: 'lastColumn',
  },
  BP: {
    id: 'promotion', name: '昇格', en: 'Promotion', trigger: 'lastColumn',
  },
  WP: {
    id: 'promotion', name: '昇格', en: 'Promotion', trigger: 'lastColumn',
  },
  KY: {
    id: 'mastery', name: '熟達', en: 'Mastery', trigger: 'lastColumn', to: ['SE'],
  },
  KE: {
    id: 'mastery', name: '熟達', en: 'Mastery', trigger: 'lastColumn', to: ['HS'],
  },
  HI: {
    id: 'dragonize', name: '龍化', en: 'Dragonize', trigger: 'lastColumn', to: ['RY'],
  },
  KA: {
    id: 'dragonize', name: '龍化', en: 'Dragonize', trigger: 'lastColumn', to: ['UM'],
  },
  GI: {
    id: 'devotion', name: '献身', en: 'Devotion', trigger: 'adjacent',
  },
  KI: {
    id: 'lamplight', name: '灯篭', en: 'Lamplight', trigger: 'ready',
  },
  OU: {
    id: 'headhunt', name: '調略', en: 'Headhunt', trigger: 'kills',
  },
  BN: {
    id: 'exploit', name: '開発', en: 'Exploit', trigger: 'actions', technique: 'ricochet',
  },
  BR: {
    id: 'exploit', name: '開発', en: 'Exploit', trigger: 'actions', technique: 'overwhelm',
  },
  BB: {
    id: 'exploit', name: '開発', en: 'Exploit', trigger: 'actions', technique: 'wallKick',
  },
  WN: {
    id: 'explore', name: '発見', en: 'Explore', trigger: 'actions', technique: 'hail',
  },
  WR: {
    id: 'explore', name: '発見', en: 'Explore', trigger: 'actions', technique: 'cannon',
  },
  WB: {
    id: 'explore', name: '発見', en: 'Explore', trigger: 'actions', technique: 'gale',
  },
  BQ: {
    id: 'wiles', name: '手管', en: 'Wiles', trigger: 'ready',
  },
  WQ: {
    id: 'chatty', name: 'お喋り', en: 'Chatty', trigger: 'ready',
  },
  BK: {
    id: 'lunarlight', name: '月光', en: 'Lunarlight', trigger: 'ready',
  },
  WK: {
    id: 'sunshine', name: '陽光', en: 'Sunshine', trigger: 'ready',
  },
  CA: {
    id: 'oracle', name: '神託', en: 'Oracle', trigger: 'rulumFull', spell: 'slash',
  },
  CG: {
    id: 'oracle', name: '神託', en: 'Oracle', trigger: 'rulumFull', spell: 'blaze',
  },
  CR: {
    id: 'oracle', name: '神託', en: 'Oracle', trigger: 'rulumFull', spell: 'torrent',
  },
  CM: {
    id: 'revelation', name: '天啓', en: 'Revelation', trigger: 'ready', spell: 'bless',
  },
  CK: {
    id: 'revelation', name: '天啓', en: 'Revelation', trigger: 'ready', spell: 'gate',
  },
  CP: {
    id: 'cultivate', name: '開拓', en: 'Cultivate', trigger: 'lastColumn',
  },
};

const RICH_AWAKENINGS: Partial<Record<PieceId, AwakeningInfo>> = {
  CA: {
    id: 'sageFang', name: '牙の寵愛', en: 'SageofFang', trigger: 'royal', becomes: 'SG', bigSpell: 'strike',
  },
  CG: {
    id: 'sageClaw', name: '爪の寵愛', en: 'SageofClaw', trigger: 'royal', becomes: 'BH', bigSpell: 'inferno',
  },
  CR: {
    id: 'sageNail', name: '釘の寵愛', en: 'SageofNail', trigger: 'royal', becomes: 'RD', bigSpell: 'tide',
  },
  CM: {
    id: 'thorn', name: '棘の加護', en: 'KeeperofThorn', trigger: 'royal', becomes: 'NA', bigSpell: 'bloom',
  },
  CK: {
    id: 'nirvana', name: '理への到達', en: 'Nirvana', trigger: 'royal', becomes: 'DV', spell: 'gate', bigSpell: 'worldCut',
  },
  BQ: {
    id: 'dolled', name: '人形教典', en: 'DolledDivine', trigger: 'royal',
  },
  WQ: {
    id: 'unleash', name: '無縫の稲妻', en: 'UnveiledUnleash', trigger: 'outnumbered',
  },
  BK: {
    id: 'nocturne', name: '夜の足音', en: 'NoiseofNocturne', trigger: 'royal',
  },
  WK: {
    id: 'halo', name: '朝の眼差し', en: 'HaloofHorizon', trigger: 'royal',
  },
  BN: {
    id: 'turret', name: 'フルオート・タレット', en: 'ShootingTrial', trigger: 'royal',
  },
  BR: {
    id: 'bullfight', name: 'マキヅノ・インパクト', en: 'BullFighting', trigger: 'royal',
  },
  BB: {
    id: 'masquerade', name: 'シークレット・サーカス', en: 'Masquerade', trigger: 'royal',
  },
  WN: {
    id: 'polarStar', name: 'クリスタル・ハイファイブ', en: 'PolarStar', trigger: 'royal',
  },
  WR: {
    id: 'delivery', name: 'スタミナ・デリバリー', en: 'TastyPackage', trigger: 'royal',
  },
  WB: {
    id: 'crossKnock', name: 'マタタビ・アクロバット', en: 'CrossKnock', trigger: 'royal',
  },
  GI: {
    id: 'mirror', name: '鏡の使命', en: "Mirror'sMission", trigger: 'teamDamage',
  },
  KI: {
    id: 'glow', name: '灯の導き', en: "Glow'sGuidance", trigger: 'wounded',
  },
  OU: {
    id: 'lion', name: '獅子の先制', en: "Lion'sLead", trigger: 'royal',
  },
  KY: {
    id: 'bonVoyage', name: '海峡渡り', en: 'BonVoyage', trigger: 'royal',
  },
  KE: {
    id: 'sweetsSeller', name: '果樹の宴', en: 'SweetsSeller', trigger: 'royal',
  },
  HI: {
    id: 'wingdom', name: '羽の王国', en: 'Wingdom', trigger: 'population',
  },
  KA: {
    id: 'onslaught', name: '鬼神の一撃', en: "Ogre'sOnslaught", trigger: 'outnumbered',
  },
  FU: {
    id: 'awakening', name: '目覚め', en: 'Awakening', trigger: 'death',
  },
  BP: {
    id: 'innerBomb', name: 'インナー・ボム', en: 'InnerBomb', trigger: 'death',
  },
  WP: {
    id: 'holyRemains', name: '聖骸', en: 'HolyRemains', trigger: 'death',
  },
  CP: {
    id: 'goodBoy', name: '名犬', en: 'GoodBoy', trigger: 'royal', spell: 'evoke',
  },
};

export const SPELLS: Record<SpellId, SpellInfo> = {
  evoke: {
    id: 'evoke', name: '喚起', cost: 3,
  },
  slash: {
    id: 'slash', name: '閃手', en: 'Slash', cost: 2,
  },
  strike: {
    id: 'strike', name: '閃撃', en: 'LinearStrike', cost: 5, big: true,
  },
  blaze: {
    id: 'blaze', name: '祭火', en: 'Blaze', cost: 4,
  },
  inferno: {
    id: 'inferno', name: '劫火', en: 'InfinityFlame', cost: 5, big: true,
  },
  torrent: {
    id: 'torrent', name: '操波', en: 'Torrent', cost: 3,
  },
  tide: {
    id: 'tide', name: '操海', en: 'TidalWave', cost: 5, big: true,
  },
  bless: {
    id: 'bless', name: '祝福', en: 'Bless', cost: 4,
  },
  bloom: {
    id: 'bloom', name: '祝宴', en: 'CelebrationBloom', cost: 6, big: true,
  },
  gate: {
    id: 'gate', name: '神眼', en: 'Gate', cost: 4,
  },
  worldCut: {
    id: 'worldCut', name: '星喰い', en: 'WorldCutting', cost: 7, big: true,
  },
};

/** 駒種の「成り」（無ければ null） */
export function promotionOf(rule: RuleSet, kind: PieceId): PromotionInfo | null {
  if (rule === 'rich') return RICH_PROMOTIONS[kind] ?? standardPromotion(kind);
  return standardPromotion(kind);
}

/** 成り条件の緩和の最上位（開始直後に即座に成る） */
export const PROMO_EASE_MAX = 3;

/**
 * 駒が今使える「成り」。ストーリーモードの駒は、修得した成り（スタンダードの成りか駒種固有の成りか）と、
 * 成り条件の緩和（成り区域が広がる・必要な回数が減る）を反映する
 */
export function unitPromotion(rule: RuleSet, u: Unit): PromotionInfo | null {
  if (!u.promoKind) return null;
  const m = u.mods;
  const p = promotionOf(m?.promo === 'standard' ? 'standard' : rule, u.promoKind);
  const ease = Math.min(PROMO_EASE_MAX - 1, m?.promoEase ?? 0);
  if (!p || ease <= 0) return p;
  if (p.trigger === 'lastColumn') return { ...p, zone: (p.zone ?? 1) + ease };
  // 回数：8 → 6 → 4、法力：5 → 4 → 3（最上位は開始直後に即座に）
  if (p.trigger === 'actions') return { ...p, need: Math.max(1, RICH.exploitActions - 2 * ease) };
  if (p.trigger === 'rulumFull') return { ...p, need: Math.max(1, RICH.oracleRulum - ease) };
  return p;
}

/** 成り条件を緩和できるか（成り区域・回数・法力で決まる成りだけ。撃破数は開始直後への緩和だけ） */
export function easablePromotion(p: PromotionInfo): boolean {
  return p.trigger === 'lastColumn' || p.trigger === 'actions' || p.trigger === 'rulumFull' || p.trigger === 'kills';
}

/** 駒種の「王位覚醒」（スタンダードルールでは常に null） */
export function awakeningOf(rule: RuleSet, kind: PieceId): AwakeningInfo | null {
  return rule === 'rich' ? RICH_AWAKENINGS[kind] ?? null : null;
}

/** 最奥1列の x 座標 */
export function lastColumn(team: Team): number {
  return farColumn(team);
}

/** 成りの「最奥の列に到達」を満たすか */
export function inPromotionZone(info: PromotionInfo, team: Team, x: number): boolean {
  return Math.abs(x - homeColumn(team)) >= boardWidth() - (info.zone ?? 1);
}

/** 「最奥1列に到達」の進み具合（自陣の最後列 0 〜 敵陣の最奥 1） */
export function lastColumnProgress(team: Team, x: number): number {
  return Math.max(0, Math.min(1, Math.abs(x - homeColumn(team)) / (boardWidth() - 1)));
}

/** AI用：成りで得られる価値の見積もり */
export function promotionGain(rule: RuleSet, kind: PieceId): number {
  const p = promotionOf(rule, kind);
  if (!p) return 0;
  const val = (k: PieceId) => pieceDef(k, rule === 'rich').value;
  const avg = (ids: readonly PieceId[]) => ids.reduce((a, k) => a + val(k), 0) / ids.length;
  switch (p.id) {
    case 'longing': {
      return avg(LONGING_POOL) - val(kind);
    }
    case 'cultivate':
      return RICH.cultivateValue;
    case 'devotion':
      return RICH.devotionValue;
    case 'lamplight':
    case 'revelation':
    case 'headhunt':
    case 'lunarlight':
    case 'sunshine':
      return 0;
    case 'exploit':
    case 'explore':
    case 'oracle':
      return RICH.techniqueValue;
    default:
      return avg(p.to ?? PIECES[kind].promoteTo!) - val(kind);
  }
}

/**
 * 【献身】の対象＝味方の王駒（いなければ null）。守る側の能力なので、自身が王位を持っている間は使えない。
 * 二人王冠ルールで契約できる王駒が2体いれば、近い方（同じ距離なら残りHPの少ない方）
 */
export function devotionTarget(_rule: RuleSet, u: Unit, units: readonly Unit[]): Unit | null {
  if (u.isKing) return null;
  let best: Unit | null = null, bestD = Infinity;
  for (const k of units) {
    if (k.team !== u.team || !k.isKing || !k.alive || k.bombAt !== undefined || k.guardedBy || PIECES[k.kind].immobile) continue;
    const d = Math.max(Math.abs(k.x - u.x), Math.abs(k.y - u.y));
    if (d < bestD || (d === bestD && best && k.hp < best.hp)) { best = k; bestD = d; }
  }
  return best;
}

/** 成りゲージの進み具合（0〜1） */
export function promotionProgress(info: PromotionInfo, u: Unit, units: readonly Unit[], rule: RuleSet): number {
  switch (info.trigger) {
    case 'kills': return Math.min(1, u.stats.kills / RICH.headhuntKills);
    case 'actions': return Math.min(1, (u.deeds ?? 0) / (info.need ?? RICH.exploitActions));
    case 'rulumFull':
      return rulumMax(u) ? Math.min(1, (u.rulum ?? 0) / (info.need ?? RICH.oracleRulum)) : 0;
    case 'ready': return 1;
    case 'adjacent': {
      const t = devotionTarget(rule, u, units);
      if (!t) return 0;
      const d = Math.max(Math.abs(t.x - u.x), Math.abs(t.y - u.y));
      const b = bounds();
      return Math.max(0, Math.min(1, 1 - (d - 1) / (Math.max(b.x1 - b.x0, b.y1 - b.y0) - 1)));
    }
    default: {
      const depth = Math.abs(u.x - homeColumn(u.team));
      return Math.min(1, depth / (boardWidth() - (info.zone ?? 1)));
    }
  }
}
