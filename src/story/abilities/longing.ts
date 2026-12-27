// 【憧れ】専用（勲章・栄誉）と、成り先抽選支援系（優先抽選）のアビリティ。
// 成り先の動きは、ストーリーモードの動きで見る。
import { promotionOf } from '../../core/abilities';
import { PALETTE_GROUPS, PIECES, STANDING, type PieceId, type Vec } from '../../core/pieces';
import { STORY_LONGING_POOL, storyPieceDef } from '../run/tables';
import { promoId } from './learn';
import type { AbilityDef } from './types';

const LONGING_LEARN = promoId('FU', 'rich');

/** 勲章・栄誉の値段と使用コスト */
export const MEDAL_PRICE = 100;
export const MEDAL_COST = 1;
export const HONOR_PRICE = 60;
export const HONOR_COST = 0;
/** 優先抽選の値段と使用コスト */
export const LOTTERY_PRICE = 50;
export const LOTTERY_COST = 0;
/** 優先抽選1つで、条件に合う成り先の選ばれやすさが何倍になるか（重ねると掛け算で上がる） */
export const LOTTERY_BOOST = 4;

/** 抽選で成り先を決める成り：修得のアビリティの id → 候補 */
const LOTTERIES: { learn: string; kind: PieceId; name: string; pool: readonly PieceId[] }[] = [
  { learn: LONGING_LEARN, kind: 'FU', name: '【憧れ】', pool: STORY_LONGING_POOL },
  { learn: promoId('BP', 'rich'), kind: 'BP', name: '【昇格（黒）】', pool: PIECES.BP.promoteTo ?? [] },
  { learn: promoId('WP', 'rich'), kind: 'WP', name: '【昇格（白）】', pool: PIECES.WP.promoteTo ?? [] },
  { learn: promoId('CP', 'std'), kind: 'CP', name: '【昇格（兵）】', pool: PIECES.CP.promoteTo ?? [] },
];

const KNIGHT: Vec[] = [[2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];
const TWO: Vec[] = [[2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [2, -2], [-2, 2], [-2, -2]];
const has = (list: readonly Vec[], v: Vec) => list.some((w) => w[0] === v[0] && w[1] === v[1]);
const reach = (k: PieceId, vs: Vec[]) => {
  const d = storyPieceDef(k);
  return vs.some((v) => has(d.steps, v) || has(d.extraAttacks, v));
};
const slideKinds = (k: PieceId) => {
  const s = storyPieceDef(k).slides;
  return { ortho: s.some((v) => v[0] === 0 || v[1] === 0), diag: s.some((v) => v[0] !== 0 && v[1] !== 0), any: s.length > 0 };
};
const schoolOf = (k: PieceId) => PALETTE_GROUPS.find((g) => g.ids.includes(k))?.label;

/** 優先抽選の条件（成り先の駒種で判定する） */
export const LOTTERY_RULES: { key: string; name: string; cond: string; test: (k: PieceId) => boolean }[] = [
  { key: 'knight', name: '桂馬飛び2マス', cond: '桂馬跳びの位置への行動方向を持つ', test: (k) => reach(k, KNIGHT) },
  { key: 'two', name: '縦横斜め2マス', cond: '突進以外で、縦横斜めの2マス先への行動方向を持つ', test: (k) => reach(k, TWO) },
  { key: 'ortho', name: '縦横のみ突進', cond: '縦横だけに突進する', test: (k) => { const s = slideKinds(k); return s.ortho && !s.diag; } },
  { key: 'diag', name: '斜めのみ突進', cond: '斜めだけに突進する', test: (k) => { const s = slideKinds(k); return s.diag && !s.ortho; } },
  { key: 'both', name: '縦横斜め突進', cond: '縦横斜めに突進する', test: (k) => { const s = slideKinds(k); return s.diag && s.ortho; } },
  { key: 'vice', name: '副将格', cond: '地位が副将格', test: (k) => STANDING[k] === 'vice' },
  { key: 'royal', name: '王格', cond: '地位が王格', test: (k) => STANDING[k] === 'royal' },
  ...PALETTE_GROUPS.map((g) => ({
    key: `school.${g.label}`, name: g.label.replace(/^チェス（(.)）$/, '$1チェス'), cond: `流派が${g.label.replace(/^チェス（(.)）$/, '$1チェス')}`,
    test: (k: PieceId) => schoolOf(k) === g.label,
  })),
];

/** その優先抽選で選ばれやすくなる成り先（抽選ごと） */
export function lotteryTargets(test: (k: PieceId) => boolean): { name: string; kind: PieceId; learn: string; hits: PieceId[] }[] {
  // 候補の全部が当てはまる抽選では、選ばれやすさが変わらないので対象にしない
  return LOTTERIES.map((l) => ({ name: l.name, kind: l.kind, learn: l.learn, hits: l.pool.filter(test), all: l.pool.length }))
    .filter((x) => x.hits.length > 0 && x.hits.length < x.all);
}

function build(): AbilityDef[] {
  const out: AbilityDef[] = [];
  for (const k of STORY_LONGING_POOL) {
    out.push({
      id: `medal.${k}`, name: `勲章：${PIECES[k].name}`, group: '【憧れ】専用（勲章）', price: MEDAL_PRICE, cost: MEDAL_COST,
      kinds: ['FU'], requires: [LONGING_LEARN], effect: { medals: [k] },
      text: `【憧れ】の発動時、${PIECES[k].name}になる。勲章を2つ以上付けているなら、それらの中から同じ確率で選ぶ。`,
    });
  }
  for (const k of STORY_LONGING_POOL) {
    out.push({
      id: `honor.${k}`, name: `栄誉：${PIECES[k].name}`, group: '【憧れ】専用（栄誉）', price: HONOR_PRICE, cost: HONOR_COST,
      kinds: ['FU'], requires: [LONGING_LEARN], effect: { honors: [k] },
      text: `【憧れ】で${PIECES[k].name}になったとき、王位を持っていなくても、${PIECES[k].name}の成りを使える${promotionOf('rich', k) ? '' : '（今はこの駒種に成りが無いので働かない）'}。`,
    });
  }
  for (const r of LOTTERY_RULES) {
    const targets = lotteryTargets(r.test);
    if (!targets.length) continue;
    const weights: Partial<Record<PieceId, number>> = {};
    for (const t of targets) for (const h of t.hits) weights[h] = LOTTERY_BOOST;
    out.push({
      id: `lottery.${r.key}`, name: `優先抽選／${r.name}`, group: '成り先抽選支援', price: LOTTERY_PRICE, cost: LOTTERY_COST,
      kinds: targets.map((t) => t.kind), requires: targets.map((t) => t.learn), effect: { lotteryWeights: weights },
      text: `成り先を抽選で決める成りで、${r.cond}駒が選ばれやすくなる（重ねて付けると、両方に当てはまる駒はさらに選ばれやすい）。${targets.map((t) => `${t.name}${t.hits.map((h) => PIECES[h].name).join('・')}`).join('、')}`,
    });
  }
  return out;
}

export const LONGING_ABILITIES: AbilityDef[] = build();
