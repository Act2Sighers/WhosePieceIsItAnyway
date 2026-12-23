// ストーリーモードの画面（フィールド・移動ボタン・セーブ・確認の窓）。
// ゲームのストーリーモードと、ストーリーエディターのテストプレイで使う（画面の部品はここで組み立てる）。
import { boardGlyph } from '../story/data';
import type { World } from '../story/field';
import { cloneProgress, hasStorySave, sameProgress, writeStory, type StoryProgress } from '../story/save';
import { stageById, stageTitle, unlockedStages, type StageId } from '../story/stages';
import { CANVAS_PX, setupCanvas } from './draw';
import { FieldView } from './fieldView';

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

interface DialogButton { label: string; primary?: boolean; act?: () => void }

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
      <div class="panel">
        <h3>現在地</h3>
        <div class="field-area"></div>
        <div class="field-map"></div>
        <div class="field-where"></div>
      </div>
      <div class="panel">
        <h3>移動</h3>
        <div class="dpad"></div>
        <p class="hint">押し続けると、少し待ってから連続で進みます。</p>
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
  private progress: StoryProgress;
  /** 解放されているステージ（クリアしたステージから決まる） */
  private unlocked: Set<StageId> = unlockedStages(new Set());
  /** 最後にセーブした（または読み込んだ）ときの進行。まだセーブしていなければ null */
  private saved: StoryProgress | null = null;
  private readonly view: FieldView;
  private readonly ctx: CanvasRenderingContext2D;
  private hold: { dx: number; dy: number; pointerId: number; next: number } | null = null;
  private msgTimer = 0;

  /** 小さな地図を作った区域 */
  private mapArea = '';

  constructor(private readonly root: HTMLElement, private readonly world: World, opts: StoryScreenOptions = {}) {
    buildDom(root, !!opts.testPlay);
    this.progress = { field: world.start(), cleared: [] };
    this.view = new FieldView(world);
    this.ctx = setupCanvas(this.q<HTMLCanvasElement>('.field-canvas'), CANVAS_PX, CANVAS_PX);
    this.buildPad();
    this.q<HTMLButtonElement>('.story-save').addEventListener('click', () => {
      if (opts.testPlay) opts.testPlay.onExit();
      else this.requestSave();
    });
    // 窓の外へ出た・別のタブへ移ったときは、押しっぱなしを止める
    window.addEventListener('blur', () => { this.hold = null; });
    document.addEventListener('visibilitychange', () => { this.hold = null; });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.root.isConnected && !this.dialogEl().classList.contains('hidden')) this.closeDialog();
    });
  }

  private q<T extends HTMLElement>(sel: string): T {
    return this.root.querySelector(sel) as T;
  }

  /** 始める。saved を渡すと、それを最後のセーブとして扱う（「つづきから」） */
  start(progress: StoryProgress, fromSave: boolean) {
    this.progress = cloneProgress(progress);
    this.saved = fromSave ? cloneProgress(progress) : null;
    this.unlocked = unlockedStages(new Set(this.progress.cleared));
    this.hold = null;
    this.closeDialog();
    this.setMessage('');
    this.view.reset(this.progress.field, nowSec());
    this.updateMap();
  }

  /** セーブしていない進行があるか */
  get unsaved(): boolean {
    return !this.saved || !sameProgress(this.saved, this.progress);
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
  private requestSave() {
    this.hold = null;
    if (!hasStorySave()) return this.save();
    this.openDialog('セーブデータが既にあります。上書きしますか？', [
      { label: '上書きする', primary: true, act: () => this.save() },
      { label: 'やめる' },
    ]);
  }

  private save() {
    if (writeStory(this.progress)) {
      this.saved = cloneProgress(this.progress);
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

  private openDialog(text: string, buttons: DialogButton[]) {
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
    if (!this.dialogEl().classList.contains('hidden')) return;
    this.move(dx, dy);
    this.hold = { dx, dy, pointerId, next: nowSec() + HOLD_DELAY };
  }

  private move(dx: number, dy: number) {
    if (!this.dialogEl().classList.contains('hidden')) return;
    const r = this.world.step(this.progress.field, dx, dy, this.unlocked);
    this.view.onStep(r, this.progress.field, dx, dy, nowSec());
    if (r.changedBoard) this.updateMap();
    if (r.stage) this.enterStage(r.stage);
  }

  // ---------------- ステージ ----------------
  /**
   * ステージの出入口から外へ進もうとした。ステージの中身はまだ無いので、名前を出すだけ。
   * 解放の流れを確かめられるよう、試験用に「クリアしたことにする」を置いている（ステージができたら外す）
   */
  private enterStage(id: StageId) {
    this.hold = null;
    const s = stageById(id);
    const done = this.progress.cleared.includes(id);
    this.openDialog(`ステージ ${stageTitle(s)}${done ? '（クリア済み）' : ''}\nステージの中身はまだありません。`, [
      ...(done ? [] : [{ label: 'クリアしたことにする（試験用）', act: () => this.clearStage(id) }]),
      { label: 'もどる' },
    ]);
  }

  private clearStage(id: StageId) {
    if (this.progress.cleared.includes(id)) return;
    const before = this.unlocked;
    this.progress.cleared.push(id);
    this.unlocked = unlockedStages(new Set(this.progress.cleared));
    const opened = [...this.unlocked].filter((s) => !before.has(s));
    this.view.onUnlock(opened, nowSec());
    this.setMessage(opened.length
      ? `${id} をクリア：${opened.map((s) => stageTitle(stageById(s))).join('、')} が解放された`
      : `${id} をクリア`);
  }

  // ---------------- 現在地の小さな地図 ----------------
  private buildMap() {
    const map = this.world.area(this.progress.field.area);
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
    if (this.mapArea !== this.progress.field.area) this.buildMap();
    const id = this.progress.field.board;
    this.q<HTMLElement>('.field-map').querySelectorAll<HTMLElement>('.field-map-cell').forEach((c) => c.classList.toggle('current', c.dataset.board === id));
    this.q<HTMLElement>('.field-where').textContent = `${this.world.placeLabel(this.progress.field.area, id)}にいます`;
  }

  /** 毎フレーム呼ぶ */
  render() {
    const now = nowSec();
    if (this.hold && now >= this.hold.next) {
      this.move(this.hold.dx, this.hold.dy);
      // 処理が遅れても一度にまとめて進まないようにする
      this.hold.next = Math.max(this.hold.next + HOLD_INTERVAL, now + HOLD_INTERVAL * 0.5);
    }
    this.view.render(this.ctx, this.progress.field, this.unlocked, now);
  }
}
