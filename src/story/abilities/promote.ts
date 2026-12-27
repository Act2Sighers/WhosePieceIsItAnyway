// 【昇格】専用（戦術指南・校外実習・法術教育）と、チャトランガ駒専用（法力体質）のアビリティ。
import { SPELLS, type SpellId } from '../../core/abilities';
import type { PieceId } from '../../core/pieces';
import type { Technique } from '../../core/types';
import { promoId } from './learn';
import type { AbilityDef } from './types';

export const PROMOTE_PRICE = 80;
export const PROMOTE_COST = 1;
export const RULUM_PRICE = [60, 100];
export const RULUM_COST = [1, 2];

const TECH: { key: string; name: string; target: string; kind: PieceId; style: 'std' | 'rich'; items: { id: Technique; name: string; note: string }[] }[] = [
  {
    key: 'tactics', name: '戦術指南', target: '【昇格（黒）】', kind: 'BP', style: 'rich', items: [
      { id: 'ricochet', name: '跳弾', note: '桂馬跳びの位置への攻撃' },
      { id: 'overwhelm', name: '圧倒', note: '縦横の突進' },
      { id: 'wallKick', name: '壁蹴り', note: '斜めの突進' },
    ],
  },
  {
    key: 'field', name: '校外実習', target: '【昇格（白）】', kind: 'WP', style: 'rich', items: [
      { id: 'hail', name: '氷雨', note: '桂馬跳びの位置への移動' },
      { id: 'cannon', name: '砲撃', note: '縦横に、最も近い駒が敵なら' },
      { id: 'gale', name: '鎌鼬', note: '斜めの移動と突進' },
    ],
  },
];
const SPELL_ITEMS: SpellId[] = ['slash', 'blaze', 'torrent'];

function build(): AbilityDef[] {
  const out: AbilityDef[] = [];
  for (const t of TECH) {
    for (const it of t.items) {
      out.push({
        id: `promote.${t.key}.${it.id}`, name: `${t.name}：${it.name}`, group: '【昇格】専用', price: PROMOTE_PRICE, cost: PROMOTE_COST,
        kinds: [t.kind], requires: [promoId(t.kind, t.style)], effect: { onPromote: { techniques: [it.id] } },
        text: `${t.target}の発動時、技【${it.name}】を修得する。成り先の駒種で使える状況ならいつでも働く（${it.note}）。`,
      });
    }
  }
  for (const sp of SPELL_ITEMS) {
    out.push({
      id: `promote.spell.${sp}`, name: `法術教育：${SPELLS[sp].name}`, group: '【昇格】専用', price: PROMOTE_PRICE, cost: PROMOTE_COST,
      kinds: ['CP'], requires: [promoId('CP', 'std')], effect: { onPromote: { spells: [sp] } },
      text: `【昇格（兵）】の発動時、法術「${SPELLS[sp].name}」（法力 ${SPELLS[sp].cost}）を修得する。発動の条件を満たし、必要な法力を持っていれば使う。`,
    });
  }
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

export const PROMOTE_ABILITIES: AbilityDef[] = build();
