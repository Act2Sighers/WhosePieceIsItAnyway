// チャトランガ駒専用（法力体質）のアビリティ。流派固有能力の強化。
import type { AbilityDef } from './types';

export const RULUM_PRICE = [60, 100];
export const RULUM_COST = [1, 2];

function build(): AbilityDef[] {
  const out: AbilityDef[] = [];
  ([6, 7] as const).forEach((n, i) => {
    out.push({
      id: `rulum.${n}`, name: `法力体質${n === 6 ? 'Ⅵ' : 'Ⅶ'}`, group: 'チャトランガ駒専用', series: { key: 'rulum', tier: i + 1 },
      price: RULUM_PRICE[i], cost: RULUM_COST[i], kinds: n === 6 ? ['CP', 'CA', 'CG', 'CR'] : ['CP', 'CA', 'CG', 'CR', 'CM'],
      effect: { rulumMax: n },
      text: `自身の法力の上限が${n}になる（元の上限が${n}以上なら変わらない）。成りや変身で駒種が変わっても続く${i ? '（Ⅵを上書きする）' : ''}。`,
    });
  });
  return out;
}

export const RULUM_ABILITIES: AbilityDef[] = build();
