import { Battle, SIM_DT, TECHNIQUE_NAME } from './core/battle';
import { PRESETS, makePreset, migrateSetup, validateSetup, type PresetId } from './core/formations';
import { COUNT_MAX, MAX_NON_KING, NATIVE_KING_IDS, PALETTE_GROUPS, PIECES, ROYAL_HP_BONUS, TILE_COLOR_LABEL, monthAt, pieceDef, type PieceId } from './core/pieces';
import { Rng, randomSeed } from './core/rng';
import type { RuleSet, Team, TeamSetup, Unit } from './core/types';
import { RICH, SPELLS, awakeningOf, promotionOf, promotionProgress, rulumMax } from './core/abilities';
import { alliesAdjacent, defOf, attackMultiplier, chattyFactor, countDeficit, dayPhase, hanOf, isBlooming, isCounted, monthOf, tileColorOf, liveTurrets, liveCogs, lunarFactor, onSunLine, royalTrait } from './core/rules';
import { BattleView, type LogEntry } from './ui/battleView';
import { BOARD_STYLES, boardStyle, setBoardStyle, type BoardStyle } from './ui/boardStyle';
import { CodexView, kindCard } from './ui/codexView';
import { CANVAS_PX, CELL, PAD, drawCrown, drawPiece, setupCanvas } from './ui/draw';
import { Editor, type Tool } from './ui/editor';
import { RosterView } from './ui/roster';
import { newProgress } from './story/runtime';
import { StoryScreen } from './ui/storyScreen';
import { World } from './story/field';
import { builtinStory } from './story/builtin';
import { loadStory, purgeOldStorySave } from './story/save';
import { TITLE_URL, loadSprites, pieceStyle, setPieceStyle, setTiltPieces, tiltPieces } from './ui/sprites';

await loadSprites();
if (TITLE_URL) {
  const logo = document.querySelector<HTMLImageElement>('#logo')!;
  logo.src = TITLE_URL;
  logo.hidden = false;
  document.querySelector<HTMLElement>('header h1')!.classList.add('visually-hidden');
  const big = document.querySelector<HTMLImageElement>('#title-logo')!;
  big.src = TITLE_URL;
  big.alt = 'Whose Piece Is It, Anyway?';
  big.hidden = false;
  document.querySelector<HTMLElement>('.title-text')!.classList.add('visually-hidden');
}

const STORAGE_KEY = 'wpiia.setups.v1';
const RULE_KEY = 'wpiia.rule';
const CROWNS_KEY = 'wpiia.crowns';
const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;

// ---------------- 状態 ----------------
type Mode = 'editor' | 'battle';
let mode: Mode = 'editor';
let battle: Battle | null = null;
let view: BattleView | null = null;
let running = false;
let speed = 1;
let acc = 0;
let viewClock = 0;
let battleSetups: [TeamSetup, TeamSetup] | null = null;
let rule: RuleSet = (() => {
  try { return localStorage.getItem(RULE_KEY) === 'standard' ? 'standard' : 'rich'; } catch { return 'rich'; }
})();
let battleRule: RuleSet = rule;
/** 二人王冠ルール（1チームに王駒を2体まで）なら 2 */
let crowns: 1 | 2 = (() => {
  try { return localStorage.getItem(CROWNS_KEY) === '2' ? 2 : 1; } catch { return 1; }
})();

function loadSetups(): [TeamSetup, TeamSetup] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const s = (JSON.parse(raw) as [TeamSetup, TeamSetup]).map(migrateSetup) as [TeamSetup, TeamSetup];
      // 二人王冠ルールでないときに王駒が2体ある保存データは、後の王冠を外す
      if (crowns === 1) for (const t of s) t.pieces.filter((p) => p.king).slice(1).forEach((p) => { p.king = false; });
      if (!validateSetup(0, s[0], 'rich', crowns) && !validateSetup(1, s[1], 'rich', crowns)) return s;
    }
  } catch { /* 壊れた保存データは無視 */ }
  const rng = new Rng(randomSeed());
  return [makePreset('shogi', 0, rng), makePreset('chessBlack', 1, rng)];
}

const editor = new Editor(loadSetups(), () => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(editor.setups));
  } catch { /* 保存できない環境では無視 */ }
  $<HTMLElement>('#start-error').textContent = '';
  refreshPanels();
});
editor.canCrown = (kind) => rule === 'rich' || NATIVE_KING_IDS.includes(kind);
editor.crowns = crowns;
editor.onRefuse = (msg) => { $<HTMLElement>('#start-error').textContent = msg; };

// ---------------- キャンバス ----------------
const canvas = $<HTMLCanvasElement>('#board');
const ctx = setupCanvas(canvas, CANVAS_PX, CANVAS_PX);
const tooltip = $<HTMLDivElement>('#tooltip');

function canvasPoint(ev: MouseEvent): [number, number] {
  const r = canvas.getBoundingClientRect();
  return [((ev.clientX - r.left) / r.width) * CANVAS_PX, ((ev.clientY - r.top) / r.height) * CANVAS_PX];
}
function cellOf(px: number, py: number): { x: number; y: number } | null {
  const x = Math.floor((px - PAD) / CELL), y = Math.floor((py - PAD) / CELL);
  return x >= 0 && y >= 0 && x < 9 && y < 9 ? { x, y } : null;
}

canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

// タッチ：2本指（拡大・縮小）の間は編成の操作をしない。1本指のタップは指を離したときに確定する
const touches = new Set<number>();
let pendingTap: { x: number; y: number } | null = null;

canvas.addEventListener('pointerdown', (ev) => {
  if (ev.pointerType === 'touch') {
    touches.add(ev.pointerId);
    if (touches.size > 1) {
      editor.drag = null;
      pendingTap = null;
      return;
    }
  }
  const [px, py] = canvasPoint(ev);
  if (mode === 'battle') {
    // タッチでは、タップした駒の情報を出す（もう一度何もない所をタップすると消える）
    if (ev.pointerType !== 'mouse') showUnitTip(ev, px, py);
    return;
  }
  const c = cellOf(px, py);
  if (!c) return;
  if (ev.button === 2) {
    editor.remove(c.x, c.y);
    return;
  }
  const hit = editor.pieceAt(c.x, c.y);
  if (hit) {
    editor.drag = { team: hit.team, x: c.x, y: c.y, px, py, moved: false };
    showInfo(hit.p.kind);
  } else if (ev.pointerType === 'touch') pendingTap = c;
  else editor.applyTool(c.x, c.y);
});
const releaseTouch = (ev: PointerEvent) => {
  if (ev.pointerType === 'touch') touches.delete(ev.pointerId);
};
window.addEventListener('pointercancel', (ev) => {
  releaseTouch(ev);
  editor.drag = null;
  pendingTap = null;
});
window.addEventListener('pointermove', (ev) => {
  const [px, py] = canvasPoint(ev);
  const c = cellOf(px, py);
  if (mode === 'editor') {
    if (ev.pointerType !== 'touch') editor.hover = c;
    const d = editor.drag;
    if (d) {
      if (!c || c.x !== d.x || c.y !== d.y) d.moved = true;
      d.px = px;
      d.py = py;
    }
    if (pendingTap && (!c || c.x !== pendingTap.x || c.y !== pendingTap.y)) pendingTap = null;
    const hit = ev.pointerType === 'mouse' && c && editor.pieceAt(c.x, c.y);
    if (hit) showInfo(hit.p.kind);
  } else if (ev.pointerType === 'mouse') showUnitTip(ev, px, py);
});
window.addEventListener('pointerup', (ev) => {
  releaseTouch(ev);
  if (mode !== 'editor') return;
  const [px, py] = canvasPoint(ev);
  const c = cellOf(px, py);
  if (pendingTap) {
    const t = pendingTap;
    pendingTap = null;
    if (c && c.x === t.x && c.y === t.y) editor.applyTool(t.x, t.y);
    return;
  }
  const d = editor.drag;
  if (!d) return;
  editor.drag = null;
  if (!d.moved) editor.applyTool(d.x, d.y);
  else if (c) editor.moveOrSwap(d.x, d.y, c.x, c.y);
});

/** ツールチップの翻の行（麻雀の駒だけ。色は鳴くときに地位を読み替えるだけなので、他の駒には出さない） */
function hanLine(u: Unit): string {
  const han = battle ? hanOf(u, battle.time) : undefined;
  if (han === undefined) return '';
  let s = `<br>翻 ${han}`;
  if (battle && u.naki && battle.time < u.naki.until) {
    s += `（鳴き ${u.naki.delta > 0 ? '+' : ''}${u.naki.delta}・残り ${(u.naki.until - battle.time).toFixed(1)}秒）`;
  }
  const c = tileColorOf(u);
  if (c) s += `　鳴きでは${TILE_COLOR_LABEL[c]}`;
  return s;
}

const DIR_ARROW: Record<string, string> = { '1,0': '→', '-1,0': '←', '0,1': '↓', '0,-1': '↑', '1,1': '↘', '1,-1': '↗', '-1,1': '↙', '-1,-1': '↖' };
/** ツールチップの月の行（花札の駒だけ）。菊に盃は直近の移動の向き（今は動けない向き）も出す */
function monthLine(u: Unit): string {
  const m = monthOf(u);
  if (m === undefined || !battle) return '';
  let s = `<br>${m}月`;
  if (isBlooming(u, battle.time)) s += `（月の強化中・残り ${(u.bloomUntil! - battle.time).toFixed(1)}秒）`;
  if (u.recentDirs?.length) s += `　直近の移動 ${u.recentDirs.map(([x, y]) => DIR_ARROW[`${x},${y}`]).join('')}（この向きへは動けない）`;
  return s;
}

/** 戦闘中、(px, py) にいる駒の情報をツールチップに出す */
function showUnitTip(ev: PointerEvent, px: number, py: number) {
  if (!view || !battle) return;
  const inside = px >= 0 && py >= 0 && px <= CANVAS_PX && py <= CANVAS_PX;
  const u = inside ? view.unitAtPixel(px, py, viewClock) : null;
  view.hoverUid = u?.uid ?? null;
  if (!u) {
    tooltip.classList.add('hidden');
    return;
  }
  const d = defOf(u);
  tooltip.innerHTML =
    `<b style="color:${u.team === 0 ? 'var(--left-text)' : 'var(--right-text)'}">${u.team === 0 ? '左' : '右'}の${d.name}</b>` +
    (u.isKing ? '<b style="color:var(--gold)">［王駒］</b>' : '') +
    (u.stats.originalKind !== u.kind ? `（元：${PIECES[u.stats.originalKind].name}）` : '') +
    (u.bombAt !== undefined ? '<br>爆発待ち' : d.uncounted && u.kind !== 'TR' ? '' :
      `<br>HP ${u.hp} / ${u.maxHp}　攻撃 ${d.slides.length ? d.atk : d.stepAtk}　間隔 ${d.interval}s` +
      (battle.rule === 'rich' && battle.actionRate(u) !== 1 ? `（行動ゲージ ×${battle.actionRate(u).toFixed(2)}）` : '')) +
    (u.count !== undefined ? `<br>持ち数 ${u.count}${u.count >= COUNT_MAX ? '（最大）' : ''}` : '') +
    hanLine(u) + monthLine(u) +
    abilityLine(u) + (u.kind === 'TR' ? '<br>駒の数には数えない。桂馬跳びの位置の敵をランダムに撃つ' : '') +
    `<br>与ダメージ ${u.stats.damageDealt}　撃破 ${u.stats.kills}`;
  tooltip.classList.remove('hidden');
  // 盤面の枠からはみ出さないように置く
  const r = canvas.getBoundingClientRect();
  const w = tooltip.offsetWidth, h = tooltip.offsetHeight;
  let x = ev.clientX - r.left + 14, y = ev.clientY - r.top + 14;
  if (x + w > r.width) x = Math.max(4, ev.clientX - r.left - w - 14);
  if (y + h > r.height) y = Math.max(4, ev.clientY - r.top - h - 14);
  tooltip.style.left = `${x}px`;
  tooltip.style.top = `${y}px`;
}

// ---------------- 左右パネル ----------------
const panels = [0, 1].map((t) => $<HTMLElement>(`.team-panel[data-team="${t}"]`));

panels.forEach((panel, i) => {
  const team = i as Team;
  const presetSel = $<HTMLSelectElement>('.preset-select', panel);
  for (const p of PRESETS) presetSel.add(new Option(p.label, p.id));
  presetSel.value = team === 0 ? 'shogi' : 'chessBlack';
  $<HTMLButtonElement>('.preset-apply', panel).addEventListener('click', () => {
    const id = presetSel.value as PresetId;
    // 「王駒のみ」は今の王駒の種類を保つ。他のプリセットは各流派の王が王駒になる
    const ks = editor.kingsOf(team);
    const king = id === 'empty' ? ks[0]?.kind : undefined;
    const s = makePreset(id, team, new Rng(randomSeed()), king, rule, crowns);
    // 二人王冠ルールの「王駒のみ」は、2体目の王駒もその隣に残す
    if (id === 'empty' && crowns === 2 && ks[1]) s.pieces.push({ ...s.pieces[0], kind: ks[1].kind, y: s.pieces[0].y + 1, look: undefined, month: undefined });
    editor.replace(team, s);
  });
});

function refreshPanels() {
  panels.forEach((panel, i) => {
    const team = i as Team;
    const ks = editor.kingsOf(team);
    const hint = (rule === 'rich' ? 'パレットの「王冠」で別の駒に変更' : 'スタンダードルールでは玉将・キング・ラージャ・エース・一索・菊に盃のみ')
      + (crowns === 2 ? '。二人王冠ルール：王冠は2体まで（同名の駒は不可）' : '');
    $<HTMLElement>('.king-info', panel).innerHTML = ks.length
      ? `王駒：${ks.map((k) => `<b>${PIECES[k.kind].name}</b>`).join('・')}<span class="nw">（HP ${ks.map((k) => pieceDef(k.kind, rule === 'rich').hp).join('・')}＋${ROYAL_HP_BONUS}）</span><small>${hint}</small>`
      : '王駒：<b>未指定</b><small>パレットの「王冠」で駒を王駒に指定</small>';
    $<HTMLElement>('.count', panel).textContent = `王駒以外 ${editor.nonKingCount(team)} / ${MAX_NON_KING}`;
    $<HTMLElement>('.error', panel).textContent = validateSetup(team, editor.setups[team], rule, crowns) ?? '';
  });
}

// ---------------- パレット・駒情報 ----------------
const palette = $<HTMLDivElement>('#palette');
const toolButtons = new Map<Tool, HTMLButtonElement>();
const paletteIcons: [CanvasRenderingContext2D, PieceId][] = [];
function drawPaletteIcons() {
  for (const [cx, id] of paletteIcons) {
    cx.clearRect(0, 0, 32, 32);
    drawPiece(cx, id, 0, 16, 16, 30);
  }
}

function selectTool(t: Tool) {
  editor.tool = t;
  toolButtons.forEach((b, k) => b.classList.toggle('active', k === t));
  if (t !== 'erase' && t !== 'crown') showInfo(t);
}

for (const g of PALETTE_GROUPS) {
  const row = document.createElement('div');
  row.className = 'group';
  row.innerHTML = `<span class="group-label">${g.label}</span>`;
  const buttons = document.createElement('div');
  buttons.className = 'group-buttons';
  row.append(buttons);
  for (const id of g.ids) {
    const b = document.createElement('button');
    b.className = 'piece';
    b.type = 'button';
    const c = document.createElement('canvas');
    paletteIcons.push([setupCanvas(c, 32, 32), id]);
    b.append(c, document.createTextNode(PIECES[id].name.replace(/^(黒|白)の/, '')));
    b.title = PIECES[id].name;
    b.addEventListener('click', () => selectTool(id));
    b.addEventListener('mouseenter', () => showInfo(id));
    toolButtons.set(id, b);
    buttons.append(b);
  }
  palette.append(row);
}
{
  const row = document.createElement('div');
  row.className = 'group';
  row.innerHTML = '<span class="group-label">道具</span>';
  const buttons = document.createElement('div');
  buttons.className = 'group-buttons';
  row.append(buttons);
  const b = document.createElement('button');
  b.className = 'tool';
  b.textContent = '消しゴム';
  b.addEventListener('click', () => selectTool('erase'));
  toolButtons.set('erase', b);
  const cb = document.createElement('button');
  cb.className = 'piece';
  cb.type = 'button';
  b.type = 'button';
  const cc = document.createElement('canvas');
  drawCrown(setupCanvas(cc, 32, 32), 5, 8, 22);
  cb.append(cc, document.createTextNode('王冠（王駒に指定）'));
  cb.style.gridColumn = 'span 2';
  cb.title = 'クリックした駒をそのチームの王駒にします（二人王冠ルールでは2体まで。王駒が2体のときに王駒をクリックすると王冠を外します）';
  cb.addEventListener('click', () => selectTool('crown'));
  toolButtons.set('crown', cb);
  buttons.append(b, cb);
  palette.append(row);
}

drawPaletteIcons();

// 駒の表示スタイル（unique / typical）の切り替え
{
  const sel = $<HTMLSelectElement>('#piece-style');
  sel.value = pieceStyle();
  sel.addEventListener('change', () => {
    setPieceStyle(sel.value === 'typical' ? 'typical' : 'unique');
    drawPaletteIcons();
    if (infoKind) {
      const k = infoKind;
      infoKind = null;
      showInfo(k);
    }
  });
}

// 駒を傾けるかの切り替え（盤面は毎フレーム描き直すので、パレットと駒の情報だけ描き直す）
{
  const box = $<HTMLInputElement>('#tilt');
  box.checked = tiltPieces();
  box.addEventListener('change', () => {
    setTiltPieces(box.checked);
    drawPaletteIcons();
    if (infoKind) {
      const k = infoKind;
      infoKind = null;
      showInfo(k);
    }
  });
}

// 盤面の見た目の切り替え
{
  const sel = $<HTMLSelectElement>('#board-style');
  for (const s of BOARD_STYLES) sel.add(new Option(s.label, s.id));
  sel.value = boardStyle();
  sel.addEventListener('change', () => setBoardStyle(sel.value as BoardStyle));
}

const info = $<HTMLDivElement>('#piece-info');
let infoKind: PieceId | null = null;
const codex = new CodexView($<HTMLElement>('#codex'));
$<HTMLButtonElement>('#open-codex').addEventListener('click', () => codex.open());
$<HTMLButtonElement>('#info-codex').addEventListener('click', () => codex.open(infoKind ? { kind: infoKind } : undefined));
function showInfo(kind: PieceId) {
  if (infoKind === kind) return;
  infoKind = kind;
  info.replaceChildren(kindCard(kind, { rule, onRef: (ref) => codex.open({ ref }) }));
  info.scrollTop = 0;
}

/** 戦闘中のツールチップに出す成り・王位覚醒の状態 */
function abilityLine(u: import('./core/types').Unit): string {
  if (!battle || battle.rule !== 'rich' || PIECES[u.kind].uncounted || u.bombAt !== undefined) return '';
  const p = u.promoKind ? promotionOf('rich', u.promoKind) : null;
  let s = `<br>成り：${!p ? '使用済み／なし'
    : p.id === 'devotion' && u.isKing ? `【${p.name}】王位を持っている間は使えない`
    : `【${p.name}】${Math.round(promotionProgress(p, u, battle.units, battle.rule) * 100)}%`}`;
  if (u.isKing) {
    const a = awakeningOf('rich', u.stats.originalKind);
    s += `　王位覚醒：${a ? `【${a.name}】${u.awakenUsed ? '発動済み' : '未発動'}` : 'なし'}`;
  }
  if (u.technique) s += `<br>技：${TECHNIQUE_NAME[u.technique]}`;
  const rmax = rulumMax(u);
  if (rmax) s += `<br>法力：${u.rulum ?? 0} / ${rmax}${u.spells?.length ? `　法術：${u.spells.map((id) => `「${SPELLS[id].name}」${SPELLS[id].cost}R`).join('・')}` : ''}`;
  if (u.evokeHasteUntil !== undefined && battle.time < u.evokeHasteUntil) s += `<br>「喚起」行動ゲージ ×${RICH.evokeHaste}（残り ${(u.evokeHasteUntil - battle.time).toFixed(1)} 秒）`;
  if (u.evokeSlowUntil !== undefined && battle.time < u.evokeSlowUntil) s += `<br>「喚起」行動ゲージ ×${RICH.evokeSlow}（残り ${(u.evokeSlowUntil - battle.time).toFixed(1)} 秒）`;
  if (u.cogs) s += `<br>【手管】主人：歯車 ${liveCogs(u)} 体（攻撃力 ×${attackMultiplier(battle, u).toFixed(2)}）${u.dolled ? '・回復中' : ''}`;
  if (u.master?.alive && u.master.team === u.team) s += `<br>【手管】${PIECES[u.master.kind].name} の歯車${u.master.dolled ? '・回復中' : ''}`;
  if (u.chatty) s += `<br>【お喋り】隣の味方 ${alliesAdjacent(battle, u, u.x, u.y)} 体：攻撃力・行動ゲージ ×${chattyFactor(battle, u).toFixed(2)}`;
  if (u.lunar) s += `<br>【月光】駒の数の差 ${countDeficit(battle.units, u.team) > 0 ? '劣勢' : countDeficit(battle.units, u.team) < 0 ? '優勢' : '互角'}（${Math.abs(countDeficit(battle.units, u.team))}）：攻撃力・行動ゲージ ×${lunarFactor(battle.units, u).toFixed(2)}`;
  if (u.sunshine) {
    const lit = battle.units.filter((a) => a !== u && a.team === u.team && isCounted(a) && onSunLine(u.x, u.y, a.x, a.y)).length;
    s += `<br>【陽光】線上の味方 ${lit} 体が待機で回復できる`;
  } else if (u.hp < u.maxHp && battle.sunFor(u)) s += '<br>【陽光】待機すると回復する';
  if (royalTrait(u).nocturne) {
    s += `<br>【夜の足音】暗闇 ${battle.darkCells(u.team).length} マス・ダメージ ${battle.darknessDamage()}`;
  }
  if (royalTrait(u).halo) s += `<br>【朝の眼差し】聖域 残り ${32 - battle.sanctSpent[u.team].size} マス`;
  const tr = royalTrait(u);
  if (tr.turret) {
    const left = Math.max(0, (u.turretReadyAt ?? 0) - battle.time);
    s += `<br>【フルオート・タレット】タレット ${liveTurrets(battle.units, u)} / ${RICH.turretMax} 体${left > 0 ? `（再設置まで ${left.toFixed(1)} 秒）` : ''}`;
  }
  if (u.hasteUntil !== undefined && battle.time < u.hasteUntil) s += `<br>【スタミナ・デリバリー】行動ゲージ ×${RICH.deliveryHaste}（残り ${(u.hasteUntil - battle.time).toFixed(1)} 秒）`;
  if (u.channel) {
    const free = u.channel.freeUntil - battle.time;
    s += `<br>【無縫の稲妻】放つまで ${Math.max(0, u.channel.fireAt - battle.time).toFixed(1)} 秒${free > 0 ? `（あと ${free.toFixed(1)} 秒は移動・向きの変更ができる）` : ''}`;
  }
  if (u.guarding?.alive) s += `<br>【献身】${PIECES[u.guarding.kind].name} の受けるダメージを肩代わり中`;
  if (u.guardedBy?.alive) s += `<br>【献身】${PIECES[u.guardedBy.kind].name} に守られている`;
  if (u.armor && u.armor.count > 0 && battle.time < u.armor.until) {
    s += `<br>装甲：${u.armor.count} 枚（残り ${Math.ceil(u.armor.until - battle.time)} 秒）`;
  }
  return s;
}

// ルールの切り替え
{
  const sel = $<HTMLSelectElement>('#rule');
  sel.value = rule;
  sel.addEventListener('change', () => {
    rule = sel.value === 'standard' ? 'standard' : 'rich';
    try { localStorage.setItem(RULE_KEY, rule); } catch { /* 無視 */ }
    refreshPanels();
    $<HTMLElement>('#start-error').textContent = '';
    if (infoKind) {
      const k = infoKind;
      infoKind = null;
      showInfo(k);
    }
  });
}

// 二人王冠ルールの切り替え
{
  const box = $<HTMLInputElement>('#crowns');
  box.checked = crowns === 2;
  box.addEventListener('change', () => {
    crowns = box.checked ? 2 : 1;
    try { localStorage.setItem(CROWNS_KEY, String(crowns)); } catch { /* 無視 */ }
    $<HTMLElement>('#start-error').textContent = '';
    editor.setCrowns(crowns);
  });
}

// ---------------- 戦闘 ----------------
const logEl = $<HTMLOListElement>('#log');
function addLog(e: LogEntry) {
  const li = document.createElement('li');
  li.innerHTML = `<span class="t">${e.time.toFixed(1)}s</span><span class="${e.cls}">${e.text}</span>`;
  logEl.prepend(li);
  while (logEl.children.length > 200) logEl.lastChild!.remove();
}

function setMode(m: Mode) {
  mode = m;
  document.body.classList.remove('mode-editor', 'mode-battle');
  document.body.classList.add(`mode-${m}`);
  tooltip.classList.add('hidden');
}

function startBattle(setups: [TeamSetup, TeamSetup]) {
  battleSetups = structuredClone(setups);
  battle = new Battle(setups[0], setups[1], randomSeed(), battleRule);
  view = new BattleView(battle, addLog);
  logEl.replaceChildren();
  acc = 0;
  viewClock = 0;
  running = true;
  $<HTMLButtonElement>('#pause').textContent = '一時停止';
  setMode('battle');
  rosters = ([0, 1] as const).map((t) => new RosterView($<HTMLElement>(`.roster-panel[data-team="${t}"] .roster`), t, battle!));
  renderRosters();
}

$<HTMLButtonElement>('#start').addEventListener('click', () => {
  for (const t of [0, 1] as const) {
    const err = validateSetup(t, editor.setups[t], rule, crowns);
    if (err) {
      $<HTMLElement>('#start-error').textContent = `${t === 0 ? '左' : '右'}チーム：${err}`;
      return;
    }
  }
  $<HTMLElement>('#start-error').textContent = '';
  battleRule = rule;
  startBattle(editor.setups);
});
$<HTMLButtonElement>('#pause').addEventListener('click', (ev) => {
  running = !running;
  (ev.target as HTMLButtonElement).textContent = running ? '一時停止' : '再開';
});
$<HTMLButtonElement>('#rematch').addEventListener('click', () => battleSetups && startBattle(battleSetups));
$<HTMLButtonElement>('#back').addEventListener('click', () => {
  battle = null;
  view = null;
  setMode('editor');
});
document.querySelectorAll<HTMLButtonElement>('.speed button').forEach((b) =>
  b.addEventListener('click', () => {
    speed = Number(b.dataset.speed);
    document.querySelectorAll('.speed button').forEach((x) => x.classList.toggle('active', x === b));
  }),
);

let rosters: RosterView[] = [];
function renderRosters() {
  if (!battle) return;
  for (const r of rosters) r.render(battle);
  const st = $<HTMLElement>('#status');
  st.textContent = `${battle.time.toFixed(1)}秒　残り 左${battle.alive(0).length}／右${battle.alive(1).length}${monthText(battle)}${phaseText(battle)}`;
}

/** 花札：今の月（月を持つ駒が盤上にいなければ空） */
function monthText(b: Battle): string {
  if (!b.units.some((u) => u.alive && monthOf(u) !== undefined)) return '';
  return `　🎴 ${monthAt(b.time)}月`;
}

/** 【夜の足音】【朝の眼差し】朝・夜の状態（どちらの持ち主もいなければ空） */
function phaseText(b: Battle): string {
  if (b.rule !== 'rich') return '';
  const kings = [...b.kings(0), ...b.kings(1)];
  const night = kings.some((k) => royalTrait(k!).nocturne), morning = kings.some((k) => royalTrait(k!).halo);
  if (!night && !morning) return '';
  const p = dayPhase(b.time);
  if (p.phase === 'night' && night) return `　🌙 夜（残り ${p.left.toFixed(1)} 秒）`;
  if (p.phase === 'morning' && morning) return `　☀ 朝（残り ${p.left.toFixed(1)} 秒）`;
  // 次に来るのが持ち主のいない区間なら、その次まで数える
  const nextIsNight = p.index % 2 === 0;
  const wait = p.left + (nextIsNight ? (night ? 0 : RICH.phaseLength) : (morning ? 0 : RICH.phaseLength));
  return `　${(nextIsNight && night) || (!nextIsNight && !morning) ? '夜' : '朝'}まで ${wait.toFixed(1)} 秒`;
}

// ---------------- 画面（タイトル／観戦／ストーリー） ----------------
// 「観戦モード」「ストーリーモード」はタイトル画面で選ぶ遊び方。二人王冠ルールなどの観戦の中の設定とは別
type Scene = 'title' | 'spectate' | 'story';
let scene: Scene = 'title';
// 今の版で読めない古いストーリーのセーブデータ（区域の無い仮のマップのもの）は片付ける
purgeOldStorySave();
const storyWorld = new World(builtinStory());
const story = new StoryScreen($<HTMLElement>('#story-screen'), storyWorld);
const SUBTITLE: Record<Exclude<Scene, 'title'>, string> = {
  spectate: '観戦モード：将棋 vs チェス リアルタイム観戦シミュレータ（試作版）',
  story: 'ストーリーモード（試作版）',
};

function setScene(s: Scene) {
  scene = s;
  document.body.classList.remove('scene-title', 'scene-spectate', 'scene-story');
  document.body.classList.add(`scene-${s}`);
  if (s !== 'title') $<HTMLElement>('.subtitle').textContent = SUBTITLE[s];
  tooltip.classList.add('hidden');
  if (s === 'title') showTitleMenu('top');
  window.scrollTo(0, 0);
}

function showTitleMenu(menu: 'top' | 'story') {
  document.querySelectorAll<HTMLElement>('.title-menu').forEach((m) => m.classList.toggle('hidden', m.dataset.menu !== menu));
  $<HTMLElement>('#title-msg').textContent = '';
  $<HTMLButtonElement>(`.title-menu[data-menu="${menu}"] button`).focus({ preventScroll: true });
}

$<HTMLElement>('#title-screen').addEventListener('click', (e) => {
  const act = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]')?.dataset.act;
  const msg = $<HTMLElement>('#title-msg');
  switch (act) {
    case 'story': return showTitleMenu('story');
    case 'back': return showTitleMenu('top');
    case 'spectate': return setScene('spectate');
    case 'new':
      // セーブデータがあっても警告はしない（上書きの確認はセーブするときに行う）
      story.start(newProgress(storyWorld.start()), false);
      return setScene('story');
    case 'continue': {
      const r = loadStory(storyWorld);
      if (r.ok) {
        story.start(r.progress, true);
        return setScene('story');
      }
      msg.textContent = r.reason === 'none' ? 'セーブデータが見つかりません。'
        : r.reason === 'broken' ? 'セーブデータを読み込めませんでした（壊れているか、今の版では読めない形式です）。'
          : 'ブラウザの保存領域が使えないため、セーブデータを確認できません。';
      return;
    }
  }
});

$<HTMLButtonElement>('#to-title').addEventListener('click', () => {
  if (scene === 'story') return story.requestLeave(() => setScene('title'));
  // 観戦中の戦闘は確認せずに終える（編成は自動保存されている）
  if (mode === 'battle') {
    battle = null;
    view = null;
    setMode('editor');
  }
  setScene('title');
});

// ---------------- メインループ ----------------
let last = performance.now();
let rosterTimer = 0;
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (scene === 'story') {
    story.render();
  } else if (scene !== 'spectate') {
    // タイトル画面では何も描かない
  } else if (mode === 'editor') {
    editor.render(ctx);
  } else if (battle && view) {
    if (running) {
      if (!battle.result) {
        acc += dt * speed;
        let n = 0;
        while (acc >= SIM_DT && n++ < 2000 && !battle.result) {
          battle.step();
          acc -= SIM_DT;
        }
        view.consume(battle.drainEvents());
        viewClock = battle.time;
      } else {
        viewClock += dt * speed;
      }
    }
    view.render(ctx, viewClock);
    rosterTimer += dt;
    if (rosterTimer > 0.15) {
      rosterTimer = 0;
      renderRosters();
    }
  }
  requestAnimationFrame(frame);
}

setMode('editor');
setScene('title');
refreshPanels();
selectTool('FU');
requestAnimationFrame(frame);
