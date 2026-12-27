import {
  BOARD_SIZE, COUNT_MAX, DAMAGE_SPREAD, GROWTH, MONTH, NAKI, PIECES, ROYAL_HP_BONUS, SLIDE_PER_SQUARE, START_JITTER, STIFF_PER_SQUARE, TIME_LIMIT, WAIT_FACTOR,
  maxHpOf, monthAt, type PieceId,
} from './pieces';
import { Rng } from './rng';
import { allCells, fullBounds, inBounds as inBoard, useBounds, type Bounds } from './bounds';
import {
  KNIGHT_JUMPS, aimLightning, flameOf, forgetModded, remainsAura, type RemainsAura, hasTech, techFor, morphOf, speedFactor, attackMultiplier, blazeCells, blessCells, cutCells, gatePath, dashPath, evokeFactor, evokeTargets, foesOn, strikeLine, waveDamage, waveStreams, canAct, canBeHealed, chattyFactor, dayPhase, defOf, isEdgeCell, lunarFactor, onSunLine, forwardSign, galeCells, galeDamage, hailCells, inBounds, isCounted, isTargetable,
  aimOnslaught, canNaki, hanOf, isBlooming, monthOf, lightningCells, lightningDamageAt, liveCogs, nakiResult, royalTrait, slideDamage,
  type BoardLike,
} from './rules';
import { chooseAction, zombieAction } from './ai';
import {
  DEATH_ABILITY_KINDS, LONGING_POOL, PAWN_CLASS, RICH, SPELLS, awakeningOf, rulumMax, devotionTarget, inPromotionZone, longingLook, promotionOf, unitPromotion, PROMO_EASE_MAX,
  type AwakeningInfo, type PromotionInfo, type SpellId,
} from './abilities';
import type { Action, BattleEvent, BattleOptions, BattleResult, MoveTable, CutAxis, RuleSet, Team, TeamSetup, Technique, Tile, Unit } from './types';

export const SIM_DT = 1 / 60;

/** 寵愛で置き換わった駒の画像（graphics/unique/forms。無ければ元の駒の画像に駒名を添える） */
export const SAGE_SKIN: Partial<Record<PieceId, string>> = {
  SG: 'chaturanga_Ashva-Chan_Srgara', BH: 'chaturanga_Gaja-Chan_Bhalluka', RD: 'chaturanga_Ratha-Chan_Rajadhana',
  NA: 'chaturanga_Mantri-Chan_Naga', DV: 'chaturanga_Raja-Chan_Deva',
};

/** 【開発】【発見】の技の名前 */
export const TECHNIQUE_NAME: Record<Technique, string> = {
  ricochet: '跳弾', overwhelm: '圧倒', wallKick: '壁蹴り', hail: '氷雨', cannon: '砲撃', gale: '鎌鼬',
};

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
  /** 【夜の足音】これまでに駒が倒れたマス（y*9+x）と、倒れた駒の総数（試合開始から常に記録する） */
  readonly fallCells = new Set<number>();
  fallCount = 0;
  /** 【夜の足音】暗闇でダメージを与え終えたマス（暗闇の持ち主のチームごと） */
  readonly darkSpent: [Set<number>, Set<number>] = [new Set(), new Set()];
  /** 【朝の眼差し】聖域で回復し終えたマス（チームごと） */
  readonly sanctSpent: [Set<number>, Set<number>] = [new Set(), new Set()];
  /** 【朝の眼差し】駒が最後に聖域で回復した朝の番号 */
  private sanctUsed = new Map<number, number>();
  /** イベントを記録するか（大量シミュレーション時は false） */
  recordEvents = true;
  /** 盤の現在の範囲（「星喰い」で縮む） */
  readonly bounds: Bounds = fullBounds();
  /** 「星喰い」これまでに縦・横を選んだ回数（両陣営で共有） */
  readonly cuts: Record<CutAxis, number> = { v: 0, h: 0 };
  /** 「星喰い」点滅中（at に消える） */
  pendingCut: { axis: CutAxis; at: number; src: Unit; cells: [number, number][] } | null = null;
  /** 【鬼神の一撃】予告中の斬撃 */
  onslaughts: { src: Unit; lines: [number, number][][]; at: number; held: Unit[] }[] = [];
  /** 同時に起きたことの途中（atOnce の入れ子の深さ）。この間の終局は保留し、終わってからまとめて判定する */
  private atOnceDepth = 0;
  private pendingEnds: { winner: Team | null; reason: string }[] = [];

  /** 成り・王位覚醒は、駒ごとに修得したものだけが働く（ストーリーモード） */
  readonly learnedOnly: boolean;
  /** 駒種の動きの差し替え（ストーリーモード） */
  private readonly moves: MoveTable | undefined;
  /** 【憧れ】の候補 */
  private readonly longingPool: readonly PieceId[];

  constructor(left: TeamSetup, right: TeamSetup, seed: number, rule: RuleSet = 'standard', opts: BattleOptions = {}) {
    useBounds(this.bounds);
    this.seed = seed;
    this.rule = rule;
    this.learnedOnly = !!opts.learnedOnly;
    this.moves = opts.moves;
    this.longingPool = opts.longingPool?.length ? opts.longingPool : LONGING_POOL;
    this.rng = new Rng(seed);
    for (const [team, setup] of [[0, left], [1, right]] as const) {
      for (const p of setup.pieces) {
        const u = this.spawn(team, p.kind, p.x, p.y, !!p.king);
        if (p.look !== undefined) u.look = p.look;
        if (p.month !== undefined) u.month = p.month;
        if (p.mods) {
          u.mods = structuredClone(p.mods);
          u.maxHp = u.hp = this.maxHpFor(u, u.kind);
          if (this.learnedOnly && p.mods.promo) u.promoKind = u.kind;
        }
      }
    }
    // 月が決まっていない素札は、ランダムな月にする
    for (const u of this.units) if (PIECES[u.kind].monthly && u.month === undefined) u.month = this.rng.int(12) + 1;
    // 開始時点で王駒のみのチームがあれば即終局（両チームなら引き分け）
    this.atOnce(() => {
      for (const team of [0, 1] as const) {
        if (this.onlyKingLeft(team)) this.finish(team === 0 ? 1 : 0, `チェックメイト：${team === 0 ? '左' : '右'}チームが王駒のみ`);
      }
    });
    for (const u of this.units) {
      u.cd = this.rng.range(0, START_JITTER);
      u.cdTotal = Math.max(u.cd, 0.01);
    }
    // 王位を得たときに発動する王位覚醒（試合開始時）
    for (const u of [...this.units]) if (u.isKing && !this.result) this.atOnce(() => this.onCrowned(u));
    // 成り条件が「開始直後に即座に」の駒（ストーリーモード）
    for (const u of [...this.units]) {
      if (this.result || !u.promoKind || (u.mods?.promoEase ?? 0) < PROMO_EASE_MAX) continue;
      this.atOnce(() => this.forcePromote(u));
    }
    // 使えるようになったらすぐ発動する成り（【灯篭】）
    if (rule === 'rich') {
      for (const u of this.units) this.activateReady(u);
      // 最初から対象の隣にいる銀将
      this.checkDevotion();
    }
  }

  private spawn(team: Team, kind: PieceId, x: number, y: number, isKing: boolean): Unit {
    const rich = this.rule === 'rich';
    const hp = maxHpOf(kind, isKing, rich);
    const u: Unit = {
      uid: this.nextUid++, team, kind, x, y, isKing, rich,
      hp, maxHp: hp, cd: 0, cdTotal: 1,
      hasMoved: false, alive: true, diedAt: null,
      promoKind: this.learnedOnly ? null : kind, awakenUsed: false, traveled: 0,
      stats: { originalKind: kind, damageDealt: 0, damageTaken: 0, flankDamageTaken: 0, kills: 0, actions: 0, waits: 0, promotedAt: null, healDone: 0, prevented: 0 },
    };
    if (this.moves) u.moves = this.moves;
    this.initCount(u);
    this.units.push(u);
    this.grid[y * BOARD_SIZE + x] = u;
    return u;
  }

  // ---------------- 持ち数・成長 ----------------

  /** 持ち数を持つ駒種になったら持ち数を用意し、持たない駒種になったら外す（既に持ち数があれば引き継ぐ） */
  private initCount(u: Unit) {
    const start = PIECES[u.kind].countStart;
    if (!start) {
      u.count = undefined;
      u.growAt = undefined;
      return;
    }
    u.count ??= start;
    if (GROWTH.mode === 'time') u.growAt ??= this.time + GROWTH.every;
  }

  /** 成長：持ち数が1増える（上限 COUNT_MAX） */
  private grow(u: Unit) {
    if (u.count === undefined || u.count >= COUNT_MAX || !u.alive || u.bombAt !== undefined) return;
    u.count++;
    this.emit({ type: 'grow', uid: u.uid, count: u.count, time: this.time });
  }

  /** 時間経過による成長 */
  private growByTime() {
    for (const u of this.units) {
      if (u.count === undefined || u.growAt === undefined || !u.alive) continue;
      while (this.time >= u.growAt) {
        u.growAt += GROWTH.every;
        this.grow(u);
      }
    }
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

  /** team の生き残っている王駒（二人王冠ルールでは2体になりうる） */
  kings(team: Team): Unit[] {
    return this.units.filter((u) => u.team === team && u.isKing && isCounted(u));
  }

  drainEvents(): BattleEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  private emit(e: BattleEvent) {
    if (this.recordEvents) this.events.push(e);
  }

  /** 開拓地の数（チームごと） */
  private fields(team: Team, type?: 'altar' | 'tower'): number {
    let n = 0;
    // 地下室増築の開拓地・祭壇・物見櫓は、1つで本来の倍率ぶん数える
    for (const u of this.units) if (u.alive && u.team === team && u.kind === 'CV' && u.fieldType === type) n += u.fieldPower ?? 1;
    return n;
  }

  /** 本当に良い子：【名犬】でカウレヤカになった味方がいれば、法力を一度に2得る確率を足す */
  private goodDogs(team: Team): number {
    let p = 0;
    for (const d of this.units) if (d.team === team && d.kind === 'KL' && isCounted(d) && d.mods?.goodDog) p += d.mods.goodDog;
    return p;
  }

  /** 開拓地の数による行動ゲージの速さ（チームごと） */
  private haste(team: Team): number {
    return 1 + RICH.cultivateHaste * this.fields(team);
  }

  /** 移動・攻撃で法力を得る（開拓地があれば、一度に2得ることがある） */
  private gainRulum(u: Unit) {
    const max = rulumMax(u);
    if (!max) return;
    const n = this.fields(u.team);
    const dogs = this.learnedOnly ? this.goodDogs(u.team) : 0;
    const amount = (n > 0 || dogs > 0) && this.rng.next() < Math.min(1, RICH.cultivateRulum * n + dogs) ? 2 : 1;
    const before = u.rulum ?? 0;
    u.rulum = Math.min(max, before + amount);
    if (u.rulum > before) this.emit({ type: 'rulum', uid: u.uid, amount: u.rulum - before, time: this.time });
  }

  /** 法術を使う（行動ゲージのリセットもここで行う） */
  private castSpell(u: Unit, a: Extract<Action, { kind: 'spell' }>) {
    const sp = SPELLS[a.spell];
    const def = defOf(u);
    u.rulum = (u.rulum ?? 0) - sp.cost;
    const gate = a.spell === 'gate' ? gatePath(this, u, a.dir!) : null;
    const dash = a.spell === 'slash' ? RICH.slashDist : a.spell === 'strike' ? RICH.strikeDist : 0;
    const moved = gate ? Math.min(gate.cells.length, RICH.gateStiffCap) : dash;
    this.setCooldown(u, def.interval + STIFF_PER_SQUARE * moved + (sp.big ? RICH.bigSpellStiff : 0));
    const base = { type: 'spell' as const, uid: u.uid, spell: a.spell, cost: sp.cost, time: this.time };
    switch (a.spell) {
      case 'evoke': {
        const { allies, foes } = evokeTargets(this.units, u);
        const until = this.time + RICH.evokeDuration;
        for (const t of allies) t.evokeHasteUntil = until;
        for (const t of foes) t.evokeSlowUntil = until;
        this.emit({ ...base, allies: allies.map((t) => t.uid), foes: foes.map((t) => t.uid) });
        return;
      }
      case 'slash':
      case 'strike': {
        // 移動してから、経路（閃撃は線上）の敵にダメージ
        const dir = a.dir!, fx = u.x, fy = u.y;
        const cells = a.spell === 'slash' ? dashPath(fx, fy, dir, dash) : strikeLine(fx, fy, dir, dash);
        const foes = foesOn(this, u, cells);
        u.traveled += dash;
        this.moveUnit(u, a.x!, a.y!);
        this.emit({ ...base, fx, fy, tx: u.x, ty: u.y, cells });
        const dmg = a.spell === 'slash' ? RICH.slashDamage : RICH.strikeDamage;
        for (const e of foes) {
          this.spellHit(u, e, dmg);
          if (this.result) return;
        }
        if (!u.alive) return;
        this.landOn(u);
        if (this.result) return;
        this.tryPromote(u);
        return;
      }
      case 'blaze':
      case 'inferno': {
        const inferno = a.spell === 'inferno';
        const { core, sparks } = blazeCells(u.x, u.y, a.dir!, inferno);
        this.emit({ ...base, core, cells: sparks });
        const hits: [Unit, number][] = foesOn(this, u, [core]).map((e) => [e, RICH.blazeCore]);
        for (const e of foesOn(this, u, sparks)) hits.push([e, RICH.blazeSpark]);
        for (const [e, d] of hits) {
          this.spellHit(u, e, d);
          if (this.result) return;
        }
        if (inferno) for (const [x, y] of [core, ...sparks]) this.makeEmber(u, x, y);
        return;
      }
      case 'torrent':
      case 'tide': {
        const streams = waveStreams(this, u, a.spell, a.dir!);
        this.emit({ ...base, streams: streams.map((w) => ({ cells: w.cells, hit: w.hit?.uid })) });
        for (const w of streams) {
          if (!w.hit) continue;
          this.spellHit(u, w.hit, waveDamage(a.spell, w.dist));
          if (this.result) return;
        }
        return;
      }
      case 'bless': {
        // 自身と周りの味方を回復する（最短距離1までは大きく、2は中程度）
        const area = blessCells(u.x, u.y);
        const healed: number[] = [];
        const mends: [Unit, number][] = [];
        for (const c of area) {
          const t = this.at(c.x, c.y);
          if (!t || t.team !== u.team || !isCounted(t)) continue;
          const amount = this.heal(t, c.d <= 1 ? RICH.blessLarge : RICH.blessMedium);
          u.stats.healDone += amount;
          healed.push(t.uid);
          if (amount > 0) mends.push([t, amount]);
        }
        this.emit({ ...base, cells: area.map((c) => [c.x, c.y] as [number, number]), allies: healed });
        for (const [t, amount] of mends) this.emit({ type: 'mend', uid: u.uid, target: t.uid, amount, time: this.time });
        return;
      }
      case 'bloom': {
        // 前回の自分の花畑を消して、ランダムな空きマスに花畑を咲かせる
        const gone = this.tiles.filter((f) => f.kind === 'flower' && f.src === u).map((f) => f.id);
        if (gone.length) this.tiles = this.tiles.filter((f) => !gone.includes(f.id));
        const n = Math.max(0, RICH.bloomCount - (u.bloomSpent ?? 0));
        const cands = allCells().filter(([x, y]) => !this.at(x, y) && !this.emberAt(x, y));
        this.rng.shuffle(cands);
        const flowers: { id: number; x: number; y: number }[] = [];
        for (const [x, y] of cands.slice(0, n)) {
          // 他の地形効果（水脈・相手の花畑）は上書きする
          this.tiles = this.tiles.filter((f) => f.x !== x || f.y !== y);
          const id = this.nextTileId++;
          this.tiles.push({ id, kind: 'flower', team: u.team, x, y, until: Infinity, src: u });
          flowers.push({ id, x, y });
        }
        this.emit({ ...base, flowers, gone });
        return;
      }
      case 'gate': {
        // 進めるだけ進み（盤の端で1回だけ反対側へ瞬間移動）、止まったマスの先の敵を攻撃する
        const g = gate!;
        const fx = u.x, fy = u.y;
        if (g.cells.length) {
          u.traveled += g.cells.length;
          this.moveUnit(u, g.x, g.y);
        }
        this.emit({ ...base, fx, fy, tx: u.x, ty: u.y, cells: g.cells, wrap: g.wrap, foes: g.target ? [g.target.uid] : [] });
        if (g.target) {
          this.spellHit(u, g.target, RICH.gateDamage);
          if (this.result) return;
        }
        if (!u.alive || !g.cells.length) return;
        this.landOn(u);
        if (this.result) return;
        this.tryPromote(u);
        return;
      }
      case 'worldCut': {
        // 盤の端が点滅し始める（RICH.cutDelay 秒後に消える）
        const axis = a.axis!;
        const cells = cutCells(axis);
        this.cuts[axis]++;
        u.cutsUsed = (u.cutsUsed ?? 0) + 1;
        this.pendingCut = { axis, at: this.time + RICH.cutDelay, src: u, cells };
        this.emit({ ...base, axis, cells });
        return;
      }
    }
  }

  /** 「星喰い」u が axis を選んで使えるか */
  canCut(u: Unit, axis: CutAxis): boolean {
    return !this.pendingCut && (u.cutsUsed ?? 0) < RICH.cutPerKing && this.cuts[axis] < RICH.cutPerAxis;
  }

  /** 「星喰い」点滅していた盤の端が消える */
  private resolveCut() {
    const c = this.pendingCut!;
    this.pendingCut = null;
    const b = this.bounds;
    if (c.axis === 'v') { b.y0++; b.y1--; } else { b.x0++; b.x1--; }
    // 消えたマスの地形効果も消える
    this.tiles = this.tiles.filter((f) => inBoard(f.x, f.y));
    // 巻き込まれた駒（王位を持っている駒を先に移す）
    const caught = this.units.filter((t) => t.alive && !inBoard(t.x, t.y));
    caught.sort((p, q) => Number(q.isKing) - Number(p.isKing));
    const moves: { uid: number; fx: number; fy: number; tx: number; ty: number }[] = [];
    const moved: Unit[] = [];
    for (const t of caught) {
      if (this.result) return;
      if (!t.alive || inBoard(t.x, t.y)) continue;
      // 成りが未発動のポーン格・開拓地・実りは消える（倒れた扱い）。王位を持っている駒・爆発待ちは除く
      if (!t.isKing && t.bombAt === undefined && (PAWN_CLASS.includes(t.kind) || t.kind === 'CV' || t.kind === 'FR')) {
        this.vanish(t, c.src);
        continue;
      }
      if (!t.isKing && isTargetable(t)) {
        let dmg = Math.max(1, Math.round(RICH.cutDamage * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
        dmg = this.armorCut(t, dmg);
        this.emit({ type: 'hurt', uid: c.src.uid, target: t.uid, dmg, time: this.time, guard: this.guardOf(t)?.uid });
        this.damage(c.src, t, dmg);
        if (this.result) return;
        if (!t.alive || inBoard(t.x, t.y)) continue;
      }
      const cell = this.nearestFree(t.x, t.y);
      if (!cell) {
        // 新しい盤に空きマスが無ければ倒れた扱い
        this.vanish(t, c.src);
        continue;
      }
      const fx = t.x, fy = t.y;
      const hasMoved = t.hasMoved;
      this.moveUnit(t, cell[0], cell[1]);
      t.hasMoved = hasMoved;
      moves.push({ uid: t.uid, fx, fy, tx: t.x, ty: t.y });
      moved.push(t);
    }
    this.emit({ type: 'worldCut', uid: c.src.uid, axis: c.axis, time: this.time, bounds: { ...b }, moves });
    // 移された先の地形効果
    for (const t of moved) {
      if (!t.alive) continue;
      this.landOn(t);
      if (this.result) return;
    }
    // 新しい最奥1列にいる駒は、その場で成りが発動する
    for (const t of [...this.units]) {
      if (!t.alive || !t.promoKind) continue;
      this.tryPromote(t);
      if (this.result) return;
    }
  }

  /** 「星喰い」で盤から消える（倒れた扱い。実りは消えるだけ） */
  private vanish(t: Unit, by: Unit) {
    if (t.kind === 'FR') {
      t.alive = false;
      t.diedAt = this.time;
      this.vacate(t);
      this.emit({ type: 'expire', uid: t.uid, time: this.time });
      return;
    }
    if (t.kind === 'CV') {
      t.alive = false;
      t.diedAt = this.time;
      t.hp = 0;
      this.vacate(t);
      this.emit({ type: 'death', uid: t.uid, by: by.uid, time: this.time });
      return;
    }
    this.kill(t, by);
  }

  /** (x,y) から最も近い、盤上の空きマス（盤の内側へ1マス入ったマスを優先。同じ近さならランダム） */
  private nearestFree(x: number, y: number): [number, number] | null {
    const b = this.bounds;
    const cx = Math.max(b.x0, Math.min(b.x1, x)), cy = Math.max(b.y0, Math.min(b.y1, y));
    if (!this.at(cx, cy)) return [cx, cy];
    const free = allCells().filter(([px, py]) => !this.at(px, py));
    if (!free.length) return null;
    this.rng.shuffle(free);
    const key = ([px, py]: [number, number]) => cheb(px, py, cx, cy) * 100 + Math.abs(px - cx) + Math.abs(py - cy);
    free.sort((p, q) => key(p) - key(q));
    return free[0];
  }

  /** 法術による敵へのダメージ */
  private spellHit(u: Unit, e: Unit, base: number) {
    if (!isTargetable(e) || e.team === u.team) return;
    let dmg = Math.max(1, Math.round(base * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
    dmg = this.armorCut(e, dmg);
    this.emit({ type: 'hurt', uid: u.uid, target: e.uid, dmg, time: this.time, guard: this.guardOf(e)?.uid });
    this.damage(u, e, dmg);
  }

  /** 法術を修得する（修得済みなら何もしない） */
  private learnSpell(u: Unit, sp: SpellId): boolean {
    if (u.spells?.includes(sp)) return false;
    u.spells = [...(u.spells ?? []), sp];
    return true;
  }

  // ---------------- 「劫火」の残火 ----------------

  /** (x,y) の残火（無ければ undefined） */
  emberAt(x: number, y: number): Tile | undefined {
    return this.tiles.find((f) => f.kind === 'ember' && f.x === x && f.y === y);
  }

  /** (x,y) の花畑（無ければ undefined） */
  flowerAt(x: number, y: number): Tile | undefined {
    return this.tiles.find((f) => f.kind === 'flower' && f.x === x && f.y === y);
  }

  /** 残火・花畑のマス（他の地形効果：水脈・暗闇・聖域が働かない） */
  private overlaid(x: number, y: number): boolean {
    return !!this.emberAt(x, y) || !!this.flowerAt(x, y);
  }

  /** 花畑のマスに入った駒：味方なら回復、敵ならダメージ（どちらも花畑は消費される） */
  private stepOnFlower(u: Unit) {
    if (!u.alive) return;
    const f = this.flowerAt(u.x, u.y);
    if (!f) return;
    const ally = u.team === f.team;
    if (ally ? !isCounted(u) : !isTargetable(u)) return;
    this.tiles = this.tiles.filter((t) => t !== f);
    f.src.bloomSpent = (f.src.bloomSpent ?? 0) + 1;
    if (ally) {
      const amount = this.heal(u, RICH.flowerHeal);
      f.src.stats.healDone += amount;
      this.emit({ type: 'flowerStep', id: f.id, uid: f.src.uid, target: u.uid, amount, heal: true, time: this.time });
      return;
    }
    let dmg = Math.max(1, Math.round(RICH.flowerDamage * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
    dmg = this.armorCut(u, dmg);
    this.emit({ type: 'flowerStep', id: f.id, uid: f.src.uid, target: u.uid, amount: dmg, heal: false, time: this.time, guard: this.guardOf(u)?.uid });
    this.damage(f.src, u, dmg);
  }

  /** (x,y) に残火を作る。すでに残火があれば何もしない。水脈・花畑は上書きする */
  private makeEmber(u: Unit, x: number, y: number) {
    if (this.emberAt(x, y)) return;
    this.tiles = this.tiles.filter((f) => f.x !== x || f.y !== y);
    const id = this.nextTileId++;
    this.tiles.push({ id, kind: 'ember', team: u.team, x, y, until: Infinity, src: u });
    this.emit({ type: 'ember', id, x, y, team: u.team, time: this.time });
  }

  /** 敵の残火のマスに入った駒がダメージを受ける */
  private stepOnEmber(u: Unit) {
    if (!u.alive || !isTargetable(u)) return;
    const f = this.emberAt(u.x, u.y);
    if (!f || f.team === u.team) return;
    let dmg = Math.max(1, Math.round(RICH.emberDamage * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
    dmg = this.armorCut(u, dmg);
    this.emit({ type: 'emberBurn', id: f.id, uid: f.src.uid, target: u.uid, dmg, time: this.time, guard: this.guardOf(u)?.uid });
    this.damage(f.src, u, dmg);
  }

  /** 駒の行動ゲージが溜まる速さの倍率 */
  actionRate(u: Unit): number {
    const bloom = (isBlooming(u, this.time) ? 1 + MONTH.haste : 1) * speedFactor(u);
    if (this.rule !== 'rich') return bloom;
    let r = this.haste(u.team);
    for (const h of this.units) {
      if (h.team !== u.team && cheb(h.x, h.y, u.x, u.y) <= RICH.remainsRadius && (remainsAura(h)?.slow ?? 1) < 1) {
        r *= RICH.remainsSlow;
        break;
      }
    }
    if (u.chatty) r *= chattyFactor(this, u);
    if (u.lunar) r *= lunarFactor(this.units, u);
    if (u.hasteUntil !== undefined && this.time < u.hasteUntil) r *= RICH.deliveryHaste;
    return r * evokeFactor(u, this.time) * bloom;
  }

  /** 花札：直近に回ってきた月（0 は試合開始前） */
  month = 0;

  /** 月が変わったら、その月の花札の駒（敵味方とも）が月の強化を受ける */
  private turnMonth() {
    const m = monthAt(this.time);
    if (m === this.month) return;
    this.month = m;
    const uids: number[] = [];
    for (const u of this.units) {
      if (!u.alive || u.bombAt !== undefined || monthOf(u) !== m) continue;
      u.bloomUntil = this.time + MONTH.duration;
      uids.push(u.uid);
    }
    if (uids.length) this.emit({ type: 'bloom', month: m, uids, time: this.time });
  }

  /** シミュレーションを dt 秒（通常は SIM_DT）進める */
  step(dt = SIM_DT) {
    if (this.result) return;
    useBounds(this.bounds);
    this.time += dt;

    // 銀の炎：一定時間ごとに装甲1を得る（装甲が残っていれば得ない）
    if (this.learnedOnly) {
      for (const u of this.units) {
        const iv = u.alive ? flameOf(u)?.silver : undefined;
        if (!iv) continue;
        u.silverAt ??= this.time + iv;
        if (this.time < u.silverAt) continue;
        u.silverAt = this.time + iv;
        if (!u.armor || u.armor.count <= 0 || this.time >= u.armor.until) u.armor = { count: 1, until: Infinity, src: u };
      }
    }

    // ゾンビ爆弾：歩き終えたら爆発待ちになる
    for (const u of this.units) {
      if (u.alive && u.zombieUntil !== undefined && this.time >= u.zombieUntil) this.armBomb(u);
    }

    // 爆発待ちの駒
    for (const u of this.units) {
      if (u.alive && u.bombAt !== undefined && this.time >= u.bombAt) {
        this.atOnce(() => this.explode(u));
        if (this.result) return;
      }
    }

    // 「星喰い」点滅していた盤の端が消える
    if (this.pendingCut && this.time >= this.pendingCut.at) {
      this.atOnce(() => this.resolveCut());
      if (this.result) return;
    }

    // 【鬼神の一撃】予告していた線を切り裂く（予告した駒が倒れていても斬撃は起きる）
    if (this.onslaughts.length) {
      const due = this.onslaughts.filter((o) => this.time >= o.at);
      this.onslaughts = this.onslaughts.filter((o) => this.time < o.at);
      for (const o of due) {
        this.atOnce(() => this.onslaught(o.src, o.lines));
        if (this.result) return;
      }
    }

    // 【無縫の稲妻】溜め終えたら放つ（溜め中に倒れたら取り消し）
    for (const u of this.units) {
      if (!u.channel) continue;
      if (!u.alive || u.bombAt !== undefined) u.channel = undefined;
      else if (this.time < u.channel.freeUntil) u.channel.dir = aimLightning(this, u, u.x, u.y, u.channel.dir);
      else if (this.time >= u.channel.fireAt) {
        this.atOnce(() => this.fireLightning(u));
        if (this.result) return;
      }
    }

    if (GROWTH.mode === 'time') this.growByTime();
    this.turnMonth();

    // 行動ゲージ
    const ready: Unit[] = [];
    if (this.rule === 'rich') {
      const haste = [this.haste(0), this.haste(1)];
      const remains = this.units.map((h) => ({ h, aura: remainsAura(h) })).filter((x): x is { h: Unit; aura: RemainsAura } => !!x.aura);
      for (const u of this.units) {
        // 【無縫の稲妻】溜め中は行動しない（溜め始めの間は移動できる）
        if (!canAct(u) || (u.channel && this.time >= u.channel.freeUntil)) continue;
        // 【鬼神の一撃】予告された線上で竦んでいる間は行動ゲージが止まる
        if (this.onslaughts.length && this.onslaughts.some((o) => o.held.includes(u))) continue;
        let r = haste[u.team];
        if (remains.some(({ h, aura }) => aura.slow < 1 && h.team !== u.team && cheb(h.x, h.y, u.x, u.y) <= RICH.remainsRadius)) r *= RICH.remainsSlow;
        if (u.chatty) r *= chattyFactor(this, u);
        if (u.lunar) r *= lunarFactor(this.units, u);
        if (u.hasteUntil !== undefined && this.time < u.hasteUntil) r *= RICH.deliveryHaste;
        if (u.evokeHasteUntil !== undefined || u.evokeSlowUntil !== undefined) r *= evokeFactor(u, this.time);
        if (isBlooming(u, this.time)) r *= 1 + MONTH.haste;
        if (u.mods) r *= speedFactor(u);
        u.cd -= dt * r;
        if (u.cd <= 0) ready.push(u);
      }
      this.updateFruits();
      if (this.tiles.length) this.tiles = this.tiles.filter((f) => this.time < f.until);
      // 聖骸の回復（1秒ごと）
      this.healClock += dt;
      if (this.healClock >= 1) {
        this.healClock -= 1;
        for (const { h, aura } of remains) {
          // 怒りの偶像：範囲内の敵に毎秒ダメージ
          if (aura.dmg > 0 && h.alive) {
            this.atOnce(() => {
              for (const e of this.units) {
                if (this.result) return;
                if (e.team === h.team || !isTargetable(e) || cheb(h.x, h.y, e.x, e.y) > RICH.remainsRadius) continue;
                const dmg = this.armorCut(e, aura.dmg);
                this.emit({ type: 'hurt', uid: h.uid, target: e.uid, dmg, time: this.time, guard: this.guardOf(e)?.uid });
                this.damage(h, e, dmg);
              }
            });
            if (this.result) return;
          }
          if (aura.heal <= 0) continue;
          for (const a of this.units) {
            if (a === h || a.team !== h.team || !isCounted(a) || a.hp >= a.maxHp) continue;
            if (cheb(h.x, h.y, a.x, a.y) > RICH.remainsRadius) continue;
            const amount = this.heal(a, aura.heal);
            if (amount > 0) this.emit({ type: 'heal', uid: a.uid, amount, time: this.time });
          }
        }
        // 【人形教典】主人と歯車の回復
        for (const m of this.units) {
          if (!m.alive || !m.dolled || !m.cogs) continue;
          for (const a of [m, ...m.cogs.filter((c) => c.alive && c.master === m)]) m.stats.healDone += this.heal(a, RICH.dolledRegen);
        }
      }
    } else {
      for (const u of this.units) {
        if (!canAct(u)) continue;
        u.cd -= (isBlooming(u, this.time) ? dt * (1 + MONTH.haste) : dt) * speedFactor(u);
        if (u.cd <= 0) ready.push(u);
      }
    }

    // 同じ刻みで行動する駒は、先に時間が来た順。同着はランダム。
    this.rng.shuffle(ready);
    ready.sort((a, b) => a.cd - b.cd);
    for (const u of ready) {
      if (this.result) break;
      if (!canAct(u)) continue;
      const act = u.zombieUntil !== undefined ? zombieAction(this, u, !!u.mods?.bomb?.medic) : chooseAction(this, u);
      this.atOnce(() => {
        this.execute(u, act);
        this.watchTowers();
        if (u.count !== undefined && (GROWTH.mode === 'action' || (GROWTH.mode === 'deed' && act.kind !== 'wait'))) {
          u.growActs = (u.growActs ?? 0) + 1;
          if (u.growActs >= GROWTH.every) {
            u.growActs = 0;
            this.grow(u);
          }
        }
        if (this.rule === 'rich') {
          // 回数・法力で発動する成り（【開発】【発見】【神託】）
          this.tryPromote(u);
          this.checkDevotion();
        }
      });
    }
    if (!this.result && this.rule === 'rich') this.atOnce(() => this.checkAwakenings());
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

  /** u が今のマスから離れる（移動・倒れる・爆発・消える） */
  private vacate(u: Unit) {
    const i = u.y * BOARD_SIZE + u.x;
    if (this.grid[i] === u) this.grid[i] = null;
  }

  private moveUnit(u: Unit, x: number, y: number) {
    if (x !== u.x && this.towersUp) u.enteredColumn = true;
    this.vacate(u);
    u.x = x;
    u.y = y;
    this.grid[y * BOARD_SIZE + x] = u;
    u.hasMoved = true;
  }

  private execute(u: Unit, a: Action) {
    const def = defOf(u);
    u.stats.actions++;

    // 麻雀の駒は待機できず、代わりに鳴く
    if (a.kind === 'wait' && canNaki(u)) {
      this.naki(u);
      this.setCooldown(u, def.interval * WAIT_FACTOR);
      return;
    }
    if (a.kind === 'wait') {
      u.stats.waits++;
      this.emit({ type: 'wait', uid: u.uid, time: this.time });
      this.setCooldown(u, def.interval * WAIT_FACTOR);
      if (this.rule === 'rich') this.bask(u, def.interval * WAIT_FACTOR);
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

    if (a.kind === 'deploy') {
      this.deployTurret(u, a.x, a.y);
      this.setCooldown(u, def.interval);
      return;
    }

    if (a.kind === 'deliver') {
      // 配達は攻撃と同じ方法で行うので、攻撃の回数に数える
      u.deeds = (u.deeds ?? 0) + 1;
      this.deliver(u, a);
      return;
    }

    if (a.kind === 'spell') {
      this.castSpell(u, a);
      return;
    }

    // 移動・攻撃で法力を得る。回数を数える（【開発】【発見】）
    if (this.rule === 'rich') this.gainRulum(u);
    u.deeds = (u.deeds ?? 0) + 1;

    if (a.kind === 'move') {
      const fx = u.x, fy = u.y;
      if (a.relay && a.via) {
        this.relay(u, a.relay, a.via, a.x, a.y);
        return;
      }
      u.traveled += a.slide || a.path ? a.dist : cheb(fx, fy, a.x, a.y);
      if (a.slide && !a.via) this.leaveVeins(u, fx, fy, a.x, a.y, a.dist);
      this.moveUnit(u, a.x, a.y);
      // 【菊に盃】移動の向きを覚える（直近 n 回）
      const avoid = PIECES[u.kind].avoidRecent;
      if (avoid) u.recentDirs = [...(u.recentDirs ?? []), [Math.sign(a.x - fx), Math.sign(a.y - fy)] as [number, number]].slice(-avoid);
      this.emit({ type: 'move', uid: u.uid, fx, fy, tx: a.x, ty: a.y, time: this.time, slide: a.slide, via: a.via, path: a.path, warp: a.warp });
      // ナーガの連続移動は動いたマス数の硬直、デーヴァの瞬間移動は行動間隔が長くなる
      const ease = 1 - morphOf(u, 'stiff');
      this.setCooldown(u, a.warp ? def.interval * (1 + (RICH.warpFactor - 1) * ease) : def.interval + (a.slide || a.path ? STIFF_PER_SQUARE * a.dist * ease : 0));
      this.growFruit(u, fx, fy);
      this.landOn(u);
      if (this.result) return;
      const moved = a.slide ? a.dist : cheb(fx, fy, a.x, a.y);
      // 【氷雨】【鎌鼬】
      if (techFor(u, 'hail', a.x - fx, a.y - fy)) {
        this.sweep(u, 'hail', hailCells(fx, fy, a.x, a.y), RICH.hailDamage);
        if (this.result || !u.alive) return;
      }
      if (techFor(u, 'gale', a.x - fx, a.y - fy)) this.sweep(u, 'gale', galeCells(a.x, a.y), galeDamage(RICH.galeBase, moved));
      if (this.result || !u.alive) return;
      // 【マタタビ・アクロバット】
      if (royalTrait(u).gust) {
        this.gust(u, fx, fy, a.x, a.y, moved);
        if (this.result || !u.alive) return;
      }
      // 【マキヅノ・インパクト】2マス以上進み、終点の1マス先が盤の外
      if (royalTrait(u).bullfight && moved >= 2) {
        const sx = Math.sign(a.x - fx), sy = Math.sign(a.y - fy);
        if (!inBounds(a.x + sx, a.y + sy)) {
          this.collapse(u);
          if (this.result || !u.alive) return;
        }
      }
      this.tryPromote(u);
      return;
    }

    // 攻撃（攻撃力の倍率は始点で決まる：【お喋り】）
    const fx = u.x, fy = u.y;
    const mul = attackMultiplier(this, u);
    if (a.mode === 'slide' && a.dist > 0) {
      u.traveled += a.dist;
      if (!a.via) this.leaveVeins(u, fx, fy, a.endX, a.endY, a.dist);
      this.moveUnit(u, a.endX, a.endY);
    }
    let base = a.mode === 'slide' ? slideDamage(def, a.dist) : a.mode === 'cannon' ? RICH.cannonDamage : def.stepAtk;
    // 蒼の炎：突進の移動距離による上乗せ分が増える
    const flame = flameOf(u);
    if (flame?.blue && a.mode === 'slide' && a.dist > 0) base += def.atk * SLIDE_PER_SQUARE * a.dist * flame.blue;
    // 【シークレット・サーカス】スナップ
    if (a.snap) base *= RICH.snapRatio;
    // 【壁蹴り】折り返した突進／【圧倒】1マス以上進んでからの突進
    if (a.mode === 'slide' && a.via) base *= RICH.wallKickSlide;
    const overwhelm = a.mode === 'slide' && a.dist > 0 && techFor(u, 'overwhelm', a.target.x - fx, a.target.y - fy);
    if (overwhelm) base *= 1 + RICH.overwhelmBonus;
    base *= mul;
    // 変身系の近距離・遠距離強化（突進でない1マス先・2マス先への攻撃）
    const reach = a.mode === 'step' ? cheb(u.x, u.y, a.target.x, a.target.y) : 0;
    const range = reach === 1 ? morphOf(u, 'near') : reach === 2 ? morphOf(u, 'far') : 0;
    base *= 1 + range;
    // 橙の炎・翠の炎（突進でない1マス先・2マス先への攻撃）
    if (flame) base *= 1 + ((reach === 1 ? flame.orange : reach === 2 ? flame.green : 0) ?? 0);
    const t = a.target;
    const tx = t.x, ty = t.y;
    let dmg = Math.max(1, Math.round(base * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
    // 【鏡の使命】装甲
    const raw = dmg;
    dmg = this.armorCut(t, dmg);
    const armored = dmg !== raw;
    this.emit({
      type: 'attack', uid: u.uid, target: t.uid, fx, fy, ax: u.x, ay: u.y, tx, ty,
      dmg, mode: a.mode, dist: a.dist, time: this.time, armored, guard: this.guardOf(t)?.uid, via: a.via,
      overwhelm: overwhelm || undefined, snap: a.snap || undefined,
    });
    this.setCooldown(u, def.interval * (1 - range) + (a.mode === 'slide' ? STIFF_PER_SQUARE * (a.dist + (a.kick?.dist ?? 0)) * (1 - morphOf(u, 'stiff')) : 0));
    const hp0 = t.hp;
    this.damage(u, t, dmg);
    if (this.result) return;
    if (t.mods?.bomb?.touchy && t.hp < hp0) {
      this.touchyBomb(t, u);
      if (this.result) return;
    }
    // 【圧倒】当たった駒を突進と同じ方向へ1マス押し出す
    if (overwhelm) {
      const pushed = this.push(u, t, Math.sign(tx - u.x), Math.sign(ty - u.y));
      if (this.result) return;
      // 【マキヅノ・インパクト】2マス以上進んで押し出したら崩落
      if (pushed && a.dist >= 2 && royalTrait(u).bullfight) {
        this.collapse(u);
        if (this.result || !u.alive) return;
      }
    }
    // 【跳弾】（【フルオート・タレット】のタレットは、持ち主が跳弾を修得していれば跳弾が起きる）
    if (techFor(u, 'ricochet', tx - fx, ty - fy) || (u.kind === 'TR' && hasTech(u.summoner, 'ricochet'))) {
      this.ricochet(u, t, tx, ty, raw);
      if (this.result) return;
    }
    // 【鎌鼬】突進攻撃で動いた場合も起きる
    if (a.mode === 'slide' && a.dist > 0 && techFor(u, 'gale', tx - fx, ty - fy)) {
      this.sweep(u, 'gale', galeCells(u.x, u.y).filter(([x, y]) => this.at(x, y) !== t), galeDamage(RICH.galeBase, a.dist));
      if (this.result || !u.alive) return;
    }
    // 【マタタビ・アクロバット】突進攻撃での移動
    if (a.mode === 'slide' && a.dist > 0 && royalTrait(u).gust) {
      this.gust(u, fx, fy, u.x, u.y, a.dist);
      if (this.result || !u.alive) return;
    }
    // 【シークレット・サーカス】スナップした敵を壁にして折り返す
    if (a.kick) {
      this.snapKick(u, a.kick, a.dist, mul);
      if (this.result || !u.alive) return;
    }
    if (a.mode === 'slide' && (a.dist > 0 || a.kick)) {
      // 突進の終点が水脈・暗闇・聖域なら、攻撃の後で踏む
      this.landOn(u);
      if (this.result) return;
      this.tryPromote(u);
    }
  }

  // ---------------- 【開発】【発見】の技 ----------------

  /** 【圧倒】by の突進が当たった t を (dx,dy) へ1マス押し出す（先に駒がいるか盤外なら押し出さない） */
  private push(by: Unit, t: Unit, dx: number, dy: number): boolean {
    // 【クリスタル・ハイファイブ】上に駒が重なっている駒は押し出せない
    if (!t.alive || t.team === by.team || !isTargetable(t) || PIECES[t.kind].immobile) return false;
    const x = t.x + dx, y = t.y + dy;
    if (!inBounds(x, y) || this.at(x, y)) return false;
    const fx = t.x, fy = t.y;
    // 本人の移動ではないので、初回2マス前進などの扱いは変えない
    const moved = t.hasMoved;
    this.moveUnit(t, x, y);
    t.hasMoved = moved;
    this.emit({ type: 'push', uid: t.uid, by: by.uid, fx, fy, tx: x, ty: y, time: this.time });
    // 押し出された先が水脈・暗闇なら踏む
    this.landOn(t);
    return true;
  }

  // ---------------- 黒・白のナイト／ルーク／ビショップの王位覚醒 ----------------

  /** 【フルオート・タレット】(x,y) にタレットを置く */
  private deployTurret(u: Unit, x: number, y: number) {
    const t = this.spawn(u.team, 'TR', x, y, false);
    t.summoner = u;
    t.cd = defOf(t).interval * 0.5;
    t.cdTotal = t.cd;
    this.emit({ type: 'spawn', uid: t.uid, by: u.uid, time: this.time });
  }

  /** 【マキヅノ・インパクト】崩落：ランダムなマスに落石し、そこにいる敵にダメージ */
  private collapse(u: Unit) {
    const all = allCells();
    this.rng.shuffle(all);
    const cells = all.slice(0, RICH.rockCells);
    this.emit({ type: 'rockfall', uid: u.uid, cells, time: this.time });
    const foes = cells.map(([x, y]) => this.at(x, y)).filter((e): e is Unit => !!e && e.team !== u.team && isTargetable(e));
    for (const e of foes) {
      if (this.result) return;
      if (!isTargetable(e) || e.team === u.team) continue;
      let dmg = Math.max(1, Math.round(RICH.rockDamage * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
      dmg = this.armorCut(e, dmg);
      this.emit({ type: 'hurt', uid: u.uid, target: e.uid, dmg, time: this.time, guard: this.guardOf(e)?.uid });
      this.damage(u, e, dmg);
    }
  }

  /** 【マタタビ・アクロバット】風影：始点 (fx,fy) から、移動した向き以外の斜め3方向へ moved マスまで突風が飛ぶ */
  private gust(u: Unit, fx: number, fy: number, tx: number, ty: number, moved: number) {
    if (moved <= 0) return;
    const sx = Math.sign(tx - fx), sy = Math.sign(ty - fy);
    const paths: { cells: [number, number][]; hit?: number }[] = [];
    const hits: { e: Unit; d: number }[] = [];
    for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      if (dx === sx && dy === sy) continue;
      const cells: [number, number][] = [];
      let hit: Unit | undefined;
      for (let j = 1; j <= moved; j++) {
        const x = fx + dx * j, y = fy + dy * j;
        if (!inBounds(x, y)) break;
        cells.push([x, y]);
        const o = this.at(x, y);
        if (!o) continue;
        if (o !== u && o.team !== u.team && isTargetable(o)) {
          hit = o;
          hits.push({ e: o, d: j });
        }
        break;
      }
      if (cells.length) paths.push({ cells, hit: hit?.uid });
    }
    if (!paths.length) return;
    this.emit({ type: 'gust', uid: u.uid, fx, fy, paths, time: this.time });
    for (const { e, d } of hits) {
      if (this.result) return;
      if (!isTargetable(e) || e.team === u.team) continue;
      const base = RICH.gustDamage * (1 + RICH.gustPerCell * (d - 1));
      let dmg = Math.max(1, Math.round(base * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
      dmg = this.armorCut(e, dmg);
      this.emit({ type: 'hurt', uid: u.uid, target: e.uid, dmg, time: this.time, guard: this.guardOf(e)?.uid });
      this.damage(u, e, dmg);
    }
  }

  /** 【シークレット・サーカス】スナップした敵を壁にして折り返し、進んだ先でさらに攻撃する */
  private snapKick(u: Unit, k: NonNullable<Extract<Action, { kind: 'attack' }>['kick']>, dist1: number, mul: number) {
    const def = defOf(u);
    const sx = u.x, sy = u.y;
    if (k.dist > 0) {
      u.traveled += k.dist;
      this.moveUnit(u, k.x, k.y);
    }
    const t = k.target;
    if (!t || !t.alive || !isTargetable(t) || t.team === u.team) {
      if (k.dist > 0) this.emit({ type: 'move', uid: u.uid, fx: sx, fy: sy, tx: u.x, ty: u.y, time: this.time, slide: true, chain: true });
      return;
    }
    let base = slideDamage(def, dist1 + k.dist) * RICH.wallKickSlide * mul;
    if (k.snap) base *= RICH.snapRatio;
    let dmg = Math.max(1, Math.round(base * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
    const raw = dmg;
    dmg = this.armorCut(t, dmg);
    this.emit({
      type: 'attack', uid: u.uid, target: t.uid, fx: sx, fy: sy, ax: u.x, ay: u.y, tx: t.x, ty: t.y,
      dmg, mode: 'slide', dist: dist1 + k.dist, time: this.time, armored: dmg !== raw, guard: this.guardOf(t)?.uid,
      snap: k.snap || undefined, chain: true,
    });
    const hp0 = t.hp;
    this.damage(u, t, dmg);
    if (!this.result && t.mods?.bomb?.touchy && t.hp < hp0) this.touchyBomb(t, u);
  }

  /** 【スタミナ・デリバリー】味方に配達する */
  private deliver(u: Unit, a: Extract<Action, { kind: 'deliver' }>) {
    const def = defOf(u);
    const t = a.target;
    const fx = u.x, fy = u.y;
    const moved = a.mode === 'slide' ? a.dist : 0;
    if (moved > 0) {
      u.traveled += moved;
      this.moveUnit(u, a.endX, a.endY);
    }
    const amount = this.heal(t, RICH.deliveryHeal * (1 + RICH.deliveryPerCell * moved));
    u.stats.healDone += amount;
    t.hasteUntil = this.time + RICH.deliveryDuration;
    this.emit({ type: 'deliver', uid: u.uid, target: t.uid, fx, fy, ax: u.x, ay: u.y, amount, mode: a.mode, time: this.time });
    this.setCooldown(u, def.interval + STIFF_PER_SQUARE * moved * (1 - morphOf(u, 'stiff')));
    if (moved > 0) {
      this.landOn(u);
      if (this.result || !u.alive) return;
      this.tryPromote(u);
    }
  }

  /**
   * 【クリスタル・ハイファイブ】跳躍：駒 r のいる (vx,vy) を中継点にして (tx,ty) へ抜ける。
   * 中継点の駒が敵ならダメージ、味方なら回復。氷雨は2回の移動それぞれで起きる。
   */
  private relay(u: Unit, r: Unit, via: [number, number], tx: number, ty: number) {
    const def = defOf(u);
    const fx = u.x, fy = u.y;
    const [vx, vy] = via;
    u.traveled += cheb(fx, fy, vx, vy) + cheb(vx, vy, tx, ty);
    this.moveUnit(u, tx, ty);
    this.setCooldown(u, def.interval);
    if (r.alive && r.team !== u.team && isTargetable(r)) {
      this.emit({ type: 'relay', uid: u.uid, target: r.uid, fx, fy, rx: vx, ry: vy, tx, ty, time: this.time });
      const dmg = this.armorCut(r, RICH.relayDamage);
      this.emit({ type: 'hurt', uid: u.uid, target: r.uid, dmg, time: this.time, guard: this.guardOf(r)?.uid });
      this.damage(u, r, dmg);
      if (this.result || !u.alive) return;
    } else {
      const amount = r.alive && r.team === u.team && canBeHealed(r) ? this.heal(r, RICH.relayHeal) : 0;
      u.stats.healDone += amount;
      this.emit({ type: 'relay', uid: u.uid, target: r.uid, fx, fy, rx: vx, ry: vy, tx, ty, heal: amount, time: this.time });
    }
    if (hasTech(u, 'hail')) {
      const seen = new Set<number>();
      const cells = [...hailCells(fx, fy, vx, vy), ...hailCells(vx, vy, tx, ty)].filter(([x, y]) => {
        const k = y * BOARD_SIZE + x;
        if (seen.has(k) || (x === vx && y === vy)) return false;
        seen.add(k);
        return true;
      });
      this.sweep(u, 'hail', cells, RICH.hailDamage);
      if (this.result || !u.alive) return;
    }
    this.landOn(u);
    if (this.result || !u.alive) return;
    this.tryPromote(u);
  }

  /** 【跳弾】(hx,hy) から桂馬跳びの位置にいる敵からランダムに1体へ、本体の一部のダメージ */
  private ricochet(u: Unit, t: Unit, hx: number, hy: number, raw: number) {
    const cells = KNIGHT_JUMPS.map(([dx, dy]) => [hx + dx, hy + dy] as [number, number]).filter(([x, y]) => inBounds(x, y));
    const foes = cells.map(([x, y]) => this.at(x, y)).filter((e): e is Unit => !!e && e !== t && e.team !== u.team && isTargetable(e));
    if (!foes.length) {
      // 外れても、跳弾が起きたことが分かるように軌道だけ描く
      const empty = cells.filter(([x, y]) => !this.at(x, y));
      const free = empty.length ? empty : cells.filter(([x, y]) => !(x === u.x && y === u.y));
      if (!free.length) return;
      const [x, y] = this.rng.pick(free);
      this.emit({ type: 'ricochet', uid: u.uid, fx: hx, fy: hy, tx: x, ty: y, time: this.time });
      return;
    }
    const e = this.rng.pick(foes);
    let dmg = Math.max(1, Math.round(raw * RICH.ricochetRatio));
    const before = dmg;
    dmg = this.armorCut(e, dmg);
    this.emit({
      type: 'ricochet', uid: u.uid, fx: hx, fy: hy, tx: e.x, ty: e.y, target: e.uid, dmg,
      armored: dmg !== before || undefined, guard: this.guardOf(e)?.uid, time: this.time,
    });
    this.damage(u, e, dmg);
  }

  /** 【氷雨】【鎌鼬】cells にいる敵全てに base 前後のダメージ */
  private sweep(u: Unit, tech: 'hail' | 'gale', cells: [number, number][], base: number) {
    if (!cells.length) return;
    this.emit({ type: 'sweep', uid: u.uid, tech, cells, time: this.time });
    const foes = cells.map(([x, y]) => this.at(x, y)).filter((e): e is Unit => !!e && e.team !== u.team && isTargetable(e));
    for (const e of foes) {
      if (this.result) return;
      if (!isTargetable(e) || e.team === u.team) continue;
      let dmg = Math.max(1, Math.round(base * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
      dmg = this.armorCut(e, dmg);
      this.emit({ type: 'hurt', uid: u.uid, target: e.uid, dmg, time: this.time, guard: this.guardOf(e)?.uid });
      this.damage(u, e, dmg);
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
      // 残火のマスには水脈ができない
      if (!o || o.team !== u.team || this.overlaid(x, y)) continue;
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

  /** 駒が移動・突進・押し出しでマスに入った：水脈・暗闇・聖域 */
  private landOn(u: Unit) {
    this.stepOnVein(u);
    if (this.result || this.rule !== 'rich') return;
    this.stepOnEmber(u);
    if (this.result) return;
    this.stepOnFlower(u);
    if (this.result) return;
    this.stepInDark(u);
    if (this.result) return;
    this.stepInSanctuary(u);
  }

  // ---------------- 黒・白のキング ----------------

  /** 【夜の足音】今が夜なら、team の駒を傷つける暗闇の持ち主（相手の王駒） */
  nightOwner(team: Team, t = this.time): Unit | null {
    if (this.rule !== 'rich' || dayPhase(t).phase !== 'night') return null;
    return this.kings(team === 0 ? 1 : 0).find((k) => royalTrait(k).nocturne) ?? null;
  }

  /** 【夜の足音】暗闇の持ち主 owner にとって、まだ暗闇になるマス（夜かどうかは問わない） */
  darkCells(owner: Team): number[] {
    const spent = this.darkSpent[owner];
    // 残火のマスは暗闇にならない
    // 残火のマス・「星喰い」で消えたマスは暗闇にならない
    return [...this.fallCells].filter((i) => {
      const x = i % BOARD_SIZE, y = Math.floor(i / BOARD_SIZE);
      return !spent.has(i) && inBounds(x, y) && !this.overlaid(x, y);
    });
  }

  /** 【夜の足音】暗闇のダメージ（倒れた駒の総数に比例） */
  darknessDamage(): number {
    return Math.max(1, Math.round(this.fallCount * RICH.darknessPerFall));
  }

  /** 【朝の眼差し】今が朝なら、team の駒を回復する聖域の持ち主（自軍の王駒） */
  morningOwner(team: Team, t = this.time): Unit | null {
    if (this.rule !== 'rich' || dayPhase(t).phase !== 'morning') return null;
    return this.kings(team).find((k) => royalTrait(k).halo) ?? null;
  }

  /** 【朝の眼差し】team にとって (x,y) がまだ聖域になるマスか（朝かどうかは問わない） */
  sanctuaryAt(team: Team, x: number, y: number): boolean {
    return isEdgeCell(x, y) && !this.sanctSpent[team].has(y * BOARD_SIZE + x) && !this.overlaid(x, y);
  }

  /** 【朝の眼差し】u が今の朝のうちに、まだ聖域で回復していないか */
  sanctuaryFresh(u: Unit): boolean {
    return this.sanctUsed.get(u.uid) !== dayPhase(this.time).index;
  }

  /** 【夜の足音】駒が倒れたマスを記録する */
  private recordFall(x: number, y: number) {
    this.fallCells.add(y * BOARD_SIZE + x);
    this.fallCount++;
  }

  /** 【夜の足音】夜に暗闇へ入った敵がダメージを受ける */
  private stepInDark(u: Unit) {
    if (!u.alive || !isTargetable(u)) return;
    const k = this.nightOwner(u.team);
    if (!k) return;
    const i = u.y * BOARD_SIZE + u.x;
    if (!this.fallCells.has(i) || this.darkSpent[k.team].has(i) || this.overlaid(u.x, u.y)) return;
    this.darkSpent[k.team].add(i);
    const raw = this.darknessDamage();
    const dmg = this.armorCut(u, raw);
    this.emit({ type: 'darkness', uid: k.uid, target: u.uid, x: u.x, y: u.y, dmg, time: this.time, armored: dmg !== raw || undefined, guard: this.guardOf(u)?.uid });
    this.damage(k, u, dmg);
  }

  /** 【朝の眼差し】朝に聖域へ入った（HPが減っている）味方が回復する */
  private stepInSanctuary(u: Unit) {
    if (!u.alive || !isCounted(u) || u.hp >= u.maxHp) return;
    const k = this.morningOwner(u.team);
    if (!k || !this.sanctuaryAt(u.team, u.x, u.y) || !this.sanctuaryFresh(u)) return;
    const amount = this.heal(u, u.maxHp * RICH.sanctuaryHeal);
    if (amount <= 0) return;
    this.sanctSpent[u.team].add(u.y * BOARD_SIZE + u.x);
    this.sanctUsed.set(u.uid, dayPhase(this.time).index);
    k.stats.healDone += amount;
    this.emit({ type: 'sanctuary', uid: k.uid, target: u.uid, x: u.x, y: u.y, amount, time: this.time });
  }

  /** 【陽光】u に陽光を届ける味方（8方向の線上にいる白のキング。いなければ null） */
  sunFor(u: Unit): Unit | null {
    if (this.rule !== 'rich') return null;
    return this.units.find((s) => s !== u && s.sunshine && s.team === u.team && isCounted(s) && onSunLine(s.x, s.y, u.x, u.y)) ?? null;
  }

  /** 【陽光】secs 秒待機した u が回復し、持ち主も少し回復する */
  private bask(u: Unit, secs: number) {
    if (!isCounted(u) || u.hp >= u.maxHp) return;
    const s = this.sunFor(u);
    if (!s) return;
    const amount = this.heal(u, u.maxHp * RICH.sunshineRate * secs);
    if (amount <= 0) return;
    s.stats.healDone += amount;
    const bank = s.sunshine!;
    bank.bank += amount * RICH.sunshineShare;
    const whole = Math.floor(bank.bank);
    bank.bank -= whole;
    const self = whole > 0 ? this.heal(s, whole) : 0;
    this.emit({ type: 'sunshine', uid: s.uid, target: u.uid, amount, self, time: this.time });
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
    this.emit({ type: 'veinBurst', id: v.id, uid: v.src.uid, target: u.uid, dmg, time: this.time, guard: this.guardOf(u)?.uid });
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
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = f.x + dx, y = f.y + dy;
        if (!inBounds(x, y)) continue;
        const a = this.at(x, y);
        if (!a || a.team !== f.team || !isCounted(a) || a.hp >= a.maxHp) continue;
        const amount = this.heal(a, RICH.fruitHeal);
        (f.summoner ?? f).stats.healDone += amount;
        if (amount > 0) this.emit({ type: 'mend', uid: f.uid, target: a.uid, amount, time: this.time });
      }
      f.fruit.next += RICH.fruitInterval;
      if (--f.fruit.left <= 0) {
        f.alive = false;
        f.diedAt = this.time;
        this.vacate(f);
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

  /** 最大HPを変える。ratio＝残り割合を保つ／add＝増えた分だけHPも増やす */
  private setMaxHp(u: Unit, max: number, mode: 'ratio' | 'add') {
    if (mode === 'ratio') u.hp = Math.max(1, Math.round(max * (u.hp / u.maxHp)));
    else u.hp = Math.max(1, u.hp + max - u.maxHp);
    u.maxHp = max;
  }

  /** HPを回復する。実際の回復量を返す */
  private heal(u: Unit, amount: number): number {
    const a = Math.max(0, Math.min(Math.round(amount), u.maxHp - u.hp));
    u.hp += a;
    return a;
  }

  /** 【献身】t の代わりにダメージを受ける銀将（いなければ null） */
  guardOf(t: Unit): Unit | null {
    const g = t.guardedBy;
    return g && g.alive && g.team === t.team && isTargetable(g) ? g : null;
  }

  /** 【献身】の契約を解く（どちらかが倒れた・寝返った・爆発待ちや聖骸になった） */
  private unlink(u: Unit) {
    if (u.guarding) {
      u.guarding.guardedBy = undefined;
      u.guarding = undefined;
    }
    if (u.guardedBy) {
      u.guardedBy.guarding = undefined;
      u.guardedBy = undefined;
    }
  }

  /**
   * src が t に dmg を与える（撃破・王位覚醒・終局の判定まで）。
   * t が【献身】で守られていれば、代わりに銀将が受ける（銀将のHPを超えた分は消える）。
   */
  private damage(src: Unit, t: Unit, dmg: number) {
    const g = this.guardOf(t);
    if (g) {
      g.stats.prevented += Math.min(dmg, Math.max(0, g.hp));
      t = g;
    }
    const dealt = Math.min(dmg, Math.max(0, t.hp));
    t.hp -= dmg;
    src.stats.damageDealt += dealt;
    t.stats.damageTaken += dealt;
    this.teamDamage[t.team] += dealt;
    if ((src.x - t.x) * forwardSign(t.team) <= 0) t.stats.flankDamageTaken += dealt;
    if (t.hp <= 0) this.kill(t, src);
  }

  /** t が倒れる。王位覚醒で倒れなかったり【調略】で寝返ったりすることもある */
  private kill(t: Unit, by: Unit) {
    t.hp = 0;
    const fx = t.x, fy = t.y;
    // 王駒が倒れたときに発動する王位覚醒（倒れたことには変わりないので、倒れたマスは記録する）
    if (t.isKing && !t.awakenUsed && this.awakens(t)) {
      const aw = awakeningOf(this.rule, t.stats.originalKind);
      if (aw?.trigger === 'death' && this.deathAwakening(t, aw, by)) {
        this.recordFall(fx, fy);
        // 【インナー・ボム】などで王位が移り、王駒以外が残っていなければ終局
        if (this.onlyKingLeft(t.team)) this.finish(t.team === 0 ? 1 : 0, `チェックメイト：${t.team === 0 ? '左' : '右'}チームが王駒のみ`);
        return;
      }
    }
    // 味方を巻き込んだ場合（【無縫の稲妻】）は撃破数に数えない
    if (by.team !== t.team) by.stats.kills++;
    const team = t.team;
    const foe: Team = team === 0 ? 1 : 0;
    this.unlink(t);
    const master = this.detachWiles(t);
    // 【調略】倒した敵を寝返らせる
    if (this.headhunt(by, t)) {
      if (this.onlyKingLeft(team)) this.finish(foe, `チェックメイト：${team === 0 ? '左' : '右'}チームが王駒のみ`);
      else this.cogLoss(t, master, by);
      return;
    }
    t.alive = false;
    t.diedAt = this.time;
    this.vacate(t);
    // 【フルオート・タレット】壊されたタレットの持ち主は、少し後に再設置できる
    if (t.kind === 'TR' && t.summoner) t.summoner.turretReadyAt = this.time + RICH.turretCooldown;
    this.recordFall(fx, fy);
    this.emit({ type: 'death', uid: t.uid, by: by.uid, time: this.time });
    // 王駒が倒れて、生き残っている王駒がいなければ終局（二人王冠ルールでは、もう1体が残っていれば続く）
    if (t.isKing && !this.kings(team).length) {
      this.finish(foe, `チェックメイト：王駒（${defOf(t).name}）撃破`);
      return;
    }
    if (this.onlyKingLeft(team)) {
      this.finish(foe, `チェックメイト：${team === 0 ? '左' : '右'}チームが王駒のみ`);
      return;
    }
    this.cogLoss(t, master, by);
    if (this.learnedOnly) this.afterDeath(t, by);
  }

  /** ストーリーモードのアビリティ：倒れたあとの処理（人畜無害・捧げたがり） */
  private afterDeath(t: Unit, by: Unit) {
    // 捧げたがり：味方が敵を倒すたびに、祭壇の数に応じて味方全員が回復
    if (by.team !== t.team) {
      const altars = this.fields(by.team, 'altar');
      if (altars > 0) {
        for (const a of this.units) {
          if (a.team !== by.team || !isCounted(a) || a.hp >= a.maxHp) continue;
          const amount = this.heal(a, RICH.altarHeal * altars);
          if (amount > 0) this.emit({ type: 'heal', uid: a.uid, amount, time: this.time });
        }
      }
    }
    // 人畜無害：倒した敵に僅かにダメージ
    const r = t.mods?.retaliate;
    if (r && by.team !== t.team && isTargetable(by)) {
      const dmg = this.armorCut(by, r);
      this.emit({ type: 'hurt', uid: t.uid, target: by.uid, dmg, time: this.time, guard: this.guardOf(by)?.uid });
      this.damage(t, by, dmg);
    }
  }

  // ---------------- 狩り専門（物見櫓） ----------------

  /** 物見櫓が盤上にあるか（無ければ列の出入りを記録しない） */
  private get towersUp(): boolean {
    return this.learnedOnly && this.units.some((u) => u.alive && u.kind === 'CV' && u.fieldType === 'tower');
  }

  /** 行動の後：別の列に入った敵が、物見櫓と同じ列なら少しダメージ（同じ列に複数あっても増えない。地下室増築の櫓があればその倍率） */
  private watchTowers() {
    for (const e of this.units) {
      if (!e.enteredColumn) continue;
      e.enteredColumn = false;
      if (this.result || !isTargetable(e)) continue;
      const towers = this.units.filter((w) => w.alive && w.kind === 'CV' && w.fieldType === 'tower' && w.team !== e.team && w.x === e.x);
      if (!towers.length) continue;
      const w = towers.reduce((a, b) => ((b.fieldPower ?? 1) > (a.fieldPower ?? 1) ? b : a));
      const dmg = this.armorCut(e, Math.max(1, Math.round(RICH.towerDamage * (w.fieldPower ?? 1))));
      this.emit({ type: 'hurt', uid: w.uid, target: e.uid, dmg, time: this.time, guard: this.guardOf(e)?.uid });
      this.damage(w, e, dmg);
    }
  }

  // ---------------- 【手管】【人形教典】 ----------------

  /** 【手管】u（主人）の歯車を n 体まで新しく選ぶ。選んだ駒を返す */
  private addCogs(u: Unit, n: number): Unit[] {
    if (n <= 0) return [];
    const cands = this.units.filter((a) => a !== u && a.team === u.team && isCounted(a) && !a.master && !PIECES[a.kind].immobile);
    this.rng.shuffle(cands);
    const picked = cands.slice(0, n);
    for (const c of picked) c.master = u;
    u.cogs = [...(u.cogs ?? []), ...picked];
    if (picked.length) this.emit({ type: 'cogs', uid: u.uid, cogs: picked.map((c) => c.uid), time: this.time });
    return picked;
  }

  /** u が盤面から離れる（倒れる・寝返る・爆発待ちや聖骸になる）ときに【手管】の関係を解く。歯車だったなら主人を返す */
  private detachWiles(u: Unit): Unit | null {
    if (u.cogs) {
      for (const c of u.cogs) if (c.master === u) c.master = undefined;
      u.cogs = undefined;
      u.dolled = false;
    }
    const m = u.master ?? null;
    u.master = undefined;
    return m && m.alive && m.team === u.team ? m : null;
  }

  /** 【手管】歯車 c を失った主人がダメージを受ける（by は原因を作った駒） */
  private cogLoss(c: Unit, master: Unit | null, by: Unit) {
    if (!master || !master.alive || this.result) return;
    const dmg = Math.max(1, Math.round(master.maxHp * RICH.cogLossDamage));
    this.emit({ type: 'cogLost', uid: c.uid, master: master.uid, time: this.time });
    this.emit({ type: 'hurt', uid: c.uid, target: master.uid, dmg, time: this.time, guard: this.guardOf(master)?.uid });
    this.damage(by, master, dmg);
  }

  /** 成り条件を無視して成りを発動させる（【人形教典】） */
  private forcePromote(u: Unit) {
    if (!u.promoKind || !u.alive || u.bombAt !== undefined) return;
    const p = unitPromotion(this.rule, u);
    if (!p) return;
    switch (p.trigger) {
      case 'ready':
        this.activateReady(u);
        return;
      case 'adjacent': {
        const t = devotionTarget(this.rule, u, this.units);
        if (t) this.contract(u, t, p);
        return;
      }
      case 'kills':
        // 【調略】撃破数の条件を外し、次に倒した敵で発動する
        u.promoForced = true;
        this.emit({ type: 'ability', uid: u.uid, name: p.name, royal: false, text: '次に倒した敵を寝返らせられるようになった', time: this.time });
        return;
      default:
        this.tryPromote(u, true);
    }
  }

  /** 【人形教典】歯車を補充し、全ての歯車の成りを発動させ、回復し続けるようにする */
  private dolledDivine(u: Unit, name: string) {
    const p = unitPromotion(this.rule, u);
    if (p?.id === 'wiles') {
      u.promoKind = null;
      u.stats.promotedAt ??= this.time;
    }
    this.addCogs(u, RICH.dolledCogs - liveCogs(u));
    u.dolled = true;
    const cogs = (u.cogs ?? []).filter((c) => c.alive && c.master === u);
    this.announce(u, name, `${cogs.length} 体の歯車を従えた`);
    for (const c of cogs) this.forcePromote(c);
  }

  // ---------------- 【無縫の稲妻】 ----------------

  /** 盤面の中央側の向きを選んで溜め始める */
  private unleash(u: Unit, name: string) {
    const dir = aimLightning(this, u, u.x, u.y, undefined, this.rng);
    const fireAt = this.time + RICH.unleashDelay;
    u.channel = { dir, fireAt, freeUntil: this.time + RICH.unleashFree };
    this.announce(u, name, `稲妻を溜め始めた（${RICH.unleashFree}秒間は動ける）`);
    this.emit({ type: 'charge', uid: u.uid, dir, fireAt, time: this.time });
  }

  /** 溜め終えた稲妻を放つ：範囲内の全ての駒（敵味方を問わない）にダメージ */
  private fireLightning(u: Unit) {
    const { dir } = u.channel!;
    u.channel = undefined;
    u.awakenReadyAt = this.time + RICH.comebackRearm;
    const cells = lightningCells(u.x, u.y, dir, RICH.unleashWidth);
    this.emit({ type: 'lightning', uid: u.uid, dir, cells, time: this.time });
    u.cd = RICH.unleashStiff;
    u.cdTotal = u.cd;
    const ox = u.x, oy = u.y;
    const victims = cells.map(([x, y]) => this.at(x, y)).filter((e): e is Unit => !!e && e !== u && isTargetable(e));
    const power = new Map(victims.map((e) => [e, lightningDamageAt(ox, oy, dir, e.x, e.y)]));
    for (const e of victims) {
      if (this.result) return;
      if (!isTargetable(e)) continue;
      const dmg = this.armorCut(e, power.get(e)!);
      this.emit({ type: 'hurt', uid: u.uid, target: e.uid, dmg, time: this.time, guard: this.guardOf(e)?.uid });
      this.damage(u, e, dmg);
    }
  }

  /** 【調略】by が倒した t を寝返らせる（発動したら true） */
  private headhunt(by: Unit, t: Unit): boolean {
    if (this.rule !== 'rich' || !by.promoKind || !by.alive || by.bombAt !== undefined) return false;
    const p = unitPromotion(this.rule, by);
    if (p?.trigger !== 'kills' || (by.stats.kills < RICH.headhuntKills && !by.promoForced)) return false;
    if (t.isKing || DEATH_ABILITY_KINDS.includes(t.stats.originalKind) || t.kind === 'TR') return false;
    by.promoKind = null;
    by.stats.promotedAt = this.time;
    t.team = by.team;
    t.hp = Math.max(1, Math.round(t.maxHp * RICH.headhuntHp));
    t.armor = undefined;
    // 鳴き・月の強化は一時的なものなので引き継がない（翻は基本値に戻る。持ち数は引き継ぐ）
    t.naki = undefined;
    t.bloomUntil = undefined;
    t.cd = defOf(t).interval;
    t.cdTotal = t.cd;
    this.emit({ type: 'ability', uid: by.uid, name: p.name, royal: false, text: `${PIECES[t.kind].name} を寝返らせた`, time: this.time });
    this.emit({ type: 'convert', uid: t.uid, by: by.uid, time: this.time });
    return true;
  }

  // ---------------- 成り ----------------

  /** 成りの条件を満たしていれば発動する（force なら条件を無視する：【人形教典】） */
  private tryPromote(u: Unit, force = false) {
    if (!u.promoKind || !u.alive || u.bombAt !== undefined) return;
    const p = unitPromotion(this.rule, u);
    if (!p) return;
    if (!force && p.trigger === 'lastColumn' && !inPromotionZone(p, u.team, u.x)) return;
    if (!force && p.trigger === 'actions' && (u.deeds ?? 0) < (p.need ?? RICH.exploitActions)) return;
    if (!force && p.trigger === 'rulumFull' && (!rulumMax(u) || (u.rulum ?? 0) < (p.need ?? RICH.oracleRulum))) return;
    if (p.trigger === 'ready' || p.trigger === 'adjacent' || p.trigger === 'kills') return;
    switch (p.id) {
      case 'mastery':
      case 'dragonize':
        this.transformBy(u, p.to![0], p.name);
        break;
      case 'standard':
      case 'promotion': {
        const from = u.kind;
        const to = this.pickLottery(u, PIECES[u.promoKind].promoteTo!);
        u.promoKind = null;
        this.changeKind(u, to);
        // 金の炎：攻撃の代わりに回復を選べるようになる
        if (flameOf(u)?.gold) u.canMend = true;
        if (u.mods?.onPromote && this.rule === 'rich') this.promoteLearn(u, p.name);
        u.stats.promotedAt = this.time;
        this.emit({ type: 'promote', uid: u.uid, from, to, time: this.time, name: this.rule === 'rich' ? p.name : undefined });
        break;
      }
      case 'longing':
        this.longing(u);
        break;
      case 'exploit':
      case 'explore': {
        u.promoKind = null;
        u.technique = p.technique;
        u.stats.promotedAt = this.time;
        this.emit({ type: 'ability', uid: u.uid, name: p.name, royal: false, text: `${TECHNIQUE_NAME[p.technique!]}を得た`, time: this.time });
        break;
      }
      case 'oracle': {
        u.promoKind = null;
        u.stats.promotedAt = this.time;
        this.learnSpell(u, p.spell!);
        let text = `法術「${SPELLS[p.spell!].name}」を修得した`;
        // 王位覚醒（寵愛）を発動済みなら、大技もあわせて修得する
        const aw = u.isKing && u.awakenUsed ? awakeningOf(this.rule, u.stats.originalKind) : null;
        if (aw?.bigSpell && this.learnSpell(u, aw.bigSpell)) text += `。あわせて「${SPELLS[aw.bigSpell].name}」も修得した`;
        this.emit({ type: 'ability', uid: u.uid, name: p.name, royal: false, text, time: this.time });
        break;
      }
      case 'cultivate': {
        // 自身と王駒しか残っていないときに開拓すると王駒のみになるので、発動しない
        if (!this.units.some((a) => a !== u && a.team === u.team && isCounted(a) && !a.isKing)) return;
        const from = u.kind;
        u.promoKind = null;
        u.kind = 'CV';
        // 捧げたがり・狩り専門：開拓地の代わりに祭壇・物見櫓になる／地下室増築：効果が増える
        const f = u.mods?.field;
        if (f?.type) u.fieldType = f.type;
        if (f?.power) u.fieldPower = f.power;
        u.skin = f?.type === 'altar' ? { image: 'chaturanga_Padati-Chan_Altar', label: false, name: '祭壇' }
          : f?.type === 'tower' ? { image: 'chaturanga_Padati-Chan_Watchtower', label: false, name: '物見櫓' }
          : { image: 'chaturanga_Padati-Chan_Cultivate', label: false };
        u.stats.promotedAt = this.time;
        this.emit({ type: 'promote', uid: u.uid, from, to: 'CV', time: this.time, name: p.name });
        if (f?.type || f?.power) {
          const what = f.type === 'altar' ? '祭壇' : f.type === 'tower' ? '物見櫓' : '開拓地';
          this.emit({ type: 'ability', uid: u.uid, name: p.name, royal: false, text: `${what}になった${f.power ? `（地下室増築：効果 ${f.power} 倍）` : ''}`, time: this.time });
        }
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

  /** 駒の最大HP（王位補正・ストーリーモードの強化込み） */
  private maxHpFor(u: Unit, kind: PieceId): number {
    const hp = maxHpOf(kind, u.isKing, !!u.rich);
    if (!u.mods) return hp;
    // 変身系の耐久上昇は、変身先の駒種のときだけ（駒種が変わるときにHPの残り割合を引き継いで総量が増える）
    const m = u.mods.morph?.hp;
    const add = (u.mods.hp ?? 0) + (m && m.on.includes(kind) ? m.amount : 0);
    return add ? Math.round(hp * (1 + add)) : hp;
  }

  /** 王位覚醒が働くか（ストーリーモードでは修得した駒だけ） */
  private awakens(u: Unit): boolean {
    return !this.learnedOnly || !!u.mods?.awaken;
  }

  /** 駒種を変える（HPの残り割合は引き継ぐ） */
  private changeKind(u: Unit, to: PieceId) {
    u.kind = to;
    this.setMaxHp(u, this.maxHpFor(u, to), 'ratio');
    this.initCount(u);
    // 麻雀の駒でなくなったら鳴きの効果は消える（赤牌に成っても鳴きの効果は残る）
    if (!canNaki(u)) u.naki = undefined;
    // 月を持たない駒になったら月の強化は消える。移動の向きの制限は、制限のある駒種の間だけ
    if (monthOf(u) === undefined) u.bloomUntil = undefined;
    if (!PIECES[to].avoidRecent) u.recentDirs = undefined;
  }

  /** 麻雀の鳴き：同じ行・列の同じ色の駒を数えて、一定時間の翻の増減を決める（前の結果は上書き） */
  private naki(u: Unit) {
    const r = nakiResult(this, u);
    u.stats.nakis = (u.stats.nakis ?? 0) + 1;
    if (!r) return;
    const prev = hanOf(u, this.time) ?? 1;
    u.naki = r.delta ? { delta: r.delta, until: this.time + NAKI.duration } : undefined;
    const han = hanOf(u, this.time) ?? 1;
    this.emit({ type: 'naki', uid: u.uid, han, prev, n: r.n, color: r.color, line: r.line, cells: r.cells, time: this.time });
  }

  /** 【献身】対象の隣に着いた銀将が契約する */
  private checkDevotion() {
    for (const u of this.units) {
      if (!u.promoKind || !isCounted(u) || u.guarding) continue;
      const p = unitPromotion(this.rule, u);
      if (p?.trigger !== 'adjacent') continue;
      const t = devotionTarget(this.rule, u, this.units);
      if (!t || cheb(u.x, u.y, t.x, t.y) > 1) continue;
      this.contract(u, t, p);
    }
  }

  /** 【献身】u が t と契約する */
  private contract(u: Unit, t: Unit, p: PromotionInfo) {
    u.guarding = t;
    t.guardedBy = u;
    this.setMaxHp(u, u.maxHp + RICH.devotionBonus, 'add');
    u.promoKind = null;
    u.stats.promotedAt = this.time;
    this.emit({ type: 'ability', uid: u.uid, name: p.name, royal: false, text: `${PIECES[t.kind].name} と契約した`, time: this.time });
    this.emit({ type: 'bond', uid: u.uid, target: t.uid, time: this.time });
  }

  /** 【憧れ】ランダムな駒種になり、HPを回復する */
  private longing(u: Unit) {
    const from = u.kind;
    // 勲章があれば、その中から同じ確率で選ぶ（ストーリーモード）
    const medals = u.mods?.medals?.length ? u.mods.medals : null;
    const to = medals ? this.rng.pick(medals) : this.pickLottery(u, this.longingPool, this.allyWeights(u));
    this.changeKind(u, to);
    // 王位を持っている歩兵は、なった先の駒の成りも使える（ストーリーモードでは、その駒種の栄誉があれば王位が無くても）
    u.promoKind = (u.isKing || !!u.mods?.honors?.includes(to)) && promotionOf(this.rule, to) ? to : null;
    this.heal(u, u.maxHp * (u.mods?.longingHeal ?? RICH.longingHeal));
    u.skin = { image: `shogi_Hohei-Chan_Longing(${longingLook(to)})`, label: true };
    u.stats.promotedAt = this.time;
    this.emit({ type: 'promote', uid: u.uid, from, to, time: this.time, name: '憧れ' });
    this.activateReady(u);
  }

  /** 【昇格】専用（ストーリーモード）：昇格の発動時に技・法術を修得する */
  private promoteLearn(u: Unit, name: string) {
    const o = u.mods!.onPromote!;
    const techs = (o.techniques ?? []).filter((t) => !hasTech(u, t));
    if (techs.length) u.techniques = [...(u.techniques ?? []), ...techs];
    const spells = (o.spells ?? []).filter((s) => this.learnSpell(u, s));
    const parts = [...techs.map((t) => TECHNIQUE_NAME[t]), ...spells.map((s) => `法術「${SPELLS[s].name}」`)];
    if (parts.length) this.emit({ type: 'ability', uid: u.uid, name, royal: false, text: `${parts.join('・')}を修得した`, time: this.time });
  }

  /** 抽選優先／味方：味方にいる駒種（今の駒種）の倍率。同じ駒種が複数いれば重なる */
  private allyWeights(u: Unit): Partial<Record<PieceId, number>> | undefined {
    const per = u.mods?.allyLottery;
    if (!per) return undefined;
    const out: Partial<Record<PieceId, number>> = {};
    for (const a of this.units) if (a !== u && a.team === u.team && isCounted(a)) out[a.kind] = (out[a.kind] ?? 1) + per;
    return out;
  }

  /** 成り先の抽選（優先抽選の倍率があれば重み付き。無ければ同じ確率） */
  private pickLottery(u: Unit, pool: readonly PieceId[], extra?: Partial<Record<PieceId, number>>): PieceId {
    const w = u.mods?.lotteryWeights;
    if (!w && !extra) return this.rng.pick(pool);
    const ws = pool.map((k) => (w?.[k] ?? 1) * (extra?.[k] ?? 1));
    let r = this.rng.next() * ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < pool.length; i++) if ((r -= ws[i]) < 0) return pool[i];
    return pool[pool.length - 1];
  }

  /** 使えるようになったらすぐ発動する成り（【灯篭】） */
  private activateReady(u: Unit) {
    if (this.rule !== 'rich' || !u.promoKind) return;
    const p = unitPromotion(this.rule, u);
    if (p?.trigger !== 'ready') return;
    u.promoKind = null;
    u.stats.promotedAt ??= this.time;
    let text = '';
    switch (p.id) {
      case 'lamplight':
        u.canMend = true;
        text = '回復できるようになった';
        break;
      case 'wiles': {
        const cogs = this.addCogs(u, RICH.wilesCogs);
        text = cogs.length ? `${cogs.map((c) => PIECES[c.kind].name).join('・')} を歯車にした` : '歯車にできる味方がいなかった';
        break;
      }
      case 'chatty':
        u.chatty = true;
        text = '隣の味方の数で強さが変わるようになった';
        break;
      case 'lunarlight':
        u.lunar = true;
        text = '劣勢なほど強く、優勢なほど弱くなった';
        break;
      case 'sunshine':
        u.sunshine = { bank: 0 };
        text = '8方向の線上の味方が待機で回復できるようになった';
        break;
      case 'revelation': {
        this.learnSpell(u, p.spell!);
        text = `法術「${SPELLS[p.spell!].name}」を修得した`;
        // 王位覚醒（【棘の加護】）を発動済みなら、大技もあわせて修得する
        const aw = u.isKing && u.awakenUsed ? awakeningOf(this.rule, u.stats.originalKind) : null;
        if (aw?.bigSpell && this.learnSpell(u, aw.bigSpell)) text += `。あわせて「${SPELLS[aw.bigSpell].name}」も修得した`;
        break;
      }
    }
    this.emit({ type: 'ability', uid: u.uid, name: p.name, royal: false, text, time: this.time });
  }

  // ---------------- 王位覚醒 ----------------

  private announce(u: Unit, name: string, text: string) {
    this.emit({ type: 'ability', uid: u.uid, name, royal: true, text, time: this.time });
  }

  /** 条件を監視する王位覚醒（駒の数・与ダメージ） */
  private checkAwakenings() {
    let population = -1;
    for (const u of this.units) {
      if (!u.isKing || !isCounted(u) || !this.awakens(u)) continue;
      const aw = awakeningOf(this.rule, u.stats.originalKind);
      if (!aw) continue;
      // 【鬼神の一撃】【無縫の稲妻】は間隔をあけて2回まで
      if (u.awakenUsed) {
        if (aw.trigger !== 'outnumbered' || (u.awakenUses ?? 1) >= RICH.comebackUses) continue;
        if (u.awakenReadyAt === undefined || this.time < u.awakenReadyAt || u.channel) continue;
      }
      if (aw.trigger === 'population') {
        if (population < 0) population = this.units.filter(isCounted).length;
        if (population > RICH.wingdomPopulation) continue;
        u.awakenUsed = true;
        const n = this.summonWings(u);
        this.announce(u, aw.name, `羽の民を ${n} 体召喚した`);
      } else if (aw.trigger === 'outnumbered') {
        let diff = 0;
        for (const a of this.units) if (isCounted(a)) diff += a.team === u.team ? -1 : 1;
        if (diff < (aw.id === 'unleash' ? RICH.unleashDeficit : RICH.onslaughtDeficit)) continue;
        u.awakenUsed = true;
        u.awakenUses = (u.awakenUses ?? 0) + 1;
        // 次に使えるのは、放った（切り裂いた）ときに決まる
        u.awakenReadyAt = undefined;
        if (aw.id === 'unleash') {
          this.unleash(u, aw.name);
          continue;
        }
        const lines = aimOnslaught(this, u, u.x, u.y, this.rng);
        const at = this.time + RICH.onslaughtDelay;
        // 線上にいた敵は竦み、斬撃まで動けない
        const held: Unit[] = [];
        for (const line of lines) for (const [x, y] of line) {
          const e = this.at(x, y);
          if (e && e.team !== u.team && isTargetable(e) && !held.includes(e)) held.push(e);
        }
        this.onslaughts.push({ src: u, lines, at, held });
        this.announce(u, aw.name, `2本の線を見定めた（${RICH.onslaughtDelay}秒後に切り裂く）`);
        this.emit({ type: 'onslaughtCharge', uid: u.uid, lines, held: held.map((e) => e.uid), fireAt: at, time: this.time });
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
        for (const a of team) {
          const amount = this.heal(a, a.maxHp * RICH.glowHeal);
          u.stats.healDone += amount;
          if (amount > 0) this.emit({ type: 'mend', uid: u.uid, target: a.uid, amount, time: this.time });
        }
        this.announce(u, aw.name, '味方全員を回復した');
      }
    }
  }

  /** 王位を得たとき（試合開始時を含む）に発動する王位覚醒 */
  private onCrowned(u: Unit) {
    if (u.awakenUsed || !u.isKing || !this.awakens(u)) return;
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
      const p = unitPromotion(this.rule, u);
      if (p?.id === 'mastery') this.transformBy(u, p.to![0], p.name);
      return;
    }
    if (aw.id === 'dolled') {
      u.awakenUsed = true;
      this.dolledDivine(u, aw.name);
      return;
    }
    const TRAITS: Partial<Record<string, [keyof NonNullable<Unit['royal']>, string]>> = {
      turret: ['turret', 'タレットを設置できるようになった'],
      bullfight: ['bullfight', '盤の端へ突き当たると崩落を起こすようになった'],
      masquerade: ['snap', 'ずれた位置の敵にも突進攻撃できるようになった'],
      polarStar: ['relay', '駒を中継点にして跳躍できるようになった'],
      delivery: ['delivery', '味方に配達できるようになった'],
      crossKnock: ['gust', '移動の始点で風影を起こすようになった'],
    };
    const tr = TRAITS[aw.id];
    if (tr) {
      u.awakenUsed = true;
      u.royal = { ...u.royal, [tr[0]]: true };
      this.announce(u, aw.name, tr[1]);
      return;
    }
    if (aw.id === 'nocturne' || aw.id === 'halo') {
      u.awakenUsed = true;
      u.royal = { ...u.royal, ...(aw.id === 'nocturne' ? { nocturne: true } : { halo: true }) };
      this.announce(u, aw.name, aw.id === 'nocturne' ? '盤上に夜が訪れるようになった' : '盤上に朝が訪れるようになった');
      return;
    }
    if (aw.becomes) {
      // 【牙の寵愛】【爪の寵愛】【釘の寵愛】特殊な駒になる（【神託】はそのまま使える）
      u.awakenUsed = true;
      const from = u.kind;
      this.changeKind(u, aw.becomes);
      u.skin = { image: SAGE_SKIN[aw.becomes]!, label: false };
      let text = `${PIECES[aw.becomes].name}になった`;
      // 【理への到達】自身で法術を修得し、大技もあわせて修得する
      const learned: SpellId[] = [];
      if (aw.spell && this.learnSpell(u, aw.spell)) learned.push(aw.spell);
      const small = aw.spell ?? promotionOf(this.rule, u.stats.originalKind)?.spell;
      if (aw.bigSpell && small && u.spells?.includes(small) && this.learnSpell(u, aw.bigSpell)) learned.push(aw.bigSpell);
      if (learned.length) text += `。法術${learned.map((x) => `「${SPELLS[x].name}」`).join('と')}を修得した`;
      this.announce(u, aw.name, text);
      this.emit({ type: 'promote', uid: u.uid, from, to: aw.becomes, time: this.time, name: aw.name });
      return;
    }
    if (aw.id === 'goodBoy') {
      if (u.kind === 'CV') return;
      u.awakenUsed = true;
      const from = u.kind;
      u.promoKind = null;
      this.changeKind(u, 'KL');
      u.skin = { image: 'chaturanga_Padati-Chan_Kauleyaka', label: false };
      if (aw.spell) u.spells = [...(u.spells ?? []), aw.spell];
      this.announce(u, aw.name, `カウレヤカになり、法術「${SPELLS[aw.spell!].name}」を修得した`);
      this.emit({ type: 'promote', uid: u.uid, from, to: 'KL', time: this.time, name: aw.name });
    }
  }

  /** 【羽の王国】盤上のランダムな空きマスに羽の民を召喚する。召喚した数を返す */
  private summonWings(u: Unit): number {
    const empty = allCells().filter(([x, y]) => !this.at(x, y));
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
      let dmg = Math.max(1, Math.round(e.maxHp * RICH.lionDamage));
      dmg = this.armorCut(e, dmg);
      this.emit({ type: 'hurt', uid: u.uid, target: e.uid, dmg, time: this.time, guard: this.guardOf(e)?.uid });
      this.damage(u, e, dmg);
    }
  }

  /** 【鬼神の一撃】予告していた2本の線上の敵全てにダメージ */
  private onslaught(u: Unit, lines: [number, number][][]) {
    u.awakenReadyAt = this.time + RICH.comebackRearm;
    this.emit({ type: 'onslaught', uid: u.uid, lines, time: this.time });
    const targets: Unit[] = [];
    for (const line of lines) for (const [x, y] of line) {
      const e = this.at(x, y);
      if (e && e.team !== u.team && isTargetable(e) && !targets.includes(e)) targets.push(e);
    }
    for (const e of targets) {
      if (this.result) return;
      if (!isTargetable(e) || e.team === u.team) continue;
      let dmg = Math.max(1, Math.round(RICH.onslaughtDamage * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
      dmg = this.armorCut(e, dmg);
      this.emit({ type: 'hurt', uid: u.uid, target: e.uid, dmg, time: this.time, guard: this.guardOf(e)?.uid });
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
        t.hp = Math.max(1, Math.round(t.maxHp * (t.mods?.reviveHp ?? RICH.reviveHp)));
        this.announce(t, aw.name, '復活した');
        this.emit({ type: 'revive', uid: t.uid, fx, fy, tx: t.x, ty: t.y, time: this.time });
        // 【憧れ】が未発動なら、すぐに発動する
        if (t.promoKind && unitPromotion(this.rule, t)?.id === 'longing') this.longing(t);
        t.cd = Math.max(t.cd, 0.3);
        return true;
      }
      case 'innerBomb': {
        const heir = this.pickHeir(t);
        if (!heir) return false;
        t.awakenUsed = true;
        t.isKing = false;
        this.unlink(t);
        const lostMaster = this.detachWiles(t);
        this.cogLoss(t, lostMaster, by);
        t.promoKind = null;
        // ゾンビ爆弾：しばらく歩いてから爆発待ちになる（歩いている間は普段の見た目）
        const walk = t.mods?.bomb?.zombie;
        if (walk) t.zombieUntil = this.time + walk;
        else this.armBomb(t);
        if (by.team !== t.team) by.stats.kills++;
        heir.isKing = true;
        this.setMaxHp(heir, heir.maxHp + ROYAL_HP_BONUS, 'add');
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
        this.unlink(t);
        this.cogLoss(t, this.detachWiles(t), by);
        t.maxHp = PIECES.HR.hp;
        t.hp = t.maxHp;
        t.skin = { image: 'chess_SyronoPawn-Chan_HolyRemains', label: false };
        this.announce(t, aw.name, '聖骸になった');
        this.emit({ type: 'promote', uid: t.uid, from, to: 'HR', time: this.time, name: aw.name });
        if (t.mods?.remains?.gospel) this.gospel(t);
        return true;
      }
      default:
        return false;
    }
  }

  /** 【インナー・ボム】爆発待ちになる（一触即発ならすぐに爆発する） */
  private armBomb(t: Unit) {
    t.zombieUntil = undefined;
    t.bombAt = this.time + (t.mods?.bomb?.touchy ? 0 : RICH.bombDelay);
    t.skin = { image: 'chess_ChronoPawn-Chan_InnerBomb', label: false };
  }

  /** 一触即発：王位を持った黒のポーンが攻撃でダメージを受けて倒れなかったときも【インナー・ボム】が発動する */
  private touchyBomb(t: Unit, by: Unit) {
    if (!t.alive || !t.isKing || t.awakenUsed || !this.awakens(t) || by.team === t.team) return;
    const aw = awakeningOf(this.rule, t.stats.originalKind);
    if (aw?.id !== 'innerBomb' || !this.deathAwakening(t, aw, by)) return;
    if (this.onlyKingLeft(t.team)) this.finish(t.team === 0 ? 1 : 0, `チェックメイト：${t.team === 0 ? '左' : '右'}チームが王駒のみ`);
  }

  /** 福音：自身以外で最も価値の高い味方を使徒にする（全てのパラメータが少し上がり、HPを回復） */
  private gospel(t: Unit) {
    const a = this.pickHeir(t);
    if (!a) return;
    const k = RICH.apostleBoost;
    a.mods = { ...(a.mods ?? {}), hp: (a.mods?.hp ?? 0) + k, atk: (a.mods?.atk ?? 0) + k, speed: (a.mods?.speed ?? 0) + k };
    forgetModded(a);
    this.setMaxHp(a, this.maxHpFor(a, a.kind), 'add');
    const amount = this.heal(a, a.maxHp * RICH.apostleHeal);
    if (amount > 0) this.emit({ type: 'heal', uid: a.uid, amount, time: this.time });
    this.announce(t, '福音', `${PIECES[a.kind].name} を使徒にした`);
  }

  /** 【目覚め】の復活先：自陣の最手前中央 → 手前2列のなるべく手前・中央寄り → さらに前の列 */
  private reviveCell(team: Team): [number, number] | null {
    const b = this.bounds;
    const mid = (b.y0 + b.y1) / 2;
    const rows: number[] = [];
    for (let y = b.y0; y <= b.y1; y++) rows.push(y);
    const rowOrder = rows.sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid));
    for (let depth = 0; depth <= b.x1 - b.x0; depth++) {
      const x = team === 0 ? b.x0 + depth : b.x1 - depth;
      for (const y of rowOrder) if (!this.at(x, y)) return [x, y];
    }
    return null;
  }

  /** 【インナー・ボム】王位を譲る相手：駒の価値と残りHPの多さ（どちらも0〜1）の合計が最大の味方 */
  private pickHeir(t: Unit): Unit | null {
    // 二人王冠ルール：もう1体の王駒と、それと同名（配置したときの駒種が同じ）の駒には譲らない
    const other = this.kings(t.team).filter((k) => k !== t).map((k) => k.stats.originalKind);
    const cands = this.units.filter((a) => a !== t && a.team === t.team && isCounted(a) && !a.isKing
      && !other.includes(a.stats.originalKind) && !PIECES[a.kind].immobile);
    if (!cands.length) return null;
    const maxV = Math.max(...cands.map((a) => defOf(a).value));
    const maxHp = Math.max(...cands.map((a) => a.hp));
    let best = cands[0], bestS = -Infinity;
    for (const a of cands) {
      const s = defOf(a).value / maxV + a.hp / maxHp;
      if (s > bestS) { bestS = s; best = a; }
    }
    return best;
  }

  /** 爆発待ちの駒が爆発する */
  private explode(b: Unit) {
    b.alive = false;
    b.diedAt = this.time;
    this.vacate(b);
    const r = b.mods?.bomb?.radius ?? RICH.bombRadius;
    const medic = b.mods?.bomb?.medic;
    this.emit({ type: 'explode', uid: b.uid, x: b.x, y: b.y, radius: r, time: this.time, medic: !!medic || undefined });
    // 緊急投薬：範囲内の味方を回復する（敵には効かない）
    if (medic) {
      for (const a of this.units) {
        if (a === b || a.team !== b.team || !isCounted(a) || cheb(b.x, b.y, a.x, a.y) > r) continue;
        const amount = this.heal(a, a.maxHp * medic);
        b.stats.healDone += amount;
        if (amount > 0) this.emit({ type: 'heal', uid: a.uid, amount, time: this.time });
      }
      return;
    }
    const targets = this.units.filter((e) => e.team !== b.team && isTargetable(e) && cheb(b.x, b.y, e.x, e.y) <= r);
    for (const e of targets) {
      if (this.result) return;
      if (!isTargetable(e)) continue;
      let dmg = Math.max(1, Math.round(RICH.bombDamage * this.rng.range(1 - DAMAGE_SPREAD, 1 + DAMAGE_SPREAD)));
      dmg = this.armorCut(e, dmg);
      this.emit({ type: 'hurt', uid: b.uid, target: e.uid, dmg, time: this.time, guard: this.guardOf(e)?.uid });
      this.damage(b, e, dmg);
    }
  }

  /**
   * 王駒以外の駒が残っておらず、生き残りが王駒1体だけか（負けの条件）。
   * 二人王冠ルールで王駒が2体とも残っていれば、王駒だけでも戦い続ける
   */
  onlyKingLeft(team: Team): boolean {
    return !this.units.some((u) => isCounted(u) && u.team === team && !u.isKing) && this.kings(team).length <= 1;
  }

  /**
   * fn の中で起きたことを「同時」とみなす（1回の行動・1回の爆発・稲妻・斬撃など）。
   * その間に負けの条件を満たしても終局は保留し、最後に判定する：両チームとも満たしていれば引き分け（相打ち）
   */
  private atOnce(fn: () => void) {
    this.atOnceDepth++;
    try {
      fn();
    } finally {
      this.atOnceDepth--;
    }
    if (this.atOnceDepth > 0 || !this.pendingEnds.length) return;
    const ends = this.pendingEnds;
    this.pendingEnds = [];
    const losers = new Set(ends.filter((e) => e.winner !== null).map((e) => (e.winner === 0 ? 1 : 0)));
    if (losers.size === 2) this.finish(null, '相打ち：両チームが同時に負けの条件を満たした');
    else this.finish(ends[0].winner, ends[0].reason);
  }

  private finish(winner: Team | null, reason: string) {
    if (this.result) return;
    if (this.atOnceDepth > 0) {
      this.pendingEnds.push({ winner, reason });
      return;
    }
    this.result = { winner, reason, time: this.time };
    // 溜め中・予告中のもの（【無縫の稲妻】【鬼神の一撃】）は終局で取り消す（予告が盤に残らないように）
    for (const u of this.units) u.channel = undefined;
    this.onslaughts = [];
    this.emit({ type: 'end', winner, reason, time: this.time });
  }
}
