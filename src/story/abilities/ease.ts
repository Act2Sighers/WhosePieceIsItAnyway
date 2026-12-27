// 成り条件緩和系のアビリティ（到達緩和・修得緩和・神託緩和。どれもⅠ・Ⅱ・Ⅲの直列）。
// 前提：対応する成りの修得のアビリティを付けていること。効果は戦闘の成り条件の緩和の段階（promoEase）1〜3。
import { promotionOf } from '../../core/abilities';
import type { PieceId } from '../../core/pieces';
import { PROMO_NAMES, promoId } from './learn';
import type { AbilityDef } from './types';

type Trigger = 'lastColumn' | 'actions' | 'rulumFull';

const SERIES: { key: string; name: string; trigger: Trigger; steps: [string, string, string]; from: string }[] = [
  { key: 'zone', name: '到達緩和', trigger: 'lastColumn', from: '最奥1列に到達', steps: ['最奥2列に到達', '最奥3列に到達', '即座に（戦いの開始直後に）'] },
  { key: 'actions', name: '修得緩和', trigger: 'actions', from: '基本行動を8回', steps: ['基本行動を6回', '基本行動を4回', '即座に（戦いの開始直後に）'] },
  { key: 'oracle', name: '神託緩和', trigger: 'rulumFull', from: '法力を5溜める', steps: ['法力を4溜める', '法力を3溜める', '即座に（戦いの開始直後に）'] },
];
const ROMAN = ['Ⅰ', 'Ⅱ', 'Ⅲ'];

export const EASE_PRICE = [30, 50, 90];
export const EASE_COST = [0, 0, 1];

/** その発動条件の成りの、修得のアビリティの id と駒種 */
function learnsOf(trigger: Trigger): { ids: string[]; kinds: PieceId[]; names: string[] } {
  const ids: string[] = [], kinds: PieceId[] = [], names: string[] = [];
  for (const [k, n] of Object.entries(PROMO_NAMES) as [PieceId, { std?: string; rich?: string }][]) {
    for (const style of ['std', 'rich'] as const) {
      if (!n[style]) continue;
      const p = promotionOf(style === 'std' ? 'standard' : 'rich', k);
      if (p?.trigger !== trigger) continue;
      ids.push(promoId(k, style));
      if (!kinds.includes(k)) kinds.push(k);
      names.push(n[style]!);
    }
  }
  return { ids, kinds, names };
}

function build(): AbilityDef[] {
  const out: AbilityDef[] = [];
  for (const s of SERIES) {
    const l = learnsOf(s.trigger);
    s.steps.forEach((to, i) => {
      out.push({
        id: `ease.${s.key}.${i + 1}`, name: `${s.name}${ROMAN[i]}`, group: '成り条件緩和', series: { key: `ease.${s.key}`, tier: i + 1 },
        price: EASE_PRICE[i], cost: EASE_COST[i], kinds: l.kinds, requires: l.ids, effect: { promoEase: i + 1 },
        text: `「${s.from}」の成り条件を「${to}」に置き換える${i ? `（${ROMAN.slice(0, i).join('・')}を上書きする）` : ''}。対象：${l.names.join('')}`,
      });
    });
  }
  return out;
}

export const EASE_ABILITIES: AbilityDef[] = build();
