import {
  BOARD_SIZE, DAMAGE_SPREAD, PIECES, ROYAL_HP_BONUS, START_JITTER, STIFF_PER_SQUARE, TIME_LIMIT, WAIT_FACTOR,
  maxHpOf, type PieceId,
} from './pieces';
import { Rng } from './rng';
import { canAct, defOf, forwardSign, isCounted, isTargetable, royalTrait, slideDamage, type BoardLike } from './rules';
import { chooseAction } from './ai';
import {
  DEATH_ABILITY_KINDS, LONGING_POOL, PAWN_CLASS, RICH, awakeningOf, devotionTarget, inPromotionZone, longingLook, promotionOf,
  type AwakeningInfo,
} from './abilities';
import type { Action, BattleEvent, BattleResult, Bond, RuleSet, Team, TeamSetup, Tile, Unit } from './types';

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
  /** マスに付く地形効果（【海峡渡り】の水脈） */
  tiles: Tile[] = [];
  private nextTileId = 1;
  /** 聖骸の回復の刻み（1秒ごと） */
  private healClock = 0;
  /** チームごとの被ダメージ合計（【鏡の使命】） */
  readonly teamDamage: [number, number] = [0, 0];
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
    // 試合開始時に発動する成り（【灯篭】）
    if (rule === 'rich') {
      for (const u of this.units) {
        const p = u.promoKind ? promotionOf(rule, u.promoKind) : null;
        if (p?.trigger !== 'start') continue;
        u.promoKind = null;
        u.canMend = true;
        u.stats.promotedAt = 0;
        this.emit({ type: 'ability', uid: u.uid, name: p.name, royal: false, text: '回復できるようになった', time: 0 });
      }
      // 最初から対象の隣にいる銀将
      this.checkDevotion();
    }
  }

  private spawn(team: Team, kind: PieceId, x: number, y: number, isKing: boolean): Unit {
    const hp = maxHpOf(kind, isKing);
    const u: Unit = {
      uid: this.nextUid++, team, kind, x, y, isKing,
      hp, maxHp: hp, cd: 0, cdTotal: 1,
      hasMoved: false, alive: true, diedAt: null,
      promoKind: kind, awakenUsed: false, traveled: 0,
      stats: { originalKind: kind, damageDealt: 0, damageTaken: 0, flankDamageTaken: 0, kills: 0, actions: 0, waits: 0, promotedAt: null, healDone: 0, prevented: 0 },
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
        u.cd -= dt * r;
        if (u.cd <= 0) ready.push(u);
      }
      this.updateFruits();
      if (this.tiles.length) this.tiles = this.tiles.filter((f) => this.time < f.until);
      // 聖骸の回復（1秒ごと）
      this.healClock += dt;
      if (this.healClock >= 1) {
        this.healClock -= 1;
        for (const h of remains) {
          const pools = new Set<Bond>();
          for (const a of this.units) {
            if (a === h || a.team !== h.team || !isCounted(a) || a.hp >= a.maxHp) continue;
            if (cheb(h.x, h.y, a.x, a.y) > RICH.remainsRadius) continue;
            if (a.bond) {
              if (pools.has(a.bond)) continue;
              pools.add(a.bond);
            }
            const amount = this.heal(a, RICH.remainsHeal);
            if (amount > 0) this.emit({ type: 'heal', uid: a.uid, amount, time: this.time });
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
      if (!this.result && this.rule === 'rich') this.checkDevotion();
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
      // 【灯篭】移動・攻撃の代わりに味方を回復する
      const t = a.target;
      const amount = this.heal(t, RICH.lamplightHeal);
      u.stats.healDone += amount;
      this.emit({ type: 'mend', uid: u.uid, target: t.uid, amount, time: this.time });
      this.setCooldown(u, def.interval);
      return;
    }

    if (a.kind === 'move') {
      const fx = u.x, fy = u.y;
      u.traveled += a.slide ? a.dist : cheb(fx, fy, a.x, a.y);
      if (a.slide) this.leaveVeins(u, fx, fy, a.x, a.y, a.dist);
      this.moveUnit(u, a.x, a.y);
      this.emit({ type: 'move', uid: u.uid, fx, fy, tx: a.x, ty: a.y, time: this.time, slide: a.slide });
      this.setCooldown(u, def.interval + (a.slide ? STIFF_PER_SQUARE * a.dist : 0));
      this.growFruit(u, fx, fy);
      this.stepOnVein(u);
      if (this.result) return;
      this.tryPromote(u);
      return;
    }

    // 攻撃
    const fx = u.x, fy = u.y;
    if (a.mode === 'slide' && a.dist > 0) {
      u.traveled += a.dist;
      this.leaveVeins(u, fx, fy, a.endX, a.endY, a.dist);
      this.moveUnit(u, a.endX, a.endY);
    }
    const base = a.mode === 'slide' ? slideDamage(def, a.dist) : def.stepAtk;
    const t = a.target;
    let dmg = Math.max(1, Math.round(base * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
    // 【鏡の使命】装甲
    const raw = dmg;
    dmg = this.armorCut(t, dmg);
    const armored = dmg !== raw;
    this.emit({
      type: 'attack', uid: u.uid, target: t.uid, fx, fy, ax: u.x, ay: u.y, tx: t.x, ty: t.y,
      dmg, mode: a.mode, dist: a.dist, time: this.time, armored,
    });
    this.setCooldown(u, def.interval + (a.mode === 'slide' ? STIFF_PER_SQUARE * a.dist : 0));
    this.damage(u, t, dmg);
    if (this.result) return;
    if (a.mode === 'slide' && a.dist > 0) {
      // 突進の終点が水脈なら、攻撃の後で踏む
      this.stepOnVein(u);
      if (this.result) return;
      this.tryPromote(u);
    }
  }

  // ---------------- 地形効果・実り ----------------

  /** 【海峡渡り】(fx,fy) から dist マス突進したとき、飛び越えた味方のいたマスに水脈を残す */
  private leaveVeins(u: Unit, fx: number, fy: number, tx: number, ty: number, dist: number) {
    if (this.rule !== 'rich' || !royalTrait(u).passAllies) return;
    const dx = Math.sign(tx - fx), dy = Math.sign(ty - fy);
    for (let k = 1; k < dist; k++) {
      const x = fx + dx * k, y = fy + dy * k;
      const o = this.at(x, y);
      if (!o || o.team !== u.team) continue;
      const until = this.time + RICH.veinDuration;
      const old = this.tiles.find((f) => f.kind === 'vein' && f.x === x && f.y === y && f.team === u.team);
      if (old) {
        old.until = until;
        old.src = u;
        continue;
      }
      const id = this.nextTileId++;
      this.tiles.push({ id, kind: 'vein', team: u.team, x, y, until, src: u });
      this.emit({ type: 'vein', id, x, y, team: u.team, time: this.time });
    }
  }

  /** 敵の水脈があるマスで止まった駒がダメージを受ける */
  private stepOnVein(u: Unit) {
    if (!this.tiles.length || !u.alive || !isTargetable(u)) return;
    const i = this.tiles.findIndex((f) => f.kind === 'vein' && f.team !== u.team && f.x === u.x && f.y === u.y && this.time < f.until);
    if (i < 0) return;
    const v = this.tiles[i];
    this.tiles.splice(i, 1);
    let dmg = Math.max(1, Math.round(RICH.veinDamage * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
    dmg = this.armorCut(u, dmg);
    this.emit({ type: 'veinBurst', id: v.id, uid: v.src.uid, target: u.uid, dmg, time: this.time });
    this.damage(v.src, u, dmg);
  }

  /** 【果樹の宴】移動した王駒の元いたマスに実りが生える */
  private growFruit(u: Unit, x: number, y: number) {
    if (this.rule !== 'rich' || !royalTrait(u).fruit || this.at(x, y)) return;
    const f = this.spawn(u.team, 'FR', x, y, false);
    f.fruit = { left: RICH.fruitTicks, next: this.time + RICH.fruitInterval };
    f.summoner = u;
    f.cd = Infinity;
    this.emit({ type: 'spawn', uid: f.uid, by: u.uid, time: this.time });
  }

  /** 実りの回復と消滅 */
  private updateFruits() {
    for (const f of this.units) {
      if (!f.alive || !f.fruit || this.time < f.fruit.next) continue;
      const pools = new Set<Bond>();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = f.x + dx, y = f.y + dy;
        if (x < 0 || y < 0 || x >= BOARD_SIZE || y >= BOARD_SIZE) continue;
        const a = this.at(x, y);
        if (!a || a.team !== f.team || !isCounted(a) || a.hp >= a.maxHp) continue;
        if (a.bond) {
          if (pools.has(a.bond)) continue;
          pools.add(a.bond);
        }
        const amount = this.heal(a, RICH.fruitHeal);
        (f.summoner ?? f).stats.healDone += amount;
        if (amount > 0) this.emit({ type: 'mend', uid: f.uid, target: a.uid, amount, time: this.time });
      }
      f.fruit.next += RICH.fruitInterval;
      if (--f.fruit.left <= 0) {
        f.alive = false;
        f.diedAt = this.time;
        this.grid[f.y * BOARD_SIZE + f.x] = null;
        this.emit({ type: 'expire', uid: f.uid, time: this.time });
      }
    }
  }

  // ---------------- HP ----------------

  /** 【鏡の使命】装甲があれば1枚使い、軽減後のダメージを返す */
  private armorCut(t: Unit, dmg: number): number {
    const a = t.armor;
    if (!a) return dmg;
    if (this.time >= a.until || a.count <= 0) {
      t.armor = undefined;
      return dmg;
    }
    if (--a.count <= 0) t.armor = undefined;
    const cut = Math.max(1, dmg - RICH.armorBlock);
    a.src.stats.prevented += dmg - cut;
    return cut;
  }

  /** 契約している2体に共有HPを反映する */
  private syncBond(b: Bond) {
    for (const m of b.members) {
      m.hp = b.hp;
      m.maxHp = b.maxHp;
    }
  }

  /** 駒の本来の最大HP（契約中でも共有前の値） */
  private ownMaxHp(u: Unit): number {
    return u.bond ? u.bond.own.get(u.uid)! : u.maxHp;
  }

  /** 最大HPを変える。ratio＝残り割合を保つ／add＝増えた分だけHPも増やす */
  private setOwnMaxHp(u: Unit, max: number, mode: 'ratio' | 'add') {
    const b = u.bond;
    const old = this.ownMaxHp(u);
    if (!b) {
      if (mode === 'ratio') u.hp = Math.max(1, Math.round(max * (u.hp / u.maxHp)));
      else u.hp = Math.max(1, u.hp + max - old);
      u.maxHp = max;
      return;
    }
    b.own.set(u.uid, max);
    const ratio = b.hp / b.maxHp;
    b.maxHp += max - old;
    b.hp = mode === 'ratio' ? Math.max(1, Math.round(b.maxHp * ratio)) : Math.max(1, b.hp + max - old);
    this.syncBond(b);
  }

  /** HPを回復する（契約中は共有HPを1回だけ）。実際の回復量を返す */
  private heal(u: Unit, amount: number): number {
    const b = u.bond;
    const cur = b ?? u;
    const a = Math.max(0, Math.min(Math.round(amount), cur.maxHp - cur.hp));
    cur.hp += a;
    if (b) this.syncBond(b);
    return a;
  }

  /** 契約を解き、それぞれ本来の最大HPに戻す（HPは共有HPの割合で分ける） */
  private dissolve(b: Bond) {
    const ratio = Math.max(0, b.hp) / b.maxHp;
    for (const m of b.members) {
      m.bond = undefined;
      m.maxHp = b.own.get(m.uid)!;
      m.hp = Math.min(m.maxHp, Math.round(m.maxHp * ratio));
    }
  }

  /** src が t に dmg を与える（撃破・王位覚醒・終局の判定まで） */
  private damage(src: Unit, t: Unit, dmg: number) {
    const b = t.bond;
    const dealt = Math.min(dmg, Math.max(0, t.hp));
    if (b) {
      b.hp -= dmg;
      this.syncBond(b);
    } else {
      t.hp -= dmg;
    }
    src.stats.damageDealt += dealt;
    t.stats.damageTaken += dealt;
    this.teamDamage[t.team] += dealt;
    if ((src.x - t.x) * forwardSign(t.team) <= 0) t.stats.flankDamageTaken += dealt;
    if (t.hp > 0) return;
    if (!b) {
      this.kill(t, src);
      return;
    }
    // 【献身】契約した2体は同時に倒れる。王駒が残るなら王駒を後に処理する（王位覚醒のため）
    const other = b.members[0] === t ? b.members[1] : b.members[0];
    const team = t.team;
    this.dissolve(b);
    const [first, second] = t.isKing ? [other, t] : [t, other];
    this.kill(first, src, { check: false, convert: first === t });
    if (this.result) return;
    this.kill(second, src, { check: false, convert: second === t });
    if (this.result) return;
    if (this.onlyKingLeft(team)) this.finish(src.team, `チェックメイト：${team === 0 ? '左' : '右'}チームが王駒のみ`);
  }

  /**
   * t が倒れる。王位覚醒で倒れなかったり【調略】で寝返ったりすることもある。
   * check：王駒のみになったかを調べる／convert：【調略】の対象にしてよい
   */
  private kill(t: Unit, by: Unit, opt: { check?: boolean; convert?: boolean } = {}) {
    const check = opt.check ?? true;
    t.hp = 0;
    // 王駒が倒れたときに発動する王位覚醒
    if (t.isKing && !t.awakenUsed) {
      const aw = awakeningOf(this.rule, t.stats.originalKind);
      if (aw?.trigger === 'death' && this.deathAwakening(t, aw, by)) return;
    }
    by.stats.kills++;
    const team = t.team;
    // 【調略】倒した敵を寝返らせる
    if ((opt.convert ?? true) && this.headhunt(by, t)) {
      if (check && this.onlyKingLeft(team)) this.finish(by.team, `チェックメイト：${team === 0 ? '左' : '右'}チームが王駒のみ`);
      return;
    }
    t.alive = false;
    t.diedAt = this.time;
    this.grid[t.y * BOARD_SIZE + t.x] = null;
    this.emit({ type: 'death', uid: t.uid, by: by.uid, time: this.time });
    if (t.isKing) {
      this.finish(by.team, `チェックメイト：王駒（${defOf(t).name}）撃破`);
      return;
    }
    if (check && this.onlyKingLeft(team)) {
      this.finish(by.team, `チェックメイト：${team === 0 ? '左' : '右'}チームが王駒のみ`);
    }
  }

  /** 【調略】by が倒した t を寝返らせる（発動したら true） */
  private headhunt(by: Unit, t: Unit): boolean {
    if (this.rule !== 'rich' || !by.promoKind || !by.alive || by.bombAt !== undefined) return false;
    const p = promotionOf(this.rule, by.promoKind);
    if (p?.trigger !== 'kills' || by.stats.kills < RICH.headhuntKills) return false;
    if (t.isKing || DEATH_ABILITY_KINDS.includes(t.stats.originalKind)) return false;
    by.promoKind = null;
    by.stats.promotedAt = this.time;
    if (t.bond) this.dissolve(t.bond);
    t.team = by.team;
    t.hp = Math.max(1, Math.round(t.maxHp * RICH.headhuntHp));
    t.armor = undefined;
    t.cd = defOf(t).interval;
    t.cdTotal = t.cd;
    this.emit({ type: 'ability', uid: by.uid, name: p.name, royal: false, text: `${PIECES[t.kind].name} を寝返らせた`, time: this.time });
    this.emit({ type: 'convert', uid: t.uid, by: by.uid, time: this.time });
    return true;
  }

  // ---------------- 成り ----------------

  private tryPromote(u: Unit) {
    if (!u.promoKind || !u.alive || u.bombAt !== undefined) return;
    const p = promotionOf(this.rule, u.promoKind);
    if (!p) return;
    if (p.trigger === 'lastColumn' && !inPromotionZone(p, u.team, u.x)) return;
    if (p.trigger === 'start' || p.trigger === 'adjacent' || p.trigger === 'kills') return;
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
        // 【献身】で契約中は開拓しない
        if (u.bond) return;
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
    u.kind = to;
    this.setOwnMaxHp(u, maxHpOf(to, u.isKing), 'ratio');
  }

  /** 【献身】対象の隣に着いた銀将が契約する */
  private checkDevotion() {
    for (const u of this.units) {
      if (!u.promoKind || !isCounted(u) || u.bond) continue;
      const p = promotionOf(this.rule, u.promoKind);
      if (p?.trigger !== 'adjacent') continue;
      const t = devotionTarget(this.rule, u, this.units);
      if (!t || cheb(u.x, u.y, t.x, t.y) > 1) continue;
      const b: Bond = {
        members: [u, t],
        hp: u.hp + t.hp + RICH.devotionBonus,
        maxHp: u.maxHp + t.maxHp + RICH.devotionBonus,
        own: new Map([[u.uid, u.maxHp], [t.uid, t.maxHp]]),
      };
      u.bond = b;
      t.bond = b;
      this.syncBond(b);
      u.promoKind = null;
      u.stats.promotedAt = this.time;
      this.emit({ type: 'ability', uid: u.uid, name: p.name, royal: false, text: `${PIECES[t.kind].name} と契約した`, time: this.time });
      this.emit({ type: 'bond', uid: u.uid, target: t.uid, time: this.time });
    }
  }

  /** 【憧れ】ランダムな駒種になり、HPを回復する */
  private longing(u: Unit) {
    const from = u.kind;
    const pick = this.rng.pick(LONGING_POOL);
    const to = (pick.length === 1 ? (this.rng.next() < 0.5 ? 'B' : 'W') + pick : pick) as PieceId;
    u.promoKind = null;
    this.changeKind(u, to);
    this.heal(u, this.ownMaxHp(u) * RICH.longingHeal);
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
        if (population > RICH.wingdomPopulation) continue;
        u.awakenUsed = true;
        const n = this.summonWings(u);
        this.announce(u, aw.name, `羽の民を ${n} 体召喚した`);
      } else if (aw.trigger === 'lowHp') {
        if (u.hp > u.maxHp * RICH.onslaughtHp) continue;
        u.awakenUsed = true;
        this.announce(u, aw.name, '盤面を十字に切り裂いた');
        this.onslaught(u);
        if (this.result) return;
      } else if (aw.trigger === 'teamDamage') {
        if (this.teamDamage[u.team] < RICH.mirrorDamage) continue;
        u.awakenUsed = true;
        let n = 0;
        for (const a of this.units) {
          if (a.team !== u.team || !isCounted(a)) continue;
          const left = a.armor && this.time < a.armor.until ? a.armor.count : 0;
          a.armor = { count: left + RICH.armorCount, until: this.time + RICH.armorDuration, src: u };
          n++;
        }
        this.announce(u, aw.name, `味方 ${n} 体に装甲を付けた`);
      } else if (aw.trigger === 'wounded') {
        const team = this.units.filter((a) => a.team === u.team && isCounted(a));
        const judged = team.filter((a) => !PAWN_CLASS.includes(a.kind));
        if (!judged.length) continue;
        const wounded = judged.filter((a) => a.hp <= a.maxHp * RICH.glowWoundedHp).length;
        if (wounded < judged.length * RICH.glowRatio) continue;
        u.awakenUsed = true;
        const pools = new Set<Bond>();
        for (const a of team) {
          if (a.bond) {
            if (pools.has(a.bond)) continue;
            pools.add(a.bond);
          }
          const amount = this.heal(a, (a.bond ? a.bond.maxHp : a.maxHp) * RICH.glowHeal);
          u.stats.healDone += amount;
          if (amount > 0) this.emit({ type: 'mend', uid: u.uid, target: a.uid, amount, time: this.time });
        }
        this.announce(u, aw.name, '味方全員を回復した');
      }
    }
  }

  /** 王位を得たとき（試合開始時を含む）に発動する王位覚醒 */
  private onCrowned(u: Unit) {
    if (u.awakenUsed || !u.isKing) return;
    const aw = awakeningOf(this.rule, u.stats.originalKind);
    if (aw?.trigger !== 'royal') return;
    if (aw.id === 'lion') {
      u.awakenUsed = true;
      this.announce(u, aw.name, '全ての敵に先制攻撃した');
      this.lionsLead(u);
      return;
    }
    if (aw.id === 'bonVoyage' || aw.id === 'sweetsSeller') {
      u.awakenUsed = true;
      u.royal = { ...u.royal, ...(aw.id === 'bonVoyage' ? { passAllies: true } : { fruit: true }) };
      this.announce(u, aw.name, aw.id === 'bonVoyage' ? '味方を飛び越え、水脈を残せるようになった' : '通ったマスに実りが生えるようになった');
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

  /** 【羽の王国】盤上のランダムな空きマスに羽の民を召喚する。召喚した数を返す */
  private summonWings(u: Unit): number {
    const empty: [number, number][] = [];
    for (let y = 0; y < BOARD_SIZE; y++) for (let x = 0; x < BOARD_SIZE; x++) if (!this.at(x, y)) empty.push([x, y]);
    this.rng.shuffle(empty);
    const n = Math.min(RICH.wingCount, empty.length);
    for (let i = 0; i < n; i++) {
      const [x, y] = empty[i];
      const w = this.spawn(u.team, this.rng.next() < 0.5 ? 'TK' : 'TB', x, y, false);
      w.summoner = u;
      w.cd = this.rng.range(0.4, 1) * defOf(w).interval;
      w.cdTotal = w.cd;
      this.emit({ type: 'spawn', uid: w.uid, by: u.uid, time: this.time });
    }
    return n;
  }

  /** 【獅子の先制】全ての敵に、それぞれの最大HPの一定割合のダメージ */
  private lionsLead(u: Unit) {
    this.emit({ type: 'roar', uid: u.uid, time: this.time });
    const targets = this.units.filter((e) => e.team !== u.team && isTargetable(e));
    for (const e of targets) {
      if (this.result) return;
      if (!isTargetable(e) || e.team === u.team) continue;
      let dmg = Math.max(1, Math.round(this.ownMaxHp(e) * RICH.lionDamage));
      dmg = this.armorCut(e, dmg);
      this.emit({ type: 'hurt', uid: u.uid, target: e.uid, dmg, time: this.time });
      this.damage(u, e, dmg);
    }
  }

  /** 【鬼神の一撃】盤面の2本の対角線上の敵全てにダメージ */
  private onslaught(u: Unit) {
    this.emit({ type: 'onslaught', uid: u.uid, time: this.time });
    const targets: Unit[] = [];
    for (let i = 0; i < BOARD_SIZE; i++) {
      for (const [x, y] of [[i, i], [i, BOARD_SIZE - 1 - i]]) {
        const e = this.at(x, y);
        if (e && e.team !== u.team && isTargetable(e) && !targets.includes(e)) targets.push(e);
      }
    }
    for (const e of targets) {
      if (this.result) return;
      if (!isTargetable(e) || e.team === u.team) continue;
      let dmg = Math.max(1, Math.round(RICH.onslaughtDamage * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
      dmg = this.armorCut(e, dmg);
      this.emit({ type: 'hurt', uid: u.uid, target: e.uid, dmg, time: this.time });
      this.damage(u, e, dmg);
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
        this.setOwnMaxHp(heir, this.ownMaxHp(heir) + ROYAL_HP_BONUS, 'add');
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
      let dmg = Math.max(1, Math.round(RICH.bombDamage * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
      dmg = this.armorCut(e, dmg);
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
