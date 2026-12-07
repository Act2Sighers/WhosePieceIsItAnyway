// 「成り」と「王位覚醒」の定義（名前・発動条件・説明・数値）。
// 効果そのものの処理は battle.ts にある。
//
//   成り     … 各駒が1試合に1回まで。進み具合は成りゲージで見せる
//   王位覚醒 … 王駒になっている駒だけが1試合に1回まで。進み具合は見せない
//
// スタンダードルールでは従来の成り（最奥1列で promoteTo へ）だけが働き、王位覚醒は無い。
// リッチルールで内容が決まっていない駒種は、従来の成りを「通常の成り」として使う。
import { BOARD_SIZE, PIECES, type PieceId } from './pieces';
import type { RuleSet, Team, Unit } from './types';

export type PromotionId =
  | 'standard' | 'longing' | 'promotion' | 'cultivate' | 'mastery' | 'dragonize'
  | 'devotion' | 'lamplight' | 'headhunt';
export type AwakeningId =
  | 'awakening' | 'innerBomb' | 'holyRemains' | 'goodBoy'
  | 'voyage' | 'traverse' | 'aerobatic' | 'smash'
  | 'mirror' | 'glow' | 'lion';

export interface PromotionInfo {
  id: PromotionId;
  name: string;
  en: string;
  desc: string;
  /**
   * 発動条件：lastColumn＝相手陣営の最奥1列に到達／distance＝合計移動距離が閾値以上／
   * start＝すぐに（試合開始時）／adjacent＝対象の隣に到達／kills＝撃破数が閾値以上
   */
  trigger: 'lastColumn' | 'distance' | 'start' | 'adjacent' | 'kills';
  /** 成り先（決まっている場合） */
  to?: PieceId[];
}

export interface AwakeningInfo {
  id: AwakeningId;
  name: string;
  en: string;
  desc: string;
  /**
   * death：王駒の状態で倒れたとき／royal：王位を得たとき（試合開始時を含む）
   * population：盤上の駒の総数が閾値以下／damage：自身の与えた合計ダメージが閾値以上
   * teamDamage：味方全体の被ダメージ合計が閾値以上／wounded：傷ついた味方の割合が閾値以上
   */
  trigger: 'death' | 'royal' | 'population' | 'damage' | 'teamDamage' | 'wounded';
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
  /** 【山越え】回復量 */
  traverseHeal: 25,
  /** 【龍化】に必要な合計移動距離（マス） */
  dragonizeDistance: 16,
  /** 【飛行術】盤上の駒（両陣営の合計、開拓地・爆発待ちは除く）がこの数以下で発動 */
  aerobaticPopulation: 14,
  /** 【飛行術】回避の確率 */
  evadeChance: 0.2,
  /** 【衝撃術】発動に必要な合計与ダメージ */
  smashDamage: 80,
  /** 【衝撃術】衝撃が起きる突進の最小移動距離 */
  smashMinDist: 3,
  /** 【衝撃術】衝撃の確率 */
  smashChance: 0.5,
  /** 【衝撃術】衝撃を受けた敵の行動ゲージの速さの倍率と、その秒数 */
  smashSlow: 0.35,
  smashDuration: 3,
  /** 王位覚醒による行動速度の上昇（中程度：【海渡り】【山越え】／大幅：【飛行術】【衝撃術】） */
  royalSpeedMedium: 1.25,
  royalSpeedLarge: 1.5,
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
  lamplightHeal: 15,
  /** 【灯の導き】HPがこの割合以下の味方を「傷ついた」とみなす */
  glowWoundedHp: 0.6,
  /** 【灯の導き】傷ついた味方（ポーン格を除く）がこの割合以上で発動 */
  glowRatio: 0.5,
  /** 【灯の導き】回復量（最大HPに対する割合） */
  glowHeal: 0.5,
  /** 【調略】に必要な撃破数と、寝返った駒のHP（最大HPに対する割合） */
  headhuntKills: 3,
  headhuntHp: 0.5,
  /** 【獅子の先制】王位を持つ駒へのダメージ倍率／王位を持つ駒から受けるダメージ倍率 */
  lionAttack: 1.6,
  lionGuard: 0.7,
};

/** ポーン格（【灯の導き】の判定から外す） */
export const PAWN_CLASS: PieceId[] = ['FU', 'BP', 'WP', 'CP'];
/** 倒れたときに発動する能力を持つ駒種（【調略】の対象にできない） */
export const DEATH_ABILITY_KINDS: PieceId[] = ['FU', 'BP', 'WP'];

const pct = (r: number) => `${Math.round((r - 1) * 100)}%`;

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
    desc: '相手陣営の最奥1列に到達すると、飛車・角行・銀将・金将・玉将・ナイト・ルーク・ビショップ・クイーン・キング・アシュヴァ・ガジャ・ラタ・マントリ・ラージャのいずれか（ランダム）になり、HPをそれなりに回復する。なった先の駒の成りは使えない。',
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
    desc: '相手陣営の最奥1列に到達すると「六方香」になる。前・前斜め・後斜め・後へ突進する。',
  },
  KE: {
    id: 'mastery', name: '熟達', en: 'Mastery', trigger: 'lastColumn', to: ['HK'],
    desc: '相手陣営の最奥1列に到達すると「六方桂」になる。前後2マス＋左右1マス、または左右2マスへ跳躍する。',
  },
  HI: {
    id: 'dragonize', name: '龍化', en: 'Dragonize', trigger: 'distance', to: ['RY'],
    desc: `合計移動距離が ${RICH.dragonizeDistance} マスに達すると「龍王」になる。前後左右へ突進、または斜め1マス。`,
  },
  KA: {
    id: 'dragonize', name: '龍化', en: 'Dragonize', trigger: 'distance', to: ['UM'],
    desc: `合計移動距離が ${RICH.dragonizeDistance} マスに達すると「龍馬」になる。斜めへ突進、または前後左右1マス。`,
  },
  GI: {
    id: 'devotion', name: '献身', en: 'Devotion', trigger: 'adjacent',
    desc: `味方の王駒（自身が王駒なら、自身以外で最も価値の高い味方）の隣に着くと、その駒と契約する。互いの残りHPを合わせて ${RICH.devotionBonus} 増やし、以後そのHPを共有する（倒れるときは同時）。他の銀将や契約済みの駒とは契約できない。`,
  },
  KI: {
    id: 'lamplight', name: '灯篭', en: 'Lamplight', trigger: 'start',
    desc: `試合開始時に発動。以後、攻撃の代わりに「回復」も選べる：移動先に傷ついた味方がいれば、そのHPを ${RICH.lamplightHeal} 回復する。`,
  },
  OU: {
    id: 'headhunt', name: '調略', en: 'Headhunt', trigger: 'kills',
    desc: `敵を合計 ${RICH.headhuntKills} 体倒すと発動。そのとき倒した敵を、自陣営の駒としてHP ${Math.round(RICH.headhuntHp * 100)}% でその場に復活させる（成りの使用状況は引き継ぐ）。王駒と、倒れたときに発動する能力を持つ駒（歩兵・黒のポーン・白のポーン）は対象外で、その場合は次に倒した対象にできる駒で発動する。`,
  },
  CP: {
    id: 'cultivate', name: '開拓', en: 'Cultivate', trigger: 'lastColumn',
    desc: `相手陣営の最奥1列に到達すると「開拓地」になる。開拓地は攻撃されず、駒の数にも数えない。開拓地1つにつき味方全員の行動ゲージが ${Math.round(RICH.cultivateHaste * 100)}% 速く溜まる（重なる）。`,
  },
};

const RICH_AWAKENINGS: Partial<Record<PieceId, AwakeningInfo>> = {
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
    desc: `王駒になるとすぐ（試合開始時を含む）発動。自身の攻撃は王位を持つ駒に ${RICH.lionAttack} 倍のダメージを与え、王位を持つ駒から受けるダメージは ${RICH.lionGuard} 倍になる。`,
  },
  KY: {
    id: 'voyage', name: '海渡り', en: 'Voyage', trigger: 'royal',
    desc: `王駒になるとすぐ（試合開始時を含む）【熟達】が発動する。王位を持っている間、行動速度が ${pct(RICH.royalSpeedMedium)} 上がり、移動で味方の駒を飛び越えられる（敵は越えられず、終点に駒がいるマスへは進めない）。`,
  },
  KE: {
    id: 'traverse', name: '山越え', en: 'Traverse', trigger: 'royal',
    desc: `王駒になるとすぐ（試合開始時を含む）【熟達】が発動する。王位を持っている間、行動速度が ${pct(RICH.royalSpeedMedium)} 上がり、攻撃の代わりに「回復」を行う：移動先に傷ついた味方がいれば、その味方のHPを ${RICH.traverseHeal} 回復する（敵は攻撃できない）。`,
  },
  HI: {
    id: 'aerobatic', name: '飛行術', en: 'Aerobatic', trigger: 'population',
    desc: `盤上の駒が合計 ${RICH.aerobaticPopulation} 体以下になると発動。以後、敵から攻撃を受けたとき ${Math.round(RICH.evadeChance * 100)}% で「回避」し、ダメージを受けない（代わりに自身の行動ゲージが0に戻る）。王位を持っている間、行動速度が ${pct(RICH.royalSpeedLarge)} 上がる。`,
  },
  KA: {
    id: 'smash', name: '衝撃術', en: 'Smash', trigger: 'damage',
    desc: `自身の与えた合計ダメージが ${RICH.smashDamage} に達すると発動。以後、${RICH.smashMinDist}マス以上移動してからの突進攻撃で ${Math.round(RICH.smashChance * 100)}% の確率で「衝撃」が起き、受けた敵の行動ゲージの溜まりが ${RICH.smashDuration} 秒間 ${Math.round(RICH.smashSlow * 100)}% に遅くなる。王位を持っている間、行動速度が ${pct(RICH.royalSpeedLarge)} 上がる。`,
  },
  FU: {
    id: 'awakening', name: '目覚め', en: 'Awakening', trigger: 'death',
    desc: '倒れると、HPが大きく回復した状態で自陣の最手前中央（埋まっていれば手前2列のなるべく手前）に復活する。【憧れ】が未発動ならすぐに発動し、以後は【憧れ】でなった先の駒の成りも使える。',
  },
  BP: {
    id: 'innerBomb', name: 'インナー・ボム', en: 'InnerBomb', trigger: 'death',
    desc: `倒れると、王位を最も優秀で残りHPの多い味方に譲る。自身は少し後に爆発し、周囲5×5マスの敵全てに ${RICH.bombDamage} ダメージを与える。`,
  },
  WP: {
    id: 'holyRemains', name: '聖骸', en: 'HolyRemains', trigger: 'death',
    desc: `倒れると、HP ${PIECES.HR.hp} の「聖骸」になる。聖骸は動かず攻撃もしないが、周囲5×5マスの味方を毎秒 ${RICH.remainsHeal} 回復し、敵の行動ゲージの溜まりを ${Math.round(RICH.remainsSlow * 100)}% に遅くする。`,
  },
  CP: {
    id: 'goodBoy', name: '名犬', en: 'GoodBoy', trigger: 'royal',
    desc: '王駒になるとすぐ（試合開始時を含む）、「カウレヤカ」になる。前後左右へ突進、または (2,2)(2,1)(1,2) へ跳躍する。',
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
  return team === 0 ? BOARD_SIZE - 1 : 0;
}

/** 「最奥1列に到達」の進み具合（自陣の最後列 0 〜 敵陣の最奥 1） */
export function lastColumnProgress(team: Team, x: number): number {
  return team === 0 ? x / (BOARD_SIZE - 1) : (BOARD_SIZE - 1 - x) / (BOARD_SIZE - 1);
}

/** AI用：成りで得られる価値の見積もり */
export function promotionGain(rule: RuleSet, kind: PieceId): number {
  const p = promotionOf(rule, kind);
  if (!p) return 0;
  const avg = (ids: readonly PieceId[]) => ids.reduce((a, k) => a + PIECES[k].value, 0) / ids.length;
  switch (p.id) {
    case 'longing': {
      const ids = LONGING_POOL.map((k) => (k.length === 1 ? (`B${k}` as PieceId) : (k as PieceId)));
      return avg(ids) - PIECES[kind].value;
    }
    case 'cultivate':
      return RICH.cultivateValue;
    case 'devotion':
      return RICH.devotionValue;
    case 'lamplight':
    case 'headhunt':
      return 0;
    default:
      return avg(p.to ?? PIECES[kind].promoteTo!) - PIECES[kind].value;
  }
}

/** 【献身】を持つ（持っていた）駒か。他の【献身】持ちとは契約できない */
export function isDevotee(rule: RuleSet, u: Unit): boolean {
  return promotionOf(rule, u.stats.originalKind)?.id === 'devotion'
    || (u.promoKind !== null && promotionOf(rule, u.promoKind)?.id === 'devotion');
}

/** 【献身】の対象（いなければ null） */
export function devotionTarget(rule: RuleSet, u: Unit, units: readonly Unit[]): Unit | null {
  const ok = (a: Unit) => a !== u && a.team === u.team && a.alive && a.bombAt === undefined && !a.bond
    && !PIECES[a.kind].immobile && !isDevotee(rule, a);
  if (!u.isKing) {
    const k = units.find((a) => a.team === u.team && a.isKing && a.alive);
    return k && ok(k) ? k : null;
  }
  let best: Unit | null = null;
  for (const a of units) if (ok(a) && (!best || PIECES[a.kind].value > PIECES[best.kind].value)) best = a;
  return best;
}

/** 成りゲージの進み具合（0〜1） */
export function promotionProgress(info: PromotionInfo, u: Unit, units: readonly Unit[], rule: RuleSet): number {
  switch (info.trigger) {
    case 'distance': return Math.min(1, u.traveled / RICH.dragonizeDistance);
    case 'kills': return Math.min(1, u.stats.kills / RICH.headhuntKills);
    case 'start': return 1;
    case 'adjacent': {
      const t = devotionTarget(rule, u, units);
      if (!t) return 0;
      const d = Math.max(Math.abs(t.x - u.x), Math.abs(t.y - u.y));
      return Math.max(0, Math.min(1, 1 - (d - 1) / (BOARD_SIZE - 2)));
    }
    default: return lastColumnProgress(u.team, u.x);
  }
}
