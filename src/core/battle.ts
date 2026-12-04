import {
  BOARD_SIZE, DAMAGE_SPREAD, START_JITTER, STIFF_PER_SQUARE, TIME_LIMIT, WAIT_FACTOR,
  maxHpOf, type PieceId,
} from './pieces';
import { Rng } from './rng';
import { defOf, forwardSign, inPromoZone, slideDamage, type BoardLike } from './rules';
import { chooseAction } from './ai';
import type { Action, BattleEvent, BattleResult, Team, TeamSetup, Unit } from './types';

export const SIM_DT = 1 / 60;

export class Battle implements BoardLike {
  readonly units: Unit[] = [];
  readonly rng: Rng;
  readonly seed: number;
  time = 0;
  result: BattleResult | null = null;
  /** 描画側が読み出すイベント列（drainEvents で回収） */
  private events: BattleEvent[] = [];
  private grid: (Unit | null)[] = new Array(BOARD_SIZE * BOARD_SIZE).fill(null);
  private nextUid = 1;
  /** イベントを記録するか（大量シミュレーション時は false） */
  recordEvents = true;

  constructor(left: TeamSetup, right: TeamSetup, seed: number) {
    this.seed = seed;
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
  }

  private spawn(team: Team, kind: PieceId, x: number, y: number, isKing: boolean): Unit {
    const hp = maxHpOf(kind, isKing);
    const u: Unit = {
      uid: this.nextUid++, team, kind, x, y, isKing,
      hp, maxHp: hp, cd: 0, cdTotal: 1,
      hasMoved: false, alive: true, diedAt: null,
      stats: { originalKind: kind, damageDealt: 0, damageTaken: 0, flankDamageTaken: 0, kills: 0, actions: 0, waits: 0, promotedAt: null },
    };
    this.units.push(u);
    this.grid[y * BOARD_SIZE + x] = u;
    return u;
  }

  at(x: number, y: number): Unit | null {
    return this.grid[y * BOARD_SIZE + x];
  }

  alive(team?: Team): Unit[] {
    return this.units.filter((u) => u.alive && (team === undefined || u.team === team));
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

  /** シミュレーションを dt 秒（通常は SIM_DT）進める */
  step(dt = SIM_DT) {
    if (this.result) return;
    this.time += dt;
    const ready: Unit[] = [];
    for (const u of this.units) {
      if (!u.alive) continue;
      u.cd -= dt;
      if (u.cd <= 0) ready.push(u);
    }
    // 同じ刻みで行動する駒は、先に時間が来た順。同着はランダム。
    this.rng.shuffle(ready);
    ready.sort((a, b) => a.cd - b.cd);
    for (const u of ready) {
      if (this.result) break;
      if (!u.alive) continue;
      this.execute(u, chooseAction(this, u));
    }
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

    if (a.kind === 'move') {
      const fx = u.x, fy = u.y;
      this.moveUnit(u, a.x, a.y);
      this.emit({ type: 'move', uid: u.uid, fx, fy, tx: a.x, ty: a.y, time: this.time, slide: a.slide });
      this.setCooldown(u, def.interval + (a.slide ? STIFF_PER_SQUARE * a.dist : 0));
      this.tryPromote(u);
      return;
    }

    // 攻撃
    const fx = u.x, fy = u.y;
    if (a.mode === 'slide' && a.dist > 0) {
      this.moveUnit(u, a.endX, a.endY);
    }
    const base = a.mode === 'slide' ? slideDamage(def, a.dist) : def.stepAtk;
    const dmg = Math.max(1, Math.round(base * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
    const t = a.target;
    this.emit({
      type: 'attack', uid: u.uid, target: t.uid, fx, fy, ax: u.x, ay: u.y, tx: t.x, ty: t.y,
      dmg, mode: a.mode, dist: a.dist, time: this.time,
    });
    const dealt = Math.min(dmg, t.hp);
    t.hp -= dmg;
    u.stats.damageDealt += dealt;
    t.stats.damageTaken += dealt;
    if ((u.x - t.x) * forwardSign(t.team) <= 0) t.stats.flankDamageTaken += dealt;
    this.setCooldown(u, def.interval + (a.mode === 'slide' ? STIFF_PER_SQUARE * a.dist : 0));

    if (t.hp <= 0) {
      t.hp = 0;
      t.alive = false;
      t.diedAt = this.time;
      this.grid[t.y * BOARD_SIZE + t.x] = null;
      u.stats.kills++;
      this.emit({ type: 'death', uid: t.uid, by: u.uid, time: this.time });
      if (t.isKing) {
        this.finish(u.team, `チェックメイト：王駒（${defOf(t).name}）撃破`);
        return;
      }
      if (this.onlyKingLeft(t.team)) {
        this.finish(u.team, `チェックメイト：${t.team === 0 ? '左' : '右'}チームが王駒のみ`);
        return;
      }
    }
    if (a.mode === 'slide' && a.dist > 0) this.tryPromote(u);
  }

  private tryPromote(u: Unit) {
    const def = defOf(u);
    if (!inPromoZone(def, u.team, u.x)) return;
    const to = this.rng.pick(def.promoteTo!);
    const ratio = u.hp / u.maxHp;
    u.kind = to;
    u.maxHp = maxHpOf(to, u.isKing);
    u.hp = Math.max(1, Math.round(u.maxHp * ratio));
    u.stats.promotedAt = this.time;
    this.emit({ type: 'promote', uid: u.uid, from: def.id, to, time: this.time });
  }

  /** 王駒以外の駒が残っていないか */
  onlyKingLeft(team: Team): boolean {
    return !this.units.some((u) => u.alive && u.team === team && !u.isKing);
  }

  private finish(winner: Team | null, reason: string) {
    this.result = { winner, reason, time: this.time };
    this.emit({ type: 'end', winner, reason, time: this.time });
  }
}
