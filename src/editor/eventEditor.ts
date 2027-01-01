// ストーリーエディター（段階2：イベント）：イベントの編集画面・条件の編集・盤面のマス選び・キャラクターとフラグの一覧。
import { BOARD_N, boardGlyph, type StoryArea, type StoryData, type StoryObject } from '../story/data';
import { EventStage } from '../story/eventRunner';
import {
  COMMAND_LABEL, PLAYER_TARGET, PORTRAIT_POS_LABEL, STAGE_IS_LABEL, WALK_SPEEDS, newCommand, walkCommands,
  type Command, type CommandType, type Cond, type FaceTo, type FlipChange, type MoveEase, type StageIs, type StoryEvent, type Toggle, type Trigger, type WalkStep,
} from '../story/eventTypes';
import { DIR_GLYPH } from '../story/routes';
import { STAGES, stageTitle, type StageId } from '../story/stages';
import { parseText } from '../story/text';
import { drawTextPreview, layoutEventText, PREVIEW_H, PREVIEW_W, textOverflows } from '../ui/eventView';
import { drawObject } from '../ui/fieldArt';
import { uniqueSprite } from '../ui/sprites';
import { button, el, field, fill, type Kid } from './dom';

// ---------------- 小さな部品 ----------------
type Opt = [string, string];
function select(options: Opt[], value: string, onchange: (v: string) => void): HTMLSelectElement {
  return el('select', { onchange: (e: Event) => onchange((e.target as HTMLSelectElement).value) },
    ...options.map(([v, label]) => el('option', { value: v, text: label, selected: v === value })));
}
function numInput(value: number, onchange: (v: number) => void, min = 0, max = 600000, step = 1): HTMLInputElement {
  return el('input', { type: 'number', value, min, max, step, class: 'ed-num', onchange: (e: Event) => {
    const v = Number((e.target as HTMLInputElement).value);
    onchange(Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : min);
  } });
}
function check(label: string, checked: boolean, onchange: (v: boolean) => void): HTMLLabelElement {
  return el('label', { class: 'ed-check' }, el('input', { type: 'checkbox', checked, onchange: (e: Event) => onchange((e.target as HTMLInputElement).checked) }), label);
}
const note = (text: string) => el('p', { class: 'hint', text });

const KIND_SHORT: Record<string, string> = { black: '黒石', white: '白石', image: '画像', none: '透明' };
export function objectName(o: StoryObject): string {
  return o.name ? `${o.name}（${o.id}）` : `${o.id}（${KIND_SHORT[o.kind]}${o.kind === 'image' && o.image ? `：${o.image}` : ''}）`;
}

// ---------------- 説明の文 ----------------
export function triggerSummary(t: Trigger): string {
  switch (t.type) {
    case 'interact': return '話しかける';
    case 'enter': return `範囲に入る（盤面${boardGlyph(t.board)} (${t.x1},${t.y1})〜(${t.x2},${t.y2})・${t.repeat ? '入るたび' : '最初の1回'}）`;
    case 'visit': return t.scope === 'area' ? '区域を初めて訪れた' : '盤面を初めて訪れた';
    case 'auto': return '条件を満たしたら自動で';
  }
}

export function condSummary(c: Cond, d: StoryData): string {
  if (c.type === 'flag') return `フラグ「${d.flags.find((f) => f.id === c.flag)?.name ?? (c.flag || '？')}」が ${c.on ? 'ON' : 'OFF'}`;
  return `ステージ ${c.stage} が${STAGE_IS_LABEL[c.is]}`;
}

const EASE_LABEL: Record<MoveEase, string> = { smooth: '滑らか', linear: '直線的', instant: '瞬間的' };
const FLIP_LABEL: Record<FlipChange, string> = { keep: '変えない', toggle: '反転させる', normal: 'そのままの向きにする', mirrored: '左右反転にする' };
const TOGGLE_LABEL: Record<Toggle, string> = { keep: '変えない', on: 'ON', off: 'OFF' };
const FACE_LABEL: Record<FaceTo, string> = { left: '左を向く', right: '右を向く', toggle: '反対を向く' };
const DIRS8: [number, number][] = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

/** 「歩かせる」の歩の短い説明 */
function walkStepSummary(s: WalkStep): string {
  switch (s.type) {
    case 'move': return `${DIR_GLYPH[`${s.dx},${s.dy}`] ?? '?'}${s.n}`;
    case 'wait': return `待${s.ms}ms`;
    case 'face': return s.facing === 'left' ? '左向き' : '右向き';
    case 'leave': return `${DIR_GLYPH[`${s.dx},${s.dy}`] ?? '?'}へ歩き去る`;
  }
}

function commandSummary(c: Command, d: StoryData, area: StoryArea): string {
  const ch = (id: string) => d.characters.find((x) => x.id === id)?.name ?? (id || '？');
  const ob = (id: string) => { if (id === PLAYER_TARGET) return '操作キャラクター'; const o = area.objects.find((x) => x.id === id); return o ? (o.name ?? o.id) : (id || '？'); };
  const ms = (t: number, wait: boolean) => `${t}ms${wait ? '' : '・待たない'}`;
  switch (c.type) {
    case 'text': return `${c.speaker ? `${c.speaker}：` : ''}${c.text.replace(/\n/g, ' ').slice(0, 60) || '（空）'}`;
    case 'textClose': return '';
    case 'show': return `${ch(c.character)}［${c.variant || '？'}］を${PORTRAIT_POS_LABEL[c.pos]}に${c.flip ? '（左右反転）' : ''}（${ms(c.time, c.wait)}）`;
    case 'change': {
      const parts: string[] = [];
      if (c.variant !== null) parts.push(`差分を［${c.variant}］に`);
      if (c.pos !== null) parts.push(`${PORTRAIT_POS_LABEL[c.pos]}へ${EASE_LABEL[c.ease]}に（${c.time}ms）`);
      if (c.flip !== 'keep') parts.push(FLIP_LABEL[c.flip]);
      if (c.z !== null) parts.push(`重なり順 ${c.z}`);
      return `${ch(c.character)}：${parts.join('、') || '何も変えない'}${c.wait ? '' : '・待たない'}`;
    }
    case 'hide': return `${c.character ? ch(c.character) : 'すべて'}（${ms(c.time, c.wait)}）`;
    case 'fx': return `発言者が跳ねる：${TOGGLE_LABEL[c.bounce]}、発言者以外を暗く：${TOGGLE_LABEL[c.dim]}`;
    case 'place': return `${ob(c.target)} を盤面${boardGlyph(c.board || '?')} (${c.x},${c.y}) に（${ms(c.time, c.wait)}）${c.keep ? '' : '・区域を出るまで'}`;
    case 'move': return `${ob(c.target)} を盤面${boardGlyph(c.board || '?')} (${c.x},${c.y}) へ${EASE_LABEL[c.ease]}に（${ms(c.time, c.wait)}）${c.keep ? '' : '・区域を出るまで'}`;
    case 'remove': return `${ob(c.target)}（${ms(c.time, c.wait)}）${c.keep ? '' : '・区域を出るまで'}`;
    case 'walk': return `${ob(c.target)}：${c.steps.map(walkStepSummary).join(' ') || '（歩なし）'}（1マス${c.speed}ms${c.wait ? '' : '・待たない'}）${c.keep || c.target === PLAYER_TARGET ? '' : '・区域を出るまで'}`;
    case 'face': return `${ob(c.target)}：${FACE_LABEL[c.facing]}${c.wait ? '' : '（待たない）'}${c.keep || c.target === PLAYER_TARGET ? '' : '・区域を出るまで'}`;
    case 'camera': return `${c.board ? `盤面${boardGlyph(c.board)}を映す` : '操作キャラクターへ戻す'}（${c.ease === 'instant' ? '瞬間的に' : `${EASE_LABEL[c.ease]}に ${ms(c.time, c.wait)}`}）`;
    case 'screen': return `${c.dark ? '暗くする' : '明るくする'}（${ms(c.time, c.wait)}）`;
    case 'wait': return `${c.ms}ms`;
    case 'flag': return `「${d.flags.find((f) => f.id === c.flag)?.name ?? (c.flag || '？')}」を ${c.on ? 'ON' : 'OFF'}`;
    case 'if': return c.conds.length ? c.conds.map((x) => condSummary(x, d)).join(' かつ ') : '（条件なし）';
    case 'shop': return `「${d.shops.find((x) => x.id === c.shop)?.name ?? (c.shop || '？')}」`;
    case 'attach': return '';
    case 'look': return '';
  }
}

// ---------------- 条件の編集 ----------------
/** 条件の一覧を編集する部品（conds をその場で書き換え、changed を呼ぶ） */
export function condEditor(conds: Cond[], d: StoryData, changed: () => void, emptyText = '条件なし（いつも満たす）'): HTMLElement {
  const box = el('div', { class: 'cond-list' });
  const render = () => {
    const rows: Kid[] = conds.map((c, i) => {
      const typeSel = select([['flag', 'フラグ'], ['stage', 'ステージ']], c.type, (v) => {
        conds[i] = v === 'flag' ? { type: 'flag', flag: d.flags[0]?.id ?? '', on: true } : { type: 'stage', stage: STAGES[0].id, is: 'cleared' };
        render(); changed();
      });
      const body: Kid[] = c.type === 'flag' ? [
        select([...(d.flags.some((f) => f.id === c.flag) ? [] : [['', c.flag ? `（無いフラグ：${c.flag}）` : '（フラグを選ぶ）'] as Opt]), ...d.flags.map((f): Opt => [f.id, f.name])], c.flag, (v) => { c.flag = v; changed(); }),
        select([['on', 'が ON'], ['off', 'が OFF']], c.on ? 'on' : 'off', (v) => { c.on = v === 'on'; changed(); }),
      ] : [
        select(STAGES.map((s): Opt => [s.id, stageTitle(s)]), c.stage, (v) => { c.stage = v as StageId; changed(); }),
        select((Object.keys(STAGE_IS_LABEL) as StageIs[]).map((k): Opt => [k, `が${STAGE_IS_LABEL[k]}`]), c.is, (v) => { c.is = v as StageIs; changed(); }),
      ];
      return el('div', { class: 'cond-row' }, typeSel, ...body, button('×', () => { conds.splice(i, 1); render(); changed(); }, 'small'));
    });
    fill(box, [
      ...(rows.length ? rows : [el('div', { class: 'ed-note', text: emptyText })]),
      el('div', { class: 'ed-row' },
        button('＋フラグの条件', () => { conds.push({ type: 'flag', flag: d.flags[0]?.id ?? '', on: true }); render(); changed(); }, 'small'),
        button('＋ステージの条件', () => { conds.push({ type: 'stage', stage: STAGES[0].id, is: 'cleared' }); render(); changed(); }, 'small')),
      d.flags.length ? null : el('div', { class: 'hint', text: 'フラグは上の「フラグ」から作れます。' }),
    ]);
  };
  render();
  return box;
}

// ---------------- 盤面のマス選び ----------------
type PickValue = { x: number; y: number } | { x1: number; y1: number; x2: number; y2: number };
const PICK_Z = 26;

/** 盤面の小さな図。mode が cell なら1マス、rect なら長方形（引きずって選ぶ）を選ぶ */
function boardPicker(area: StoryArea, board: string, mode: 'cell' | 'rect', value: PickValue, onPick: (v: PickValue) => void, mark?: string): HTMLCanvasElement {
  const N = BOARD_N, Z = PICK_Z, S = N * Z;
  const cv = el('canvas', { class: 'board-picker' });
  const dpr = window.devicePixelRatio || 1;
  cv.width = S * dpr;
  cv.height = S * dpr;
  cv.style.width = `${S}px`;
  cv.style.height = `${S}px`;
  const ctx = cv.getContext('2d')!;
  ctx.scale(dpr, dpr);
  let cur = value;
  const draw = () => {
    ctx.fillStyle = '#d9b77a';
    ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = 'rgba(60,40,20,0.6)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= N; i++) {
      ctx.beginPath(); ctx.moveTo(i * Z + 0.5, 0); ctx.lineTo(i * Z + 0.5, S); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i * Z + 0.5); ctx.lineTo(S, i * Z + 0.5); ctx.stroke();
    }
    for (const o of area.objects) {
      if (o.board !== board) continue;
      ctx.save();
      ctx.globalAlpha = o.id === mark ? 1 : 0.75;
      if (o.kind === 'none') {
        ctx.strokeStyle = 'rgba(140,80,220,0.9)';
        ctx.setLineDash([3, 2]);
        ctx.strokeRect(o.x * Z + 3, o.y * Z + 3, Z - 6, Z - 6);
      } else drawObject(ctx, o, o.x * Z, o.y * Z, Z, o.x * 7 + o.y * 13);
      ctx.restore();
      if (o.id === mark) {
        ctx.strokeStyle = '#2a7bff';
        ctx.lineWidth = 2;
        ctx.strokeRect(o.x * Z + 1, o.y * Z + 1, Z - 2, Z - 2);
      }
    }
    ctx.fillStyle = 'rgba(255,150,30,0.35)';
    ctx.strokeStyle = '#ff7a00';
    ctx.lineWidth = 2.5;
    const [x1, y1, x2, y2] = 'x1' in cur ? [cur.x1, cur.y1, cur.x2, cur.y2] : [cur.x, cur.y, cur.x, cur.y];
    const rx = Math.min(x1, x2) * Z, ry = Math.min(y1, y2) * Z, rw = (Math.abs(x2 - x1) + 1) * Z, rh = (Math.abs(y2 - y1) + 1) * Z;
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeRect(rx + 1.5, ry + 1.5, rw - 3, rh - 3);
  };
  const cellAt = (e: PointerEvent): [number, number] => {
    const r = cv.getBoundingClientRect();
    return [Math.max(0, Math.min(N - 1, Math.floor((e.clientX - r.left) / (r.width / N)))), Math.max(0, Math.min(N - 1, Math.floor((e.clientY - r.top) / (r.height / N))))];
  };
  let anchor: [number, number] | null = null;
  cv.addEventListener('pointerdown', (e) => {
    const [x, y] = cellAt(e);
    if (mode === 'cell') { cur = { x, y }; draw(); onPick(cur); return; }
    anchor = [x, y];
    cv.setPointerCapture(e.pointerId);
    cur = { x1: x, y1: y, x2: x, y2: y };
    draw();
  });
  cv.addEventListener('pointermove', (e) => {
    if (!anchor) return;
    const [x, y] = cellAt(e);
    cur = { x1: anchor[0], y1: anchor[1], x2: x, y2: y };
    draw();
  });
  const up = () => {
    if (!anchor || !('x1' in cur)) return;
    anchor = null;
    const c = cur;
    onPick({ x1: Math.min(c.x1, c.x2), y1: Math.min(c.y1, c.y2), x2: Math.max(c.x1, c.x2), y2: Math.max(c.y1, c.y2) });
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  draw();
  return cv;
}

function boardOptions(area: StoryArea): Opt[] {
  return area.layout.flat().filter((b): b is string => b !== null).map((b) => [b, `盤面${boardGlyph(b)}`]);
}

// ---------------- イベントの編集画面 ----------------
export interface EventEditorHost {
  data: StoryData;
  area: StoryArea;
  obj: StoryObject;
  /** 他のイベントの id（重なりを調べる） */
  otherEventIds: Set<string>;
  onDone(ev: StoryEvent): void;
  onDelete?(): void;
  onCancel(): void;
}

type Place = { list: Command[]; index: number };
interface Row { kind: 'cmd' | 'end' | 'label'; list: Command[]; index: number; depth: number; text?: string }

const PALETTE: { title: string; types: CommandType[] }[] = [
  { title: 'テキスト', types: ['text', 'textClose'] },
  { title: '立ち絵', types: ['show', 'change', 'hide', 'fx'] },
  { title: 'フィールド', types: ['walk', 'face', 'camera', 'screen'] },
  { title: 'オブジェクト', types: ['place', 'move', 'remove'] },
  { title: '進行', types: ['wait', 'flag', 'if'] },
  { title: '拠点', types: ['shop', 'attach', 'look'] },
];

export class EventEditor {
  private readonly ev: StoryEvent;
  private sel: Place | null = null;
  /** 処理を足すところ（選ぶと右に処理の種類の一覧が出る） */
  private insert: Place | null = null;
  private readonly overlay: HTMLElement;
  private readonly settingsBox: HTMLElement;
  private readonly listBox: HTMLElement;
  private readonly formBox: HTMLElement;
  private readonly msg: HTMLElement;
  private readonly d: StoryData;
  private readonly area: StoryArea;
  private clip: Command | null = null;

  constructor(private readonly host: EventEditorHost, ev: StoryEvent) {
    this.ev = structuredClone(ev);
    this.d = host.data;
    this.area = host.area;
    this.overlay = el('div', { class: 'ev-overlay', role: 'dialog', 'aria-modal': 'true' });
    this.settingsBox = el('div', { class: 'ev-settings ed-props' });
    this.listBox = el('div', { class: 'ev-list', tabindex: 0, onkeydown: (e: KeyboardEvent) => this.listKey(e) });
    this.formBox = el('div', { class: 'ev-form ed-props' });
    this.msg = el('span', { class: 'ev-msg' });
    this.overlay.append(
      el('div', { class: 'ev-head' },
        el('h2', { text: `イベントの編集：${objectName(host.obj)}` }),
        el('div', { class: 'ed-row' }, this.msg,
          host.onDelete ? button('このイベントを消す', () => this.close(() => host.onDelete!()), 'danger') : null,
          button('やめる', () => this.close(() => host.onCancel())),
          button('完了', () => this.done(), 'primary'))),
      el('div', { class: 'ev-body' },
        el('section', { class: 'panel ev-col' }, el('h3', { text: '設定' }), this.settingsBox),
        el('section', { class: 'panel ev-col ev-col-list' }, el('h3', { text: '処理（上から順に実行）' }), this.listBox,
          el('div', { class: 'ev-list-buttons' },
            button('上へ', () => this.moveSel(-1), 'small'), button('下へ', () => this.moveSel(1), 'small'),
            button('写す', () => this.copySel(), 'small'), button('貼る', () => this.paste(), 'small'),
            button('消す', () => this.deleteSel(), 'small danger'))),
        el('section', { class: 'panel ev-col' }, el('h3', { class: 'ev-form-title', text: '処理の設定' }), this.formBox)),
    );
    document.body.append(this.overlay);
    document.body.classList.add('ev-open');
    this.renderSettings();
    this.selectEnd(this.ev.commands);
  }

  private close(then: () => void) {
    this.overlay.remove();
    document.body.classList.remove('ev-open');
    then();
  }

  private done() {
    const id = this.ev.id.trim();
    if (!id || /\s/.test(id)) return this.flash('id は空白なしで書いてください');
    if (this.host.otherEventIds.has(id)) return this.flash(`id「${id}」は他のイベントで使われています`);
    this.ev.id = id;
    this.ev.name = this.ev.name.trim();
    this.close(() => this.host.onDone(this.ev));
  }

  private flash(text: string) {
    this.msg.textContent = text;
    window.setTimeout(() => { if (this.msg.textContent === text) this.msg.textContent = ''; }, 4000);
  }

  // ---------------- 設定 ----------------
  private renderSettings() {
    const ev = this.ev, t = ev.trigger;
    const rerender = () => this.renderSettings();
    const trig = select([['interact', '話しかける'], ['enter', '範囲に入る'], ['visit', '初めて訪れたとき'], ['auto', '条件を満たしたら自動で']], t.type, (v) => {
      if (v === 'enter') ev.trigger = { type: 'enter', board: this.host.obj.board, x1: this.host.obj.x, y1: this.host.obj.y, x2: this.host.obj.x, y2: this.host.obj.y, repeat: false };
      else if (v === 'visit') ev.trigger = { type: 'visit', scope: 'board' };
      else ev.trigger = { type: v as 'interact' | 'auto' };
      rerender();
    });
    const tParams: Kid[] = [];
    if (t.type === 'interact') tParams.push(note('進もうとした先にこのオブジェクトがあると起きます（プレイヤーはそのマスへは進みません）。'));
    if (t.type === 'enter') {
      tParams.push(
        field('盤面', select(boardOptions(this.area), t.board, (v) => { t.board = v; rerender(); })),
        el('div', { class: 'ed-label', text: `範囲：(${t.x1}, ${t.y1})〜(${t.x2}, ${t.y2})　図を引きずって選ぶ` }),
        boardPicker(this.area, t.board, 'rect', t, (v) => { if ('x1' in v) { Object.assign(t, v); rerender(); } }, this.host.obj.id),
        field('起きる回数', select([['once', '最初に入ったときの1回だけ'], ['repeat', '入るたびに']], t.repeat ? 'repeat' : 'once', (v) => { t.repeat = v === 'repeat'; })),
      );
    }
    if (t.type === 'visit') {
      tParams.push(field('どこを', select([['board', `このオブジェクトのある盤面（盤面${boardGlyph(this.host.obj.board)}）`], ['area', `この区域（${this.area.name}）`]], t.scope, (v) => { t.scope = v as 'board' | 'area'; })),
        note('その場所に初めて入ったときに1回だけ起きます（「はじめから」の開始位置も「訪れた」に入ります）。'));
    }
    if (t.type === 'auto') tParams.push(note('この区域にいる間に実行の条件を満たしたら、1回だけ起きます（区域に入ったとき・移動の後・イベントの後に調べます）。'));
    fill(this.settingsBox, [
      field('名前', el('input', { type: 'text', value: ev.name, placeholder: '（任意。見分けるため）', oninput: (e: Event) => { ev.name = (e.target as HTMLInputElement).value; } })),
      field('id', el('input', { type: 'text', value: ev.id, oninput: (e: Event) => { ev.id = (e.target as HTMLInputElement).value; } })),
      el('div', { class: 'ev-group' }, field('起動条件', trig), ...tParams),
      el('div', { class: 'ev-group' }, el('div', { class: 'ed-label', text: '実行の条件（すべて満たすときだけ起きる）' }), condEditor(ev.conds, this.d, () => {})),
      t.type === 'interact' ? check('1回だけ起きる', ev.once, (v) => { ev.once = v; }) : null,
      el('div', { class: 'ev-group' },
        el('div', { class: 'ed-label', text: '立ち絵の演出（始めの状態。処理「立ち絵の演出の切り替え」で途中から変えられる）' }),
        check('発言者の立ち絵が、テキストの表示を始めるときに軽く跳ねる', ev.bounce, (v) => { ev.bounce = v; }),
        check('発言者以外の立ち絵を暗くする', ev.dim, (v) => { ev.dim = v; }),
        note('発言者は、テキストの「発言者」とキャラクターの名前が同じ立ち絵です。発言者が無い（地の文）ときは誰も暗くなりません。')),
      check('実行中は他のオブジェクトの自律的な動きを止める（段階3の移動ルートで使う）', ev.freeze, (v) => { ev.freeze = v; }),
      note('イベントの間、プレイヤーは動けません。'),
    ]);
  }

  // ---------------- 処理の一覧 ----------------
  private rows(): Row[] {
    const out: Row[] = [];
    const walk = (list: Command[], depth: number) => {
      list.forEach((c, i) => {
        out.push({ kind: 'cmd', list, index: i, depth });
        if (c.type === 'if') {
          walk(c.then, depth + 1);
          out.push({ kind: 'label', list, index: i, depth, text: '：満たさないとき' });
          walk(c.else, depth + 1);
          out.push({ kind: 'label', list, index: i, depth, text: '：分岐の終わり' });
        }
      });
      out.push({ kind: 'end', list, index: list.length, depth });
    };
    walk(this.ev.commands, 0);
    return out;
  }

  private renderList() {
    const cur = this.sel ?? this.insert;
    const rows = this.rows().map((r) => {
      const active = !!cur && cur.list === r.list && cur.index === r.index && r.kind !== 'label';
      const pad = `${r.depth * 18 + 6}px`;
      if (r.kind === 'label') return el('div', { class: 'ev-row label', style: `padding-left:${pad}`, text: r.text });
      if (r.kind === 'end') return el('div', { class: `ev-row end${active ? ' active' : ''}`, style: `padding-left:${pad}`, text: '◆', onclick: () => this.selectEnd(r.list) });
      const c = r.list[r.index];
      const sum = commandSummary(c, this.d, this.area);
      return el('div', { class: `ev-row cmd${active ? ' active' : ''} t-${c.type}`, style: `padding-left:${pad}`, onclick: () => this.selectCmd(r.list, r.index) },
        el('span', { class: 'ev-row-type', text: `◆${COMMAND_LABEL[c.type]}${sum ? '：' : ''}` }), el('span', { class: 'ev-row-sum', text: c.type === 'if' ? `${sum} を満たすとき` : sum }));
    });
    fill(this.listBox, rows);
    this.listBox.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }

  private selectCmd(list: Command[], index: number) {
    this.sel = { list, index };
    this.insert = null;
    this.renderList();
    this.renderForm();
  }

  private selectEnd(list: Command[]) {
    this.sel = null;
    this.insert = { list, index: list.length };
    this.renderList();
    this.renderForm();
  }

  private listKey(e: KeyboardEvent) {
    if (e.target !== this.listBox) return;
    const rows = this.rows().filter((r) => r.kind !== 'label');
    const cur = this.sel ?? this.insert;
    const i = rows.findIndex((r) => cur && r.list === cur.list && r.index === cur.index);
    const go = (r: Row | undefined) => { if (r) (r.kind === 'cmd' ? this.selectCmd(r.list, r.index) : this.selectEnd(r.list)); };
    if (e.key === 'ArrowDown') { e.preventDefault(); go(rows[i + 1]); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); go(rows[i - 1]); }
    else if (e.key === 'Delete') { e.preventDefault(); this.deleteSel(); }
    else if ((e.ctrlKey || e.metaKey) && e.key === 'c') { e.preventDefault(); this.copySel(); }
    else if ((e.ctrlKey || e.metaKey) && e.key === 'v') { e.preventDefault(); this.paste(); }
  }

  private moveSel(dir: number) {
    const s = this.sel;
    if (!s) return;
    const j = s.index + dir;
    if (j < 0 || j >= s.list.length) return;
    [s.list[s.index], s.list[j]] = [s.list[j], s.list[s.index]];
    this.selectCmd(s.list, j);
  }

  private copySel() {
    if (!this.sel) return;
    this.clip = structuredClone(this.sel.list[this.sel.index]);
    this.flash('処理を写しました（「貼る」で選んでいるところの上に足します）');
  }

  private paste() {
    const at = this.sel ?? this.insert;
    if (!this.clip || !at) return;
    at.list.splice(at.index, 0, structuredClone(this.clip));
    this.selectCmd(at.list, at.index);
  }

  private deleteSel() {
    const s = this.sel;
    if (!s) return;
    s.list.splice(s.index, 1);
    if (s.index < s.list.length) this.selectCmd(s.list, s.index);
    else this.selectEnd(s.list);
  }

  private addCommand(type: CommandType) {
    const at = this.insert ?? this.sel;
    if (!at) return;
    const c = newCommand(type);
    // よく使う値を先に入れておく
    const firstChar = this.d.characters[0];
    if (c.type === 'show' && firstChar) { c.character = firstChar.id; c.variant = firstChar.variants[0]?.id ?? ''; }
    if (c.type === 'change' || c.type === 'hide') c.character = this.shownBefore(at)[0] ?? (c.type === 'change' ? firstChar?.id ?? '' : '');
    if (c.type === 'place' || c.type === 'move' || c.type === 'remove') {
      const o = this.host.obj;
      c.target = o.id;
      if (c.type !== 'remove') { c.board = o.board; c.x = o.x; c.y = o.y; }
    }
    if (c.type === 'flag') c.flag = this.d.flags[0]?.id ?? '';
    at.list.splice(at.index, 0, c);
    this.selectCmd(at.list, at.index);
  }

  /** その処理の前の時点で出ている立ち絵（キャラクターの id。分岐はどちらも通ったものとして数える） */
  private shownBefore(at: Place): string[] {
    const shown = new Set<string>();
    let stop = false;
    const walk = (list: Command[]) => {
      for (let i = 0; i <= list.length && !stop; i++) {
        if (list === at.list && i === at.index) { stop = true; return; }
        const c = list[i];
        if (!c) break;
        if (c.type === 'show') shown.add(c.character);
        else if (c.type === 'hide') { if (c.character) shown.delete(c.character); else shown.clear(); }
        else if (c.type === 'if') { walk(c.then); if (!stop) walk(c.else); }
      }
    };
    walk(this.ev.commands);
    return [...shown];
  }

  // ---------------- 処理の設定 ----------------
  private renderForm() {
    const title = this.overlay.querySelector('.ev-form-title')!;
    if (!this.sel) {
      title.textContent = '処理を足す';
      fill(this.formBox, [
        note('足す処理を選んでください（左の一覧で選んでいるところに入ります）。'),
        ...PALETTE.map((g) => el('div', { class: 'ev-palette' }, el('div', { class: 'ed-label', text: g.title }),
          el('div', { class: 'ev-palette-buttons' }, ...g.types.map((t) => button(COMMAND_LABEL[t], () => this.addCommand(t)))))),
      ]);
      return;
    }
    const at = this.sel;
    const c = at.list[at.index];
    title.textContent = COMMAND_LABEL[c.type];
    const upd = () => this.renderList();
    const re = () => { this.renderList(); this.renderForm(); };
    const insertAbove = button('この上に処理を足す', () => { this.sel = null; this.insert = { list: at.list, index: at.index }; this.renderList(); this.renderForm(); }, 'small');
    fill(this.formBox, [...this.commandForm(c, at, upd, re), el('div', { class: 'ed-row ev-form-foot' }, insertAbove)]);
  }

  private charOptions(withAll = false, current = ''): Opt[] {
    const opts: Opt[] = this.d.characters.map((ch) => [ch.id, ch.name || ch.id]);
    if (current && !this.d.characters.some((x) => x.id === current)) opts.unshift([current, `（無いキャラクター：${current}）`]);
    if (!current && !withAll) opts.unshift(['', '（キャラクターを選ぶ）']);
    if (withAll) opts.unshift(['', 'すべて']);
    return opts;
  }

  private variantOptions(charId: string, current: string | null, keep: boolean): Opt[] {
    const ch = this.d.characters.find((x) => x.id === charId);
    const opts: Opt[] = (ch?.variants ?? []).map((v) => [v.id, v.id]);
    if (current && !opts.some((o) => o[0] === current)) opts.unshift([current, `（無い差分：${current}）`]);
    if (keep) opts.unshift(['\u0000keep', '変えない']);
    return opts;
  }

  private portraitThumb(charId: string, variant: string | null): Kid {
    const ch = this.d.characters.find((x) => x.id === charId);
    const v = ch?.variants.find((x) => x.id === variant) ?? (variant === null ? ch?.variants[0] : undefined);
    const sp = v ? uniqueSprite(v.image) : undefined;
    if (!sp) return null;
    const cv = el('canvas', { width: 72, height: 72, class: 'ed-preview' });
    const k = 68 / Math.max(sp.w, sp.h), x = cv.getContext('2d')!;
    x.drawImage(sp.src, 36 - (sp.w * k) / 2, 70 - sp.h * k, sp.w * k, sp.h * k);
    return cv;
  }

  private objectOptions(current: string, player = false): Opt[] {
    const opts: Opt[] = this.area.objects.map((o) => [o.id, objectName(o)]);
    if (player) opts.unshift([PLAYER_TARGET, '操作キャラクター']);
    if (!(player && current === PLAYER_TARGET) && !this.area.objects.some((o) => o.id === current)) opts.unshift([current, current ? `（この区域に無い：${current}）` : '（対象を選ぶ）']);
    return opts;
  }

  /** 「歩かせる」の歩の一覧と、歩を足すボタン（steps をその場で書き換え、re を呼ぶ） */
  private walkSteps(steps: WalkStep[], player: boolean, re: () => void): Kid[] {
    const num = (value: number, min: number, max: number, set: (v: number) => void) => numInput(value, (v) => { set(v); re(); }, min, max);
    const dirSel = (st: { dx: number; dy: number }) => select(DIRS8.map(([dx, dy]): Opt => [`${dx},${dy}`, DIR_GLYPH[`${dx},${dy}`]]), `${st.dx},${st.dy}`, (v) => {
      const [dx, dy] = v.split(',').map(Number);
      st.dx = dx; st.dy = dy; re();
    });
    const leaveAt = steps.findIndex((x) => x.type === 'leave');
    const add = (st: WalkStep) => {
      // 歩き去るは最後に置く（その後には足せない）
      const at = leaveAt >= 0 ? leaveAt : steps.length;
      const last = steps[at - 1];
      if (st.type === 'move' && last?.type === 'move' && last.dx === st.dx && last.dy === st.dy && last.n < 99) last.n++;
      else steps.splice(at, 0, st);
      re();
    };
    const lastMove = [...steps].reverse().find((x) => x.type === 'move') as { dx: number; dy: number } | undefined;
    const pad = el('div', { class: 'route-pad' }, ...[[-1, -1], [0, -1], [1, -1], [-1, 0], null, [1, 0], [-1, 1], [0, 1], [1, 1]].map((d) => d
      ? button(DIR_GLYPH[`${d[0]},${d[1]}`], () => add({ type: 'move', dx: d[0], dy: d[1], n: 1 }), 'route-dir')
      : button('待つ', () => add({ type: 'wait', ms: 500 }), 'route-wait')));
    return [
      el('div', { class: 'ed-label', text: '歩（上から順に）' }),
      steps.length ? el('ol', { class: 'route-steps' }, ...steps.map((st, i) => el('li', {},
        st.type === 'move' ? el('span', { class: 'route-step' }, `${DIR_GLYPH[`${st.dx},${st.dy}`]} へ`, num(st.n, 1, 99, (v) => { st.n = v; }), 'マス')
          : st.type === 'wait' ? el('span', { class: 'route-step' }, '待つ', num(st.ms, 0, 600000, (v) => { st.ms = v; }), 'ms')
            : st.type === 'face' ? el('span', { class: 'route-step' }, select([['left', '左を向く'], ['right', '右を向く']], st.facing, (v) => { st.facing = v === 'left' ? 'left' : 'right'; re(); }))
              : el('span', { class: 'route-step' }, dirSel(st), 'へ歩き去る'),
        el('span', { class: 'route-step-buttons' },
          button('↑', () => { [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]]; re(); }, 'small', i === 0 || st.type === 'leave'),
          button('↓', () => { [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]]; re(); }, 'small', i >= steps.length - 1 || steps[i + 1]?.type === 'leave'),
          button('×', () => { steps.splice(i, 1); re(); }, 'small'))))) : el('div', { class: 'ed-note', text: 'まだ歩がありません。下のボタンで足してください。' }),
      el('div', { class: 'route-add' }, pad, el('div', { class: 'route-add-side' },
        button('左を向く', () => add({ type: 'face', facing: 'left' }), 'small'),
        button('右を向く', () => add({ type: 'face', facing: 'right' }), 'small'),
        player ? null : button('歩き去る', () => { if (leaveAt < 0) { steps.push({ type: 'leave', dx: lastMove?.dx ?? 1, dy: lastMove?.dy ?? 0 }); re(); } }, 'small', leaveAt >= 0),
        el('p', { class: 'hint', text: '矢印で1マス動く歩を足します（同じ向きが続くとマスの数が増えます）。' }))),
      player && leaveAt >= 0 ? el('div', { class: 'ev-warn', text: '操作キャラクターは歩き去れません（この歩は飛ばします）。' }) : null,
    ];
  }

  private commandForm(c: Command, at: Place, upd: () => void, re: () => void): Kid[] {
    const timeField = (label: string, get: () => number, set: (v: number) => void) => field(label, numInput(get(), (v) => { set(v); upd(); }, 0, 60000, 50));
    const waitCheck = (get: () => boolean, set: (v: boolean) => void) => check('終わるまで次の処理を待つ', get(), (v) => { set(v); upd(); });
    const keepSel = (get: () => boolean, set: (v: boolean) => void) => field('変化を残す', select([['keep', 'この先ずっと（セーブにも残る）'], ['temp', 'この区域を出るまで（出ると元に戻る）']], get() ? 'keep' : 'temp', (v) => { set(v === 'keep'); upd(); }));
    switch (c.type) {
      case 'text': {
        const shown = this.shownBefore(at).map((id) => this.d.characters.find((x) => x.id === id)?.name).filter((n): n is string => !!n);
        const others = this.d.characters.map((x) => x.name).filter((n) => n && !shown.includes(n));
        const listId = 'ev-speakers';
        const preview = el('canvas', { class: 'ev-text-preview' });
        const warn = el('div', { class: 'ev-warn' });
        const dpr = window.devicePixelRatio || 1;
        preview.width = PREVIEW_W * dpr;
        preview.height = PREVIEW_H * dpr;
        const drawPreview = () => {
          const x = preview.getContext('2d')!;
          x.setTransform(dpr, 0, 0, dpr, 0, 0);
          x.clearRect(0, 0, PREVIEW_W, PREVIEW_H);
          const st = new EventStage();
          st.box = true;
          const layout = layoutEventText(parseText(c.text));
          st.text = { speaker: c.speaker.trim(), layout, start: 0, skipped: true };
          drawTextPreview(x, st, performance.now() / 1000);
          warn.textContent = textOverflows(layout) ? '3行に収まっていません（はみ出した部分は見えません）。テキストを分けてください。' : '';
        };
        drawPreview();
        return [
          field('発言者（空なら地の文）', el('input', { type: 'text', value: c.speaker, list: listId, oninput: (e: Event) => { c.speaker = (e.target as HTMLInputElement).value; upd(); drawPreview(); } }),
            el('datalist', { id: listId }, ...[...shown, ...others].map((n) => el('option', { value: n })))),
          note(shown.length ? `今出ている立ち絵：${shown.join('、')}` : '今出ている立ち絵はありません。'),
          field('テキスト', el('textarea', { rows: 4, class: 'ev-textarea', oninput: (e: Event) => { c.text = (e.target as HTMLTextAreaElement).value; upd(); drawPreview(); } }, c.text)),
          preview, warn,
          el('details', { class: 'ev-codes' }, el('summary', { text: '特殊指示（@）の書き方' }),
            el('pre', { text: [
              '@r 改行（テキスト欄の改行も同じ）',
              '@w[500] 500ミリ秒待つ',
              '@s[80] 1文字80ミリ秒の速さで出す（@s[0] で一度に。@s[!] で既定）',
              '@v[150] 文字の大きさを150%に（@v[!] で既定）',
              '@c[#ff0000] 文字色（@c[!] で既定）',
              '@f[明朝] フォント（明朝・ゴシック・丸ゴシック・等幅、またはフォント名。@f[!] で既定）',
              '@a[1] 半透明（@a[0] で戻す）',
              '@~[1] 文字を揺らす（@~[0] で戻す）',
              '@! 速さ・大きさ・色などを全部既定に戻す',
              '@@ 「@」という文字',
            ].join('\n') })),
        ];
      }
      case 'textClose':
        return [note('テキストボックスを消します（次のテキストでまた出ます）。イベントの終わりには自動で消えます。')];
      case 'show': {
        const ch = this.d.characters.find((x) => x.id === c.character);
        return [
          this.d.characters.length ? null : el('div', { class: 'ev-warn', text: 'キャラクターがありません。上の「キャラクター」で作ってください。' }),
          el('div', { class: 'ed-image-row' }, this.portraitThumb(c.character, c.variant), el('div', {},
            field('キャラクター', select(this.charOptions(false, c.character), c.character, (v) => {
              c.character = v;
              const nc = this.d.characters.find((x) => x.id === v);
              if (!nc?.variants.some((x) => x.id === c.variant)) c.variant = nc?.variants[0]?.id ?? '';
              re();
            })),
            field('差分', select(this.variantOptions(c.character, c.variant, false), c.variant, (v) => { c.variant = v; re(); })))),
          ch && !ch.variants.length ? el('div', { class: 'ev-warn', text: 'このキャラクターには立ち絵の画像がありません。' }) : null,
          field('位置', select(PORTRAIT_POS_LABEL.map((l, i): Opt => [String(i), l]), String(c.pos), (v) => { c.pos = +v; upd(); })),
          field('重なり順（大きいほど手前。同じなら後に出たものが手前）', numInput(c.z, (v) => { c.z = v; upd(); }, -99, 99)),
          check('左右反転', c.flip, (v) => { c.flip = v; upd(); }),
          timeField('浮かび上がる時間（ミリ秒。0 で瞬間的に）', () => c.time, (v) => { c.time = v; }),
          waitCheck(() => c.wait, (v) => { c.wait = v; }),
          note('同じキャラクターが既に出ていれば、出し直します。'),
        ];
      }
      case 'change': {
        const keepV = c.variant === null ? '\u0000keep' : c.variant;
        return [
          el('div', { class: 'ed-image-row' }, this.portraitThumb(c.character, c.variant), el('div', {},
            field('キャラクター', select(this.charOptions(false, c.character), c.character, (v) => { c.character = v; if (c.variant !== null) c.variant = null; re(); })),
            field('差分', select(this.variantOptions(c.character, c.variant, true), keepV, (v) => { c.variant = v === '\u0000keep' ? null : v; re(); })))),
          field('位置', select([['keep', '変えない'], ...PORTRAIT_POS_LABEL.map((l, i): Opt => [String(i), l])], c.pos === null ? 'keep' : String(c.pos), (v) => { c.pos = v === 'keep' ? null : +v; re(); })),
          c.pos !== null ? field('動き方', select((Object.keys(EASE_LABEL) as MoveEase[]).map((k): Opt => [k, EASE_LABEL[k]]), c.ease, (v) => { c.ease = v as MoveEase; re(); })) : null,
          c.pos !== null && c.ease !== 'instant' ? timeField('動く時間（ミリ秒）', () => c.time, (v) => { c.time = v; }) : null,
          field('左右の向き', select((Object.keys(FLIP_LABEL) as FlipChange[]).map((k): Opt => [k, FLIP_LABEL[k]]), c.flip, (v) => { c.flip = v as FlipChange; upd(); })),
          check('重なり順を変える', c.z !== null, (v) => { c.z = v ? 0 : null; re(); }),
          c.z !== null ? field('重なり順', numInput(c.z, (v) => { c.z = v; upd(); }, -99, 99)) : null,
          waitCheck(() => c.wait, (v) => { c.wait = v; }),
          note('差分の差し替えは一瞬で重なり合うように替わります。左右の向きはくるっと回って変わります。'),
        ];
      }
      case 'hide':
        return [
          field('キャラクター', select(this.charOptions(true, c.character), c.character, (v) => { c.character = v; upd(); })),
          timeField('消える時間（ミリ秒。0 で瞬間的に）', () => c.time, (v) => { c.time = v; }),
          waitCheck(() => c.wait, (v) => { c.wait = v; }),
          note('イベントが終わると、残っている立ち絵はすべて退場します。'),
        ];
      case 'fx': {
        const opts = (Object.keys(TOGGLE_LABEL) as Toggle[]).map((k): Opt => [k, TOGGLE_LABEL[k]]);
        return [
          field('発言者の立ち絵が、テキストの表示を始めるときに軽く跳ねる', select(opts, c.bounce, (v) => { c.bounce = v as Toggle; upd(); })),
          field('発言者以外の立ち絵を暗くする', select(opts, c.dim, (v) => { c.dim = v as Toggle; upd(); })),
          note('イベントの始めの状態は、左の「立ち絵の演出」の設定です。この処理より後で有効になります。'),
        ];
      }
      case 'place': case 'move': {
        const target = this.area.objects.find((o) => o.id === c.target);
        return [
          field('オブジェクト', select(this.objectOptions(c.target), c.target, (v) => { c.target = v; re(); })),
          field(c.type === 'place' ? '置く盤面' : '動かす先の盤面', select(boardOptions(this.area), c.board, (v) => { c.board = v; re(); })),
          el('div', { class: 'ed-label', text: `マス：(${c.x}, ${c.y})　図を押して選ぶ` }),
          c.board ? boardPicker(this.area, c.board, 'cell', { x: c.x, y: c.y }, (v) => { if ('x' in v) { c.x = v.x; c.y = v.y; re(); } }, target?.id) : null,
          c.type === 'move' ? field('動き方', select((Object.keys(EASE_LABEL) as MoveEase[]).map((k): Opt => [k, EASE_LABEL[k]]), c.ease, (v) => { c.ease = v as MoveEase; re(); })) : null,
          c.type === 'move' && c.ease === 'instant' ? null : timeField(c.type === 'place' ? '浮かび上がる時間（ミリ秒）' : '動く時間（ミリ秒）', () => c.time, (v) => { c.time = v; }),
          waitCheck(() => c.wait, (v) => { c.wait = v; }),
          keepSel(() => c.keep, (v) => { c.keep = v; }),
          note(c.type === 'place'
            ? '「最初は置かない」オブジェクトを出すとき、また取り除いたオブジェクトを戻すときに使います。同じ区域のオブジェクトだけを選べます。'
            : '同じ区域の盤面の中で動かせます。動く途中の見た目は、選んだ動き方でまっすぐ滑ります（歩かせるときは「歩かせる」を使ってください）。'),
        ];
      }
      case 'remove':
        return [
          field('オブジェクト', select(this.objectOptions(c.target), c.target, (v) => { c.target = v; upd(); })),
          timeField('消える時間（ミリ秒。0 で瞬間的に）', () => c.time, (v) => { c.time = v; }),
          waitCheck(() => c.wait, (v) => { c.wait = v; }),
          keepSel(() => c.keep, (v) => { c.keep = v; }),
        ];
      case 'walk': {
        const player = c.target === PLAYER_TARGET;
        const known = WALK_SPEEDS.some(([v]) => v === c.speed);
        return [
          field('歩かせるもの', select(this.objectOptions(c.target, true), c.target, (v) => { c.target = v; re(); })),
          field('速さ（1マス動くのにかかる時間）', el('div', { class: 'ed-row' },
            select([...WALK_SPEEDS.map(([v, l]): Opt => [String(v), `${l}（${v}ms）`]), ...(known ? [] : [['', `その他（${c.speed}ms）`] as Opt])], known ? String(c.speed) : '', (v) => { if (v) { c.speed = +v; re(); } }),
            numInput(c.speed, (v) => { c.speed = v; re(); }, 50, 10000), 'ms')),
          ...this.walkSteps(c.steps, player, re),
          waitCheck(() => c.wait, (v) => { c.wait = v; }),
          player ? null : keepSel(() => c.keep, (v) => { c.keep = v; }),
          note('操作キャラクターと同じように、1マスずつ跳ねて進みます。左右へ動くと、その向きを向きます。ぶつかるオブジェクトや操作キャラクターは通り抜け、盤面の無い所へ出る移動は飛ばします。操作キャラクターが出入口を踏んでも、区域は移りません。'
            + '「歩き去る」は、その向きへカメラに映る範囲の外まで歩き、そこで取り除かれます（最後にだけ置けます。オブジェクトだけ）。'
            + '「待たない」にすると、歩いている間に次の処理へ進みます（複数を一緒に歩かせるとき）。イベントの終わりには、歩いているものが止まるのを待ちます。'),
        ];
      }
      case 'face': {
        const player = c.target === PLAYER_TARGET;
        return [
          field('向きを変えるもの', select(this.objectOptions(c.target, true), c.target, (v) => { c.target = v; re(); })),
          field('向き', select((Object.keys(FACE_LABEL) as FaceTo[]).map((k): Opt => [k, FACE_LABEL[k]]), c.facing, (v) => { c.facing = v as FaceTo; upd(); })),
          waitCheck(() => c.wait, (v) => { c.wait = v; }),
          player ? null : keepSel(() => c.keep, (v) => { c.keep = v; }),
          note('操作キャラクターと同じように、くるっと回って向きが変わります（画像のオブジェクトと操作キャラクター）。'),
        ];
      }
      case 'camera':
        return [
          field('映すもの', select([['', '操作キャラクター（追うように戻す）'], ...(c.board && !boardOptions(this.area).some((o) => o[0] === c.board) ? [[c.board, `（無い盤面：${c.board}）`] as Opt] : []), ...boardOptions(this.area)], c.board, (v) => { c.board = v; re(); })),
          field('動き方', select((Object.keys(EASE_LABEL) as MoveEase[]).map((k): Opt => [k, EASE_LABEL[k]]), c.ease, (v) => { c.ease = v as MoveEase; re(); })),
          c.ease === 'instant' ? null : timeField('動く時間（ミリ秒）', () => c.time, (v) => { c.time = v; }),
          waitCheck(() => c.wait, (v) => { c.wait = v; }),
          note('盤面を選ぶと、操作キャラクターがどこにいても、その盤面を映したままにします（操作キャラクターが別の盤面へ歩いても追いません）。イベントが終わると、自動で操作キャラクターへ戻ります。操作キャラクターがいる区域の盤面を選んでください。'),
        ];
      case 'screen':
        return [
          field('どうする', select([['dark', '暗くする'], ['light', '明るくする']], c.dark ? 'dark' : 'light', (v) => { c.dark = v === 'dark'; upd(); })),
          timeField('かかる時間（ミリ秒。0 で瞬間的に）', () => c.time, (v) => { c.time = v; }),
          waitCheck(() => c.wait, (v) => { c.wait = v; }),
          note('フィールド（盤面・オブジェクト・操作キャラクター）を暗くします。立ち絵とテキストボックスは暗い上に出ます。区域に入ったときに起きるイベントの最初に「0ミリ秒で暗くする」を置くと、暗い状態から始められます。暗いままイベントが終わると、自動で明るくなります。'),
        ];
      case 'wait':
        return [field('待つ時間（ミリ秒）', numInput(c.ms, (v) => { c.ms = v; upd(); }, 0, 600000, 100))];
      case 'flag':
        return [
          this.d.flags.length ? null : el('div', { class: 'ev-warn', text: 'フラグがありません。上の「フラグ」で作ってください。' }),
          field('フラグ', select([...(this.d.flags.some((f) => f.id === c.flag) ? [] : [['', c.flag ? `（無いフラグ：${c.flag}）` : '（フラグを選ぶ）'] as Opt]), ...this.d.flags.map((f): Opt => [f.id, f.name])], c.flag, (v) => { c.flag = v; upd(); })),
          field('どうする', select([['on', 'ON にする'], ['off', 'OFF にする']], c.on ? 'on' : 'off', (v) => { c.on = v === 'on'; upd(); })),
        ];
      case 'if':
        return [
          el('div', { class: 'ed-label', text: '条件（すべて満たすとき、上の枝へ。満たさないとき「満たさないとき」の枝へ）' }),
          condEditor(c.conds, this.d, upd, '条件なし（いつも満たす）'),
          note('どちらの枝も、終わったら「分岐の終わり」の後へ合流します。'),
        ];
      case 'shop':
        return [
          this.d.shops.length ? null : el('div', { class: 'ev-warn', text: '店がありません。上の「店」で作ってください。' }),
          field('店', select([...(this.d.shops.some((x) => x.id === c.shop) ? [] : [['', c.shop ? `（無い店：${c.shop}）` : '（店を選ぶ）'] as Opt]), ...this.d.shops.map((x): Opt => [x.id, x.name])], c.shop, (v) => { c.shop = v; upd(); })),
          note('店の画面を開き、閉じられるまで次の処理を待ちます。並ぶ品は、上の「店」で決めます。'),
        ];
      case 'attach':
        return [note('常駐駒にアビリティを付ける窓口を開き、閉じられるまで次の処理を待ちます。')];
      case 'look':
        return [note('操作キャラクターの見た目を選ぶ画面を開き、閉じられるまで次の処理を待ちます。選べるのは、軍師・歩兵（【憧れ】）と、常駐駒にいる駒種の標準の見た目です（仮）。選んだ見た目はセーブに残ります。')];
    }
  }
}

/** 一覧の中のイベントの id をすべて集める */
export function allEventIds(d: StoryData): string[] {
  return d.areas.flatMap((a) => a.objects.flatMap((o) => (o.events ?? []).map((e) => e.id)));
}

/** id の付け替え：オブジェクト・フラグ・キャラクターを指すところをすべて付け替える */
export function renameRefs(d: StoryData, kind: 'object' | 'flag' | 'character' | 'shop', from: string, to: string) {
  const fixConds = (conds: Cond[] | undefined) => { for (const c of conds ?? []) if (kind === 'flag' && c.type === 'flag' && c.flag === from) c.flag = to; };
  for (const s of d.shops) for (const it of s.items) fixConds(it.conds);
  for (const a of d.areas) for (const o of a.objects) {
    fixConds(o.appear);
    for (const e of o.events ?? []) {
      fixConds(e.conds);
      for (const c of walkCommands(e.commands)) {
        if (kind === 'object' && (c.type === 'place' || c.type === 'move' || c.type === 'remove' || c.type === 'walk' || c.type === 'face') && c.target === from) c.target = to;
        if (kind === 'flag' && c.type === 'flag' && c.flag === from) c.flag = to;
        if (kind === 'flag' && c.type === 'if') fixConds(c.conds);
        if (kind === 'character' && (c.type === 'show' || c.type === 'change' || c.type === 'hide') && c.character === from) c.character = to;
        if (kind === 'shop' && c.type === 'shop' && c.shop === from) c.shop = to;
      }
    }
  }
}

/** そのフラグ・キャラクター・店を使っている所の数 */
export function countRefs(d: StoryData, kind: 'flag' | 'character' | 'shop', id: string): number {
  let n = 0;
  const conds = (cs: Cond[] | undefined) => { for (const c of cs ?? []) if (kind === 'flag' && c.type === 'flag' && c.flag === id) n++; };
  for (const s of d.shops) for (const it of s.items) conds(it.conds);
  for (const a of d.areas) for (const o of a.objects) {
    conds(o.appear);
    for (const e of o.events ?? []) {
      conds(e.conds);
      for (const c of walkCommands(e.commands)) {
        if (kind === 'flag' && c.type === 'flag' && c.flag === id) n++;
        if (c.type === 'if') conds(c.conds);
        if (kind === 'character' && (c.type === 'show' || c.type === 'change' || c.type === 'hide') && c.character === id) n++;
        if (kind === 'shop' && c.type === 'shop' && c.shop === id) n++;
      }
    }
  }
  return n;
}
