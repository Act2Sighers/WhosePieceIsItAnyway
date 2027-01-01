// ストーリーエディター（段階1：マップ／段階2：イベント／段階3：移動ルート）。
// 区域・盤面の並び・オブジェクト（碁石・画像・透明）・出入口・開始位置、オブジェクトのイベント・出現条件、
// キャラクター（立ち絵）・フラグを作り、テストプレイで確かめ、提出する。
// 編集中のデータはブラウザに自動で下書きとして残す（wpiia.editor.draft）。
import { builtinStory } from '../story/builtin';
import {
  BOARD_N, SIDE_LABEL, boardGlyph, checkStory, edgeCell, isSolid, parseStory, serializeStory,
  type ObjectKind, type StoryArea, type StoryData, type StoryGate, type StoryObject,
} from '../story/data';
import { World } from '../story/field';
import { StoryRuntime, type StoryProgress } from '../story/runtime';
import { STAGES, stageTitle, type StageId } from '../story/stages';
import { setupCanvas } from '../ui/draw';
import { uniqueNames, uniqueSprite } from '../ui/sprites';
import { StoryScreen } from '../ui/storyScreen';
import { boardOrigin, edgeAt, geometry, hitTest, renderArea, type Geo, type Hit, type Selection } from './areaCanvas';
import { PLAYER_LOOK } from '../ui/fieldView';
import { button, el, field, fill, type Kid } from './dom';
import { allEventIds, condEditor, countRefs, EventEditor, renameRefs, triggerSummary } from './eventEditor';
import { newEvent, walkCommands, type ShopItem, type StoryEvent } from '../story/eventTypes';
import { abilitiesOfGroup, abilityById, abilityGroups, allAbilities } from '../story/abilities/catalog';
import { PIECES, PLACEABLE_IDS } from '../core/pieces';
import { DEFAULT_SPEED as DEFAULT_ROUTE_SPEED, DIR_GLYPH, SPEED_PRESETS, type Route, type RouteStep } from '../story/routes';
import { downloadText, hashText, lastSubmission, submitStory } from './remote';

type Tool = 'select' | 'black' | 'white' | 'image' | 'none' | 'erase' | 'start' | 'gate';

const TOOLS: { id: Tool; label: string; hint: string }[] = [
  { id: 'select', label: '選ぶ', hint: 'マス・オブジェクトを押すと選んで、右で設定を変えられます。オブジェクトは引きずると動かせます。出入口の矢印を押すと出入口を選べます。' },
  { id: 'black', label: '黒い碁石', hint: '空いているマスを押す・なぞると黒い碁石を置きます（白い碁石の上なら黒に変えます）。' },
  { id: 'white', label: '白い碁石', hint: '空いているマスを押す・なぞると白い碁石を置きます（黒い碁石の上なら白に変えます）。' },
  { id: 'image', label: '画像', hint: '下の一覧で画像を選んでから、空いているマスを押して置きます。' },
  { id: 'none', label: '透明', hint: '見た目の無いオブジェクトを置きます（ゲームでは見えません。後でイベントを持たせるためのもの）。' },
  { id: 'erase', label: '消す', hint: '押す・なぞったマスのオブジェクトを消します。' },
  { id: 'start', label: '開始位置', hint: '「はじめから」で操作キャラクターが立つマスを押して決めます。' },
  { id: 'gate', label: '出入口', hint: '区域の外側に面した盤面の端（青く薄い印）を押すと出入口を作ります。選んだ出入口と同じ辺を押すとマスを足し、出入口のマスをもう一度押すと外します。' },
];

const KIND_LABEL: Record<ObjectKind, string> = { black: '黒い碁石', white: '白い碁石', image: '画像', none: '透明' };

const DRAFT_KEY = 'wpiia.editor.draft';
interface Draft { base: string; savedAt: string; json: string }

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

function timeLabel(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** 盤面の名前の候補（A〜Z、その後 A2…） */
function nextBoardId(area: StoryArea): string {
  const used = new Set(area.layout.flat().filter((b): b is string => b !== null));
  for (let n = 1; ; n++) {
    for (let i = 0; i < 26; i++) {
      const id = String.fromCharCode(65 + i) + (n > 1 ? n : '');
      if (!used.has(id)) return id;
    }
  }
}

/** 並びを長方形にそろえ、外側の空いた行・列を詰める */
function trimLayout(layout: (string | null)[][]): (string | null)[][] {
  const cols = Math.max(1, ...layout.map((r) => r.length));
  let g = layout.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? null));
  while (g.length > 1 && g[0].every((c) => c === null)) g.shift();
  while (g.length > 1 && g[g.length - 1].every((c) => c === null)) g.pop();
  const colEmpty = (i: number) => g.every((r) => r[i] === null);
  while (g[0].length > 1 && colEmpty(0)) g = g.map((r) => r.slice(1));
  while (g[0].length > 1 && colEmpty(g[0].length - 1)) g = g.map((r) => r.slice(0, -1));
  return g;
}

/** 並びの (bx, by) に入れられるよう広げる（-1 や外側の位置なら行・列を足す）。広げた後の位置を返す */
function expandTo(area: StoryArea, bx: number, by: number): [number, number] {
  const cols = Math.max(1, ...area.layout.map((r) => r.length));
  let g = area.layout.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? null));
  if (bx < 0) { g = g.map((r) => [null, ...r]); bx = 0; }
  if (bx >= g[0].length) g = g.map((r) => [...r, null]);
  if (by < 0) { g.unshift(Array(g[0].length).fill(null)); by = 0; }
  if (by >= g.length) g.push(Array(g[0].length).fill(null));
  area.layout = g;
  return [bx, by];
}

export class StoryEditor {
  private data: StoryData;
  private areaId: string;
  private tool: Tool = 'select';
  private imageChoice = 'shogi_Hohei-Chan';
  private sel: Selection = null;
  private hover: Hit | null = null;
  private zoom = 40;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private readonly builtinText: string;
  private readonly builtinHash: string;
  private draftBase: string;
  private draftTimer = 0;
  private draftSavedAt = '';
  private stroke: { before: string; touched: Set<string> } | null = null;
  private drag: { id: string; moved: boolean } | null = null;
  private geo: Geo | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private readonly images: string[];
  private submitted: string | null = null;
  private submitMsg = '';
  private test: StoryScreen | null = null;
  private testOpts: { from: 'start' | 'cell'; cleared: Set<StageId>; flags: Set<string> } = { from: 'start', cleared: new Set(), flags: new Set() };
  private statusMsg = '';
  private statusTimer = 0;

  constructor() {
    const builtin = builtinStory();
    this.builtinText = serializeStory(builtin);
    this.builtinHash = hashText(this.builtinText);
    this.draftBase = this.builtinHash;
    this.images = uniqueNames();
    this.data = builtin;
    // 下書きがあれば続きから
    const draft = this.readDraft();
    if (draft) {
      try {
        const d = parseStory(draft.json);
        this.data = d;
        this.draftSavedAt = draft.savedAt;
        this.draftBase = draft.base;
        if (draft.base !== this.builtinHash && serializeStory(d) !== this.builtinText) this.showBuiltinChanged();
        else this.draftBase = this.builtinHash;
      } catch {
        this.setStatus('下書きを読めなかったため、組み込みの版を開きました');
      }
    }
    this.areaId = this.data.start.area;
    this.bindStatic();
    this.refresh();
    void lastSubmission().then((s) => {
      if (s) this.submitted = s.savedAt;
      this.renderSave();
    });
  }

  // ---------------- 下書き ----------------
  private readDraft(): Draft | null {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw) as Draft;
      return typeof d.json === 'string' && typeof d.base === 'string' ? d : null;
    } catch { return null; }
  }

  private scheduleDraft() {
    clearTimeout(this.draftTimer);
    this.draftTimer = window.setTimeout(() => this.writeDraft(), 400);
  }

  private writeDraft() {
    clearTimeout(this.draftTimer);
    const d: Draft = { base: this.draftBase, savedAt: new Date().toISOString(), json: serializeStory(this.data) };
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
      this.draftSavedAt = d.savedAt;
    } catch {
      this.draftSavedAt = '';
      this.setStatus('下書きを保存できませんでした（ブラウザの保存領域が使えません）。「書き出し」で残してください');
    }
    this.renderSave();
  }

  /** エディターに組み込まれた版が、下書きを始めたときから変わっている */
  private showBuiltinChanged() {
    const b = $('#ed-banner');
    b.replaceChildren(
      el('span', { text: 'エディターに組み込まれたストーリーデータが、この下書きを始めた後に更新されています（提出したものを取り込んだ、または直した）。' }),
      button('組み込みの版を開く（下書きは捨てる）', () => {
        this.replaceData(builtinStory(), '組み込みの版を開きました（元に戻すで下書きに戻せます）');
        this.draftBase = this.builtinHash;
        this.writeDraft();
        b.classList.add('hidden');
      }, 'primary'),
      button('下書きのまま続ける', () => {
        this.draftBase = this.builtinHash;
        this.writeDraft();
        b.classList.add('hidden');
      }),
    );
    b.classList.remove('hidden');
  }

  // ---------------- 変更と元に戻す ----------------
  private area(): StoryArea {
    return this.data.areas.find((a) => a.id === this.areaId) ?? this.data.areas[0];
  }

  /** データを変える（元に戻せるように覚える）。fn が false を返したら何もしない */
  private change(fn: (d: StoryData) => void | false) {
    const before = JSON.stringify(this.data);
    if (fn(this.data) === false) return;
    if (JSON.stringify(this.data) === before) return;
    this.pushUndo(before);
    this.afterChange();
  }

  private pushUndo(before: string) {
    this.undoStack.push(before);
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
  }

  private afterChange() {
    if (!this.data.areas.some((a) => a.id === this.areaId)) this.areaId = this.data.areas[0].id;
    this.fixSelection();
    this.scheduleDraft();
    this.refresh();
  }

  private replaceData(d: StoryData, msg: string) {
    this.pushUndo(JSON.stringify(this.data));
    this.data = d;
    this.afterChange();
    this.setStatus(msg);
  }

  private undo() {
    const s = this.undoStack.pop();
    if (s === undefined) return;
    this.redoStack.push(JSON.stringify(this.data));
    this.data = JSON.parse(s) as StoryData;
    this.afterChange();
  }

  private redo() {
    const s = this.redoStack.pop();
    if (s === undefined) return;
    this.undoStack.push(JSON.stringify(this.data));
    this.data = JSON.parse(s) as StoryData;
    this.afterChange();
  }

  private fixSelection() {
    const s = this.sel;
    if (!s) return;
    const a = this.area();
    const boards = a.layout.flat();
    const ok = s.type === 'object' ? a.objects.some((o) => o.id === s.id)
      : s.type === 'gate' ? this.data.gates.some((g) => g.id === s.id && g.area === a.id)
        : boards.includes(s.board);
    if (!ok) this.sel = null;
  }

  // ---------------- 名前の決め方 ----------------
  private nextId(prefix: string, used: Iterable<string>): string {
    let max = 0;
    const re = new RegExp(`^${prefix}(\\d+)$`);
    for (const id of used) {
      const m = id.match(re);
      if (m) max = Math.max(max, +m[1]);
    }
    return `${prefix}${max + 1}`;
  }
  private allObjectIds(): string[] { return this.data.areas.flatMap((a) => a.objects.map((o) => o.id)); }

  // ---------------- 画面の固定部分 ----------------
  private bindStatic() {
    document.querySelectorAll<HTMLButtonElement>('[data-cmd]').forEach((b) => b.addEventListener('click', () => this.command(b.dataset.cmd!)));
    $<HTMLSelectElement>('#zoom').addEventListener('change', (e) => {
      this.zoom = +(e.target as HTMLSelectElement).value;
      this.draw();
    });
    $<HTMLInputElement>('#import-file').addEventListener('change', (e) => this.importFile(e.target as HTMLInputElement));
    const tools = $('#tools');
    for (const t of TOOLS) tools.append(el('button', { type: 'button', class: 'ed-tool', 'data-tool': t.id, text: t.label, onclick: () => this.setTool(t.id) }));
    this.buildImagePicker();
    const canvas = $<HTMLCanvasElement>('#area-canvas');
    canvas.addEventListener('pointerdown', (e) => this.pointerDown(e));
    canvas.addEventListener('pointermove', (e) => this.pointerMove(e));
    canvas.addEventListener('pointerup', (e) => this.pointerUp(e));
    canvas.addEventListener('pointercancel', () => this.endStroke());
    canvas.addEventListener('pointerleave', () => {
      if (!this.stroke && !this.drag) { this.hover = null; this.draw(); this.renderStatus(); }
    });
    document.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('pagehide', () => this.writeDraft());
  }

  private command(cmd: string) {
    switch (cmd) {
      case 'undo': return this.undo();
      case 'redo': return this.redo();
      case 'test': return this.openTestSetup();
      case 'submit': return this.submit();
      case 'export': return this.exportFile();
      case 'import': return $<HTMLInputElement>('#import-file').click();
      case 'revert': return this.confirm('組み込みの版に戻す', '今の編集内容を、エディターに組み込まれた版で置き換えます（元に戻すで戻せます）。', '置き換える', () => {
        this.replaceData(builtinStory(), '組み込みの版に戻しました');
      });
      case 'help': return this.showHelp();
      case 'characters': return this.openCharacters();
      case 'flags': return this.openFlags();
      case 'shops': return this.openShops();
      case 'area-add': return this.addArea();
    }
  }

  private keyDown(e: KeyboardEvent) {
    if (this.test || !$('#ed-dialog').classList.contains('hidden') || document.body.classList.contains('ev-open')) return;
    const t = e.target as HTMLElement;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
    if ((e.ctrlKey || e.metaKey) && !typing) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); this.undo(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); this.redo(); }
      return;
    }
    if (typing) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.sel?.type === 'object') { e.preventDefault(); this.deleteObject(this.sel.id); }
      else if (this.sel?.type === 'gate') { e.preventDefault(); this.deleteGate(this.sel.id); }
    } else if (e.key === 'Escape') {
      this.sel = null;
      this.refresh();
    }
  }

  private setTool(t: Tool) {
    this.tool = t;
    if (t === 'gate' && this.sel?.type !== 'gate') this.sel = null;
    this.refresh();
  }

  private buildImagePicker() {
    const box = $('#image-picker');
    for (const name of this.images) {
      const c = el('canvas', { width: 56, height: 56 });
      const b = el('button', { type: 'button', class: 'image-choice', title: name, 'data-image': name, onclick: () => { this.imageChoice = name; this.renderTools(); } }, c);
      box.append(b);
      const sp = uniqueSprite(name);
      const x = c.getContext('2d')!;
      if (sp) {
        const k = 52 / Math.max(sp.w, sp.h);
        x.imageSmoothingQuality = 'high';
        x.drawImage(sp.src, 28 - (sp.w * k) / 2, 28 - (sp.h * k) / 2, sp.w * k, sp.h * k);
      }
    }
  }

  // ---------------- 全体の描き直し ----------------
  private refresh() {
    this.renderAreas();
    this.renderLayout();
    this.renderTools();
    this.renderInspector();
    this.renderIssues();
    this.renderSave();
    this.renderStatus();
    this.draw();
    $<HTMLButtonElement>('[data-cmd="undo"]').disabled = this.undoStack.length === 0;
    $<HTMLButtonElement>('[data-cmd="redo"]').disabled = this.redoStack.length === 0;
  }

  private setStatus(msg: string) {
    this.statusMsg = msg;
    clearTimeout(this.statusTimer);
    this.statusTimer = window.setTimeout(() => { this.statusMsg = ''; this.renderStatus(); }, 6000);
    this.renderStatus();
  }

  private renderStatus() {
    const a = this.area();
    const h = this.hover;
    let where = '';
    if (h && h.board !== null && h.x >= 0 && h.y >= 0 && h.x < BOARD_N && h.y < BOARD_N) {
      const objs = a.objects.filter((o) => o.board === h.board && o.x === h.x && o.y === h.y);
      where = `${a.name}・盤面${boardGlyph(h.board)} (${h.x}, ${h.y})${objs.length ? '：' + objs.map((o) => this.objectLabel(o)).join('、') : ''}`;
    }
    if (this.drag?.moved) where = `動かす先：${where || '（盤面の外）'}`;
    $('#status').textContent = [this.statusMsg, where].filter(Boolean).join('　｜　') || ' ';
  }

  private objectLabel(o: StoryObject): string {
    const base = o.kind === 'image' ? `画像（${o.image ?? '?'}）` : KIND_LABEL[o.kind];
    return o.name ? `${o.name}［${base}］` : base;
  }

  // ---------------- 区域 ----------------
  private renderAreas() {
    const list = $('#area-list');
    list.replaceChildren(...this.data.areas.map((a) => el('button', {
      type: 'button', class: `area-item${a.id === this.areaId ? ' active' : ''}`,
      onclick: () => { this.areaId = a.id; this.sel = null; this.hover = null; this.refresh(); },
    }, el('span', { text: a.name }), el('small', { text: `${a.layout.flat().filter((b) => b !== null).length}枚${this.data.start.area === a.id ? '・開始' : ''}` }))));
    const a = this.area();
    $('#area-props').replaceChildren(
      field('名前', el('input', { type: 'text', value: a.name, onchange: (e: Event) => {
        const v = (e.target as HTMLInputElement).value.trim();
        if (!v) return this.renderAreas();
        this.change((d) => { d.areas.find((x) => x.id === a.id)!.name = v; });
      } })),
      field('id', el('input', { type: 'text', value: a.id, onchange: (e: Event) => this.renameArea(a.id, (e.target as HTMLInputElement).value.trim()) })),
      el('p', { class: 'hint', text: 'id はセーブデータが位置を覚えるのに使います。変えると、この区域にいるセーブデータは読めなくなります。' }),
      button('この区域を消す', () => this.deleteArea(a.id), 'danger'),
    );
  }

  private renameArea(from: string, to: string) {
    if (to === from) return;
    if (!/^[A-Za-z0-9_-]+$/.test(to)) { this.setStatus('区域の id は半角の英数字・_・- で書いてください'); return this.renderAreas(); }
    if (this.data.areas.some((a) => a.id === to)) { this.setStatus(`区域の id「${to}」は既にあります`); return this.renderAreas(); }
    this.change((d) => {
      d.areas.find((a) => a.id === from)!.id = to;
      for (const g of d.gates) if (g.area === from) g.area = to;
      if (d.start.area === from) d.start.area = to;
    });
    this.areaId = to;
    this.refresh();
  }

  private addArea() {
    const id = this.nextId('area', this.data.areas.map((a) => a.id));
    this.change((d) => { d.areas.push({ id, name: '新しい区域', layout: [['A']], objects: [] }); });
    this.areaId = id;
    this.sel = null;
    this.refresh();
    this.setStatus('区域を足しました。左の「名前」で名前を付けてください');
  }

  private deleteArea(id: string) {
    if (this.data.start.area === id) return this.alert('この区域は消せません', '開始位置がこの区域にあります。先に開始位置を別の区域へ動かしてください。');
    if (this.data.areas.length <= 1) return;
    const a = this.data.areas.find((x) => x.id === id)!;
    this.confirm('区域を消す', `区域「${a.name}」を、置いたオブジェクト・出入口ごと消します。`, '消す', () => {
      this.change((d) => {
        const gone = new Set(d.gates.filter((g) => g.area === id).map((g) => g.id));
        d.gates = d.gates.filter((g) => g.area !== id);
        for (const g of d.gates) if (g.to && 'gate' in g.to && gone.has(g.to.gate)) g.to = null;
        d.areas = d.areas.filter((x) => x.id !== id);
      });
    });
  }

  // ---------------- 盤面の並び ----------------
  private renderLayout() {
    const a = this.area();
    const cols = Math.max(1, ...a.layout.map((r) => r.length)), rows = a.layout.length;
    const grid = $('#layout-grid');
    grid.style.gridTemplateColumns = `repeat(${cols + 2}, 34px)`;
    const kids: HTMLElement[] = [];
    for (let by = -1; by <= rows; by++) {
      for (let bx = -1; bx <= cols; bx++) {
        const id = a.layout[by]?.[bx] ?? null;
        if (id !== null) {
          const on = this.sel?.type === 'board' && this.sel.board === id;
          kids.push(el('button', { type: 'button', class: `layout-cell board${on ? ' active' : ''}`, text: boardGlyph(id), title: `盤面${boardGlyph(id)}`, onclick: () => this.selectBoard(id) }));
        } else {
          kids.push(el('button', { type: 'button', class: 'layout-cell add', text: '＋', title: '盤面を足す', onclick: () => this.addBoard(bx, by) }));
        }
      }
    }
    grid.replaceChildren(...kids);
  }

  private selectBoard(id: string) {
    this.sel = { type: 'board', board: id };
    this.refresh();
    // 図のその盤面が見えるように
    const a = this.area();
    const g = geometry(a, this.zoom);
    for (let by = 0; by < a.layout.length; by++) for (let bx = 0; bx < a.layout[by].length; bx++) {
      if (a.layout[by][bx] !== id) continue;
      const [x, y] = boardOrigin(g, bx, by);
      $('#canvas-wrap').scrollTo({ left: x - g.margin, top: y - g.margin, behavior: 'smooth' });
    }
  }

  private addBoard(bx: number, by: number) {
    const id = nextBoardId(this.area());
    this.change((d) => {
      const a = d.areas.find((x) => x.id === this.areaId)!;
      const [x, y] = expandTo(a, bx, by);
      a.layout[y][x] = id;
      a.layout = trimLayout(a.layout);
    });
    this.sel = { type: 'board', board: id };
    this.refresh();
  }

  private moveBoard(id: string, dx: number, dy: number) {
    this.change((d) => {
      const a = d.areas.find((x) => x.id === this.areaId)!;
      let bx = -1, by = -1;
      a.layout.forEach((r, y) => r.forEach((b, x) => { if (b === id) { bx = x; by = y; } }));
      if (bx < 0) return false;
      a.layout[by][bx] = null;
      const [tx, ty] = expandTo(a, bx + dx, by + dy);
      // 広げたときに元の位置もずれる
      const sx = bx + dx < 0 ? bx + 1 : bx, sy = by + dy < 0 ? by + 1 : by;
      const other = a.layout[ty][tx];
      a.layout[ty][tx] = id;
      a.layout[sy][sx] = other;
      a.layout = trimLayout(a.layout);
    });
  }

  private renameBoard(from: string, to: string) {
    const a = this.area();
    if (to === from) return;
    if (!to || to.length > 4 || /\s/.test(to)) { this.setStatus('盤面の名前は空白なしの4文字までにしてください'); return this.renderInspector(); }
    if (a.layout.flat().includes(to)) { this.setStatus(`盤面「${to}」は既にあります`); return this.renderInspector(); }
    this.change((d) => {
      const ar = d.areas.find((x) => x.id === a.id)!;
      ar.layout = ar.layout.map((r) => r.map((b) => (b === from ? to : b)));
      for (const o of ar.objects) if (o.board === from) o.board = to;
      for (const g of d.gates) if (g.area === a.id && g.board === from) g.board = to;
      if (d.start.area === a.id && d.start.board === from) d.start.board = to;
    });
    this.sel = { type: 'board', board: to };
    this.refresh();
  }

  private deleteBoard(id: string) {
    const a = this.area();
    if (this.data.start.area === a.id && this.data.start.board === id) return this.alert('この盤面は消せません', '開始位置がこの盤面にあります。先に開始位置を動かしてください。');
    if (a.layout.flat().filter((b) => b !== null).length <= 1) return this.alert('この盤面は消せません', '区域の最後の1枚です。区域ごと消すときは、左の「この区域を消す」を使ってください。');
    this.confirm('盤面を消す', `盤面${boardGlyph(id)}を、置いたオブジェクト・出入口ごと消します。`, '消す', () => {
      this.change((d) => {
        const ar = d.areas.find((x) => x.id === a.id)!;
        ar.layout = trimLayout(ar.layout.map((r) => r.map((b) => (b === id ? null : b))));
        ar.objects = ar.objects.filter((o) => o.board !== id);
        const gone = new Set(d.gates.filter((g) => g.area === a.id && g.board === id).map((g) => g.id));
        d.gates = d.gates.filter((g) => !gone.has(g.id));
        for (const g of d.gates) if (g.to && 'gate' in g.to && gone.has(g.to.gate)) g.to = null;
      });
    });
  }

  /** 盤面の外周（出入口のマスを除く）の空いたマスを黒い碁石で埋める */
  private fillBorder(id: string) {
    this.change((d) => {
      const a = d.areas.find((x) => x.id === this.areaId)!;
      const gateCells = new Set<string>();
      for (const g of d.gates) if (g.area === a.id && g.board === id) for (const c of g.cells) gateCells.add(edgeCell(g.side, c).join(','));
      const ids = this.allObjectIds();
      for (let y = 0; y < BOARD_N; y++) for (let x = 0; x < BOARD_N; x++) {
        if (x !== 0 && y !== 0 && x !== BOARD_N - 1 && y !== BOARD_N - 1) continue;
        if (gateCells.has(`${x},${y}`)) continue;
        if (a.objects.some((o) => o.board === id && o.x === x && o.y === y)) continue;
        const oid = this.nextId('obj', ids);
        ids.push(oid);
        a.objects.push({ id: oid, board: id, x, y, kind: 'black' });
      }
    });
  }

  private clearBoard(id: string) {
    this.confirm('盤面を空にする', `盤面${boardGlyph(id)}のオブジェクトをすべて消します。`, '空にする', () => {
      this.change((d) => {
        const a = d.areas.find((x) => x.id === this.areaId)!;
        a.objects = a.objects.filter((o) => o.board !== id);
      });
    });
  }

  /** 別の盤面のオブジェクトを写す（この盤面のオブジェクトは消える） */
  private copyBoard(target: string, srcArea: string, srcBoard: string) {
    this.change((d) => {
      const a = d.areas.find((x) => x.id === this.areaId)!;
      const s = d.areas.find((x) => x.id === srcArea)!;
      const src = s.objects.filter((o) => o.board === srcBoard).map((o) => ({ ...o }));
      a.objects = a.objects.filter((o) => o.board !== target);
      const ids = this.data.areas.flatMap((x) => x.objects.map((o) => o.id));
      for (const o of src) {
        const oid = this.nextId('obj', ids);
        ids.push(oid);
        a.objects.push({ ...o, id: oid, board: target });
      }
    });
  }

  // ---------------- 道具 ----------------
  private renderTools() {
    document.querySelectorAll<HTMLButtonElement>('.ed-tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === this.tool));
    $('#tool-hint').textContent = TOOLS.find((t) => t.id === this.tool)!.hint;
    $('#image-picker').classList.toggle('hidden', this.tool !== 'image');
    document.querySelectorAll<HTMLButtonElement>('.image-choice').forEach((b) => b.classList.toggle('active', b.dataset.image === this.imageChoice));
    const c = $<HTMLCanvasElement>('#area-canvas');
    c.style.cursor = this.tool === 'select' ? 'default' : 'crosshair';
    // なぞって置く道具では、指で図を動かさない（選ぶ道具では指で図を動かせる）
    c.style.touchAction = this.tool === 'select' ? 'pan-x pan-y' : 'none';
  }

  // ---------------- 図 ----------------
  private draw() {
    const a = this.area();
    const g = geometry(a, this.zoom);
    const canvas = $<HTMLCanvasElement>('#area-canvas');
    if (!this.geo || this.geo.w !== g.w || this.geo.h !== g.h || !this.ctx || this.ctx.getTransform().a !== (window.devicePixelRatio || 1)) {
      this.ctx = setupCanvas(canvas, g.w, g.h);
      canvas.style.width = `${g.w}px`;
      canvas.style.height = `${g.h}px`;
    }
    this.geo = g;
    const names = new Set(this.images);
    renderArea(this.ctx, g, this.data, a, {
      selection: this.sel, hover: this.hover, gateTool: this.tool === 'gate', missingImage: (n) => !names.has(n),
    });
  }

  private hitAt(e: PointerEvent): Hit {
    const r = (e.target as HTMLCanvasElement).getBoundingClientRect();
    return hitTest(this.geo!, this.area(), e.clientX - r.left, e.clientY - r.top);
  }

  private inBoard(h: Hit): boolean {
    return h.board !== null && h.x >= 0 && h.y >= 0 && h.x < BOARD_N && h.y < BOARD_N;
  }

  private pointerDown(e: PointerEvent) {
    if (e.button !== 0 || !this.geo) return;
    const h = this.hitAt(e);
    this.hover = h;
    const a = this.area();
    switch (this.tool) {
      case 'select': {
        if (this.inBoard(h)) {
          const here = a.objects.filter((o) => o.board === h.board && o.x === h.x && o.y === h.y);
          if (here.length) {
            const top = here[here.length - 1];
            this.sel = { type: 'object', id: top.id };
            this.drag = { id: top.id, moved: false };
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
          } else this.sel = { type: 'cell', board: h.board!, x: h.x, y: h.y };
        } else {
          const g = this.gateUnder(h);
          this.sel = g ? { type: 'gate', id: g.id } : null;
        }
        return this.refresh();
      }
      case 'start':
        if (!this.inBoard(h)) return;
        this.change((d) => { d.start = { ...d.start, area: a.id, board: h.board!, x: h.x, y: h.y }; });
        this.sel = { type: 'cell', board: h.board!, x: h.x, y: h.y };
        return this.refresh();
      case 'gate':
        return this.gateClick(h);
      default:
        e.preventDefault();
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        this.stroke = { before: JSON.stringify(this.data), touched: new Set() };
        this.paintAt(h);
        this.draw();
    }
  }

  private pointerMove(e: PointerEvent) {
    if (!this.geo) return;
    const h = this.hitAt(e);
    const prev = this.hover;
    this.hover = h;
    if (this.stroke) this.paintAt(h);
    if (this.drag && prev && (prev.board !== h.board || prev.x !== h.x || prev.y !== h.y)) this.drag.moved = true;
    if (!prev || prev.board !== h.board || prev.x !== h.x || prev.y !== h.y || this.stroke) {
      this.draw();
      this.renderStatus();
    }
  }

  private pointerUp(e: PointerEvent) {
    if (this.stroke) return this.endStroke();
    if (this.drag) {
      const d = this.drag;
      this.drag = null;
      const h = this.hitAt(e);
      if (d.moved && this.inBoard(h)) this.moveObjectTo(d.id, h.board!, h.x, h.y);
      else this.renderStatus();
    }
  }

  private endStroke() {
    if (!this.stroke) return;
    const before = this.stroke.before;
    this.stroke = null;
    if (JSON.stringify(this.data) !== before) {
      this.pushUndo(before);
      this.afterChange();
    }
  }

  /** なぞって置く・消す（1回のなぞりで同じマスは1度だけ） */
  private paintAt(h: Hit) {
    if (!this.stroke || !this.inBoard(h)) return;
    const key = `${h.board},${h.x},${h.y}`;
    if (this.stroke.touched.has(key)) return;
    this.stroke.touched.add(key);
    const a = this.area();
    const here = a.objects.filter((o) => o.board === h.board && o.x === h.x && o.y === h.y);
    const add = (o: Omit<StoryObject, 'id' | 'board' | 'x' | 'y'>) => {
      a.objects.push({ id: this.nextId('obj', this.allObjectIds()), board: h.board!, x: h.x, y: h.y, ...o });
    };
    switch (this.tool) {
      case 'black':
      case 'white':
        if (!here.length) add({ kind: this.tool });
        else if (here.every((o) => o.kind === 'black' || o.kind === 'white')) for (const o of here) o.kind = this.tool;
        break;
      case 'image':
        if (!here.length) add({ kind: 'image', image: this.imageChoice });
        break;
      case 'none':
        if (!here.length) add({ kind: 'none' });
        break;
      case 'erase':
        a.objects = a.objects.filter((o) => !here.includes(o));
        break;
    }
  }

  private gateUnder(h: Hit): StoryGate | null {
    const e = edgeAt(this.area(), h);
    if (!e || h.board === null) return null;
    return this.data.gates.find((g) => g.area === this.areaId && g.board === h.board && g.side === e.side && g.cells.includes(e.along)) ?? null;
  }

  private gateClick(h: Hit) {
    const a = this.area();
    const e = edgeAt(a, h);
    if (!e || h.board === null) {
      this.sel = null;
      return this.refresh();
    }
    const board = h.board;
    const existing = this.gateUnder(h);
    const selected = this.sel?.type === 'gate' ? this.data.gates.find((g) => g.id === (this.sel as { id: string }).id) : undefined;
    if (existing) {
      if (selected === existing) {
        if (existing.cells.length <= 1) return this.setStatus('出入口の最後の1マスは外せません（消すときは右の「出入口を消す」）');
        this.change((d) => {
          const g = d.gates.find((x) => x.id === existing.id)!;
          g.cells = g.cells.filter((c) => c !== e.along);
        });
      } else {
        this.sel = { type: 'gate', id: existing.id };
        this.refresh();
      }
      return;
    }
    if (selected && selected.area === a.id && selected.board === board && selected.side === e.side) {
      this.change((d) => {
        const g = d.gates.find((x) => x.id === selected.id)!;
        g.cells = [...g.cells, e.along].sort((p, q) => p - q);
      });
      return;
    }
    const id = this.nextId('gate', this.data.gates.map((g) => g.id));
    this.change((d) => {
      d.gates.push({ id, name: `${a.name}${boardGlyph(board)}の${SIDE_LABEL[e.side]}`, area: a.id, board, side: e.side, cells: [e.along], to: null });
    });
    this.sel = { type: 'gate', id };
    this.refresh();
  }

  // ---------------- オブジェクトの操作 ----------------
  private moveObjectTo(id: string, board: string, x: number, y: number) {
    this.change((d) => {
      const o = d.areas.find((a) => a.id === this.areaId)!.objects.find((q) => q.id === id);
      if (!o || (o.board === board && o.x === x && o.y === y)) return false;
      o.board = board;
      o.x = x;
      o.y = y;
    });
  }

  /** 1マスずらす（区域の中で隣の盤面へも移れる） */
  private nudgeObject(id: string, dx: number, dy: number) {
    const a = this.area();
    const o = a.objects.find((q) => q.id === id);
    if (!o) return;
    const world = new World(this.data).area(a.id);
    const w = world.toWorld(o.board, o.x, o.y);
    const l = w && world.locate({ wx: w.wx + dx, wy: w.wy + dy });
    if (!l) return this.setStatus('その先に盤面がありません');
    this.moveObjectTo(id, l.board, l.x, l.y);
  }

  private deleteObject(id: string) {
    this.change((d) => {
      const a = d.areas.find((x) => x.id === this.areaId)!;
      a.objects = a.objects.filter((o) => o.id !== id);
    });
  }

  private editObject(id: string, fn: (o: StoryObject) => void) {
    this.change((d) => {
      const o = d.areas.find((x) => x.id === this.areaId)!.objects.find((q) => q.id === id);
      if (!o) return false;
      fn(o);
    });
  }

  private renameObject(from: string, to: string) {
    if (to === from) return;
    if (!to || /\s/.test(to)) { this.setStatus('id は空白なしで書いてください'); return this.renderInspector(); }
    if (this.allObjectIds().includes(to)) { this.setStatus(`id「${to}」は既にあります`); return this.renderInspector(); }
    this.change((d) => {
      const o = d.areas.flatMap((a) => a.objects).find((q) => q.id === from);
      if (!o) return false;
      o.id = to;
      renameRefs(d, 'object', from, to);
    });
    this.sel = { type: 'object', id: to };
    this.refresh();
  }

  // ---------------- 出入口の操作 ----------------
  private deleteGate(id: string) {
    this.change((d) => {
      d.gates = d.gates.filter((g) => g.id !== id);
      for (const g of d.gates) if (g.to && 'gate' in g.to && g.to.gate === id) g.to = null;
    });
  }

  private setGateTarget(id: string, value: string, mutual: boolean) {
    this.change((d) => {
      const g = d.gates.find((x) => x.id === id)!;
      const old = g.to && 'gate' in g.to ? d.gates.find((x) => x.id === (g.to as { gate: string }).gate) : undefined;
      if (value.startsWith('gate:')) g.to = { gate: value.slice(5) };
      else if (value.startsWith('stage:')) g.to = { stage: value.slice(6) as StageId };
      else g.to = null;
      if (!mutual) return;
      // 前の相手がこちらへつながっていたら外す
      if (old && old.id !== value.slice(5) && old.to && 'gate' in old.to && old.to.gate === id) old.to = null;
      if (g.to && 'gate' in g.to) {
        const t = d.gates.find((x) => x.id === (g.to as { gate: string }).gate);
        if (t) {
          const tOld = t.to && 'gate' in t.to ? d.gates.find((x) => x.id === (t.to as { gate: string }).gate) : undefined;
          if (tOld && tOld.id !== id && tOld.to && 'gate' in tOld.to && tOld.to.gate === t.id) tOld.to = null;
          t.to = { gate: id };
        }
      }
    });
  }

  // ---------------- 右の設定 ----------------
  private renderInspector() {
    const box = $('#inspector');
    const title = $('#insp-title');
    const s = this.sel;
    const a = this.area();
    if (s?.type === 'object') {
      const o = a.objects.find((x) => x.id === s.id);
      if (o) { title.textContent = 'オブジェクト'; return fill(box, this.objectInspector(o)); }
    }
    if (s?.type === 'gate') {
      const g = this.data.gates.find((x) => x.id === s.id);
      if (g) { title.textContent = '出入口'; return fill(box, this.gateInspector(g)); }
    }
    if (s?.type === 'cell') { title.textContent = 'マス'; return fill(box, this.cellInspector(s.board, s.x, s.y)); }
    if (s?.type === 'board') { title.textContent = `盤面${boardGlyph(s.board)}`; return fill(box, this.boardInspector(s.board)); }
    title.textContent = '選んでいるもの';
    const st = this.data.start;
    const sa = this.data.areas.find((x) => x.id === st.area);
    fill(box, [
      el('p', { class: 'hint', text: '図のマス・オブジェクト・出入口、左の盤面の並びの盤面を押すと、ここで設定を変えられます。' }),
      el('p', { class: 'ed-note', text: `開始位置：${sa?.name ?? '?'}・盤面${boardGlyph(st.board)} (${st.x}, ${st.y})、${st.facing === 'left' ? '左' : '右'}向き` }),
      st.area !== a.id ? button('開始位置の区域を開く', () => { this.areaId = st.area; this.sel = { type: 'cell', board: st.board, x: st.x, y: st.y }; this.refresh(); }) : null,
    ]);
  }

  private objectInspector(o: StoryObject): Kid[] {
    const kindSel = el('select', { onchange: (e: Event) => this.editObject(o.id, (q) => {
      q.kind = (e.target as HTMLSelectElement).value as ObjectKind;
      if (q.kind === 'image') q.image ??= this.imageChoice;
      else { delete q.image; delete q.facing; }
    }) }, ...(['black', 'white', 'image', 'none'] as ObjectKind[]).map((k) => el('option', { value: k, text: KIND_LABEL[k], selected: o.kind === k })));
    const out: Kid[] = [field('種類', kindSel)];
    if (o.kind === 'image') {
      const preview = el('canvas', { width: 64, height: 64, class: 'ed-preview' });
      const sp = o.image ? uniqueSprite(o.image) : undefined;
      if (sp) {
        const k = 60 / Math.max(sp.w, sp.h), x = preview.getContext('2d')!;
        if (o.facing === 'left') { x.translate(64, 0); x.scale(-1, 1); }
        x.drawImage(sp.src, 32 - (sp.w * k) / 2, 32 - (sp.h * k) / 2, sp.w * k, sp.h * k);
      }
      const known = !!o.image && this.images.includes(o.image);
      out.push(
        el('div', { class: 'ed-image-row' }, preview, el('div', {},
          field('画像', el('select', { onchange: (e: Event) => this.editObject(o.id, (q) => { q.image = (e.target as HTMLSelectElement).value; }) },
            ...(known ? [] : [el('option', { value: o.image ?? '', text: `（見つからない：${o.image ?? ''}）`, selected: true })]),
            ...this.images.map((n) => el('option', { value: n, text: n, selected: n === o.image })))),
          field('向き', el('select', { onchange: (e: Event) => this.editObject(o.id, (q) => {
            if ((e.target as HTMLSelectElement).value === 'left') q.facing = 'left';
            else delete q.facing;
          }) }, el('option', { value: 'right', text: '右', selected: o.facing !== 'left' }), el('option', { value: 'left', text: '左', selected: o.facing === 'left' }))),
        )),
      );
    }
    const solidDefault = o.kind !== 'none';
    out.push(
      el('label', { class: 'ed-check' }, el('input', { type: 'checkbox', checked: isSolid(o), onchange: (e: Event) => this.editObject(o.id, (q) => {
        const v = (e.target as HTMLInputElement).checked;
        if (v === solidDefault) delete q.solid;
        else q.solid = v;
      }) }), `ぶつかる（進めない）${solidDefault ? '' : '　※透明は通常ぶつからない'}`),
      field('名前', el('input', { type: 'text', value: o.name ?? '', placeholder: '（任意。見分けるため）', onchange: (e: Event) => this.editObject(o.id, (q) => {
        const v = (e.target as HTMLInputElement).value.trim();
        if (v) q.name = v;
        else delete q.name;
      }) })),
      field('id', el('input', { type: 'text', value: o.id, onchange: (e: Event) => this.renameObject(o.id, (e.target as HTMLInputElement).value.trim()) })),
      el('p', { class: 'hint', text: 'id は後でイベントからこのオブジェクトを指すのに使います。' }),
      el('div', { class: 'ed-note' }, `場所：盤面${boardGlyph(o.board)} (${o.x}, ${o.y})`),
      el('div', { class: 'ed-nudge' },
        el('span', { text: '1マスずらす' }),
        button('←', () => this.nudgeObject(o.id, -1, 0)), button('↑', () => this.nudgeObject(o.id, 0, -1)),
        button('↓', () => this.nudgeObject(o.id, 0, 1)), button('→', () => this.nudgeObject(o.id, 1, 0))),
    );
    out.push(...this.objectEventsPart(o));
    out.push(...this.objectRoutePart(o));
    out.push(el('div', { class: 'ed-row' }, button('このオブジェクトを消す', () => this.deleteObject(o.id), 'danger')));
    return out;
  }

  // ---------------- イベント・出現条件（段階2） ----------------
  private objectEventsPart(o: StoryObject): Kid[] {
    const appear = structuredClone(o.appear ?? []);
    const evs = o.events ?? [];
    return [
      el('h4', { class: 'ed-sub-head', text: '出現' }),
      el('label', { class: 'ed-check' }, el('input', { type: 'checkbox', checked: !!o.hidden, onchange: (e: Event) => this.editObject(o.id, (q) => {
        if ((e.target as HTMLInputElement).checked) q.hidden = true;
        else delete q.hidden;
      }) }), '最初は置かない（イベントの「オブジェクトを置く」で出す）'),
      el('div', { class: 'ed-label', text: '出現条件（すべて満たすときだけある）' }),
      condEditor(appear, this.data, () => this.editObject(o.id, (q) => {
        if (appear.length) q.appear = structuredClone(appear);
        else delete q.appear;
      }), '条件なし（いつもある）'),
      el('h4', { class: 'ed-sub-head', text: `イベント（${evs.length}）` }),
      ...evs.map((ev, i) => el('div', { class: 'ev-item' },
        el('button', { type: 'button', class: 'ev-item-main', onclick: () => this.editEvent(o, i) },
          el('b', { text: ev.name || ev.id }), el('small', { text: `${triggerSummary(ev.trigger)}${ev.conds.length ? '・条件あり' : ''}・処理 ${ev.commands.length}` })),
        el('div', { class: 'ev-item-buttons' },
          button('↑', () => this.moveEvent(o.id, i, -1), 'small', i === 0),
          button('↓', () => this.moveEvent(o.id, i, 1), 'small', i === evs.length - 1)))),
      el('div', { class: 'ed-row' }, button('イベントを足す', () => this.editEvent(o, -1))),
      evs.length > 1 ? el('p', { class: 'hint', text: '同じ時に起きるイベントが複数あるときは、上のものから順に起きます（話しかけるイベントは、起こせるもののうち一番上の1つ）。' }) : null,
    ];
  }

  // ---------------- 移動ルート（段階3） ----------------
  private objectRoutePart(o: StoryObject): Kid[] {
    const head = el('h4', { class: 'ed-sub-head', text: '移動ルート' });
    const r = o.route;
    if (!r) {
      return [head, el('div', { class: 'ed-row' }, button('移動ルートを付ける', () => this.editObject(o.id, (q) => { q.route = { loop: true, speed: DEFAULT_ROUTE_SPEED, steps: [] }; })))];
    }
    const edit = (fn: (rr: Route) => void) => this.editObject(o.id, (q) => { if (q.route) fn(q.route); });
    const addStep = (st: RouteStep) => edit((rr) => {
      const last = rr.steps[rr.steps.length - 1];
      // 同じ向きへ続けて動くときは、マスの数を増やす
      if (st.type === 'move' && last?.type === 'move' && last.dx === st.dx && last.dy === st.dy && last.n < 99) last.n++;
      else rr.steps.push(st);
    });
    const num = (value: number, min: number, max: number, set: (v: number) => void) => el('input', { type: 'number', class: 'ed-num', value, min, max, onchange: (e: Event) => {
      const v = Math.round(Number((e.target as HTMLInputElement).value));
      set(Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : min);
    } });
    const speedKnown = SPEED_PRESETS.some(([v]) => v === r.speed);
    const pad = el('div', { class: 'route-pad' }, ...[[-1, -1], [0, -1], [1, -1], [-1, 0], null, [1, 0], [-1, 1], [0, 1], [1, 1]].map((d) => d
      ? button(DIR_GLYPH[`${d[0]},${d[1]}`], () => addStep({ type: 'move', dx: d[0], dy: d[1], n: 1 }), 'route-dir')
      : button('待つ', () => addStep({ type: 'wait', ms: 1000 }), 'route-wait')));
    return [
      head,
      field('繰り返し', el('select', { onchange: (e: Event) => edit((rr) => { rr.loop = (e.target as HTMLSelectElement).value === 'loop'; }) },
        el('option', { value: 'loop', text: '最後まで進んだら最初から繰り返す', selected: r.loop }),
        el('option', { value: 'once', text: '1回だけ（最後の位置で止まる）', selected: !r.loop }))),
      field('速さ（1マス動くのにかかる時間）', el('div', { class: 'ed-row' },
        el('select', { onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; if (v) edit((rr) => { rr.speed = +v; }); } },
          ...SPEED_PRESETS.map(([v, l]) => el('option', { value: v, text: `${l}（${v}ms）`, selected: v === r.speed })),
          speedKnown ? null : el('option', { value: '', text: `その他（${r.speed}ms）`, selected: true })),
        num(r.speed, 50, 10000, (v) => edit((rr) => { rr.speed = v; })), 'ms')),
      el('div', { class: 'ed-label', text: '歩（上から順に）' }),
      r.steps.length ? el('ol', { class: 'route-steps' }, ...r.steps.map((st, i) => el('li', {},
        st.type === 'move' ? el('span', { class: 'route-step' }, `${DIR_GLYPH[`${st.dx},${st.dy}`]} へ`, num(st.n, 1, 99, (v) => edit((rr) => { (rr.steps[i] as { n: number }).n = v; })), 'マス')
          : st.type === 'wait' ? el('span', { class: 'route-step' }, '待つ', num(st.ms, 0, 600000, (v) => edit((rr) => { (rr.steps[i] as { ms: number }).ms = v; })), 'ms')
            : el('span', { class: 'route-step' }, el('select', { onchange: (e: Event) => edit((rr) => { (rr.steps[i] as { facing: string }).facing = (e.target as HTMLSelectElement).value; }) },
              el('option', { value: 'left', text: '左を向く', selected: st.facing === 'left' }), el('option', { value: 'right', text: '右を向く', selected: st.facing === 'right' }))),
        el('span', { class: 'route-step-buttons' },
          button('↑', () => edit((rr) => { [rr.steps[i - 1], rr.steps[i]] = [rr.steps[i], rr.steps[i - 1]]; }), 'small', i === 0),
          button('↓', () => edit((rr) => { [rr.steps[i + 1], rr.steps[i]] = [rr.steps[i], rr.steps[i + 1]]; }), 'small', i === r.steps.length - 1),
          button('×', () => edit((rr) => { rr.steps.splice(i, 1); }), 'small'))))) : el('div', { class: 'ed-note', text: 'まだ歩がありません。下のボタンで足してください。' }),
      el('div', { class: 'route-add' }, pad, el('div', { class: 'route-add-side' },
        button('左を向く', () => addStep({ type: 'face', facing: 'left' }), 'small'),
        button('右を向く', () => addStep({ type: 'face', facing: 'right' }), 'small'),
        el('p', { class: 'hint', text: '矢印で1マス動く歩を足します（同じ向きが続くとマスの数が増えます）。図の水色の線が道筋です。' }))),
      el('p', { class: 'hint', text: 'プレイヤーがこの区域にいる間だけ進みます（進み具合はセーブに残ります）。ぶつかるオブジェクトは、プレイヤーや他のぶつかるオブジェクトのいるマスへは、空くまで待ってから進みます。盤面の無い所へ出る移動は飛ばします。左右へ動くと、その向きを向きます。「他のオブジェクトの自律的な動きを止める」イベントの間は止まります。' }),
      el('div', { class: 'ed-row' }, button('移動ルートを外す', () => this.editObject(o.id, (q) => { delete q.route; }), 'small danger')),
    ];
  }

  private moveEvent(objId: string, i: number, dir: number) {
    this.editObject(objId, (q) => {
      const l = q.events!;
      const j = i + dir;
      if (j < 0 || j >= l.length) return;
      [l[i], l[j]] = [l[j], l[i]];
    });
  }

  /** イベントの編集画面を開く（index が -1 なら新しく足す） */
  private editEvent(o: StoryObject, index: number) {
    const isNew = index < 0;
    const used = allEventIds(this.data);
    const ev: StoryEvent = isNew ? newEvent(this.nextId('ev', used)) : o.events![index];
    const others = new Set(used);
    if (!isNew) others.delete(ev.id);
    new EventEditor({
      data: this.data, area: this.area(), obj: o, otherEventIds: others,
      onDone: (next) => this.editObject(o.id, (q) => {
        q.events ??= [];
        if (isNew) q.events.push(next);
        else q.events[index] = next;
      }),
      onDelete: isNew ? undefined : () => this.editObject(o.id, (q) => {
        q.events!.splice(index, 1);
        if (!q.events!.length) delete q.events;
      }),
      onCancel: () => {},
    }, ev);
  }

  // ---------------- キャラクター・フラグ（段階2） ----------------
  private openCharacters() {
    const d = this.data;
    const rerender = () => this.openCharacters();
    const edit = (fn: (dd: StoryData) => void) => { this.change((dd) => { fn(dd); }); rerender(); };
    const imageSel = (value: string, onchange: (v: string) => void) => el('select', { onchange: (e: Event) => onchange((e.target as HTMLSelectElement).value) },
      ...(this.images.includes(value) ? [] : [el('option', { value, text: value ? `（見つからない：${value}）` : '（画像を選ぶ）', selected: true })]),
      ...this.images.map((n) => el('option', { value: n, text: n, selected: n === value })));
    const thumb = (image: string) => {
      const c = el('canvas', { width: 48, height: 48, class: 'ed-preview small' });
      const sp = uniqueSprite(image);
      if (sp) {
        const k = 46 / Math.max(sp.w, sp.h);
        c.getContext('2d')!.drawImage(sp.src, 24 - (sp.w * k) / 2, 47 - sp.h * k, sp.w * k, sp.h * k);
      }
      return c;
    };
    const body: Kid[] = [
      el('p', { class: 'hint', text: '立ち絵に使うキャラクターと、その差分（表情などの違い。差分ごとに unique 画像を1つ）を決めます。テキストの「発言者」がキャラクターの名前と同じとき、その立ち絵が発言者になります（跳ねる・他が暗くなる）。' }),
      ...d.characters.map((ch, ci) => el('div', { class: 'char-card' },
        el('div', { class: 'char-head' },
          field('名前', el('input', { type: 'text', value: ch.name, onchange: (e: Event) => edit((dd) => { dd.characters[ci].name = (e.target as HTMLInputElement).value.trim(); }) })),
          field('id', el('input', { type: 'text', value: ch.id, onchange: (e: Event) => {
            const to = (e.target as HTMLInputElement).value.trim();
            if (!to || /\s/.test(to) || d.characters.some((x, k) => k !== ci && x.id === to)) { this.setStatus('id は空白なしで、他と重ならないように書いてください'); return rerender(); }
            edit((dd) => { renameRefs(dd, 'character', dd.characters[ci].id, to); dd.characters[ci].id = to; });
          } })),
          button('消す', () => edit((dd) => { dd.characters.splice(ci, 1); }), 'small danger')),
        countRefs(d, 'character', ch.id) ? el('div', { class: 'hint', text: `イベントの処理 ${countRefs(d, 'character', ch.id)} か所で使われています。` }) : null,
        ...ch.variants.map((v, vi) => el('div', { class: 'char-variant' }, thumb(v.image),
          el('input', { type: 'text', value: v.id, placeholder: '差分の名前', onchange: (e: Event) => {
            const to = (e.target as HTMLInputElement).value.trim();
            if (!to || ch.variants.some((x, k) => k !== vi && x.id === to)) { this.setStatus('差分の名前は空にせず、同じキャラクターの中で重ならないように書いてください'); return rerender(); }
            edit((dd) => {
              const c = dd.characters[ci], from = c.variants[vi].id;
              c.variants[vi].id = to;
              for (const a of dd.areas) for (const o of a.objects) for (const e of o.events ?? []) for (const cmd of walkCommands(e.commands)) {
                if ((cmd.type === 'show' || cmd.type === 'change') && cmd.character === c.id && cmd.variant === from) cmd.variant = to;
              }
            });
          } }),
          imageSel(v.image, (img) => edit((dd) => { dd.characters[ci].variants[vi].image = img; })),
          button('×', () => edit((dd) => { dd.characters[ci].variants.splice(vi, 1); }), 'small'))),
        button('＋差分', () => edit((dd) => {
          const c = dd.characters[ci];
          let n = c.variants.length + 1, id = c.variants.length ? `差分${n}` : '通常';
          while (c.variants.some((x) => x.id === id)) id = `差分${++n}`;
          c.variants.push({ id, image: c.variants[c.variants.length - 1]?.image ?? this.images[0] ?? '' });
        }), 'small'))),
      button('＋キャラクターを足す', () => edit((dd) => {
        const id = this.nextId('chara', dd.characters.map((c) => c.id));
        dd.characters.push({ id, name: `キャラクター${dd.characters.length + 1}`, variants: [{ id: '通常', image: this.images[0] ?? '' }] });
      })),
      el('p', { class: 'hint', text: '立ち絵の画像は、今は unique 画像の中から選びます（立ち絵専用の画像は後で足せるようにします）。' }),
    ];
    this.dialog('キャラクター', body, [{ label: '閉じる' }], true);
  }

  private openFlags() {
    const d = this.data;
    const rerender = () => this.openFlags();
    const edit = (fn: (dd: StoryData) => void) => { this.change((dd) => { fn(dd); }); rerender(); };
    const body: Kid[] = [
      el('p', { class: 'hint', text: 'フラグは ON／OFF の印です。イベントの処理「フラグの ON／OFF」で切り替え、イベントの実行の条件・条件分岐・オブジェクトの出現条件で使います。最初はすべて OFF です。' }),
      ...d.flags.map((f, i) => el('div', { class: 'flag-row' },
        el('input', { type: 'text', value: f.name, placeholder: '名前', onchange: (e: Event) => edit((dd) => { dd.flags[i].name = (e.target as HTMLInputElement).value.trim() || dd.flags[i].id; }) }),
        el('input', { type: 'text', value: f.id, class: 'flag-id', title: 'id', onchange: (e: Event) => {
          const to = (e.target as HTMLInputElement).value.trim();
          if (!to || /\s/.test(to) || d.flags.some((x, k) => k !== i && x.id === to)) { this.setStatus('id は空白なしで、他と重ならないように書いてください'); return rerender(); }
          edit((dd) => { renameRefs(dd, 'flag', dd.flags[i].id, to); dd.flags[i].id = to; });
        } }),
        el('small', { text: `${countRefs(d, 'flag', f.id)} か所` }),
        button('×', () => edit((dd) => { dd.flags.splice(i, 1); }), 'small'))),
      d.flags.length ? el('div', { class: 'hint', text: '左が名前、右が id です。' }) : null,
      button('＋フラグを足す', () => edit((dd) => {
        const id = this.nextId('flag', dd.flags.map((f) => f.id));
        dd.flags.push({ id, name: `フラグ${dd.flags.length + 1}` });
      })),
    ];
    this.dialog('フラグ', body, [{ label: '閉じる' }], true);
  }

  private openShops() {
    const d = this.data;
    const rerender = () => this.openShops();
    const edit = (fn: (dd: StoryData) => void) => { this.change((dd) => { fn(dd); }); rerender(); };
    const kindOpts = PLACEABLE_IDS.map((k) => el('option', { value: k, text: PIECES[k].name }));
    const abilityOpts = (cur: string) => [
      ...(abilityById(cur) ? [] : [el('option', { value: cur, text: cur ? `（まだ無い：${cur}）` : '（アビリティを選ぶ）', selected: true })]),
      ...allAbilities().map((a) => el('option', { value: a.id, text: `${a.name}（${a.group}）`, selected: a.id === cur })),
    ];
    const itemRow = (si: number, ii: number, it: ShopItem) => {
      const conds = structuredClone(it.conds);
      const pick = it.type === 'piece'
        ? el('select', { onchange: (e: Event) => edit((dd) => { (dd.shops[si].items[ii] as Extract<ShopItem, { type: 'piece' }>).kind = (e.target as HTMLSelectElement).value; }) },
          ...kindOpts.map((o) => { const c = o.cloneNode(true) as HTMLOptionElement; c.selected = c.value === it.kind; return c; }))
        : it.type === 'ability'
          ? el('select', { onchange: (e: Event) => edit((dd) => { (dd.shops[si].items[ii] as Extract<ShopItem, { type: 'ability' }>).ability = (e.target as HTMLSelectElement).value; }) }, ...abilityOpts(it.ability))
          : el('select', { onchange: (e: Event) => edit((dd) => { (dd.shops[si].items[ii] as Extract<ShopItem, { type: 'abilityGroup' }>).group = (e.target as HTMLSelectElement).value; }) },
            ...(abilityGroups().includes(it.group) ? [] : [el('option', { value: it.group, text: it.group ? `（まだ無い：${it.group}）` : '（分類を選ぶ）', selected: true })]),
            ...abilityGroups().map((g) => el('option', { value: g, text: `${g}（${abilitiesOfGroup(g).length}）`, selected: g === it.group })));
      const items = d.shops[si].items;
      return el('div', { class: 'shop-item-row' },
        el('div', { class: 'shop-item-head' },
          el('b', { text: it.type === 'piece' ? '駒' : it.type === 'ability' ? 'アビリティ' : '分類' }), pick,
          button('↑', () => edit((dd) => { const l = dd.shops[si].items; [l[ii - 1], l[ii]] = [l[ii], l[ii - 1]]; }), 'small', ii === 0),
          button('↓', () => edit((dd) => { const l = dd.shops[si].items; [l[ii + 1], l[ii]] = [l[ii], l[ii + 1]]; }), 'small', ii === items.length - 1),
          button('×', () => edit((dd) => { dd.shops[si].items.splice(ii, 1); }), 'small')),
        el('div', { class: 'ed-label', text: '並ぶ条件（すべて満たすときだけ並ぶ）' }),
        condEditor(conds, this.data, () => this.change((dd) => { dd.shops[si].items[ii].conds = structuredClone(conds); }), '条件なし（いつも並ぶ）'));
    };
    const body: Kid[] = [
      el('p', { class: 'hint', text: '店は、イベントの処理「店を開く」で開きます。品は駒（買うと常駐駒に加わる）・アビリティ（買うと手持ちに加わる）・アビリティの分類（その分類のアビリティをすべて並べる）で、並ぶ条件を満たすものだけが並びます。値段は品ごとに決まっていて、同じものを買うたびに上がります。駒は、一度手に入れたことのある駒種（常駐駒にいる駒種）だけが並び、同じ駒種を4体まで買えます。付けられる駒種が決まっているアビリティは、その駒種が常駐駒にいるときだけ並びます。' }),
      ...d.shops.map((sh, si) => el('div', { class: 'char-card' },
        el('div', { class: 'char-head' },
          field('名前', el('input', { type: 'text', value: sh.name, onchange: (e: Event) => edit((dd) => { dd.shops[si].name = (e.target as HTMLInputElement).value.trim() || dd.shops[si].id; }) })),
          field('id', el('input', { type: 'text', value: sh.id, onchange: (e: Event) => {
            const to = (e.target as HTMLInputElement).value.trim();
            if (!to || /\s/.test(to) || d.shops.some((x, k) => k !== si && x.id === to)) { this.setStatus('id は空白なしで、他と重ならないように書いてください'); return rerender(); }
            edit((dd) => { renameRefs(dd, 'shop', dd.shops[si].id, to); dd.shops[si].id = to; });
          } })),
          button('消す', () => edit((dd) => { dd.shops.splice(si, 1); }), 'small danger')),
        countRefs(d, 'shop', sh.id) ? el('div', { class: 'hint', text: `イベントの処理 ${countRefs(d, 'shop', sh.id)} か所で使われています。` }) : null,
        ...sh.items.map((it, ii) => itemRow(si, ii, it)),
        el('div', { class: 'ed-row' },
          button('＋駒', () => edit((dd) => { dd.shops[si].items.push({ type: 'piece', kind: 'FU', conds: [] }); }), 'small'),
          button('＋アビリティ', () => edit((dd) => { dd.shops[si].items.push({ type: 'ability', ability: allAbilities()[0]?.id ?? '', conds: [] }); }), 'small'),
          button('＋アビリティの分類', () => edit((dd) => { dd.shops[si].items.push({ type: 'abilityGroup', group: abilityGroups()[0] ?? '', conds: [] }); }), 'small')))),
      button('＋店を足す', () => edit((dd) => {
        const id = this.nextId('shop', dd.shops.map((x) => x.id));
        dd.shops.push({ id, name: `店${dd.shops.length + 1}`, items: [] });
      })),
      allAbilities().length ? null : el('p', { class: 'hint', text: 'アビリティはまだ1つもありません（順に足していきます）。今は駒だけを並べられます。' }),
    ];
    this.dialog('店', body, [{ label: '閉じる' }], true);
  }

  private gateInspector(g: StoryGate): Kid[] {
    const a = this.data.areas.find((x) => x.id === g.area);
    const value = !g.to ? '' : 'gate' in g.to ? `gate:${g.to.gate}` : `stage:${g.to.stage}`;
    const mutual = el('input', { type: 'checkbox', checked: true });
    const others = this.data.gates.filter((x) => x.id !== g.id);
    const groups = this.data.areas.map((ar) => {
      const list = others.filter((x) => x.area === ar.id);
      return list.length ? el('optgroup', { label: ar.name }, ...list.map((x) => el('option', { value: `gate:${x.id}`, text: `${x.name}`, selected: value === `gate:${x.id}` }))) : null;
    });
    const target = el('select', { onchange: (e: Event) => this.setGateTarget(g.id, (e.target as HTMLSelectElement).value, mutual.checked) },
      el('option', { value: '', text: '（どこにもつながらない）', selected: value === '' }),
      ...groups,
      el('optgroup', { label: 'ステージ' }, ...STAGES.map((s) => el('option', { value: `stage:${s.id}`, text: stageTitle(s), selected: value === `stage:${s.id}` }))),
    );
    const partner = g.to && 'gate' in g.to ? this.data.gates.find((x) => x.id === (g.to as { gate: string }).gate) : undefined;
    return [
      field('名前', el('input', { type: 'text', value: g.name, onchange: (e: Event) => {
        const v = (e.target as HTMLInputElement).value.trim();
        if (!v) return this.renderInspector();
        this.change((d) => { d.gates.find((x) => x.id === g.id)!.name = v; });
      } })),
      el('div', { class: 'ed-note' }, `場所：${a?.name ?? '?'}・盤面${boardGlyph(g.board)}の${SIDE_LABEL[g.side]}の辺、${g.cells.map((c) => c).join('・')} 番目のマス（${g.side === 'left' || g.side === 'right' ? '上' : '左'}から0で数える）`),
      el('p', { class: 'hint', text: '「出入口」の道具で、同じ辺のマスを押すと足し、この出入口のマスを押すと外します。' }),
      field('つながる先', target),
      el('label', { class: 'ed-check' }, mutual, '相手の出入口もこちらへつなぐ'),
      el('p', { class: 'hint', text: 'マスの数が違うときは、並び順で対応させます（余りは最後のマスへ）。ステージにつながる出入口の白い碁石は、当面、そのステージが解放されると退きます。' }),
      el('div', { class: 'ed-row' },
        partner ? button('つながる先を開く', () => { this.areaId = partner.area; this.sel = { type: 'gate', id: partner.id }; this.refresh(); }) : null,
        button('出入口を消す', () => this.deleteGate(g.id), 'danger')),
      el('p', { class: 'hint', text: `id：${g.id}` }),
    ];
  }

  /** 開始時の操作キャラクターの見た目（空なら既定の見た目） */
  private startLookField(): HTMLElement {
    const look = this.data.start.look;
    const known = !look || this.images.includes(look);
    return el('div', {},
      field('開始時の見た目', el('select', { onchange: (e: Event) => this.change((d) => {
        const v = (e.target as HTMLSelectElement).value;
        if (v) d.start.look = v;
        else delete d.start.look;
      }) },
        el('option', { value: '', text: `（既定：${PLAYER_LOOK}）`, selected: !look }),
        ...(known ? [] : [el('option', { value: look, text: `（見つからない：${look}）`, selected: true })]),
        ...this.images.map((n) => el('option', { value: n, text: n, selected: n === look })))),
      el('p', { class: 'ed-note', text: '「はじめから」で始めた直後の操作キャラクターの見た目です（テストプレイにも使います）。ゲーム中はイベントの処理「操作キャラクターの見た目を変える」で変えられます。' }));
  }

  private cellInspector(board: string, x: number, y: number): Kid[] {
    const a = this.area();
    const st = this.data.start;
    const isStart = st.area === a.id && st.board === board && st.x === x && st.y === y;
    const out: Kid[] = [el('div', { class: 'ed-note' }, `${a.name}・盤面${boardGlyph(board)} (${x}, ${y})`)];
    if (isStart) {
      out.push(el('p', { class: 'ed-note', text: 'ここが「はじめから」の開始位置です。' }),
        field('開始時の向き', el('select', { onchange: (e: Event) => this.change((d) => { d.start.facing = (e.target as HTMLSelectElement).value === 'left' ? 'left' : 'right'; }) },
          el('option', { value: 'right', text: '右', selected: st.facing === 'right' }), el('option', { value: 'left', text: '左', selected: st.facing === 'left' }))),
        this.startLookField());
    } else {
      out.push(el('div', { class: 'ed-row' }, button('ここを開始位置にする', () => this.change((d) => { d.start = { ...d.start, area: a.id, board, x, y }; }))));
    }
    out.push(el('div', { class: 'ed-row' }, button('ここからテストプレイ', () => { this.testOpts.from = 'cell'; this.openTestSetup(); })));
    return out;
  }

  private boardInspector(id: string): Kid[] {
    const a = this.area();
    const n = a.objects.filter((o) => o.board === id).length;
    const sources = this.data.areas.flatMap((ar) => ar.layout.flat().filter((b): b is string => b !== null && !(ar.id === a.id && b === id)).map((b) => ({ area: ar, board: b })));
    const src = el('select', {}, ...sources.map((s) => el('option', { value: `${s.area.id}\u0000${s.board}`, text: `${s.area.name}・盤面${boardGlyph(s.board)}` })));
    return [
      field('名前', el('input', { type: 'text', value: id, onchange: (e: Event) => this.renameBoard(id, (e.target as HTMLInputElement).value.trim()) })),
      el('div', { class: 'ed-note' }, `オブジェクト ${n} 個`),
      el('div', { class: 'ed-row' }, button('外周を黒い碁石で埋める', () => this.fillBorder(id)), button('盤面を空にする', () => this.clearBoard(id))),
      el('p', { class: 'hint', text: '外周を埋めるとき、出入口のマスと既に何かあるマスは空けておきます。' }),
      el('div', { class: 'ed-row' }, src, button('の中身を写す', () => {
        const [ar, b] = src.value.split('\u0000');
        if (!ar) return;
        this.confirm('盤面の中身を写す', `盤面${boardGlyph(id)}の今のオブジェクトを消して、選んだ盤面のオブジェクトを写します（出入口は写しません）。`, '写す', () => this.copyBoard(id, ar, b));
      })),
      el('div', { class: 'ed-nudge' },
        el('span', { text: '並びの中で動かす' }),
        button('←', () => this.moveBoard(id, -1, 0)), button('↑', () => this.moveBoard(id, 0, -1)),
        button('↓', () => this.moveBoard(id, 0, 1)), button('→', () => this.moveBoard(id, 1, 0))),
      el('p', { class: 'hint', text: '隣に盤面があれば入れ替わります。並びが変わると、盤面どうしのつながり方が変わります。' }),
      el('div', { class: 'ed-row' }, button('この盤面を消す', () => this.deleteBoard(id), 'danger')),
    ];
  }

  // ---------------- 確認 ----------------
  private renderIssues() {
    const names = new Set(this.images);
    const issues = checkStory(this.data);
    for (const a of this.data.areas) for (const o of a.objects) {
      if (o.kind === 'image' && (!o.image || !names.has(o.image))) issues.push({ level: 'warning', text: `${a.name}・盤面${boardGlyph(o.board)} (${o.x}, ${o.y}) の画像「${o.image ?? ''}」が見つかりません` });
    }
    const ul = $('#issues');
    if (!issues.length) return ul.replaceChildren(el('li', { class: 'ok', text: '気になる点はありません' }));
    const mark = { error: '✕', warning: '！', info: '・' } as const;
    ul.replaceChildren(...issues.map((i) => el('li', { class: i.level }, el('span', { class: 'mark', text: mark[i.level] }), i.text)));
  }

  // ---------------- 提出・保存 ----------------
  private renderSave() {
    fill($('#save-status'), [
      el('div', { text: this.draftSavedAt ? `下書き：このブラウザに自動保存（${timeLabel(this.draftSavedAt)}）` : '下書き：まだ保存していません' }),
      el('div', { text: this.submitted ? `前回の提出：${timeLabel(this.submitted)}` : '前回の提出：なし（または確認中）' }),
      this.submitMsg ? el('div', { class: 'ed-submit-msg', text: this.submitMsg }) : null,
      el('p', { class: 'hint', text: '「提出」すると、作ったデータをこのページの保存場所に送ります。チャットで「提出した」と伝えてもらえれば、それをゲームに取り込みます。' }),
    ]);
  }

  private submit() {
    const issues = checkStory(this.data);
    const errors = issues.filter((i) => i.level === 'error');
    const go = async () => {
      this.writeDraft();
      this.submitMsg = '提出しています…';
      this.renderSave();
      try {
        const info = await submitStory(serializeStory(this.data));
        this.submitted = info.savedAt;
        this.submitMsg = `提出しました（${timeLabel(info.savedAt)}）。チャットで「提出した」と伝えてください。`;
      } catch (e) {
        this.submitMsg = (e as Error).message;
      }
      this.renderSave();
    };
    this.confirm('提出', errors.length
      ? `確認で ✕ が ${errors.length} 件あります（${errors[0].text}${errors.length > 1 ? ' など' : ''}）。このまま提出しますか？`
      : '今のストーリーデータを提出します。前回の提出は置き換わります。', '提出する', () => { void go(); });
  }

  private async exportFile() {
    try {
      const r = await downloadText('story.json', serializeStory(this.data));
      this.setStatus(r === 'saved' ? 'story.json を書き出しました' : '書き出しをやめました');
    } catch (e) {
      this.setStatus((e as Error).message);
    }
  }

  private importFile(input: HTMLInputElement) {
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    void f.text().then((text) => {
      let d: StoryData;
      try { d = parseStory(text); } catch (e) { return this.alert('読み込めませんでした', (e as Error).message); }
      this.confirm('読み込み', `「${f.name}」の内容で、今の編集内容を置き換えます（元に戻すで戻せます）。`, '置き換える', () => this.replaceData(d, `${f.name} を読み込みました`));
    });
  }

  // ---------------- テストプレイ ----------------
  private openTestSetup() {
    const s = this.sel;
    const a = this.area();
    const world = new World(parseStory(structuredClone(this.data)));
    const cellOk = s?.type === 'cell';
    if (!cellOk && this.testOpts.from === 'cell') this.testOpts.from = 'start';
    const radio = (v: 'start' | 'cell', label: string, disabled = false) => el('label', { class: 'ed-check' },
      el('input', { type: 'radio', name: 'test-from', value: v, checked: this.testOpts.from === v, disabled, onchange: () => { this.testOpts.from = v; } }), label);
    const st = this.data.start;
    const stArea = this.data.areas.find((x) => x.id === st.area);
    const body: Kid[] = [
      el('div', { class: 'ed-label', text: 'どこから始めるか' }),
      radio('start', `開始位置から（${stArea?.name ?? '?'}・盤面${boardGlyph(st.board)} (${st.x}, ${st.y})）`),
      radio('cell', cellOk ? `選んでいるマスから（${a.name}・盤面${boardGlyph(s.board)} (${s.x}, ${s.y})）` : '選んでいるマスから（「選ぶ」でマスを選ぶと使えます）', !cellOk),
      el('div', { class: 'ed-label', text: 'クリア済みとして扱うステージ' }),
      el('div', { class: 'ed-stage-list' }, ...STAGES.map((sd) => el('label', { class: 'ed-check' },
        el('input', { type: 'checkbox', checked: this.testOpts.cleared.has(sd.id), onchange: (e: Event) => {
          if ((e.target as HTMLInputElement).checked) this.testOpts.cleared.add(sd.id);
          else this.testOpts.cleared.delete(sd.id);
        } }), stageTitle(sd)))),
      el('div', { class: 'ed-label', text: '最初から ON にするフラグ' }),
      this.data.flags.length ? el('div', { class: 'ed-stage-list' }, ...this.data.flags.map((f) => el('label', { class: 'ed-check' },
        el('input', { type: 'checkbox', checked: this.testOpts.flags.has(f.id), onchange: (e: Event) => {
          if ((e.target as HTMLInputElement).checked) this.testOpts.flags.add(f.id);
          else this.testOpts.flags.delete(f.id);
        } }), f.name))) : el('p', { class: 'ed-note', text: 'フラグはまだありません。' }),
    ];
    this.dialog('テストプレイ', body, [
      { label: '始める', primary: true, act: () => {
        const field = this.testOpts.from === 'cell' && s?.type === 'cell'
          ? { area: a.id, board: s.board, x: s.x, y: s.y, facing: this.data.start.facing }
          : world.start();
        const flags = [...this.testOpts.flags].filter((f) => this.data.flags.some((x) => x.id === f));
        const progress = world.startProgress(field, [...this.testOpts.cleared], flags);
        if (!world.validPosition(field, new StoryRuntime(progress))) {
          return this.alert('始められません', 'そのマスはオブジェクトで塞がれています。');
        }
        this.startTest(world, progress);
      } },
      { label: 'やめる' },
    ]);
  }

  private startTest(world: World, progress: StoryProgress) {
    const overlay = $('#test-overlay');
    overlay.classList.remove('hidden');
    document.body.classList.add('testing');
    this.test = new StoryScreen($('#test-screen'), world, { testPlay: { onExit: () => this.endTest() } });
    this.test.start(progress, false);
    const loop = () => {
      if (!this.test) return;
      this.test.render();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private endTest() {
    this.test = null;
    $('#test-overlay').classList.add('hidden');
    document.body.classList.remove('testing');
    $('#test-screen').replaceChildren();
  }

  // ---------------- 窓 ----------------
  private dialog(title: string, body: Kid[] | string, buttons: { label: string; primary?: boolean; danger?: boolean; act?: () => void }[], wide = false) {
    const d = $('#ed-dialog');
    d.querySelector('.dialog-box')!.classList.toggle('wide', wide);
    const keepScroll = !d.classList.contains('hidden') && d.querySelector('.dialog-title')!.textContent === title ? d.querySelector('.dialog-body')!.scrollTop : 0;
    d.querySelector('.dialog-title')!.textContent = title;
    const b = d.querySelector('.dialog-body')!;
    if (typeof body === 'string') b.replaceChildren(el('p', { class: 'dialog-text', text: body }));
    else fill(b, body);
    d.querySelector('.dialog-buttons')!.replaceChildren(...buttons.map((x) => button(x.label, () => {
      d.classList.add('hidden');
      x.act?.();
    }, x.primary ? 'primary' : x.danger ? 'danger' : undefined)));
    d.classList.remove('hidden');
    d.querySelector('.dialog-body')!.scrollTop = keepScroll;
    if (!keepScroll) (d.querySelector('.dialog-buttons')!.lastElementChild as HTMLButtonElement | null)?.focus();
  }

  private confirm(title: string, text: string, ok: string, act: () => void) {
    this.dialog(title, text, [{ label: ok, primary: true, act }, { label: 'やめる' }]);
  }

  private alert(title: string, text: string) {
    this.dialog(title, text, [{ label: '閉じる' }]);
  }

  private showHelp() {
    const p = (t: string) => el('p', { class: 'dialog-text', text: t });
    this.dialog('使い方', [
      p('■ 区域と盤面：左の「区域」で編集する区域を選びます。「盤面の並び」の＋で盤面を足し、盤面を押すと右で名前・中身・位置を変えられます。区域の中で隣り合う盤面は、そのまま歩いて行き来できます。'),
      p('■ オブジェクト：上の道具で、黒い碁石・白い碁石・画像・透明なオブジェクトを置きます。なぞると続けて置けます。「選ぶ」で押したものは右で設定を変えられ、引きずると動かせます。'),
      p('■ 出入口：区域の外側に面した盤面の端に置きます。右の「つながる先」で、別の区域の出入口かステージを選びます。'),
      p('■ 開始位置：「はじめから」で操作キャラクターが立つマスです。'),
      p('■ イベント：オブジェクトを選び、右の「イベントを足す」で作ります。起動条件（話しかける・範囲に入る・初めて訪れたとき・条件を満たしたら自動で）と実行の条件を決め、処理（テキスト・立ち絵・歩かせる・向き・カメラ・暗転・オブジェクトの操作・ウェイト・フラグ・条件分岐）を上から並べます。処理の一覧の「◆」を押すと、そこに処理を足せます。見た目の要らない仕掛けには「透明」なオブジェクトを使うと便利です。'),
      p('■ 出現：オブジェクトは「最初は置かない」にしておき、イベントで置くことができます。出現条件を付けると、条件を満たす間だけあります。'),
      p('■ 移動ルート：オブジェクトを選び、右の「移動ルート」で付けます。矢印で動く歩を、「待つ」「左／右を向く」で他の歩を足します。図の水色の線が道筋です。プレイヤーがその区域にいる間だけ動き、ふさがっているマスへは空くまで待ちます。'),
      p('■ キャラクター・フラグ：上の「キャラクター」で立ち絵に使うキャラクターと差分を、「フラグ」で ON／OFF の印を作ります。'),
      p('■ テストプレイ：今のデータでそのまま歩いて確かめられます（セーブはされません）。'),
      p('■ 下書き：編集内容はこのブラウザに自動で保存されます。別のブラウザ・端末には引き継がれないので、必要なら「書き出し」でファイルにしてください（「読み込み」で戻せます）。'),
      p('■ 提出：作ったデータを送ります。チャットで「提出した」と伝えてもらえれば、内容を確かめてゲームに取り込み、エディターに組み込まれた版も新しくします。'),
      p('■ Ctrl+Z で元に戻す、Ctrl+Shift+Z でやり直す、Delete で選んでいるオブジェクト・出入口を消す、Esc で選ぶのをやめる。'),
    ], [{ label: '閉じる' }]);
  }
}


