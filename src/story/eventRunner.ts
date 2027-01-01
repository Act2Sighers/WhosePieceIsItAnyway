// イベントの実行：処理を順に進め、テキストボックス・立ち絵・黒帯の状態（EventStage）を動かす。
// 描画は src/ui/eventView.ts。時刻は秒（performance.now() / 1000）。
import type { Facing, StoryObject } from './data';
import { PLAYER_TARGET, type Character, type Command, type MoveEase, type StoryEvent, type WalkStep } from './eventTypes';
import { FIELD_N, type FieldArea, type FieldState, type World, type WorldPos } from './field';
import { walkHop } from './routes';
import type { StoryRuntime } from './runtime';
import { parseText, type TextLayout, type TextToken } from './text';

const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export function easeBy(e: MoveEase, t: number): number {
  return e === 'smooth' ? easeInOut(clamp01(t)) : e === 'linear' ? clamp01(t) : 1;
}

export interface Tween { from: number; to: number; start: number; dur: number; ease: MoveEase }
export const still = (v: number, now = 0): Tween => ({ from: v, to: v, start: now, dur: 0, ease: 'linear' });
export function tweenValue(t: Tween, now: number): number {
  if (t.dur <= 0 || t.ease === 'instant') return now >= t.start ? t.to : t.from;
  return t.from + (t.to - t.from) * easeBy(t.ease, (now - t.start) / t.dur);
}
function retarget(t: Tween, to: number, now: number, dur: number, ease: MoveEase): Tween {
  return { from: tweenValue(t, now), to, start: now, dur: ease === 'instant' ? 0 : dur, ease };
}

/** 黒帯が出る・消える時間 */
export const BARS_T = 0.3;
/** 発言者が跳ねる時間 */
export const BOUNCE_T = 0.3;
/** 暗くなる・明るくなる時間 */
const DIM_T = 0.2;
/** 差分を差し替えるときの重ね合わせの時間 */
export const SWAP_T = 0.15;
/** 立ち絵が裏返る時間 */
const FLIP_T = 0.28;
/** イベントの終わりに立ち絵が消える時間 */
const END_FADE_T = 0.25;
/** 暗いままイベントが終わったときに、明るくなる時間 */
const END_LIGHT_T = 0.5;
/** イベントが終わって、カメラが操作キャラクターへ戻る時間（ミリ秒） */
const END_CAMERA_MS = 400;
/** 「歩き去る」で歩く最大のマス数 */
const LEAVE_MAX = 60;

/** 立ち絵1枚の状態 */
export interface Portrait {
  character: string;
  name: string;
  image: string;
  /** 差分を差し替える前の画像（重ね合わせで消える途中） */
  prev: { image: string; start: number } | null;
  /** 位置（0〜4。途中は小数） */
  x: Tween;
  /** 左右の向き（1 そのまま、-1 反転。途中は裏返る途中） */
  sx: Tween;
  alpha: Tween;
  dim: Tween;
  z: number;
  /** 出た順（z が同じなら後のものが手前） */
  order: number;
  bounce: number;
  /** 退場して消える時刻（それまでは描く） */
  removeAt: number | null;
}

/** テキストボックスに出しているテキスト */
export interface ShownText {
  speaker: string;
  layout: TextLayout;
  start: number;
  /** 押されて全部出した */
  skipped: boolean;
}

/** イベント中の画面の状態 */
export class EventStage {
  bars = still(0);
  box = false;
  text: ShownText | null = null;
  portraits = new Map<string, Portrait>();
  bounce = true;
  dim = true;
  /** 画面（フィールド）の暗さ（0 明るい〜1 真っ暗）。立ち絵とテキストボックスはこの上に出る */
  dark = still(0);
  private orderSeq = 0;
  nextOrder(): number { return ++this.orderSeq; }

  /** テキストを出し終えたか */
  textDone(now: number): boolean {
    const t = this.text;
    return !t || t.skipped || (now - t.start) * 1000 >= t.layout.total;
  }
}

/** オブジェクトの見た目の動き（フィールドの描画へ伝える） */
export type ObjectFx =
  | { type: 'appear'; dur: number }
  | { type: 'vanish'; dur: number }
  | { type: 'move'; from: { board: string; x: number; y: number }; dur: number; ease: MoveEase; walk?: boolean }
  /** 歩き去る：from（区域の全体の座標）から (dx, dy) へ n マス、1マス step 秒ずつ、跳ねる動きは hop 秒（dur は全体の時間） */
  | { type: 'leave'; from: WorldPos; dx: number; dy: number; n: number; step: number; hop: number; dur: number };

export interface RunnerHooks {
  world: World;
  rt: StoryRuntime;
  /** プレイヤーが今いる区域 */
  area(): FieldArea;
  layout(tokens: TextToken[]): TextLayout;
  objectFx(id: string, fx: ObjectFx): void;
  /** 店を開く（閉じたら done を呼ぶ。開けなければすぐ呼ぶ） */
  openShop(shop: string, done: () => void): void;
  /** 付け外しの窓口を開く（閉じたら done を呼ぶ） */
  openAttach(done: () => void): void;
  /** 操作キャラクターの見た目を選ぶ画面を開く（閉じたら done を呼ぶ） */
  openLook(done: () => void): void;
  /** 操作キャラクターの今の位置 */
  player(): FieldState;
  /** 操作キャラクターを隣のマスへ歩かせる（hop 秒で跳ねて進む。出入口は働かない） */
  playerStep(to: { board: string; x: number; y: number }, facing: Facing, hop: number): void;
  /** 操作キャラクターの向きを変える（くるっと回る） */
  playerFace(facing: Facing): void;
  /** カメラを盤面へ動かす（null なら操作キャラクターへ戻す） */
  camera(board: string | null, ms: number, ease: MoveEase): void;
}

/** 進んでいる「歩かせる」 */
interface Walk {
  target: string;
  steps: WalkStep[];
  speed: number;
  keep: boolean;
  /** 次に行う歩の番号・今の「動く」歩でもう動いたマスの数 */
  i: number;
  moved: number;
  /** 次の歩を行える時刻 */
  next: number;
  /** 歩き去っている途中（next になったら取り除く） */
  leaving: boolean;
  done: boolean;
}

type Wait = { until: number } | { text: true } | { closed: () => boolean };

export class EventRunner {
  readonly stage = new EventStage();
  private queue: { ev: StoryEvent; obj: StoryObject }[] = [];
  private gen: Generator<Wait, void, void> | null = null;
  private waiting: Wait | null = null;
  private advance = false;
  private current: StoryEvent | null = null;
  private readonly chars: Map<string, Character>;
  private now = 0;
  private walks: Walk[] = [];
  /** イベントがカメラを動かしている盤面（null なら操作キャラクターを追う） */
  private camBoard: string | null = null;

  constructor(private readonly h: RunnerHooks) {
    this.chars = new Map(h.world.data.characters.map((c) => [c.id, c]));
  }

  /** イベントを実行中か（待っているものも含む） */
  get busy(): boolean { return !!this.gen || this.queue.length > 0; }
  /** 実行中のイベント */
  get running(): StoryEvent | null { return this.current; }
  /** そのオブジェクトを「歩かせる」で歩かせている途中か */
  isWalking(id: string): boolean { return this.walks.some((w) => !w.done && w.target === id); }
  isQueued(ev: StoryEvent): boolean { return this.current === ev || this.queue.some((q) => q.ev === ev); }

  enqueue(ev: StoryEvent, obj: StoryObject) {
    if (this.isQueued(ev)) return;
    this.queue.push({ ev, obj });
  }

  /** 画面が押された：テキストを出している途中なら全部出し、出し終えていれば次へ */
  tap(now: number) {
    const s = this.stage;
    if (!this.gen || !s.text || !s.box) return;
    if (!s.textDone(now)) s.text.skipped = true;
    else if (this.waiting && 'text' in this.waiting) this.advance = true;
  }

  /** 毎フレーム呼ぶ。イベントが終わったら true */
  update(now: number): boolean {
    this.now = now;
    let finished = false;
    for (const w of this.walks) this.stepWalk(w, now);
    this.walks = this.walks.filter((w) => !w.done);
    for (let guard = 0; guard < 1000; guard++) {
      if (!this.gen) {
        const next = this.queue.shift();
        if (!next) break;
        this.begin(next.ev, now);
      }
      const w = this.waiting;
      if (w) {
        if ('until' in w && now < w.until) break;
        if ('closed' in w && !w.closed()) break;
        if ('text' in w) {
          if (!this.advance) break;
          this.advance = false;
        }
        this.waiting = null;
      }
      const r = this.gen!.next();
      if (r.done) {
        this.end(now);
        finished = true;
        continue;
      }
      this.waiting = r.value;
    }
    // 消え終えた立ち絵を片付ける
    for (const [k, p] of this.stage.portraits) if (p.removeAt !== null && now >= p.removeAt) this.stage.portraits.delete(k);
    return finished;
  }

  private begin(ev: StoryEvent, now: number) {
    const s = this.stage;
    this.current = ev;
    s.bars = retarget(s.bars, 1, now, BARS_T, 'linear');
    s.bounce = ev.bounce;
    s.dim = ev.dim;
    s.box = false;
    s.text = null;
    this.advance = false;
    this.waiting = null;
    if (ev.once || ev.trigger.type === 'visit' || ev.trigger.type === 'auto' || (ev.trigger.type === 'enter' && !ev.trigger.repeat)) this.h.rt.done.add(ev.id);
    this.gen = this.runEvent(ev.commands);
  }

  private end(now: number) {
    const s = this.stage;
    this.gen = null;
    this.current = null;
    this.waiting = null;
    s.box = false;
    s.text = null;
    // イベントが終わると立ち絵はすべて消える
    for (const p of s.portraits.values()) {
      if (p.removeAt !== null) continue;
      p.alpha = retarget(p.alpha, 0, now, END_FADE_T, 'linear');
      p.removeAt = now + END_FADE_T;
    }
    if (!this.queue.length) {
      s.bars = retarget(s.bars, 0, now, BARS_T, 'linear');
      // 暗いまま・カメラを動かしたまま終わったら、元に戻す（続けて起きるイベントがあればそのまま）
      if (s.dark.to > 0) s.dark = retarget(s.dark, 0, now, END_LIGHT_T, 'linear');
      if (this.camBoard !== null) {
        this.camBoard = null;
        this.h.camera(null, END_CAMERA_MS, 'smooth');
      }
    }
  }

  /** イベントの処理を順に行い、最後に歩いているものが止まるのを待つ */
  private *runEvent(list: Command[]): Generator<Wait, void, void> {
    yield* this.runList(list);
    if (this.walks.some((w) => !w.done)) yield { closed: () => this.walks.every((w) => w.done) };
  }

  /** 「歩かせる」「向きを変える」の対象（操作キャラクターなら 'player'。オブジェクトが無ければ null） */
  private targetOf(id: string): 'player' | { obj: StoryObject; area: FieldArea } | null {
    if (id === PLAYER_TARGET) return 'player';
    return this.h.world.object(id);
  }

  /** 歩かせるものの今の向き */
  private facingOf(t: 'player' | { obj: StoryObject }): Facing {
    return t === 'player' ? this.h.player().facing : this.h.rt.facing(t.obj);
  }

  /** 「歩き去る」で、カメラに映る範囲の外へ出るまでのマス数（もう外にいれば 0） */
  private leaveCells(from: WorldPos, dx: number, dy: number): number {
    const area = this.h.area();
    const bp = area.boardPos(this.camBoard ?? this.h.player().board);
    if (!bp) return 0;
    const x0 = bp[0] * FIELD_N, y0 = bp[1] * FIELD_N, x1 = x0 + FIELD_N - 1, y1 = y0 + FIELD_N - 1;
    // 動かない向きの座標が映る範囲の外なら、もう見えていない
    if ((dx === 0 && (from.wx < x0 || from.wx > x1)) || (dy === 0 && (from.wy < y0 || from.wy > y1))) return 0;
    const ex = dx > 0 ? x1 + 1 - from.wx : dx < 0 ? from.wx - (x0 - 1) : Infinity;
    const ey = dy > 0 ? y1 + 1 - from.wy : dy < 0 ? from.wy - (y0 - 1) : Infinity;
    return Math.max(0, Math.min(LEAVE_MAX, ex, ey));
  }

  /** 歩かせるものを、時刻 now までの分だけ進める。instant なら時間を考えず最後まで */
  private stepWalk(w: Walk, now: number, instant = false) {
    if (w.done) return;
    const t = this.targetOf(w.target);
    if (!t) { w.done = true; return; }
    const rt = this.h.rt;
    for (let guard = 0; guard < 10000; guard++) {
      if (!instant && now < w.next) return;
      if (w.leaving) {
        w.leaving = false;
        if (t !== 'player') rt.setObject(t.obj.id, { gone: true }, w.keep);
      }
      if (w.i >= w.steps.length) { w.done = true; return; }
      const s = w.steps[w.i];
      if (s.type === 'face') {
        if (t === 'player') this.h.playerFace(s.facing);
        else rt.setObject(t.obj.id, { facing: s.facing }, w.keep);
        w.i++;
        continue;
      }
      if (s.type === 'wait') {
        w.i++;
        w.next += s.ms / 1000;
        continue;
      }
      // 動く・歩き去る：今の位置
      const area = t === 'player' ? this.h.area() : t.area;
      const p = t === 'player' ? this.h.player() : rt.pos(t.obj);
      const from = area.toWorld(p.board, p.x, p.y);
      if (!from) { w.done = true; return; }
      const facing: Facing = s.dx < 0 ? 'left' : s.dx > 0 ? 'right' : this.facingOf(t);
      const hop = walkHop(w.speed);
      if (s.type === 'leave') {
        w.i = w.steps.length;
        if (t === 'player') continue;
        const here = area.id === this.h.area().id && rt.present(t.obj);
        const n = here && !instant ? this.leaveCells(from, s.dx, s.dy) : 0;
        if (s.dx !== 0) rt.setObject(t.obj.id, { facing }, w.keep);
        if (n > 0) this.h.objectFx(t.obj.id, { type: 'leave', from, dx: s.dx, dy: s.dy, n, step: w.speed / 1000, hop, dur: (n * w.speed) / 1000 });
        w.leaving = true;
        w.next += (n * w.speed) / 1000;
        continue;
      }
      if (w.moved >= s.n) { w.i++; w.moved = 0; continue; }
      w.moved++;
      const l = area.locate({ wx: from.wx + s.dx, wy: from.wy + s.dy });
      // 盤面の無い所へは動けない：その1マスは飛ばす
      if (!l) continue;
      const to = { board: l.board, x: l.x, y: l.y };
      if (t === 'player') this.h.playerStep(to, facing, instant ? 0 : hop);
      else {
        const shown = area.id === this.h.area().id && rt.present(t.obj);
        rt.setObject(t.obj.id, { ...to, facing }, w.keep);
        if (shown && !instant) this.h.objectFx(t.obj.id, { type: 'move', from: p, dur: hop, ease: 'linear', walk: true });
      }
      w.next += w.speed / 1000;
    }
  }

  private *runList(list: Command[]): Generator<Wait, void, void> {
    for (const c of list) yield* this.run(c);
  }

  private *run(c: Command): Generator<Wait, void, void> {
    const s = this.stage, rt = this.h.rt;
    const now = () => this.now;
    switch (c.type) {
      case 'text': {
        s.box = true;
        s.text = { speaker: c.speaker.trim(), layout: this.h.layout(parseText(c.text)), start: now(), skipped: false };
        const sp = this.speakerPortrait();
        if (sp && s.bounce) sp.bounce = now();
        this.updateDim();
        yield { text: true };
        return;
      }
      case 'textClose':
        s.box = false;
        s.text = null;
        this.updateDim();
        return;
      case 'show': {
        const ch = this.chars.get(c.character);
        if (!ch || !ch.variants.length) return;
        const v = ch.variants.find((x) => x.id === c.variant) ?? ch.variants[0];
        const t = now(), dur = c.time / 1000;
        const old = s.portraits.get(ch.id);
        const p: Portrait = {
          character: ch.id, name: ch.name, image: v.image, prev: null,
          x: still(c.pos, t), sx: still(c.flip ? -1 : 1, t),
          alpha: dur > 0 ? { from: old && old.removeAt === null ? tweenValue(old.alpha, t) : 0, to: 1, start: t, dur, ease: 'linear' } : still(1, t),
          dim: still(0, t), z: c.z, order: s.nextOrder(), bounce: -1, removeAt: null,
        };
        s.portraits.set(ch.id, p);
        this.updateDim();
        if (c.wait && dur > 0) yield { until: t + dur };
        return;
      }
      case 'change': {
        const p = s.portraits.get(c.character);
        if (!p || p.removeAt !== null) return;
        const t = now(), dur = c.ease === 'instant' ? 0 : c.time / 1000;
        let wait = 0;
        if (c.variant !== null) {
          const v = this.chars.get(p.character)?.variants.find((x) => x.id === c.variant);
          if (v && v.image !== p.image) {
            p.prev = { image: p.image, start: t };
            p.image = v.image;
            wait = Math.max(wait, SWAP_T);
          }
        }
        if (c.pos !== null) {
          p.x = retarget(p.x, c.pos, t, dur, c.ease);
          wait = Math.max(wait, dur);
        }
        if (c.z !== null) p.z = c.z;
        if (c.flip !== 'keep') {
          const cur = p.sx.to;
          const to = c.flip === 'toggle' ? -cur : c.flip === 'mirrored' ? -1 : 1;
          if (to !== cur) {
            p.sx = retarget(p.sx, to, t, FLIP_T, 'smooth');
            wait = Math.max(wait, FLIP_T);
          }
        }
        if (c.wait && wait > 0) yield { until: t + wait };
        return;
      }
      case 'hide': {
        const t = now(), dur = c.time / 1000;
        for (const p of s.portraits.values()) {
          if (c.character && p.character !== c.character) continue;
          if (p.removeAt !== null) continue;
          p.alpha = retarget(p.alpha, 0, t, dur, 'linear');
          p.removeAt = t + dur;
        }
        this.updateDim();
        if (c.wait && dur > 0) yield { until: t + dur };
        return;
      }
      case 'fx':
        if (c.bounce !== 'keep') s.bounce = c.bounce === 'on';
        if (c.dim !== 'keep') s.dim = c.dim === 'on';
        this.updateDim();
        return;
      case 'place': case 'move': case 'remove': {
        const found = this.h.world.object(c.target);
        if (!found) return;
        const { obj, area } = found;
        const t = now(), dur = c.type === 'move' && c.ease === 'instant' ? 0 : c.time / 1000;
        const here = area.id === this.h.area().id;
        if (c.type === 'place') {
          if (!area.hasBoard(c.board)) return;
          if (here && !rt.present(obj)) this.h.objectFx(obj.id, { type: 'appear', dur });
          rt.setObject(obj.id, { shown: true, board: c.board, x: c.x, y: c.y }, c.keep);
        } else if (c.type === 'move') {
          if (!area.hasBoard(c.board)) return;
          if (here && rt.present(obj)) this.h.objectFx(obj.id, { type: 'move', from: rt.pos(obj), dur, ease: c.ease });
          rt.setObject(obj.id, { board: c.board, x: c.x, y: c.y }, c.keep);
        } else {
          if (here && rt.present(obj)) this.h.objectFx(obj.id, { type: 'vanish', dur });
          rt.setObject(obj.id, { gone: true }, c.keep);
        }
        if (c.wait && here && dur > 0) yield { until: t + dur };
        return;
      }
      case 'walk': {
        const t = this.targetOf(c.target);
        if (!t || !c.steps.length) return;
        // 同じものが歩いている途中なら、それは止める
        for (const w of this.walks) if (w.target === c.target) w.done = true;
        this.walks = this.walks.filter((w) => !w.done);
        const w: Walk = { target: c.target, steps: c.steps, speed: c.speed, keep: c.keep, i: 0, moved: 0, next: now(), leaving: false, done: false };
        // 別の区域のオブジェクトは、見えないので一度に最後まで動かす
        const instant = t !== 'player' && t.area.id !== this.h.area().id;
        this.stepWalk(w, now(), instant);
        if (w.done) return;
        this.walks.push(w);
        if (c.wait) yield { closed: () => w.done };
        return;
      }
      case 'face': {
        const t = this.targetOf(c.target);
        if (!t) return;
        const cur = this.facingOf(t);
        const to: Facing = c.facing === 'toggle' ? (cur === 'left' ? 'right' : 'left') : c.facing;
        if (to === cur) return;
        if (t === 'player') this.h.playerFace(to);
        else rt.setObject(t.obj.id, { facing: to }, c.keep);
        if (c.wait && (t === 'player' || (t.area.id === this.h.area().id && rt.present(t.obj)))) yield { until: now() + FLIP_T };
        return;
      }
      case 'camera': {
        const board = c.board || null;
        if (board !== null && !this.h.area().hasBoard(board)) return;
        const dur = c.ease === 'instant' ? 0 : c.time;
        this.camBoard = board;
        this.h.camera(board, dur, c.ease);
        if (c.wait && dur > 0) yield { until: now() + dur / 1000 };
        return;
      }
      case 'screen': {
        const t = now(), dur = c.time / 1000;
        s.dark = retarget(s.dark, c.dark ? 1 : 0, t, dur, 'linear');
        if (c.wait && dur > 0) yield { until: t + dur };
        return;
      }
      case 'wait':
        if (c.ms > 0) yield { until: now() + c.ms / 1000 };
        return;
      case 'flag':
        if (!c.flag) return;
        if (c.on) rt.flags.add(c.flag);
        else rt.flags.delete(c.flag);
        return;
      case 'if':
        yield* this.runList(rt.condsOk(c.conds) ? c.then : c.else);
        return;
      case 'shop': case 'attach': case 'look': {
        // 画面を開いている間はテキストボックスを隠す（閉じたら次のテキストでまた出る）
        s.box = false;
        s.text = null;
        this.updateDim();
        let closed = false;
        if (c.type === 'shop') this.h.openShop(c.shop, () => { closed = true; });
        else if (c.type === 'attach') this.h.openAttach(() => { closed = true; });
        else this.h.openLook(() => { closed = true; });
        if (!closed) yield { closed: () => closed };
        return;
      }
    }
  }

  /** 今の発言者の立ち絵（発言者名がキャラクターの名前か id と同じもの） */
  private speakerPortrait(): Portrait | null {
    const sp = this.stage.text?.speaker;
    if (!sp) return null;
    for (const p of this.stage.portraits.values()) if (p.removeAt === null && (p.name === sp || p.character === sp)) return p;
    return null;
  }

  /**
   * 発言者以外を暗くする：発言者名が無い（地の文）ときは誰も暗くしない。
   * 発言者名があって、その立ち絵が出ていなければ、出ている立ち絵をすべて暗くする
   */
  private updateDim() {
    const s = this.stage, t = this.now;
    const speaker = s.box && s.text?.speaker ? s.text.speaker : '';
    const sp = this.speakerPortrait();
    for (const p of s.portraits.values()) {
      const target = s.dim && speaker && p !== sp ? 1 : 0;
      if (p.dim.to !== target) p.dim = retarget(p.dim, target, t, DIM_T, 'linear');
    }
  }
}
