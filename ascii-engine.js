/**
 * ASCII 3D Engine
 * - Point-cloud renderer with a per-cell z-buffer (donut.c style), so every scene is true 3D.
 * - Each frame: scene plots surface points -> engine shades them -> draws one glyph per cell.
 * - Built-in transitions: assemble (particles fly in), dissolve (blown away by wind), burst (explode outward).
 */
class AsciiEngine {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.ramp = ' .,-~:;=!*#$@';
    this.sparkChars = ['·', '.', '•', '·', '*', '.', '✦', '·'];
    this.overlay = [];
    this.caption = null;

    // Key light (normalized) + half vector for specular
    const L = [-0.45, 0.62, 0.64];
    const ln = Math.hypot(L[0], L[1], L[2]);
    this.L = L.map((v) => v / ln);
    const H = [this.L[0], this.L[1], this.L[2] + 1];
    const hn = Math.hypot(H[0], H[1], H[2]);
    this.H = H.map((v) => v / hn);

    this.setCamera(0, 0);
    this.resize();
  }

  static hash(i) {
    const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    this.vw = vw;
    this.vh = vh;
    this.canvas.width = Math.floor(vw * dpr);
    this.canvas.height = Math.floor(vh * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const targetCell = Math.max(5.2, vw / 200);
    this.cols = Math.max(40, Math.floor(vw / targetCell));
    this.cellW = vw / this.cols;
    this.cellH = this.cellW * 1.62;
    this.rows = Math.max(24, Math.floor(vh / this.cellH));
    this.offY = (vh - this.rows * this.cellH) / 2;
    this.fontPx = Math.max(7, this.cellW / 0.6);

    // World-unit size in pixels and sampling density (points per world unit)
    this.unit = Math.min(vw, vh * 1.2) * 0.27;
    this.ppu = (this.unit / this.cellW) * 1.25;

    const N = this.cols * this.rows;
    this.N = N;
    this.zbuf = new Float32Array(N);
    this.lum = new Float32Array(N);
    this.cr = new Uint8ClampedArray(N);
    this.cg = new Uint8ClampedArray(N);
    this.cb = new Uint8ClampedArray(N);
    this.tag = new Uint8Array(N);

    this.seedX = new Float32Array(N);
    this.seedY = new Float32Array(N);
    this.seedO = new Float32Array(N);
    this.seedP = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = AsciiEngine.hash(i * 3 + 1) * Math.PI * 2;
      const d = 0.35 + 0.65 * AsciiEngine.hash(i * 3 + 2);
      this.seedX[i] = Math.cos(a) * d;
      this.seedY[i] = Math.sin(a) * d;
      this.seedO[i] = AsciiEngine.hash(i * 7 + 5);
      this.seedP[i] = AsciiEngine.hash(i * 11 + 9) * 10;
    }

    this.stars = [];
    const starCount = Math.round((this.cols * this.rows) / 110);
    for (let i = 0; i < starCount; i++) {
      this.stars.push({
        x: AsciiEngine.hash(i * 5 + 101) * vw,
        y: AsciiEngine.hash(i * 5 + 102) * vh,
        ph: AsciiEngine.hash(i * 5 + 103) * Math.PI * 2,
        sp: 0.6 + AsciiEngine.hash(i * 5 + 104) * 1.8,
        pink: AsciiEngine.hash(i * 5 + 105) > 0.7,
      });
    }
  }

  // ===== Camera =====
  setCamera(yaw, pitch, opts = {}) {
    this.cyw = Math.cos(yaw);
    this.syw = Math.sin(yaw);
    this.cpt = Math.cos(pitch);
    this.spt = Math.sin(pitch);
    this.camScale = opts.scale ?? 1;
    this.camX = opts.x ?? 0;
    this.camY = opts.y ?? 0;
    this.camDist = opts.dist ?? 6;
  }

  /** Screen-space "right" direction expressed in world coordinates (ignores pitch). */
  screenRight() {
    return [this.cyw, 0, this.syw];
  }

  beginFrame() {
    this.backShade = 0.72;
    this.rimWhite = 0;
    this.zbuf.fill(-1e9);
    this.lum.fill(-1);
    this.tag.fill(0);
    this.overlay.length = 0;
    this.caption = null;
  }

  /** World -> screen px. Returns [px, py, depth, perspective] */
  project(x, y, z) {
    const s = this.camScale;
    x *= s; y *= s; z *= s;
    const x1 = x * this.cyw + z * this.syw;
    const z1 = -x * this.syw + z * this.cyw;
    const y2 = y * this.cpt - z1 * this.spt;
    const z2 = y * this.spt + z1 * this.cpt;
    const f = this.camDist / (this.camDist - z2);
    return [
      this.vw / 2 + (x1 + this.camX) * this.unit * f,
      this.vh / 2 - (y2 + this.camY) * this.unit * f,
      z2,
      f,
    ];
  }

  /** Plot one shaded surface point. Normals need not be normalized. */
  plot(x, y, z, nx, ny, nz, r, g, b, tag = 0, emissive = 0) {
    const s = this.camScale;
    x *= s; y *= s; z *= s;
    const cy = this.cyw, sy = this.syw, cp = this.cpt, sp = this.spt;
    const x1 = x * cy + z * sy;
    const z1 = -x * sy + z * cy;
    const y2 = y * cp - z1 * sp;
    const z2 = y * sp + z1 * cp;
    const f = this.camDist / (this.camDist - z2);
    const px = this.vw / 2 + (x1 + this.camX) * this.unit * f;
    const py = this.vh / 2 - (y2 + this.camY) * this.unit * f;
    const col = (px / this.cellW) | 0;
    const row = ((py - this.offY) / this.cellH) | 0;
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows || px < 0 || py < this.offY) return;
    const idx = row * this.cols + col;
    if (z2 <= this.zbuf[idx]) return;
    this.zbuf[idx] = z2;

    // Rotate normal
    let n1x = nx * cy + nz * sy;
    const n1z = -nx * sy + nz * cy;
    let n2y = ny * cp - n1z * sp;
    let n2z = ny * sp + n1z * cp;
    const nl = Math.hypot(n1x, n2y, n2z) || 1;
    n1x /= nl; n2y /= nl; n2z /= nl;
    let back = 1;
    if (n2z < 0) { // two-sided surfaces: light the visible side, slightly darker
      n1x = -n1x; n2y = -n2y; n2z = -n2z;
      back = this.backShade;
    }
    const L = this.L, H = this.H;
    // key light + soft fill light from the right
    const diff = Math.min(1, Math.max(0, n1x * L[0] + n2y * L[1] + n2z * L[2]) + 0.38 * Math.max(0, n1x * 0.7 + n2y * 0.1 + n2z * 0.7));
    const sh = Math.max(0, n1x * H[0] + n2y * H[1] + n2z * H[2]);
    const spec = Math.pow(sh, 40) * 0.6;
    const rim = Math.pow(1 - n2z, 3) * 0.25;
    const light = (0.34 + 0.76 * diff + rim) * back + emissive;
    this.lum[idx] = Math.min(1, (0.2 + 0.66 * diff + 0.4 * spec + rim) * back + emissive);
    // optional white rim light along silhouettes (per scene via this.rimWhite)
    const rw = this.rimWhite > 0 ? this.rimWhite * Math.pow(1 - n2z, 2.2) : 0;
    this.cr[idx] = r * light + 255 * spec * 0.55 + (255 - r * light) * rw;
    this.cg[idx] = g * light + 255 * spec * 0.55 + (255 - g * light) * rw;
    this.cb[idx] = b * light + 255 * spec * 0.55 + (255 - b * light) * rw;
    if (rw > 0) this.lum[idx] = Math.min(1, this.lum[idx] + rw * 0.5);
    this.tag[idx] = tag;
  }

  /** Set a cell directly (used for photos). */
  setCell(col, row, lum, r, g, b, depth = 0) {
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return;
    const idx = row * this.cols + col;
    if (depth <= this.zbuf[idx]) return;
    this.zbuf[idx] = depth;
    this.lum[idx] = lum;
    this.cr[idx] = r;
    this.cg[idx] = g;
    this.cb[idx] = b;
    this.tag[idx] = 0;
  }

  /** Glowing elliptical blob (flames, light, sparkles) centred on a world point. */
  glow(x, y, z, rx, ry, r, g, b, intensity = 1, tag = 0) {
    const [px, py, depth, f] = this.project(x, y, z);
    const ccol = px / this.cellW;
    const crow = (py - this.offY) / this.cellH;
    // rx / ry are world units -> convert to cells
    const rxc = Math.max(0.6, (rx * this.unit * f * this.camScale) / this.cellW);
    const ryc = Math.max(0.6, (ry * this.unit * f * this.camScale) / this.cellH);
    const c0 = Math.floor(ccol - rxc), c1 = Math.ceil(ccol + rxc);
    const r0 = Math.floor(crow - ryc), r1 = Math.ceil(crow + ryc);
    for (let row = r0; row <= r1; row++) {
      if (row < 0 || row >= this.rows) continue;
      for (let col = c0; col <= c1; col++) {
        if (col < 0 || col >= this.cols) continue;
        const dx = (col + 0.5 - ccol) / rxc;
        const dy = (row + 0.5 - crow) / ryc;
        const d = dx * dx + dy * dy;
        if (d > 1) continue;
        const k = (1 - Math.sqrt(d)) * intensity;
        const idx = row * this.cols + col;
        if (this.zbuf[idx] > depth + 0.4) continue;
        if (this.lum[idx] >= 0) {
          // additive blend over existing surface
          this.cr[idx] += r * k;
          this.cg[idx] += g * k;
          this.cb[idx] += b * k;
          this.lum[idx] = Math.min(1, this.lum[idx] + k);
        } else {
          this.lum[idx] = Math.min(1, k);
          this.cr[idx] = r * (0.35 + 0.65 * k);
          this.cg[idx] = g * (0.35 + 0.65 * k);
          this.cb[idx] = b * (0.35 + 0.65 * k);
          this.zbuf[idx] = depth;
        }
        this.tag[idx] = tag;
      }
    }
  }

  addOverlay(px, py, ch, color, alpha = 1) {
    this.overlay.push({ px, py, ch, color, alpha });
  }

  setCaption(text, reveal, alpha = 1) {
    this.caption = { text, reveal, alpha };
  }

  // ===== Draw =====
  _ease(x) {
    const t = Math.max(0, Math.min(1, x));
    return 1 - Math.pow(1 - t, 3);
  }

  draw(t, fx = {}) {
    const ctx = this.ctx;
    ctx.globalAlpha = 1;
    ctx.font = `600 ${this.fontPx.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';

    // fx.layer = true draws on top of the previous scene (used while two scenes cross over)
    if (!fx.layer) {
      ctx.fillStyle = '#030305';
      ctx.fillRect(0, 0, this.vw, this.vh);
      // Twinkling star field
      const starAlpha = fx.stars ?? 1;
      if (starAlpha > 0) {
        for (const s of this.stars) {
          const a = (0.15 + 0.6 * Math.max(0, Math.sin(t * s.sp + s.ph))) * starAlpha;
          if (a < 0.05) continue;
          ctx.globalAlpha = a;
          ctx.fillStyle = s.pink ? '#ffc2d6' : '#f4f1ff';
          ctx.fillText(a > 0.55 ? '+' : '.', s.x, s.y);
        }
      }
    }

    const assemble = fx.assemble || 0;
    const dissolve = fx.dissolve || 0;
    const burst = fx.burst || 0;
    const fade = fx.fade ?? 1;
    const wx = fx.wind ? fx.wind[0] : 1;
    const wy = fx.wind ? fx.wind[1] : -0.25;
    const windOrderX = fx.windOrderX ?? 0;
    const ramp = this.ramp;
    const rampMax = ramp.length - 1;
    const cols = this.cols;
    const cw = this.cellW, ch = this.cellH;
    const sparks = this.sparkChars;

    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < cols; col++) {
        const idx = row * cols + col;
        const l = this.lum[idx];
        if (l < 0) continue;

        let px = col * cw;
        let py = this.offY + row * ch;
        let alpha = fade;
        let spark = 0;
        const sx = this.seedX[idx], sy = this.seedY[idx], so = this.seedO[idx];

        if (assemble > 0) {
          // swirl in: glowing dust spirals toward its place and condenses into the glyph
          const a = this._ease(assemble * 1.4 - so * 0.4);
          if (a > 0) {
            const ang = a * 2.4;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            const rx = sx * ca - sy * sa, ry = sx * sa + sy * ca;
            px += rx * a * cw * 30;
            py += ry * a * ch * 17;
            alpha *= 1 - a * a * 0.85; // dust stays visible while it travels
            if (a > 0.3) spark = a;
          }
        }
        if (dissolve > 0) {
          let order = so * 0.6 + (windOrderX ? (windOrderX > 0 ? 1 - col / cols : col / cols) * 0.4 : so * 0.4);
          if (this.tag[idx] === 1) order = 1.05 + so * 0.1;
          const d = this._ease(Math.max(0, Math.min(1, (dissolve * 1.75 - order) / 0.6)) * 1.0);
          if (d > 0) {
            const d2 = d * d;
            const curl = Math.sin(col * 0.19 + t * 2.6 + so * 6) * d;
            px += (wx * d2 * 55 + sx * d * 6) * cw;
            py += (wy * d2 * 32 + sy * d * 4 + curl * 2.5) * ch;
            alpha *= 1 - d * d;
            spark = Math.max(spark, d * 1.4);
          }
        }
        if (burst > 0) {
          const b = this._ease(burst * 1.25 - so * 0.25);
          if (b > 0) {
            px += sx * b * cw * 42;
            py += sy * b * ch * 24 + b * b * ch * 4;
            alpha *= 1 - b * b;
            if (b > 0.12) spark = Math.max(spark, b * 1.5);
          }
        }
        if (alpha < 0.03) continue;

        let glyph;
        if (spark > 0.25) {
          // soft dust glyphs, each particle keeps its own shape and twinkles slowly
          glyph = sparks[((this.seedP[idx] + t * 1.5) | 0) % sparks.length];
        } else {
          glyph = ramp[1 + Math.min(rampMax - 1, (l * (rampMax - 1) + 0.5) | 0)];
        }
        ctx.globalAlpha = alpha;
        if (spark > 0.25) {
          // flying dust glows a little brighter than the surface it came from
          const k = 0.4;
          ctx.fillStyle = `rgb(${(this.cr[idx] + (255 - this.cr[idx]) * k) | 0},${(this.cg[idx] + (235 - this.cg[idx]) * k) | 0},${(this.cb[idx] + (240 - this.cb[idx]) * k) | 0})`;
        } else {
          ctx.fillStyle = `rgb(${this.cr[idx]},${this.cg[idx]},${this.cb[idx]})`;
        }
        ctx.fillText(glyph, px, py);
      }
    }

    if (fx.bloom > 0) this._bloom(fx.bloom);

    for (const o of this.overlay) {
      if (o.alpha < 0.03) continue;
      ctx.globalAlpha = o.alpha;
      ctx.fillStyle = o.color;
      ctx.fillText(o.ch, o.px, o.py);
    }

    if (this.caption) this._drawCaption(t);
    ctx.globalAlpha = 1;
  }

  /** Soft light bloom: blurred copy of the frame added on top, so bright shapes glow. */
  _bloom(strength) {
    const ctx = this.ctx;
    if (!this.bloomCanvas) {
      this.bloomCanvas = document.createElement('canvas');
      this.bloomCtx = this.bloomCanvas.getContext('2d');
    }
    const bw = Math.max(1, Math.round(this.vw / 4));
    const bh = Math.max(1, Math.round(this.vh / 4));
    const bc = this.bloomCanvas, bx = this.bloomCtx;
    if (bc.width !== bw || bc.height !== bh) { bc.width = bw; bc.height = bh; }
    bx.globalCompositeOperation = 'source-over';
    bx.filter = 'none';
    bx.fillStyle = '#000';
    bx.fillRect(0, 0, bw, bh);
    bx.filter = 'blur(5px) brightness(1.5) saturate(1.3)';
    bx.drawImage(this.canvas, 0, 0, bw, bh);
    bx.filter = 'none';
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.min(1, strength);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(bc, 0, 0, this.canvas.width, this.canvas.height);
    ctx.globalAlpha = Math.min(1, strength) * 0.6;
    ctx.drawImage(bc, 0, 0, this.canvas.width, this.canvas.height);
    ctx.restore();
  }

  _drawCaption(t) {
    const { text, reveal, alpha } = this.caption;
    if (alpha <= 0.01) return;
    const ctx = this.ctx;
    const chars = Array.from(text);
    const shown = Math.floor(chars.length * Math.max(0, Math.min(1, reveal)));
    const size = Math.max(16, Math.min(40, this.vw * 0.028));
    ctx.font = `600 ${size}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const full = ctx.measureText(text).width;
    const visible = chars.slice(0, shown).join('');
    const cursor = shown < chars.length || Math.sin(t * 6) > 0 ? '▌' : ' ';
    const x = this.vw / 2 - full / 2;
    const y = this.vh * 0.86;
    ctx.textAlign = 'left';
    ctx.globalAlpha = alpha;
    ctx.shadowColor = 'rgba(255, 140, 180, 0.85)';
    ctx.shadowBlur = 18;
    const grad = ctx.createLinearGradient(x, 0, x + full, 0);
    grad.addColorStop(0, '#ffe2a8');
    grad.addColorStop(0.5, '#ffc2d6');
    grad.addColorStop(1, '#f7a8c4');
    ctx.fillStyle = grad;
    ctx.fillText(visible, x, y);
    const vwid = ctx.measureText(visible).width;
    ctx.fillStyle = '#ffe2ec';
    ctx.fillText(cursor, x + vwid + 2, y);
    ctx.shadowBlur = 0;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `600 ${this.fontPx.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
  }
}
