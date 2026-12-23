// ストーリーデータ：ストーリーモードの中身（区域・盤面の並び・オブジェクト・出入口・開始位置）。
// ゲームはこのデータを読んで動き、ストーリーエディター（editor.html）はこのデータを作る。
// リポジトリの src/story/data/story.json が、ゲームに組み込まれる版。
//
// 形式を変えるときは STORY_FORMAT を上げ、古い形式の読み替えを parseStory() に足す。
import type { StageId } from './stages';
import { isStageId } from './stages';

export const STORY_FORMAT = 1;
/** 盤面の一辺のマス数 */
export const BOARD_N = 9;

export type Side = 'left' | 'right' | 'top' | 'bottom';
export type Facing = 'right' | 'left';

/**
 * オブジェクトの種類：
 *   black 黒い碁石（固定の壁）／white 白い碁石（条件によって後で退けられる壁）／
 *   image unique 画像の見た目／none 見た目の無い（透明な）オブジェクト
 */
export type ObjectKind = 'black' | 'white' | 'image' | 'none';

export interface StoryObject {
  /** ストーリー全体で重ならない名前（イベントから指すのに使う） */
  id: string;
  /** 表示用の名前（任意。エディターで見分けるため） */
  name?: string;
  board: string;
  x: number;
  y: number;
  kind: ObjectKind;
  /** kind が image のときの unique 画像のファイル名（拡張子なし） */
  image?: string;
  /** kind が image のときの向き（既定は右向き） */
  facing?: Facing;
  /** ぶつかるか（既定は none 以外 true、none は false） */
  solid?: boolean;
}

export interface StoryArea {
  /** ストーリー全体で重ならない名前（セーブデータが指す） */
  id: string;
  /** 表示名 */
  name: string;
  /** 盤面の並び（行ごと。盤面の名前、または null で盤面の無い場所） */
  layout: (string | null)[][];
  objects: StoryObject[];
}

/** 出入口のつながる先：別の出入口、ステージ、またはどこにもつながらない（null） */
export type GateTarget = { gate: string } | { stage: StageId } | null;

export interface StoryGate {
  id: string;
  /** 表示名（エディターで見分けるため） */
  name: string;
  area: string;
  board: string;
  side: Side;
  /** 辺に沿った出入口のマスの位置（0〜8。左／上から数える。小さい順） */
  cells: number[];
  to: GateTarget;
}

export interface StoryStart {
  area: string;
  board: string;
  x: number;
  y: number;
  facing: Facing;
}

export interface StoryData {
  format: number;
  start: StoryStart;
  areas: StoryArea[];
  gates: StoryGate[];
}

export function isSolid(o: StoryObject): boolean {
  return o.solid ?? o.kind !== 'none';
}

/** 辺に沿った位置 along の、盤面の端のマス */
export function edgeCell(side: Side, along: number): [number, number] {
  switch (side) {
    case 'left': return [0, along];
    case 'right': return [BOARD_N - 1, along];
    case 'top': return [along, 0];
    case 'bottom': return [along, BOARD_N - 1];
  }
}

/** 盤面の名前の全角表示（A → Ａ） */
export function boardGlyph(id: string): string {
  return [...id].map((c) => (c >= '!' && c <= '~' ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c)).join('');
}

export const SIDE_LABEL: Record<Side, string> = { left: '左', right: '右', top: '上', bottom: '下' };

// ---------------- 読み込み・検証 ----------------

export class StoryFormatError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const SIDES: Side[] = ['left', 'right', 'top', 'bottom'];

/**
 * JSON（文字列か読み込んだ値）をストーリーデータとして読み、形が正しいか確かめる。
 * 形がおかしければ StoryFormatError（どこがおかしいかを書いたもの）
 */
export function parseStory(input: unknown): StoryData {
  const raw = typeof input === 'string' ? JSON.parse(input) as unknown : input;
  const fail = (msg: string): never => { throw new StoryFormatError(msg); };
  if (!isObj(raw)) fail('ストーリーデータではありません');
  const r = raw as Record<string, unknown>;
  if (r.format !== STORY_FORMAT) fail(`形式の版が違います（${String(r.format)}。読めるのは ${STORY_FORMAT}）`);
  if (!Array.isArray(r.areas) || r.areas.length === 0) fail('区域がありません');
  const areas: StoryArea[] = [];
  const objectIds = new Set<string>();
  for (const a of r.areas as unknown[]) {
    if (!isObj(a) || typeof a.id !== 'string' || !a.id || typeof a.name !== 'string') fail('区域の id・name が正しくありません');
    const ar = a as Record<string, unknown>;
    if (areas.some((x) => x.id === ar.id)) fail(`区域の id「${String(ar.id)}」が重なっています`);
    if (!Array.isArray(ar.layout) || ar.layout.length === 0) fail(`区域「${String(ar.name)}」の盤面の並びがありません`);
    const layout = (ar.layout as unknown[]).map((row) => {
      if (!Array.isArray(row)) fail(`区域「${String(ar.name)}」の盤面の並びが正しくありません`);
      return (row as unknown[]).map((b) => (b === null ? null : typeof b === 'string' && b ? b : fail(`区域「${String(ar.name)}」の盤面の名前が正しくありません`)));
    });
    const boards = layout.flat().filter((b): b is string => b !== null);
    if (boards.length === 0) fail(`区域「${String(ar.name)}」に盤面がありません`);
    if (new Set(boards).size !== boards.length) fail(`区域「${String(ar.name)}」で盤面の名前が重なっています`);
    if (!Array.isArray(ar.objects)) fail(`区域「${String(ar.name)}」のオブジェクトの一覧がありません`);
    const objects = (ar.objects as unknown[]).map((o): StoryObject => {
      if (!isObj(o) || typeof o.id !== 'string' || !o.id) return fail(`区域「${String(ar.name)}」のオブジェクトの id が正しくありません`);
      if (objectIds.has(o.id)) fail(`オブジェクトの id「${o.id}」が重なっています`);
      objectIds.add(o.id);
      if (typeof o.board !== 'string' || !boards.includes(o.board)) fail(`オブジェクト「${o.id}」の盤面が区域にありません`);
      if (!isInt(o.x, 0, BOARD_N - 1) || !isInt(o.y, 0, BOARD_N - 1)) fail(`オブジェクト「${o.id}」の位置が盤面の外です`);
      if (!['black', 'white', 'image', 'none'].includes(o.kind as string)) fail(`オブジェクト「${o.id}」の種類が正しくありません`);
      const out: StoryObject = { id: o.id, board: o.board as string, x: o.x as number, y: o.y as number, kind: o.kind as ObjectKind };
      if (typeof o.name === 'string' && o.name) out.name = o.name;
      if (o.kind === 'image') {
        if (typeof o.image !== 'string' || !o.image) fail(`オブジェクト「${o.id}」の画像がありません`);
        out.image = o.image as string;
        if (o.facing === 'left') out.facing = 'left';
      }
      if (typeof o.solid === 'boolean') out.solid = o.solid;
      return out;
    });
    areas.push({ id: ar.id as string, name: ar.name as string, layout, objects });
  }
  const boardOf = (area: string, board: string) => areas.find((a) => a.id === area)?.layout.flat().includes(board) ?? false;
  if (!Array.isArray(r.gates)) fail('出入口の一覧がありません');
  const gates: StoryGate[] = (r.gates as unknown[]).map((g): StoryGate => {
    if (!isObj(g) || typeof g.id !== 'string' || !g.id) return fail('出入口の id が正しくありません');
    if (typeof g.area !== 'string' || typeof g.board !== 'string' || !boardOf(g.area, g.board)) fail(`出入口「${g.id}」の区域・盤面がありません`);
    if (!SIDES.includes(g.side as Side)) fail(`出入口「${g.id}」の辺が正しくありません`);
    if (!Array.isArray(g.cells) || g.cells.length === 0 || !g.cells.every((c) => isInt(c, 0, BOARD_N - 1))) fail(`出入口「${g.id}」のマスが正しくありません`);
    let to: GateTarget = null;
    if (isObj(g.to)) {
      if (typeof g.to.gate === 'string') to = { gate: g.to.gate };
      else if (isStageId(g.to.stage)) to = { stage: g.to.stage };
      else fail(`出入口「${g.id}」のつながる先が正しくありません`);
    } else if (g.to !== null && g.to !== undefined) fail(`出入口「${g.id}」のつながる先が正しくありません`);
    return {
      id: g.id, name: typeof g.name === 'string' ? g.name : g.id,
      area: g.area as string, board: g.board as string, side: g.side as Side,
      cells: [...new Set(g.cells as number[])].sort((a, b) => a - b), to,
    };
  });
  const gateIds = new Set<string>();
  for (const g of gates) {
    if (gateIds.has(g.id)) fail(`出入口の id「${g.id}」が重なっています`);
    gateIds.add(g.id);
  }
  for (const g of gates) if (g.to && 'gate' in g.to && !gateIds.has(g.to.gate)) fail(`出入口「${g.name}」のつながる先「${g.to.gate}」がありません`);
  const s = r.start;
  if (!isObj(s) || typeof s.area !== 'string' || typeof s.board !== 'string' || !boardOf(s.area, s.board)
    || !isInt(s.x, 0, BOARD_N - 1) || !isInt(s.y, 0, BOARD_N - 1)) fail('開始位置が正しくありません');
  const st = s as Record<string, unknown>;
  return {
    format: STORY_FORMAT,
    start: { area: st.area as string, board: st.board as string, x: st.x as number, y: st.y as number, facing: st.facing === 'left' ? 'left' : 'right' },
    areas,
    gates,
  };
}

/**
 * ストーリーデータを JSON の文字列にする。差分が読みやすいよう、オブジェクト・出入口は1つずつ1行にする
 */
export function serializeStory(d: StoryData): string {
  const j = (v: unknown) => JSON.stringify(v);
  const lines: string[] = ['{', `  "format": ${d.format},`, `  "start": ${j(d.start)},`, '  "areas": ['];
  d.areas.forEach((a, i) => {
    lines.push('    {');
    lines.push(`      "id": ${j(a.id)},`);
    lines.push(`      "name": ${j(a.name)},`);
    lines.push(`      "layout": ${j(a.layout)},`);
    lines.push('      "objects": [');
    a.objects.forEach((o, k) => lines.push(`        ${j(o)}${k < a.objects.length - 1 ? ',' : ''}`));
    lines.push('      ]');
    lines.push(`    }${i < d.areas.length - 1 ? ',' : ''}`);
  });
  lines.push('  ],');
  lines.push('  "gates": [');
  d.gates.forEach((g, k) => lines.push(`    ${j(g)}${k < d.gates.length - 1 ? ',' : ''}`));
  lines.push('  ]');
  lines.push('}');
  return lines.join('\n') + '\n';
}

/** 問題点（エディターで出す。error はゲームで困るもの、info は気づきのため） */
export interface StoryIssue { level: 'error' | 'warning' | 'info'; text: string }

/** 形は正しいデータについて、遊ぶうえで困りそうな点を調べる */
export function checkStory(d: StoryData): StoryIssue[] {
  const out: StoryIssue[] = [];
  const area = (id: string) => d.areas.find((a) => a.id === id);
  const solidAt = (a: StoryArea, board: string, x: number, y: number) => a.objects.some((o) => o.board === board && o.x === x && o.y === y && isSolid(o));
  const sa = area(d.start.area);
  if (sa && solidAt(sa, d.start.board, d.start.x, d.start.y)) out.push({ level: 'error', text: '開始位置にぶつかるオブジェクトがあります' });
  for (const a of d.areas) {
    const seen = new Map<string, number>();
    for (const o of a.objects) {
      const k = `${o.board},${o.x},${o.y}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    for (const [k, n] of seen) if (n > 1) {
      const [b, x, y] = k.split(',');
      out.push({ level: 'warning', text: `${a.name}・盤面${boardGlyph(b)} の (${x}, ${y}) にオブジェクトが ${n} 個重なっています` });
    }
  }
  for (const g of d.gates) {
    const label = `出入口「${g.name}」`;
    if (!g.to) out.push({ level: 'info', text: `${label}はどこにもつながっていません（今は進めない出入口）` });
    else if ('gate' in g.to) {
      const t = d.gates.find((x) => x.id === (g.to as { gate: string }).gate);
      if (t && (!t.to || !('gate' in t.to) || t.to.gate !== g.id)) out.push({ level: 'warning', text: `${label}のつながる先「${t.name}」が、こちらへつながり返していません` });
      const mutual = t?.to && 'gate' in t.to && t.to.gate === g.id;
      if (t && t.cells.length !== g.cells.length && (!mutual || g.id < t.id)) out.push({ level: 'info', text: `${label}と「${t.name}」のマスの数が違います（${g.cells.length} と ${t.cells.length}。並び順で対応させ、余りは最後のマスへ）` });
    }
    const a = area(g.area);
    if (a) {
      const rows = a.layout, pos = rows.flatMap((r, by) => r.map((id, bx) => [id, bx, by] as const)).find((t) => t[0] === g.board);
      if (pos) {
        const [, bx, by] = pos;
        const [nx, ny] = g.side === 'left' ? [bx - 1, by] : g.side === 'right' ? [bx + 1, by] : g.side === 'top' ? [bx, by - 1] : [bx, by + 1];
        if ((rows[ny]?.[nx] ?? null) !== null) out.push({ level: 'error', text: `${label}が区域の内側の辺（隣に盤面がある辺）にあります。ここからは外へ出られません` });
      }
      const blocked = g.cells.filter((c) => {
        const [x, y] = edgeCell(g.side, c);
        return a.objects.some((o) => o.board === g.board && o.x === x && o.y === y && isSolid(o) && !(o.kind === 'white' && g.to && 'stage' in g.to));
      });
      if (blocked.length) out.push({ level: 'warning', text: `${label}のマスのうち ${blocked.length} マスがオブジェクトで塞がれています` });
    }
  }
  return out;
}
