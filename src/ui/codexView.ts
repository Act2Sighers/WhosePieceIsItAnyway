// 図鑑の表示：駒種の説明カード（編成画面の「駒の情報」と共用）と、図鑑の重ね表示。
import { RULUM_MAX, SPELLS } from '../core/abilities';
import { CAT_LABEL, ENTRIES, SUMMARY, abilityTexts, findEntry, type AbilityText, type CodexCat, type Entry, type Ref } from '../core/codex';
import {
  COUNT_MAX, PALETTE_GROUPS, PIECES, PLACEABLE_IDS, ROYAL_HP_BONUS, STANDING_LABEL, TILE_COLOR_LABEL, TILE_COLOR_OF, pieceDef, slideMultiplier, standingOf,
  type PieceId,
} from '../core/pieces';
import { SAGE_SKIN } from '../core/battle';
import type { RuleSet } from '../core/types';
import { drawPiece, setupCanvas } from './draw';
import { drawMoveDiagram } from './editor';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}

/** 駒の画像だけを描いた小さなキャンバス */
export function pieceIcon(kind: PieceId, size: number, team: 0 | 1 = 0, opts: Parameters<typeof drawPiece>[6] = {}): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.className = 'piece-icon';
  c.style.width = c.style.height = `${size}px`;
  drawPiece(setupCanvas(c, size, size), kind, team, size / 2, size / 2, size * 0.94, { noLabel: size < 40, ...opts });
  return c;
}

/** 成り先・変身先の駒の見た目（unique 表示では元の駒のキャラクターで描く） */
const FORM_LOOK: Partial<Record<PieceId, { original: PieceId; skin?: string }>> = {
  SE: { original: 'KY' }, HS: { original: 'KE' }, RY: { original: 'HI' }, UM: { original: 'KA' },
  TO: { original: 'FU' }, NY: { original: 'KY' }, NK: { original: 'KE' }, NG: { original: 'GI' },
  KL: { original: 'CP', skin: 'chaturanga_Padati-Chan_Kauleyaka' }, CV: { original: 'CP', skin: 'chaturanga_Padati-Chan_Cultivate' },
  HR: { original: 'WP', skin: 'chess_SyronoPawn-Chan_HolyRemains' },
  SG: { original: 'CA', skin: SAGE_SKIN.SG }, BH: { original: 'CG', skin: SAGE_SKIN.BH }, RD: { original: 'CR', skin: SAGE_SKIN.RD },
  NA: { original: 'CM', skin: SAGE_SKIN.NA }, DV: { original: 'CK', skin: SAGE_SKIN.DV },
};
function formIcon(kind: PieceId, size: number): HTMLCanvasElement {
  const look = FORM_LOOK[kind];
  return pieceIcon(kind, size, 0, look ? { original: look.original, promoted: true, skin: look.skin ? { image: look.skin, label: false } : undefined } : {});
}

/** 動き方の図（count を渡すと、その持ち数のときの動き） */
export function moveDiagram(kind: PieceId, size: number, count?: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.className = 'move-diagram';
  c.style.width = c.style.height = `${size}px`;
  drawMoveDiagram(setupCanvas(c, size, size), kind, size, count);
  return c;
}

/** 持ち数ごとの動き方の一覧（エース・ナンバーズ） */
function countTable(kind: PieceId, onRef: (r: Ref) => void): HTMLElement {
  const box = el('section', 'count-table');
  box.append(el('h4', undefined, '持ち数ごとの動き'));
  const grid = el('div', 'count-grid');
  for (let n = 1; n <= COUNT_MAX; n++) {
    const f = el('figure', n === PIECES[kind].countStart ? 'start' : undefined);
    f.append(moveDiagram(kind, 64, n), el('figcaption', undefined, n === PIECES[kind].countStart ? `${n}（初期）` : String(n)));
    grid.append(f);
  }
  box.append(grid);
  const chips = refChips([{ cat: 'term', id: 'holding' }], onRef);
  if (chips) box.append(chips);
  return box;
}

/** 麻雀の駒の鳴き・翻の説明 */
function nakiNote(kind: PieceId, onRef: (r: Ref) => void): HTMLElement {
  const box = el('section', 'naki-note');
  box.append(el('h4', undefined, '鳴き・翻'));
  const st = standingOf(kind);
  const own = st ? `鳴くときは、自身を${TILE_COLOR_LABEL[TILE_COLOR_OF[st]]}（${STANDING_LABEL[st]}）として数える。` : '';
  box.append(el('p', undefined, esc(`翻の基本値 ${PIECES[kind].han}。待機できず、待機する場面では代わりに「鳴き」を行い、同じ行・列にいる駒の地位を色に読み替えて、同じ色の駒の数で一定時間だけ翻が上下する。${own}`)));
  const chips = refChips([{ cat: 'term', id: 'naki' }], onRef);
  if (chips) box.append(chips);
  return box;
}

/** 花札の駒の月の説明 */
function monthNote(kind: PieceId, onRef: (r: Ref) => void): HTMLElement {
  const d = PIECES[kind];
  const box = el('section', 'naki-note');
  box.append(el('h4', undefined, '月'));
  const m = d.monthly ? '月は駒ごとに1〜12月のどれか（プリセット「花札風」では固定、それ以外はランダム）。' : `${d.month}月の札。`;
  const extra = [
    d.avoidRecent ? `直近 ${d.avoidRecent} 回の移動で使った向きへは移動できない（攻撃は制限されない）。` : '',
  ].join('');
  box.append(el('p', undefined, esc(`${m}自身の月が回ってくると、しばらく攻撃力と行動ゲージの速さが上がる。${extra}`)));
  const chips = refChips([{ cat: 'term', id: 'month' }, ...(d.chiral ? [{ cat: 'term' as const, id: 'direction' }] : [])], onRef);
  if (chips) box.append(chips);
  return box;
}

const FAMILY_LABEL: Record<string, string> = { shogi: '将棋', chess: 'チェス', chaturanga: 'チャトランガ', trump: 'トランプ', mahjong: '麻雀', hanafuda: '花札' };
function familyLabel(kind: PieceId): string {
  const d = PIECES[kind];
  const fam = d.family === 'chess' ? `チェス（${d.color === 'black' ? '黒' : '白'}）` : FAMILY_LABEL[d.family];
  const st = standingOf(kind);
  return st ? `${fam}・${STANDING_LABEL[st]}` : fam;
}

/** HP・攻撃力・行動間隔の表 */
function statsTable(kind: PieceId, rule: RuleSet, royal: boolean): HTMLElement {
  const d = pieceDef(kind, rule === 'rich');
  const atk = d.slides.length ? `${d.atk}（1マス）〜${Math.round(d.atk * slideMultiplier(8))}（8マス）` : String(d.stepAtk);
  const rows: [string, string][] = [];
  if (!d.untargetable) rows.push(['HP', royal ? `${d.hp}（王駒なら ${d.hp + ROYAL_HP_BONUS}）` : String(d.hp)]);
  if (d.atk || d.stepAtk) rows.push(['攻撃力', atk], ['行動間隔', `${d.interval}秒`]);
  if (rule === 'rich' && RULUM_MAX[kind]) rows.push(['法力', `上限 ${RULUM_MAX[kind]}`]);
  if (rule === 'standard' && d.promoteTo) rows.push(['成り', d.promoteTo.map((p) => PIECES[p].name.replace(/^(黒|白)の/, '')).join('／')]);
  const t = el('table', 'stats');
  for (const [k, v] of rows) t.append(el('tr', undefined, `<th>${k}</th><td>${esc(v)}</td>`));
  return t;
}

const LEGEND = '図の見方：右が前方・下が駒の右手／●1マス動く／○初回だけ2マス／→突進／×攻撃だけ';

/** 参照のチップ（押すと図鑑のその項目へ） */
function refChips(refs: Ref[], onRef: (r: Ref) => void): HTMLElement | null {
  const list = refs.map((r) => ({ r, e: findEntry(r) })).filter((x): x is { r: Ref; e: Entry } => !!x.e);
  if (!list.length) return null;
  const box = el('div', 'refs');
  for (const { r, e } of list) {
    const b = el('button', `ref ref-${r.cat}`);
    b.type = 'button';
    b.innerHTML = `<small>${CAT_LABEL[r.cat]}</small>${esc(e.name)}`;
    b.addEventListener('click', () => onRef(r));
    box.append(b);
  }
  return box;
}

function abilityBlock(kindLabel: string, a: AbilityText, onRef: (r: Ref) => void): HTMLElement {
  const box = el('section', `ability-block ${kindLabel === '王位覚醒' ? 'royal' : 'promo'}`);
  box.append(el('h4', undefined, `<span class="tag">${kindLabel}</span>【${esc(a.name)}】`));
  box.append(el('p', 'cond', `<span class="label">条件</span>${esc(a.cond)}`));
  const ul = el('ul', 'effect');
  for (const line of a.effect) ul.append(el('li', undefined, esc(line)));
  box.append(ul);
  const chips = refChips(a.refs, onRef);
  if (chips) box.append(chips);
  return box;
}

export interface KindCardOpts {
  rule: RuleSet;
  onRef: (r: Ref) => void;
  /** 大まかな説明を出すか */
  summary?: boolean;
}

/** 駒種1つの説明カード */
export function kindCard(kind: PieceId, opts: KindCardOpts): HTMLElement {
  const card = el('article', 'kind-card');
  const head = el('header', 'kind-head');
  head.append(pieceIcon(kind, 56));
  head.append(el('div', 'kind-title', `<b>${esc(PIECES[kind].name)}</b><small>${familyLabel(kind)}</small>`));
  card.append(head);

  const sum = SUMMARY[kind];
  if (opts.summary !== false && sum) {
    const dl = el('dl', 'summary');
    const items: [string, string][] = opts.rule === 'rich'
      ? [['特徴', sum.role], ['成り', sum.promo], ['王位', sum.royal]]
      : [['特徴', sum.role]];
    for (const [k, v] of items) dl.append(el('dt', undefined, k), el('dd', undefined, esc(v)));
    card.append(dl);
  }

  const body = el('div', 'kind-body');
  const fig = el('figure', 'move');
  fig.append(moveDiagram(kind, 120));
  const side = el('div', 'kind-stats');
  side.append(statsTable(kind, opts.rule, true), el('p', 'legend', LEGEND));
  body.append(fig, side);
  card.append(body);
  if (PIECES[kind].countStart) card.append(countTable(kind, opts.onRef));
  if (PIECES[kind].han !== undefined) card.append(nakiNote(kind, opts.onRef));
  if (PIECES[kind].month !== undefined || PIECES[kind].monthly) card.append(monthNote(kind, opts.onRef));

  if (opts.rule === 'rich') {
    const { promo, royal } = abilityTexts(kind);
    if (promo) card.append(abilityBlock('成り', promo, opts.onRef));
    if (royal) card.append(abilityBlock('王位覚醒', royal, opts.onRef));
  }
  return card;
}

/** 図鑑の項目1つのカード（成り先・技・法術など） */
function entryCard(cat: Exclude<CodexCat, 'kind'>, e: Entry, onRef: (r: Ref) => void): HTMLElement {
  const card = el('article', `entry-card entry-${cat}`);
  card.id = `codex-${cat}-${e.id}`;
  const head = el('header', 'entry-head');
  if (e.piece) head.append(formIcon(e.piece, 44));
  const sp = e.spell ? SPELLS[e.spell] : null;
  head.append(el('div', 'entry-title',
    `<b>${esc(e.name)}</b>${sp ? `<span class="cost">${sp.cost}R${sp.big ? '・大技' : ''}</span>` : ''}` +
    (e.from ? `<small>${esc(e.from)}</small>` : '')));
  card.append(head);
  const main = el('div', 'entry-main');
  if (e.piece && !PIECES[e.piece].immobile && !PIECES[e.piece].untargetable) {
    const fig = el('figure', 'move');
    fig.append(moveDiagram(e.piece, 96));
    main.append(fig);
  }
  const text = el('div', 'entry-text');
  if (e.piece && !PIECES[e.piece].untargetable) text.append(statsTable(e.piece, 'rich', false));
  for (const t of e.text) text.append(el('p', undefined, esc(t)));
  const chips = e.refs ? refChips(e.refs, onRef) : null;
  if (chips) text.append(chips);
  main.append(text);
  card.append(main);
  return card;
}

// ---------------------------------------------------------------- 図鑑の重ね表示

type Tab = 'overview' | CodexCat;
const TABS: [Tab, string][] = [
  ['overview', '早見表'], ['kind', '駒種'], ['form', '成り先・変身先'], ['summon', '召喚・設置'],
  ['technique', '技'], ['spell', '法術'], ['terrain', '地形効果'], ['term', '用語'],
];

export class CodexView {
  private root: HTMLElement;
  private tabsEl: HTMLElement;
  private bodyEl: HTMLElement;
  private tab: Tab = 'overview';
  private kind: PieceId = 'FU';
  private lastFocus: Element | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    root.innerHTML = '';
    const box = el('div', 'codex-box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', '駒図鑑');
    const top = el('header', 'codex-top');
    top.append(el('h2', undefined, '駒図鑑<small>リッチルール</small>'));
    const close = el('button', 'codex-close', '閉じる');
    close.type = 'button';
    close.addEventListener('click', () => this.close());
    top.append(close);
    this.tabsEl = el('nav', 'codex-tabs');
    for (const [id, label] of TABS) {
      const b = el('button', undefined, label);
      b.type = 'button';
      b.dataset.tab = id;
      b.addEventListener('click', () => this.show(id));
      this.tabsEl.append(b);
    }
    this.bodyEl = el('div', 'codex-body');
    box.append(top, this.tabsEl, this.bodyEl);
    root.append(box);
    root.addEventListener('click', (ev) => { if (ev.target === root) this.close(); });
    window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !root.classList.contains('hidden')) this.close(); });
  }

  open(target?: { kind?: PieceId; ref?: Ref }) {
    this.lastFocus = document.activeElement;
    this.root.classList.remove('hidden');
    document.body.classList.add('codex-open');
    if (target?.kind) { this.kind = target.kind; this.show('kind'); } else if (target?.ref) this.goto(target.ref);
    else this.show(this.tab);
    (this.tabsEl.querySelector(`[data-tab="${this.tab}"]`) as HTMLElement | null)?.focus({ preventScroll: true });
  }

  close() {
    this.root.classList.add('hidden');
    document.body.classList.remove('codex-open');
    (this.lastFocus as HTMLElement | null)?.focus?.({ preventScroll: true });
  }

  goto(ref: Ref) {
    this.show(ref.cat);
    const t = this.bodyEl.querySelector<HTMLElement>(`#codex-${ref.cat}-${ref.id}`);
    if (t) {
      t.scrollIntoView({ block: 'start' });
      this.flash(t);
    }
  }

  private flash(t: HTMLElement) {
    t.classList.remove('flash');
    void t.offsetWidth;
    t.classList.add('flash');
  }

  private show(tab: Tab) {
    this.tab = tab;
    this.tabsEl.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    this.bodyEl.replaceChildren();
    this.bodyEl.scrollTop = 0;
    const onRef = (r: Ref) => this.goto(r);
    if (tab === 'overview') {
      this.bodyEl.append(el('p', 'codex-lead', `駒種${PLACEABLE_IDS.length}種の大まかな説明です。カードを押すと詳しい説明を開きます。`));
      for (const g of PALETTE_GROUPS) {
        const sec = el('section', 'ov-group');
        sec.append(el('h3', undefined, g.label));
        const grid = el('div', 'ov-grid');
        for (const k of g.ids) {
          const s = SUMMARY[k];
          const b = el('button', 'ov-card');
          b.type = 'button';
          const h = el('div', 'ov-head');
          const st = standingOf(k);
          h.append(pieceIcon(k, 40), el('b', undefined, esc(PIECES[k].name)));
          if (st) h.append(el('small', 'ov-standing', STANDING_LABEL[st]));
          b.append(h, el('dl', undefined,
            `<dt>特徴</dt><dd>${esc(s.role)}</dd><dt>成り</dt><dd>${esc(s.promo)}</dd><dt>王位</dt><dd>${esc(s.royal)}</dd>`));
          b.addEventListener('click', () => { this.kind = k; this.show('kind'); });
          grid.append(b);
        }
        sec.append(grid);
        this.bodyEl.append(sec);
      }
    } else if (tab === 'kind') {
      const wrap = el('div', 'kind-browser');
      const list = el('div', 'kind-list');
      for (const g of PALETTE_GROUPS) {
        list.append(el('span', 'kind-list-label', g.label));
        for (const k of g.ids) {
          const b = el('button', k === this.kind ? 'active' : undefined);
          b.type = 'button';
          b.title = PIECES[k].name;
          b.append(pieceIcon(k, 28), el('span', undefined, esc(PIECES[k].name.replace(/^(黒|白)の/, ''))));
          b.addEventListener('click', () => { this.kind = k; this.show('kind'); });
          list.append(b);
        }
      }
      // 成り・王位覚醒に出てくる項目は、カードの横にまとめて出す（チップを押すとそこへ移る）
      const { promo, royal } = abilityTexts(this.kind);
      const seen = new Set<string>();
      const related = el('div', 'kind-related');
      for (const ref of [...(promo?.refs ?? []), ...(royal?.refs ?? [])]) {
        const key = `${ref.cat}-${ref.id}`;
        const e = findEntry(ref);
        if (seen.has(key) || !e) continue;
        seen.add(key);
        related.append(entryCard(ref.cat, e, onRef));
      }
      const localRef = (ref: Ref) => {
        const t = related.querySelector<HTMLElement>(`#codex-${ref.cat}-${ref.id}`);
        if (!t) return this.goto(ref);
        t.scrollIntoView({ block: 'nearest' });
        this.flash(t);
      };
      if (related.children.length) related.prepend(el('h3', undefined, '関連する項目'));
      wrap.append(list, kindCard(this.kind, { rule: 'rich', onRef: localRef }), related);
      this.bodyEl.append(wrap);
      // 横に流れる一覧（狭い画面）では、選んだ駒が見える位置まで送る
      const act = list.querySelector<HTMLElement>('button.active');
      if (act && list.scrollWidth > list.clientWidth) list.scrollLeft = act.offsetLeft - (list.clientWidth - act.offsetWidth) / 2;
    } else {
      const lead: Partial<Record<CodexCat, string>> = {
        form: '成りや王位覚醒でなる駒です。',
        summon: '能力で盤上に現れる駒です。',
        technique: '黒のナイト・ルーク・ビショップ（【開発】）と白のナイト・ルーク・ビショップ（【発見】）が成りで修得する、行動に付く効果です。',
        spell: '法力を払って使う特殊な行動です。法力の仕組みは「用語」の「法力・法術」を見てください。',
        terrain: 'マスに付く効果です。駒と同じマスに重なれ、攻撃されず、移動も妨げません。',
        term: '説明文に出てくる言葉です。',
      };
      if (lead[tab]) this.bodyEl.append(el('p', 'codex-lead', lead[tab]!));
      const grid = el('div', 'entry-grid');
      for (const e of ENTRIES[tab]) grid.append(entryCard(tab, e, onRef));
      this.bodyEl.append(grid);
    }
  }
}
