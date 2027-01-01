// オブジェクトの移動ルート（段階3）：形・読み込み・道筋の計算・実行。
// 移動ルートは、プレイヤーがその区域にいる間だけ進む。進み具合（位置・何歩目か）は進行の状態に残り、セーブされる。
import { isSolid, type StoryObject } from './data';
import type { FieldArea, FieldState, WorldPos } from './field';
import type { StoryRuntime } from './runtime';

/** 移動ルートの1歩：動く（8方向に n マス）・待つ・向きを変える */
export type RouteStep =
  | { type: 'move'; dx: number; dy: number; n: number }
  | { type: 'wait'; ms: number }
  | { type: 'face'; facing: 'left' | 'right' };

export interface Route {
  /** 最後まで進んだら最初から繰り返す（そうでなければ1回だけ） */
  loop: boolean;
  /** 1マス動くのにかかる時間（ミリ秒） */
  speed: number;
  steps: RouteStep[];
}

/** 移動ルートの進み具合（セーブする） */
export interface RouteProgress {
  /** 次に行う歩の番号 */
  step: number;
  /** 今の「動く」歩で、もう動いたマスの数 */
  moved: number;
  /** 1回だけのルートを終えた */
  done?: boolean;
}

export const DEFAULT_SPEED = 400;

/** 操作キャラクターが1マス進む動きの時間（秒） */
export const STEP_HOP = 0.15;
/**
 * 1マス speed ミリ秒で歩くときの、跳ねて進む動きの時間（秒）。
 * 操作キャラクターと同じく、跳ねて隣のマスへ進み、残りの時間は立ち止まる（遅いほど少しゆったり跳ねる）
 */
export function walkHop(speed: number): number {
  return Math.min(speed / 1000, Math.max(STEP_HOP, (speed / 1000) * 0.45));
}
export const SPEED_PRESETS: [number, string][] = [[800, 'ゆっくり'], [400, 'ふつう'], [250, '速い'], [150, 'とても速い']];

export const DIR_GLYPH: Record<string, string> = {
  '-1,-1': '↖', '0,-1': '↑', '1,-1': '↗', '-1,0': '←', '1,0': '→', '-1,1': '↙', '0,1': '↓', '1,1': '↘',
};

export function stepSummary(s: RouteStep): string {
  switch (s.type) {
    case 'move': return `${DIR_GLYPH[`${s.dx},${s.dy}`] ?? '?'} ${s.n}マス`;
    case 'wait': return `待つ ${s.ms}ms`;
    case 'face': return `${s.facing === 'left' ? '左' : '右'}を向く`;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const clampInt = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);

/** 移動ルートを読む（形がおかしい歩は飛ばす）。歩が無ければ undefined */
export function parseRoute(v: unknown): Route | undefined {
  if (!isObj(v) || !Array.isArray(v.steps)) return undefined;
  const steps: RouteStep[] = [];
  for (const s of v.steps as unknown[]) {
    if (!isObj(s)) continue;
    if (s.type === 'move') {
      const dx = clampInt(s.dx, 0, -1, 1), dy = clampInt(s.dy, 0, -1, 1);
      if (dx === 0 && dy === 0) continue;
      steps.push({ type: 'move', dx, dy, n: clampInt(s.n, 1, 1, 99) });
    } else if (s.type === 'wait') steps.push({ type: 'wait', ms: clampInt(s.ms, 1000, 0, 600000) });
    else if (s.type === 'face') steps.push({ type: 'face', facing: s.facing === 'left' ? 'left' : 'right' });
  }
  if (!steps.length) return undefined;
  return { loop: v.loop !== false, speed: clampInt(v.speed, DEFAULT_SPEED, 50, 10000), steps };
}

/**
 * 障害物を考えずにルートをたどった道筋（区域の全体の座標。最初の位置を含む）。
 * 盤面の無い所へ出る歩は飛ばし、その数を skipped に数える。1周したときに元の位置へ戻るかも返す
 */
export interface Locator {
  toWorld(board: string, x: number, y: number): WorldPos | null;
  locate(w: WorldPos): { board: string; x: number; y: number } | null;
}

export function routePath(area: Locator, o: StoryObject, r: Route): { path: WorldPos[]; skipped: number; returns: boolean } {
  const start = area.toWorld(o.board, o.x, o.y);
  if (!start) return { path: [], skipped: 0, returns: true };
  let cur = start, skipped = 0;
  const path = [start];
  for (const s of r.steps) {
    if (s.type !== 'move') continue;
    for (let i = 0; i < s.n; i++) {
      const next = { wx: cur.wx + s.dx, wy: cur.wy + s.dy };
      if (!area.locate(next)) { skipped++; continue; }
      cur = next;
      path.push(cur);
    }
  }
  return { path, skipped, returns: cur.wx === start.wx && cur.wy === start.wy };
}

export interface RouteHooks {
  rt: StoryRuntime;
  area(): FieldArea;
  player(): FieldState;
  /** 動き始めた（描画に動く様子を付ける。hop 秒で跳ねて進む） */
  moved(o: StoryObject, from: { board: string; x: number; y: number }, hop: number): void;
  /** イベントが歩かせている途中（その間は移動ルートを進めない） */
  busy(o: StoryObject): boolean;
}

/** 今いる区域のオブジェクトの移動ルートを進める */
export class RouteRunner {
  /** オブジェクト → 次の歩を行える時刻（秒） */
  private next = new Map<string, number>();
  private areaId = '';

  constructor(private readonly h: RouteHooks) {}

  /** 区域を移った・始め直した：待ち時間を忘れる（進み具合は残る） */
  reset() {
    this.next.clear();
  }

  /** 毎フレーム呼ぶ。frozen の間は新しい歩を始めない */
  update(now: number, frozen: boolean) {
    const area = this.h.area();
    if (area.id !== this.areaId) {
      this.areaId = area.id;
      this.next.clear();
    }
    if (frozen) {
      // 止まっている間の時間は、待ち時間に数えない
      for (const [k, t] of this.next) this.next.set(k, Math.max(t, now));
      return;
    }
    for (const o of area.objects) {
      if (!o.route) continue;
      const rt = this.h.rt;
      if (!rt.present(o) || this.h.busy(o)) continue;
      const t = this.next.get(o.id);
      if (t !== undefined && now < t) continue;
      this.advance(o, o.route, area, now);
    }
  }

  private advance(o: StoryObject, r: Route, area: FieldArea, now: number) {
    const rt = this.h.rt;
    const pr = rt.routeProgress(o.id);
    if (pr.done) return;
    // 一度に進める歩の数の上限（待ち時間0の歩ばかりのルートでも止まらないように）
    for (let guard = 0; guard < r.steps.length + 1; guard++) {
      if (pr.step >= r.steps.length) {
        if (!r.loop) { pr.done = true; return; }
        pr.step = 0;
        pr.moved = 0;
      }
      const s = r.steps[pr.step];
      if (s.type === 'face') {
        rt.setObject(o.id, { facing: s.facing }, true);
        pr.step++;
        continue;
      }
      if (s.type === 'wait') {
        pr.step++;
        if (s.ms > 0) { this.next.set(o.id, now + s.ms / 1000); return; }
        continue;
      }
      if (pr.moved >= s.n) { pr.step++; pr.moved = 0; continue; }
      const p = rt.pos(o);
      const from = area.toWorld(p.board, p.x, p.y);
      const to = from && { wx: from.wx + s.dx, wy: from.wy + s.dy };
      const l = to ? area.locate(to) : null;
      if (!l) {
        // 盤面の無い所へは動けない：その1マスは飛ばす
        pr.moved++;
        continue;
      }
      if (this.blocked(o, area, l.board, l.x, l.y)) {
        // ふさがっていれば空くまで待つ
        this.next.set(o.id, now + 0.1);
        return;
      }
      const patch: { board: string; x: number; y: number; facing?: 'left' | 'right' } = { board: l.board, x: l.x, y: l.y };
      if (s.dx !== 0) patch.facing = s.dx < 0 ? 'left' : 'right';
      rt.setObject(o.id, patch, true);
      pr.moved++;
      this.h.moved(o, p, walkHop(r.speed));
      this.next.set(o.id, now + r.speed / 1000);
      return;
    }
  }

  /** そのマスへ動けないか（ぶつかるオブジェクトは、プレイヤーと他のぶつかるオブジェクトのいるマスへは動けない） */
  private blocked(o: StoryObject, area: FieldArea, board: string, x: number, y: number): boolean {
    if (!isSolid(o)) return false;
    const pl = this.h.player();
    if (pl.area === area.id && pl.board === board && pl.x === x && pl.y === y) return true;
    return area.objectsAt(board, x, y, this.h.rt).some((q) => q !== o && isSolid(q));
  }
}
