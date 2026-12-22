// ストーリーモードの「フィールド」：9×9 の盤面を並べてつないだ、プレイヤーが歩き回る空間。
// 戦闘のシミュレーションとは関係しない（観戦モードの戦闘・調整データには触れない）。
//
// 盤面は ■（障害物）と □（何も無いマス）の文字で書く。いくつかの盤面は、別の盤面を回転させて作る。
// 盤面の端からさらに外へ進むと、その先に盤面があれば、その盤面の反対側の端の対応するマスへ出る
// （全体を1つの大きな空間として扱うので、斜めに進んで角から隣の盤面へ出ることもできる）。

/** 盤面の一辺のマス数 */
export const FIELD_N = 9;

/** 盤面の名前（A〜I） */
export type FieldBoardId = string;

export interface FieldBoard {
  id: FieldBoardId;
  /** blocked[y][x]：障害物のあるマスなら true（y は上から、x は左から） */
  blocked: boolean[][];
}

/** 文字の盤面 → 障害物の表 */
function parse(rows: string[]): boolean[][] {
  if (rows.length !== FIELD_N || rows.some((r) => [...r].length !== FIELD_N)) throw new Error('盤面は9×9で書く');
  return rows.map((r) => [...r].map((c) => c === '■'));
}

/** 時計回りに90度回転 */
function rotateCW(b: boolean[][]): boolean[][] {
  return b.map((_, y) => b.map((_, x) => b[FIELD_N - 1 - x][y]));
}
function rotate(b: boolean[][], quarterTurns: number): boolean[][] {
  let r = b;
  for (let i = 0; i < quarterTurns; i++) r = rotateCW(r);
  return r;
}

// ---------------- 仮のマップ ----------------
// ＡＢＣ
// ＤＥＦ
// ＧＨＩ
const CORNER = parse([
  '■■■■□□□■■',
  '■□□□□□□□□',
  '■□□□□□□□□',
  '■□□□□□□□□',
  '□□□□□□□□□',
  '□□□□□□□□□',
  '□□□□□□□□□',
  '■□□□□□□□□',
  '■□□□□□□□□',
]);
const EDGE = parse([
  '■■■■■■■■■',
  '□□□□□□□□□',
  '□□□□□□□□□',
  '□□□□□□□□□',
  '□□□□□□□□□',
  '□□□□□□□□□',
  '□□□□□□□□□',
  '□□□□□□□□□',
  '□□□□□□□□□',
]);
const OPEN = parse(Array(FIELD_N).fill('□'.repeat(FIELD_N)));

/** 盤面の並び（行ごと。null は盤面の無い場所） */
const LAYOUT: (FieldBoard | null)[][] = [
  [
    { id: 'A', blocked: CORNER },
    { id: 'B', blocked: EDGE },
    { id: 'C', blocked: rotate(CORNER, 1) },
  ],
  [
    { id: 'D', blocked: rotate(EDGE, 3) },
    { id: 'E', blocked: OPEN },
    { id: 'F', blocked: rotate(EDGE, 1) },
  ],
  [
    { id: 'G', blocked: rotate(CORNER, 3) },
    { id: 'H', blocked: rotate(EDGE, 2) },
    { id: 'I', blocked: rotate(CORNER, 2) },
  ],
];

/** 全体の空間での位置（盤面の並びをつないだ座標。左上の盤面の左上が (0, 0)） */
export interface WorldPos { wx: number; wy: number }

/** 盤面とその中のマス */
export interface BoardPos { board: FieldBoardId; x: number; y: number; bx: number; by: number }

export class FieldMap {
  readonly cols: number;
  readonly rows: number;
  constructor(readonly layout: (FieldBoard | null)[][] = LAYOUT) {
    this.rows = layout.length;
    this.cols = Math.max(...layout.map((r) => r.length));
  }
  board(bx: number, by: number): FieldBoard | null {
    return this.layout[by]?.[bx] ?? null;
  }
  /** 全体の位置 → 盤面とその中のマス（盤面の外なら null） */
  locate(p: WorldPos): BoardPos | null {
    const bx = Math.floor(p.wx / FIELD_N), by = Math.floor(p.wy / FIELD_N);
    const b = this.board(bx, by);
    if (!b) return null;
    return { board: b.id, x: p.wx - bx * FIELD_N, y: p.wy - by * FIELD_N, bx, by };
  }
  /** 盤面の名前とマス → 全体の位置（無い盤面なら null） */
  toWorld(board: FieldBoardId, x: number, y: number): WorldPos | null {
    for (let by = 0; by < this.rows; by++) {
      for (let bx = 0; bx < this.cols; bx++) {
        if (this.board(bx, by)?.id === board) return { wx: bx * FIELD_N + x, wy: by * FIELD_N + y };
      }
    }
    return null;
  }
  /** そのマスへ進めるか（盤面の外・障害物は進めない） */
  walkable(p: WorldPos): boolean {
    const l = this.locate(p);
    if (!l) return false;
    return !this.board(l.bx, l.by)!.blocked[l.y][l.x];
  }
}

export const FIELD = new FieldMap();

/** キャラクターの見た目の向き（左右だけ） */
export type Facing = 'right' | 'left';

/** フィールドでのプレイヤーの状態（セーブするもの） */
export interface FieldState {
  board: FieldBoardId;
  x: number;
  y: number;
  facing: Facing;
}

/** 「はじめから」の開始位置：盤面Ａの (4, 4)（左上を (0, 0) とした座標）、右向き */
export const FIELD_START: FieldState = { board: 'A', x: 4, y: 4, facing: 'right' };

export interface MoveResult {
  /** 進めたか（向きだけ変わることもある） */
  moved: boolean;
  /** 別の盤面へ移ったか */
  changedBoard: boolean;
  from: WorldPos;
  to: WorldPos;
}

/**
 * 1マス進む（dx, dy は -1〜1。画面の上下左右・斜め）。
 * 左右の成分があれば、進めなくても向きはその方向に変える。
 * 斜めは行き先のマスだけを見る（横と縦のマスが障害物でも、斜めのマスが空いていれば進める）。
 */
export function step(state: FieldState, dx: number, dy: number, map: FieldMap = FIELD): MoveResult {
  if (dx > 0) state.facing = 'right';
  else if (dx < 0) state.facing = 'left';
  const from = map.toWorld(state.board, state.x, state.y)!;
  const to = { wx: from.wx + dx, wy: from.wy + dy };
  if (!map.walkable(to)) return { moved: false, changedBoard: false, from, to: from };
  const l = map.locate(to)!;
  const changedBoard = l.board !== state.board;
  state.board = l.board;
  state.x = l.x;
  state.y = l.y;
  return { moved: true, changedBoard, from, to };
}
