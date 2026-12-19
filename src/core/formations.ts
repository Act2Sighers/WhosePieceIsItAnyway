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
/**
 * プリセットの編成。crowns は王冠の数の上限（二人王冠モードなら 2）。
 * 2 のとき、ランダム系のプリセットだけは駒種の違う2体に王冠を付ける（各流派のプリセットは王冠1つ）
 */
export function makePreset(id: PresetId, team: Team, rng: Rng, king?: PieceId, rule: RuleSet = 'rich', crowns: 1 | 2 = 1): TeamSetup {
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
      // スートの絵柄：駒から見て左手側（左チームは上、右チームは下）はハート・スペード、右手側はダイヤ・クローバー
      for (const p of s.pieces) if (p.kind === 'RS' || p.kind === 'BS') p.look = (team === 0 ? p.y < 4 : p.y > 4) ? 0 : 1;
      return s;
    }
    case 'mahjong': {
      // チェスと同じく線対称（王格と副将格を入れ替えた並び）
      const s = fromRows(team,
        ['MW', 'MJ', 'MF', 'MN', 'MS', null, 'MF', 'MJ', 'MW'],
        ['MD', 'MD', 'MD', 'MD', 'MD', 'MD', 'MD', 'MD', 'MD'], king);
      // 絵柄（番号は src/ui/sprites.ts の TYPICAL_LOOKS の並び）。駒から見て左手側は、左チームは上・右チームは下
      for (const p of s.pieces) {
        const leftHand = team === 0 ? p.y < 4 : p.y > 4;
        if (p.kind === 'MJ') p.look = leftHand ? 1 : 2; // 左手側は發、右手側は中
        else if (p.kind === 'MW') p.look = team === 0 ? 2 : 0; // 左チームは西、右チームは東
        // 花牌：盤の右上は春・右下は夏・左下は秋・左上は冬
        else if (p.kind === 'MF') p.look = team === 1 ? (p.y < 4 ? 0 : 1) : (p.y > 4 ? 2 : 3);
        // 筒子：駒から見て右手側から左手側へ一筒〜九筒
        else if (p.kind === 'MD') p.look = team === 0 ? 8 - p.y : p.y;
      }
      return s;
    }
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
      // 二人王冠モード：2体目の王駒（1体目と駒種が違うように選ぶ）
      if (crowns === 2 && pieces.length >= 3) {
        const first = pieces[0].kind;
        const pool = (rule === 'standard' ? NATIVE_KING_IDS : PLACEABLE_IDS).filter((k) => k !== first);
        pieces[1].king = true;
        if (rule === 'standard' || pieces[1].kind === first) pieces[1].kind = rng.pick(pool);
      }
      return { pieces };
    }
    case 'empty':
    default:
      return { pieces: [{ kind: king ?? 'OU', x: deployColumns(team)[0], y: 4, king: true }] };
  }
}

/** 編成の妥当性チェック。問題があればメッセージを返す */
export function validateSetup(team: Team, s: TeamSetup, rule: RuleSet = 'rich', crowns: 1 | 2 = 1): string | null {
  const kings = s.pieces.filter((p) => p.king);
  if (crowns === 1 && kings.length !== 1) return '王駒はちょうど1体必要です';
  if (crowns === 2 && (kings.length < 1 || kings.length > 2)) return '二人王冠モードでは、王駒は1体か2体です';
  if (kings.length === 2 && kings[0].kind === kings[1].kind) return '同名の駒を2体とも王駒にはできません';
  if (rule === 'standard' && kings.some((k) => !NATIVE_KING_IDS.includes(k.kind))) {
    return 'スタンダードルールでは、王駒は玉将・キング・ラージャ・エース・一索・菊に盃のいずれかです';
  }
  if (s.pieces.length - kings.length > MAX_NON_KING) return `王駒以外は${MAX_NON_KING}体までです`;
  if (s.pieces.length - kings.length < 1) return '王駒以外の駒が1体以上必要です';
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
