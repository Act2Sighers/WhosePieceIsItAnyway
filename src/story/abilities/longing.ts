// 【憧れ】専用（勲章・栄誉）のアビリティ。
import { promotionOf } from '../../core/abilities';
import { PIECES } from '../../core/pieces';
import { STORY_LONGING_POOL } from '../run/tables';
import { promoId } from './learn';
import type { AbilityDef } from './types';

const LONGING_LEARN = promoId('FU', 'rich');

/** 勲章・栄誉の値段と使用コスト */
export const MEDAL_PRICE = 100;
export const MEDAL_COST = 1;
export const HONOR_PRICE = 60;
export const HONOR_COST = 0;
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
  return out;
}

export const LONGING_ABILITIES: AbilityDef[] = build();
