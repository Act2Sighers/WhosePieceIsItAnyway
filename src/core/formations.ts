import { BOARD_SIZE, DEPLOY_COLS, KING_IDS, MAX_NON_KING, PIECES, PLACEABLE_IDS, type PieceId } from './pieces';
import type { Rng } from './rng';
import type { Placement, Team, TeamSetup } from './types';

/** チームの配置可能な列（x 座標）。index 0 = 最後列、1 = 前列 */
export function deployColumns(team: Team): number[] {
  const cols: number[] = [];
  for (let i = 0; i < DEPLOY_COLS; i++) cols.push(team === 0 ? i : BOARD_SIZE - 1 - i);
  return cols;
}

export function inDeployZone(team: Team, x: number): boolean {
  return deployColumns(team).includes(x);
}

/** 後列・前列それぞれ上から9マス分の並びで陣形を作る（null は空き） */
function fromRows(team: Team, back: (PieceId | null)[], front: (PieceId | null)[]): TeamSetup {
  const [bx, fx] = deployColumns(team);
  const pieces: Placement[] = [];
  back.forEach((k, y) => k && pieces.push({ kind: k, x: bx, y }));
  front.forEach((k, y) => k && pieces.push({ kind: k, x: fx, y }));
  return { pieces };
}

export type PresetId = 'empty' | 'shogi' | 'chessBlack' | 'chessWhite' | 'chaturanga' | 'random';

export const PRESETS: { id: PresetId; label: string }[] = [
  { id: 'shogi', label: '将棋風' },
  { id: 'chessBlack', label: 'チェス風（黒）' },
  { id: 'chessWhite', label: 'チェス風（白）' },
  { id: 'chaturanga', label: 'チャトランガ風' },
  { id: 'random', label: 'ランダム' },
  { id: 'empty', label: '王駒のみ' },
];

export function makePreset(id: PresetId, team: Team, rng: Rng, king?: PieceId): TeamSetup {
  switch (id) {
    case 'shogi':
      return fromRows(team,
        ['KY', 'KE', 'GI', 'KI', king ?? 'OU', 'KI', 'GI', 'KE', 'KY'],
        ['FU', 'KA', 'FU', 'FU', 'FU', 'FU', 'FU', 'HI', 'FU']);
    case 'chessBlack':
    case 'chessWhite': {
      const c = id === 'chessBlack' ? 'B' : 'W';
      const p = (b: string) => (c + b) as PieceId;
      return fromRows(team,
        [p('R'), p('N'), p('B'), p('Q'), king ?? p('K'), null, p('B'), p('N'), p('R')],
        [p('P'), p('P'), p('P'), p('P'), p('P'), p('P'), p('P'), p('P'), p('P')]);
    }
    case 'chaturanga':
      return fromRows(team,
        ['CR', 'CA', 'CG', 'CM', king ?? 'CK', null, 'CG', 'CA', 'CR'],
        ['CP', 'CP', 'CP', 'CP', 'CP', 'CP', 'CP', 'CP', 'CP']);
    case 'random': {
      const [bx, fx] = deployColumns(team);
      const cells: [number, number][] = [];
      for (let y = 0; y < BOARD_SIZE; y++) cells.push([bx, y], [fx, y]);
      rng.shuffle(cells);
      const kingCell = cells.shift()!;
      const pieces: Placement[] = [{ kind: king ?? rng.pick(KING_IDS), x: kingCell[0], y: kingCell[1] }];
      const n = 8 + rng.int(MAX_NON_KING - 8 + 1);
      for (let i = 0; i < n; i++) pieces.push({ kind: rng.pick(PLACEABLE_IDS), x: cells[i][0], y: cells[i][1] });
      return { pieces };
    }
    case 'empty':
    default:
      return { pieces: [{ kind: king ?? 'OU', x: deployColumns(team)[0], y: 4 }] };
  }
}

/** 編成の妥当性チェック。問題があればメッセージを返す */
export function validateSetup(team: Team, s: TeamSetup): string | null {
  const kings = s.pieces.filter((p) => PIECES[p.kind].isKing);
  if (kings.length !== 1) return '王駒はちょうど1体必要です';
  if (s.pieces.length - 1 > MAX_NON_KING) return `王駒以外は${MAX_NON_KING}体までです`;
  if (s.pieces.length - 1 < 1) return '王駒以外の駒が1体以上必要です';
  const seen = new Set<string>();
  for (const p of s.pieces) {
    if (!inDeployZone(team, p.x) || p.y < 0 || p.y >= BOARD_SIZE) return '配置区域外に駒があります';
    const key = `${p.x},${p.y}`;
    if (seen.has(key)) return '同じマスに複数の駒があります';
    seen.add(key);
  }
  return null;
}
