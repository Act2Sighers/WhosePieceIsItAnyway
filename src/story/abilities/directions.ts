// 行動方向の増加のアビリティ。
// 「攻撃だけ」「移動と攻撃」は14種（自分を中心にした5×5のマスを、左右をまとめて数えたもの）、「突進」は5種。
// 方向は [前方, 横] で、左右対称の組で増える。付けられるかは、駒種のストーリーモードの動きと、付けている行動方向のアビリティで見る。
import type { Vec } from '../../core/pieces';
import { storyPieceDef } from '../run/tables';
import type { AbilityDef, AbilityHolder } from './types';

interface Group { key: string; name: string; vecs: Vec[]; straight: boolean }

const STEP_GROUPS: Group[] = [
  { key: 'f1', name: '1マス前', vecs: [[1, 0]], straight: true },
  { key: 'b1', name: '1マス後ろ', vecs: [[-1, 0]], straight: true },
  { key: 's1', name: '1マス横', vecs: [[0, 1], [0, -1]], straight: false },
  { key: 'df1', name: '1マス斜め前', vecs: [[1, 1], [1, -1]], straight: false },
  { key: 'db1', name: '1マス斜め後ろ', vecs: [[-1, 1], [-1, -1]], straight: false },
  { key: 'f2', name: '2マス前', vecs: [[2, 0]], straight: true },
  { key: 'b2', name: '2マス後ろ', vecs: [[-2, 0]], straight: true },
  { key: 's2', name: '2マス横', vecs: [[0, 2], [0, -2]], straight: false },
  { key: 'df2', name: '2マス斜め前', vecs: [[2, 2], [2, -2]], straight: false },
  { key: 'db2', name: '2マス斜め後ろ', vecs: [[-2, 2], [-2, -2]], straight: false },
  { key: 'kf', name: '跳躍・前2横1', vecs: [[2, 1], [2, -1]], straight: false },
  { key: 'kb', name: '跳躍・後ろ2横1', vecs: [[-2, 1], [-2, -1]], straight: false },
  { key: 'wf', name: '跳躍・前1横2', vecs: [[1, 2], [1, -2]], straight: false },
  { key: 'wb', name: '跳躍・後ろ1横2', vecs: [[-1, 2], [-1, -2]], straight: false },
];
const SLIDE_GROUPS: (Group & { covers: string[] })[] = [
  { key: 'f', name: '前', vecs: [[1, 0]], straight: true, covers: ['f1', 'f2'] },
  { key: 'b', name: '後ろ', vecs: [[-1, 0]], straight: true, covers: ['b1', 'b2'] },
  { key: 's', name: '横', vecs: [[0, 1], [0, -1]], straight: false, covers: ['s1', 's2'] },
  { key: 'df', name: '斜め前', vecs: [[1, 1], [1, -1]], straight: false, covers: ['df1', 'df2'] },
  { key: 'db', name: '斜め後ろ', vecs: [[-1, 1], [-1, -1]], straight: false, covers: ['db1', 'db2'] },
];

/** 値段（真っ直ぐ前後は増えるマスが1つだけなので半額）と、付けたときの使用コストの上がり方 */
export const DIR_PRICE = { attack: 20, step: 40, slide: 60 } as const;
export const DIR_COST = { attack: 0, step: 1, slide: 2 } as const;

export const dirId = (mode: 'attack' | 'step' | 'slide', key: string) => `dir.${mode}.${key}`;

const has = (list: readonly Vec[], v: Vec) => list.some((w) => w[0] === v[0] && w[1] === v[1]);
/** 突進の向きで既に届くマスか */
const bySlide = (slides: readonly Vec[], v: Vec) => slides.some((s) => {
  const k = Math.max(Math.abs(v[0]), Math.abs(v[1]));
  return s[0] * k === v[0] && s[1] * k === v[1];
});

/** 駒種の動きに、付けている行動方向のアビリティを足したもの */
function movesOf(h: AbilityHolder, attached: readonly AbilityDef[]) {
  const d = storyPieceDef(h.kind);
  const steps = [...d.steps], slides = [...d.slides], attacks = [...d.extraAttacks];
  for (const a of attached) {
    steps.push(...(a.effect.steps ?? []));
    slides.push(...(a.effect.slides ?? []));
    attacks.push(...(a.effect.attacks ?? []));
  }
  return { steps, slides, attacks };
}

function build(): AbilityDef[] {
  const out: AbilityDef[] = [];
  const half = (v: number, g: Group) => (g.straight ? v / 2 : v);
  for (const g of STEP_GROUPS) {
    out.push({
      id: dirId('attack', g.key), name: `方向：${g.name}（攻撃だけ）`, group: '行動方向（攻撃だけ）',
      price: half(DIR_PRICE.attack, g), cost: DIR_COST.attack, effect: { attacks: g.vecs },
      check: (h, att) => {
        const mv = movesOf(h, att);
        return g.vecs.every((v) => has(mv.steps, v) || has(mv.attacks, v) || bySlide(mv.slides, v)) ? 'その方向には既に攻撃できます' : null;
      },
      text: `${g.name}のマスに攻撃だけできるようになる。`,
    });
    out.push({
      id: dirId('step', g.key), name: `方向：${g.name}（移動と攻撃）`, group: '行動方向（移動と攻撃）',
      price: half(DIR_PRICE.step, g), cost: g.straight ? 0 : DIR_COST.step, effect: { steps: g.vecs },
      supersedes: [dirId('attack', g.key)],
      check: (h, att) => {
        const mv = movesOf(h, att);
        return g.vecs.every((v) => has(mv.steps, v) || bySlide(mv.slides, v)) ? 'その方向には既に移動できます' : null;
      },
      text: `${g.name}のマスへ${g.name.startsWith('1マス') ? '' : '（間の駒を跳び越えて）'}移動も攻撃もできるようになる。「${g.name}（攻撃だけ）」を付けていれば上書きする。`,
    });
  }
  for (const g of SLIDE_GROUPS) {
    out.push({
      id: dirId('slide', g.key), name: `方向：${g.name}に突進`, group: '行動方向（突進）',
      price: half(DIR_PRICE.slide, g), cost: g.straight ? 1 : DIR_COST.slide, effect: { slides: g.vecs },
      supersedes: g.covers.map((k) => dirId('attack', k)),
      check: (h, att) => {
        const mv = movesOf(h, att);
        return g.vecs.every((v) => has(mv.slides, v)) ? 'その方向には既に突進できます' : null;
      },
      text: `${g.name}に突進できるようになる。同じ向きの「攻撃だけ」（1マス・2マス）を付けていれば上書きする。`,
    });
  }
  return out;
}

export const DIRECTION_ABILITIES: AbilityDef[] = build();
