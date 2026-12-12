// 「成り」と「王位覚醒」の定義（名前・発動条件・説明・数値）。
// 効果そのものの処理は battle.ts にある。
//
//   成り     … 各駒が1試合に1回まで。進み具合は成りゲージで見せる
//   王位覚醒 … 王駒になっている駒だけが1試合に1回まで（【鬼神の一撃】【無縫の稲妻】は2回まで）。進み具合は見せない
//   法術     … 成り・王位覚醒で修得し、法力（Rulum）を支払って何度でも使える特殊行動（チャトランガの駒）
//
// スタンダードルールでは従来の成り（最奥1列で promoteTo へ）だけが働き、王位覚醒は無い。
// リッチルールで内容が決まっていない駒種は、従来の成りを「通常の成り」として使う。
import { PIECES, pieceDef, type PieceId } from './pieces';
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
  desc: string;
  /**
   * 発動条件：lastColumn＝相手陣営の最奥1列に到達／ready＝使えるようになったらすぐ（試合開始時、またはその駒種になったとき）／
   * adjacent＝対象の隣に到達／kills＝撃破数が閾値以上／actions＝攻撃または移動を規定の回数行う／rulumFull＝法力が初めて上限に達する
   */
  trigger: 'lastColumn' | 'ready' | 'adjacent' | 'kills' | 'actions' | 'rulumFull';
  /** lastColumn の範囲（最奥から何列か。省略時は1列） */
  zone?: number;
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
  desc: string;
}

export interface AwakeningInfo {
  id: AwakeningId;
  name: string;
  en: string;
  desc: string;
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
  const m = u.rich ? RULUM_MAX[u.kind] : undefined;
  if (!m) return 0;
  if (u.spells?.length) return m;
  const o = u.stats.originalKind;
  // 【憧れ】でなった駒：王位を持っていれば、なった先の駒の成りで法術を修得できる
  if (o === 'FU') return u.isKing && RICH_PROMOTIONS[u.kind]?.spell ? m : 0;
  // 元からの駒：成りか王位覚醒（王位はあとから得ることもある）で法術を修得できる
  const aw = RICH_AWAKENINGS[o];
  return RICH_PROMOTIONS[o]?.spell || aw?.spell || aw?.bigSpell ? m : 0;
}

/** ポーン格（【灯の導き】の判定から外す） */
export const PAWN_CLASS: PieceId[] = ['FU', 'BP', 'WP', 'CP'];
/** 倒れたときに発動する能力を持つ駒種（【調略】の対象にできない） */
export const DEATH_ABILITY_KINDS: PieceId[] = ['FU', 'BP', 'WP'];

/** 【憧れ】の候補（チェスの駒は黒・白をランダムに選ぶ） */
export const LONGING_POOL = ['HI', 'KA', 'GI', 'KI', 'OU', 'N', 'R', 'B', 'Q', 'K', 'CA', 'CG', 'CR', 'CM', 'CK'] as const;

export type LongingLook = 'Agile' | 'Charge' | 'Veteran' | 'Legend';

/** 【憧れ】で置き換わった駒種に応じた歩兵ちゃんの見た目 */
export function longingLook(kind: PieceId): LongingLook {
  if (['OU', 'BK', 'WK', 'CK'].includes(kind)) return 'Legend';
  const d = PIECES[kind];
  if (d.slides.length) return 'Charge';
  // 2マス以上先を攻撃できる駒（ナイト・アシュヴァ・ガジャ）
  if (d.steps.some((v) => Math.max(Math.abs(v[0]), Math.abs(v[1])) >= 2)) return 'Agile';
  return 'Veteran';
}

const shortName = (k: PieceId) => PIECES[k].name.replace(/^(黒|白)の/, '');

function standardPromotion(kind: PieceId): PromotionInfo | null {
  const to = PIECES[kind].promoteTo;
  if (!to) return null;
  return {
    id: 'standard', name: '成り', en: 'Promotion', trigger: 'lastColumn',
    desc: `相手陣営の最奥1列に到達すると、${to.map(shortName).join('／')}${to.length > 1 ? 'のいずれか（ランダム）' : ''}になる。`,
  };
}

const RICH_PROMOTIONS: Partial<Record<PieceId, PromotionInfo>> = {
  FU: {
    id: 'longing', name: '憧れ', en: 'Longing', trigger: 'lastColumn',
    desc: '相手陣営の最奥1列に到達すると、飛車・角行・銀将・金将・玉将・ナイト・ルーク・ビショップ・クイーン・キング・アシュヴァ・ガジャ・ラタ・マントリ・ラージャのいずれか（ランダム）になり、HPをそれなりに回復する。なった先の駒の成りは使えない（王位を持っている歩兵なら使える。ただし【献身】は王位を持っている間は使えない）。',
  },
  BP: {
    id: 'promotion', name: '昇格', en: 'Promotion', trigger: 'lastColumn',
    desc: '相手陣営の最奥1列に到達すると、黒のナイト・ルーク・ビショップ・クイーンのいずれか（ランダム）になる。なった先の駒の成りは使えない。',
  },
  WP: {
    id: 'promotion', name: '昇格', en: 'Promotion', trigger: 'lastColumn',
    desc: '相手陣営の最奥1列に到達すると、白のナイト・ルーク・ビショップ・クイーンのいずれか（ランダム）になる。なった先の駒の成りは使えない。',
  },
  KY: {
    id: 'mastery', name: '熟達', en: 'Mastery', trigger: 'lastColumn', to: ['HL'],
    desc: '相手陣営の最奥1列に到達すると「海霊」になる。前・前斜め・後斜め・後へ突進する。',
  },
  KE: {
    id: 'mastery', name: '熟達', en: 'Mastery', trigger: 'lastColumn', to: ['HK'],
    desc: '相手陣営の最奥1列に到達すると「山霊」になる。前後2マス＋左右1マス、または左右2マスへ跳躍する。',
  },
  HI: {
    id: 'dragonize', name: '龍化', en: 'Dragonize', trigger: 'lastColumn', to: ['RY'],
    desc: '相手陣営の最奥1列に到達すると「龍王」になる。前後左右へ突進、または斜め1マス。',
  },
  KA: {
    id: 'dragonize', name: '龍化', en: 'Dragonize', trigger: 'lastColumn', to: ['UM'],
    desc: '相手陣営の最奥1列に到達すると「龍馬」になる。斜めへ突進、または前後左右1マス。',
  },
  GI: {
    id: 'devotion', name: '献身', en: 'Devotion', trigger: 'adjacent',
    desc: `味方の王駒の隣に着くと、その駒と契約する（自身が王位を持っている間は使えない）。自身の最大HPとHPが ${RICH.devotionBonus} 増え、以後その駒が受けるダメージはすべて自身が代わりに受ける（自身のHPを超えた分は消える）。どちらかが倒れる・寝返るなどすると契約は切れ、別の銀将が改めて契約できる。王駒を守れる銀将は同時に1体だけ。`,
  },
  KI: {
    id: 'lamplight', name: '灯篭', en: 'Lamplight', trigger: 'ready',
    desc: `すぐに発動（試合開始時、または【憧れ】などで金将になったとき）。以後、攻撃の代わりに「回復」も選べる：移動先に傷ついた味方がいれば、そのHPを ${RICH.lamplightHeal} 回復する。`,
  },
  OU: {
    id: 'headhunt', name: '調略', en: 'Headhunt', trigger: 'kills',
    desc: `${RICH.headhuntKills > 1 ? `敵を合計 ${RICH.headhuntKills} 体倒すと` : '敵を倒すと'}発動。そのとき倒した敵を、自陣営の駒としてHP ${Math.round(RICH.headhuntHp * 100)}% でその場に復活させる（成りの使用状況は引き継ぐ）。王駒と、倒れたときに発動する能力を持つ駒（歩兵・黒のポーン・白のポーン）は対象外で、その場合は次に倒した対象にできる駒で発動する。`,
  },
  BN: {
    id: 'exploit', name: '開発', en: 'Exploit', trigger: 'actions', technique: 'ricochet',
    desc: `攻撃または移動を合計 ${RICH.exploitActions} 回行うと発動。以後、攻撃が当たると「跳弾」が起きる：当たったマスから桂馬跳び（前後2マス＋左右1マス／左右2マス＋前後1マス）の位置にいる敵からランダムに1体を選び、本体の攻撃の ${Math.round(RICH.ricochetRatio * 100)}% のダメージを与える。`,
  },
  BR: {
    id: 'exploit', name: '開発', en: 'Exploit', trigger: 'actions', technique: 'overwhelm',
    desc: `攻撃または移動を合計 ${RICH.exploitActions} 回行うと発動。以後、1マス以上進んでから当てる突進攻撃で「圧倒」が起きる：ダメージが ${Math.round(RICH.overwhelmBonus * 100)}% 増え、当たった駒を突進と同じ方向へ1マス押し出す（押し出す先に駒がいるか盤の外なら押し出さない）。`,
  },
  BB: {
    id: 'exploit', name: '開発', en: 'Exploit', trigger: 'actions', technique: 'wallKick',
    desc: `攻撃または移動を合計 ${RICH.exploitActions} 回行うと発動。以後、移動と突進攻撃で「壁蹴り」ができる：盤の端のマスで1回だけ、くの字に折り返して進める。`,
  },
  WN: {
    id: 'explore', name: '発見', en: 'Explore', trigger: 'actions', technique: 'hail',
    desc: `攻撃または移動を合計 ${RICH.exploitActions} 回行うと発動。以後、移動すると「氷雨」が起きる：移動前のマスから移動後のマスへ向かうS字の角にあたる2マスにいる敵全てに ${RICH.hailDamage} ダメージを与える。`,
  },
  WR: {
    id: 'explore', name: '発見', en: 'Explore', trigger: 'actions', technique: 'cannon',
    desc: `攻撃または移動を合計 ${RICH.exploitActions} 回行うと発動。以後、「砲撃」も選べる：その場から動かずに、上下左右それぞれで最も近くにいる駒が敵なら、その駒に ${RICH.cannonDamage} ダメージを与える（距離によらず一定。手前の駒を越えては撃てない）。`,
  },
  WB: {
    id: 'explore', name: '発見', en: 'Explore', trigger: 'actions', technique: 'gale',
    desc: `攻撃または移動を合計 ${RICH.exploitActions} 回行うと発動。以後、移動（突進攻撃での移動を含む）すると「鎌鼬」が起きる：移動の終点の上下左右4マスにいる敵全てに小さなダメージ（基本 ${RICH.galeBase}、突進と同じく移動距離に応じて増える）を与える。`,
  },
  BQ: {
    id: 'wiles', name: '手管', en: 'Wiles', trigger: 'ready',
    desc: `すぐに発動（試合開始時、または【憧れ】などで黒のクイーンになったとき）。自身を除く味方からランダムに ${RICH.wilesCogs} 体を選んで自身の「歯車」にし、自身はその「主人」になる。歯車は攻撃力が ${Math.round(RICH.cogAtk * 100)}% 増える。主人は生きている歯車1体につき攻撃力が ${Math.round(RICH.masterAtkPerCog * 100)}% 増える。ただし歯車を失う（倒れる・寝返るなど）たびに、主人は最大HPの ${Math.round(RICH.cogLossDamage * 100)}% のダメージを受ける。歯車は補充しない。`,
  },
  WQ: {
    id: 'chatty', name: 'お喋り', en: 'Chatty', trigger: 'ready',
    desc: `すぐに発動（試合開始時、または【憧れ】などで白のクイーンになったとき）。以後、隣接8マスにいる味方の数に応じて攻撃力と行動ゲージの溜まる速さが変わる：${RICH.chattyBase} 体で等倍、1体増えるごとに ${Math.round(RICH.chattyPerAlly * 100)}% 上がり、1体減るごとに ${Math.round(RICH.chattyPerAlly * 100)}% 下がる。突進攻撃は始点での味方の数で決まる。`,
  },
  BK: {
    id: 'lunarlight', name: '月光', en: 'Lunarlight', trigger: 'ready',
    desc: `すぐに発動（試合開始時、または【憧れ】などで黒のキングになったとき）。以後、攻撃力と行動ゲージの溜まる速さが駒の数の差で変わる（どちらも王駒を含む）。互角で等倍。駒の数で負けているときは差1つごとに ×${RICH.lunarGrowth}（掛け合わせ、最大 ×${RICH.lunarCap}）と極端に強く・速くなり、勝っているときは差1つごとに ${Math.round(RICH.lunarPerLead * 100)}% 下がる（最小 ×${RICH.lunarFloor}）。`,
  },
  WK: {
    id: 'sunshine', name: '陽光', en: 'Sunshine', trigger: 'ready',
    desc: `すぐに発動（試合開始時、または【憧れ】などで白のキングになったとき）。以後、自身から見て8方向（前後・左右・斜め）の線上にいる味方は、盤の端まで（途中に駒がいても）「待機」するとHPが回復する（待機1秒あたり最大HPの ${Math.round(RICH.sunshineRate * 100)}%）。そのたびに自身も、回復した量の ${Math.round(RICH.sunshineShare * 100)}% を回復する。`,
  },
  CA: {
    id: 'oracle', name: '神託', en: 'Oracle', trigger: 'rulumFull', spell: 'slash',
    desc: '法力が初めて上限に達すると、法術「閃手」を修得する。',
  },
  CG: {
    id: 'oracle', name: '神託', en: 'Oracle', trigger: 'rulumFull', spell: 'blaze',
    desc: '法力が初めて上限に達すると、法術「祭火」を修得する。',
  },
  CR: {
    id: 'oracle', name: '神託', en: 'Oracle', trigger: 'rulumFull', spell: 'torrent',
    desc: '法力が初めて上限に達すると、法術「操波」を修得する。',
  },
  CM: {
    id: 'revelation', name: '天啓', en: 'Revelation', trigger: 'ready', spell: 'bless',
    desc: 'すぐに発動（試合開始時、または【憧れ】などでマントリになったとき）。法術「祝福」を修得する。',
  },
  CK: {
    id: 'revelation', name: '天啓', en: 'Revelation', trigger: 'ready', spell: 'gate',
    desc: 'すぐに発動（試合開始時、または【憧れ】などでラージャになったとき）。法術「神眼」を修得する。',
  },
  CP: {
    id: 'cultivate', name: '開拓', en: 'Cultivate', trigger: 'lastColumn',
    desc: `相手陣営の最奥1列に到達すると「開拓地」になる。開拓地は攻撃されず、駒の数にも数えない。開拓地1つにつき味方全員の行動ゲージが ${Math.round(RICH.cultivateHaste * 100)}% 速く溜まり、法力を持つ味方は法力を得るときに ${Math.round(RICH.cultivateRulum * 100)}% の確率で一度に2得る（どちらも重なる）。`,
  },
};

const RICH_AWAKENINGS: Partial<Record<PieceId, AwakeningInfo>> = {
  CA: {
    id: 'sageFang', name: '牙の寵愛', en: 'SageofFang', trigger: 'royal', becomes: 'SG', bigSpell: 'strike',
    desc: '王駒になるとすぐ（試合開始時を含む）、「シュリガーラ」になる。前後2マス＋左右1マス／左右2マス＋前後1マスへ跳躍、または前後左右1マス。【神託】で「閃手」を修得すると、あわせて法術「閃撃」を修得する（王位を得る前に修得していれば、王位を得たときに修得する）。',
  },
  CG: {
    id: 'sageClaw', name: '爪の寵愛', en: 'SageofClaw', trigger: 'royal', becomes: 'BH', bigSpell: 'inferno',
    desc: '王駒になるとすぐ（試合開始時を含む）、「バッルーカ」になる。前後左右・斜めのちょうど2マス先へ跳躍、または斜め1マス。【神託】で「祭火」を修得すると、あわせて法術「劫火」を修得する（王位を得る前に修得していれば、王位を得たときに修得する）。',
  },
  CR: {
    id: 'sageNail', name: '釘の寵愛', en: 'SageofNail', trigger: 'royal', becomes: 'RD', bigSpell: 'tide',
    desc: '王駒になるとすぐ（試合開始時を含む）、「ラージャダーナ」になる。前後左右・斜めへ突進（クイーンと同じ）。【神託】で「操波」を修得すると、あわせて法術「操海」を修得する（王位を得る前に修得していれば、王位を得たときに修得する）。',
  },
  CM: {
    id: 'thorn', name: '棘の加護', en: 'KeeperofThorn', trigger: 'royal', becomes: 'NA', bigSpell: 'bloom',
    desc: '王駒になるとすぐ（試合開始時を含む）、「ナーガ」になる。前後・左右・斜めへ1マスずつ、1回の移動で1〜3回続けて動ける（同じ向きは1回の移動に1回まで。経路は全て空きマスでなければならない）。攻撃は隣接8マス。【天啓】で「祝福」を修得すると、あわせて法術「祝宴」を修得する。',
  },
  CK: {
    id: 'nirvana', name: '理への到達', en: 'Nirvana', trigger: 'royal', becomes: 'DV', spell: 'gate', bigSpell: 'worldCut',
    desc: `王駒になるとすぐ（試合開始時を含む）、「デーヴァ」になる。盤上の任意の空きマスへ瞬間移動できる（移動のみ。瞬間移動した後は行動ゲージが ${RICH.warpFactor} 倍の時間をかけて溜まる）。攻撃は前後・左右・斜めの2マス先と、桂馬跳びの位置。法術「神眼」と「星喰い」を修得する。`,
  },
  BQ: {
    id: 'dolled', name: '人形教典', en: 'DolledDivine', trigger: 'royal',
    desc: `王位を得るとすぐ（試合開始時を含む）発動。【手管】の歯車を ${RICH.dolledCogs} 体にする（【手管】を使用済みなら、生きている歯車が ${RICH.dolledCogs} 体になるまで補充する）。歯車になった駒は成り条件を無視して成りが発動する。主人と歯車は毎秒 ${RICH.dolledRegen} ずつHPが回復し続ける。`,
  },
  WQ: {
    id: 'unleash', name: '無縫の稲妻', en: 'UnveiledUnleash', trigger: 'outnumbered',
    desc: `味方の駒の数が敵の駒の数より ${RICH.unleashDeficit} 以上少なくなると発動（どちらも王駒を含む）。${RICH.unleashDelay} 秒間溜めてから、上下左右のうち範囲内の敵が最も多い向き（同数なら味方が少ない向き、それも同じなら盤面の中央側）へ、幅 ${RICH.unleashWidth} マスの「稲妻」を盤の端まで放つ。溜め始めてから ${RICH.unleashFree} 秒間は移動でき、向きもそのつど選び直す。残りの時間はその場で溜め、向きは変わらない。範囲内の全ての駒（敵味方を問わない）に、中央の3列は ${RICH.unleashDamage}、両端の1列ずつは ${RICH.unleashEdgeDamage} のダメージ。放った後 ${RICH.unleashStiff} 秒間は動けない。1試合に ${RICH.comebackUses} 回まで使え、2回目は放ってから ${RICH.comebackRearm} 秒以上経ち、まだ条件を満たしていれば溜め始める。`,
  },
  BK: {
    id: 'nocturne', name: '夜の足音', en: 'NoiseofNocturne', trigger: 'royal',
    desc: `王位を得るとすぐ（試合開始時を含む）発動。王位を持っている間、盤上に「夜」が訪れる（試合開始から ${RICH.phaseLength}〜${RICH.phaseLength * 2} 秒、${RICH.phaseLength * 3}〜${RICH.phaseLength * 4} 秒、…）。夜の間、それまでに駒（敵味方・駒種を問わない）が倒れたマスが「暗闇」になる。暗闇は、移動・突進・押し出しでそのマスに入った敵に、それまでに倒れた駒の総数 × ${RICH.darknessPerFall} のダメージを1回だけ与える。一度でも敵にダメージを与えたマスは、以後の夜には暗闇にならない。`,
  },
  WK: {
    id: 'halo', name: '朝の眼差し', en: 'HaloofHorizon', trigger: 'royal',
    desc: `王位を得るとすぐ（試合開始時を含む）発動。王位を持っている間、盤上に「朝」が訪れる（試合開始から ${RICH.phaseLength * 2}〜${RICH.phaseLength * 3} 秒、${RICH.phaseLength * 4}〜${RICH.phaseLength * 5} 秒、…。開始直後の ${RICH.phaseLength} 秒間は来ない）。朝の間、盤の外周32マスが「聖域」になる。聖域は、移動・突進でそのマスに入った味方のHPを最大HPの ${Math.round(RICH.sanctuaryHeal * 100)}% 回復する。HPが減っていない駒と、同じ朝のうちに聖域で回復した駒には反応しない。一度でも味方を回復したマスは、以後の朝には聖域にならない。`,
  },
  BN: {
    id: 'turret', name: 'フルオート・タレット', en: 'ShootingTrial', trigger: 'royal',
    desc: `王位を得るとすぐ（試合開始時を含む）発動。王位を持っている間、移動・攻撃の代わりに「タレット設置」ができる：自身から桂馬跳びの位置（前後2マス＋左右1マス／左右2マス＋前後1マス）の空きマスに「タレット」を置く。タレットはHP ${PIECES.TR.hp}・攻撃力 ${PIECES.TR.stepAtk}・行動間隔 ${PIECES.TR.interval} 秒で、移動せず、桂馬跳びの位置にいる敵からランダムに1体を攻撃する（いなければ待機）。駒の数には数えないが、攻撃でき、壊すと撃破に数える。同時に置けるのは ${RICH.turretMax} 体まで。自分のタレットが壊されてから ${RICH.turretCooldown} 秒経つと再設置できる。「跳弾」を修得していれば、タレットの攻撃でも跳弾が起きる。`,
  },
  BR: {
    id: 'bullfight', name: 'マキヅノ・インパクト', en: 'BullFighting', trigger: 'royal',
    desc: `王位を得るとすぐ（試合開始時を含む）発動。王位を持っている間、一度に2マス以上移動し、その終点から移動の方向に1マス先が盤の外なら「崩落」が起きる。「圧倒」を修得していれば、2マス以上進んだ突進攻撃で相手を押し出したときにも崩落が起きる。崩落：盤上のランダムな ${RICH.rockCells} マスに落石が起き、そこにいる敵に ${RICH.rockDamage} ダメージ。`,
  },
  BB: {
    id: 'masquerade', name: 'シークレット・サーカス', en: 'Masquerade', trigger: 'royal',
    desc: '王位を得るとすぐ（試合開始時を含む）発動。王位を持っている間、1マス以上進む突進攻撃で、本来のマス（終点の斜め前）の代わりに、本来のマスと終点のどちらにも隣接する2マスにいる敵も攻撃できる（スナップ）。「壁蹴り」を修得していれば、スナップした敵を壁にして折り返せる（もう一方のずれた位置が空いているときだけ。壁蹴りは1回の移動で1回まで）。折り返した後は進み続け、先にいる敵にも突進攻撃（スナップを含む）できる。',
  },
  WN: {
    id: 'polarStar', name: 'クリスタル・ハイファイブ', en: 'PolarStar', trigger: 'royal',
    desc: `王位を得るとすぐ（試合開始時を含む）発動。王位を持っている間、「跳躍」ができる：本来の移動先に駒（敵味方を問わない）がいても、そのマスを中継点にして、そこからもう1回の移動で空きマスへ抜けられるなら、その経路を通って移動する。中継点の駒が敵なら ${RICH.relayDamage} ダメージ、味方なら ${RICH.relayHeal} 回復。「氷雨」を修得していれば、跳躍の2回の移動それぞれで氷雨が起きる。`,
  },
  WR: {
    id: 'delivery', name: 'スタミナ・デリバリー', en: 'TastyPackage', trigger: 'royal',
    desc: `王位を得るとすぐ（試合開始時を含む）発動。王位を持っている間、敵への攻撃と同じ方法で味方に「配達」できる。配達された味方はHPが ${RICH.deliveryHeal} 回復し（突進の要領なら1マス進むごとに ${Math.round(RICH.deliveryPerCell * 100)}% 増える）、${RICH.deliveryDuration} 秒間、行動ゲージが ×${RICH.deliveryHaste} で溜まる。「砲撃」を修得していれば、砲撃の要領でも配達できる（距離による増加は無い）。`,
  },
  WB: {
    id: 'crossKnock', name: 'マタタビ・アクロバット', en: 'CrossKnock', trigger: 'royal',
    desc: `王位を得るとすぐ（試合開始時を含む）発動。王位を持っている間、移動（突進攻撃での移動を含む）すると、移動の始点で「風影」が起きる：斜め4方向のうち移動した向き以外の3方向へ、移動したのと同じ距離だけ突風が飛ぶ。突風は最初に当たった駒で止まり、それが敵なら ${RICH.gustDamage} ダメージ（突風自体が1マス進むごとに ${Math.round(RICH.gustPerCell * 100)}% 増える）。`,
  },
  GI: {
    id: 'mirror', name: '鏡の使命', en: "Mirror'sMission", trigger: 'teamDamage',
    desc: `味方全体の被ダメージ合計が ${RICH.mirrorDamage} に達すると発動。味方全員に「装甲」を ${RICH.armorCount} 枚付ける。攻撃を受けると装甲を1枚使い、ダメージを最大 ${RICH.armorBlock} 軽減する。装甲は ${RICH.armorDuration} 秒で消える。`,
  },
  KI: {
    id: 'glow', name: '灯の導き', en: "Glow'sGuidance", trigger: 'wounded',
    desc: `ポーン格を除く味方（自身を含む）の ${Math.round(RICH.glowRatio * 100)}% 以上がHP ${Math.round(RICH.glowWoundedHp * 100)}% 以下になると発動。味方全員のHPを最大HPの ${Math.round(RICH.glowHeal * 100)}% 回復する。`,
  },
  OU: {
    id: 'lion', name: '獅子の先制', en: "Lion'sLead", trigger: 'royal',
    desc: `王駒になるとすぐ（試合開始時を含む）発動。全ての敵に、それぞれの最大HPの ${Math.round(RICH.lionDamage * 100)}% のダメージを与える。`,
  },
  KY: {
    id: 'bonVoyage', name: '海峡渡り', en: 'BonVoyage', trigger: 'royal',
    desc: `王駒になるとすぐ（試合開始時を含む）【熟達】が発動する。王位を持っている間、移動で味方の駒を飛び越えられる（敵は越えられず、終点に駒がいるマスへは進めない）。飛び越えた味方のいたマスには「水脈」が ${RICH.veinDuration} 秒残り、敵がそのマスで止まると ${RICH.veinDamage} ダメージを与えて消える。`,
  },
  KE: {
    id: 'sweetsSeller', name: '果樹の宴', en: 'SweetsSeller', trigger: 'royal',
    desc: `王駒になるとすぐ（試合開始時を含む）【熟達】が発動する。王位を持っている間、移動すると元いたマスに「実り」が生える。実りはマスを占有し、${RICH.fruitInterval} 秒ごとに ${RICH.fruitTicks} 回、上下左右の味方のHPを ${RICH.fruitHeal} 回復してから消える。`,
  },
  HI: {
    id: 'wingdom', name: '羽の王国', en: 'Wingdom', trigger: 'population',
    desc: `盤上の駒が合計 ${RICH.wingdomPopulation} 体以下になると発動。盤上のランダムな空きマスに、味方として「羽の民」を ${RICH.wingCount} 体召喚する。羽の民は最大HPがかなり低いが攻撃力は少し高く、1体ごとに「鷹」（前後左右へ突進）か「燕」（斜めへ突進）のどちらかになる。`,
  },
  KA: {
    id: 'onslaught', name: '鬼神の一撃', en: "Ogre'sOnslaught", trigger: 'outnumbered',
    desc: `味方の駒の数が敵の駒の数より ${RICH.onslaughtDeficit} 以上少なくなると発動（どちらも王駒を含む）。自身のいるマスを通る4本の線（前後・左右・2本の斜め）から、線上の敵が多い2本を選んで予告し、${RICH.onslaughtDelay} 秒後にその2本を盤の端から端まで切り裂く。そのとき線上にいる敵全てに ${RICH.onslaughtDamage} ダメージ。予告した瞬間に線上にいた敵は竦み、斬撃まで行動ゲージが止まる（自身は予告の間も動ける）。1試合に ${RICH.comebackUses} 回まで使え、2回目は切り裂いてから ${RICH.comebackRearm} 秒以上経ち、まだ条件を満たしていれば発動する。`,
  },
  FU: {
    id: 'awakening', name: '目覚め', en: 'Awakening', trigger: 'death',
    desc: '倒れると、HPが大きく回復した状態で自陣の最手前中央（埋まっていれば手前2列のなるべく手前）に復活する。【憧れ】が未発動ならすぐに発動する。',
  },
  BP: {
    id: 'innerBomb', name: 'インナー・ボム', en: 'InnerBomb', trigger: 'death',
    desc: `倒れると、王位を最も優秀で残りHPの多い味方に譲る。自身は少し後に爆発し、周囲5×5マスの敵全てに ${RICH.bombDamage} ダメージを与える。譲った結果、王駒以外の味方が残っていなければ、その時点で負けになる。`,
  },
  WP: {
    id: 'holyRemains', name: '聖骸', en: 'HolyRemains', trigger: 'death',
    desc: `倒れると、HP ${PIECES.HR.hp} の「聖骸」になる。聖骸は動かず攻撃もしないが、周囲5×5マスの味方を毎秒 ${RICH.remainsHeal} 回復し、敵の行動ゲージの溜まりを ${Math.round(RICH.remainsSlow * 100)}% に遅くする。`,
  },
  CP: {
    id: 'goodBoy', name: '名犬', en: 'GoodBoy', trigger: 'royal', spell: 'evoke',
    desc: '王駒になるとすぐ（試合開始時を含む）、「カウレヤカ」になる。前後左右へ突進、または (2,2)(2,1)(1,2) へ跳躍する。法術「喚起」を修得する。',
  },
};

export const SPELLS: Record<SpellId, SpellInfo> = {
  evoke: {
    id: 'evoke', name: '喚起', cost: 3,
    desc: `敵の全てのポーン格の行動ゲージの溜まりを ${Math.round((1 - RICH.evokeSlow) * 100)}% 遅くし、自身を除く味方の全てのポーン格の行動ゲージの溜まりを ${Math.round((RICH.evokeHaste - 1) * 100)}% 速くする（${RICH.evokeDuration} 秒間。使い直すと時間が延びる）。王位を持っているポーン格は対象外。`,
  },
  slash: {
    id: 'slash', name: '閃手', en: 'Slash', cost: 2,
    desc: `前後・左右・斜めのいずれかへ ${RICH.slashDist} マス進んだ先が空いていれば、そこへ移動する（途中の駒は通り抜ける）。移動の経路（途中の ${RICH.slashDist - 1} マス）にいる敵全てに ${RICH.slashDamage} ダメージ。`,
  },
  strike: {
    id: 'strike', name: '閃撃', en: 'LinearStrike', cost: 5, big: true,
    desc: `前後・左右・斜めのいずれかへ ${RICH.strikeDist} マス進んだ先が空いていれば、そこへ移動する（途中の駒は通り抜ける）。移動の線を盤の端から端まで前後へ伸ばし、その線上の敵全てに ${RICH.strikeDamage} ダメージ。`,
  },
  blaze: {
    id: 'blaze', name: '祭火', en: 'Blaze', cost: 4,
    desc: `前後・左右・斜めのいずれかの2マス先を「着弾点」、その斜め4マスを「飛び火点」とする。着弾点の敵に ${RICH.blazeCore}、飛び火点の敵全てに ${RICH.blazeSpark} ダメージ。自身は動かない。`,
  },
  inferno: {
    id: 'inferno', name: '劫火', en: 'InfinityFlame', cost: 5, big: true,
    desc: `前後・左右・斜めのいずれかの2マス先を「着弾点」、その前後左右4マスを「飛び火点」とする。着弾点の敵に ${RICH.blazeCore}、飛び火点の敵全てに ${RICH.blazeSpark} ダメージ。自身は動かない。着弾点と飛び火点には試合の終わりまで「残火」が残り、敵が移動・突進・押し出しで入るたびに ${RICH.emberDamage} ダメージを与える。残火は他の地形効果（水脈・暗闇・聖域）を上書きし、他の地形効果（相手の残火を含む）には上書きされない。`,
  },
  torrent: {
    id: 'torrent', name: '操波', en: 'Torrent', cost: 3,
    desc: `前後左右のいずれかの向きを選び、自身の両脇（向きに対して垂直な隣の2マス）からその向きへ波を走らせる。波は最初に当たった駒で止まり、それが敵なら ${RICH.torrentDamage} ダメージ（波が1マス進むごとに ${Math.round(RICH.torrentPerCell * 100)}% 増える。発生点の上の敵にも当たる）。味方に当たると消える。`,
  },
  tide: {
    id: 'tide', name: '操海', en: 'TidalWave', cost: 5, big: true,
    desc: `前後左右のいずれかの向きを選び、その反対側の盤の端9マスからその向きへ波を走らせる。波は発生点から ${RICH.tideDamage.length - 1} マス先まで届き、最初に当たった駒で止まる。それが敵なら、発生点からの距離 0〜${RICH.tideDamage.length - 1} に応じて ${RICH.tideDamage.join('／')} ダメージ。味方（自身を含む）に当たると消える。`,
  },
  bless: {
    id: 'bless', name: '祝福', en: 'Bless', cost: 4,
    desc: `自身と、自身から最短距離1（前後左右の移動で数え、斜めは考えない）のマスにいる味方を ${RICH.blessLarge}、最短距離2のマスにいる味方を ${RICH.blessMedium} 回復する。自身は動かない。`,
  },
  bloom: {
    id: 'bloom', name: '祝宴', en: 'CelebrationBloom', cost: 6, big: true,
    desc: `盤上のランダムな空きマス ${RICH.bloomCount} 個（それまでに自分の花畑が消費された数だけ減る）に「花畑」を咲かせる。前回の祝宴の花畑は消える（消費には数えない）。花畑は試合の終わりまで残り、味方が移動・突進・押し出しで入ると消費されて ${RICH.flowerHeal} 回復し、敵が入ると消費されて ${RICH.flowerDamage} ダメージを受ける。花畑は他の地形効果（水脈・暗闇・聖域・相手の花畑）を上書きするが、残火のマスには咲かない。自身は動かない。`,
  },
  gate: {
    id: 'gate', name: '神眼', en: 'Gate', cost: 4,
    desc: `前後・左右・斜めのいずれかへ進めるだけ進む。盤の端に着いたら、反対側の端へ瞬間移動して同じ向きにもう一度進めるだけ進む（瞬間移動は1回まで。瞬間移動先に駒がいれば端で止まる）。止まったマスの進む向きの隣に敵がいれば、${RICH.gateDamage} ダメージ（距離による補正は無い）。敵がいなくても移動として使える。移動したマス数（最大 ${RICH.gateStiffCap}）に応じて突進と同じ硬直がある。`,
  },
  worldCut: {
    id: 'worldCut', name: '星喰い', en: 'WorldCutting', cost: 7, big: true,
    desc: `「縦」（画面の上下の端の行）か「横」（画面の左右の端の列）を選ぶ。そのマスが黒く点滅し、${RICH.cutDelay} 秒後に盤から消える（他のどの地形効果よりも強く、そこにあった地形効果も消える）。消えたマスにいた駒は、敵味方を問わず、成りが未発動のポーン格・開拓地・実りなら倒れた扱いで消え、それ以外は ${RICH.cutDamage} ダメージを受けてから新しい盤の近くの空きマスへ移される。王位を持っている駒（自身を含む）はダメージを受けずに移されるだけ。王駒1体につき1試合 ${RICH.cutPerKing} 回まで。縦・横はそれぞれ両陣営あわせて ${RICH.cutPerAxis} 回まで（盤は最小 5×5 まで縮む）。盤の端を参照する全ての効果（最奥1列・【目覚め】の復活位置・壁蹴り・崩落・聖域・操海・神眼など）は新しい盤の端を使う。移された駒が新しい最奥1列にいれば、成りがその場で発動する。`,
  },
};

/** 駒種の「成り」（無ければ null） */
export function promotionOf(rule: RuleSet, kind: PieceId): PromotionInfo | null {
  if (rule === 'rich') return RICH_PROMOTIONS[kind] ?? standardPromotion(kind);
  return standardPromotion(kind);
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
      const ids = LONGING_POOL.map((k) => (k.length === 1 ? (`B${k}` as PieceId) : (k as PieceId)));
      return avg(ids) - val(kind);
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

/** 【献身】の対象＝味方の王駒（いなければ null）。守る側の能力なので、自身が王位を持っている間は使えない */
export function devotionTarget(_rule: RuleSet, u: Unit, units: readonly Unit[]): Unit | null {
  if (u.isKing) return null;
  const k = units.find((a) => a.team === u.team && a.isKing && a.alive);
  const ok = !!k && k.bombAt === undefined && !k.guardedBy && !PIECES[k.kind].immobile;
  return ok ? k : null;
}

/** 成りゲージの進み具合（0〜1） */
export function promotionProgress(info: PromotionInfo, u: Unit, units: readonly Unit[], rule: RuleSet): number {
  switch (info.trigger) {
    case 'kills': return Math.min(1, u.stats.kills / RICH.headhuntKills);
    case 'actions': return Math.min(1, (u.deeds ?? 0) / RICH.exploitActions);
    case 'rulumFull': {
      const m = rulumMax(u);
      return m ? Math.min(1, (u.rulum ?? 0) / m) : 0;
    }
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
