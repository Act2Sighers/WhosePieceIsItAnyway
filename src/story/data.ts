// ストーリーデータ：ストーリーモードの中身（区域・盤面の並び・オブジェクト・イベント・出入口・開始位置・キャラクター・フラグ）。
// ゲームはこのデータを読んで動き、ストーリーエディター（editor.html）はこのデータを作る。
// リポジトリの src/story/data/story.json が、ゲームに組み込まれる版。
//
// 形式を変えるときは STORY_FORMAT を上げ、古い形式の読み替えを parseStory() に足す。
import type { StageId } from './stages';
import { isStageId } from './stages';
import {
  EventFormatError, PLAYER_TARGET, parseCharacters, parseConds, parseEvent, parseFlags, parseShops, walkCommands,
  type Character, type Cond, type FlagDef, type ShopDef, type StoryEvent,
} from './eventTypes';
import { PIECES } from '../core/pieces';
import { abilityById, abilityGroups } from './abilities/catalog';
import { parseRoute, routePath, type Route } from './routes';

/**
 * 形式の版
 *   1：マップ（区域・盤面の並び・オブジェクト・出入口・開始位置）
 *   2：イベント・出現条件・キャラクター・フラグを足した（版1はそれらが空のものとして読む）
 *   3：オブジェクトの移動ルートを足した（版2までは移動ルートが無いものとして読む）
 *   4：店を足した（版3までは店が無いものとして読む）
 *   5：開始時の操作キャラクターの見た目を足した（版4までは既定の見た目として読む）
 *   6：イベントの処理「歩かせる」「向きを変える」「カメラを動かす」「画面の暗転」を足した（版5までのデータはそのまま読める）
 */
export const STORY_FORMAT = 6;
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
  /** 最初は置かない（イベントの「オブジェクトを置く」で出す） */
  hidden?: boolean;
  /** 出現条件（すべて満たすときだけある） */
  appear?: Cond[];
  events?: StoryEvent[];
  /** 移動ルート */
  route?: Route;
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
  /** 「はじめから」の操作キャラクターの見た目（unique 画像の名前。無ければ既定の見た目） */
  look?: string;
}

export interface StoryData {
  format: number;
  start: StoryStart;
  areas: StoryArea[];
  gates: StoryGate[];
  characters: Character[];
  flags: FlagDef[];
  shops: ShopDef[];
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
  if (!(typeof r.format === 'number' && Number.isInteger(r.format) && r.format >= 1 && r.format <= STORY_FORMAT)) fail(`形式の版が違います（${String(r.format)}。読めるのは ${STORY_FORMAT} まで）`);
  try {
    return parseBody(r, fail);
  } catch (e) {
    if (e instanceof EventFormatError) throw new StoryFormatError(e.message);
    throw e;
  }
}

function parseBody(r: Record<string, unknown>, fail: (msg: string) => never): StoryData {
  if (!Array.isArray(r.areas) || r.areas.length === 0) fail('区域がありません');
  const areas: StoryArea[] = [];
  const objectIds = new Set<string>();
  const eventIds = new Set<string>();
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
      if (o.hidden === true) out.hidden = true;
      const route = parseRoute(o.route);
      if (route) out.route = route;
      const where = `オブジェクト「${o.id}」`;
      const appear = parseConds(o.appear, where);
      if (appear.length) out.appear = appear;
      if (o.events !== undefined) {
        if (!Array.isArray(o.events)) fail(`${where}のイベントが正しくありません`);
        const evs = (o.events as unknown[]).map((e) => parseEvent(e, where));
        for (const e of evs) {
          if (eventIds.has(e.id)) fail(`イベントの id「${e.id}」が重なっています`);
          eventIds.add(e.id);
        }
        if (evs.length) out.events = evs;
      }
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
    start: {
      area: st.area as string, board: st.board as string, x: st.x as number, y: st.y as number, facing: st.facing === 'left' ? 'left' : 'right',
      ...(typeof st.look === 'string' && st.look ? { look: st.look } : {}),
    },
    areas,
    gates,
    characters: parseCharacters(r.characters),
    flags: parseFlags(r.flags),
    shops: parseShops(r.shops, (k) => k in PIECES),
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
    a.objects.forEach((o, k) => lines.push(`        ${objectJson(o)}${k < a.objects.length - 1 ? ',' : ''}`));
    lines.push('      ]');
    lines.push(`    }${i < d.areas.length - 1 ? ',' : ''}`);
  });
  lines.push('  ],');
  lines.push('  "gates": [');
  d.gates.forEach((g, k) => lines.push(`    ${j(g)}${k < d.gates.length - 1 ? ',' : ''}`));
  lines.push('  ],');
  lines.push('  "characters": [');
  d.characters.forEach((c, k) => lines.push(`    ${j(c)}${k < d.characters.length - 1 ? ',' : ''}`));
  lines.push('  ],');
  lines.push('  "flags": [');
  d.flags.forEach((f, k) => lines.push(`    ${j(f)}${k < d.flags.length - 1 ? ',' : ''}`));
  lines.push('  ],');
  lines.push('  "shops": [');
  d.shops.forEach((s, k) => {
    const { items, ...head } = s;
    const rows = items.map((it, i) => `        ${j(it)}${i < items.length - 1 ? ',' : ''}`);
    lines.push(`    ${j(head).slice(0, -1)},"items":[${rows.length ? `\n${rows.join('\n')}\n      ` : ''}]}${k < d.shops.length - 1 ? ',' : ''}`);
  });
  lines.push('  ]');
  lines.push('}');
  return lines.join('\n') + '\n';
}

/** オブジェクト1つ。イベントを持つものは、イベント1つ・処理1つずつを1行にする */
function objectJson(o: StoryObject): string {
  const j = (v: unknown) => JSON.stringify(v);
  if (!o.events) return j(o);
  const { events, ...rest } = o;
  const head = j(rest).slice(0, -1);
  const ev = events.map((e) => {
    const { commands, ...eh } = e;
    const cmds = commands.map((c, i) => `              ${j(c)}${i < commands.length - 1 ? ',' : ''}`);
    return `          ${j(eh).slice(0, -1)},"commands":[${cmds.length ? `\n${cmds.join('\n')}\n            ` : ''}]}`;
  });
  return `${head},"events":[\n${ev.join(',\n')}\n        ]}`;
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
  checkEvents(d, out);
  checkRoutes(d, out);
  // イベントで取り除く・動かすオブジェクト（出入口を塞いでいても、後で退くもの）
  const movable = new Set<string>();
  for (const ar of d.areas) for (const o of ar.objects) for (const e of o.events ?? []) for (const c of walkCommands(e.commands)) if (c.type === 'remove' || c.type === 'move' || c.type === 'walk') movable.add(c.target);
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
        return a.objects.some((o) => o.board === g.board && o.x === x && o.y === y && isSolid(o) && !o.hidden && !o.appear?.length && !movable.has(o.id));
      });
      if (blocked.length) out.push({ level: 'warning', text: `${label}のマスのうち ${blocked.length} マスがオブジェクトで塞がれています` });
    }
  }
  return out;
}

/** イベントまわりの気になる点 */
function checkEvents(d: StoryData, out: StoryIssue[]) {
  const flagIds = new Set(d.flags.map((f) => f.id));
  const chars = new Map(d.characters.map((c) => [c.id, c]));
  const shopIds = new Set(d.shops.map((s) => s.id));
  const condIssues = (conds: Cond[], where: string) => {
    for (const c of conds) if (c.type === 'flag' && !flagIds.has(c.flag)) out.push({ level: 'error', text: `${where}の条件のフラグが選ばれていない（または無い）` });
  };
  for (const s of d.shops) {
    const w = `店「${s.name}」`;
    if (!s.items.length) out.push({ level: 'info', text: `${w}に品がありません` });
    s.items.forEach((it, i) => {
      condIssues(it.conds, `${w}の${i + 1}番目の品`);
      if (it.type === 'ability' && !abilityById(it.ability)) out.push({ level: 'warning', text: `${w}の${i + 1}番目の品のアビリティ「${it.ability}」はまだありません（並びません）` });
      if (it.type === 'abilityGroup' && !abilityGroups().includes(it.group)) out.push({ level: 'warning', text: `${w}の${i + 1}番目の品のアビリティの分類「${it.group}」はまだありません（並びません）` });
    });
  }
  for (const a of d.areas) {
    const ids = new Set(a.objects.map((o) => o.id));
    const boards = new Set(a.layout.flat().filter((b): b is string => b !== null));
    for (const o of a.objects) {
      const ow = `${a.name}のオブジェクト「${o.name ?? o.id}」`;
      if (o.appear) condIssues(o.appear, ow);
      for (const e of o.events ?? []) {
        const w = `${ow}のイベント「${e.name || e.id}」`;
        condIssues(e.conds, w);
        if (e.trigger.type === 'enter' && !boards.has(e.trigger.board)) out.push({ level: 'error', text: `${w}の範囲の盤面がありません` });
        if (e.trigger.type === 'interact' && o.hidden) out.push({ level: 'info', text: `${w}は話しかけて起きますが、オブジェクトが最初は置かれていません` });
        if (!e.commands.length) out.push({ level: 'info', text: `${w}には処理がありません` });
        for (const c of walkCommands(e.commands)) {
          switch (c.type) {
            case 'show': case 'change': {
              const ch = chars.get(c.character);
              if (!ch) out.push({ level: 'error', text: `${w}の立ち絵のキャラクターが選ばれていない（または無い）` });
              else {
                const v = c.type === 'show' ? c.variant : c.variant;
                if (v !== null && v !== '' && !ch.variants.some((x) => x.id === v)) out.push({ level: 'error', text: `${w}の立ち絵の差分「${v}」が「${ch.name}」にありません` });
                if (c.type === 'show' && !ch.variants.length) out.push({ level: 'error', text: `${w}：キャラクター「${ch.name}」に立ち絵の画像がありません` });
              }
              break;
            }
            case 'hide':
              if (c.character && !chars.has(c.character)) out.push({ level: 'error', text: `${w}の退場させる立ち絵のキャラクターがありません` });
              break;
            case 'place': case 'move': case 'remove':
              if (!ids.has(c.target)) out.push({ level: 'error', text: `${w}の「${c.type === 'place' ? '置く' : c.type === 'move' ? '滑らせる' : '取り除く'}」オブジェクトが選ばれていない（または同じ区域に無い）` });
              if (c.type !== 'remove' && !boards.has(c.board)) out.push({ level: 'error', text: `${w}の「${c.type === 'place' ? '置く' : '滑らせる'}」先の盤面がありません` });
              break;
            case 'walk': case 'face': {
              const what = c.type === 'walk' ? '歩かせる' : '向きを変える';
              if (c.target !== PLAYER_TARGET && !ids.has(c.target)) out.push({ level: 'error', text: `${w}の「${what}」ものが選ばれていない（または同じ区域に無い）` });
              if (c.type === 'walk' && !c.steps.length) out.push({ level: 'info', text: `${w}の「歩かせる」に歩がありません` });
              if (c.type === 'walk' && c.target === PLAYER_TARGET && c.steps.some((x) => x.type === 'leave')) out.push({ level: 'warning', text: `${w}：操作キャラクターは歩き去れません（その歩は飛ばします）` });
              break;
            }
            case 'camera':
              if (c.board && !boards.has(c.board)) out.push({ level: 'error', text: `${w}の「カメラを動かす」先の盤面がありません` });
              break;
            case 'flag':
              if (!flagIds.has(c.flag)) out.push({ level: 'error', text: `${w}の ON／OFF にするフラグが選ばれていない（または無い）` });
              break;
            case 'shop':
              if (!shopIds.has(c.shop)) out.push({ level: 'error', text: `${w}の開く店が選ばれていない（または無い）` });
              break;
            case 'if':
              condIssues(c.conds, `${w}の条件分岐`);
              if (!c.conds.length) out.push({ level: 'info', text: `${w}の条件分岐に条件がありません（いつも「満たすとき」へ進む）` });
              break;
          }
        }
      }
    }
  }
}

/** 移動ルートの気になる点 */
function checkRoutes(d: StoryData, out: StoryIssue[]) {
  for (const a of d.areas) {
    const fa = areaLocator(a);
    for (const o of a.objects) {
      if (!o.route) continue;
      const w = `${a.name}のオブジェクト「${o.name ?? o.id}」の移動ルート`;
      const r = routePath(fa, o, o.route);
      if (r.skipped) out.push({ level: 'warning', text: `${w}に、盤面の無い所へ出る移動が ${r.skipped} マスあります（その分は動かずに飛ばします）` });
      if (o.route.loop && !r.returns) out.push({ level: 'info', text: `${w}は1周しても元の位置に戻りません（繰り返すたびにずれていきます）` });
      if (!o.route.steps.some((s) => s.type === 'move')) out.push({ level: 'info', text: `${w}には動く歩がありません` });
    }
  }
}

/** 区域の全体の座標と、盤面のマスとの読み替え（src/story/field.ts の FieldArea と同じ決まり。循環を避けるためここにも置く） */
function areaLocator(a: StoryArea) {
  const pos = new Map<string, [number, number]>();
  a.layout.forEach((row, by) => row.forEach((id, bx) => { if (id !== null) pos.set(id, [bx, by]); }));
  return {
    toWorld(board: string, x: number, y: number) {
      const p = pos.get(board);
      return p ? { wx: p[0] * BOARD_N + x, wy: p[1] * BOARD_N + y } : null;
    },
    locate(w: { wx: number; wy: number }) {
      if (w.wx < 0 || w.wy < 0) return null;
      const bx = Math.floor(w.wx / BOARD_N), by = Math.floor(w.wy / BOARD_N);
      const board = a.layout[by]?.[bx] ?? null;
      return board === null ? null : { board, x: w.wx - bx * BOARD_N, y: w.wy - by * BOARD_N };
    },
  };
}
