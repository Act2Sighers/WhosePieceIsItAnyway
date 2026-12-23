// ストーリーモードのステージ：ワールドの盤面の端にある出入口から入る。
// 入口の場所はストーリーデータの出入口（src/story/data/story.json。エディターで置く）で決める。
// 出入口を塞いでいる白い碁石は、前のステージをクリアすると退けられる（ステージが解放される）。
// 黒い碁石は固定の壁で、退けられることは無い。

export type StageId = '1-1-1' | '1-2-A' | '1-2-B' | '1-EX-1' | '1-EX-2' | '1-EX-3';

export interface StageDef {
  id: StageId;
  name: string;
  /** このステージをクリアすると解放される（null なら最初から解放されている） */
  unlockedBy: StageId | null;
}

/** 将棋編のステージ */
export const STAGES: StageDef[] = [
  { id: '1-1-1', name: '兵の一歩', unlockedBy: null },
  { id: '1-2-A', name: '銀の城壁', unlockedBy: '1-1-1' },
  { id: '1-2-B', name: '金の灯籠', unlockedBy: '1-1-1' },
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
