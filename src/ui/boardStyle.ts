import { BOARD_SIZE } from '../core/pieces';

/** 盤面の見た目。対戦の結果には影響しない */
export type BoardStyle = 'shogi' | 'chess' | 'chaturanga' | 'battlefield';

export const BOARD_STYLES: { id: BoardStyle; label: string }[] = [
  { id: 'shogi', label: '将棋風' },
  { id: 'chess', label: 'チェス風' },
  { id: 'chaturanga', label: 'チャトランガ風' },
  { id: 'battlefield', label: '戦場風' },
];

const STYLE_KEY = 'wpiia.boardStyle';
let current: BoardStyle = (() => {
  try {
    const v = localStorage.getItem(STYLE_KEY);
    return BOARD_STYLES.some((s) => s.id === v) ? (v as BoardStyle) : 'shogi';
  } catch { return 'shogi'; }
})();
export function boardStyle(): BoardStyle { return current; }
export function setBoardStyle(s: BoardStyle) {
  current = s;
  try { localStorage.setItem(STYLE_KEY, s); } catch { /* 保存できなくても動作には影響しない */ }
}

/** 決まった種から同じ並びを返す乱数（戦場風の配置物を毎回同じにする） */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface StyleDef {
  /** 盤の地（マス目の線より下）。一度だけ描いて使い回す */
  base(ctx: CanvasRenderingContext2D, px: number, cell: number): void;
  /** マス目の線と飾り。毎フレーム、区域の色付けの上に描く */
  lines(ctx: CanvasRenderingContext2D, x0: number, y0: number, px: number, cell: number): void;
}

function grid(ctx: CanvasRenderingContext2D, x0: number, y0: number, px: number, cell: number, color: string, width: number, border: number) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  for (let i = 1; i < BOARD_SIZE; i++) {
    ctx.moveTo(x0 + i * cell + 0.5, y0);
    ctx.lineTo(x0 + i * cell + 0.5, y0 + px);
    ctx.moveTo(x0, y0 + i * cell + 0.5);
    ctx.lineTo(x0 + px, y0 + i * cell + 0.5);
  }
  ctx.stroke();
  ctx.lineWidth = border;
  ctx.strokeRect(x0, y0, px, px);
  ctx.restore();
}

/** 細かい斑点で質感をつける */
function speckle(ctx: CanvasRenderingContext2D, px: number, n: number, seed: number, colors: string[]) {
  const r = seeded(seed);
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = colors[Math.floor(r() * colors.length)];
    const s = 0.6 + r() * 1.4;
    ctx.fillRect(r() * px, r() * px, s, s);
  }
}

// ---------------- 将棋風：木の盤＋星 ----------------
const SHOGI: StyleDef = {
  base(ctx, px) {
    ctx.fillStyle = '#dcb978';
    ctx.fillRect(0, 0, px, px);
  },
  lines(ctx, x0, y0, px, cell) {
    grid(ctx, x0, y0, px, cell, '#6b4f22', 1, 2);
    // 盤を3×3に区切る内側の交点に星
    ctx.save();
    ctx.fillStyle = '#3a2810';
    for (const gx of [3, 6]) for (const gy of [3, 6]) {
      ctx.beginPath();
      ctx.arc(x0 + gx * cell + 0.5, y0 + gy * cell + 0.5, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  },
};

// ---------------- チェス風：落ち着いた明暗の市松 ----------------
const CHESS_LIGHT = '#ddd6c8';
const CHESS_DARK = '#9d9486';
const CHESS: StyleDef = {
  base(ctx, px, cell) {
    for (let y = 0; y < BOARD_SIZE; y++) for (let x = 0; x < BOARD_SIZE; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? CHESS_LIGHT : CHESS_DARK;
      ctx.fillRect(x * cell, y * cell, cell, cell);
    }
    // 少しだけ石目をつけて平板さを和らげる
    speckle(ctx, px, 2200, 7, ['rgba(255,255,255,0.10)', 'rgba(0,0,0,0.06)']);
  },
  lines(ctx, x0, y0, px) {
    ctx.save();
    ctx.strokeStyle = '#4b453c';
    ctx.lineWidth = 2;
    ctx.strokeRect(x0, y0, px, px);
    ctx.restore();
  },
};

// ---------------- チャトランガ風：黄褐色の革の盤、縫い目と城の印 ----------------
const CHATURANGA: StyleDef = {
  base(ctx, px) {
    ctx.fillStyle = '#c99a5e';
    ctx.fillRect(0, 0, px, px);
    const g = ctx.createRadialGradient(px / 2, px / 2, px * 0.15, px / 2, px / 2, px * 0.75);
    g.addColorStop(0, 'rgba(255,226,170,0.22)');
    g.addColorStop(1, 'rgba(70,35,10,0.28)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, px, px);
    speckle(ctx, px, 5200, 11, ['rgba(90,50,20,0.16)', 'rgba(255,235,200,0.12)', 'rgba(60,30,10,0.10)']);
    // 革のしわ
    const r = seeded(23);
    ctx.strokeStyle = 'rgba(90,50,20,0.10)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 60; i++) {
      const x = r() * px, y = r() * px, a = r() * Math.PI, l = 6 + r() * 16;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + (r() - 0.5) * 6, y + Math.sin(a) * l * 0.5 + (r() - 0.5) * 6, x + Math.cos(a) * l, y + Math.sin(a) * l);
      ctx.stroke();
    }
  },
  lines(ctx, x0, y0, px, cell) {
    grid(ctx, x0, y0, px, cell, '#6a3f1c', 1.5, 2);
    ctx.save();
    // 外周の縫い目
    ctx.strokeStyle = 'rgba(255,236,200,0.75)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(x0 + 5, y0 + 5, px - 10, px - 10);
    ctx.setLineDash([]);
    // 四隅と中央のマスの「城」の印（見た目だけで、ルール上の意味は無い）
    ctx.strokeStyle = 'rgba(106,63,28,0.5)';
    ctx.lineWidth = 1.2;
    const m = cell * 0.18;
    for (const [cx, cy] of [[0, 0], [BOARD_SIZE - 1, 0], [0, BOARD_SIZE - 1], [BOARD_SIZE - 1, BOARD_SIZE - 1], [(BOARD_SIZE - 1) / 2, (BOARD_SIZE - 1) / 2]]) {
      const l = x0 + cx * cell + m, t = y0 + cy * cell + m, w = cell - 2 * m;
      ctx.beginPath();
      ctx.moveTo(l, t); ctx.lineTo(l + w, t + w);
      ctx.moveTo(l + w, t); ctx.lineTo(l, t + w);
      ctx.stroke();
    }
    ctx.restore();
  },
};

// ---------------- 戦場風：若葉色一色の地に、細い線画の地形 ----------------
const FIELD_FILL = '#b4cf86';
const FIELD_LINE = 'rgba(52,78,30,0.5)';

/** ゆらぎのある閉曲線（丘・岩・砂地の輪郭） */
function blob(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, rnd: () => number, wobble: number, n = 48) {
  const ph = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + wobble * (0.55 * Math.sin(2 * a + ph[0]) + 0.3 * Math.sin(3 * a + ph[1]) + 0.15 * Math.sin(5 * a + ph[2]));
    const x = cx + Math.cos(a) * rx * k, y = cy + Math.sin(a) * ry * k;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

const FIELD: StyleDef = {
  base(ctx, px, cell) {
    ctx.fillStyle = FIELD_FILL;
    ctx.fillRect(0, 0, px, px);
    const r = seeded(20251212);
    ctx.strokeStyle = FIELD_LINE;
    ctx.lineWidth = 1.1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const at = (gx: number, gy: number) => [gx * cell, gy * cell] as const;

    // 小高い丘（等高線）
    for (const [gx, gy, s] of [[2.3, 6.6, 1.25], [6.9, 2.2, 1.05]] as const) {
      const [x, y] = at(gx, gy);
      for (let k = 0; k < 3; k++) {
        const rr = seeded(100 + gx * 10 + gy);
        blob(ctx, x + k * 3, y - k * 2, cell * s * (1 - k * 0.3), cell * s * 0.7 * (1 - k * 0.3), rr, 0.18);
        ctx.stroke();
      }
    }
    // 砂地（点線の輪郭＋点描）
    for (const [gx, gy, w, h] of [[5.6, 7.1, 1.1, 0.6], [3.4, 1.4, 0.9, 0.55]] as const) {
      const [x, y] = at(gx, gy);
      ctx.save();
      ctx.setLineDash([2, 4]);
      blob(ctx, x, y, cell * w, cell * h, r, 0.2);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = FIELD_LINE;
      for (let i = 0; i < 70; i++) {
        const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.85;
        ctx.fillRect(x + Math.cos(a) * cell * w * d, y + Math.sin(a) * cell * h * d, 1.2, 1.2);
      }
    }
    // 岩（輪郭＋ひび）
    for (const [gx, gy, s] of [[0.8, 3.3, 0.34], [4.5, 5.0, 0.22], [8.2, 6.0, 0.3], [7.4, 8.4, 0.2], [1.7, 0.6, 0.24], [5.2, 3.0, 0.18]] as const) {
      const [x, y] = at(gx, gy);
      const n = 7 + Math.floor(r() * 3);
      const pts: [number, number][] = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + r() * 0.3;
        const d = cell * s * (0.75 + r() * 0.35);
        pts.push([x + Math.cos(a) * d, y + Math.sin(a) * d * 0.75]);
      }
      ctx.beginPath();
      pts.forEach(([px2, py2], i) => (i ? ctx.lineTo(px2, py2) : ctx.moveTo(px2, py2)));
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(pts[1][0], pts[1][1]);
      ctx.lineTo(x + (r() - 0.5) * cell * s * 0.4, y + (r() - 0.5) * cell * s * 0.3);
      ctx.lineTo(pts[Math.floor(n / 2) + 1][0] * 0.4 + x * 0.6, pts[Math.floor(n / 2) + 1][1] * 0.4 + y * 0.6);
      ctx.stroke();
    }
    // 低木（もこもこした輪郭）
    for (const [gx, gy, s] of [[3.0, 4.2, 0.3], [6.4, 5.4, 0.26], [8.5, 1.2, 0.28], [0.5, 8.3, 0.3], [4.2, 8.6, 0.22], [7.6, 3.8, 0.2]] as const) {
      const [x, y] = at(gx, gy);
      const R = cell * s, bumps = 7;
      ctx.beginPath();
      for (let i = 0; i < bumps; i++) {
        const a0 = (i / bumps) * Math.PI * 2, a1 = ((i + 1) / bumps) * Math.PI * 2, am = (a0 + a1) / 2;
        const p0 = [x + Math.cos(a0) * R, y + Math.sin(a0) * R * 0.85];
        const p1 = [x + Math.cos(a1) * R, y + Math.sin(a1) * R * 0.85];
        const c = [x + Math.cos(am) * R * 1.5, y + Math.sin(am) * R * 1.3];
        if (i === 0) ctx.moveTo(p0[0], p0[1]);
        ctx.quadraticCurveTo(c[0], c[1], p1[0], p1[1]);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x - R * 0.2, y - R * 0.1, R * 0.35, Math.PI * 1.1, Math.PI * 1.8);
      ctx.stroke();
    }
    // 草むら（短い線の束）
    for (let i = 0; i < 46; i++) {
      const x = r() * px, y = r() * px;
      const blades = 3 + Math.floor(r() * 3);
      ctx.beginPath();
      for (let b = 0; b < blades; b++) {
        const a = -Math.PI / 2 + (b - (blades - 1) / 2) * 0.35 + (r() - 0.5) * 0.15;
        const l = 4 + r() * 4;
        ctx.moveTo(x + (b - (blades - 1) / 2) * 1.2, y);
        ctx.lineTo(x + Math.cos(a) * l + (b - (blades - 1) / 2) * 1.2, y + Math.sin(a) * l);
      }
      ctx.stroke();
    }
  },
  lines(ctx, x0, y0, px, cell) {
    grid(ctx, x0, y0, px, cell, 'rgba(58,86,34,0.55)', 1, 2);
  },
};

const DEFS: Record<BoardStyle, StyleDef> = { shogi: SHOGI, chess: CHESS, chaturanga: CHATURANGA, battlefield: FIELD };
const cache = new Map<string, HTMLCanvasElement>();

/** 盤の地を描く（ox, oy は盤の左上、px は一辺の長さ） */
export function drawBoardBase(ctx: CanvasRenderingContext2D, ox: number, oy: number, px: number, cell: number) {
  const dpr = window.devicePixelRatio || 1;
  const key = `${current}:${dpr}:${px}`;
  let c = cache.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = Math.round(px * dpr);
    c.height = Math.round(px * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    DEFS[current].base(g, px, cell);
    cache.set(key, c);
  }
  ctx.drawImage(c, ox, oy, px, px);
}

/** マス目の線と飾りを描く */
export function drawBoardLines(ctx: CanvasRenderingContext2D, ox: number, oy: number, px: number, cell: number) {
  DEFS[current].lines(ctx, ox, oy, px, cell);
}
