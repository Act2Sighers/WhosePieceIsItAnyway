// ストーリーモードの進行中の状態：フラグ・クリアしたステージ・起きたイベント・訪れた場所・イベントで変わったオブジェクト。
// 条件（src/story/eventTypes.ts の Cond）の判定と、オブジェクトが今あるか・どこにあるかを答える。
import type { StoryObject } from './data';
import type { Cond } from './eventTypes';
import type { FieldState } from './field';
import type { RouteProgress } from './routes';
import type { RosterPiece, RunState } from './run/run';

/** 購入した回数（駒は駒種ごと、アビリティは id ごと） */
export interface Bought {
  pieces: Record<string, number>;
  abilities: Record<string, number>;
}
import { unlockedStages, type StageId } from './stages';

/** イベントで変わったオブジェクトの状態（変えたところだけ） */
export interface ObjState {
  /** 取り除かれた */
  gone?: boolean;
  /** 置かれた（最初は置かないオブジェクトでも出る） */
  shown?: boolean;
  board?: string;
  x?: number;
  y?: number;
  /** 向き（画像のオブジェクト。移動ルートで変わる） */
  facing?: 'left' | 'right';
}

/** ストーリーモードの進行（セーブする中身） */
export interface StoryProgress {
  field: FieldState;
  /** クリアしたステージ */
  cleared: StageId[];
  /** ON のフラグ */
  flags: string[];
  /** 起きた「1回だけ」のイベント */
  done: string[];
  /** 訪れた区域（'区域'）・盤面（'区域/盤面'） */
  visited: string[];
  /** イベント・移動ルートで変わったオブジェクト（「この先ずっと」のもの） */
  objects: Record<string, ObjState>;
  /** 移動ルートの進み具合 */
  routes: Record<string, RouteProgress>;
  /** 常駐駒（ステージに連れていける駒）。まだ最初の駒を選んでいなければ undefined */
  roster?: RosterPiece[];
  /** 手持ちのアビリティ（付けていないもの）の数 */
  abilities?: Record<string, number>;
  /** 購入した回数（値段の上がり方と、同じ駒種を購入できる数に使う。クリア報酬は数えない） */
  bought?: Bought;
  /** プライズ（PZ）：ステージのクリアで得て、拠点で使う */
  pz: number;
  /** 中断した連戦（戦いの間でセーブしたとき） */
  run?: RunState;
  /** 操作キャラクターの見た目（unique 画像の名前。無ければ既定の見た目） */
  look?: string;
}

const sortedRecord = (r: Record<string, number>) => Object.fromEntries(Object.entries(r).filter(([, v]) => v > 0).sort((a, b) => (a[0] < b[0] ? -1 : 1)));

export function newProgress(field: FieldState, cleared: StageId[] = [], flags: string[] = []): StoryProgress {
  return { field: { ...field }, cleared: [...cleared], flags: [...flags], done: [], visited: [], objects: {}, routes: {}, pz: 0 };
}

export function cloneProgress(p: StoryProgress): StoryProgress {
  return JSON.parse(JSON.stringify(p)) as StoryProgress;
}

/** オブジェクトが今あるか・どこにあるかを答えるもの（World が使う） */
export interface ObjectView {
  present(o: StoryObject): boolean;
  pos(o: StoryObject): { board: string; x: number; y: number };
  facing(o: StoryObject): 'left' | 'right';
}

export class StoryRuntime implements ObjectView {
  readonly cleared: Set<StageId>;
  unlocked: Set<StageId>;
  readonly flags: Set<string>;
  readonly done: Set<string>;
  readonly visited: Set<string>;
  private readonly saved: Map<string, ObjState>;
  private readonly routes: Map<string, RouteProgress>;
  /** 区域を出たら元に戻る変化 */
  private readonly temp = new Map<string, ObjState>();
  roster: RosterPiece[] | undefined;
  /** 手持ちのアビリティ（付けていないもの）の数 */
  abilities: Record<string, number>;
  bought: Bought;
  pz: number;
  /** 連戦の途中（戦いの間にいる間だけ。戦闘中は直前の戦いの間の状態のまま） */
  run: RunState | undefined;
  /** 操作キャラクターの見た目（unique 画像の名前。無ければ既定の見た目） */
  look: string | undefined;

  constructor(p: StoryProgress) {
    this.cleared = new Set(p.cleared);
    this.unlocked = unlockedStages(this.cleared);
    this.flags = new Set(p.flags);
    this.done = new Set(p.done);
    this.visited = new Set(p.visited);
    this.saved = new Map(Object.entries(p.objects).map(([k, v]) => [k, { ...v }]));
    this.routes = new Map(Object.entries(p.routes ?? {}).map(([k, v]) => [k, { ...v }]));
    this.roster = p.roster ? structuredClone(p.roster) : undefined;
    this.abilities = { ...(p.abilities ?? {}) };
    this.bought = { pieces: { ...(p.bought?.pieces ?? {}) }, abilities: { ...(p.bought?.abilities ?? {}) } };
    this.pz = p.pz ?? 0;
    this.run = p.run ? structuredClone(p.run) : undefined;
    this.look = p.look;
  }

  /** セーブする形にする */
  toProgress(field: FieldState): StoryProgress {
    return {
      field: { ...field }, cleared: [...this.cleared], flags: [...this.flags].sort(), done: [...this.done].sort(), visited: [...this.visited].sort(),
      objects: Object.fromEntries([...this.saved.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => [k, { ...v }])),
      routes: Object.fromEntries([...this.routes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => [k, { ...v }])),
      ...(this.roster ? { roster: structuredClone(this.roster) } : {}),
      ...(Object.keys(this.abilities).length ? { abilities: sortedRecord(this.abilities) } : {}),
      ...(Object.keys(this.bought.pieces).length || Object.keys(this.bought.abilities).length
        ? { bought: { pieces: sortedRecord(this.bought.pieces), abilities: sortedRecord(this.bought.abilities) } } : {}),
      pz: this.pz,
      ...(this.run ? { run: structuredClone(this.run) } : {}),
      ...(this.look ? { look: this.look } : {}),
    };
  }

  clear(stage: StageId) {
    this.cleared.add(stage);
    this.unlocked = unlockedStages(this.cleared);
  }

  /** 条件をすべて満たすか */
  condsOk(conds: readonly Cond[] | undefined): boolean {
    if (!conds) return true;
    return conds.every((c) => {
      if (c.type === 'flag') return this.flags.has(c.flag) === c.on;
      switch (c.is) {
        case 'cleared': return this.cleared.has(c.stage);
        case 'notCleared': return !this.cleared.has(c.stage);
        case 'unlocked': return this.unlocked.has(c.stage);
        case 'locked': return !this.unlocked.has(c.stage);
      }
    });
  }

  private state(o: StoryObject): ObjState | undefined {
    const t = this.temp.get(o.id), s = this.saved.get(o.id);
    return t || s ? { ...s, ...t } : undefined;
  }

  present(o: StoryObject): boolean {
    const st = this.state(o);
    const placed = st?.gone ? false : st?.shown ? true : !o.hidden;
    return placed && this.condsOk(o.appear);
  }

  pos(o: StoryObject): { board: string; x: number; y: number } {
    const st = this.state(o);
    return { board: st?.board ?? o.board, x: st?.x ?? o.x, y: st?.y ?? o.y };
  }

  facing(o: StoryObject): 'left' | 'right' {
    return this.state(o)?.facing ?? o.facing ?? 'right';
  }

  /** 移動ルートの進み具合（無ければ作る。書き換えるとそのまま残る） */
  routeProgress(id: string): RouteProgress {
    let p = this.routes.get(id);
    if (!p) {
      p = { step: 0, moved: 0 };
      this.routes.set(id, p);
    }
    return p;
  }

  /** イベントでオブジェクトを変える（keep ならセーブに残る。そうでなければ区域を出ると元に戻る） */
  setObject(id: string, patch: ObjState, keep: boolean) {
    const m = keep ? this.saved : this.temp;
    const cur = { ...m.get(id), ...patch };
    if (patch.gone) delete cur.shown;
    if (patch.shown) delete cur.gone;
    m.set(id, cur);
    if (keep) {
      // 一時的な変化の同じ項目は上書きされる
      const t = this.temp.get(id);
      if (t) {
        for (const k of Object.keys(patch) as (keyof ObjState)[]) delete t[k];
        if (patch.gone || patch.shown) { delete t.gone; delete t.shown; }
      }
    }
  }

  /** 区域を出た：一時的な変化を戻す */
  clearTemp() {
    this.temp.clear();
  }
}
