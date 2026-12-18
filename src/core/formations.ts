import { BOARD_SIZE, DEPLOY_COLS, MAX_NON_KING, NATIVE_KING_IDS, PLACEABLE_IDS, type PieceId } from './pieces';
import type { Rng } from './rng';
import type { Placement, RuleSet, Team, TeamSetup } from './types';

/** チームの配置可能な列（x 座標）。index 0 = 最後列、1 = 前列 */
export function deployColumns(team: Team): number[] {
  const cols: number[] = [];
  for (let i = 0; i < DEPLOY_COLS; i++) cols.push(team === 0 ? i : BOARD_SIZE - 1 - i);
  return cols;
}

export function inDeployZone(team: Team, x: number): boolean {
  return deployColumns(team).includes(x);
}

/**
 * 後列・前列それぞれ上から9マス分の並びで陣形を作る（null は空き）。
 * 後列の kingRow 番目の駒を王駒にし、king が指定されていればその駒の種類にする。
 */
function fromRows(team: Team, back: (PieceId | null)[], front: (PieceId | null)[], king?: PieceId, kingRow = 4): TeamSetup {
  const [bx, fx] = deployColumns(team);
  const pieces: Placement[] = [];
  back.forEach((k, y) => {
    if (y === kingRow) pieces.push({ kind: king ?? k!, x: bx, y, king: true });
    else if (k) pieces.push({ kind: k, x: bx, y });
  });
  front.forEach((k, y) => k && pieces.push({ kind: k, x: fx, y }));
  return { pieces };
}

export type PresetId = 'empty' | 'shogi' | 'chessBlack' | 'chessWhite' | 'chaturanga' | 'trump' | 'mahjong' | 'hanafuda' | 'random' | 'randomFull';

export const PRESETS: { id: PresetId; label: string }[] = [
  { id: 'shogi', label: '将棋風' },
  { id: 'chessBlack', label: 'チェス風（黒）' },
  { id: 'chessWhite', label: 'チェス風（白）' },
  { id: 'chaturanga', label: 'チャトランガ風' },
  { id: 'trump', label: 'トランプ風' },
  { id: 'mahjong', label: '麻雀風' },
  { id: 'hanafuda', label: '花札風' },
  { id: 'random', label: 'ランダム' },
  { id: 'randomFull', label: 'ランダム×最大駒数' },
  { id: 'empty', label: '王駒のみ' },
];

/**
 * プリセットの編成を作る。king を指定すると王駒をその駒種にする。
 * ランダムの王駒は、スタンダードルールでは玉将・キング・ラージャ・エース・一索・菊に盃から選ぶ。
 */
export function makePreset(id: PresetId, team: Team, rng: Rng, king?: PieceId, rule: RuleSet = 'rich'): TeamSetup {
  switch (id) {
    // 将棋・チャトランガは原作どおり盤の中心に対して点対称、チェスは線対称に並べる
    case 'shogi':
      return fromRows(team,
        ['KY', 'KE', 'GI', 'KI', 'OU', 'KI', 'GI', 'KE', 'KY'],
        team === 0
          ? ['FU', 'KA', 'FU', 'FU', 'FU', 'FU', 'FU', 'HI', 'FU']
          : ['FU', 'HI', 'FU', 'FU', 'FU', 'FU', 'FU', 'KA', 'FU'], king);
    case 'chessBlack':
    case 'chessWhite': {
      const c = id === 'chessBlack' ? 'B' : 'W';
      const p = (b: string) => (c + b) as PieceId;
      return fromRows(team,
        [p('R'), p('N'), p('B'), p('Q'), p('K'), null, p('B'), p('N'), p('R')],
        [p('P'), p('P'), p('P'), p('P'), p('P'), p('P'), p('P'), p('P'), p('P')], king);
    }
    case 'chaturanga':
      return fromRows(team,
        team === 0
          ? ['CR', 'CA', 'CG', 'CM', 'CK', null, 'CG', 'CA', 'CR']
          : ['CR', 'CA', 'CG', null, 'CK', 'CM', 'CG', 'CA', 'CR'],
        ['CP', 'CP', 'CP', 'CP', 'CP', 'CP', 'CP', 'CP', 'CP'], king);
    case 'trump': {
      // 盤の中心に対して点対称（右チームは上下を逆にする）
      const back: PieceId[] = ['RS', 'BS', 'TW', 'JK', 'AC', 'TH', 'EL', 'BS', 'RS'];
      const s = fromRows(team, team === 0 ? back : [...back].reverse(), Array(9).fill('NU'), king);
      // ナンバーズの札は、左チームは下から上へ、右チームは上から下へ 2〜10 と並べる
      for (const p of s.pieces) if (p.kind === 'NU') p.look = team === 0 ? 8 - p.y : p.y;
      return s;
    }
    case 'mahjong':
      // チェスと同じく線対称（王格と副将格を入れ替えた並び）
      return fromRows(team,
        ['MW', 'MJ', 'MF', 'MN', 'MS', null, 'MF', 'MJ', 'MW'],
        ['MD', 'MD', 'MD', 'MD', 'MD', 'MD', 'MD', 'MD', 'MD'], king);
    case 'hanafuda': {
      // 盤の中心に対して点対称（右チームは上下を逆にする）。素札の月は固定で、菊に盃・桜に幕・芒に月の月（9・3・8）を除いた残り
      const back: PieceId[] = ['FB', 'FD', 'FL', 'FC', 'FS', 'FM', 'FL', 'FD', 'FB'];
      const months = [1, 2, 4, 5, 6, 7, 10, 11, 12];
      const s = fromRows(team, team === 0 ? back : [...back].reverse(), Array(9).fill('FJ'), king);
      for (const p of s.pieces) if (p.kind === 'FJ') p.month = months[team === 0 ? p.y : 8 - p.y];
      return s;
    }
    case 'random':
    case 'randomFull': {
      const [bx, fx] = deployColumns(team);
      const cells: [number, number][] = [];
      for (let y = 0; y < BOARD_SIZE; y++) cells.push([bx, y], [fx, y]);
      rng.shuffle(cells);
      // 王駒も含めて全てランダム（どの駒が王駒になるかもランダム）
      // 「ランダム×最大駒数」は王駒以外を上限いっぱいまで並べる
      const n = id === 'randomFull' ? MAX_NON_KING + 1 : 9 + rng.int(MAX_NON_KING - 8 + 1);
      const pieces: Placement[] = [];
      for (let i = 0; i < n; i++) pieces.push({ kind: rng.pick(PLACEABLE_IDS), x: cells[i][0], y: cells[i][1] });
      pieces[0].king = true;
      if (king) pieces[0].kind = king;
      else if (rule === 'standard') pieces[0].kind = rng.pick(NATIVE_KING_IDS);
      return { pieces };
    }
    case 'empty':
    default:
      return { pieces: [{ kind: king ?? 'OU', x: deployColumns(team)[0], y: 4, king: true }] };
  }
}

/** 編成の妥当性チェック。問題があればメッセージを返す */
export function validateSetup(team: Team, s: TeamSetup, rule: RuleSet = 'rich'): string | null {
  const kings = s.pieces.filter((p) => p.king);
  if (kings.length !== 1) return '王駒はちょうど1体必要です';
  if (rule === 'standard' && !NATIVE_KING_IDS.includes(kings[0].kind)) {
    return 'スタンダードルールでは、王駒は玉将・キング・ラージャ・エース・一索・菊に盃のいずれかです';
  }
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

/**
 * 旧形式（王駒が駒の種類で決まっていた頃）の保存データを変換する。
 * 王駒の指定が無ければ、玉将・キング・ラージャ・エース・一索・菊に盃のうち最初の1体を王駒にする。
 */
export function migrateSetup(s: TeamSetup): TeamSetup {
  if (s.pieces.some((p) => p.king)) return s;
  const k = s.pieces.find((p) => NATIVE_KING_IDS.includes(p.kind));
  if (k) k.king = true;
  return s;
}
