// ストーリーモードの連戦の数値表。
// 観戦モードの調整（src/core/pieces.ts・abilities.ts）とは別に持ち、観戦モードの数値はここの都合で書き換えない。
// 使用コスト・強化の幅・敵の予算などは、ここだけで調整できるようにしている。
import type { PieceId } from '../../core/pieces';

/** 駒種の使用コスト（出撃準備の上限と、敵の予算の両方に使う） */
export const PIECE_COST: Partial<Record<PieceId, number>> = {
  FU: 1, KY: 2, KE: 2, GI: 3, KI: 3, HI: 4, KA: 4, OU: 3,
};

/** 使用コスト（表に無い駒種は 3） */
export function pieceCost(kind: PieceId): number {
  return PIECE_COST[kind] ?? 3;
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
