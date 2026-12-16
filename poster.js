/* poster.js: draws campaign posters in the style of olivernewton.uk's share image (og.jpg):
   a photo fading into near-black, mint glow top left, the star logo, a big Unbounded headline,
   and the gradient waveform with a playhead along the bottom. */
(function (root) {
  'use strict';

  const FORMATS = {
    portrait: { w: 1080, h: 1350, label: 'Post', use: 'Instagram and Facebook posts (4:5)' },
    square: { w: 1080, h: 1080, label: 'Square', use: 'Square posts and profile grids' },
    story: { w: 1080, h: 1920, label: 'Story', use: 'Stories, TikTok and WhatsApp status (9:16)' },
    landscape: { w: 1200, h: 630, label: 'Wide', use: 'Facebook groups and link previews' },
  };
  const BG = [7, 7, 12];
  const INK = '#f5f5fa';
  const SOFT = '#e2e2ee';
  const MUTED = '#b3b3c8';
  const MINT = '#10daa4';
  const DISPLAY = "'Unbounded', 'Arial Black', sans-serif";
  const BODY = "'Manrope', system-ui, -apple-system, sans-serif";
  const bg = a => `rgba(${BG[0]},${BG[1]},${BG[2]},${a})`;

  function ready() {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    return Promise.all(['700 100px Unbounded', '800 40px Manrope', '700 40px Manrope', '600 40px Manrope']
      .map(f => document.fonts.load(f).catch(() => null)));
  }

  function rng(seed) {
    let h = 2166136261;
    for (const ch of String(seed || 'oliver')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
    if (!h) h = 1;
    return () => { h ^= h << 13; h >>>= 0; h ^= h >>> 17; h ^= h << 5; h >>>= 0; return h / 4294967296; };
  }

  function cover(ctx, img, x, y, w, h, fx, fy) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    const scale = Math.max(w / iw, h / ih);
    const sw = w / scale, sh = h / scale;
    ctx.drawImage(img, (iw - sw) * fx, (ih - sh) * fy, sw, sh, x, y, w, h);
  }

  function glow(ctx, x, y, r, color) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  function wrap(ctx, text, maxW) {
    const lines = [];
    String(text).split(/\n/).forEach(par => {
      const words = par.trim().split(/\s+/).filter(Boolean);
      let line = '';
      words.forEach(w => {
        const test = line ? line + ' ' + w : w;
        if (line && ctx.measureText(test).width > maxW) { lines.push(line); line = w; } else line = test;
      });
      if (line) lines.push(line);
    });
    return lines;
  }

  // Largest size (from start down to min) where the text fits in maxLines lines of maxW.
  function fit(ctx, text, weightFamily, start, min, maxW, maxLines) {
    let size = start;
    for (;;) {
      ctx.font = `${weightFamily.replace('%', Math.round(size) + 'px')}`;
      const lines = wrap(ctx, text, maxW);
      const widest = Math.max(0, ...lines.map(l => ctx.measureText(l).width));
      if ((lines.length <= maxLines && widest <= maxW) || size <= min) return { size, lines };
      size = Math.max(min, size * 0.94);
    }
  }

  function spaced(ctx, text, x, y, spacing) {
    let cx = x;
    for (const ch of text) { ctx.fillText(ch, cx, y); cx += ctx.measureText(ch).width + spacing; }
  }

  function bar(ctx, x, y, w, h) {
    const r = Math.min(w / 2, h / 2);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
    ctx.fill();
  }

  function wave(ctx, W, top, h, u, seed, wide) {
    const r = rng(seed);
    const bw = (wide ? 4.2 : 5.4) * u;
    const gap = (wide ? 3.4 : 4.2) * u;
    const n = Math.floor((W + gap) / (bw + gap));
    const head = W * 0.62;
    const mid = top + h / 2;
    const grad = ctx.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, '#10daa4');
    grad.addColorStop(0.52, '#3ea8ff');
    grad.addColorStop(1, '#9b6bff');
    const s1 = r() * 10, s2 = r() * 10;
    for (let i = 0; i < n; i++) {
      const x = i * (bw + gap);
      const shape = Math.abs(Math.sin(i * 0.19 + s1)) * (0.55 + 0.45 * Math.abs(Math.sin(i * 0.043 + s2)));
      const a = Math.min(1, 0.1 + 0.55 * shape + 0.4 * r());
      const bh = Math.max(3 * u, a * h);
      ctx.fillStyle = x + bw <= head ? grad : 'rgba(255,255,255,.2)';
      bar(ctx, x, mid - bh / 2, bw, bh);
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(Math.round(head), top - 4 * u, Math.max(2, 2 * u), h + 8 * u);
  }

  /**
   * d: { eyebrow, headline, subline, details, link, focusX, focusY, seed }
   * assets: { photo: Image|null, logo: Image|null }
   */
  function draw(canvas, key, d, assets) {
    const f = FORMATS[key] || FORMATS.portrait;
    const W = f.w, H = f.h;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const wide = key === 'landscape';
    const story = key === 'story';
    const u = wide ? H / 630 : W / 1080;
    const P = (wide ? 72 : 84) * u;
    const fx = (d.focusX == null ? 50 : +d.focusX) / 100;
    const fy = (d.focusY == null ? 35 : +d.focusY) / 100;
    const photo = assets && assets.photo;
    const logo = assets && assets.logo;

    ctx.fillStyle = bg(1);
    ctx.fillRect(0, 0, W, H);

    // Photo, fading into the background
    if (photo) {
      if (wide) {
        const x0 = W * 0.4;
        cover(ctx, photo, x0, 0, W - x0, H, fx, fy);
        const g = ctx.createLinearGradient(x0, 0, x0 + W * 0.3, 0);
        g.addColorStop(0, bg(1)); g.addColorStop(1, bg(0));
        ctx.fillStyle = g; ctx.fillRect(x0 - 1, 0, W * 0.3 + 2, H);
        const g2 = ctx.createLinearGradient(0, H * 0.7, 0, H);
        g2.addColorStop(0, bg(0)); g2.addColorStop(1, bg(0.7));
        ctx.fillStyle = g2; ctx.fillRect(x0, H * 0.7, W - x0, H * 0.3);
      } else {
        const ph = story ? H * 0.68 : H;
        cover(ctx, photo, 0, 0, W, ph, fx, fy);
        const g = ctx.createLinearGradient(0, ph * (story ? 0.45 : 0.22), 0, ph);
        g.addColorStop(0, bg(0)); g.addColorStop(0.55, bg(0.82)); g.addColorStop(1, bg(1));
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, ph + 1);
        const g2 = ctx.createLinearGradient(0, 0, W * 0.8, 0);
        g2.addColorStop(0, bg(0.5)); g2.addColorStop(1, bg(0));
        ctx.fillStyle = g2; ctx.fillRect(0, 0, W, ph);
        const g3 = ctx.createLinearGradient(0, 0, 0, 260 * u);
        g3.addColorStop(0, bg(0.45)); g3.addColorStop(1, bg(0));
        ctx.fillStyle = g3; ctx.fillRect(0, 0, W, 260 * u);
      }
      ctx.fillStyle = 'rgba(70,35,140,.12)';
      ctx.fillRect(0, 0, W, H);
    }
    glow(ctx, 0, 0, Math.max(W, H) * 0.55, 'rgba(16,218,164,.24)');
    glow(ctx, W, H * 0.06, W * 0.55, 'rgba(155,107,255,.18)');

    // Waveform
    const waveH = (wide ? 84 : story ? 150 : 122) * u;
    const waveTop = wide ? H - waveH - 14 * u : story ? H - 260 * u - waveH : H - waveH - 44 * u;
    wave(ctx, W, waveTop, waveH, u, d.seed || d.headline, wide);

    // Logo
    const logoH = (wide ? 84 : story ? 150 : 132) * u;
    const logoY = wide ? 92 * u : story ? 210 * u : P * 0.85;
    if (logo && (logo.naturalWidth || logo.width)) {
      const lw = logoH * (logo.naturalWidth || logo.width) / (logo.naturalHeight || logo.height);
      ctx.drawImage(logo, P - 8 * u, logoY, lw, logoH);
    }

    // Text block
    const maxW = wide ? W * 0.48 : W - P * 2;
    const S = wide
      ? { eyebrow: 17, head: [76, 38], headLines: 2, sub: 29, details: 24, link: 21 }
      : story
        ? { eyebrow: 30, head: [140, 64], headLines: 4, sub: 48, details: 38, link: 32 }
        : { eyebrow: 28, head: [128, 58], headLines: key === 'square' ? 3 : 3, sub: 44, details: 36, link: 30 };
    const parts = [];
    const eyebrow = String(d.eyebrow || '').trim().toUpperCase();
    const headline = String(d.headline || '').trim();
    const sub = String(d.subline || '').trim();
    const details = String(d.details || '').trim();
    const link = String(d.link || '').trim();
    if (eyebrow) {
      const size = S.eyebrow * u;
      ctx.font = `800 ${size}px ${BODY}`;
      parts.push({ kind: 'eyebrow', size, lines: [eyebrow], lh: size * 1.2, gap: 22 * u });
    }
    if (headline) {
      const r = fit(ctx, headline, `700 % ${DISPLAY}`, S.head[0] * u, S.head[1] * u, maxW, S.headLines);
      parts.push({ kind: 'head', size: r.size, lines: r.lines, lh: r.size * 1.04, gap: (wide ? 18 : 30) * u });
    }
    if (sub) {
      const r = fit(ctx, sub, `600 % ${BODY}`, S.sub * u, S.sub * u * 0.75, maxW, 2);
      parts.push({ kind: 'sub', size: r.size, lines: r.lines, lh: r.size * 1.25, gap: (wide ? 10 : 18) * u });
    }
    if (details) {
      const r = fit(ctx, details, `700 % ${BODY}`, S.details * u, S.details * u * 0.75, maxW, 2);
      parts.push({ kind: 'details', size: r.size, lines: r.lines, lh: r.size * 1.3, gap: (wide ? 8 : 14) * u });
    }
    if (link) {
      const r = fit(ctx, link, `600 % ${BODY}`, S.link * u, S.link * u * 0.7, maxW, 1);
      parts.push({ kind: 'link', size: r.size, lines: r.lines, lh: r.size * 1.3, gap: 0 });
    }
    parts.forEach((p, i) => { if (i === parts.length - 1) p.gap = 0; });
    const total = parts.reduce((t, p) => t + p.lines.length * p.lh + p.gap, 0);
    let y;
    if (wide) {
      const top = logoY + logoH + 26 * u, bottom = waveTop - 26 * u;
      y = top + Math.max(0, (bottom - top - total) / 2);
    } else {
      y = waveTop - (story ? 70 : 56) * u - total;
    }

    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    parts.forEach(p => {
      p.lines.forEach(line => {
        const base = y + p.lh * 0.8;
        if (p.kind === 'eyebrow') {
          ctx.font = `800 ${p.size}px ${BODY}`; ctx.fillStyle = MINT;
          spaced(ctx, line, P, base, p.size * 0.18);
        } else if (p.kind === 'head') {
          ctx.font = `700 ${p.size}px ${DISPLAY}`; ctx.fillStyle = INK;
          ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 24 * u;
          ctx.fillText(line, P - p.size * 0.04, base);
          ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
        } else {
          const weight = p.kind === 'sub' ? 600 : p.kind === 'details' ? 700 : 600;
          ctx.font = `${weight} ${p.size}px ${BODY}`;
          ctx.fillStyle = p.kind === 'sub' ? SOFT : p.kind === 'details' ? INK : MUTED;
          ctx.fillText(line, P, base);
        }
        y += p.lh;
      });
      y += p.gap;
    });
    return canvas;
  }

  function toBlob(canvas, type, quality) {
    return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not make the image.'))), type || 'image/png', quality));
  }

  root.Poster = { FORMATS, ready, draw, toBlob };
})(typeof window !== 'undefined' ? window : this);
