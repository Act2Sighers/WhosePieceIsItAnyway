// ステージの画面（連戦）：出撃準備 → 戦闘 → 戦いの間（アップグレード・並べ直し）→ … → ボス戦 → クリア／失敗。
// ストーリー画面（storyScreen.ts）の中で、フィールドの代わりに出す。駒はキャラクター表示で描く。
import { Battle, SIM_DT } from '../core/battle';
import { PIECES, type PieceId } from '../core/pieces';
import { randomSeed, Rng } from '../core/rng';
import type { Placement, UnitMods } from '../core/types';
import { makeEnemy } from '../story/run/enemy';
import {
  addHelper, afterWin, battleSetups, freeCell, inPlayerZone, isBoss, loadout, runDef, startRun, withRng,
  holderOf, type RosterPiece, type RunMember, type RunState,
} from '../story/run/run';
import { STORY_BATTLE, storyPieceDef } from '../story/run/tables';
import { attachedDefs, holderCost, holderMods } from '../story/abilities/rules';
import { applyUpgrade, describeMods, needsTarget, targetNote, targetsOf, upgradeText, upgradeTitle, type Upgrade } from '../story/run/upgrades';
import type { StoryRuntime } from '../story/runtime';
import { stageById, stageTitle, type StageId, type StageRunDef } from '../story/stages';
import { BattleView } from './battleView';
import { pieceIcon } from './codexView';
import { CANVAS_PX, CELL, PAD, cellCenter, drawBoard, drawCrown, drawPiece, setupCanvas } from './draw';
import { RosterView } from './roster';
import { setStyleOverride } from './sprites';

/** 常駐駒の使用コスト（付けているアビリティの分を含む） */
const rosterCost = (p: RosterPiece) => holderCost(holderOf(p));

export interface DialogButton { label: string; primary?: boolean; act?: () => void }

/** ステージ画面がストーリー画面に頼むこと */
export interface StageHost {
  rt(): StoryRuntime;
  dialog(text: string, buttons: DialogButton[]): void;
  /** 中断セーブ（上書きの確認を含む） */
  save(): void;
  /** フィールドへ戻る（cleared ならクリアの処理と報酬） */
  leave(stage: StageId, cleared: boolean): void;
}

/** 戦闘の速さの選択肢 */
const SPEEDS = [1, 2, 4, 8];

interface Pick { piece: RosterPiece; x: number; y: number; royal: boolean }

type Phase =
  | { kind: 'none' }
  /** 出撃準備（enemy は1戦目の敵。入場した時点で決まる） */
  | { kind: 'prep'; stage: StageId; enemy: Placement[]; picks: Pick[] }
  | {
    kind: 'battle'; run: RunState; battle: Battle; view: BattleView; rosters: RosterView[];
    paused: boolean; acc: number; clock: number; endAt: number | null; shown: boolean;
  }
  /** 戦いの間（run.offer があれば3択、pending があれば対象選び、どちらも無ければ並べ直し） */
  | { kind: 'between'; run: RunState; pending: Upgrade | null };

const nowSec = () => performance.now() / 1000;
/** マスの名前（盤の縁の表記：列は 1〜9、行は a〜i） */
const cellName = (x: number, y: number) => `${x + 1}${'abcdefghi'[y]}`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class StageScreen {
  readonly el: HTMLElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly canvas: HTMLCanvasElement;
  private phase: Phase = { kind: 'none' };
  private speed = 1;
  /** 選んでいる駒（配置区域のマス） */
  private sel: { x: number; y: number } | null = null;
  /** 情報の欄に出している駒 */
  private info: { x: number; y: number } | null = null;
  private last = nowSec();
  private rosterTimer = 0;

  constructor(private readonly host: StageHost) {
    this.el = document.createElement('div');
    this.el.className = 'stage-screen hidden';
    this.el.innerHTML = `
      <div class="stage-main">
        <div class="stage-head"><span class="stage-title"></span><span class="stage-round"></span></div>
        <canvas class="stage-canvas"></canvas>
        <div class="stage-status" role="status"></div>
      </div>
      <div class="story-side stage-side">
        <div class="panel stage-panel"></div>
        <div class="panel stage-info-panel"><h3>駒の情報</h3><div class="stage-info"><p class="hint">盤の駒を選ぶと、ここに強化の内容が出ます。</p></div></div>
        <div class="panel stage-rosters hidden">
          <h3>味方<span class="roster-head"></span></h3><div class="roster" data-team="0"></div>
        </div>
        <div class="panel stage-rosters hidden">
          <h3>敵<span class="roster-head"></span></h3><div class="roster" data-team="1"></div>
        </div>
        <div class="panel stage-log-panel"><h3>このステージの強化</h3><ol class="stage-log"></ol></div>
      </div>`;
    this.canvas = this.q<HTMLCanvasElement>('.stage-canvas');
    this.ctx = setupCanvas(this.canvas, CANVAS_PX, CANVAS_PX);
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const r = this.canvas.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * CANVAS_PX, py = ((e.clientY - r.top) / r.height) * CANVAS_PX;
      const x = Math.floor((px - PAD) / CELL), y = Math.floor((py - PAD) / CELL);
      if (x >= 0 && y >= 0 && x < 9 && y < 9) this.clickCell(x, y);
    });
  }

  private q<T extends HTMLElement>(sel: string): T {
    return this.el.querySelector(sel) as T;
  }

  get active(): boolean {
    return this.phase.kind !== 'none';
  }

  /** 戦闘中か（タイトルへ戻るときは、セーブしていない進行として扱う） */
  get inBattle(): boolean {
    return this.phase.kind === 'battle';
  }

  private get rt() { return this.host.rt(); }

  // ---------------- 入る・出る ----------------

  /** ステージに入る：出撃準備から */
  enter(stage: StageId) {
    const def = stageById(stage).run!;
    const enemy = makeEnemy(def, 0, new Rng(randomSeed()));
    const picks: Pick[] = [];
    const roster = this.rt.roster ?? [];
    // 王位が固定の駒は必ず持ち込む。それ以外は上限に収まる分だけ、常駐駒の順に並べておく
    const fixed = def.royal !== 'choose' ? def.royal.fixed : null;
    const royal = fixed ? roster.find((p) => p.kind === fixed) : roster.find((p) => p.kind === 'OU') ?? roster[0];
    if (royal) {
      const c = freeCell(picks, true)!;
      picks.push({ piece: royal, ...c, royal: true });
    }
    for (const p of roster) {
      if (p === royal) continue;
      const next = loadout(def, [...picks.map((q) => ({ kind: q.piece.kind, royal: q.royal, cost: rosterCost(q.piece) })), { kind: p.kind, cost: rosterCost(p) }]);
      if (next.count > def.maxPieces || next.cost > def.maxCost) continue;
      const c = freeCell(picks);
      if (c) picks.push({ piece: p, ...c, royal: false });
    }
    this.phase = { kind: 'prep', stage, enemy, picks };
    this.show();
  }

  /** 中断セーブから再開する（戦いの間から） */
  resume(run: RunState) {
    this.phase = { kind: 'between', run, pending: null };
    this.show();
  }

  private show() {
    this.sel = null;
    this.info = null;
    this.el.classList.remove('hidden');
    this.refresh();
    this.setStatus('');
  }

  private close() {
    this.phase = { kind: 'none' };
    this.el.classList.add('hidden');
  }

  private leave(stage: StageId, cleared: boolean) {
    this.close();
    this.host.leave(stage, cleared);
  }

  private setStatus(text: string) {
    this.q<HTMLElement>('.stage-status').textContent = text;
  }

  // ---------------- 盤の操作（配置・並べ直し） ----------------

  /** 今動かせる駒（出撃準備・戦いの間の並べ直し） */
  private movable(): { x: number; y: number }[] | null {
    const p = this.phase;
    if (p.kind === 'prep') return p.picks;
    if (p.kind === 'between' && !p.run.offer && !p.pending) return p.run.members;
    return null;
  }

  private clickCell(x: number, y: number) {
    const p = this.phase;
    if (p.kind === 'none' || p.kind === 'battle') return;
    const list = this.movable();
    const enemy = p.kind === 'prep' ? p.enemy : p.run.enemy;
    const mine = (list ?? (p.kind === 'between' ? p.run.members : [])).find((m) => m.x === x && m.y === y);
    const foe = enemy.find((e) => e.x === x && e.y === y);
    if (list && this.sel && inPlayerZone(x, y)) {
      // 選んでいた駒を動かす（動かす先に駒があれば入れ替える）
      const from = list.find((m) => m.x === this.sel!.x && m.y === this.sel!.y);
      if (from && (from.x !== x || from.y !== y)) {
        const other = list.find((m) => m.x === x && m.y === y);
        if (other) { other.x = from.x; other.y = from.y; }
        from.x = x;
        from.y = y;
        this.sel = null;
        this.info = { x, y };
        this.refreshInfo();
        return;
      }
      this.sel = null;
      return;
    }
    if (mine || foe) this.info = { x, y };
    if (list && mine) this.sel = { x, y };
    this.refreshInfo();
  }

  // ---------------- 出撃準備 ----------------

  private prepPanel(p: Extract<Phase, { kind: 'prep' }>, def: StageRunDef): string {
    const lo = loadout(def, p.picks.map((q) => ({ kind: q.piece.kind, royal: q.royal, cost: rosterCost(q.piece) })));
    const fixed = def.royal !== 'choose' ? def.royal.fixed : null;
    const rows = (this.rt.roster ?? []).map((r) => {
      const pick = p.picks.find((q) => q.piece === r);
      const isFixed = !!pick?.royal && r.kind === fixed;
      let act = '';
      if (isFixed) act = '<span class="stage-fixed">王位（固定）</span>';
      else if (pick) act = `<button type="button" data-drop="${r.id}">外す</button>`;
      else {
        const next = loadout(def, [...p.picks.map((q) => ({ kind: q.piece.kind, royal: q.royal, cost: rosterCost(q.piece) })), { kind: r.kind, cost: rosterCost(r) }]);
        const ok = next.count <= def.maxPieces && next.cost <= def.maxCost && p.picks.length < 18;
        act = `<button type="button" data-add="${r.id}"${ok ? '' : ' disabled'}>持ち込む</button>`;
      }
      if (def.royal === 'choose' && pick) act += ` <button type="button" class="${pick.royal ? 'active' : ''}" data-crown="${r.id}">王位</button>`;
      return `<li class="stage-roster-row${pick ? ' on' : ''}" data-icon="${r.kind}"><span class="sr-name">${esc(PIECES[r.kind].name)}</span><span class="sr-cost">${isFixed ? '' : `コスト ${rosterCost(r)}`}</span><span class="sr-act">${act}</span></li>`;
    }).join('');
    return `
      <h3>出撃準備</h3>
      <p class="stage-limits">体数 <b>${lo.count}</b> / ${def.maxPieces}　コスト <b>${lo.cost}</b> / ${def.maxCost}</p>
      <ul class="stage-roster">${rows}</ul>
      <p class="hint">盤の駒を選んでから自陣のマスを選ぶと動かせます（駒どうしは入れ替わります）。右側は1戦目の敵です。</p>
      <div class="stage-buttons">
        <button type="button" class="primary" data-act="sortie">出撃</button>
        <button type="button" data-act="quit">ステージを出る</button>
      </div>`;
  }

  private prepClick(t: HTMLElement, p: Extract<Phase, { kind: 'prep' }>, def: StageRunDef) {
    const roster = this.rt.roster ?? [];
    const byId = (id: string | undefined) => roster.find((r) => r.id === id);
    if (t.dataset.add) {
      const r = byId(t.dataset.add);
      const c = freeCell(p.picks);
      if (r && c) p.picks.push({ piece: r, ...c, royal: false });
    } else if (t.dataset.drop) {
      p.picks = p.picks.filter((q) => q.piece.id !== t.dataset.drop || (q.royal && def.royal !== 'choose'));
    } else if (t.dataset.crown) {
      for (const q of p.picks) q.royal = q.piece.id === t.dataset.crown;
    } else if (t.dataset.act === 'sortie') {
      const err = this.prepError(p, def);
      if (err) return this.setStatus(err);
      const run = startRun(p.stage, p.picks.map((q) => ({ ...q })), p.enemy, randomSeed());
      return this.startBattle(run);
    } else if (t.dataset.act === 'quit') {
      return this.leave(p.stage, false);
    } else {
      return;
    }
    this.sel = null;
    this.refresh();
  }

  private prepError(p: Extract<Phase, { kind: 'prep' }>, def: StageRunDef): string | null {
    const lo = loadout(def, p.picks.map((q) => ({ kind: q.piece.kind, royal: q.royal, cost: rosterCost(q.piece) })));
    if (p.picks.filter((q) => q.royal).length !== 1) return '王位を持つ駒を1体選んでください。';
    if (p.picks.length < 2) return '王位の駒のほかに、少なくとも1体は持ち込んでください。';
    if (lo.count > def.maxPieces || lo.cost > def.maxCost) return '体数かコストが上限を超えています。';
    return null;
  }

  // ---------------- 戦闘 ----------------

  private startBattle(run: RunState) {
    const [l, r] = battleSetups(run);
    const battle = new Battle(l, r, randomSeed(), 'rich', STORY_BATTLE);
    const view = new BattleView(battle, () => {});
    this.phase = { kind: 'battle', run, battle, view, rosters: [], paused: false, acc: 0, clock: 0, endAt: null, shown: false };
    this.sel = null;
    this.info = null;
    this.refresh();
    this.setStatus('');
    setStyleOverride('unique');
    try {
      this.phase.rosters = this.el.querySelectorAll<HTMLElement>('.stage-rosters .roster').length
        ? [...this.el.querySelectorAll<HTMLElement>('.stage-rosters .roster')].map((el) => new RosterView(el, Number(el.dataset.team) as 0 | 1, battle))
        : [];
      for (const rv of this.phase.rosters) rv.render(battle);
    } finally {
      setStyleOverride(null);
    }
  }

  private battlePanel(p: Extract<Phase, { kind: 'battle' }>): string {
    const speeds = SPEEDS.map((s) => `<button type="button" data-speed="${s}" class="${s === this.speed ? 'active' : ''}">×${s}</button>`).join('');
    return `
      <h3>戦闘</h3>
      <div class="stage-buttons">
        <button type="button" data-act="pause">${p.paused ? '再開' : '一時停止'}</button>
        <button type="button" data-act="skip">スキップ</button>
      </div>
      <div class="stage-speed" role="group" aria-label="速度"><span>速度</span>${speeds}</div>
      <p class="hint">スキップすると、残りを一気に計算して結果だけを出します。</p>`;
  }

  private battleClick(t: HTMLElement, p: Extract<Phase, { kind: 'battle' }>) {
    if (t.dataset.speed) {
      this.speed = Number(t.dataset.speed);
    } else if (t.dataset.act === 'pause') {
      p.paused = !p.paused;
    } else if (t.dataset.act === 'skip') {
      if (!p.battle.result) {
        let n = 0;
        while (!p.battle.result && n++ < 200000) p.battle.step();
        p.view.consume(p.battle.drainEvents());
        p.clock = p.battle.time;
        p.endAt = nowSec() + 0.4;
      }
    } else {
      return;
    }
    this.refresh();
  }

  /** 戦闘が終わった：結果を出す */
  private battleOver(p: Extract<Phase, { kind: 'battle' }>) {
    const run = p.run, def = runDef(run);
    const label = `第${run.battle + 1}戦${isBoss(run) ? '（ボス戦）' : ''}`;
    if (p.battle.result?.winner === 0) {
      this.host.dialog(`${label} 勝利！\n${p.battle.result.reason}`, [{
        label: '次へ', primary: true, act: () => {
          this.rt.run = run;
          if (afterWin(run) === 'clear') {
            this.rt.run = undefined;
            this.leave(run.stage, true);
            return;
          }
          this.phase = { kind: 'between', run, pending: null };
          this.show();
          this.setStatus(`次は 第${run.battle + 1}戦 / ${def.battles}${isBoss(run) ? '（ボス戦）' : ''}`);
        },
      }]);
    } else {
      const why = p.battle.result?.winner === null ? '引き分け（時間切れ）は負けとして扱います。' : p.battle.result?.reason ?? '';
      this.host.dialog(`${label} 敗北……\n${why}\nステージは失敗です。フィールドへ戻ります。`, [{
        label: 'フィールドへ戻る', primary: true, act: () => {
          this.rt.run = undefined;
          this.leave(run.stage, false);
        },
      }]);
    }
  }

  // ---------------- 戦いの間 ----------------

  private betweenPanel(p: Extract<Phase, { kind: 'between' }>): string {
    const run = p.run, def = runDef(run);
    const next = `次は 第${run.battle + 1}戦 / ${def.battles}${isBoss(run) ? '（ボス戦）' : ''}`;
    const save = '<button type="button" data-act="save">中断してセーブ</button>';
    const giveUp = '<button type="button" data-act="giveup">ステージをあきらめる</button>';
    if (run.offer && !p.pending) {
      const cards = run.offer.map((u, i) => `
        <button type="button" class="upgrade-card" data-offer="${i}">
          <span class="uc-title">${esc(upgradeTitle(u))}</span>
          <span class="uc-text">${esc(upgradeText(u))}</span>
        </button>`).join('');
      return `
        <h3>戦いの間：アップグレード</h3>
        <p class="stage-next">${next}</p>
        <div class="upgrade-cards">${cards}</div>
        <div class="stage-buttons"><button type="button" data-act="pass">見送る</button>${save}</div>`;
    }
    if (p.pending) {
      const rows = targetsOf(run, p.pending).map((m) => {
        const note = targetNote(p.pending!, m);
        return `<li><button type="button" class="target-button" data-target="${m.id}" data-icon="${m.kind}">
          <span class="tb-name">${esc(PIECES[m.kind].name)}${m.royal ? '（王位）' : ''}${m.helper ? '（助っ人）' : ''}<span class="tb-cell">${cellName(m.x, m.y)}</span></span>
          ${note ? `<span class="tb-note">${esc(note)}</span>` : ''}</button></li>`;
      }).join('');
      return `
        <h3>対象を選ぶ：${esc(upgradeTitle(p.pending))}</h3>
        <ul class="target-list">${rows}</ul>
        <div class="stage-buttons"><button type="button" data-act="back">選び直す</button></div>`;
    }
    return `
      <h3>戦いの間：並べ直し</h3>
      <p class="stage-next">${next}</p>
      <p class="hint">盤の駒を選んでから自陣のマスを選ぶと動かせます。右側は次の戦いの敵です。</p>
      <div class="stage-buttons">
        <button type="button" class="primary" data-act="fight">次の戦いへ</button>
        ${save}${giveUp}
      </div>`;
  }

  private betweenClick(t: HTMLElement, p: Extract<Phase, { kind: 'between' }>) {
    const run = p.run;
    if (t.dataset.offer !== undefined && run.offer) {
      const u = run.offer[Number(t.dataset.offer)];
      if (!needsTarget(u)) return this.apply(p, u, null);
      const ts = targetsOf(run, u);
      // 対象が1体しかいない王位覚醒は、選ぶまでもない
      if (u.type === 'awaken' && ts.length === 1) return this.apply(p, u, ts[0]);
      p.pending = u;
    } else if (t.dataset.target && p.pending) {
      const m = run.members.find((q) => q.id === t.dataset.target);
      if (m) return this.apply(p, p.pending, m);
    } else if (t.dataset.act === 'back') {
      p.pending = null;
    } else if (t.dataset.act === 'pass') {
      run.offer = null;
      run.log.push(`第${run.battle}戦の後：見送った`);
      this.setStatus('アップグレードを見送りました');
    } else if (t.dataset.act === 'fight') {
      return this.startBattle(run);
    } else if (t.dataset.act === 'save') {
      return this.host.save();
    } else if (t.dataset.act === 'giveup') {
      return this.host.dialog('ステージをあきらめてフィールドへ戻りますか？　このステージで得た強化と助っ人は失われます。', [
        { label: 'あきらめる', primary: true, act: () => { this.rt.run = undefined; this.leave(run.stage, false); } },
        { label: 'やめる' },
      ]);
    } else {
      return;
    }
    this.refresh();
  }

  private apply(p: Extract<Phase, { kind: 'between' }>, u: Upgrade, target: RunMember | null) {
    const run = p.run;
    const msg = withRng(run, (rng) => applyUpgrade(run, u, target, rng, (kind: PieceId) => addHelper(run, kind)));
    run.log.push(`第${run.battle}戦の後：${msg}`);
    run.offer = null;
    p.pending = null;
    const m = target ?? (u.type === 'helper' ? run.members[run.members.length - 1] : null);
    if (m) this.info = { x: m.x, y: m.y };
    this.refresh();
    this.setStatus(msg);
  }

  // ---------------- 画面の更新 ----------------

  /** 右の欄と見出しを作り直す */
  private refresh() {
    const p = this.phase;
    if (p.kind === 'none') return;
    const stage = p.kind === 'prep' ? p.stage : p.run.stage;
    const s = stageById(stage), def = s.run!;
    this.q<HTMLElement>('.stage-title').textContent = stageTitle(s);
    const index = p.kind === 'prep' ? 0 : p.run.battle;
    this.q<HTMLElement>('.stage-round').textContent = `第${index + 1}戦 / ${def.battles}${index === def.battles - 1 ? '（ボス戦）' : ''}`;
    const panel = this.q<HTMLElement>('.stage-panel');
    panel.innerHTML = p.kind === 'prep' ? this.prepPanel(p, def) : p.kind === 'battle' ? this.battlePanel(p) : this.betweenPanel(p);
    setStyleOverride('unique');
    try {
      // 駒の小さな絵
      panel.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => el.prepend(pieceIcon(el.dataset.icon as PieceId, 28)));
    } finally {
      setStyleOverride(null);
    }
    // 対象を選ぶ一覧：指した駒を盤の上で示す
    panel.onpointerover = (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-target]')?.dataset.target;
      const ph = this.phase;
      const m = id && ph.kind === 'between' ? ph.run.members.find((q) => q.id === id) : null;
      if (m && (this.info?.x !== m.x || this.info?.y !== m.y)) {
        this.info = { x: m.x, y: m.y };
        this.refreshInfo();
      }
    };
    panel.onclick = (e) => {
      const t = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!t || t.disabled) return;
      const ph = this.phase;
      if (ph.kind === 'prep') this.prepClick(t, ph, def);
      else if (ph.kind === 'battle') this.battleClick(t, ph);
      else if (ph.kind === 'between') this.betweenClick(t, ph);
    };
    const battle = p.kind === 'battle';
    this.el.querySelectorAll<HTMLElement>('.stage-rosters').forEach((el) => el.classList.toggle('hidden', !battle));
    this.q<HTMLElement>('.stage-info-panel').classList.toggle('hidden', battle);
    const log = p.kind === 'prep' ? [] : p.run.log;
    this.q<HTMLElement>('.stage-log').innerHTML = log.length ? log.map((l) => `<li>${esc(l)}</li>`).join('') : '<li class="muted">まだありません</li>';
    this.refreshInfo();
  }

  /** 情報の欄 */
  private refreshInfo() {
    const box = this.q<HTMLElement>('.stage-info');
    const p = this.phase;
    if (!this.info || p.kind === 'none' || p.kind === 'battle') return;
    const { x, y } = this.info;
    const team = p.kind === 'prep' ? {} : p.run.team;
    const mine: { kind: PieceId; mods: UnitMods; royal?: boolean; helper?: boolean } | undefined = p.kind === 'prep'
      ? (() => { const q = p.picks.find((m) => m.x === x && m.y === y); return q && { kind: q.piece.kind, mods: holderMods(holderOf(q.piece)), royal: q.royal }; })()
      : p.run.members.find((m) => m.x === x && m.y === y);
    const foe = (p.kind === 'prep' ? p.enemy : p.run.enemy).find((e) => e.x === x && e.y === y);
    const t = mine ?? (foe && { kind: foe.kind, mods: foe.mods ?? {}, royal: foe.king });
    if (!t) {
      box.innerHTML = '<p class="hint">盤の駒を選ぶと、ここに強化の内容が出ます。</p>';
      return;
    }
    const d = storyPieceDef(t.kind);
    const lines = describeMods(t.kind, t.mods, mine ? team : {});
    // 付けているアビリティ（常駐駒の id から引く。助っ人・敵には無い）
    const owner = mine && 'id' in mine ? this.rt.roster?.find((r) => r.id === mine.id) : p.kind === 'prep' ? p.picks.find((m) => m.x === x && m.y === y)?.piece : undefined;
    const abil = owner ? attachedDefs(holderOf(owner)).map((d) => d.name) : [];
    if (abil.length) lines.unshift(`アビリティ：${abil.join('・')}`);
    const tags = [mine ? '味方' : '敵', t.royal ? '王位' : '', mine && 'helper' in t && t.helper ? '助っ人' : ''].filter(Boolean).join('・');
    box.innerHTML = `
      <p class="si-name"><b>${esc(PIECES[t.kind].name)}</b>　<span class="muted">${tags}</span></p>
      <p class="si-base muted">HP ${d.hp}　攻撃力 ${d.stepAtk}　行動間隔 ${d.interval}秒</p>
      ${lines.length ? `<ul class="si-mods">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : '<p class="muted">強化なし</p>'}`;
  }

  // ---------------- 描画 ----------------

  /** 毎フレーム呼ぶ */
  render() {
    const now = nowSec();
    const dt = Math.min(0.1, now - this.last);
    this.last = now;
    const p = this.phase;
    if (p.kind === 'none') return;
    setStyleOverride('unique');
    try {
      if (p.kind === 'battle') this.renderBattle(p, now, dt);
      else this.renderBoard(p.kind === 'prep' ? p.picks.map((q) => ({ kind: q.piece.kind, x: q.x, y: q.y, royal: q.royal })) : p.run.members, p.kind === 'prep' ? p.enemy : p.run.enemy, !!this.movable());
    } finally {
      setStyleOverride(null);
    }
  }

  private renderBattle(p: Extract<Phase, { kind: 'battle' }>, now: number, dt: number) {
    const b = p.battle;
    if (!p.paused) {
      if (!b.result) {
        p.acc += dt * this.speed;
        let n = 0;
        while (p.acc >= SIM_DT && n++ < 2000 && !b.result) {
          b.step();
          p.acc -= SIM_DT;
        }
        p.view.consume(b.drainEvents());
        p.clock = b.time;
      } else {
        p.clock += dt * this.speed;
      }
    }
    if (b.result && p.endAt === null) p.endAt = now + 1.2;
    p.view.render(this.ctx, p.clock);
    this.rosterTimer += dt;
    if (this.rosterTimer > 0.15) {
      this.rosterTimer = 0;
      for (const r of p.rosters) r.render(b);
      this.setStatus(`${b.time.toFixed(1)}秒　残り 味方${b.alive(0).length}／敵${b.alive(1).length}`);
    }
    if (b.result && p.endAt !== null && now >= p.endAt && !p.shown) {
      p.shown = true;
      this.battleOver(p);
    }
  }

  private renderBoard(mine: { kind: PieceId; x: number; y: number; royal?: boolean; helper?: boolean; mods?: UnitMods }[], enemy: Placement[], movable: boolean) {
    const ctx = this.ctx;
    drawBoard(ctx, { zones: true });
    const mark = (x: number, y: number, color: string, w: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.strokeRect(PAD + x * CELL + 3, PAD + y * CELL + 3, CELL - 6, CELL - 6);
    };
    if (this.info) mark(this.info.x, this.info.y, 'rgba(255,255,255,0.5)', 2);
    if (movable && this.sel) mark(this.sel.x, this.sel.y, '#ffd34d', 3);
    const badge = (cx: number, cy: number, text: string, bg: string) => {
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(cx + CELL * 0.32, cy - CELL * 0.3, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(text, cx + CELL * 0.32, cy - CELL * 0.3 + 1);
    };
    const strong = (m?: UnitMods) => !!m && Object.keys(m).length > 0;
    for (const e of enemy) {
      const [cx, cy] = cellCenter(e.x, e.y);
      drawPiece(ctx, e.kind, 1, cx, cy, 60);
      if (e.king) drawCrown(ctx, cx - CELL * 0.33, cy - CELL * 0.36, 16);
      if (strong(e.mods)) badge(cx, cy, '強', '#b0413e');
    }
    for (const m of mine) {
      const [cx, cy] = cellCenter(m.x, m.y);
      drawPiece(ctx, m.kind, 0, cx, cy, 60);
      if (m.royal) drawCrown(ctx, cx - CELL * 0.33, cy - CELL * 0.36, 16);
      if (m.helper) badge(cx, cy, '助', '#3f7d4a');
      else if (strong(m.mods)) badge(cx, cy, '強', '#2f6fd6');
    }
  }
}
