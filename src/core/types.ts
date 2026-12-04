import type { PieceId } from './pieces';

export type Team = 0 | 1; // 0 = 左, 1 = 右

export interface Placement {
  kind: PieceId;
  x: number;
  y: number;
  /** 王駒に指定されているか（各チームにちょうど1体） */
  king?: boolean;
}

export interface TeamSetup {
  pieces: Placement[]; // 王駒を含む
}

export interface UnitStats {
  originalKind: PieceId;
  damageDealt: number;
  damageTaken: number;
  /** 前方以外（側面・後方）にいる敵から受けたダメージ */
  flankDamageTaken: number;
  kills: number;
  actions: number;
  waits: number;
  promotedAt: number | null;
}

export interface Unit {
  uid: number;
  team: Team;
  kind: PieceId;
  x: number;
  y: number;
  /** 王駒か（駒の種類とは独立した「王位」。成っても引き継ぐ） */
  isKing: boolean;
  hp: number;
  maxHp: number;
  /** 次の行動までの残り秒数 */
  cd: number;
  /** 直近に設定したクールダウンの長さ（ゲージ表示用） */
  cdTotal: number;
  hasMoved: boolean;
  alive: boolean;
  diedAt: number | null;
  stats: UnitStats;
}

export type AttackMode = 'step' | 'extra' | 'slide';

export type Action =
  | { kind: 'wait' }
  | { kind: 'move'; x: number; y: number; dist: number; slide: boolean }
  | { kind: 'attack'; mode: AttackMode; target: Unit; endX: number; endY: number; dist: number };

export type BattleEvent =
  | { type: 'move'; uid: number; fx: number; fy: number; tx: number; ty: number; time: number; slide: boolean }
  | { type: 'attack'; uid: number; target: number; fx: number; fy: number; ax: number; ay: number; tx: number; ty: number; dmg: number; mode: AttackMode; dist: number; time: number }
  | { type: 'death'; uid: number; by: number; time: number }
  | { type: 'promote'; uid: number; from: PieceId; to: PieceId; time: number }
  | { type: 'wait'; uid: number; time: number }
  | { type: 'end'; winner: Team | null; reason: string; time: number };

export interface BattleResult {
  winner: Team | null;
  reason: string;
  time: number;
}
