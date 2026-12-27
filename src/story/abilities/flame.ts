// 【成り】専用のアビリティ（炎）。歩兵・香車・桂馬・銀将の【成り】で、と金・成香・成桂・成銀になったあとに働く。
import type { FlameMods } from '../../core/types';
import type { PieceId } from '../../core/pieces';
import { promoId } from './learn';
import type { AbilityDef } from './types';

const FROM: PieceId[] = ['FU', 'KY', 'KE', 'GI'];
/** 【成り】の成り先 */
export const NARI_KINDS: PieceId[] = ['TO', 'NY', 'NK', 'NG'];

/** 大きさ（仮） */
export const FLAME = { orange: 0.2, blue: 0.3, green: 0.2, silver: 8 };
export const FLAME_PRICE = 70;
export const FLAME_COST = 1;

const pct = (a: number) => `${Math.round(a * 100)}%`;
const DEFS: { key: Exclude<keyof FlameMods, 'on'>; name: string; value: number | boolean; text: string }[] = [
  { key: 'orange', name: '橙の炎', value: FLAME.orange, text: `【成り】の発動以降、突進でない1マス先への攻撃のダメージが${pct(FLAME.orange)}増える` },
  { key: 'blue', name: '蒼の炎', value: FLAME.blue, text: `【成り】の発動以降、突進の移動距離によるダメージ（移動した1マスごとの上乗せ分）が${pct(FLAME.blue)}増える` },
  { key: 'green', name: '翠の炎', value: FLAME.green, text: `【成り】の発動以降、突進でない2マス先への攻撃のダメージが${pct(FLAME.green)}増える` },
  { key: 'silver', name: '銀の炎', value: FLAME.silver, text: `【成り】の発動以降、${FLAME.silver}秒ごとに装甲1を得る（装甲が残っているときは得ない。累積しない）` },
  { key: 'gold', name: '金の炎', value: true, text: '【成り】の発動以降、行動のときに、攻撃の代わりに回復をするかどうかを選べるようになる' },
];

export const FLAME_ABILITIES: AbilityDef[] = DEFS.map((d) => ({
  id: `flame.${d.key}`, name: d.name, group: '【成り】専用（炎）', price: FLAME_PRICE, cost: FLAME_COST,
  kinds: FROM, requires: FROM.map((k) => promoId(k, 'std')),
  effect: { flame: { on: NARI_KINDS, [d.key]: d.value } },
  text: `${d.text}。`,
}));
