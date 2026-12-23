// ストーリーモードのステージ：ワールドの盤面の端にある出入口から入る。
// 出入口を塞いでいる白い碁石は、前のステージをクリアすると退けられる（ステージが解放される）。
// 黒い碁石は固定の壁で、退けられることは無い。
import type { AreaId, Side } from './field';

export type StageId = '1-1-1' | '1-2-A' | '1-2-B' | '1-EX-1' | '1-EX-2' | '1-EX-3';

export interface StageDef {
  id: StageId;
  name: string;
  /** 出入口：区域・盤面・辺と、辺に沿った出入口のマスの位置（0〜8。左／上から数える） */
  area: AreaId;
  board: string;
  side: Side;
  cells: number[];
  /** このステージをクリアすると解放される（null なら最初から解放されている） */
  unlockedBy: StageId | null;
}

/** 将棋編のステージ */
export const STAGES: StageDef[] = [
  { id: '1-1-1', name: '兵の一歩', area: 'shogi', board: 'A', side: 'left', cells: [2, 3], unlockedBy: null },
  { id: '1-2-A', name: '銀の城壁', area: 'shogi', board: 'A', side: 'top', cells: [2, 3], unlockedBy: '1-1-1' },
  { id: '1-2-B', name: '金の灯籠', area: 'shogi', board: 'A', side: 'top', cells: [5, 6], unlockedBy: '1-1-1' },
  { id: '1-EX-1', name: '碁石積みを探して 前編', area: 'shogi', board: 'B', side: 'right', cells: [5, 6], unlockedBy: null },
  { id: '1-EX-2', name: '碁石積みを探して 中編', area: 'shogi', board: 'B', side: 'right', cells: [2, 3], unlockedBy: '1-EX-1' },
  { id: '1-EX-3', name: '碁石積みを探して 後編', area: 'shogi', board: 'B', side: 'top', cells: [3, 4, 5], unlockedBy: '1-EX-2' },
];

export function isStageId(v: unknown): v is StageId {
  return STAGES.some((s) => s.id === v);
}

export function stageById(id: StageId): StageDef {
  return STAGES.find((s) => s.id === id)!;
}

/** 盤面の辺の出入口のマスにあるステージ */
export function stageAt(area: AreaId, board: string, side: Side, along: number): StageDef | null {
  return STAGES.find((s) => s.area === area && s.board === board && s.side === side && s.cells.includes(along)) ?? null;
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
