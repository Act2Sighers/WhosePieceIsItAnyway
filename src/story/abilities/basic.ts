// 基礎能力の強化（HP・攻撃力・行動速度。どれもⅠ〜Ⅴの直列）と、状況限定能力の強化（硬直・回復力。Ⅰ〜Ⅲの直列）。
// どの駒種にも付けられる。基礎能力はほぼ必ず働き、状況限定能力は然るべきスキルや技を持っていないと働かないことがある。
import type { UnitMods } from '../../core/types';
import type { AbilityDef } from './types';

const ROMAN = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ'];
const DEGREE5 = ['僅かに', 'それなりに', 'かなり', '大幅に', '著しく'];
const DEGREE3 = ['僅かに', '中程度に', '大幅に'];

/** 基礎能力の強化の幅（割合）・値段・使用コスト */
export const BASIC = {
  hp: [0.08, 0.16, 0.25, 0.36, 0.5],
  atk: [0.06, 0.12, 0.18, 0.26, 0.36],
  speed: [0.04, 0.08, 0.12, 0.17, 0.23],
};
export const BASIC_PRICE = [20, 40, 70, 110, 160];
export const BASIC_COST = [0, 0, 1, 1, 2];

/** 状況限定能力の強化の幅（割合）・値段・使用コスト */
export const SITUATIONAL = {
  stiffCut: [0.2, 0.35, 0.5],
  healPow: [0.15, 0.3, 0.5],
};
export const SITUATIONAL_PRICE = [25, 50, 90];
export const SITUATIONAL_COST = [0, 0, 1];

const pct = (v: number) => `${Math.round(v * 100)}%`;
const over = (i: number) => (i ? `（${ROMAN.slice(0, i).join('・')}を上書きする）` : '');

interface Line {
  key: string;
  name: string;
  values: number[];
  effect: (v: number) => UnitMods;
  text: (degree: string, v: number) => string;
}

const BASIC_LINES: Line[] = [
  { key: 'hp', name: 'HP増加', values: BASIC.hp, effect: (v) => ({ hp: v }), text: (d, v) => `最大HPが${d}（+${pct(v)}）増加する。` },
  {
    key: 'atk', name: '攻撃力上昇', values: BASIC.atk, effect: (v) => ({ atk: v }),
    text: (d, v) => `攻撃力全般（1マス型の攻撃・突進攻撃の両方）が${d}（+${pct(v)}）上昇する。スキルや技の決まった量のダメージは変わらない。`,
  },
  {
    key: 'speed', name: '行動速度上昇', values: BASIC.speed, effect: (v) => ({ speed: v }),
    text: (d, v) => `行動ゲージ全般の溜まる速さが${d}（+${pct(v)}）上昇する。`,
  },
];

const SITUATIONAL_LINES: Line[] = [
  {
    key: 'stiff', name: '硬直軽減', values: SITUATIONAL.stiffCut, effect: (v) => ({ stiffCut: v }),
    text: (d, v) =>
      `特殊な移動や特殊な効果の後に発生する硬直（突進・連続移動・瞬間移動・法術・【配達】・【無縫の稲妻】などで、普段の行動間隔より長くなる分）が${d}（-${pct(v)}）軽減される。`,
  },
  {
    key: 'heal', name: '回復力上昇', values: SITUATIONAL.healPow, effect: (v) => ({ healPow: v }),
    text: (d, v) => `自身に起因して発生する回復（スキル・技・法術などで、自身が起こす回復）の回復量が${d}（+${pct(v)}）上昇する。`,
  },
];

function build(lines: Line[], group: string, prefix: string, degrees: string[], price: number[], cost: number[]): AbilityDef[] {
  const out: AbilityDef[] = [];
  for (const l of lines) {
    l.values.forEach((v, i) => {
      out.push({
        id: `${prefix}.${l.key}.${i + 1}`, name: `${l.name}${ROMAN[i]}`, group, series: { key: `${prefix}.${l.key}`, tier: i + 1 },
        price: price[i], cost: cost[i], effect: l.effect(v),
        text: `${l.text(degrees[i], v).replace(/。$/, '')}${over(i)}。`,
      });
    });
  }
  return out;
}

export const BASIC_ABILITIES: AbilityDef[] = [
  ...build(BASIC_LINES, '基礎能力', 'basic', DEGREE5, BASIC_PRICE, BASIC_COST),
  ...build(SITUATIONAL_LINES, '状況限定能力', 'situ', DEGREE3, SITUATIONAL_PRICE, SITUATIONAL_COST),
];
