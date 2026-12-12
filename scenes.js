/**
 * Birthday scenes for Gia Thy — every object is a real 3D point-cloud rendered as ASCII.
 * Scenes play automatically one after another, once:
 *   Cake (candles) -> Gift box (ribbon pulled, lid pops, confetti) -> Rose blooming (blown away)
 *   -> Photo memory (assets/2.jpg) as the final scene, which stays on screen.
 */
const TAU = Math.PI * 2;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeOut = (x) => 1 - Math.pow(1 - clamp01(x), 3);
const mix = (a, b, t) => a + (b - a) * t;
const hash = (i) => {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};

// Shared scratch buffers so we don't allocate every frame
let GRID = new Float32Array(1 << 16);
const POS = [0, 0, 0];
const COL = [0, 0, 0];

/**
 * Sample a parametric surface on a (nu+1) x (nv+1) grid. Normals come from grid neighbours.
 * posFn(u, v, out) writes xyz into out; colFn(u, v, out) writes rgb into out (returns emissive or tag info via opts).
 */
function surface(E, nu, nv, posFn, colFn, opts = {}) {
  nu = Math.max(2, Math.ceil(nu));
  nv = Math.max(2, Math.ceil(nv));
  const W = nu + 1;
  const need = W * (nv + 1) * 3;
  if (GRID.length < need) GRID = new Float32Array(need * 2);
  const P = GRID;
  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    for (let i = 0; i <= nu; i++) {
      posFn(i / nu, v, POS);
      const k = (j * W + i) * 3;
      P[k] = POS[0]; P[k + 1] = POS[1]; P[k + 2] = POS[2];
    }
  }
  const fixedN = opts.normal;
  const tag = opts.tag || 0;
  const emissive = opts.emissive || 0;
  for (let j = 0; j <= nv; j++) {
    const j0 = j > 0 ? j - 1 : j, j1 = j < nv ? j + 1 : j;
    for (let i = 0; i <= nu; i++) {
      const k = (j * W + i) * 3;
      let nx, ny, nz;
      if (fixedN) {
        nx = fixedN[0]; ny = fixedN[1]; nz = fixedN[2];
      } else {
        const i0 = i > 0 ? i - 1 : i, i1 = i < nu ? i + 1 : i;
        const a = (j * W + i1) * 3, b = (j * W + i0) * 3;
        const c = (j1 * W + i) * 3, d = (j0 * W + i) * 3;
        const ux = P[a] - P[b], uy = P[a + 1] - P[b + 1], uz = P[a + 2] - P[b + 2];
        const vx = P[c] - P[d], vy = P[c + 1] - P[d + 1], vz = P[c + 2] - P[d + 2];
        nx = uy * vz - uz * vy;
        ny = uz * vx - ux * vz;
        nz = ux * vy - uy * vx;
        if (opts.flip) { nx = -nx; ny = -ny; nz = -nz; }
      }
      const em = colFn(i / nu, j / nv, COL) || emissive;
      E.plot(P[k], P[k + 1], P[k + 2], nx, ny, nz, COL[0], COL[1], COL[2], tag, em);
    }
  }
}

function cylinder(E, r, y0, y1, colFn, capCol, cx = 0, cz = 0) {
  const d = E.ppu;
  surface(
    E, TAU * r * d, (y1 - y0) * d + 1,
    (u, v, o) => {
      const a = u * TAU;
      o[0] = cx + Math.cos(a) * r; o[1] = y0 + (y1 - y0) * v; o[2] = cz + Math.sin(a) * r;
    },
    (u, v, o) => colFn(u * TAU, y0 + (y1 - y0) * v, o),
    { flip: true }
  );
  if (capCol) {
    surface(
      E, TAU * r * d, r * d + 1,
      (u, v, o) => {
        const a = u * TAU;
        o[0] = cx + Math.cos(a) * r * v; o[1] = y1; o[2] = cz + Math.sin(a) * r * v;
      },
      (u, v, o) => { o[0] = capCol[0]; o[1] = capCol[1]; o[2] = capCol[2]; },
      { normal: [0, 1, 0] }
    );
  }
}

function sphere(E, cx, cy, cz, R, col, opts = {}) {
  const d = E.ppu;
  surface(
    E, TAU * R * d + 3, Math.PI * R * d + 2,
    (u, v, o) => {
      const a = u * TAU, b = v * Math.PI;
      o[0] = cx + Math.sin(b) * Math.cos(a) * R;
      o[1] = cy + Math.cos(b) * R;
      o[2] = cz + Math.sin(b) * Math.sin(a) * R;
    },
    (u, v, o) => { o[0] = col[0]; o[1] = col[1]; o[2] = col[2]; },
    { ...opts }
  );
}

const setC = (o, c) => { o[0] = c[0]; o[1] = c[1]; o[2] = c[2]; };
const lerpC = (o, a, b, t) => {
  o[0] = a[0] + (b[0] - a[0]) * t;
  o[1] = a[1] + (b[1] - a[1]) * t;
  o[2] = a[2] + (b[2] - a[2]) * t;
};

class BirthdayScenes {
  constructor() {
    this.photo = null;
    this.photoCanvas = document.createElement('canvas');
    this.photoCtx = this.photoCanvas.getContext('2d', { willReadFrequently: true });
    this._buildConfetti();
  }

  loadPhoto(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        // Make sure pixels are readable (file:// pages taint the canvas)
        try {
          const c = document.createElement('canvas');
          c.width = 2; c.height = 2;
          const x = c.getContext('2d');
          x.drawImage(img, 0, 0, 2, 2);
          x.getImageData(0, 0, 1, 1);
          this.photo = img;
          resolve(true);
        } catch (_) {
          resolve(false);
        }
      };
      img.onerror = () => resolve(false);
      img.src = src;
    });
  }

  _buildConfetti() {
    this.confetti = [];
    const chars = ['♥', '✦', '*', '•', '+', '❀', '~', '♥'];
    const colors = ['#ff9ebb', '#ffd166', '#9be8c2', '#a8c8ff', '#ffb3c6', '#d0b3ff', '#ffffff', '#ff7aa2'];
    for (let i = 0; i < 320; i++) {
      const a = hash(i * 7 + 1) * TAU;
      const sp = 0.6 + hash(i * 7 + 2) * 2.2;
      this.confetti.push({
        t0: hash(i * 7 + 3) * 0.9,
        x0: (hash(i * 7 + 4) - 0.5) * 0.9,
        z0: (hash(i * 7 + 5) - 0.5) * 0.9,
        vx: Math.cos(a) * sp,
        vz: Math.sin(a) * sp,
        vy: 2.6 + hash(i * 7 + 6) * 3.0,
        sway: hash(i * 7 + 8) * TAU,
        ch: chars[i % chars.length],
        color: colors[(i * 5) % colors.length],
      });
    }
  }

  list() {
    const scenes = [
      { name: 'cake', duration: 10, overlap: 1.0, render: (E, t, spin) => this.cake(E, t, spin ?? t) },
      { name: 'gift', duration: 9.5, overlap: 1.4, render: (E, t) => this.gift(E, t) },
      { name: 'rose', duration: 11.5, overlap: 1.6, render: (E, t) => this.rose(E, t) },
    ];
    if (this.photo) scenes.push({ name: 'photo', duration: 9.5, render: (E, t) => this.photoScene(E, t) });
    return scenes;
  }

  // =========================================================
  // 1. Pastel-blue birthday cake with 5 candles
  // =========================================================
  // t drives the story (caption, burst); spin drives rotation/flicker so the cake can wait for a tap
  cake(E, t, spin = t) {
    E.setCamera(0.5 + spin * 0.38, 0.4, { scale: 0.64, y: 0.42 });
    E.backShade = 1;
    E.rimWhite = 0.9; // white outline along the cake's edges

    // pastel-blue palette
    // (base colours are kept below 255 because lighting brightens them up to ~1.35x)
    const BLUE1 = [96, 158, 218];
    const BLUE2 = [122, 180, 230];
    const CREAM = [250, 252, 255]; // white trim: drips, rosettes, pearls
    const TOPC = [138, 190, 236]; // tier tops: pale blue frosting
    const SILK = [228, 240, 255];
    const GOLD = [255, 214, 130];
    const STAND = [160, 188, 220]; // silver-blue glass stand

    // --- glass-white cake stand ---
    cylinder(E, 0.62, -1.42, -1.36, (a, y, o) => setC(o, STAND), STAND);
    cylinder(E, 0.16, -1.36, -1.06, (a, y, o) => setC(o, STAND));
    cylinder(E, 1.3, -1.06, -0.99, (a, y, o) => setC(o, [175, 200, 228]), [168, 196, 228]);

    // buttercream texture: soft palette-knife strokes
    const cream = (base, a, y, o) => {
      const k = 1 + 0.05 * Math.sin(a * 38 + y * 5) + 0.03 * Math.sin(a * 9 - y * 11);
      o[0] = base[0] * k; o[1] = base[1] * k; o[2] = base[2] * k;
    };
    // white ganache drips with rounded tips
    const makeDrips = (n, seed) => {
      const list = [];
      for (let i = 0; i < n; i++) {
        list.push({ a: (i / n) * TAU + hash(seed + i) * 0.15, len: 0.09 + 0.2 * hash(seed + i * 3 + 1) });
      }
      return list;
    };
    const drips1 = this._drips1 || (this._drips1 = makeDrips(24, 31));
    const drips2 = this._drips2 || (this._drips2 = makeDrips(18, 77));
    const dripLen = (drips, n, a) => {
      const w = 0.075;
      const i = Math.round((((a % TAU) + TAU) % TAU) / TAU * n) % n;
      let best = 0.045;
      for (const j of [i - 1, i, i + 1]) {
        const d = drips[(j + n) % n];
        let da = Math.abs(a - d.a) % TAU;
        if (da > Math.PI) da = TAU - da;
        if (da < w) best = Math.max(best, 0.045 + d.len * Math.sqrt(1 - (da / w) * (da / w)));
      }
      return best;
    };

    // --- bottom tier ---
    const T1 = -0.2, R1 = 1.12;
    cylinder(E, R1, -0.99, T1, (a, y, o) => {
      if (y > T1 - dripLen(drips1, 24, a)) setC(o, CREAM);
      else if (y > -0.82 && y < -0.7) setC(o, SILK); // satin ribbon band
      else cream(BLUE1, a, y, o);
    }, TOPC);
    for (const d of drips1) {
      sphere(E, Math.cos(d.a) * (R1 + 0.005), T1 - 0.045 - d.len, Math.sin(d.a) * (R1 + 0.005), 0.032, CREAM);
    }
    // satin bow on the ribbon band (front)
    for (const sd of [-1, 1]) sphere(E, Math.cos(sd * 0.09) * (R1 + 0.03), -0.76, Math.sin(sd * 0.09) * (R1 + 0.03), 0.06, SILK);
    // pearl border at the base
    for (let i = 0; i < 34; i++) {
      const a = (i / 34) * TAU;
      sphere(E, Math.cos(a) * (R1 + 0.02), -0.95, Math.sin(a) * (R1 + 0.02), 0.05, CREAM);
    }

    // --- top tier ---
    const T2 = 0.45, R2 = 0.74;
    cylinder(E, R2, T1, T2, (a, y, o) => {
      if (y > T2 - dripLen(drips2, 18, a)) setC(o, CREAM);
      else cream(BLUE2, a, y, o);
    }, TOPC);
    for (const d of drips2) {
      sphere(E, Math.cos(d.a) * (R2 + 0.005), T2 - 0.045 - d.len, Math.sin(d.a) * (R2 + 0.005), 0.028, CREAM);
    }

    // piped rosettes: a swirl of small cream dollops
    const rosette = (x, y, z, r, col) => {
      sphere(E, x, y + r * 0.35, z, r * 0.62, col);
      for (let k = 0; k < 5; k++) {
        const ak = (k / 5) * TAU;
        sphere(E, x + Math.cos(ak) * r * 0.62, y + 0.0, z + Math.sin(ak) * r * 0.62, r * 0.45, col);
      }
    };
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * TAU + 0.1;
      rosette(Math.cos(a) * (R1 - 0.08), T1 + 0.02, Math.sin(a) * (R1 - 0.08), 0.085, CREAM);
    }
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * TAU;
      const x = Math.cos(a) * (R2 - 0.09), z = Math.sin(a) * (R2 - 0.09);
      rosette(x, T2 + 0.02, z, 0.075, i % 3 ? CREAM : [150, 200, 240]);
      sphere(E, x, T2 + 0.1, z, 0.025, [240, 170, 200]); // tiny pink pearl on each rosette
    }
    // gold sprinkles on the top
    for (let i = 0; i < 18; i++) {
      const a = hash(i * 5 + 3) * TAU, r = 0.12 + hash(i * 5 + 4) * 0.4;
      sphere(E, Math.cos(a) * r, T2 + 0.012, Math.sin(a) * r, 0.02, GOLD, { emissive: 0.2 });
    }

    // --- candles with real teardrop flames ---
    const spots = [[0, 0]];
    for (let k = 0; k < 4; k++) spots.push([Math.cos(k * TAU / 4 + 0.8) * 0.34, Math.sin(k * TAU / 4 + 0.8) * 0.34]);
    const ctop = T2 + 0.5;
    spots.forEach(([cx, cz], k) => {
      const c = k % 2 ? [170, 208, 240] : [205, 228, 250];
      cylinder(E, 0.034, T2, ctop, (a, y, o) => setC(o, Math.sin(a + y * 34) > 0 ? [255, 255, 255] : c), [250, 250, 255], cx, cz);
      cylinder(E, 0.006, ctop, ctop + 0.035, (a, y, o) => setC(o, [60, 50, 45]), null, cx, cz); // wick
    });
    spots.forEach(([cx, cz], k) => {
      const fl = 0.9 + 0.1 * Math.sin(spin * 17 + k * 2.1) + 0.06 * Math.sin(spin * 29 + k);
      const sway = Math.sin(spin * 7 + k * 1.7) * 0.012;
      const H = 0.16 * fl, R = 0.036;
      const base = ctop + 0.015;
      surface(E, TAU * R * E.ppu + 6, H * E.ppu + 4, (u, v, o) => {
        const ang = u * TAU;
        const r = R * Math.pow(Math.sin(Math.PI * Math.min(1, v * 1.15)), 0.75) * (1 - 0.5 * v);
        o[0] = cx + Math.cos(ang) * r + sway * v * v * 3;
        o[1] = base + v * H;
        o[2] = cz + Math.sin(ang) * r;
      }, (u, v, o) => {
        if (v < 0.18) lerpC(o, [120, 170, 255], [255, 200, 110], v / 0.18);
        else lerpC(o, [255, 205, 110], [255, 252, 225], (v - 0.18) / 0.82);
        return 0.85;
      }, { flip: true });
      E.glow(cx + sway, base + H * 0.5, cz, 0.12 * fl, 0.14 * fl, 255, 170, 80, 0.45);
    });

    E.setCaption('Happy Birthday Gia Thy <3', smooth(2.0, 4.2, t), 1 - smooth(8.6, 9.4, t));
    return {
      assemble: 1 - clamp01(t / 1.7),
      burst: smooth(8.9, 10, t),
      // soft glow like the rose, flickering with the candles
      bloom: 0.42 * smooth(0.8, 2.6, t) * (1 - smooth(8.7, 9.6, t)) * (0.9 + 0.1 * Math.sin(spin * 13)),
    };
  }

  // =========================================================
  // 2. Pink gift box: ribbon pulled away, lid pops, confetti
  // =========================================================
  gift(E, t) {
    const pull = smooth(2.7, 4.3, t);
    const open = smooth(4.2, 5.3, t);
    const bounce = t > 1.6 && t < 2.7 ? Math.abs(Math.sin((t - 1.6) * 9)) * 0.05 * (1 - (t - 1.6) / 1.1) : 0;
    const yaw = 0.65 + t * 0.32;
    E.setCamera(yaw, 0.4, { scale: 0.82, y: 0.02 + bounce - open * 0.15 });
    E.backShade = 0.55;

    const PINK = [246, 138, 178];
    const RIB = [250, 250, 255];
    const ribK = 1; // the white ribbon bands stay on the box
    const B = 0.78, yb0 = -0.92, yb1 = 0.36;
    const band = 0.15;
    const ribbonCol = (o, on) => (on ? lerpC(o, PINK, RIB, ribK) : setC(o, PINK));
    const d = E.ppu;
    const n = 2 * B * d + 2, m = (yb1 - yb0) * d + 2;

    // Body: 4 walls (inside walls become visible once the lid flies away) + floor
    surface(E, n, m, (u, v, o) => { o[0] = -B + 2 * B * u; o[1] = mix(yb0, yb1, v); o[2] = B; },
      (u, v, o) => ribbonCol(o, Math.abs(-B + 2 * B * u) < band), { normal: [0, 0, 1] });
    surface(E, n, m, (u, v, o) => { o[0] = -B + 2 * B * u; o[1] = mix(yb0, yb1, v); o[2] = -B; },
      (u, v, o) => ribbonCol(o, Math.abs(-B + 2 * B * u) < band), { normal: [0, 0, -1] });
    surface(E, n, m, (u, v, o) => { o[0] = B; o[1] = mix(yb0, yb1, v); o[2] = -B + 2 * B * u; },
      (u, v, o) => ribbonCol(o, Math.abs(-B + 2 * B * u) < band), { normal: [1, 0, 0] });
    surface(E, n, m, (u, v, o) => { o[0] = -B; o[1] = mix(yb0, yb1, v); o[2] = -B + 2 * B * u; },
      (u, v, o) => ribbonCol(o, Math.abs(-B + 2 * B * u) < band), { normal: [-1, 0, 0] });
    if (open > 0) {
      surface(E, n, n, (u, v, o) => { o[0] = -B + 2 * B * u; o[1] = yb0 + 0.02; o[2] = -B + 2 * B * v; },
        (u, v, o) => setC(o, [120, 50, 80]), { normal: [0, 1, 0] });
    }

    // Lid (flies up, tilts and drifts right)
    const sr = E.screenRight();
    const tilt = open * 0.9;
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    const LB = 0.84, ly0 = 0.36, ly1 = 0.64, lmid = 0.5;
    const lid = (x, y, z, o) => {
      const yy = y - lmid;
      const x1 = x * ct - yy * st;
      const y1 = x * st + yy * ct;
      o[0] = x1 + sr[0] * open * 1.4;
      o[1] = y1 + lmid + open * 2.2;
      o[2] = z + sr[2] * open * 1.4;
    };
    if (open < 0.999) {
      const ln = 2 * LB * d + 2, lm = (ly1 - ly0) * d + 2;
      surface(E, ln, ln, (u, v, o) => lid(-LB + 2 * LB * u, ly1, -LB + 2 * LB * v, o),
        (u, v, o) => ribbonCol(o, Math.abs(-LB + 2 * LB * u) < band || Math.abs(-LB + 2 * LB * v) < band), { flip: true });
      surface(E, ln, lm, (u, v, o) => lid(-LB + 2 * LB * u, mix(ly0, ly1, v), LB, o),
        (u, v, o) => ribbonCol(o, Math.abs(-LB + 2 * LB * u) < band));
      surface(E, ln, lm, (u, v, o) => lid(-LB + 2 * LB * u, mix(ly0, ly1, v), -LB, o),
        (u, v, o) => ribbonCol(o, Math.abs(-LB + 2 * LB * u) < band), { flip: true });
      surface(E, ln, lm, (u, v, o) => lid(LB, mix(ly0, ly1, v), -LB + 2 * LB * u, o),
        (u, v, o) => ribbonCol(o, Math.abs(-LB + 2 * LB * u) < band), { flip: true });
      surface(E, ln, lm, (u, v, o) => lid(-LB, mix(ly0, ly1, v), -LB + 2 * LB * u, o),
        (u, v, o) => ribbonCol(o, Math.abs(-LB + 2 * LB * u) < band));
    }

    // Bow: two ribbon loops + knot + tails. When pulled, two glowing ribbons stream out of the knot,
    // twisting and fluttering diagonally down to the left and right (in front of the box),
    // each carrying its shrinking bow loop at the tip.
    if (pull < 0.995) {
      const ky = 0.7;
      const fw = [-sr[2], 0, sr[0]]; // horizontal direction pointing toward the viewer
      const reach = easeOut(pull) * 3.8; // how far the ribbon tips have travelled
      const DROP = 0.85, TOWARD = 0.45; // diagonal: down and slightly toward the camera
      const EDGE = 1.05; // distance from the knot to past the lid edge (lid is ~0.84 wide, rotated)
      // point on ribbon s at distance L from the knot (screen-aligned so it always reads left / right)
      const path = (sd, L, o) => {
        const flutter = Math.sin(L * 3.2 - t * 9 + sd) * 0.07 * Math.min(1, L);
        // slide across the lid top first, then spill over the edge and fall away diagonally
        const over = Math.max(0, L - EDGE);
        const lift = 0.04 * Math.sin(Math.min(1, L / EDGE) * Math.PI);
        o[0] = sr[0] * sd * L + fw[0] * over * TOWARD;
        o[1] = ky + lift - over * DROP + flutter * Math.min(1, over * 2);
        o[2] = sr[2] * sd * L + fw[2] * over * TOWARD;
      };
      const tiltA = 0.55;
      const bs = 1 - pull * 0.6;
      for (const sd of [-1, 1]) {
        path(sd, reach, POS);
        const ex = POS[0], ey = POS[1], ez = POS[2];
        surface(E, 1.6 * TAU * 0.3 * d + 6, 0.26 * d + 2, (u, v, o) => {
          const a = u * TAU;
          const p = 0.34 * (1 - Math.cos(a));
          const q = 0.2 * Math.sin(a);
          const X = sd * (p * Math.cos(tiltA) - q * Math.sin(tiltA)) * bs;
          const Y = (p * Math.sin(tiltA) + q * Math.cos(tiltA)) * bs;
          const Z = (v - 0.5) * 0.26 * bs + 0.04 * Math.sin(a) * sd;
          o[0] = ex + sr[0] * X + fw[0] * Z;
          o[1] = ey + Y;
          o[2] = ez + sr[2] * X + fw[2] * Z;
        }, (u, v, o) => { lerpC(o, RIB, [255, 175, 205], Math.abs(v - 0.5) * 1.4); return pull > 0 ? 0.25 : 0; });

        if (reach > 0.02) {
          // twisting satin strip from the knot to the loop
          surface(E, reach * d * 1.3 + 4, 0.18 * d + 3, (u, v, o) => {
            const L = reach * u;
            path(sd, L, o);
            const tw = L * 2.6 + t * 2 + sd;
            const w = (v - 0.5) * 0.17;
            o[0] += fw[0] * Math.sin(tw) * w;
            o[1] += Math.cos(tw) * w;
            o[2] += fw[2] * Math.sin(tw) * w;
          }, (u, v, o) => {
            lerpC(o, RIB, [255, 168, 202], Math.abs(v - 0.5) * 1.5);
            return 0.35;
          });
          // sparkle trailing behind the flying loop
          E.glow(ex, ey + 0.1, ez, 0.16, 0.12, 255, 230, 245, 0.6 * (1 - pull));
        }
      }
      // knot shrinks away as the ribbon comes undone
      if (pull < 0.5) sphere(E, 0, ky + 0.02, 0, 0.11 * (1 - pull / 0.5), [245, 242, 255], { emissive: 0.15 });
      if (pull < 0.05) {
        for (const sd of [-1, 1]) {
          surface(E, 0.6 * d + 2, 0.16 * d + 2, (u, v, o) => {
            o[0] = sd * (0.06 + 0.5 * u) + (v - 0.5) * 0.14;
            o[1] = 0.655 + 0.01 * Math.sin(u * 6);
            o[2] = 0.06 + 0.5 * u - (v - 0.5) * 0.14 * sd;
          }, (u, v, o) => setC(o, RIB), { normal: [0, 1, 0] });
        }
      }
    }

    // Light pouring out of the open box
    if (open > 0.02) {
      const g = open * (0.85 + 0.15 * Math.sin(t * 7));
      E.glow(0, yb1 + 0.12, 0, 1.0 * g, 0.34 * g, 255, 218, 175, 0.75);
      E.glow(0, yb1 + 0.65, 0, 0.6 * g, 0.65 * g, 255, 190, 215, 0.4);
    }

    // Confetti burst
    const endFade = 1 - smooth(8.3, 9.5, t);
    if (t > 4.5) {
      for (const c of this.confetti) {
        const tau = t - 4.5 - c.t0;
        if (tau <= 0) continue;
        const x = c.x0 + c.vx * tau + Math.sin(tau * 3 + c.sway) * 0.12;
        const y = yb1 + c.vy * tau - 1.9 * tau * tau;
        const z = c.z0 + c.vz * tau;
        const [px, py] = E.project(x, y, z);
        const a = clamp01(1.2 - tau / 3.2) * endFade;
        E.addOverlay(px, py, c.ch, c.color, a);
      }
    }

    return {
      assemble: 1 - clamp01(t / 1.4),
      bloom: 0.75 * smooth(0.6, 2.2, t) * (1 - smooth(7.6, 9.2, t)) * (0.85 + 0.15 * Math.sin(t * 2.5)), // soft glow like the rose
      dissolve: smooth(7.6, 9.5, t),
      wind: [0.25, -1.1],
    };
  }

  // =========================================================
  // 3. Rose blooming from a glowing seed, then blown away by the wind
  // =========================================================
  rose(E, t) {
    const grow = easeOut(smooth(0.4, 3.2, t));
    const bloom = smooth(0.9, 5.6, t);
    const sway = Math.sin(t * 0.9) * 0.05;
    E.setCamera(t * 0.45, 0.78 + sway, { scale: 0.1 + 1.2 * grow, y: -0.26 });
    E.backShade = 0.8;
    const d = E.ppu * Math.max(0.35, grow);

    // seed of light
    const seed = 1 - smooth(1.6, 2.6, t);
    if (seed > 0) {
      const pulse = 0.85 + 0.15 * Math.sin(t * 10);
      E.glow(0, 0.3, 0, 0.07 * pulse / (0.08 + grow), 0.07 * pulse / (0.08 + grow), 255, 230, 240, seed);
    }

    // stamen (lingers longest when the wind blows)
    // golden stamen: a glowing core ringed by little anthers, raised so it shows in the open centre
    sphere(E, 0, 0.2, 0, 0.12, [255, 196, 80], { tag: 1, emissive: 0.3 });
    const stamenOpen = smooth(2.5, 5.5, t);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU + t * 0.2;
      const rr = 0.1 + 0.07 * stamenOpen;
      sphere(E, Math.cos(a) * rr, 0.27 + 0.03 * Math.sin(i * 2.3), Math.sin(a) * rr, 0.035,
        i % 2 ? [255, 232, 120] : [255, 176, 60], { tag: 1, emissive: 0.35 });
    }
    E.glow(0, 0.32, 0, 0.16, 0.12, 255, 210, 110, 0.55 * stamenOpen, 1);

    const DEEP = [200, 46, 102], MID = [248, 122, 168], TIP = [255, 222, 236];
    const P = 21;
    const steps = 12;
    const rhoA = new Float32Array(steps + 1);
    const hA = new Float32Array(steps + 1);

    const buildPetal = (theta, L, W, phi, curl, r0, h0) => {
      rhoA[0] = r0; hA[0] = h0;
      for (let s = 1; s <= steps; s++) {
        const uu = (s - 0.5) / steps;
        const a = phi * (0.35 + 0.65 * uu) + curl * uu * uu;
        rhoA[s] = rhoA[s - 1] + Math.sin(a) * (L / steps);
        hA[s] = hA[s - 1] + Math.cos(a) * (L / steps);
      }
    };
    const petalPos = (theta, L, W, spread, flare, u, v, o) => {
      const f = u * steps;
      const i = Math.min(steps - 1, f | 0);
      const fr = f - i;
      const rho = mix(rhoA[i], rhoA[i + 1], fr);
      const h = mix(hA[i], hA[i + 1], fr);
      const vv = v * 2 - 1;
      const wid = W * Math.pow(Math.sin(Math.PI * Math.min(0.985, 0.1 + 0.9 * u)), 0.6);
      const ang = theta + vv * wid * spread / (0.25 + rho);
      const rr = rho + flare * L * vv * vv;
      o[0] = Math.cos(ang) * rr;
      o[1] = h - 0.06 * L * vv * vv;
      o[2] = Math.sin(ang) * rr;
    };

    // green sepals underneath
    const leafOpen = smooth(0.6, 3.5, t);
    for (let k = 0; k < 5; k++) {
      const th = (k / 5) * TAU + 0.4;
      const L = 1.05;
      buildPetal(th, L, 0.32, 0.6 + 1.25 * leafOpen, 0.25 * leafOpen, 0.05, -0.05);
      surface(E, L * d * 1.2 + 4, 0.5 * d + 4,
        (u, v, o) => petalPos(th, L, 0.32, 1.0, 0.04, u, v, o),
        (u, v, o) => lerpC(o, [46, 120, 70], [140, 214, 140], u * 0.8 + Math.abs(v - 0.5) * 0.3));
    }

    for (let k = P - 1; k >= 0; k--) {
      const ord = k / (P - 1); // 0 = inner, 1 = outer
      const theta = k * 2.39996 + 0.3;
      const L = 0.4 + 0.72 * Math.pow(ord, 0.85);
      const W = 0.5 + 0.4 * ord;
      const op = easeOut(bloom * 1.55 - (1 - ord) * 0.55);
      const phi = 0.06 + 0.1 * ord + (0.42 + 0.7 * ord) * op; // inner petals open enough to reveal the stamen
      const curl = (0.2 + 0.55 * ord) * op;
      const spread = 1.5 - 0.7 * ord;
      const flare = 0.05 + 0.12 * ord * op;
      buildPetal(theta, L, W, phi, curl, 0.03 + 0.06 * ord, -0.08 * ord);
      surface(E, L * d * 1.25 + 4, L * W * d * 1.6 + 4,
        (u, v, o) => petalPos(theta, L, W, spread, flare, u, v, o),
        (u, v, o) => {
          const edge = Math.abs(v * 2 - 1);
          const c = clamp01(u * 0.8 + edge * edge * 0.35 - (1 - ord) * 0.22);
          if (c < 0.5) lerpC(o, DEEP, MID, c / 0.5);
          else lerpC(o, MID, TIP, (c - 0.5) / 0.5);
        });
    }

    // soft luminous glow around the flower, breathing gently; fades as the wind blows it away
    const shine = smooth(0.8, 3.5, t) * (1 - smooth(9.2, 10.8, t)) * (0.85 + 0.15 * Math.sin(t * 2.5));

    return {
      bloom: shine,
      dissolve: smooth(8.6, 11.3, t),
      wind: [1, -0.2],
      windOrderX: 1,
    };
  }

  // =========================================================
  // 4. Photo memory (assets/2.jpg) as colour ASCII with slow zoom
  // =========================================================
  photoScene(E, t) {
    const img = this.photo;
    const cols = E.cols, rows = E.rows;
    const pc = this.photoCanvas;
    if (pc.width !== cols || pc.height !== rows) { pc.width = cols; pc.height = rows; }
    const ctx = this.photoCtx;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, cols, rows);

    const ia = img.width / img.height;
    const sa = E.vw / E.vh;
    let wpx, hpx;
    if (sa >= 1) { // cover on landscape screens, keep a small margin
      wpx = E.vw * 0.96; hpx = wpx / ia;
      if (hpx < E.vh * 0.92) { hpx = E.vh * 0.92; wpx = hpx * ia; }
    } else { // contain on portrait phones
      wpx = E.vw * 0.98; hpx = wpx / ia;
    }
    // never fully still: slow "breathing" zoom plus a gentle drifting pan (Ken Burns style)
    const zoom = 1 + 0.05 * easeOut(t / 4) + 0.035 * Math.sin(t * 0.42);
    const panX = Math.sin(t * 0.23) * cols * 0.018;
    const panY = Math.cos(t * 0.17) * rows * 0.012;
    const wc = (wpx / E.cellW) * zoom, hc = (hpx / E.cellH) * zoom;
    ctx.drawImage(img, (cols - wc) / 2 + panX, (rows - hc) / 2 - rows * 0.02 + panY, wc, hc);
    const data = ctx.getImageData(0, 0, cols, rows).data;

    // warm light leak sweeping across every 7s, plus a soft shimmering ripple over the glyphs
    const leakPos = -0.35 + ((t % 7) / 7) * 1.9;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const p = (r * cols + c) * 4;
        let R = data[p], G = data[p + 1], Bc = data[p + 2];
        const leak = Math.max(0, 1 - Math.abs(c / cols * 0.75 + r / rows * 0.45 - leakPos) / 0.25) * 0.35;
        R += 90 * leak; G += 60 * leak; Bc += 25 * leak;
        const ripple = 1 + 0.13 * Math.sin(t * 1.9 - (c + r * 1.7) * 0.11) + 0.05 * Math.sin(t * 3.1 + c * 0.7 + r * 1.3);
        const lum = ((0.299 * R + 0.587 * G + 0.114 * Bc) / 255) * ripple;
        if (lum < 0.07) continue;
        E.setCell(c, r, Math.min(1, Math.pow(lum, 0.85) * 1.05), R * 1.1 * ripple + 6, G * 1.03 * ripple + 2, Bc * 0.95 * ripple);
      }
    }

    // sparkles and little hearts drifting up over the photo, forever
    const W = E.vw, H = E.vh;
    const appear = smooth(1.5, 3.5, t);
    for (let i = 0; i < 40; i++) {
      const sp = 0.025 + hash(i * 3 + 11) * 0.05;
      const y = 1.05 - ((hash(i * 3 + 12) + t * sp) % 1.1);
      const x = hash(i * 3 + 13) + Math.sin(t * 0.9 + i) * 0.012;
      const tw = 0.5 + 0.5 * Math.sin(t * (1.5 + hash(i) * 2) + i);
      const a = Math.sin(clamp01(y) * Math.PI) * (0.35 + 0.55 * tw) * appear;
      E.addOverlay(x * W, y * H, i % 4 === 0 ? '♥' : i % 2 ? '✦' : '·', i % 3 ? '#ffd1df' : '#ffe3a8', a);
    }

    return {
      assemble: 1 - clamp01(t / 1.8),
      stars: 0.5,
    };
  }
}
