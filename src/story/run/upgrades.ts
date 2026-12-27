// 戦いの間に選ぶアップグレード（ステージ内の一時強化）。
// 表から重複なしで3つ出し、プレイヤーはそのうち1つを選ぶ（見送りもできる。選び直しは無い）。
// 1体向けのものは、選んだ後で対象の駒を選ぶ。
import { PROMO_EASE_MAX, RICH, SPELLS, awakeningOf, easablePromotion, promotionOf, type PromotionInfo } from '../../core/abilities';
import { TECHNIQUE_NAME } from '../../core/battle';
import { PIECES, type PieceId, type Vec } from '../../core/pieces';
import type { Rng } from '../../core/rng';
import type { UnitMods } from '../../core/types';
import type { StageRunDef } from '../stages';
import type { RunMember, RunState } from './run';
import { STAT_LABEL, storyPieceDef, TEAM_MAX, UPGRADE, UPGRADE_WEIGHT, type StatKey } from './tables';

/** 行動方向の増え方：attack＝そのマスに攻撃だけできる／step＝移動（2マス以上は跳躍）も攻撃もできる／slide＝その方向に突進できる */
export type DirMode = 'attack' | 'step' | 'slide';
export const DIR_MODE_LABEL: Record<DirMode, string> = { attack: '攻撃だけできる', step: '移動と攻撃ができる', slide: '突進できる' };

export type Upgrade =
  | { type: 'single'; stat: StatKey }
  | { type: 'double'; stats: [StatKey, StatKey] }
  | { type: 'dir'; mode: DirMode }
  | { type: 'helper'; kind: PieceId }
  | { type: 'promo'; style: 'standard' | 'rich' }
  | { type: 'ease' }
  | { type: 'awaken' }
  | { type: 'team'; stat: StatKey };

type Category = keyof typeof UPGRADE_WEIGHT;

/** 増やせる方向（左右対称の組。[前方, 横]） */
interface DirGroup { name: string; vecs: Vec[] }
const STEP_GROUPS: DirGroup[] = [
  { name: '前', vecs: [[1, 0]] },
  { name: '後ろ', vecs: [[-1, 0]] },
  { name: '横', vecs: [[0, 1], [0, -1]] },
  { name: '斜め前', vecs: [[1, 1], [1, -1]] },
  { name: '斜め後ろ', vecs: [[-1, 1], [-1, -1]] },
  { name: '2マス前', vecs: [[2, 0]] },
  { name: '2マス後ろ', vecs: [[-2, 0]] },
  { name: '2マス横', vecs: [[0, 2], [0, -2]] },
  { name: '桂馬跳びの前', vecs: [[2, 1], [2, -1]] },
  { name: '桂馬跳びの後ろ', vecs: [[-2, 1], [-2, -1]] },
  { name: '2マス斜め前', vecs: [[2, 2], [2, -2]] },
];
const SLIDE_GROUPS: DirGroup[] = STEP_GROUPS.slice(0, 5);

const has = (list: readonly Vec[], v: Vec) => list.some((w) => w[0] === v[0] && w[1] === v[1]);
/** 突進の向きで既に届くマスか */
const bySlide = (slides: readonly Vec[], v: Vec) => slides.some((s) => {
  const k = Math.max(Math.abs(v[0]), Math.abs(v[1]));
  return s[0] * k === v[0] && s[1] * k === v[1];
});

/** 駒が今持っている動き（駒種の動き＋増えた方向） */
function movesOf(m: RunMember) {
  const d = storyPieceDef(m.kind);
  return {
    steps: [...d.steps, ...(m.mods.steps ?? [])],
    slides: [...d.slides, ...(m.mods.slides ?? [])],
    attacks: [...d.extraAttacks, ...(m.mods.attacks ?? [])],
  };
}

/** まだ増やせる方向の組 */
export function openDirs(m: RunMember, mode: DirMode): DirGroup[] {
  const mv = movesOf(m);
  if (mode === 'slide') return SLIDE_GROUPS.filter((g) => !g.vecs.every((v) => has(mv.slides, v)));
  if (mode === 'step') return STEP_GROUPS.filter((g) => !g.vecs.every((v) => has(mv.steps, v) || bySlide(mv.slides, v)));
  return STEP_GROUPS.filter((g) => !g.vecs.every((v) => has(mv.steps, v) || has(mv.attacks, v) || bySlide(mv.slides, v)));
}

/** 修得できる成り（style ごと。無ければ null） */
export function learnablePromotion(kind: PieceId, style: 'standard' | 'rich'): PromotionInfo | null {
  const std = PIECES[kind].promoteTo?.length ? promotionOf('standard', kind) : null;
  if (style === 'standard') return std;
  const rich = promotionOf('rich', kind);
  if (!rich || rich.id === 'standard') return null;
  // 駒種固有の成りがスタンダードの成りと同じ駒種になるだけなら（飛車の龍化など）、スタンダードの方だけを出す
  if (std && rich.to && PIECES[kind].promoteTo && rich.to.every((t) => PIECES[kind].promoteTo!.includes(t))) return null;
  return rich;
}

/** 修得した成り（無ければ null） */
export function learnedPromotion(m: { kind: PieceId; mods: UnitMods }): PromotionInfo | null {
  if (!m.mods.promo) return null;
  return promotionOf(m.mods.promo === 'standard' ? 'standard' : 'rich', m.kind);
}

/** 成りの名前（表示用）：「成り（と金）」「熟達」 */
export function promotionLabel(kind: PieceId, style: 'standard' | 'rich'): string {
  if (style === 'standard') {
    const to = PIECES[kind].promoteTo ?? [];
    return `成り（${to.map((t) => PIECES[t].name).join('・')}）`;
  }
  return `【${promotionOf('rich', kind)?.name ?? '成り'}】`;
}

/** 成り条件の緩和の段階の名前（level は緩和した後の段階） */
export function easeLabel(p: PromotionInfo, level: number): string {
  if (level >= PROMO_EASE_MAX) return '開始直後に即座に';
  if (p.trigger === 'lastColumn') return `最奥${(p.zone ?? 1) + level}列に入ったとき`;
  if (p.trigger === 'actions') return `攻撃・移動を${RICH.exploitActions - 2 * level}回行ったとき`;
  if (p.trigger === 'rulumFull') return `法力を${RICH.oracleRulum - level}溜めたとき`;
  return '開始直後に即座に';
}

/** 次の緩和の段階（撃破数で決まる成りは、すぐに最上位へ） */
function nextEase(p: PromotionInfo, now: number): number {
  return p.trigger === 'kills' ? PROMO_EASE_MAX : now + 1;
}

// ---------------- 対象 ----------------

/** 1体向けのアップグレードか（選んだ後で対象を選ぶ） */
export function needsTarget(u: Upgrade): boolean {
  return u.type !== 'helper' && u.type !== 'team';
}

/** m がアップグレードの対象になれるか */
export function canTarget(u: Upgrade, m: RunMember): boolean {
  switch (u.type) {
    case 'single':
    case 'double':
      return true;
    case 'dir':
      return openDirs(m, u.mode).length > 0;
    case 'promo':
      return !m.mods.promo && !!learnablePromotion(m.kind, u.style);
    case 'ease': {
      const p = learnedPromotion(m);
      return !!p && easablePromotion(p) && (m.mods.promoEase ?? 0) < PROMO_EASE_MAX;
    }
    case 'awaken':
      return !!m.royal && !m.mods.awaken && !!awakeningOf('rich', m.kind);
    default:
      return false;
  }
}

/** 対象になれる駒 */
export function targetsOf(run: RunState, u: Upgrade): RunMember[] {
  return run.members.filter((m) => canTarget(u, m));
}

// ---------------- 表示 ----------------

const pct = (v: number) => `+${Math.round(v * 100)}%`;

export function upgradeTitle(u: Upgrade): string {
  switch (u.type) {
    case 'single': return `${STAT_LABEL[u.stat]}の強化`;
    case 'double': return `${STAT_LABEL[u.stats[0]]}と${STAT_LABEL[u.stats[1]]}の強化`;
    case 'dir': return `行動方向の増加（${DIR_MODE_LABEL[u.mode]}）`;
    case 'helper': return `助っ人：${PIECES[u.kind].name}`;
    case 'promo': return u.style === 'standard' ? '成りの修得（スタンダード）' : '成りの修得（固有）';
    case 'ease': return '成り条件の緩和';
    case 'awaken': return '王位覚醒の修得';
    case 'team': return `陣営全体の${STAT_LABEL[u.stat]}の強化`;
  }
}

export function upgradeText(u: Upgrade): string {
  switch (u.type) {
    case 'single': return `駒1体の${STAT_LABEL[u.stat]}が ${pct(UPGRADE.single[u.stat])}。`;
    case 'double': return `駒1体の${STAT_LABEL[u.stats[0]]}が ${pct(UPGRADE.double[u.stats[0]])}、${STAT_LABEL[u.stats[1]]}が ${pct(UPGRADE.double[u.stats[1]])}。`;
    case 'dir': return `駒1体の行動方向が増え、その方向に${DIR_MODE_LABEL[u.mode]}ようになる。方向は、対象を選んだ時点でその駒が持っていない方向から無作為に決まる。`;
    case 'helper': return `${PIECES[u.kind].name}が助っ人として加わる。このステージの間だけ一緒に戦い、持ち込みの上限には数えない。`;
    case 'promo': return u.style === 'standard'
      ? '駒1体が、スタンダードルールの成り（と金・成香など）を修得する。'
      : '駒1体が、駒種固有の成り（【憧れ】【熟達】【献身】など）を修得する。';
    case 'ease': return '成りを修得した駒1体の成り条件が1段階緩む（最奥1列 → 2列 → 3列 → 開始直後に即座に）。';
    case 'awaken': return '王位を持つ駒が、駒種の王位覚醒を修得する。';
    case 'team': return `陣営全体（助っ人を含む）の${STAT_LABEL[u.stat]}が ${pct(UPGRADE.team[u.stat])}。`;
  }
}

/** 対象の駒に対する効果の説明（対象を選ぶ一覧に出す） */
export function targetNote(u: Upgrade, m: RunMember): string {
  switch (u.type) {
    case 'promo': return promotionLabel(m.kind, u.style);
    case 'ease': {
      const p = learnedPromotion(m)!;
      return `→ ${easeLabel(p, nextEase(p, m.mods.promoEase ?? 0))}`;
    }
    case 'dir': return `増やせる方向 ${openDirs(m, u.mode).length} 通り`;
    default: return '';
  }
}

// ---------------- 選出 ----------------

/** 候補（種類ごとに、今の状況で出せるもの） */
function candidates(run: RunState, def: StageRunDef): Map<Category, Upgrade[]> {
  const out = new Map<Category, Upgrade[]>();
  const stats: StatKey[] = ['hp', 'atk', 'speed'];
  const add = (c: Category, list: Upgrade[]) => {
    const ok = list.filter((u) => !needsTarget(u) || targetsOf(run, u).length > 0);
    if (ok.length) out.set(c, ok);
  };
  add('single', stats.map((stat) => ({ type: 'single', stat })));
  add('double', [['hp', 'atk'], ['hp', 'speed'], ['atk', 'speed']].map((s) => ({ type: 'double', stats: s as [StatKey, StatKey] })));
  add('dir', (['attack', 'step', 'slide'] as DirMode[]).map((mode) => ({ type: 'dir', mode })));
  if (run.members.length < TEAM_MAX) add('helper', def.pool.map((kind) => ({ type: 'helper', kind })));
  add('promo', [{ type: 'promo', style: 'standard' }, { type: 'promo', style: 'rich' }]);
  add('ease', [{ type: 'ease' }]);
  add('awaken', [{ type: 'awaken' }]);
  add('team', stats.map((stat) => ({ type: 'team', stat })));
  return out;
}

/** 3つ選ぶ（重複なし。なるべく違う種類から。重みは UPGRADE_WEIGHT） */
export function makeOffer(run: RunState, def: StageRunDef, rng: Rng, n = 3): Upgrade[] {
  const pool = candidates(run, def);
  const out: Upgrade[] = [];
  const key = (u: Upgrade) => JSON.stringify(u);
  while (out.length < n && pool.size) {
    const cats = [...pool.keys()];
    const total = cats.reduce((a, c) => a + UPGRADE_WEIGHT[c], 0);
    let r = rng.next() * total, cat = cats[cats.length - 1];
    for (const c of cats) {
      r -= UPGRADE_WEIGHT[c];
      if (r < 0) { cat = c; break; }
    }
    const list = pool.get(cat)!;
    const u = list.splice(rng.int(list.length), 1)[0];
    out.push(u);
    // 種類が足りないときだけ、同じ種類の別のものを出す
    if (!list.length || cats.length > n - out.length) pool.delete(cat);
    else pool.set(cat, list);
    for (const [c, l] of pool) pool.set(c, l.filter((x) => !out.some((o) => key(o) === key(x))));
    for (const [c, l] of pool) if (!l.length) pool.delete(c);
  }
  return out;
}

// ---------------- 適用 ----------------

const addStat = (m: UnitMods | Partial<Record<StatKey, number>>, stat: StatKey, v: number) => {
  m[stat] = Math.round(((m[stat] ?? 0) + v) * 1000) / 1000;
};

/**
 * アップグレードを適用し、起きたことの説明を返す。
 * target は1体向けのものの対象。助っ人は placeHelper で空いたマスに置く
 */
export function applyUpgrade(run: RunState, u: Upgrade, target: RunMember | null, rng: Rng, placeHelper: (kind: PieceId) => RunMember): string {
  const name = (m: RunMember) => `${PIECES[m.kind].name}${m.helper ? '（助っ人）' : ''}`;
  switch (u.type) {
    case 'single':
      addStat(target!.mods, u.stat, UPGRADE.single[u.stat]);
      return `${name(target!)}の${STAT_LABEL[u.stat]}が ${pct(UPGRADE.single[u.stat])}`;
    case 'double':
      for (const s of u.stats) addStat(target!.mods, s, UPGRADE.double[s]);
      return `${name(target!)}の${u.stats.map((s) => `${STAT_LABEL[s]}が ${pct(UPGRADE.double[s])}`).join('、')}`;
    case 'dir': {
      const g = rng.pick(openDirs(target!, u.mode));
      const key = u.mode === 'attack' ? 'attacks' : u.mode === 'step' ? 'steps' : 'slides';
      const list = target!.mods[key] ?? [];
      for (const v of g.vecs) if (!has(list, v)) list.push([v[0], v[1]]);
      target!.mods[key] = list;
      return `${name(target!)}が${g.name}に${DIR_MODE_LABEL[u.mode]}ようになった`;
    }
    case 'helper': {
      const m = placeHelper(u.kind);
      return `${PIECES[m.kind].name}が助っ人として加わった`;
    }
    case 'promo':
      target!.mods.promo = u.style;
      return `${name(target!)}が${promotionLabel(target!.kind, u.style)}を修得した`;
    case 'ease': {
      const p = learnedPromotion(target!)!;
      const lv = nextEase(p, target!.mods.promoEase ?? 0);
      target!.mods.promoEase = lv;
      return `${name(target!)}の成り条件が「${easeLabel(p, lv)}」になった`;
    }
    case 'awaken':
      target!.mods.awaken = true;
      return `${name(target!)}が王位覚醒【${awakeningOf('rich', target!.kind)!.name}】を修得した`;
    case 'team':
      addStat(run.team, u.stat, UPGRADE.team[u.stat]);
      return `陣営全体の${STAT_LABEL[u.stat]}が ${pct(UPGRADE.team[u.stat])}`;
  }
}

/** 増えた方向の名前（組にまとめる） */
function dirNames(vecs: readonly Vec[] | undefined, groups: DirGroup[]): string[] {
  if (!vecs?.length) return [];
  return groups.filter((g) => g.vecs.every((v) => has(vecs, v))).map((g) => g.name);
}

/** 駒の強化の説明（情報の欄に出す） */
export function describeMods(kind: PieceId, m: UnitMods, team: Partial<Record<StatKey, number>> = {}): string[] {
  const out: string[] = [];
  const stats = (['hp', 'atk', 'speed'] as StatKey[])
    .map((k) => [k, (m[k] ?? 0) + (team[k] ?? 0)] as const)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${STAT_LABEL[k]} ${pct(v)}`);
  if (stats.length) out.push(stats.join('、'));
  const dirs: [string, string[]][] = [
    ['移動と攻撃', dirNames(m.steps, STEP_GROUPS)],
    ['攻撃だけ', dirNames(m.attacks, STEP_GROUPS)],
    ['突進', dirNames(m.slides, SLIDE_GROUPS)],
  ];
  for (const [label, names] of dirs) if (names.length) out.push(`${label}：${names.join('・')}`);
  if (m.promo) {
    const p = learnedPromotion({ kind, mods: m });
    const ease = m.promoEase ?? 0;
    out.push(`成り：${promotionLabel(kind, m.promo)}${p && ease > 0 ? `（${easeLabel(p, ease)}）` : ''}`);
  }
  if (m.awaken) out.push(`王位覚醒：【${awakeningOf('rich', kind)?.name ?? '?'}】`);
  if (m.medals?.length) out.push(`【憧れ】でなる駒：${m.medals.map((k) => PIECES[k].name).join('・')}`);
  if (m.honors?.length) out.push(`王位が無くても成りを使える【憧れ】の成り先：${m.honors.map((k) => PIECES[k].name).join('・')}`);
  if (m.longingHeal || m.reviveHp) out.push(`強がり：【憧れ】で${Math.round((m.longingHeal ?? RICH.longingHeal) * 100)}%回復・【目覚め】で${Math.round((m.reviveHp ?? RICH.reviveHp) * 100)}%で復活`);
  if (m.allyLottery) out.push(`【憧れ】で味方にいる駒種が選ばれやすい（1体ごと+${Math.round(m.allyLottery * 100)}%）`);
  if (m.retaliate) out.push(`倒れたとき、倒した敵に${m.retaliate}ダメージ`);
  if (m.bomb) {
    const b = m.bomb;
    const parts = [b.touchy && '攻撃を受けたら発動してすぐ爆発', b.zombie && `${b.zombie}秒歩いてから爆発`, b.radius && `範囲${b.radius * 2 + 1}×${b.radius * 2 + 1}`, b.medic && `味方を${Math.round(b.medic * 100)}%回復`].filter(Boolean);
    if (parts.length) out.push(`【インナー・ボム】：${parts.join('・')}`);
  }
  if (m.remains) {
    const r = m.remains;
    const parts = [r.mercy && '救いの偶像', r.wrath && '怒りの偶像', r.living && '生き仏', r.gospel && '福音'].filter(Boolean);
    if (parts.length) out.push(`【聖骸】：${parts.join('・')}`);
  }
  if (m.goodDog) out.push(`【名犬】の後：法力を一度に2得る確率+${Math.round(m.goodDog * 100)}%`);
  if (m.field) out.push(`【開拓】で${m.field.type === 'altar' ? '祭壇' : m.field.type === 'tower' ? '物見櫓' : '開拓地'}になる${m.field.power ? `（効果${m.field.power}倍）` : ''}`);
  if (m.onPromote) {
    const parts = [...(m.onPromote.techniques ?? []).map((t) => TECHNIQUE_NAME[t]), ...(m.onPromote.spells ?? []).map((sp) => `法術「${SPELLS[sp].name}」`)];
    if (parts.length) out.push(`【昇格】で修得：${parts.join('・')}`);
  }
  if (m.rulumMax) out.push(`法力の上限：${m.rulumMax}以上`);
  if (m.flame) {
    const f = m.flame;
    const parts = [
      f.orange && `1マス先への攻撃+${Math.round(f.orange * 100)}%`, f.blue && `突進の距離の上乗せ+${Math.round(f.blue * 100)}%`,
      f.green && `2マス先への攻撃+${Math.round(f.green * 100)}%`, f.silver && `${f.silver}秒ごとに装甲1`, f.gold && '回復を選べる',
    ].filter(Boolean);
    if (parts.length) out.push(`【成り】の後：${parts.join('・')}`);
  }
  if (m.morph) {
    const NAME = { hp: 'HP', atk: '攻撃力', speed: '行動速度', near: '1マス先への攻撃', far: '2マス先への攻撃', stiff: '特殊な移動の硬直の短縮' } as const;
    const parts = (Object.entries(m.morph) as [keyof typeof NAME, { amount: number }][]).map(([k, v]) => `${NAME[k]}+${Math.round(v.amount * 100)}%`);
    if (parts.length) out.push(`変身先で：${parts.join('・')}`);
  }
  if (m.lotteryWeights) {
    const ks = (Object.entries(m.lotteryWeights) as [PieceId, number][]).filter(([, v]) => v > 1).sort((a, b) => b[1] - a[1]);
    if (ks.length) out.push(`選ばれやすい成り先：${ks.map(([k, v]) => `${PIECES[k].name}×${v}`).join('・')}`);
  }
  return out;
}
