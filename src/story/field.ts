// ストーリーモードの「フィールド」：9×9 の盤面を並べてつないだ、プレイヤーが歩き回る空間。
// 戦闘のシミュレーションとは関係しない（観戦モードの戦闘・調整データには触れない）。
//
// フィールドはいくつかの「区域」に分かれる：拠点（9枚の盤面）・最初の場所・各ワールド。
// 区域の中では、盤面の端からさらに外へ進むと、その先に盤面があればその盤面の反対側の端の対応するマスへ出る
// （区域を1つの大きな空間として扱うので、斜めに進んで角から隣の盤面へ出ることもできる）。
// 区域どうしは盤面の端の出入口でつながる（LINKS）。
//
// 盤面は文字で書く：□ 何も無いマス、■ 黒い碁石（積み上げたもの）、○ 白い碁石（積み上げたもの）。
// 碁石のマスには進めない。

/** 盤面の一辺のマス数 */
export const FIELD_N = 9;

/** マスの中身：0 何も無い／1 黒い碁石／2 白い碁石 */
export type Cell = 0 | 1 | 2;

export interface FieldBoard {
  /** 区域の中での盤面の名前（A, B, …） */
  id: string;
  /** cells[y][x]（y は上から、x は左から） */
  cells: Cell[][];
}

/** 文字の盤面 → マスの表 */
function parse(rows: string[]): Cell[][] {
  if (rows.length !== FIELD_N || rows.some((r) => [...r].length !== FIELD_N)) throw new Error('盤面は9×9で書く');
  return rows.map((r) => [...r].map((c): Cell => (c === '■' ? 1 : c === '○' ? 2 : 0)));
}

/** 時計回りに90度回転 */
function rotateCW(b: Cell[][]): Cell[][] {
  return b.map((_, y) => b.map((_, x) => b[FIELD_N - 1 - x][y]));
}
function rotate(b: Cell[][], quarterTurns: number): Cell[][] {
  let r = b;
  for (let i = 0; i < quarterTurns; i++) r = rotateCW(r);
  return r;
}

/** 全体の空間での位置（区域の盤面の並びをつないだ座標。左上の盤面の左上が (0, 0)） */
export interface WorldPos { wx: number; wy: number }

/** 盤面とその中のマス */
export interface BoardPos { board: string; x: number; y: number; bx: number; by: number }

/** 1つの区域の盤面の並び */
export class FieldMap {
  readonly cols: number;
  readonly rows: number;
  constructor(readonly layout: (FieldBoard | null)[][]) {
    this.rows = layout.length;
    this.cols = Math.max(...layout.map((r) => r.length));
  }
  board(bx: number, by: number): FieldBoard | null {
    return this.layout[by]?.[bx] ?? null;
  }
  boardById(id: string): FieldBoard | null {
    for (const row of this.layout) for (const b of row) if (b?.id === id) return b;
    return null;
  }
  /** 全体の位置 → 盤面とその中のマス（盤面の外なら null） */
  locate(p: WorldPos): BoardPos | null {
    const bx = Math.floor(p.wx / FIELD_N), by = Math.floor(p.wy / FIELD_N);
    const b = this.board(bx, by);
    if (!b) return null;
    return { board: b.id, x: p.wx - bx * FIELD_N, y: p.wy - by * FIELD_N, bx, by };
  }
  /** 盤面の名前とマス → 全体の位置（無い盤面なら null） */
  toWorld(board: string, x: number, y: number): WorldPos | null {
    for (let by = 0; by < this.rows; by++) {
      for (let bx = 0; bx < this.cols; bx++) {
        if (this.board(bx, by)?.id === board) return { wx: bx * FIELD_N + x, wy: by * FIELD_N + y };
      }
    }
    return null;
  }
  /** マスの中身（盤面の外なら null） */
  cell(p: WorldPos): Cell | null {
    const l = this.locate(p);
    return l ? this.board(l.bx, l.by)!.cells[l.y][l.x] : null;
  }
  /** そのマスへ進めるか（盤面の外・碁石は進めない） */
  walkable(p: WorldPos): boolean {
    return this.cell(p) === 0;
  }
}

// ---------------- 拠点 ----------------
// ＡＢＣ
// ＤＥＦ
// ＧＨＩ
// 角の4枚に2つずつ、外へ向かう出入口がある（各ワールドへの通路）。盤面Ａの左から時計回りに：
//   Ａの左＝最初の場所、Ａの上＝将棋編、Ｃの上＝黒チェス編、Ｃの右＝白チェス編、
//   Ｉの右＝チャトランガ編、Ｉの下＝トランプ編、Ｇの下＝麻雀編、Ｇの左＝花札編（仮決め。今つながっているのは最初の場所と将棋編だけ）
// 外周は黒い碁石。ＢからＨへ縦に、ＤからＦへ横に、白い碁石の壁が大きな十字に通っていて、拠点を4つに仕切る。
const BASE_CORNER = parse([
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
const BASE_EDGE = parse([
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
const BASE_OPEN = parse(Array(FIELD_N).fill('□'.repeat(FIELD_N)));

function baseMap(): FieldMap {
  const m = new FieldMap([
    [
      { id: 'A', cells: BASE_CORNER },
      { id: 'B', cells: BASE_EDGE },
      { id: 'C', cells: rotate(BASE_CORNER, 1) },
    ],
    [
      { id: 'D', cells: rotate(BASE_EDGE, 3) },
      { id: 'E', cells: BASE_OPEN },
      { id: 'F', cells: rotate(BASE_EDGE, 1) },
    ],
    [
      { id: 'G', cells: rotate(BASE_CORNER, 3) },
      { id: 'H', cells: rotate(BASE_EDGE, 2) },
      { id: 'I', cells: rotate(BASE_CORNER, 2) },
    ],
  ].map((row) => row.map((b) => ({ id: b.id, cells: b.cells.map((r) => [...r]) }))));
  // 白い碁石の十字：盤面Ｂの (4, 1) から盤面Ｈの (4, 7) まで、盤面Ｄの (1, 4) から盤面Ｆの (7, 4) まで
  const put = (board: string, x: number, y: number) => {
    const w = m.toWorld(board, x, y)!;
    const l = m.locate(w)!;
    m.board(l.bx, l.by)!.cells[l.y][l.x] = 2;
  };
  const b0 = m.toWorld('B', 4, 1)!, b1 = m.toWorld('H', 4, 7)!;
  for (let wy = b0.wy; wy <= b1.wy; wy++) {
    const l = m.locate({ wx: b0.wx, wy })!;
    put(l.board, l.x, l.y);
  }
  const d0 = m.toWorld('D', 1, 4)!, d1 = m.toWorld('F', 7, 4)!;
  for (let wx = d0.wx; wx <= d1.wx; wx++) {
    const l = m.locate({ wx, wy: d0.wy })!;
    put(l.board, l.x, l.y);
  }
  return m;
}

// ---------------- 最初の場所（軍師が目を覚ました場所） ----------------
const ORIGIN = parse([
  '■■■■■■■■■',
  '■□□□□□□□■',
  '■□□□□□□□■',
  '■□□□□□□□□',
  '■□□□□□□□□',
  '■□□□□□□□□',
  '■□□□□□□□■',
  '■□□□□□□□■',
  '■■■■■■■■■',
]);

// ---------------- ワールド「将棋編」 ----------------
// ＡＢ（Ａの右とＢの左はそのままつながる）
const SHOGI_A = parse([
  '■■□□■□□■■',
  '■□□□□□□□■',
  '□□□□□□□□■',
  '□□□□□□□□□',
  '■□□□□□□□□',
  '■□□□□□□□□',
  '■□□□□□□□■',
  '■□□□□□□□■',
  '■■■□□□■■■',
]);
const SHOGI_B = parse([
  '■■■□□□■■■',
  '■□□□□□□□■',
  '■□□□□□□□□',
  '□□□□□□□□□',
  '□□□□□□□□■',
  '□□□□□□□□□',
  '■□□□□□□□□',
  '■□□□□□□□■',
  '■■■■■■■■■',
]);

// ---------------- 区域 ----------------
export type AreaId = 'base' | 'origin' | 'shogi';

export interface Area {
  id: AreaId;
  /** 表示名 */
  name: string;
  map: FieldMap;
}

export const AREAS: Record<AreaId, Area> = {
  base: { id: 'base', name: '拠点', map: baseMap() },
  origin: { id: 'origin', name: '最初の場所', map: new FieldMap([[{ id: 'A', cells: ORIGIN }]]) },
  shogi: { id: 'shogi', name: '将棋編', map: new FieldMap([[{ id: 'A', cells: SHOGI_A }, { id: 'B', cells: SHOGI_B }]]) },
};

export function isAreaId(v: unknown): v is AreaId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(AREAS, v);
}

export type Side = 'left' | 'right' | 'top' | 'bottom';

/** 出入口：区域・盤面・盤面のどの辺か */
interface Gate { area: AreaId; board: string; side: Side }

/**
 * 区域どうしのつながり（どちら向きにも通れる）。
 * 出入口のマスの数や位置がずれていても、辺に沿って並ぶ順番どうしで対応させる（1つ目のマスは1つ目のマスへ）。
 * つながっていない出入口（拠点の他の通路、将棋編の上・左など）は、今はその先へ進めない。
 */
const LINKS: [Gate, Gate][] = [
  [{ area: 'base', board: 'A', side: 'left' }, { area: 'origin', board: 'A', side: 'right' }],
  [{ area: 'base', board: 'A', side: 'top' }, { area: 'shogi', board: 'A', side: 'bottom' }],
];

function linkFrom(g: Gate): Gate | null {
  for (const [a, b] of LINKS) {
    if (a.area === g.area && a.board === g.board && a.side === g.side) return b;
    if (b.area === g.area && b.board === g.board && b.side === g.side) return a;
  }
  return null;
}

/** 盤面の辺の、外へ開いているマスの位置（辺に沿った座標。小さい順） */
function openings(g: Gate): number[] {
  const b = AREAS[g.area].map.boardById(g.board);
  if (!b) return [];
  const r: number[] = [];
  for (let i = 0; i < FIELD_N; i++) {
    const [x, y] = edgeCell(g.side, i);
    if (b.cells[y][x] === 0) r.push(i);
  }
  return r;
}
function edgeCell(side: Side, i: number): [number, number] {
  switch (side) {
    case 'left': return [0, i];
    case 'right': return [FIELD_N - 1, i];
    case 'top': return [i, 0];
    case 'bottom': return [i, FIELD_N - 1];
  }
}

/** キャラクターの見た目の向き（左右だけ） */
export type Facing = 'right' | 'left';

/** フィールドでのプレイヤーの状態（セーブするもの） */
export interface FieldState {
  area: AreaId;
  board: string;
  x: number;
  y: number;
  facing: Facing;
}

/** 「はじめから」の開始位置：拠点の盤面Ａの (4, 4)（左上を (0, 0) とした座標）、右向き */
export const FIELD_START: FieldState = { area: 'base', board: 'A', x: 4, y: 4, facing: 'right' };

export interface MoveResult {
  /** 進めたか（向きだけ変わることもある） */
  moved: boolean;
  /** 別の盤面へ移ったか（別の区域へ移ったときも true） */
  changedBoard: boolean;
  /** 別の区域へ移ったか */
  changedArea: boolean;
  from: WorldPos;
  to: WorldPos;
}

/**
 * 1マス進む（dx, dy は -1〜1。画面の上下左右・斜め）。
 * 左右の成分があれば、進めなくても向きはその方向に変える。
 * 斜めは行き先のマスだけを見る（横と縦のマスが碁石でも、斜めのマスが空いていれば進める）。
 * 区域の端の出入口から外へ出ると、つながっている区域の出入口のマスへ移る。
 */
export function step(state: FieldState, dx: number, dy: number): MoveResult {
  if (dx > 0) state.facing = 'right';
  else if (dx < 0) state.facing = 'left';
  const map = AREAS[state.area].map;
  const from = map.toWorld(state.board, state.x, state.y)!;
  const to = { wx: from.wx + dx, wy: from.wy + dy };
  const stay: MoveResult = { moved: false, changedBoard: false, changedArea: false, from, to: from };
  if (map.walkable(to)) {
    const l = map.locate(to)!;
    const changedBoard = l.board !== state.board;
    state.board = l.board;
    state.x = l.x;
    state.y = l.y;
    return { moved: true, changedBoard, changedArea: false, from, to };
  }
  if (map.locate(to)) return stay; // 碁石
  // 区域の外へ出ようとした：出入口がつながっていれば、その先の区域へ
  const nx = state.x + dx, ny = state.y + dy;
  const outX = nx < 0 || nx >= FIELD_N, outY = ny < 0 || ny >= FIELD_N;
  if (outX === outY) return stay; // 角から斜めに外へは出られない
  const side: Side = outX ? (nx < 0 ? 'left' : 'right') : (ny < 0 ? 'top' : 'bottom');
  const along = outX ? ny : nx;
  const src: Gate = { area: state.area, board: state.board, side };
  const dst = linkFrom(src);
  if (!dst) return stay;
  const i = openings(src).indexOf(along);
  const list = openings(dst);
  if (i < 0 || list.length === 0) return stay;
  const [x, y] = edgeCell(dst.side, list[Math.min(i, list.length - 1)]);
  state.area = dst.area;
  state.board = dst.board;
  state.x = x;
  state.y = y;
  return { moved: true, changedBoard: true, changedArea: true, from, to: AREAS[dst.area].map.toWorld(dst.board, x, y)! };
}

/** 表示用の場所の名前（盤面が1枚だけの区域は区域名だけ） */
export function placeLabel(area: AreaId, board: string): string {
  const a = AREAS[area];
  if (a.map.rows * a.map.cols <= 1) return a.name;
  return `${a.name}・盤面${String.fromCharCode(board.charCodeAt(0) + 0xfee0)}`;
}
