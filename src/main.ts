import { Battle, SIM_DT, TECHNIQUE_NAME } from './core/battle';
import { PRESETS, makePreset, migrateSetup, validateSetup, type PresetId } from './core/formations';
import { MAX_NON_KING, NATIVE_KING_IDS, PALETTE_GROUPS, PIECES, ROYAL_HP_BONUS, pieceDef, slideMultiplier, type PieceId } from './core/pieces';
import { Rng, randomSeed } from './core/rng';
import type { RuleSet, Team, TeamSetup } from './core/types';
import { RICH, RULUM_MAX, SPELLS, awakeningOf, promotionOf, promotionProgress, rulumMax, type SpellId } from './core/abilities';
import { alliesAdjacent, defOf, attackMultiplier, chattyFactor, countDeficit, dayPhase, isCounted, liveTurrets, liveCogs, lunarFactor, onSunLine, royalTrait } from './core/rules';
import { BattleView, type LogEntry } from './ui/battleView';
import { BOARD_STYLES, boardStyle, setBoardStyle, type BoardStyle } from './ui/boardStyle';
import { CANVAS_PX, CELL, PAD, drawCrown, drawPiece, hpColor, setupCanvas } from './ui/draw';
import { Editor, drawMoveDiagram, type Tool } from './ui/editor';
import { TITLE_URL, loadSprites, pieceStyle, setPieceStyle } from './ui/sprites';

await loadSprites();
if (TITLE_URL) {
  const logo = document.querySelector<HTMLImageElement>('#logo')!;
  logo.src = TITLE_URL;
  logo.hidden = false;
  document.querySelector<HTMLElement>('header h1')!.classList.add('visually-hidden');
}

const STORAGE_KEY = 'wpiia.setups.v1';
const RULE_KEY = 'wpiia.rule';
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

function loadSetups(): [TeamSetup, TeamSetup] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const s = (JSON.parse(raw) as [TeamSetup, TeamSetup]).map(migrateSetup) as [TeamSetup, TeamSetup];
      if (!validateSetup(0, s[0]) && !validateSetup(1, s[1])) return s;
    }
  } catch { /* 壊れた保存データは無視 */ }
  const rng = new Rng(randomSeed());
  return [makePreset('shogi', 0, rng), makePreset('chessBlack', 1, rng)];
}

const editor = new Editor(loadSetups(), () => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(editor.setups));
  } catch { /* 保存できない環境では無視 */ }
  refreshPanels();
});
editor.canCrown = (kind) => rule === 'rich' || NATIVE_KING_IDS.includes(kind);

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
canvas.addEventListener('pointerdown', (ev) => {
  if (mode !== 'editor') return;
  const [px, py] = canvasPoint(ev);
  const c = cellOf(px, py);
  if (!c) return;
  if (ev.button === 2) {
    editor.remove(c.x, c.y);
    return;
  }
  const hit = editor.pieceAt(c.x, c.y);
  if (hit) editor.drag = { team: hit.team, x: c.x, y: c.y, px, py, moved: false };
  else editor.applyTool(c.x, c.y);
});
window.addEventListener('pointermove', (ev) => {
  const [px, py] = canvasPoint(ev);
  const c = cellOf(px, py);
  if (mode === 'editor') {
    editor.hover = c;
    const d = editor.drag;
    if (d) {
      if (!c || c.x !== d.x || c.y !== d.y) d.moved = true;
      d.px = px;
      d.py = py;
    }
    const hit = c && editor.pieceAt(c.x, c.y);
    if (hit) showInfo(hit.p.kind);
  } else if (view && battle) {
    const inside = px >= 0 && py >= 0 && px <= CANVAS_PX && py <= CANVAS_PX;
    const u = inside ? view.unitAtPixel(px, py, viewClock) : null;
    view.hoverUid = u?.uid ?? null;
    if (u) {
      const d = defOf(u);
      tooltip.innerHTML =
        `<b style="color:${u.team === 0 ? '#79a6f0' : '#f08181'}">${u.team === 0 ? '左' : '右'}の${d.name}</b>` +
        (u.isKing ? '<b style="color:#ffd34d">［王駒］</b>' : '') +
        (u.stats.originalKind !== u.kind ? `（元：${PIECES[u.stats.originalKind].name}）` : '') +
        (u.bombAt !== undefined ? '<br>爆発待ち' : d.uncounted && u.kind !== 'TR' ? '' :
          `<br>HP ${u.hp} / ${u.maxHp}　攻撃 ${d.slides.length ? d.atk : d.stepAtk}　間隔 ${d.interval}s` +
          (battle.rule === 'rich' && battle.actionRate(u) !== 1 ? `（行動ゲージ ×${battle.actionRate(u).toFixed(2)}）` : '')) +
        abilityLine(u) + (u.kind === 'TR' ? '<br>駒の数には数えない。桂馬跳びの位置の敵をランダムに撃つ' : '') +
        `<br>与ダメージ ${u.stats.damageDealt}　撃破 ${u.stats.kills}`;
      tooltip.classList.remove('hidden');
      const r = canvas.getBoundingClientRect();
      tooltip.style.left = `${ev.clientX - r.left + 14}px`;
      tooltip.style.top = `${ev.clientY - r.top + 14}px`;
    } else tooltip.classList.add('hidden');
  }
});
window.addEventListener('pointerup', (ev) => {
  const d = editor.drag;
  if (mode !== 'editor' || !d) return;
  editor.drag = null;
  const [px, py] = canvasPoint(ev);
  const c = cellOf(px, py);
  if (!d.moved) editor.applyTool(d.x, d.y);
  else if (c) editor.moveOrSwap(d.x, d.y, c.x, c.y);
});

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
    const king = id === 'empty' ? editor.kingOf(team)?.kind : undefined;
    editor.replace(team, makePreset(id, team, new Rng(randomSeed()), king, rule));
  });
});

function refreshPanels() {
  panels.forEach((panel, i) => {
    const team = i as Team;
    const k = editor.kingOf(team);
    const hint = rule === 'rich' ? 'パレットの「王冠」で別の駒に変更' : 'スタンダードルールでは玉将・キング・ラージャのみ';
    $<HTMLElement>('.king-info', panel).innerHTML = k
      ? `王駒：<b>${PIECES[k.kind].name}</b>（HP ${pieceDef(k.kind, rule === 'rich').hp}＋${ROYAL_HP_BONUS}）<small>${hint}</small>`
      : '王駒：<b>未指定</b><small>パレットの「王冠」で駒を王駒に指定</small>';
    $<HTMLElement>('.count', panel).textContent = `王駒以外：${editor.nonKingCount(team)} / ${MAX_NON_KING}`;
    $<HTMLElement>('.error', panel).textContent = validateSetup(team, editor.setups[team], rule) ?? '';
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
  for (const id of g.ids) {
    const b = document.createElement('button');
    b.className = 'piece';
    const c = document.createElement('canvas');
    paletteIcons.push([setupCanvas(c, 32, 32), id]);
    b.append(c, document.createTextNode(PIECES[id].name.replace(/^(黒|白)の/, '')));
    b.title = PIECES[id].name;
    b.addEventListener('click', () => selectTool(id));
    b.addEventListener('mouseenter', () => showInfo(id));
    toolButtons.set(id, b);
    row.append(b);
  }
  palette.append(row);
}
{
  const row = document.createElement('div');
  row.className = 'group';
  row.innerHTML = '<span class="group-label">その他</span>';
  const b = document.createElement('button');
  b.textContent = '消しゴム';
  b.addEventListener('click', () => selectTool('erase'));
  toolButtons.set('erase', b);
  const cb = document.createElement('button');
  cb.className = 'piece';
  const cc = document.createElement('canvas');
  drawCrown(setupCanvas(cc, 32, 32), 5, 8, 22);
  cb.append(cc, document.createTextNode('王冠（王駒に指定）'));
  cb.title = 'クリックした駒をそのチームの王駒にします';
  cb.addEventListener('click', () => selectTool('crown'));
  toolButtons.set('crown', cb);
  row.append(b, cb);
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

// 盤面の見た目の切り替え
{
  const sel = $<HTMLSelectElement>('#board-style');
  for (const s of BOARD_STYLES) sel.add(new Option(s.label, s.id));
  sel.value = boardStyle();
  sel.addEventListener('change', () => setBoardStyle(sel.value as BoardStyle));
}

const info = $<HTMLDivElement>('#piece-info');
let infoKind: PieceId | null = null;
function showInfo(kind: PieceId) {
  if (infoKind === kind) return;
  infoKind = kind;
  const d = pieceDef(kind, rule === 'rich');
  const c = document.createElement('canvas');
  drawMoveDiagram(setupCanvas(c, 130, 130), kind, 130);
  const promo = d.promoteTo ? d.promoteTo.map((p) => PIECES[p].name.replace(/^(黒|白)の/, '')).join('／') : '—';
  const atk = d.slides.length
    ? `${d.atk}（突進1マス）〜${Math.round(d.atk * slideMultiplier(8))}（8マス）`
    : String(d.stepAtk);
  const t = document.createElement('div');
  t.innerHTML = `<b>${d.name}</b><table>
    <tr><td>HP</td><td>${d.hp}（王駒なら ${d.hp + ROYAL_HP_BONUS}）</td></tr>
    <tr><td>攻撃力</td><td>${atk}</td></tr>
    <tr><td>行動間隔</td><td>${d.interval}秒</td></tr>
    ${rule === 'standard' ? `<tr><td>成り</td><td>${promo}</td></tr>` : ''}</table>
    ${rule === 'rich' ? abilityHtml(kind) : ''}
    <div class="legend">右が前方／●1マス移動 ○初回のみ<br>→突進 ×攻撃のみ</div>`;
  info.replaceChildren(c, t);
}

/** リッチルールの成り・王位覚醒の説明 */
function abilityHtml(kind: PieceId): string {
  const p = promotionOf('rich', kind), a = awakeningOf('rich', kind);
  const spells = [...new Set([p?.spell, a?.spell, a?.bigSpell].filter((x): x is SpellId => !!x))];
  return (RULUM_MAX[kind] ? `<div class="ability">法力：上限 ${RULUM_MAX[kind]}（移動・攻撃するたびに1得る）</div>` : '') +
    `<div class="ability">成り：${p ? `<b>【${p.name}】</b>${p.desc}` : 'なし'}</div>` +
    `<div class="ability"><span class="royal">王位覚醒</span>：${a ? `<b>【${a.name}】</b>${a.desc}` : 'なし（未実装）'}</div>` +
    spells.map((id) => `<div class="ability">法術：<b>「${SPELLS[id].name}」</b>（${SPELLS[id].cost}R${SPELLS[id].big ? '・大技' : ''}）${SPELLS[id].desc}</div>`).join('');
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
  document.body.className = `mode-${m}`;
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
  renderRosters();
}

$<HTMLButtonElement>('#start').addEventListener('click', () => {
  for (const t of [0, 1] as const) {
    const err = validateSetup(t, editor.setups[t], rule);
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

function renderRosters() {
  if (!battle) return;
  panels.forEach((panel, i) => {
    const roster = $<HTMLElement>('.roster', panel);
    const units = battle!.units.filter((u) => u.team === i);
    if (roster.children.length !== units.length) {
      roster.replaceChildren(...units.map(() => {
        const row = document.createElement('div');
        row.innerHTML = '<span class="name"></span><div class="bar"><div></div></div>';
        return row;
      }));
    }
    units.forEach((u, k) => {
      const row = roster.children[k] as HTMLElement;
      row.className = `unit${u.alive ? '' : ' dead'}${u.isKing ? ' king' : ''}`;
      (row.children[0] as HTMLElement).textContent = (u.isKing ? '王：' : '') + PIECES[u.kind].name;
      const bar = row.children[1].firstElementChild as HTMLElement;
      const r = u.hp / u.maxHp;
      bar.style.width = `${r * 100}%`;
      bar.style.background = hpColor(r);
    });
  });
  const st = $<HTMLElement>('#status');
  st.textContent = `${battle.time.toFixed(1)}秒　残り 左${battle.alive(0).length}／右${battle.alive(1).length}${phaseText(battle)}`;
}

/** 【夜の足音】【朝の眼差し】朝・夜の状態（どちらの持ち主もいなければ空） */
function phaseText(b: Battle): string {
  if (b.rule !== 'rich') return '';
  const kings = [b.king(0), b.king(1)].filter((k) => k?.alive);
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

// ---------------- メインループ ----------------
let last = performance.now();
let rosterTimer = 0;
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (mode === 'editor') {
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
refreshPanels();
selectTool('FU');
requestAnimationFrame(frame);
