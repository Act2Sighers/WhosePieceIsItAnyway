// ストーリーエディターの区域の図：盤面の並び・オブジェクト・出入口・開始位置を描き、クリックした場所を調べる。
import { BOARD_N, boardGlyph, edgeCell, type Side, type StoryArea, type StoryData, type StoryGate, type StoryObject } from '../story/data';
import { drawBoardBase, drawBoardLines } from '../ui/boardStyle';
import { drawCharacter, TEAM_COLOR } from '../ui/draw';
import { drawObject, drawShadow, roundRect } from '../ui/fieldArt';
import { uniqueSprite } from '../ui/sprites';
import { PLAYER_LOOK } from '../ui/fieldView';
import { routePath } from '../story/routes';

/** 図の寸法 */
export interface Geo {
  /** マスの一辺 */
  z: number;
  /** 盤面どうしの隙間 */
  gap: number;
  /** 区域の外側の余白（出入口の印を描く） */
  margin: number;
  cols: number;
  rows: number;
  w: number;
  h: number;
}

export function geometry(area: StoryArea, z: number): Geo {
  const cols = Math.max(1, ...area.layout.map((r) => r.length));
  const rows = area.layout.length;
  const gap = Math.max(12, Math.round(z * 0.45));
  const margin = Math.max(30, Math.round(z * 0.95));
  const board = z * BOARD_N;
  return { z, gap, margin, cols, rows, w: margin * 2 + cols * board + (cols - 1) * gap, h: margin * 2 + rows * board + (rows - 1) * gap };
}

/** 並びの (bx, by) の盤面の左上 */
export function boardOrigin(g: Geo, bx: number, by: number): [number, number] {
  const stride = g.z * BOARD_N + g.gap;
  return [g.margin + bx * stride, g.margin + by * stride];
}

/** 図の上の点が指す場所 */
export interface Hit {
  /** 並びの位置（区域の外の余白なら一番近い盤面の位置） */
  bx: number;
  by: number;
  /** その位置の盤面（無ければ null） */
  board: string | null;
  /** 盤面の中のマス。盤面の外（隙間・余白）なら -1 か 9 */
  x: number;
  y: number;
  /** マスの中での位置（0〜1。出入口の辺を決めるのに使う） */
  fx: number;
  fy: number;
}

export function hitTest(g: Geo, area: StoryArea, px: number, py: number): Hit {
  const stride = g.z * BOARD_N + g.gap;
  const axis = (p: number, n: number): [number, number, number] => {
    let b = Math.floor((p - g.margin + g.gap / 2) / stride);
    b = Math.max(0, Math.min(n - 1, b));
    const l = p - g.margin - b * stride;
    const c = Math.floor(l / g.z);
    const f = l / g.z - c;
    return [b, Math.max(-1, Math.min(BOARD_N, c)), c < 0 || c >= BOARD_N ? 0.5 : f];
  };
  const [bx, x, fx] = axis(px, g.cols);
  const [by, y, fy] = axis(py, g.rows);
  return { bx, by, board: area.layout[by]?.[bx] ?? null, x, y, fx, fy };
}

/** 盤面のその辺の外が、区域の外か（隣に盤面が無いか） */
export function isOuterSide(area: StoryArea, bx: number, by: number, side: Side): boolean {
  const [nx, ny] = side === 'left' ? [bx - 1, by] : side === 'right' ? [bx + 1, by] : side === 'top' ? [bx, by - 1] : [bx, by + 1];
  return (area.layout[ny]?.[nx] ?? null) === null;
}

/**
 * 出入口を置く・選ぶための、辺と辺に沿った位置。盤面の外側の余白、または区域の外側に面した端のマスを指していれば返す
 */
export function edgeAt(area: StoryArea, h: Hit): { side: Side; along: number } | null {
  if (h.board === null) return null;
  const { x, y } = h;
  if (x < 0 && y >= 0 && y < BOARD_N) return { side: 'left', along: y };
  if (x >= BOARD_N && y >= 0 && y < BOARD_N) return { side: 'right', along: y };
  if (y < 0 && x >= 0 && x < BOARD_N) return { side: 'top', along: x };
  if (y >= BOARD_N && x >= 0 && x < BOARD_N) return { side: 'bottom', along: x };
  if (x < 0 || y < 0 || x >= BOARD_N || y >= BOARD_N) return null;
  // 端のマス：区域の外に面した辺のうち、指している点に近いほう
  const cands: { side: Side; along: number; d: number }[] = [];
  if (x === 0 && isOuterSide(area, h.bx, h.by, 'left')) cands.push({ side: 'left', along: y, d: h.fx });
  if (x === BOARD_N - 1 && isOuterSide(area, h.bx, h.by, 'right')) cands.push({ side: 'right', along: y, d: 1 - h.fx });
  if (y === 0 && isOuterSide(area, h.bx, h.by, 'top')) cands.push({ side: 'top', along: x, d: h.fy });
  if (y === BOARD_N - 1 && isOuterSide(area, h.bx, h.by, 'bottom')) cands.push({ side: 'bottom', along: x, d: 1 - h.fy });
  cands.sort((a, b) => a.d - b.d);
  return cands[0] ?? null;
}

export type Selection =
  | { type: 'object'; id: string }
  | { type: 'gate'; id: string }
  | { type: 'cell'; board: string; x: number; y: number }
  | { type: 'board'; board: string }
  | null;

export interface RenderOpts {
  selection: Selection;
  hover: Hit | null;
  /** 出入口を置く道具のとき、辺の印を強く出す */
  gateTool: boolean;
  /** 見つからない画像の名前 */
  missingImage: (name: string) => boolean;
}

const GATE_COLOR = { gate: '#58a6ff', stage: '#ffb347', none: '#8a8f99', bad: '#ff5d5d' } as const;

function gateColor(g: StoryGate, data: StoryData): string {
  if (!g.to) return GATE_COLOR.none;
  if ('stage' in g.to) return GATE_COLOR.stage;
  const target = (g.to as { gate: string }).gate;
  return data.gates.some((x) => x.id === target) ? GATE_COLOR.gate : GATE_COLOR.bad;
}

/** 辺に沿った位置 along の、盤面の外側の印の矩形（盤面の左上 ox, oy から） */
function markRect(g: Geo, side: Side, along: number, ox: number, oy: number): [number, number, number, number] {
  const z = g.z, d = Math.min(g.margin, z) * 0.62, B = z * BOARD_N;
  switch (side) {
    case 'left': return [ox - d - 3, oy + along * z + 3, d, z - 6];
    case 'right': return [ox + B + 3, oy + along * z + 3, d, z - 6];
    case 'top': return [ox + along * z + 3, oy - d - 3, z - 6, d];
    case 'bottom': return [ox + along * z + 3, oy + B + 3, z - 6, d];
  }
}

function drawArrow(ctx: CanvasRenderingContext2D, side: Side, x: number, y: number, w: number, h: number) {
  const cx = x + w / 2, cy = y + h / 2, s = Math.min(w, h) * 0.32;
  ctx.beginPath();
  switch (side) {
    case 'left': ctx.moveTo(cx - s, cy); ctx.lineTo(cx + s * 0.6, cy - s); ctx.lineTo(cx + s * 0.6, cy + s); break;
    case 'right': ctx.moveTo(cx + s, cy); ctx.lineTo(cx - s * 0.6, cy - s); ctx.lineTo(cx - s * 0.6, cy + s); break;
    case 'top': ctx.moveTo(cx, cy - s); ctx.lineTo(cx - s, cy + s * 0.6); ctx.lineTo(cx + s, cy + s * 0.6); break;
    case 'bottom': ctx.moveTo(cx, cy + s); ctx.lineTo(cx - s, cy - s * 0.6); ctx.lineTo(cx + s, cy - s * 0.6); break;
  }
  ctx.closePath();
  ctx.fill();
}

export function renderArea(ctx: CanvasRenderingContext2D, g: Geo, data: StoryData, area: StoryArea, o: RenderOpts) {
  const z = g.z, B = z * BOARD_N;
  ctx.fillStyle = '#16181c';
  ctx.fillRect(0, 0, g.w, g.h);
  const origin = new Map<string, [number, number]>();
  area.layout.forEach((row, by) => row.forEach((id, bx) => {
    if (id === null) return;
    const [ox, oy] = boardOrigin(g, bx, by);
    origin.set(id, [ox, oy]);
    drawBoardBase(ctx, ox, oy, B, z);
    drawBoardLines(ctx, ox, oy, B, z);
  }));

  // 選んでいるオブジェクトの「範囲に入る」イベントの範囲
  const selObj = o.selection?.type === 'object' ? area.objects.find((x) => x.id === (o.selection as { id: string }).id) : undefined;
  for (const ev of selObj?.events ?? []) {
    const t = ev.trigger;
    if (t.type !== 'enter') continue;
    const og = origin.get(t.board);
    if (!og) continue;
    ctx.save();
    ctx.fillStyle = 'rgba(255,179,71,0.18)';
    ctx.strokeStyle = 'rgba(255,179,71,0.9)';
    ctx.setLineDash([5, 3]);
    ctx.lineWidth = 2;
    const rx = og[0] + t.x1 * z, ry = og[1] + t.y1 * z, rw = (t.x2 - t.x1 + 1) * z, rh = (t.y2 - t.y1 + 1) * z;
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeRect(rx + 1, ry + 1, rw - 2, rh - 2);
    ctx.restore();
  }

  // オブジェクト（画面の上のものから順に）
  const sel = o.selection;
  const objs = [...area.objects].sort((a, b) => (origin.get(a.board)?.[1] ?? 0) + a.y * z - ((origin.get(b.board)?.[1] ?? 0) + b.y * z));
  for (const ob of objs) {
    const og = origin.get(ob.board);
    if (!og) continue;
    const x = og[0] + ob.x * z, y = og[1] + ob.y * z;
    drawEditorObject(ctx, ob, x, y, z, o.missingImage);
  }

  // 選んでいるオブジェクトの移動ルートの道筋（障害物は考えない）
  if (selObj?.route) drawRoute(ctx, g, area, selObj, origin);

  // 開始位置
  if (data.start.area === area.id) {
    const og = origin.get(data.start.board);
    if (og) {
      const cx = og[0] + (data.start.x + 0.5) * z, cy = og[1] + (data.start.y + 0.5) * z;
      ctx.save();
      ctx.globalAlpha = 0.9;
      drawShadow(ctx, cx, cy, z);
      const sp = (data.start.look ? uniqueSprite(data.start.look) : undefined) ?? uniqueSprite(PLAYER_LOOK);
      if (sp) drawCharacter(ctx, sp, cx, cy, z * 0.92, data.start.facing === 'left' ? -1 : 1, TEAM_COLOR[0]);
      ctx.restore();
      tag(ctx, '開始', cx, og[1] + data.start.y * z + z * 0.1, z, '#2f6fd6');
    }
  }

  // 出入口
  for (const gt of data.gates) {
    if (gt.area !== area.id) continue;
    const og = origin.get(gt.board);
    if (!og) continue;
    const selected = sel?.type === 'gate' && sel.id === gt.id;
    const color = gateColor(gt, data);
    ctx.save();
    for (const c of gt.cells) {
      const [x, y, w, h] = markRect(g, gt.side, c, og[0], og[1]);
      ctx.globalAlpha = selected ? 1 : 0.85;
      ctx.fillStyle = color;
      drawArrow(ctx, gt.side, x, y, w, h);
      const [ex, ey] = edgeCell(gt.side, c);
      ctx.strokeStyle = color;
      ctx.lineWidth = selected ? 3 : 1.5;
      ctx.setLineDash(selected ? [] : [4, 3]);
      ctx.strokeRect(og[0] + ex * z + 2, og[1] + ey * z + 2, z - 4, z - 4);
    }
    ctx.restore();
    if (selected) {
      // 名前の札は盤面の内側（出入口のマスの1つ内側）に出す
      const mid = gt.cells[Math.floor(gt.cells.length / 2)];
      const [ex, ey] = edgeCell(gt.side, mid);
      const [ix, iy] = gt.side === 'left' ? [ex + 1, ey] : gt.side === 'right' ? [ex - 1, ey] : gt.side === 'top' ? [ex, ey + 1] : [ex, ey - 1];
      const tx = og[0] + (ix + 0.5) * z;
      tag(ctx, gt.name, Math.max(og[0] + z * 2, Math.min(og[0] + B - z * 2, tx)), og[1] + iy * z + z * 0.3, z, color, true);
    }
  }

  // 出入口を置く道具：置ける辺のマスを薄く示す
  if (o.gateTool) {
    ctx.save();
    ctx.fillStyle = 'rgba(88,166,255,0.13)';
    area.layout.forEach((row, by) => row.forEach((id, bx) => {
      if (id === null) return;
      const [ox, oy] = origin.get(id)!;
      for (const side of ['left', 'right', 'top', 'bottom'] as Side[]) {
        if (!isOuterSide(area, bx, by, side)) continue;
        for (let i = 0; i < BOARD_N; i++) {
          const [x, y, w, h] = markRect(g, side, i, ox, oy);
          ctx.fillRect(x, y, w, h);
        }
      }
    }));
    ctx.restore();
  }

  // 盤面の名前
  ctx.save();
  ctx.font = `bold ${Math.max(11, Math.round(z * 0.3))}px system-ui, sans-serif`;
  ctx.textBaseline = 'bottom';
  for (const [id, [ox, oy]] of origin) {
    const on = sel?.type === 'board' && sel.board === id;
    ctx.fillStyle = on ? '#ffd34d' : '#9aa0ab';
    ctx.fillText(`盤面${boardGlyph(id)}`, ox + 2, oy - 3);
    if (on) {
      ctx.strokeStyle = '#ffd34d';
      ctx.lineWidth = 3;
      ctx.strokeRect(ox - 2, oy - 2, B + 4, B + 4);
    }
  }
  ctx.restore();

  // 選んでいるもの・指しているマス
  const cellRect = (board: string, x: number, y: number) => {
    const og = origin.get(board);
    return og ? [og[0] + x * z, og[1] + y * z] as const : null;
  };
  if (sel?.type === 'object') {
    const ob = area.objects.find((x) => x.id === sel.id);
    const r = ob && cellRect(ob.board, ob.x, ob.y);
    if (r) outline(ctx, r[0], r[1], z, '#ffd34d', 3, []);
  } else if (sel?.type === 'cell') {
    const r = cellRect(sel.board, sel.x, sel.y);
    if (r) outline(ctx, r[0], r[1], z, '#ffd34d', 2.5, [5, 3]);
  }
  const hv = o.hover;
  if (hv && hv.board !== null && hv.x >= 0 && hv.y >= 0 && hv.x < BOARD_N && hv.y < BOARD_N) {
    const r = cellRect(hv.board, hv.x, hv.y);
    if (r) outline(ctx, r[0], r[1], z, 'rgba(255,255,255,0.75)', 1.5, []);
  }
}

function outline(ctx: CanvasRenderingContext2D, x: number, y: number, z: number, color: string, lw: number, dash: number[]) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.setLineDash(dash);
  ctx.strokeRect(x + 1, y + 1, z - 2, z - 2);
  ctx.restore();
}

/** 小さな札（文字） */
function tag(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number, z: number, color: string, below = false) {
  ctx.save();
  const fs = Math.max(10, Math.round(z * 0.24));
  ctx.font = `bold ${fs}px system-ui, sans-serif`;
  const w = ctx.measureText(text).width + 8, h = fs + 5;
  const top = below ? y : y - h;
  ctx.fillStyle = color;
  roundRect(ctx, cx - w / 2, top, w, h, 4);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, top + h / 2 + 0.5);
  ctx.restore();
}

/** エディターでのオブジェクト：透明なものは点線の枠、画像が見つからないものは赤い枠も付ける */
export function drawEditorObject(ctx: CanvasRenderingContext2D, ob: StoryObject, x: number, y: number, z: number, missingImage: (name: string) => boolean) {
  // 最初は置かない・出現条件のあるものは薄く描く
  const faint = ob.hidden || !!ob.appear?.length;
  ctx.save();
  if (faint) ctx.globalAlpha = 0.45;
  drawEditorObjectBody(ctx, ob, x, y, z, missingImage);
  ctx.restore();
  const badge = (text: string, bx: number, color: string) => {
    const r = Math.max(6, z * 0.17);
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(bx, y + r + 1, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1b1406';
    ctx.font = `bold ${Math.round(r * 1.3)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bx, y + r + 1.5);
    ctx.restore();
  };
  // イベントを持つもの：右上に「E」、最初は置かない・出現条件のあるもの：左上に「条」
  if (ob.events?.length) badge('E', x + z - Math.max(6, z * 0.17) - 1, '#ffb347');
  if (faint) badge(ob.hidden ? '隠' : '条', x + Math.max(6, z * 0.17) + 1, '#9fd3ff');
}

function drawEditorObjectBody(ctx: CanvasRenderingContext2D, ob: StoryObject, x: number, y: number, z: number, missingImage: (name: string) => boolean) {
  const seed = Math.round(x * 7 + y * 131);
  if (ob.kind === 'none') {
    ctx.save();
    ctx.strokeStyle = 'rgba(190,140,255,0.95)';
    ctx.fillStyle = 'rgba(190,140,255,0.16)';
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.5;
    ctx.fillRect(x + 4, y + 4, z - 8, z - 8);
    ctx.strokeRect(x + 4, y + 4, z - 8, z - 8);
    ctx.fillStyle = 'rgba(225,200,255,0.95)';
    ctx.font = `bold ${Math.max(10, Math.round(z * 0.26))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ob.solid ? '透明壁' : '透明', x + z / 2, y + z / 2);
    ctx.restore();
    return;
  }
  drawObject(ctx, ob, x, y, z, seed);
  if (ob.kind === 'image' && (!ob.image || missingImage(ob.image))) outline(ctx, x, y, z, '#ff5d5d', 2, [3, 2]);
  if (ob.solid === false) {
    // ぶつからない（通り抜けられる）
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.font = `bold ${Math.max(9, Math.round(z * 0.22))}px system-ui, sans-serif`;
    ctx.fillText('通', x + 3, y + z * 0.3);
    ctx.restore();
  }
}

/** 移動ルートの道筋：始まりの丸から、動く順に線と矢印。繰り返すルートで元に戻らないときは終わりに × */
function drawRoute(ctx: CanvasRenderingContext2D, g: Geo, area: StoryArea, o: StoryObject, origin: Map<string, [number, number]>) {
  const z = g.z;
  const loc = {
    toWorld(board: string, x: number, y: number) {
      const p = area.layout.flatMap((r, by) => r.map((id, bx) => [id, bx, by] as const)).find((t) => t[0] === board);
      return p ? { wx: p[1] * BOARD_N + x, wy: p[2] * BOARD_N + y } : null;
    },
    locate(w: { wx: number; wy: number }) {
      if (w.wx < 0 || w.wy < 0) return null;
      const bx = Math.floor(w.wx / BOARD_N), by = Math.floor(w.wy / BOARD_N);
      const board = area.layout[by]?.[bx] ?? null;
      return board === null ? null : { board, x: w.wx - bx * BOARD_N, y: w.wy - by * BOARD_N };
    },
  };
  const { path, returns } = routePath(loc, o, o.route!);
  if (path.length < 1) return;
  const px = (w: { wx: number; wy: number }): [number, number] => {
    const l = loc.locate(w)!;
    const og = origin.get(l.board)!;
    return [og[0] + (l.x + 0.5) * z, og[1] + (l.y + 0.5) * z];
  };
  ctx.save();
  ctx.strokeStyle = 'rgba(80,220,255,0.95)';
  ctx.fillStyle = 'rgba(80,220,255,0.95)';
  ctx.lineWidth = Math.max(2, z * 0.08);
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  for (let i = 1; i < path.length; i++) {
    const [x0, y0] = px(path[i - 1]), [x1, y1] = px(path[i]);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    // 矢印
    const ang = Math.atan2(y1 - y0, x1 - x0), mx = (x0 + x1) / 2, my = (y0 + y1) / 2, a = z * 0.16;
    ctx.beginPath();
    ctx.moveTo(mx + Math.cos(ang) * a, my + Math.sin(ang) * a);
    ctx.lineTo(mx + Math.cos(ang + 2.5) * a, my + Math.sin(ang + 2.5) * a);
    ctx.lineTo(mx + Math.cos(ang - 2.5) * a, my + Math.sin(ang - 2.5) * a);
    ctx.closePath();
    ctx.fill();
  }
  const [sx, sy] = px(path[0]);
  ctx.beginPath();
  ctx.arc(sx, sy, z * 0.12, 0, Math.PI * 2);
  ctx.fill();
  if (o.route!.loop && !returns && path.length > 1) {
    const [ex, ey] = px(path[path.length - 1]), k = z * 0.14;
    ctx.strokeStyle = '#ff7a7a';
    ctx.beginPath();
    ctx.moveTo(ex - k, ey - k); ctx.lineTo(ex + k, ey + k);
    ctx.moveTo(ex + k, ey - k); ctx.lineTo(ex - k, ey + k);
    ctx.stroke();
  }
  ctx.restore();
}
