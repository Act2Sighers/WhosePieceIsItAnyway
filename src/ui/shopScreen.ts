// 拠点の店と、アビリティの付け外しの窓口と、操作キャラクターの見た目を選ぶ画面
// （イベントの処理「店を開く」「付け外しの窓口を開く」「操作キャラクターの見た目を変える」で開く）。
// フィールドの上に重ねて出し、閉じるとイベントの続きへ戻る。買う・付けるときは確認の窓を出す。
import { PIECES, type PieceId } from '../core/pieces';
import { abilitiesOfGroup, abilityById, allAbilities } from '../story/abilities/catalog';
import { ABILITY_MAX, abilityPrice, attach, attachedDefs, checkAttach, holderCost, PIECE_BUY_MAX, piecePrice } from '../story/abilities/rules';
import type { AbilityDef } from '../story/abilities/types';
import type { ShopDef } from '../story/eventTypes';
import { addToRoster, holderOf, type RosterPiece } from '../story/run/run';
import { pieceCost } from '../story/run/tables';
import type { StoryRuntime } from '../story/runtime';
import { pieceIcon } from './codexView';
import { drawCharacter, TEAM_COLOR } from './draw';
import { PLAYER_LOOK, STRATEGIST_LOOK } from './fieldView';
import { standardUniqueName, uniqueSprite } from './sprites';
import type { DialogButton } from './stageScreen';

export interface ShopHost {
  rt(): StoryRuntime;
  /** 確認の窓（選ぶまで進めない） */
  dialog(text: string, buttons: DialogButton[]): void;
  /** 手持ち（PZ・常駐駒）が変わった */
  changed(): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** 店に並ぶ品1つ */
type Offer = { type: 'piece'; kind: PieceId } | { type: 'ability'; def: AbilityDef };

type Mode = { kind: 'shop'; def: ShopDef } | { kind: 'attach'; sel: string | null } | { kind: 'look' };

/** 操作キャラクターの見た目の候補1つ */
interface LookChoice { image: string; name: string }

export class ShopScreen {
  readonly el: HTMLElement;
  private mode: Mode | null = null;
  private onClose: (() => void) | null = null;
  private note = '';

  constructor(private readonly host: ShopHost) {
    this.el = document.createElement('div');
    this.el.className = 'shop-overlay hidden';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.addEventListener('click', (e) => this.click(e));
  }

  get isOpen(): boolean { return !!this.mode; }

  openShop(def: ShopDef, onClose: () => void) {
    this.mode = { kind: 'shop', def };
    this.show(onClose);
  }

  openAttach(onClose: () => void) {
    this.mode = { kind: 'attach', sel: this.host.rt().roster?.[0]?.id ?? null };
    this.show(onClose);
  }

  openLook(onClose: () => void) {
    this.mode = { kind: 'look' };
    this.show(onClose);
  }

  close() {
    if (!this.mode) return;
    this.mode = null;
    this.el.classList.add('hidden');
    this.el.innerHTML = '';
    const f = this.onClose;
    this.onClose = null;
    f?.();
  }

  private show(onClose: () => void) {
    this.onClose = onClose;
    this.note = '';
    this.el.classList.remove('hidden');
    this.render();
    // テキストを Enter で送っていた続きで閉じてしまわないよう、ボタンではなく窓そのものに合わせる
    this.el.querySelector<HTMLElement>('.shop-box')?.focus();
  }

  private get rt() { return this.host.rt(); }

  private render() {
    const m = this.mode;
    if (!m) return;
    const title = m.kind === 'shop' ? m.def.name : m.kind === 'attach' ? 'アビリティの付け外し' : '操作キャラクターの見た目';
    const body = m.kind === 'shop' ? this.shopBody(m.def) : m.kind === 'attach' ? this.attachBody(m) : this.lookBody();
    this.el.innerHTML = `
      <div class="shop-box" tabindex="-1">
        <div class="shop-head"><h3>${esc(title)}</h3><span class="shop-pz">${this.rt.pz} PZ</span></div>
        <div class="shop-body">${body}</div>
        <p class="shop-note" role="status">${esc(this.note)}</p>
        <div class="shop-foot"><button type="button" class="shop-close">閉じる</button></div>
      </div>`;
    this.el.querySelectorAll<HTMLElement>('[data-icon]').forEach((x) => x.prepend(pieceIcon(x.dataset.icon as PieceId, 32)));
    this.el.querySelectorAll<HTMLElement>('[data-look-img]').forEach((x) => x.prepend(lookCanvas(x.dataset.lookImg!, 72)));
  }

  // ---------------- 店 ----------------

  /**
   * 並んでいる品（条件を満たすもの。分類の品はその分類のアビリティすべてに広げ、重なりは除く）。
   * 駒は、一度手に入れたことのある駒種（常駐駒にいる駒種）だけが並ぶ。
   * 付けられる駒種が決まっているアビリティは、その駒種が常駐駒にいるときだけ並ぶ。まだ無いアビリティは並べない
   */
  private items(def: ShopDef): Offer[] {
    const kinds = new Set((this.rt.roster ?? []).map((p) => p.kind as string));
    const out: Offer[] = [];
    const seen = new Set<string>();
    const add = (o: Offer) => {
      const k = o.type === 'piece' ? `p:${o.kind}` : `a:${o.def.id}`;
      if (!seen.has(k)) { seen.add(k); out.push(o); }
    };
    const addAbility = (d: AbilityDef | undefined) => {
      if (d && (!d.kinds || d.kinds.some((k) => kinds.has(k)))) add({ type: 'ability', def: d });
    };
    for (const it of def.items) {
      if (!this.rt.condsOk(it.conds)) continue;
      if (it.type === 'piece') { if (kinds.has(it.kind)) add({ type: 'piece', kind: it.kind as PieceId }); }
      else if (it.type === 'ability') addAbility(abilityById(it.ability));
      else for (const d of abilitiesOfGroup(it.group)) addAbility(d);
    }
    return out;
  }

  private shopBody(def: ShopDef): string {
    const items = this.items(def);
    if (!items.length) return '<p class="muted">今は何も並んでいません。</p>';
    let group = '';
    const rows = items.map((it, i) => {
      const o = this.offer(it);
      const g = it.type === 'piece' ? '駒' : it.def.group;
      const head = g !== group ? `<li class="shop-group">${esc(g)}</li>` : '';
      group = g;
      return `${head}<li class="shop-row"${o.icon ? ` data-icon="${o.icon}"` : ''}>
        <div class="shop-row-main"><b>${esc(o.name)}</b><span class="muted">${esc(o.sub)}</span>${o.text ? `<span class="shop-text">${esc(o.text)}</span>` : ''}</div>
        <span class="shop-price">${o.price === null ? '' : `${o.price} PZ`}</span>
        <button type="button" data-buy="${i}"${o.block ? ` disabled title="${esc(o.block)}"` : ''}>${o.block && o.price === null ? esc(o.block) : '買う'}</button>
      </li>`;
    }).join('');
    return `<ul class="shop-list">${rows}</ul>`;
  }

  /** 品の表示と、買えない理由 */
  private offer(it: Offer): { name: string; sub: string; text: string; icon?: PieceId; price: number | null; block: string | null } {
    const rt = this.rt;
    if (it.type === 'piece') {
      const kind = it.kind;
      const n = rt.bought.pieces[kind] ?? 0;
      const sub = `コスト ${pieceCost(kind)}・買った数 ${n} / ${PIECE_BUY_MAX}`;
      if (n >= PIECE_BUY_MAX) return { name: PIECES[kind].name, sub, text: '', icon: kind, price: null, block: '売り切れ' };
      const price = piecePrice(kind, n);
      return { name: PIECES[kind].name, sub, text: '', icon: kind, price, block: rt.pz < price ? 'PZ が足りません' : null };
    }
    const def = it.def;
    const n = rt.bought.abilities[def.id] ?? 0;
    const owned = rt.abilities[def.id] ?? 0;
    const held = owned + this.attachedCount(def.id);
    const sub = `手持ち ${owned}${def.cost ? `・付けるとコスト +${def.cost}` : ''}`;
    if (def.maxOwned !== undefined && held >= def.maxOwned) return { name: def.name, sub, text: def.text, price: null, block: '持てる数の上限です' };
    const price = abilityPrice(def, n);
    return { name: def.name, sub, text: def.text, price, block: rt.pz < price ? 'PZ が足りません' : null };
  }

  private attachedCount(id: string): number {
    return (this.rt.roster ?? []).reduce((a, p) => a + (p.abilities?.includes(id) ? 1 : 0), 0);
  }

  private buy(it: Offer) {
    const o = this.offer(it);
    if (o.block || o.price === null) return;
    const price = o.price;
    this.host.dialog(`「${o.name}」を ${price} PZ で買いますか？\n（手持ち ${this.rt.pz} PZ → ${this.rt.pz - price} PZ）`, [
      { label: '買う', primary: true, act: () => {
        const rt = this.rt;
        if (rt.pz < price) return;
        rt.pz -= price;
        if (it.type === 'piece') {
          addToRoster(rt.roster ??= [], [it.kind]);
          rt.bought.pieces[it.kind] = (rt.bought.pieces[it.kind] ?? 0) + 1;
          this.note = `常駐駒に「${o.name}」が加わりました。`;
        } else {
          const id = it.def.id;
          rt.abilities[id] = (rt.abilities[id] ?? 0) + 1;
          rt.bought.abilities[id] = (rt.bought.abilities[id] ?? 0) + 1;
          this.note = `「${o.name}」を手に入れました。付け外しの窓口で常駐駒に付けられます。`;
        }
        this.host.changed();
        this.render();
      } },
      { label: 'やめる' },
    ]);
  }

  // ---------------- 付け外しの窓口 ----------------

  /** 常駐駒の呼び名（同じ駒種が複数いれば番号を付ける） */
  private pieceLabel(p: RosterPiece): string {
    const same = (this.rt.roster ?? []).filter((q) => q.kind === p.kind);
    return same.length > 1 ? `${PIECES[p.kind].name} ${same.indexOf(p) + 1}` : PIECES[p.kind].name;
  }

  private ownedDefs(): { def: AbilityDef; n: number }[] {
    return Object.entries(this.rt.abilities)
      .map(([id, n]) => ({ def: abilityById(id), n }))
      .filter((x): x is { def: AbilityDef; n: number } => !!x.def && x.n > 0)
      // 一覧の順（分類ごと）に並べる
      .sort((a, b) => allAbilities().indexOf(a.def) - allAbilities().indexOf(b.def));
  }

  private attachBody(m: Extract<Mode, { kind: 'attach' }>): string {
    const roster = this.rt.roster ?? [];
    if (!roster.length) return '<p class="muted">常駐駒がいません。</p>';
    const sel = roster.find((p) => p.id === m.sel) ?? roster[0];
    const list = roster.map((p) => `<li><button type="button" class="shop-piece${p === sel ? ' active' : ''}" data-sel="${p.id}" data-icon="${p.kind}">
      <span>${esc(this.pieceLabel(p))}</span><small class="muted">アビリティ ${attachedDefs(holderOf(p)).length} / ${ABILITY_MAX}・コスト ${holderCost(holderOf(p))}</small></button></li>`).join('');
    const h = holderOf(sel);
    const attached = attachedDefs(h);
    const owned = this.ownedDefs();
    const rows = owned.map(({ def, n }) => {
      const c = checkAttach(h, def, n);
      const extra = c.ok && c.replaces.length ? `（${c.replaces.map((d) => d.name).join('・')} を上書き）` : '';
      return `<li class="shop-row">
        <div class="shop-row-main"><b>${esc(def.name)}</b><span class="muted">${esc(def.group)}・手持ち ${n}${def.cost ? `・コスト +${def.cost}` : ''}</span><span class="shop-text">${esc(def.text)}</span>
        ${c.ok ? (extra ? `<span class="shop-warn">${esc(extra)}</span>` : '') : `<span class="shop-warn">${esc(c.reason ?? '')}</span>`}</div>
        <span></span>
        <button type="button" data-attach="${esc(def.id)}"${c.ok ? '' : ' disabled'}>付ける</button>
      </li>`;
    }).join('');
    return `<div class="shop-attach">
      <ul class="shop-pieces">${list}</ul>
      <div class="shop-attach-side">
        <h4>${esc(this.pieceLabel(sel))} が付けているアビリティ</h4>
        ${attached.length ? `<ul class="shop-attached">${attached.map((d) => `<li>${esc(d.name)}</li>`).join('')}</ul>` : '<p class="muted">まだありません。</p>'}
        <h4>手持ちのアビリティ</h4>
        ${owned.length ? `<ul class="shop-list">${rows}</ul>` : '<p class="muted">手持ちのアビリティがありません（店で買えます）。</p>'}
        <p class="hint">付けたアビリティは外せません。1体に ${ABILITY_MAX} 個まで付けられます。</p>
      </div>
    </div>`;
  }

  private tryAttach(id: string) {
    const m = this.mode;
    if (m?.kind !== 'attach') return;
    const p = (this.rt.roster ?? []).find((q) => q.id === m.sel) ?? this.rt.roster?.[0];
    const def = abilityById(id);
    if (!p || !def) return;
    const h = holderOf(p);
    const c = checkAttach(h, def, this.rt.abilities[id] ?? 0);
    if (!c.ok) return;
    const before = holderCost(h);
    const lines = [`「${def.name}」を「${this.pieceLabel(p)}」に付けますか？`, '付けたアビリティは外せません。'];
    if (c.replaces.length) lines.push(`上書きされて消えるもの：${c.replaces.map((d) => d.name).join('・')}（何も戻りません）`);
    if (c.costAfter !== before) lines.push(`使用コスト ${before} → ${c.costAfter}`);
    this.host.dialog(lines.join('\n'), [
      { label: '付ける', primary: true, act: () => {
        attach(p, def, c);
        const n = (this.rt.abilities[id] ?? 0) - 1;
        if (n > 0) this.rt.abilities[id] = n;
        else delete this.rt.abilities[id];
        this.note = `「${this.pieceLabel(p)}」に「${def.name}」を付けました。`;
        this.host.changed();
        this.render();
      } },
      { label: 'やめる' },
    ]);
  }

  // ---------------- 操作キャラクターの見た目 ----------------

  /**
   * 選べる見た目（仮）：軍師・歩兵（【憧れ】）と、常駐駒にいる駒種の標準の見た目（常駐駒の並び順、同じ駒種は1つ）。
   * 後で、条件によって変身後の見た目や特別な見た目も足す
   */
  private lookChoices(): LookChoice[] {
    const out: LookChoice[] = [
      { image: STRATEGIST_LOOK, name: '軍師' },
      { image: PLAYER_LOOK, name: '歩兵（【憧れ】）' },
    ];
    for (const p of this.rt.roster ?? []) {
      const image = standardUniqueName(p.kind);
      if (image && !out.some((c) => c.image === image)) out.push({ image, name: PIECES[p.kind].name });
    }
    return out.filter((c) => uniqueSprite(c.image));
  }

  private lookBody(): string {
    const cur = this.rt.look ?? PLAYER_LOOK;
    const items = this.lookChoices().map((c) => `<li><button type="button" class="shop-look${c.image === cur ? ' active' : ''}" data-look="${esc(c.image)}" data-look-img="${esc(c.image)}"${c.image === cur ? ' aria-pressed="true"' : ''}>
      <span>${esc(c.name)}</span></button></li>`).join('');
    return `<ul class="shop-looks">${items}</ul><p class="hint">押した見た目にすぐ変わります。</p>`;
  }

  private setLook(image: string) {
    const c = this.lookChoices().find((x) => x.image === image);
    if (!c) return;
    this.rt.look = image === PLAYER_LOOK ? undefined : image;
    this.note = `見た目を「${c.name}」にしました。`;
    this.host.changed();
    this.render();
  }

  // ---------------- 操作 ----------------

  private click(e: MouseEvent) {
    const t = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!t || t.disabled) return;
    const m = this.mode;
    if (!m) return;
    if (t.classList.contains('shop-close')) return this.close();
    if (t.dataset.buy !== undefined && m.kind === 'shop') {
      const it = this.items(m.def)[Number(t.dataset.buy)];
      if (it) this.buy(it);
    } else if (t.dataset.sel !== undefined && m.kind === 'attach') {
      m.sel = t.dataset.sel;
      this.note = '';
      this.render();
    } else if (t.dataset.attach !== undefined) {
      this.tryAttach(t.dataset.attach);
    } else if (t.dataset.look !== undefined && m.kind === 'look') {
      this.setLook(t.dataset.look);
    }
  }
}

/** 見た目の候補の絵（縁取り付き） */
function lookCanvas(image: string, px: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1;
  c.width = c.height = Math.round(px * dpr);
  c.style.width = c.style.height = `${px}px`;
  const ctx = c.getContext('2d')!;
  ctx.scale(dpr, dpr);
  const sp = uniqueSprite(image);
  if (sp) drawCharacter(ctx, sp, px / 2, px / 2, px * 0.9, 1, TEAM_COLOR[0]);
  return c;
}
