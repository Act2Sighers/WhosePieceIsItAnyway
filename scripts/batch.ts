// 画面なしで大量に自動対戦させ、駒ごとの活躍度を集計する調整用スクリプト。
//   npm run sim -- [試合数] [standard|rich]
import { Battle } from '../src/core/battle';
import { makePreset, type PresetId } from '../src/core/formations';
import { PIECES, type PieceId } from '../src/core/pieces';
import { Rng } from '../src/core/rng';
import type { RuleSet } from '../src/core/types';

const games = Number(process.argv[2] ?? 400);
const rule: RuleSet = process.argv[3] === 'rich' ? 'rich' : 'standard';
const rng = new Rng(12345);
const presets: PresetId[] = ['shogi', 'chessBlack', 'chessWhite', 'chaturanga', 'trump', 'mahjong', 'hanafuda', 'random', 'random'];

interface Agg { n: number; life: number; dmg: number; kills: number; earlyDeaths: number; survived: number; waits: number; actions: number; promoted: number; taken: number; flank: number }
const agg = new Map<string, Agg>();
const matchup = new Map<string, { l: number; r: number; d: number }>();
let totalTime = 0, timeouts = 0;
const durations: number[] = [];

for (let g = 0; g < games; g++) {
  const lp = rng.pick(presets), rp = rng.pick(presets);
  const b = new Battle(makePreset(lp, 0, rng, undefined, rule), makePreset(rp, 1, rng, undefined, rule), rng.int(2 ** 31), rule);
  b.recordEvents = false;
  b.runToEnd();
  const r = b.result!;
  totalTime += r.time;
  durations.push(r.time);
  if (r.winner === null) timeouts++;
  const key = `${lp} vs ${rp}`;
  const m = matchup.get(key) ?? { l: 0, r: 0, d: 0 };
  if (r.winner === 0) m.l++; else if (r.winner === 1) m.r++; else m.d++;
  matchup.set(key, m);

  for (const u of b.units) {
    // 王駒は駒の種類と別枠で集計する
    const k: string = u.isKing ? 'ROYAL' : u.stats.originalKind;
    const a = agg.get(k) ?? { n: 0, life: 0, dmg: 0, kills: 0, earlyDeaths: 0, survived: 0, waits: 0, actions: 0, promoted: 0, taken: 0, flank: 0 };
    a.n++;
    const life = u.diedAt ?? r.time;
    a.life += life / r.time;
    a.dmg += u.stats.damageDealt;
    a.kills += u.stats.kills;
    if (u.diedAt !== null && u.diedAt < 15) a.earlyDeaths++;
    if (u.alive) a.survived++;
    a.waits += u.stats.waits;
    a.actions += u.stats.actions;
    if (u.stats.promotedAt !== null) a.promoted++;
    a.taken += u.stats.damageTaken;
    a.flank += u.stats.flankDamageTaken;
    agg.set(k, a);
  }
}

durations.sort((a, b) => a - b);
console.log(`ルール ${rule}  試合数 ${games}  平均試合時間 ${(totalTime / games).toFixed(1)}s  中央値 ${durations[games >> 1].toFixed(1)}s  時間切れ ${timeouts}`);
console.log('\n駒                 数   生存率  寿命比  与ダメ  撃破   15s内死亡  待機率  成り率  側背被弾');
for (const [k, a] of [...agg.entries()].sort((x, y) => x[0].localeCompare(y[0]))) {
  const pct = (v: number) => `${(v * 100).toFixed(0)}%`.padStart(6);
  console.log(
    `${(k === 'ROYAL' ? '（王駒）' : PIECES[k as PieceId].name).padEnd(10, '　')} ${String(a.n).padStart(5)} ${pct(a.survived / a.n)} ${pct(a.life / a.n)} ${(a.dmg / a.n).toFixed(0).padStart(7)} ${(a.kills / a.n).toFixed(2).padStart(6)} ${pct(a.earlyDeaths / a.n)}    ${pct(a.waits / Math.max(1, a.actions))} ${pct(a.promoted / a.n)}  ${pct(a.flank / Math.max(1, a.taken))}`,
  );
}
console.log('\n対戦カード（左勝/右勝/分）');
for (const [k, m] of [...matchup.entries()].sort()) console.log(`  ${k.padEnd(26)} ${m.l}/${m.r}/${m.d}`);
