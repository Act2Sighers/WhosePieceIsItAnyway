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
  | 'bonVoyage' | 'sweetsSeller' | 'wingdom' | 'onslaught'
  | 'mirror' | 'glow' | 'lion';

export interface PromotionInfo {
  id: PromotionId;
  name: string;
  en: string;
  desc: string;
  /**
   * 発動条件：lastColumn＝相手陣営の最奥1列に到達／ready＝使えるようになったらすぐ（試合開始時、またはその駒種になったとき）／
   * adjacent＝対象の隣に到達／kills＝撃破数が閾値以上
   */
  trigger: 'lastColumn' | 'ready' | 'adjacent' | 'kills';
  /** lastColumn の範囲（最奥から何列か。省略時は1列） */
  zone?: number;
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
   * population：盤上の駒の総数が閾値以下／lowHp：自身の残りHPが閾値以下
   * teamDamage：味方全体の被ダメージ合計が閾値以上／wounded：傷ついた味方の割合が閾値以上
   */
  trigger: 'death' | 'royal' | 'population' | 'lowHp' | 'teamDamage' | 'wounded';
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
  /** 【海峡渡り】水脈が残る秒数と、踏んだ敵へのダメージ */
  veinDuration: 20,
  veinDamage: 30,
  /** 【果樹の宴】実りの回復の間隔（秒）・回数・1回の回復量 */
  fruitInterval: 1.2,
  fruitTicks: 3,
  fruitHeal: 8,
  /** 【羽の王国】盤上の駒（両陣営の合計、開拓地・実り・爆発待ちは除く）がこの数以下で発動 */
  wingdomPopulation: 20,
  /** 【羽の王国】召喚する羽の民の数 */
  wingCount: 4,
  /** 【鬼神の一撃】発動する残りHPの割合と、対角線上の敵へのダメージ */
  onslaughtHp: 0.5,
  onslaughtDamage: 80,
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
  glowHeal: 0.4,
  /** 【調略】に必要な撃破数と、寝返った駒のHP（最大HPに対する割合） */
  headhuntKills: 2,
  headhuntHp: 0.5,
  /** 【獅子の先制】全ての敵に与えるダメージ（その駒の最大HPに対する割合） */
  lionDamage: 0.1,
};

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
    desc: '相手陣営の最奥1列に到達すると、飛車・角行・銀将・金将・玉将・ナイト・ルーク・ビショップ・クイーン・キング・アシュヴァ・ガジャ・ラタ・マントリ・ラージャのいずれか（ランダム）になり、HPをそれなりに回復する。なった先の駒の成りは使えない（王位を持っている歩兵なら使える）。',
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
    id: 'mastery', name: '熟達', en: 'Mastery', trigger: 'lastColumn', zone: 2, to: ['HK'],
    desc: '相手陣営の最奥2列に到達すると「山霊」になる（桂馬は2列ずつ進むので、前列から出た桂馬は最奥1列に届かない）。前後2マス＋左右1マス、または左右2マスへ跳躍する。',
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
    desc: `味方の王駒（自身が王駒なら、自身以外で最も価値の高い味方）の隣に着くと、その駒と契約する。自身の最大HPとHPが ${RICH.devotionBonus} 増え、以後その駒が受けるダメージはすべて自身が代わりに受ける（自身のHPを超えた分は消える）。どちらかが倒れる・寝返るなどすると契約は切れ、別の銀将が改めて契約できる。他の銀将や契約済みの駒とは契約できない。`,
  },
  KI: {
    id: 'lamplight', name: '灯篭', en: 'Lamplight', trigger: 'ready',
    desc: `すぐに発動（試合開始時、または【憧れ】などで金将になったとき）。以後、攻撃の代わりに「回復」も選べる：移動先に傷ついた味方がいれば、そのHPを ${RICH.lamplightHeal} 回復する。`,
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
    id: 'onslaught', name: '鬼神の一撃', en: "Ogre'sOnslaught", trigger: 'lowHp',
    desc: `自身の残りHPが ${Math.round(RICH.onslaughtHp * 100)}% 以下になると発動。盤面の2本の対角線上（17マス）にいる敵全てに ${RICH.onslaughtDamage} ダメージを与える。`,
  },
  FU: {
    id: 'awakening', name: '目覚め', en: 'Awakening', trigger: 'death',
    desc: '倒れると、HPが大きく回復した状態で自陣の最手前中央（埋まっていれば手前2列のなるべく手前）に復活する。【憧れ】が未発動ならすぐに発動する。',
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

/** 成りの「最奥の列に到達」を満たすか */
export function inPromotionZone(info: PromotionInfo, team: Team, x: number): boolean {
  const depth = team === 0 ? x : BOARD_SIZE - 1 - x;
  return depth >= BOARD_SIZE - (info.zone ?? 1);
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
  const ok = (a: Unit) => a !== u && a.team === u.team && a.alive && a.bombAt === undefined && !a.guardedBy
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
    case 'kills': return Math.min(1, u.stats.kills / RICH.headhuntKills);
    case 'ready': return 1;
    case 'adjacent': {
      const t = devotionTarget(rule, u, units);
      if (!t) return 0;
      const d = Math.max(Math.abs(t.x - u.x), Math.abs(t.y - u.y));
      return Math.max(0, Math.min(1, 1 - (d - 1) / (BOARD_SIZE - 2)));
    }
    default: {
      const depth = u.team === 0 ? u.x : BOARD_SIZE - 1 - u.x;
      return Math.min(1, depth / (BOARD_SIZE - (info.zone ?? 1)));
    }
  }
}
