// 戦闘中の各チームの駒リスト。
//   ・生きている駒：王駒を先頭に、画像・名前・HPバー
//   ・設置物（実り・タレット・開拓地など駒の数に数えないもの）：種類ごとの数だけ
//   ・倒れた駒：小さな画像を並べるだけ
// 能力で途中から現れた駒（召喚・設置）は、倒れたり消えたりしたらリストから外す（リストが伸び続けないように）。
import type { Battle } from '../core/battle';
import { PIECES, type PieceId } from '../core/pieces';
import type { Team, Unit } from '../core/types';
import { pieceIcon } from './codexView';
import { hpColor } from './draw';

const iconOpts = (u: Unit) => ({ original: u.stats.originalKind, promoted: u.stats.promotedAt !== null, skin: u.skin, variant: u.uid, look: u.look, month: u.month, count: u.count });

export class RosterView {
  private sig = '';
  private bars = new Map<number, HTMLElement>();
  private countEl: HTMLElement;
  private listEl: HTMLElement;
  private extraEl: HTMLElement;
  private fallenEl: HTMLElement;
  private initial: Map<number, Team>;

  constructor(root: HTMLElement, private team: Team, battle: Battle) {
    this.initial = new Map(battle.units.map((u) => [u.uid, u.team]));
    root.innerHTML = '';
    this.countEl = root.ownerDocument.createElement('span');
    this.countEl.className = 'roster-count';
    root.closest('.panel')?.querySelector('.roster-head')?.replaceChildren(this.countEl);
    this.listEl = document.createElement('div');
    this.listEl.className = 'roster-list';
    this.extraEl = document.createElement('div');
    this.extraEl.className = 'roster-extra';
    this.fallenEl = document.createElement('div');
    this.fallenEl.className = 'roster-fallen';
    root.append(this.listEl, this.extraEl, this.fallenEl);
  }

  render(battle: Battle) {
    const mine = battle.units.filter((u) => u.team === this.team);
    const counted = (u: Unit) => !PIECES[u.kind].uncounted || u.kind === 'TR';
    const alive = mine.filter((u) => u.alive && !PIECES[u.kind].uncounted && u.bombAt === undefined)
      .sort((a, b) => Number(b.isKing) - Number(a.isKing));
    // 設置物（タレット・実り・開拓地）と爆発待ちは数だけ
    const extras = new Map<string, { kind: PieceId; n: number; sample: Unit }>();
    for (const u of mine) {
      if (!u.alive) continue;
      if (!(PIECES[u.kind].uncounted || u.bombAt !== undefined)) continue;
      const key = u.bombAt !== undefined ? 'bomb' : u.kind;
      const e = extras.get(key);
      if (e) e.n++; else extras.set(key, { kind: u.kind, n: 1, sample: u });
    }
    const fallen = mine.filter((u) => !u.alive && this.initial.has(u.uid) && counted(u));

    const sig = [
      // 持ち数で絵が変わる駒（typical のエース・ナンバーズ）があるので持ち数も含める
      alive.map((u) => `${u.uid}:${u.kind}:${u.skin?.image ?? ''}:${u.isKing ? 1 : 0}:${u.count ?? ''}`).join(','),
      [...extras.entries()].map(([k, e]) => `${k}${e.n}`).join(','),
      fallen.map((u) => `${u.uid}:${u.kind}:${u.skin?.image ?? ''}`).join(','),
    ].join('|');
    if (sig !== this.sig) {
      this.sig = sig;
      this.rebuild(alive, extras, fallen);
    }
    for (const u of alive) {
      const bar = this.bars.get(u.uid);
      if (!bar) continue;
      const r = Math.max(0, u.hp / u.maxHp);
      bar.style.width = `${r * 100}%`;
      bar.style.background = hpColor(r);
      bar.parentElement!.title = `HP ${u.hp} / ${u.maxHp}`;
    }
    this.countEl.textContent = `残り ${battle.alive(this.team).length}`;
  }

  private rebuild(alive: Unit[], extras: Map<string, { kind: PieceId; n: number; sample: Unit }>, fallen: Unit[]) {
    this.bars.clear();
    this.listEl.replaceChildren(...alive.map((u) => {
      const row = document.createElement('div');
      row.className = `roster-unit${u.isKing ? ' king' : ''}`;
      row.append(pieceIcon(u.kind, 28, this.team, iconOpts(u)));
      const main = document.createElement('div');
      main.className = 'ru-main';
      const name = document.createElement('span');
      name.className = 'ru-name';
      name.textContent = (u.isKing ? '王：' : '') + PIECES[u.kind].name;
      if (u.stats.originalKind !== u.kind) name.title = `元：${PIECES[u.stats.originalKind].name}`;
      const bar = document.createElement('div');
      bar.className = 'ru-bar';
      const fill = document.createElement('div');
      bar.append(fill);
      main.append(name, bar);
      row.append(main);
      const from = this.initial.get(u.uid);
      if (from === undefined || from !== this.team) {
        const tag = document.createElement('span');
        tag.className = 'ru-tag';
        tag.textContent = from === undefined ? '召喚' : '寝返り';
        row.append(tag);
      }
      this.bars.set(u.uid, fill);
      return row;
    }));

    this.extraEl.replaceChildren();
    if (extras.size) {
      const label = document.createElement('span');
      label.className = 'roster-label';
      label.textContent = '設置物など';
      this.extraEl.append(label);
      for (const [key, e] of extras) {
        const chip = document.createElement('span');
        chip.className = 'roster-chip';
        chip.title = key === 'bomb' ? '爆発待ち' : PIECES[e.kind].name;
        chip.append(pieceIcon(e.kind, 22, this.team, iconOpts(e.sample)), document.createTextNode(`${key === 'bomb' ? '爆発待ち' : PIECES[e.kind].name}×${e.n}`));
        this.extraEl.append(chip);
      }
    }

    this.fallenEl.replaceChildren();
    if (fallen.length) {
      const label = document.createElement('span');
      label.className = 'roster-label';
      label.textContent = `倒れた駒 ${fallen.length}`;
      const icons = document.createElement('div');
      icons.className = 'fallen-icons';
      for (const u of fallen) {
        const c = pieceIcon(u.kind, 22, this.team, iconOpts(u));
        c.title = PIECES[u.kind].name;
        icons.append(c);
      }
      this.fallenEl.append(label, icons);
    }
  }
}
