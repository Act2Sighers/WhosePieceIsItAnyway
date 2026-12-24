// ストーリーモードのステージ：ワールドの盤面の端にある出入口から入る。
// 入口の場所はストーリーデータの出入口（src/story/data/story.json。エディターで置く）で決める。
// 出入口を塞いでいる白い碁石は、前のステージをクリアすると退けられる（ステージが解放される）。
// 黒い碁石は固定の壁で、退けられることは無い。

import type { PieceId } from '../core/pieces';
import type { UnitMods } from '../core/types';

export type StageId = '1-1-1' | '1-2-A' | '1-2-B' | '1-EX-1' | '1-EX-2' | '1-EX-3';

/**
 * ステージの中身（連戦）。数値の基準は src/story/run/tables.ts。
 * 体数・コストの上限は、王位が固定の駒を除いて数える
 */
export interface StageRunDef {
  /** 戦いの数（最後の1戦はボス戦） */
  battles: number;
  /** 敵として出る駒種（助っ人の駒種も同じ） */
  pool: PieceId[];
  /** ボス（王位を持つ）。mods はシステム側の強化 */
  boss: { kind: PieceId; mods?: UnitMods };
  /** プレイヤー側の王位：駒種に固定（その駒は必ず持ち込み、上限に数えない）か、持ち込む駒から選ぶか */
  royal: { fixed: PieceId } | 'choose';
  /** 出撃準備で持ち込める体数とコストの上限 */
  maxPieces: number;
  maxCost: number;
  /** 敵の予算：1戦目、1戦ごとの増え方、ボス戦（ボス以外の駒の分） */
  budget: { start: number; step: number; boss: number };
  /** 初回クリア報酬（常駐駒に加わる駒） */
  firstReward: PieceId[];
  /** 固定報酬（クリアするたびにもらえる PZ） */
  prize: number;
}

export interface StageDef {
  id: StageId;
  name: string;
  /** このステージをクリアすると解放される（null なら最初から解放されている） */
  unlockedBy: StageId | null;
  /** 連戦の中身（まだ無いステージは undefined） */
  run?: StageRunDef;
}

/** 将棋編のステージ */
export const STAGES: StageDef[] = [
  {
    id: '1-1-1', name: '兵の一歩', unlockedBy: null,
    run: {
      battles: 3, pool: ['FU', 'KY', 'KE'],
      boss: { kind: 'FU', mods: { promo: 'standard', promoEase: 3 } },
      royal: { fixed: 'OU' }, maxPieces: 4, maxCost: 13,
      budget: { start: 12, step: 3, boss: 15 },
      firstReward: ['FU', 'FU'], prize: 30,
    },
  },
  {
    id: '1-2-A', name: '銀の城壁', unlockedBy: '1-1-1',
    run: {
      battles: 7, pool: ['FU', 'KY', 'KE', 'KA'],
      boss: { kind: 'GI', mods: { promo: 'standard', promoEase: 3, awaken: true } },
      royal: { fixed: 'OU' }, maxPieces: 6, maxCost: 20,
      budget: { start: 15, step: 1.5, boss: 19 },
      firstReward: ['GI'], prize: 70,
    },
  },
  {
    id: '1-2-B', name: '金の灯籠', unlockedBy: '1-1-1',
    run: {
      battles: 7, pool: ['FU', 'KY', 'KE', 'HI'],
      boss: { kind: 'KI', mods: { awaken: true } },
      royal: { fixed: 'OU' }, maxPieces: 6, maxCost: 20,
      budget: { start: 15, step: 1.5, boss: 17 },
      firstReward: ['KI'], prize: 70,
    },
  },
  { id: '1-EX-1', name: '碁石積みを探して 前編', unlockedBy: null },
  { id: '1-EX-2', name: '碁石積みを探して 中編', unlockedBy: '1-EX-1' },
  { id: '1-EX-3', name: '碁石積みを探して 後編', unlockedBy: '1-EX-2' },
];

export function isStageId(v: unknown): v is StageId {
  return STAGES.some((s) => s.id === v);
}

export function stageById(id: StageId): StageDef {
  return STAGES.find((s) => s.id === id)!;
}

/** ステージが解放されているか（cleared はクリアしたステージ） */
export function isUnlocked(s: StageDef, cleared: ReadonlySet<StageId>): boolean {
  return s.unlockedBy === null || cleared.has(s.unlockedBy);
}

/** 解放されているステージ */
export function unlockedStages(cleared: ReadonlySet<StageId>): Set<StageId> {
  return new Set(STAGES.filter((s) => isUnlocked(s, cleared)).map((s) => s.id));
}

/** 表示用：「1-1-1　兵の一歩」 */
export function stageTitle(s: StageDef): string {
  return `${s.id}　${s.name}`;
}
