// 盤の「現在の範囲」。「星喰い」で盤の端の行・列が消えると狭くなる。
// 座標は常に 9×9 のときのまま（消えたマスは範囲の外になる）。
// 範囲は上下・左右対称にしか縮まないので、盤の中心は動かない。
//
// 盤の範囲を見る関数（inBounds など）は引数に盤を取らないものが多いので、
// 試合（Battle）が処理を始めるたびに useBounds で自分の範囲を設定する。
import { BOARD_SIZE } from './pieces';

/** 盤の範囲（両端を含む） */
export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function fullBounds(): Bounds {
  return { x0: 0, y0: 0, x1: BOARD_SIZE - 1, y1: BOARD_SIZE - 1 };
}

let cur: Bounds = fullBounds();

/** 以後の範囲判定に b を使う（b はそのまま参照する） */
export function useBounds(b: Bounds) {
  cur = b;
}

/** 現在の盤の範囲 */
export function bounds(): Bounds {
  return cur;
}

export function inBounds(x: number, y: number): boolean {
  return x >= cur.x0 && y >= cur.y0 && x <= cur.x1 && y <= cur.y1;
}

/** 相手陣営の最奥1列の x 座標 */
export function farColumn(team: 0 | 1): number {
  return team === 0 ? cur.x1 : cur.x0;
}

/** 自陣の最後列の x 座標 */
export function homeColumn(team: 0 | 1): number {
  return team === 0 ? cur.x0 : cur.x1;
}

/** 盤の横幅（x 方向の列数）・縦幅（y 方向の行数） */
export function boardWidth(): number {
  return cur.x1 - cur.x0 + 1;
}
export function boardHeight(): number {
  return cur.y1 - cur.y0 + 1;
}

/** 盤上の全てのマス（y→x の順） */
export function allCells(): [number, number][] {
  const out: [number, number][] = [];
  for (let y = cur.y0; y <= cur.y1; y++) for (let x = cur.x0; x <= cur.x1; x++) out.push([x, y]);
  return out;
}
