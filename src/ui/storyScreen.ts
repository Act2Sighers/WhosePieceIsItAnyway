// ストーリーモードの画面（フィールド・移動ボタン・セーブ・確認の窓）。
// ゲームのストーリーモードと、ストーリーエディターのテストプレイで使う（画面の部品はここで組み立てる）。
import { boardGlyph, type StoryObject } from '../story/data';
import { EventRunner } from '../story/eventRunner';
import type { StoryEvent } from '../story/eventTypes';
import type { FieldState, World } from '../story/field';
import { RouteRunner } from '../story/routes';
import { newProgress, StoryRuntime } from '../story/runtime';
import { cloneProgress, hasStorySave, sameProgress, writeStory, type StoryProgress } from '../story/save';
import { addToRoster, STARTER_CHOICES, STARTER_KINDS, starterRoster } from '../story/run/run';
import { stageById, stageTitle, type StageId } from '../story/stages';
import { PIECES, type PieceId } from '../core/pieces';
import { CANVAS_PX, setupCanvas } from './draw';
import { StageScreen, type DialogButton } from './stageScreen';
import { ShopScreen } from './shopScreen';
import { drawEventLayer, layoutEventText } from './eventView';
import { FieldView, PLAYER_LOOK } from './fieldView';

/** 押しっぱなしにしたとき、連続で進み始めるまでの時間（最初の1マスは押した瞬間に進む） */
const HOLD_DELAY = 0.8;
/** 連続で進むときの間隔 */
const HOLD_INTERVAL = 0.2;

/** 移動ボタンの並び（画面の上下左右・斜め。中央は空き） */
const DIRS: ([number, number, string, string] | null)[] = [
  [-1, -1, '↖', '左上'], [0, -1, '↑', '上'], [1, -1, '↗', '右上'],
  [-1, 0, '←', '左'], null, [1, 0, '→', '右'],
  [-1, 1, '↙', '左下'], [0, 1, '↓', '下'], [1, 1, '↘', '右下'],
];


const nowSec = () => performance.now() / 1000;

export interface StoryScreenOptions {
  /** テストプレイ（ストーリーエディターから）：セーブの代わりに「テストプレイを終える」を出す */
  testPlay?: { onExit: () => void };
}

/** 画面の部品（root の中身を作り直す） */
function buildDom(root: HTMLElement, testPlay: boolean) {
  root.innerHTML = `
    <div class="field-wrap"><canvas class="field-canvas"></canvas></div>
    <div class="story-side">
      <!-- 移動ボタンを一番上に置く（区域が変わって小さな地図の大きさが変わっても、ボタンの位置が動かないように） -->
      <div class="panel">
        <h3>移動</h3>
        <div class="dpad"></div>
        <p class="hint">押し続けると、少し待ってから連続で進みます。</p>
      </div>
      <div class="panel">
        <h3>現在地</h3>
        <div class="field-area"></div>
        <div class="field-map"></div>
        <div class="field-where"></div>
      </div>
      <div class="panel story-items">
        <h3>手持ち</h3>
        <div class="story-pz"></div>
        <div class="story-roster"></div>
      </div>
      <div class="panel story-actions">
        <button class="story-save" type="button">${testPlay ? 'テストプレイを終える' : 'セーブ'}</button>
        <span class="story-msg" role="status"></span>
      </div>
    </div>
    <div class="dialog-overlay story-dialog hidden" role="dialog" aria-modal="true">
      <div class="dialog-box">
        <p class="dialog-text"></p>
        <div class="dialog-buttons"></div>
      </div>
    </div>`;
}

export class StoryScreen {
  private field: FieldState;
  /** 進行の状態（フラグ・クリアしたステージ・起きたイベントなど） */
  private rt: StoryRuntime;
  private runner: EventRunner;
  private routes: RouteRunner;
  /** 「範囲に入る」イベントのうち、今その範囲の中にいるもの（入ったときだけ起こすため） */
  private inside = new Set<string>();
  /** 最後にセーブした（または読み込んだ）ときの進行。まだセーブしていなければ null */
  private saved: StoryProgress | null = null;
  private readonly view: FieldView;
  private readonly ctx: CanvasRenderingContext2D;
  private hold: { dx: number; dy: number; pointerId: number; next: number } | null = null;
  private msgTimer = 0;

  /** 小さな地図を作った区域 */
  private mapArea = '';
  /** ステージ（連戦）の画面 */
  private readonly stage: StageScreen;
  /** 店・付け外しの窓口の画面 */
  private readonly shop: ShopScreen;
  /** 確認の窓を Escape で閉じられないようにしているか（選ばないと進めない窓） */
  private modal = false;

  private readonly testPlay: boolean;
  /** 最初の常駐駒を選ぶ窓を、イベントが終わったら出す */
  private starterPending = false;

  constructor(private readonly root: HTMLElement, private readonly world: World, opts: StoryScreenOptions = {}) {
    this.testPlay = !!opts.testPlay;
    buildDom(root, !!opts.testPlay);
    this.field = world.start();
    this.rt = new StoryRuntime(newProgress(this.field));
    this.view = new FieldView(world);
    this.runner = this.newRunner();
    this.routes = this.newRoutes();
    const canvas = this.q<HTMLCanvasElement>('.field-canvas');
    this.ctx = setupCanvas(canvas, CANVAS_PX, CANVAS_PX);
    // イベント中：画面を押すとテキストを進める
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.runner.tap(nowSec());
    });
    this.buildPad();
    this.stage = new StageScreen({
      rt: () => this.rt,
      dialog: (text, buttons) => this.openDialog(text, buttons, true),
      save: () => this.requestSave(),
      leave: (id, cleared) => this.leaveStage(id, cleared),
    });
    root.insertBefore(this.stage.el, this.dialogEl());
    this.shop = new ShopScreen({
      rt: () => this.rt,
      dialog: (text, buttons) => this.openDialog(text, buttons, true),
      changed: () => this.updateItems(),
    });
    root.insertBefore(this.shop.el, this.dialogEl());
    this.q<HTMLButtonElement>('.story-save').addEventListener('click', () => {
      if (opts.testPlay) opts.testPlay.onExit();
      else this.requestSave();
    });
    // 窓の外へ出た・別のタブへ移ったときは、押しっぱなしを止める
    window.addEventListener('blur', () => { this.hold = null; });
    document.addEventListener('visibilitychange', () => { this.hold = null; });
    document.addEventListener('keydown', (e) => {
      if (!this.root.isConnected || this.root.offsetParent === null) return;
      if (e.key === 'Escape' && !this.modal && !this.dialogEl().classList.contains('hidden')) this.closeDialog();
      else if (e.key === 'Escape' && this.shop.isOpen && this.dialogEl().classList.contains('hidden')) this.shop.close();
      else if ((e.key === 'Enter' || e.key === ' ' || e.key === 'z') && this.runner.busy && !this.shop.isOpen && !e.repeat) {
        e.preventDefault();
        this.runner.tap(nowSec());
      }
    });
  }

  private newRunner(): EventRunner {
    return new EventRunner({
      world: this.world,
      rt: this.rt,
      area: () => this.world.area(this.field.area),
      layout: layoutEventText,
      objectFx: (id, fx) => this.view.onObjectFx(id, fx, nowSec()),
      openShop: (id, done) => {
        const def = this.world.data.shops.find((x) => x.id === id);
        if (!def) return done();
        this.hold = null;
        this.shop.openShop(def, done);
      },
      openAttach: (done) => {
        this.hold = null;
        this.shop.openAttach(done);
      },
      openLook: (done) => {
        this.hold = null;
        this.shop.openLook(done);
      },
      player: () => this.field,
      playerStep: (to, facing, hop) => {
        const changedBoard = to.board !== this.field.board;
        Object.assign(this.field, to, { facing });
        this.view.walk(this.field, changedBoard, hop, nowSec());
        if (changedBoard) this.updateMap();
      },
      playerFace: (facing) => {
        this.field.facing = facing;
        this.view.face(facing);
      },
      camera: (board, ms, ease) => this.view.setCamera(board, this.field, ms, ease, nowSec()),
    });
  }

  private newRoutes(): RouteRunner {
    return new RouteRunner({
      rt: this.rt,
      area: () => this.world.area(this.field.area),
      player: () => this.field,
      moved: (o, from, hop) => this.view.onObjectFx(o.id, { type: 'move', from, dur: hop, ease: 'linear', walk: true }, nowSec()),
      busy: (o) => this.runner.isWalking(o.id),
    });
  }

  /** 今の進行（セーブする形） */
  private get progress(): StoryProgress {
    return this.rt.toProgress(this.field);
  }

  private q<T extends HTMLElement>(sel: string): T {
    return this.root.querySelector(sel) as T;
  }

  /** 始める。saved を渡すと、それを最後のセーブとして扱う（「つづきから」） */
  start(progress: StoryProgress, fromSave: boolean) {
    this.setInStage(false);
    this.shop.close();
    this.field = { ...progress.field };
    this.rt = new StoryRuntime(cloneProgress(progress));
    this.runner = this.newRunner();
    this.routes = this.newRoutes();
    this.saved = fromSave ? cloneProgress(progress) : null;
    this.hold = null;
    this.closeDialog();
    this.setMessage('');
    this.view.reset(this.field, nowSec());
    this.updateMap();
    this.updateItems();
    this.inside = this.enterEvents().inside;
    // 中断した連戦があれば、その戦いの間から続ける
    if (this.rt.run) {
      this.setInStage(true);
      this.stage.resume(this.rt.run);
      return;
    }
    this.checkTriggers();
    // 最初の常駐駒を選ぶ窓は、始めに起きるイベント（オープニングなど）が終わってから出す
    this.starterPending = !this.rt.roster;
  }

  /**
   * 最初の常駐駒を選ぶ（仮実装：「はじめから」の直後、始めに起きるイベントが終わったら窓で選ぶ）。
   * テストプレイでは選ばずに、香車を加えた形で始める
   */
  private chooseStarter() {
    if (this.testPlay) {
      this.rt.roster = starterRoster('KY');
      this.updateItems();
      return;
    }
    const base = STARTER_KINDS.map((k) => PIECES[k].name).reduce<string[]>((a, n) => {
      const i = a.findIndex((x) => x.startsWith(n));
      if (i < 0) a.push(n);
      else a[i] = `${n}×${(Number(a[i].split('×')[1]) || 1) + 1}`;
      return a;
    }, []);
    this.openDialog(`最初の仲間を1つ選んでください。\n（${base.join('・')} に加わります）`, STARTER_CHOICES.map((k: PieceId) => ({
      label: PIECES[k].name,
      act: () => {
        this.rt.roster = starterRoster(k);
        this.updateItems();
        this.setMessage(`${PIECES[k].name}が仲間になった`);
      },
    })), true);
  }

  /** ステージの画面を出している間は、フィールドと右の欄を隠す */
  private setInStage(on: boolean) {
    this.root.classList.toggle('in-stage', on);
  }

  /** 手持ち（PZ・常駐駒） */
  private updateItems() {
    this.q<HTMLElement>('.story-pz').textContent = `プライズ：${this.rt.pz} PZ`;
    const roster = this.rt.roster;
    const el = this.q<HTMLElement>('.story-roster');
    if (!roster) {
      el.textContent = '常駐駒：まだいません';
      return;
    }
    const count = new Map<string, number>();
    for (const p of roster) count.set(PIECES[p.kind].name, (count.get(PIECES[p.kind].name) ?? 0) + 1);
    el.textContent = `常駐駒：${[...count].map(([n, c]) => (c > 1 ? `${n}×${c}` : n)).join('・')}`;
  }

  /** セーブしていない進行があるか（戦闘中は常にあるものとして扱う） */
  get unsaved(): boolean {
    return this.stage.inBattle || !this.saved || !sameProgress(this.saved, this.progress);
  }

  /** タイトルへ戻る。セーブしていない進行があれば確認してから leave を呼ぶ */
  requestLeave(leave: () => void) {
    this.hold = null;
    if (!this.unsaved) return leave();
    this.openDialog('セーブしていない進行があります。タイトルへ戻ると、前回のセーブ以降の進行は失われます。', [
      { label: 'タイトルへ戻る', primary: true, act: leave },
      { label: 'やめる' },
    ]);
  }

  /** セーブ。セーブデータが既にあれば、上書きしてよいか確認する（上書きには2回の操作が要る） */
  requestSave() {
    this.hold = null;
    if (this.runner.busy) return this.setMessage('イベントの途中はセーブできません');
    if (!hasStorySave()) return this.save();
    this.openDialog('セーブデータが既にあります。上書きしますか？', [
      { label: '上書きする', primary: true, act: () => this.save() },
      { label: 'やめる' },
    ]);
  }

  private save() {
    const p = this.progress;
    if (writeStory(p)) {
      this.saved = p;
      this.setMessage('セーブしました');
    } else {
      this.setMessage('セーブできませんでした（ブラウザの保存領域が使えません）');
    }
  }

  private setMessage(text: string) {
    const el = this.q<HTMLElement>('.story-msg');
    el.textContent = text;
    clearTimeout(this.msgTimer);
    if (text) this.msgTimer = window.setTimeout(() => { el.textContent = ''; }, 4000);
  }

  // ---------------- 確認の窓 ----------------
  private dialogEl() { return this.q<HTMLElement>('.story-dialog'); }

  /** 確認の窓。modal なら Escape では閉じない（ボタンのどれかを選ぶまで進めない） */
  private openDialog(text: string, buttons: DialogButton[], modal = false) {
    this.modal = modal;
    const d = this.dialogEl();
    d.querySelector('.dialog-text')!.textContent = text;
    const row = d.querySelector('.dialog-buttons')!;
    row.replaceChildren(...buttons.map((b) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = b.label;
      if (b.primary) el.className = 'primary';
      el.addEventListener('click', () => {
        this.closeDialog();
        b.act?.();
      });
      return el;
    }));
    d.classList.remove('hidden');
    // 誤って続けて押さないよう、最初は「やめる」側に合わせておく
    (row.lastElementChild as HTMLButtonElement | null)?.focus();
  }

  private closeDialog() {
    this.modal = false;
    this.dialogEl().classList.add('hidden');
  }

  // ---------------- 移動 ----------------
  private buildPad() {
    const pad = this.q<HTMLElement>('.dpad');
    for (const d of DIRS) {
      if (!d) {
        const c = document.createElement('span');
        c.className = 'dpad-center';
        pad.append(c);
        continue;
      }
      const [dx, dy, glyph, name] = d;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dpad-button';
      b.textContent = glyph;
      b.setAttribute('aria-label', `${name}へ進む`);
      b.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        this.press(dx, dy, e.pointerId);
      });
      const release = (e: PointerEvent) => {
        if (this.hold?.pointerId === e.pointerId) this.hold = null;
      };
      b.addEventListener('pointerup', release);
      b.addEventListener('pointercancel', release);
      b.addEventListener('pointerleave', release);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      // キーボードでボタンを押したとき（Enter・スペース）も1マス進む
      b.addEventListener('click', (e) => {
        if (e.detail === 0) this.move(dx, dy);
      });
      pad.append(b);
    }
  }

  private press(dx: number, dy: number, pointerId: number) {
    if (!this.dialogEl().classList.contains('hidden') || this.runner.busy) return;
    this.move(dx, dy);
    this.hold = { dx, dy, pointerId, next: nowSec() + HOLD_DELAY };
  }

  private move(dx: number, dy: number) {
    // イベントの間はプレイヤーは動けない
    if (!this.dialogEl().classList.contains('hidden') || this.runner.busy) return;
    // 進もうとした先に「話しかける」イベントのあるオブジェクトがあれば、進まずにイベントを起こす
    const ahead = this.world.ahead(this.field, dx, dy);
    if (ahead) {
      for (const o of this.world.area(this.field.area).objectsAt(ahead.board, ahead.x, ahead.y, this.rt)) {
        const ev = (o.events ?? []).find((e) => e.trigger.type === 'interact' && this.canRun(e));
        if (!ev) continue;
        if (dx !== 0) this.field.facing = dx < 0 ? 'left' : 'right';
        const here = this.world.area(this.field.area).toWorld(this.field.board, this.field.x, this.field.y)!;
        this.view.onStep({ moved: false, changedBoard: false, changedArea: false, from: here, to: here }, this.field, dx, dy, nowSec());
        this.hold = null;
        this.runner.enqueue(ev, o);
        return;
      }
    }
    const r = this.world.step(this.field, dx, dy, this.rt, this.rt.unlocked);
    if (r.changedArea) this.rt.clearTemp();
    this.view.onStep(r, this.field, dx, dy, nowSec());
    if (r.changedBoard) this.updateMap();
    if (r.stage) this.enterStage(r.stage);
    if (r.moved) {
      if (r.changedArea) this.inside.clear();
      this.checkTriggers();
    }
  }

  // ---------------- イベントの起動 ----------------
  /** 起こせるか（条件を満たし、1回だけのものはまだ起きていない） */
  private canRun(e: StoryEvent): boolean {
    if (this.runner.isQueued(e)) return false;
    const onceOnly = e.once || e.trigger.type === 'visit' || e.trigger.type === 'auto' || (e.trigger.type === 'enter' && !e.trigger.repeat);
    if (onceOnly && this.rt.done.has(e.id)) return false;
    return this.rt.condsOk(e.conds);
  }

  /** 今いる区域にあるオブジェクトと、そのイベント（オブジェクトが今あるものだけ） */
  private areaEvents(): { obj: StoryObject; ev: StoryEvent }[] {
    const out: { obj: StoryObject; ev: StoryEvent }[] = [];
    for (const obj of this.world.area(this.field.area).objects) {
      if (!obj.events || !this.rt.present(obj)) continue;
      for (const ev of obj.events) out.push({ obj, ev });
    }
    return out;
  }

  /** 「範囲に入る」イベント：今その範囲の中にいるものと、新しく入ったもの */
  private enterEvents(): { inside: Set<string>; entered: { obj: StoryObject; ev: StoryEvent }[] } {
    const inside = new Set<string>(), entered: { obj: StoryObject; ev: StoryEvent }[] = [];
    const f = this.field;
    for (const x of this.areaEvents()) {
      const t = x.ev.trigger;
      if (t.type !== 'enter' || t.board !== f.board || f.x < t.x1 || f.x > t.x2 || f.y < t.y1 || f.y > t.y2) continue;
      inside.add(x.ev.id);
      if (!this.inside.has(x.ev.id)) entered.push(x);
    }
    return { inside, entered };
  }

  /** 起動条件を調べ、起きるイベントを順に並べる（初めて訪れた区域 → 盤面 → 範囲に入る → 自動） */
  private checkTriggers() {
    if (this.runner.busy) return;
    const f = this.field, rt = this.rt;
    const list: { obj: StoryObject; ev: StoryEvent }[] = [];
    const all = this.areaEvents();
    const areaKey = f.area, boardKey = `${f.area}/${f.board}`;
    const newArea = !rt.visited.has(areaKey), newBoard = !rt.visited.has(boardKey);
    rt.visited.add(areaKey);
    rt.visited.add(boardKey);
    if (newArea) for (const x of all) if (x.ev.trigger.type === 'visit' && x.ev.trigger.scope === 'area' && this.canRun(x.ev)) list.push(x);
    if (newBoard) for (const x of all) if (x.ev.trigger.type === 'visit' && x.ev.trigger.scope === 'board' && rt.pos(x.obj).board === f.board && this.canRun(x.ev)) list.push(x);
    const { inside, entered } = this.enterEvents();
    this.inside = inside;
    for (const x of entered) if (this.canRun(x.ev)) list.push(x);
    for (const x of all) if (x.ev.trigger.type === 'auto' && this.canRun(x.ev)) list.push(x);
    for (const x of list) this.runner.enqueue(x.ev, x.obj);
    if (list.length) this.hold = null;
  }

  // ---------------- ステージ ----------------
  /** ステージの出入口から外へ進もうとした：入るかどうかを確かめる */
  private enterStage(id: StageId) {
    this.hold = null;
    const s = stageById(id);
    const done = this.rt.cleared.has(id);
    if (!s.run) {
      this.openDialog(`ステージ ${stageTitle(s)}\nステージの中身はまだありません。`, [{ label: 'もどる' }]);
      return;
    }
    if (!this.rt.roster?.length) {
      this.openDialog(`ステージ ${stageTitle(s)}\n連れていける駒がいません。`, [{ label: 'もどる' }]);
      return;
    }
    this.openDialog(`ステージ ${stageTitle(s)}${done ? '（クリア済み）' : ''}\n全${s.run.battles}戦の連戦です。最後の1戦はボス戦です。\n途中で1戦でも負けると（引き分けも）失敗です。`, [
      { label: '入る', primary: true, act: () => { this.setInStage(true); this.stage.enter(id); } },
      { label: 'やめる' },
    ]);
  }

  /** ステージから戻った。クリアなら報酬と解放 */
  private leaveStage(id: StageId, cleared: boolean) {
    this.setInStage(false);
    this.hold = null;
    this.updateMap();
    if (!cleared) {
      this.updateItems();
      this.setMessage(`${id} から戻った`);
      return;
    }
    const s = stageById(id), def = s.run!;
    const first = !this.rt.cleared.has(id);
    const lines = [`ステージ ${stageTitle(s)} クリア！`];
    if (first) {
      const before = this.rt.unlocked;
      this.rt.clear(id);
      addToRoster(this.rt.roster ??= [], def.firstReward);
      const names = new Map<string, number>();
      for (const k of def.firstReward) names.set(PIECES[k].name, (names.get(PIECES[k].name) ?? 0) + 1);
      lines.push(`初回クリア報酬：${[...names].map(([n, c]) => `${n}×${c}`).join('・')}（常駐駒に加わった）`);
      const opened = [...this.rt.unlocked].filter((x) => !before.has(x));
      if (opened.length) lines.push(`解放：${opened.map((x) => stageTitle(stageById(x))).join('、')}`);
    }
    this.rt.pz += def.prize;
    lines.push(`固定報酬：${def.prize} PZ`);
    this.updateItems();
    this.openDialog(lines.join('\n'), [{ label: 'OK', primary: true, act: () => this.checkTriggers() }], true);
  }

  // ---------------- 現在地の小さな地図 ----------------
  private buildMap() {
    const map = this.world.area(this.field.area);
    this.mapArea = map.id;
    this.q<HTMLElement>('.field-area').textContent = map.name;
    const el = this.q<HTMLElement>('.field-map');
    el.replaceChildren();
    el.style.gridTemplateColumns = `repeat(${map.cols}, 1fr)`;
    el.style.width = `${map.cols * 44}px`;
    for (let by = 0; by < map.rows; by++) {
      for (let bx = 0; bx < map.cols; bx++) {
        const b = map.board(bx, by);
        const c = document.createElement('span');
        c.className = b !== null ? 'field-map-cell' : 'field-map-cell empty';
        if (b !== null) {
          c.dataset.board = b;
          c.textContent = boardGlyph(b);
        }
        el.append(c);
      }
    }
  }

  private updateMap() {
    if (this.mapArea !== this.field.area) this.buildMap();
    const id = this.field.board;
    this.q<HTMLElement>('.field-map').querySelectorAll<HTMLElement>('.field-map-cell').forEach((c) => c.classList.toggle('current', c.dataset.board === id));
    this.q<HTMLElement>('.field-where').textContent = `${this.world.placeLabel(this.field.area, id)}にいます`;
  }

  /** 毎フレーム呼ぶ */
  render() {
    const now = nowSec();
    if (this.stage.active) {
      // ステージの間はフィールドの時間を止める（移動ルートが進まないように）
      this.routes.update(now, true);
      this.stage.render();
      return;
    }
    if (this.hold && now >= this.hold.next) {
      this.move(this.hold.dx, this.hold.dy);
      // 処理が遅れても一度にまとめて進まないようにする
      this.hold.next = Math.max(this.hold.next + HOLD_INTERVAL, now + HOLD_INTERVAL * 0.5);
    }
    if (this.runner.update(now)) this.checkTriggers();
    if (this.starterPending && !this.runner.busy && this.dialogEl().classList.contains('hidden')) {
      this.starterPending = false;
      this.chooseStarter();
    }
    // 移動ルート：「他のオブジェクトの自律的な動きを止める」イベントの間と、確認の窓が開いている間は止める
    this.routes.update(now, !!this.runner.running?.freeze || !this.dialogEl().classList.contains('hidden'));
    this.view.look = this.rt.look ?? PLAYER_LOOK;
    this.view.quiet = this.runner.busy;
    this.view.render(this.ctx, this.field, this.rt, now);
    drawEventLayer(this.ctx, this.runner.stage, now);
  }
}
