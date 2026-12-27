// ストーリーモードの連戦の数値表。
// 観戦モードの調整（src/core/pieces.ts・abilities.ts）とは別に持ち、観戦モードの数値はここの都合で書き換えない。
// 使用コスト・強化の幅・敵の予算などは、ここだけで調整できるようにしている。
import { PLACEABLE_IDS, pieceDef, type PieceDef, type PieceId, type Vec } from '../../core/pieces';
import { PAWN_CLASS } from '../../core/abilities';
import { movedDef } from '../../core/rules';
import type { BattleOptions, MoveSet, MoveTable } from '../../core/types';

// ---------------- 駒種の動き ----------------
// 前方にしか進めない駒は、連戦では盤の端で何もできなくなりやすいので、ストーリーモードでは動きを差し替える。
// 観戦モードの動きは変えない（ここの表は、ストーリーモードの戦闘にだけ渡す）。
const PAWN_LIKE: MoveSet = {
  // 前方・後方に1マス（移動と攻撃）、左右に1マス（攻撃だけ）。初回だけ2マス前進できる。斜め前への攻撃は無い
  steps: [[1, 0], [-1, 0]] as Vec[], slides: [], extraAttacks: [[0, 1], [0, -1]] as Vec[], pawnDouble: true,
};
export const STORY_MOVES: MoveTable = {
  // 歩兵と、同じ動き（前1マス・初回2マス・斜め前への攻撃）を持つポーン格：ポーン（黒・白）・パダーティ・筒子・素札
  FU: PAWN_LIKE, BP: PAWN_LIKE, WP: PAWN_LIKE, CP: PAWN_LIKE, MD: PAWN_LIKE, FJ: PAWN_LIKE,
  // 香車：前方・後方へ突進、左右に1マス（攻撃だけ）
  KY: { steps: [], slides: [[1, 0], [-1, 0]], extraAttacks: [[0, 1], [0, -1]] },
  // 桂馬：前後2マス＋左右1マス（跳躍）
  KE: { steps: [[2, 1], [2, -1], [-2, 1], [-2, -1]], slides: [], extraAttacks: [] },
};

/** ストーリーモードの【憧れ】の候補：編成で置ける駒種のうち、ポーン格（歩兵・黒のポーン・白のポーン・パダーティ・ナンバーズ・筒子・素札）を除く全て（40種）。
 * どれも同じ確率で1回の抽選で選ぶ。香車・桂馬も、ストーリーモードでは前にしか進めない駒ではなくなったので含める */
export const STORY_LONGING_POOL: readonly PieceId[] = PLACEABLE_IDS.filter((k) => !PAWN_CLASS.includes(k));

/** ストーリーモードの戦闘の設定（成り・王位覚醒は修得したものだけ、動きは STORY_MOVES、【憧れ】の候補は STORY_LONGING_POOL） */
export const STORY_BATTLE: BattleOptions = { learnedOnly: true, moves: STORY_MOVES, longingPool: STORY_LONGING_POOL };

/** ストーリーモードでの駒種の定義（リッチルールの性能に、動きの差し替えを当てたもの） */
export function storyPieceDef(kind: PieceId): PieceDef {
  return movedDef(STORY_MOVES, kind, pieceDef(kind, true));
}

/** 駒種の使用コスト（出撃準備の上限と、敵の予算の両方に使う）。
 * ストーリーモードの動き・修得前の状態（成り・王位覚醒なし）での自動対戦から見積もった強さ（歩兵＝1）に、
 * 歩兵＝3 として整数に丸めた値。香車 1.24・桂馬 0.70・銀将 1.56・金将 2.08・飛車 1.34・角行 1.26・玉将 2.3 */
export const PIECE_COST: Partial<Record<PieceId, number>> = {
  FU: 3, KY: 4, KE: 2, GI: 5, KI: 6, HI: 4, KA: 4, OU: 7,
};

/** 使用コスト（表に無い駒種は 5） */
export function pieceCost(kind: PieceId): number {
  return PIECE_COST[kind] ?? 5;
}

/** 基本パラメータの種類 */
export type StatKey = 'hp' | 'atk' | 'speed';
export const STAT_LABEL: Record<StatKey, string> = { hp: 'HP', atk: '攻撃力', speed: '行動速度' };

/** アップグレード（一時強化）の強化の幅（割合） */
export const UPGRADE = {
  /** 1体・1種類 */
  single: { hp: 0.3, atk: 0.25, speed: 0.15 } as Record<StatKey, number>,
  /** 1体・2種類（それぞれ） */
  double: { hp: 0.18, atk: 0.15, speed: 0.09 } as Record<StatKey, number>,
  /** 陣営全体・1種類 */
  team: { hp: 0.1, atk: 0.08, speed: 0.05 } as Record<StatKey, number>,
};

/** アップグレードの種類ごとの出やすさ（重み） */
export const UPGRADE_WEIGHT = {
  single: 3,
  double: 2,
  dir: 2,
  helper: 2,
  promo: 2,
  ease: 1.5,
  awaken: 1,
  team: 1.5,
};

/** 敵：システム側の強化（後半の戦いで一部の敵に付ける）の予算の消費と強化の幅 */
export const ENEMY_BOOST = { cost: 1, amount: 0.2, max: 3 };
/** 敵の駒の数の上限（王位の駒を含む） */
export const ENEMY_MAX = 10;
/** 助っ人を含めた味方の駒の数の上限（王位の駒を含む。配置区域のマスの数） */
export const TEAM_MAX = 18;
