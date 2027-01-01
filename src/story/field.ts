// ストーリーモードの「フィールド」：9×9 の盤面を並べてつないだ、プレイヤーが歩き回る空間。
// 戦闘のシミュレーションとは関係しない（観戦モードの戦闘・調整データには触れない）。
//
// 中身（区域・盤面の並び・オブジェクト・出入口・開始位置）はストーリーデータ（src/story/data.ts）から読む。
// ここはそのデータの上で歩く仕組み（World）。
//
// フィールドはいくつかの「区域」に分かれる（拠点・最初の場所・各ワールド）。
// 区域の中では、盤面の端からさらに外へ進むと、その先に盤面があればその盤面の反対側の端の対応するマスへ出る
// （区域を1つの大きな空間として扱うので、斜めに進んで角から隣の盤面へ出ることもできる）。
// 区域の外側の辺には出入口を置ける。出入口は別の区域の出入口か、ステージにつながる。
// オブジェクトが今あるか・どこにあるかは進行の状態（src/story/runtime.ts）で決まる。
import { BOARD_N, boardGlyph, edgeCell, isSolid, type Facing, type Side, type StoryArea, type StoryData, type StoryGate, type StoryObject } from './data';
import { newProgress, type ObjectView, type StoryProgress } from './runtime';
import type { StageId } from './stages';

export type { Facing } from './data';
/** 盤面の一辺のマス数 */
export const FIELD_N = BOARD_N;

/** 全体の空間での位置（区域の盤面の並びをつないだ座標。左上の盤面の左上が (0, 0)） */
export interface WorldPos { wx: number; wy: number }

/** 盤面とその中のマス */
export interface BoardPos { board: string; x: number; y: number; bx: number; by: number }

/** 1つの区域（盤面の並びと、置かれたオブジェクト） */
export class FieldArea {
  readonly id: string;
  readonly name: string;
  readonly cols: number;
  readonly rows: number;
  readonly objects: readonly StoryObject[];
  private readonly layoutRows: (string | null)[][];
  private readonly pos = new Map<string, [number, number]>();

  constructor(a: StoryArea) {
    this.id = a.id;
    this.name = a.name;
    this.layoutRows = a.layout;
    this.rows = a.layout.length;
    this.cols = Math.max(1, ...a.layout.map((r) => r.length));
    a.layout.forEach((row, by) => row.forEach((b, bx) => { if (b !== null) this.pos.set(b, [bx, by]); }));
    this.objects = a.objects;
  }

  /** 並びの (bx, by) にある盤面の名前 */
  board(bx: number, by: number): string | null {
    return this.layoutRows[by]?.[bx] ?? null;
  }
  get boardCount(): number { return this.pos.size; }
  hasBoard(id: string): boolean { return this.pos.has(id); }
  /** 盤面の並びでの位置 */
  boardPos(id: string): [number, number] | null { return this.pos.get(id) ?? null; }
  /** 全体の位置 → 盤面とその中のマス（盤面の外なら null） */
  locate(p: WorldPos): BoardPos | null {
    const bx = Math.floor(p.wx / FIELD_N), by = Math.floor(p.wy / FIELD_N);
    const b = this.board(bx, by);
    if (b === null) return null;
    return { board: b, x: p.wx - bx * FIELD_N, y: p.wy - by * FIELD_N, bx, by };
  }
  /** 盤面の名前とマス → 全体の位置（無い盤面なら null） */
  toWorld(board: string, x: number, y: number): WorldPos | null {
    const p = this.pos.get(board);
    return p ? { wx: p[0] * FIELD_N + x, wy: p[1] * FIELD_N + y } : null;
  }
  /** そのマスに今あるオブジェクト */
  objectsAt(board: string, x: number, y: number, v: ObjectView): StoryObject[] {
    return this.objects.filter((o) => {
      if (!v.present(o)) return false;
      const p = v.pos(o);
      return p.board === board && p.x === x && p.y === y;
    });
  }
}

/** フィールドでのプレイヤーの状態（セーブするもの） */
export interface FieldState {
  area: string;
  board: string;
  x: number;
  y: number;
  facing: Facing;
}

export interface MoveResult {
  /** 進めたか（向きだけ変わることもある） */
  moved: boolean;
  /** ステージの出入口から外へ進もうとした（その場からは動かない） */
  stage?: StageId;
  /** 別の盤面へ移ったか（別の区域へ移ったときも true） */
  changedBoard: boolean;
  /** 別の区域へ移ったか */
  changedArea: boolean;
  from: WorldPos;
  to: WorldPos;
}

/** ストーリーデータの上でプレイヤーを歩かせる */
export class World {
  private readonly areaMap = new Map<string, FieldArea>();
  private readonly objectArea = new Map<string, string>();

  constructor(readonly data: StoryData) {
    for (const a of data.areas) {
      this.areaMap.set(a.id, new FieldArea(a));
      for (const o of a.objects) this.objectArea.set(o.id, a.id);
    }
  }

  get areas(): FieldArea[] { return [...this.areaMap.values()]; }
  hasArea(id: string): boolean { return this.areaMap.has(id); }
  area(id: string): FieldArea {
    const a = this.areaMap.get(id);
    if (!a) throw new Error(`区域「${id}」がありません`);
    return a;
  }

  /** オブジェクトを id で探す（区域も返す） */
  object(id: string): { area: FieldArea; obj: StoryObject } | null {
    const aid = this.objectArea.get(id);
    if (!aid) return null;
    const area = this.area(aid);
    const obj = area.objects.find((o) => o.id === id);
    return obj ? { area, obj } : null;
  }

  /** 「はじめから」の開始位置 */
  start(): FieldState {
    const s = this.data.start;
    return { area: s.area, board: s.board, x: s.x, y: s.y, facing: s.facing };
  }

  /** 「はじめから」の進行（開始位置と、開始時の操作キャラクターの見た目） */
  startProgress(field: FieldState = this.start(), cleared: StageId[] = [], flags: string[] = []): StoryProgress {
    const p = newProgress(field, cleared, flags);
    if (this.data.start.look) p.look = this.data.start.look;
    return p;
  }

  /** そのマスへ進めるか（盤面の外・ぶつかるオブジェクトのあるマスは進めない） */
  walkable(area: string, p: WorldPos, v: ObjectView): boolean {
    const a = this.area(area);
    const l = a.locate(p);
    if (!l) return false;
    return !a.objectsAt(l.board, l.x, l.y, v).some(isSolid);
  }

  /** 位置が盤面の上で、進めるマスか（セーブデータの確認用） */
  validPosition(f: FieldState, v: ObjectView): boolean {
    if (!this.hasArea(f.area)) return false;
    if (f.x < 0 || f.y < 0 || f.x >= FIELD_N || f.y >= FIELD_N) return false;
    const w = this.area(f.area).toWorld(f.board, f.x, f.y);
    return !!w && this.walkable(f.area, w, v);
  }

  /** 進もうとした先のマス（同じ区域の盤面の上。無ければ null） */
  ahead(state: FieldState, dx: number, dy: number): BoardPos | null {
    const area = this.area(state.area);
    const from = area.toWorld(state.board, state.x, state.y);
    return from ? area.locate({ wx: from.wx + dx, wy: from.wy + dy }) : null;
  }

  /** 区域・盤面・辺・辺に沿った位置にある出入口 */
  gateAt(area: string, board: string, side: Side, along: number): StoryGate | null {
    return this.data.gates.find((g) => g.area === area && g.board === board && g.side === side && g.cells.includes(along)) ?? null;
  }

  /**
   * 1マス進む（dx, dy は -1〜1。画面の上下左右・斜め）。
   * 左右の成分があれば、進めなくても向きはその方向に変える。
   * 斜めは行き先のマスだけを見る（横と縦のマスが塞がっていても、斜めのマスが空いていれば進める）。
   * 区域の端の出入口から外へ出ると、つながっている出入口のマスへ移る。
   * 出入口のマスの数が違うときは並び順で対応させる（余りは最後のマスへ）。
   */
  step(state: FieldState, dx: number, dy: number, v: ObjectView, unlocked: ReadonlySet<StageId>): MoveResult {
    if (dx > 0) state.facing = 'right';
    else if (dx < 0) state.facing = 'left';
    const area = this.area(state.area);
    const from = area.toWorld(state.board, state.x, state.y)!;
    const to = { wx: from.wx + dx, wy: from.wy + dy };
    const stay: MoveResult = { moved: false, changedBoard: false, changedArea: false, from, to: from };
    const l = area.locate(to);
    if (l) {
      if (!this.walkable(state.area, to, v)) return stay;
      const changedBoard = l.board !== state.board;
      state.board = l.board;
      state.x = l.x;
      state.y = l.y;
      return { moved: true, changedBoard, changedArea: false, from, to };
    }
    // 区域の外へ出ようとした：出入口があれば、その先へ
    const nx = state.x + dx, ny = state.y + dy;
    const outX = nx < 0 || nx >= FIELD_N, outY = ny < 0 || ny >= FIELD_N;
    if (outX === outY) return stay; // 角から斜めに外へは出られない
    const side: Side = outX ? (nx < 0 ? 'left' : 'right') : (ny < 0 ? 'top' : 'bottom');
    const along = outX ? ny : nx;
    const g = this.gateAt(state.area, state.board, side, along);
    if (!g || !g.to) return stay;
    if ('stage' in g.to) return unlocked.has(g.to.stage) ? { ...stay, stage: g.to.stage } : stay;
    const target = g.to.gate;
    const dst = this.data.gates.find((x) => x.id === target);
    if (!dst || !this.hasArea(dst.area)) return stay;
    const i = g.cells.indexOf(along);
    const [x, y] = edgeCell(dst.side, dst.cells[Math.min(i, dst.cells.length - 1)]);
    const w = this.area(dst.area).toWorld(dst.board, x, y);
    if (!w || !this.walkable(dst.area, w, v)) return stay;
    state.area = dst.area;
    state.board = dst.board;
    state.x = x;
    state.y = y;
    return { moved: true, changedBoard: true, changedArea: true, from, to: w };
  }

  /** 表示用の場所の名前（盤面が1枚だけの区域は区域名だけ） */
  placeLabel(area: string, board: string): string {
    const a = this.area(area);
    if (a.boardCount <= 1) return a.name;
    return `${a.name}・盤面${boardGlyph(board)}`;
  }
}
