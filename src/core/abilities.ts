// 「成り」と「王位覚醒」の定義（名前・発動条件・説明・数値）。
// 効果そのものの処理は battle.ts にある。
//
//   成り     … 各駒が1試合に1回まで。進み具合は成りゲージで見せる
//   王位覚醒 … 王駒になっている駒だけが1試合に1回まで。進み具合は見せない
//
// スタンダードルールでは従来の成り（最奥1列で promoteTo へ）だけが働き、王位覚醒は無い。
// リッチルールで内容が決まっていない駒種は、従来の成りを「通常の成り」として使う。
import { BOARD_SIZE, PIECES, type PieceId } from './pieces';
import type { RuleSet, Team } from './types';

export type PromotionId = 'standard' | 'longing' | 'promotion' | 'cultivate';
export type AwakeningId = 'awakening' | 'innerBomb' | 'holyRemains' | 'goodBoy';

export interface PromotionInfo {
  id: PromotionId;
  name: string;
  en: string;
  desc: string;
  /** 発動条件（今は全て「相手陣営の最奥1列に到達」） */
  trigger: 'lastColumn';
}

export interface AwakeningInfo {
  id: AwakeningId;
  name: string;
  en: string;
  desc: string;
  /** death：王駒の状態で倒れたとき／royal：王位を得たとき（試合開始時を含む） */
  trigger: 'death' | 'royal';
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
};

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
  CP: {
    id: 'cultivate', name: '開拓', en: 'Cultivate', trigger: 'lastColumn',
    desc: `相手陣営の最奥1列に到達すると「開拓地」になる。開拓地は攻撃されず、駒の数にも数えない。開拓地1つにつき味方全員の行動ゲージが ${Math.round(RICH.cultivateHaste * 100)}% 速く溜まる（重なる）。`,
  },
};

const RICH_AWAKENINGS: Partial<Record<PieceId, AwakeningInfo>> = {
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
    default:
      return avg(PIECES[kind].promoteTo!) - PIECES[kind].value;
  }
}
