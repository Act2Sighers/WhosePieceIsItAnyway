// 流派固有能力の強化（チャトランガ：法力循環／トランプ：数的超越／麻雀：鳴き狂い／花札：月合わせ。どれもⅠ〜Ⅲの直列）。
// それぞれ対応する流派の駒種だけが付けられる。
import { GROWTH, MONTH, PIECES, PLACEABLE_IDS, nakiDelta, type Family, type PieceId } from '../../core/pieces';
import { RULUM_MAX } from '../../core/abilities';
import type { AbilityDef } from './types';

const ROMAN = ['Ⅰ', 'Ⅱ', 'Ⅲ'];
const over = (i: number) => (i ? `（${ROMAN.slice(0, i).join('・')}を上書きする）` : '');
const pct = (v: number) => `${Math.round(v * 100)}%`;
const familyKinds = (f: Family): PieceId[] => PLACEABLE_IDS.filter((k) => PIECES[k].family === f);

export const SCHOOL_PRICE = [40, 70, 110];

/** 法力循環：法力の上限と、法力を一度に2得る確率（Ⅲ） */
export const RULUM_CYCLE = [{ max: 6 }, { max: 7 }, { max: 7, double: 0.5 }];
export const RULUM_COST = [1, 2, 3];
/** 数的超越：持ち数が成長する間隔（秒） */
export const COUNT_GROW = [2, 1.5, 1];
export const COUNT_COST = [0, 1, 2];
/** 鳴き狂い：同じ色の駒の数（1体＝自分だけ、から順）ごとの翻の増減。表より多い数は最後の値 */
export const NAKI_TABLE = [
  [-1, 2, 4, -2],
  [-2, 3, 6, -3],
  [-3, 3, 6, 9, -4],
];
export const NAKI_COST = [0, 1, 1];
/** 月合わせ：自身の月が回ってきたときの強化 */
export const BLOOM = [
  { duration: 4, atk: 0.15, haste: 0.15 },
  { duration: 5, atk: 0.25, haste: 0.25 },
  { duration: 5, atk: 0.5, haste: 0.5 },
];
export const BLOOM_COST = [0, 1, 1];

const sign = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `${v}` : '±0');
/** 鳴きの表を「2体なら翻+1、…、自分だけなら±0」の形にする */
export function nakiTableText(table?: readonly number[]): string {
  const t = table ?? [1, 2, 3, 4].map((n) => nakiDelta(n));
  const parts: string[] = [];
  for (let n = 2; n <= t.length; n++) parts.push(n === t.length ? `${n}体以上なら翻${sign(t[n - 1])}` : `${n}体なら翻${sign(t[n - 1])}`);
  parts.push(`自分だけなら翻${sign(t[0])}`);
  return parts.join('、');
}
const bloomText = (b: { duration: number; atk: number; haste: number }) => `${b.duration}秒間、攻撃力が${pct(b.atk)}、行動ゲージの溜まる速さが${pct(b.haste)}上がる`;

function build(): AbilityDef[] {
  const out: AbilityDef[] = [];
  const chaturanga = familyKinds('chaturanga');
  RULUM_CYCLE.forEach((r, i) => {
    out.push({
      // id は前の「法力体質Ⅵ・Ⅶ」から引き継ぐ（セーブデータの互換）
      id: ['rulum.6', 'rulum.7', 'rulum.7d'][i], name: `法力循環${ROMAN[i]}`, group: 'チャトランガ駒専用', series: { key: 'rulum', tier: i + 1 },
      price: SCHOOL_PRICE[i] + 20, cost: RULUM_COST[i],
      // 元の上限がこの値以上の駒種には付けられない（Ⅲは2得る確率があるので、チャトランガ駒の全て）
      kinds: r.double ? chaturanga : chaturanga.filter((k) => (RULUM_MAX[k] ?? 0) < r.max),
      effect: { rulumMax: r.max, ...(r.double ? { rulumDouble: r.double } : {}) },
      text: `法力の上限を${r.max}にする（元の上限が${r.max}以上なら変わらない）。${r.double ? `法力を得る際に、${pct(r.double)}の確率で一度に2得る（開拓地による確率に足す）。` : ''}法力は、法術を使えるスキルを修得していると持つ${over(i)}。`,
    });
  });
  const trump = familyKinds('trump');
  const counted = trump.filter((k) => PIECES[k].countStart).map((k) => PIECES[k].name);
  COUNT_GROW.forEach((s, i) => {
    out.push({
      id: `count.${i + 1}`, name: `数的超越${ROMAN[i]}`, group: 'トランプ駒専用', series: { key: 'count', tier: i + 1 },
      price: SCHOOL_PRICE[i], cost: COUNT_COST[i], kinds: trump, effect: { growEvery: s },
      text: `持ち数の成長が${s}秒ごとになる（元は${GROWTH.every}秒ごと）。今、持ち数を持つのは${counted.join('・')}${over(i)}。`,
    });
  });
  const mahjong = familyKinds('mahjong');
  NAKI_TABLE.forEach((t, i) => {
    out.push({
      id: `naki.${i + 1}`, name: `鳴き狂い${ROMAN[i]}`, group: '麻雀駒専用', series: { key: 'naki', tier: i + 1 },
      price: SCHOOL_PRICE[i], cost: NAKI_COST[i], kinds: mahjong, effect: { naki: t },
      text: `鳴きの際に得られる翻が「${nakiTableText(t)}」となる（元は「${nakiTableText()}」）${over(i)}。`,
    });
  });
  const hanafuda = familyKinds('hanafuda');
  BLOOM.forEach((b, i) => {
    out.push({
      id: `bloom.${i + 1}`, name: `月合わせ${ROMAN[i]}`, group: '花札駒専用', series: { key: 'bloom', tier: i + 1 },
      price: SCHOOL_PRICE[i], cost: BLOOM_COST[i], kinds: hanafuda, effect: { bloom: b },
      text: `自身の月が回ってきた際に得られる強化が「${bloomText(b)}」となる（元は「${bloomText(MONTH)}」）${over(i)}。`,
    });
  });
  return out;
}

export const SCHOOL_ABILITIES: AbilityDef[] = build();
