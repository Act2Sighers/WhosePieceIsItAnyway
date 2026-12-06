import {
  BOARD_SIZE, DAMAGE_SPREAD, PIECES, ROYAL_HP_BONUS, START_JITTER, STIFF_PER_SQUARE, TIME_LIMIT, WAIT_FACTOR,
  maxHpOf, type PieceId,
} from './pieces';
import { Rng } from './rng';
import { canAct, defOf, forwardSign, isCounted, isTargetable, royalTrait, slideDamage, type BoardLike } from './rules';
import { chooseAction } from './ai';
import {
  LONGING_POOL, RICH, awakeningOf, lastColumn, longingLook, promotionOf, type AwakeningInfo,
} from './abilities';
import type { Action, BattleEvent, BattleResult, RuleSet, Team, TeamSetup, Unit } from './types';

export const SIM_DT = 1 / 60;

const cheb = (ax: number, ay: number, bx: number, by: number) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

export class Battle implements BoardLike {
  readonly units: Unit[] = [];
  readonly rng: Rng;
  readonly seed: number;
  readonly rule: RuleSet;
  time = 0;
  result: BattleResult | null = null;
  /** 描画側が読み出すイベント列（drainEvents で回収） */
  private events: BattleEvent[] = [];
  private grid: (Unit | null)[] = new Array(BOARD_SIZE * BOARD_SIZE).fill(null);
  private nextUid = 1;
  /** 聖骸の回復の刻み（1秒ごと） */
  private healClock = 0;
  /** イベントを記録するか（大量シミュレーション時は false） */
  recordEvents = true;

  constructor(left: TeamSetup, right: TeamSetup, seed: number, rule: RuleSet = 'standard') {
    this.seed = seed;
    this.rule = rule;
    this.rng = new Rng(seed);
    for (const [team, setup] of [[0, left], [1, right]] as const) {
      for (const p of setup.pieces) this.spawn(team, p.kind, p.x, p.y, !!p.king);
    }
    // 開始時点で王駒のみのチームがあれば即終局
    for (const team of [0, 1] as const) {
      if (!this.result && this.onlyKingLeft(team)) {
        this.finish(team === 0 ? 1 : 0, `チェックメイト：${team === 0 ? '左' : '右'}チームが王駒のみ`);
      }
    }
    for (const u of this.units) {
      u.cd = this.rng.range(0, START_JITTER);
      u.cdTotal = Math.max(u.cd, 0.01);
    }
    // 王位を得たときに発動する王位覚醒（試合開始時）
    for (const u of [...this.units]) if (u.isKing) this.onCrowned(u);
  }

  private spawn(team: Team, kind: PieceId, x: number, y: number, isKing: boolean): Unit {
    const hp = maxHpOf(kind, isKing);
    const u: Unit = {
      uid: this.nextUid++, team, kind, x, y, isKing,
      hp, maxHp: hp, cd: 0, cdTotal: 1,
      hasMoved: false, alive: true, diedAt: null,
      promoKind: kind, awakenUsed: false, traveled: 0,
      stats: { originalKind: kind, damageDealt: 0, damageTaken: 0, flankDamageTaken: 0, kills: 0, actions: 0, waits: 0, promotedAt: null },
    };
    this.units.push(u);
    this.grid[y * BOARD_SIZE + x] = u;
    return u;
  }

  at(x: number, y: number): Unit | null {
    return this.grid[y * BOARD_SIZE + x];
  }

  /** 生き残っている駒（開拓地・爆発待ちは含まない） */
  alive(team?: Team): Unit[] {
    return this.units.filter((u) => isCounted(u) && (team === undefined || u.team === team));
  }

  king(team: Team): Unit | undefined {
    return this.units.find((u) => u.team === team && u.isKing);
  }

  drainEvents(): BattleEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  private emit(e: BattleEvent) {
    if (this.recordEvents) this.events.push(e);
  }

  /** 開拓地の数による行動ゲージの速さ（チームごと） */
  private haste(team: Team): number {
    let n = 0;
    for (const u of this.units) if (u.alive && u.team === team && u.kind === 'CV') n++;
    return 1 + RICH.cultivateHaste * n;
  }

  /** 駒の行動ゲージが溜まる速さの倍率 */
  actionRate(u: Unit): number {
    if (this.rule !== 'rich') return 1;
    let r = this.haste(u.team);
    if (u.slowUntil !== undefined && this.time < u.slowUntil) r *= RICH.smashSlow;
    r *= royalTrait(u).speed ?? 1;
    for (const h of this.units) {
      if (h.alive && h.kind === 'HR' && h.team !== u.team && cheb(h.x, h.y, u.x, u.y) <= RICH.remainsRadius) {
        r *= RICH.remainsSlow;
        break;
      }
    }
    return r;
  }

  /** シミュレーションを dt 秒（通常は SIM_DT）進める */
  step(dt = SIM_DT) {
    if (this.result) return;
    this.time += dt;

    // 爆発待ちの駒
    for (const u of this.units) {
      if (u.alive && u.bombAt !== undefined && this.time >= u.bombAt) {
        this.explode(u);
        if (this.result) return;
      }
    }

    // 行動ゲージ
    const ready: Unit[] = [];
    if (this.rule === 'rich') {
      const haste = [this.haste(0), this.haste(1)];
      const remains = this.units.filter((h) => h.alive && h.kind === 'HR');
      for (const u of this.units) {
        if (!canAct(u)) continue;
        let r = haste[u.team];
        if (remains.some((h) => h.team !== u.team && cheb(h.x, h.y, u.x, u.y) <= RICH.remainsRadius)) r *= RICH.remainsSlow;
        if (u.slowUntil !== undefined && this.time < u.slowUntil) r *= RICH.smashSlow;
        r *= royalTrait(u).speed ?? 1;
        u.cd -= dt * r;
        if (u.cd <= 0) ready.push(u);
      }
      // 聖骸の回復（1秒ごと）
      this.healClock += dt;
      if (this.healClock >= 1) {
        this.healClock -= 1;
        for (const h of remains) {
          for (const a of this.units) {
            if (a === h || a.team !== h.team || !isCounted(a) || a.hp >= a.maxHp) continue;
            if (cheb(h.x, h.y, a.x, a.y) > RICH.remainsRadius) continue;
            const amount = Math.min(RICH.remainsHeal, a.maxHp - a.hp);
            a.hp += amount;
            this.emit({ type: 'heal', uid: a.uid, amount, time: this.time });
          }
        }
      }
    } else {
      for (const u of this.units) {
        if (!canAct(u)) continue;
        u.cd -= dt;
        if (u.cd <= 0) ready.push(u);
      }
    }

    // 同じ刻みで行動する駒は、先に時間が来た順。同着はランダム。
    this.rng.shuffle(ready);
    ready.sort((a, b) => a.cd - b.cd);
    for (const u of ready) {
      if (this.result) break;
      if (!canAct(u)) continue;
      this.execute(u, chooseAction(this, u));
    }
    if (!this.result && this.rule === 'rich') this.checkAwakenings();
    if (!this.result && this.time >= TIME_LIMIT) {
      this.finish(null, '時間切れ');
    }
  }

  /** 決着まで一気に進める（ヘッドレス用） */
  runToEnd(maxTime = TIME_LIMIT + 1) {
    while (!this.result && this.time < maxTime) this.step();
  }

  private setCooldown(u: Unit, secs: number) {
    u.cd += secs; // 刻みのはみ出し分を持ち越す
    if (u.cd < 0.05) u.cd = 0.05;
    u.cdTotal = u.cd;
  }

  private moveUnit(u: Unit, x: number, y: number) {
    this.grid[u.y * BOARD_SIZE + u.x] = null;
    u.x = x;
    u.y = y;
    this.grid[y * BOARD_SIZE + x] = u;
    u.hasMoved = true;
  }

  private execute(u: Unit, a: Action) {
    const def = defOf(u);
    u.stats.actions++;

    if (a.kind === 'wait') {
      u.stats.waits++;
      this.emit({ type: 'wait', uid: u.uid, time: this.time });
      this.setCooldown(u, def.interval * WAIT_FACTOR);
      return;
    }

    if (a.kind === 'heal') {
      // 【山越え】移動の代わりに味方を回復する
      const t = a.target;
      const amount = Math.min(RICH.traverseHeal, t.maxHp - t.hp);
      t.hp += amount;
      this.emit({ type: 'mend', uid: u.uid, target: t.uid, amount, time: this.time });
      this.setCooldown(u, def.interval);
      return;
    }

    if (a.kind === 'move') {
      const fx = u.x, fy = u.y;
      u.traveled += a.slide ? a.dist : cheb(fx, fy, a.x, a.y);
      this.moveUnit(u, a.x, a.y);
      this.emit({ type: 'move', uid: u.uid, fx, fy, tx: a.x, ty: a.y, time: this.time, slide: a.slide });
      this.setCooldown(u, def.interval + (a.slide ? STIFF_PER_SQUARE * a.dist : 0));
      this.tryPromote(u);
      return;
    }

    // 攻撃
    const fx = u.x, fy = u.y;
    if (a.mode === 'slide' && a.dist > 0) {
      u.traveled += a.dist;
      this.moveUnit(u, a.endX, a.endY);
    }
    const base = a.mode === 'slide' ? slideDamage(def, a.dist) : def.stepAtk;
    const dmg = Math.max(1, Math.round(base * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
    const t = a.target;
    // 【飛行術】回避：ダメージを受けない代わりに行動ゲージが0に戻る
    const evade = royalTrait(t).evade;
    const evaded = !!evade && this.rng.next() < evade;
    this.emit({
      type: 'attack', uid: u.uid, target: t.uid, fx, fy, ax: u.x, ay: u.y, tx: t.x, ty: t.y,
      dmg, mode: a.mode, dist: a.dist, time: this.time, evaded,
    });
    this.setCooldown(u, def.interval + (a.mode === 'slide' ? STIFF_PER_SQUARE * a.dist : 0));
    if (evaded) {
      t.cd = defOf(t).interval;
      t.cdTotal = t.cd;
    } else {
      this.damage(u, t, dmg);
      if (this.result) return;
      // 【衝撃術】長い突進で敵の行動ゲージを遅くする
      if (royalTrait(u).smash && a.mode === 'slide' && a.dist >= RICH.smashMinDist && t.alive && isTargetable(t)
        && this.rng.next() < RICH.smashChance) {
        t.slowUntil = this.time + RICH.smashDuration;
        this.emit({ type: 'smash', uid: u.uid, target: t.uid, time: this.time });
      }
    }
    if (a.mode === 'slide' && a.dist > 0) this.tryPromote(u);
  }

  /** src が t に dmg を与える（撃破・王位覚醒・終局の判定まで） */
  private damage(src: Unit, t: Unit, dmg: number) {
    const dealt = Math.min(dmg, t.hp);
    t.hp -= dmg;
    src.stats.damageDealt += dealt;
    t.stats.damageTaken += dealt;
    if ((src.x - t.x) * forwardSign(t.team) <= 0) t.stats.flankDamageTaken += dealt;
    if (t.hp <= 0) this.kill(t, src);
  }

  private kill(t: Unit, by: Unit) {
    t.hp = 0;
    // 王駒が倒れたときに発動する王位覚醒
    if (t.isKing && !t.awakenUsed) {
      const aw = awakeningOf(this.rule, t.stats.originalKind);
      if (aw?.trigger === 'death' && this.deathAwakening(t, aw, by)) return;
    }
    t.alive = false;
    t.diedAt = this.time;
    this.grid[t.y * BOARD_SIZE + t.x] = null;
    by.stats.kills++;
    this.emit({ type: 'death', uid: t.uid, by: by.uid, time: this.time });
    if (t.isKing) {
      this.finish(by.team, `チェックメイト：王駒（${defOf(t).name}）撃破`);
      return;
    }
    if (this.onlyKingLeft(t.team)) {
      this.finish(by.team, `チェックメイト：${t.team === 0 ? '左' : '右'}チームが王駒のみ`);
    }
  }

  // ---------------- 成り ----------------

  private tryPromote(u: Unit) {
    if (!u.promoKind || !u.alive || u.bombAt !== undefined) return;
    const p = promotionOf(this.rule, u.promoKind);
    if (!p) return;
    if (p.trigger === 'lastColumn' && u.x !== lastColumn(u.team)) return;
    if (p.trigger === 'distance' && u.traveled < RICH.dragonizeDistance) return;
    switch (p.id) {
      case 'mastery':
      case 'dragonize':
        this.transformBy(u, p.to![0], p.name);
        break;
      case 'standard':
      case 'promotion': {
        const from = u.kind;
        const to = this.rng.pick(PIECES[u.promoKind].promoteTo!);
        u.promoKind = null;
        this.changeKind(u, to);
        u.stats.promotedAt = this.time;
        this.emit({ type: 'promote', uid: u.uid, from, to, time: this.time, name: this.rule === 'rich' ? p.name : undefined });
        break;
      }
      case 'longing':
        this.longing(u);
        break;
      case 'cultivate': {
        // 自身と王駒しか残っていないときに開拓すると王駒のみになるので、発動しない
        if (!this.units.some((a) => a !== u && a.team === u.team && isCounted(a) && !a.isKing)) return;
        const from = u.kind;
        u.promoKind = null;
        u.kind = 'CV';
        u.skin = { image: 'chaturanga_Padati-Chan_Cultivate', label: false };
        u.stats.promotedAt = this.time;
        this.emit({ type: 'promote', uid: u.uid, from, to: 'CV', time: this.time, name: p.name });
        break;
      }
    }
  }

  /** 成りによって決まった駒種になる */
  private transformBy(u: Unit, to: PieceId, name: string) {
    const from = u.kind;
    u.promoKind = null;
    this.changeKind(u, to);
    u.stats.promotedAt = this.time;
    this.emit({ type: 'promote', uid: u.uid, from, to, time: this.time, name });
  }

  /** 駒種を変える（HPの残り割合は引き継ぐ） */
  private changeKind(u: Unit, to: PieceId) {
    const ratio = u.hp / u.maxHp;
    u.kind = to;
    u.maxHp = maxHpOf(to, u.isKing);
    u.hp = Math.max(1, Math.round(u.maxHp * ratio));
  }

  /** 【憧れ】ランダムな駒種になり、HPを回復する */
  private longing(u: Unit) {
    const from = u.kind;
    const pick = this.rng.pick(LONGING_POOL);
    const to = (pick.length === 1 ? (this.rng.next() < 0.5 ? 'B' : 'W') + pick : pick) as PieceId;
    u.promoKind = null;
    this.changeKind(u, to);
    u.hp = Math.min(u.maxHp, u.hp + Math.round(u.maxHp * RICH.longingHeal));
    u.skin = { image: `shogi_Hohei-Chan_Longing(${longingLook(to)})`, label: true };
    u.stats.promotedAt = this.time;
    this.emit({ type: 'promote', uid: u.uid, from, to, time: this.time, name: '憧れ' });
  }

  // ---------------- 王位覚醒 ----------------

  private announce(u: Unit, name: string, text: string) {
    this.emit({ type: 'ability', uid: u.uid, name, royal: true, text, time: this.time });
  }

  /** 条件を監視する王位覚醒（駒の数・与ダメージ） */
  private checkAwakenings() {
    let population = -1;
    for (const u of this.units) {
      if (!u.isKing || u.awakenUsed || !isCounted(u)) continue;
      const aw = awakeningOf(this.rule, u.stats.originalKind);
      if (!aw) continue;
      if (aw.trigger === 'population') {
        if (population < 0) population = this.units.filter(isCounted).length;
        if (population > RICH.aerobaticPopulation) continue;
        u.awakenUsed = true;
        u.royal = { ...u.royal, evade: RICH.evadeChance, speed: RICH.royalSpeedLarge };
        this.announce(u, aw.name, `回避できるようになった（${Math.round(RICH.evadeChance * 100)}%）`);
      } else if (aw.trigger === 'damage') {
        if (u.stats.damageDealt < RICH.smashDamage) continue;
        u.awakenUsed = true;
        u.royal = { ...u.royal, smash: true, speed: RICH.royalSpeedLarge };
        this.announce(u, aw.name, '長い突進で衝撃を起こせるようになった');
      }
    }
  }

  /** 王位を得たとき（試合開始時を含む）に発動する王位覚醒 */
  private onCrowned(u: Unit) {
    if (u.awakenUsed || !u.isKing) return;
    const aw = awakeningOf(this.rule, u.stats.originalKind);
    if (aw?.trigger !== 'royal') return;
    if (aw.id === 'voyage' || aw.id === 'traverse') {
      u.awakenUsed = true;
      u.royal = { ...u.royal, speed: RICH.royalSpeedMedium, ...(aw.id === 'voyage' ? { passAllies: true } : { healer: true }) };
      this.announce(u, aw.name, aw.id === 'voyage' ? '味方を飛び越えられるようになった' : '攻撃の代わりに味方を回復するようになった');
      // 成り条件を無視して【熟達】が発動する
      const p = u.promoKind ? promotionOf(this.rule, u.promoKind) : null;
      if (p?.id === 'mastery') this.transformBy(u, p.to![0], p.name);
      return;
    }
    if (aw.id === 'goodBoy') {
      if (u.kind === 'CV') return;
      u.awakenUsed = true;
      const from = u.kind;
      u.promoKind = null;
      this.changeKind(u, 'KL');
      u.skin = { image: 'chaturanga_Padati-Chan_Kauleyaka', label: false };
      this.announce(u, aw.name, 'カウレヤカになった');
      this.emit({ type: 'promote', uid: u.uid, from, to: 'KL', time: this.time, name: aw.name });
    }
  }

  /** 王駒が倒れたときの王位覚醒。発動して「倒れなかった」なら true */
  private deathAwakening(t: Unit, aw: AwakeningInfo, by: Unit): boolean {
    switch (aw.id) {
      case 'awakening': {
        const cell = this.reviveCell(t.team);
        if (!cell) return false;
        t.awakenUsed = true;
        const fx = t.x, fy = t.y;
        this.moveUnit(t, cell[0], cell[1]);
        t.hp = Math.max(1, Math.round(t.maxHp * RICH.reviveHp));
        this.announce(t, aw.name, '復活した');
        this.emit({ type: 'revive', uid: t.uid, fx, fy, tx: t.x, ty: t.y, time: this.time });
        // 【憧れ】が未発動なら、すぐに発動する
        if (t.promoKind && promotionOf(this.rule, t.promoKind)?.id === 'longing') this.longing(t);
        // 以後は【憧れ】でなった先の駒の成りも使える（王位を持っている間）
        if (t.isKing && t.kind !== t.stats.originalKind) t.promoKind = t.kind;
        t.cd = Math.max(t.cd, 0.3);
        return true;
      }
      case 'innerBomb': {
        const heir = this.pickHeir(t);
        if (!heir) return false;
        t.awakenUsed = true;
        t.isKing = false;
        t.bombAt = this.time + RICH.bombDelay;
        t.promoKind = null;
        t.skin = { image: 'chess_ChronoPawn-Chan_InnerBomb', label: false };
        by.stats.kills++;
        heir.isKing = true;
        heir.maxHp += ROYAL_HP_BONUS;
        heir.hp += ROYAL_HP_BONUS;
        this.announce(t, aw.name, `王位を ${PIECES[heir.kind].name} に譲った`);
        this.emit({ type: 'crown', uid: heir.uid, from: t.uid, time: this.time });
        this.onCrowned(heir);
        return true;
      }
      case 'holyRemains': {
        t.awakenUsed = true;
        const from = t.kind;
        t.kind = 'HR';
        t.promoKind = null;
        t.maxHp = PIECES.HR.hp;
        t.hp = t.maxHp;
        t.skin = { image: 'chess_SyronoPawn-Chan_HolyRemains', label: false };
        this.announce(t, aw.name, '聖骸になった');
        this.emit({ type: 'promote', uid: t.uid, from, to: 'HR', time: this.time, name: aw.name });
        return true;
      }
      default:
        return false;
    }
  }

  /** 【目覚め】の復活先：自陣の最手前中央 → 手前2列のなるべく手前・中央寄り → さらに前の列 */
  private reviveCell(team: Team): [number, number] | null {
    const mid = (BOARD_SIZE - 1) / 2;
    const rowOrder = [...Array(BOARD_SIZE).keys()].sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
    for (let depth = 0; depth < BOARD_SIZE; depth++) {
      const x = team === 0 ? depth : BOARD_SIZE - 1 - depth;
      for (const y of rowOrder) if (!this.at(x, y)) return [x, y];
    }
    return null;
  }

  /** 【インナー・ボム】王位を譲る相手：駒の価値と残りHPの多さ（どちらも0〜1）の合計が最大の味方 */
  private pickHeir(t: Unit): Unit | null {
    const cands = this.units.filter((a) => a !== t && a.team === t.team && isCounted(a) && !PIECES[a.kind].immobile);
    if (!cands.length) return null;
    const maxV = Math.max(...cands.map((a) => PIECES[a.kind].value));
    const maxHp = Math.max(...cands.map((a) => a.hp));
    let best = cands[0], bestS = -Infinity;
    for (const a of cands) {
      const s = PIECES[a.kind].value / maxV + a.hp / maxHp;
      if (s > bestS) { bestS = s; best = a; }
    }
    return best;
  }

  /** 爆発待ちの駒が爆発する */
  private explode(b: Unit) {
    b.alive = false;
    b.diedAt = this.time;
    this.grid[b.y * BOARD_SIZE + b.x] = null;
    const r = RICH.bombRadius;
    this.emit({ type: 'explode', uid: b.uid, x: b.x, y: b.y, radius: r, time: this.time });
    const targets = this.units.filter((e) => e.team !== b.team && isTargetable(e) && cheb(b.x, b.y, e.x, e.y) <= r);
    for (const e of targets) {
      if (this.result) return;
      if (!isTargetable(e)) continue;
      const dmg = Math.max(1, Math.round(RICH.bombDamage * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
      this.emit({ type: 'hurt', uid: b.uid, target: e.uid, dmg, time: this.time });
      this.damage(b, e, dmg);
    }
  }

  /** 王駒以外の駒が残っていないか */
  onlyKingLeft(team: Team): boolean {
    return !this.units.some((u) => isCounted(u) && u.team === team && !u.isKing);
  }

  private finish(winner: Team | null, reason: string) {
    this.result = { winner, reason, time: this.time };
    this.emit({ type: 'end', winner, reason, time: this.time });
  }
}
