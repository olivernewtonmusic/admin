/* Seasonal effects for olivernewton.uk, portal.olivernewton.uk and admin.olivernewton.uk.
   The same file lives in all three repos: change them together.

   Today's date picks an effect. It plays once per page load (about 15-35 seconds) on a canvas
   that never takes clicks, eases off and removes itself. Nothing plays for visitors who ask for reduced motion
   or for less data.

   Calendar (first match wins)
     31 Dec - 1 Jan    newyear     fireworks and confetti
     1 - 30 Dec        snow
     2 Jan - end Feb   snow        apart from 7 - 14 Feb: hearts
     Mar - Apr         eggs        spring and Easter
     May               blossom
     Jun - Aug         bubbles     summer
     Sep               leaves
     Oct               pumpkins
     1 - 7 Nov         fireworks   Bonfire Night
     8 - 30 Nov        leaves

   Preview any effect on any page with ?season=<name>, or turn it off with ?season=off.
   From the console: seasonal.play('pumpkins'), seasonal.stop(). */
(function () {
  'use strict';

  var TAU = Math.PI * 2;
  function rand(a, b) { return a + Math.random() * (b - a); }
  function any(list) { return list[Math.floor(Math.random() * list.length)]; }

  function pick(d) {
    var m = d.getMonth() + 1, day = d.getDate();
    if ((m === 12 && day === 31) || (m === 1 && day === 1)) return 'newyear';
    if (m === 2 && day >= 7 && day <= 14) return 'hearts';
    if (m === 12 || m <= 2) return 'snow';
    if (m <= 4) return 'eggs';
    if (m === 5) return 'blossom';
    if (m <= 8) return 'bubbles';
    if (m === 10) return 'pumpkins';
    if (m === 11 && day <= 7) return 'fireworks';
    return 'leaves';
  }

  /* ---------- Sprites: drawn once at twice their box size, then stamped ---------- */

  var BRAND = ['#10daa4', '#3ea8ff', '#9b6bff', '#ff8197', '#ffc35c'];
  var PASTEL = ['#9af2d8', '#b3dbff', '#d4c2ff', '#ffc6d1', '#ffe2a8'];
  var SPARK = BRAND.concat('#ffffff');

  function sprite(w, h, draw) {
    var c = document.createElement('canvas'), k = 2;
    c.width = w * k; c.height = h * k;
    var g = c.getContext('2d');
    g.scale(k, k);
    draw(g);
    c.ar = h / w;
    return c;
  }

  function snowDot() {
    return sprite(32, 32, function (g) {
      var r = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      r.addColorStop(0, 'rgba(255,255,255,1)');
      r.addColorStop(.4, 'rgba(255,255,255,.8)');
      r.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = r; g.fillRect(0, 0, 32, 32);
    });
  }

  function snowFlake() {
    return sprite(64, 64, function (g) {
      g.translate(32, 32);
      g.strokeStyle = '#fff'; g.lineWidth = 3; g.lineCap = 'round';
      g.shadowColor = 'rgba(180,225,255,.9)'; g.shadowBlur = 4;
      for (var i = 0; i < 6; i++) {
        g.beginPath();
        g.moveTo(0, 0); g.lineTo(0, -24);
        g.moveTo(0, -14); g.lineTo(-7, -20); g.moveTo(0, -14); g.lineTo(7, -20);
        g.moveTo(0, -6); g.lineTo(-4, -10); g.moveTo(0, -6); g.lineTo(4, -10);
        g.stroke();
        g.rotate(Math.PI / 3);
      }
    });
  }

  function confetti(c) {
    return sprite(10, 16, function (g) { g.fillStyle = c; g.fillRect(0, 0, 10, 16); });
  }

  function heart(c1, c2) {
    return sprite(64, 58, function (g) {
      g.beginPath();
      g.moveTo(32, 56);
      g.bezierCurveTo(12, 43, 2, 30, 2, 18);
      g.bezierCurveTo(2, 8, 10, 2, 18, 2);
      g.bezierCurveTo(25, 2, 30, 6, 32, 12);
      g.bezierCurveTo(34, 6, 39, 2, 46, 2);
      g.bezierCurveTo(54, 2, 62, 8, 62, 18);
      g.bezierCurveTo(62, 30, 52, 43, 32, 56);
      g.closePath();
      var fill = g.createLinearGradient(0, 0, 64, 58);
      fill.addColorStop(0, c1); fill.addColorStop(1, c2);
      g.fillStyle = fill; g.fill();
      var hl = g.createRadialGradient(18, 15, 1, 18, 15, 14);
      hl.addColorStop(0, 'rgba(255,255,255,.55)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = hl; g.fill();
    });
  }

  function eggPath(g) {
    g.beginPath();
    g.moveTo(24, 3);
    g.bezierCurveTo(37, 3, 45, 27, 45, 40);
    g.bezierCurveTo(45, 53, 35, 61, 24, 61);
    g.bezierCurveTo(13, 61, 3, 53, 3, 40);
    g.bezierCurveTo(3, 27, 11, 3, 24, 3);
    g.closePath();
  }

  function egg(base, ink, style) {
    return sprite(48, 64, function (g) {
      eggPath(g);
      g.fillStyle = base; g.fill();
      g.save();
      g.clip();
      g.strokeStyle = ink; g.fillStyle = ink; g.lineWidth = 3.2; g.lineJoin = 'round'; g.lineCap = 'round';
      var x, y;
      if (style === 0) {            // zigzag between two bands
        g.fillRect(0, 25, 48, 3.5); g.fillRect(0, 46, 48, 3.5);
        g.beginPath();
        for (x = -3, y = 0; x <= 51; x += 6, y++) g.lineTo(x, y % 2 ? 32 : 40);
        g.stroke();
      } else if (style === 1) {     // spots
        [[15, 21], [30, 17], [23, 32], [38, 31], [11, 42], [30, 46], [19, 55], [37, 54]].forEach(function (d) {
          g.beginPath(); g.arc(d[0], d[1], 3.3, 0, TAU); g.fill();
        });
      } else {                      // waves
        for (y = 19; y < 62; y += 11) {
          g.beginPath();
          for (x = -2; x <= 50; x += 2) g.lineTo(x, y + Math.sin(x / 4) * 2.4);
          g.stroke();
        }
      }
      var hl = g.createRadialGradient(16, 20, 1, 16, 20, 22);
      hl.addColorStop(0, 'rgba(255,255,255,.55)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = hl; g.fillRect(0, 0, 48, 64);
      var sh = g.createRadialGradient(20, 28, 16, 24, 34, 40);
      sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,.3)');
      g.fillStyle = sh; g.fillRect(0, 0, 48, 64);
      g.restore();
    });
  }

  function petal(c1, c2) {
    return sprite(32, 40, function (g) {
      g.beginPath();
      g.moveTo(16, 39);
      g.bezierCurveTo(4, 30, 1, 10, 11, 2);
      g.lineTo(16, 7);
      g.lineTo(21, 2);
      g.bezierCurveTo(31, 10, 28, 30, 16, 39);
      g.closePath();
      var fill = g.createRadialGradient(16, 37, 1, 16, 26, 26);
      fill.addColorStop(0, c1); fill.addColorStop(1, c2);
      g.fillStyle = fill; g.fill();
    });
  }

  function bubble() {
    return sprite(64, 64, function (g) {
      g.beginPath(); g.arc(32, 32, 29, 0, TAU);
      var fill = g.createRadialGradient(32, 32, 16, 32, 32, 30);
      fill.addColorStop(0, 'rgba(255,255,255,0)'); fill.addColorStop(1, 'rgba(170,225,255,.16)');
      g.fillStyle = fill; g.fill();
      var rim = g.createLinearGradient(6, 6, 58, 58);
      rim.addColorStop(0, BRAND[0]); rim.addColorStop(.5, BRAND[1]); rim.addColorStop(1, BRAND[2]);
      g.strokeStyle = rim; g.lineWidth = 2; g.globalAlpha = .9; g.stroke();
      g.globalAlpha = 1; g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 3; g.lineCap = 'round';
      g.beginPath(); g.arc(32, 32, 22, Math.PI * 1.1, Math.PI * 1.4); g.stroke();
      g.fillStyle = 'rgba(255,255,255,.5)'; g.beginPath(); g.arc(44, 45, 2, 0, TAU); g.fill();
    });
  }

  function leaf(c) {
    return sprite(40, 52, function (g) {
      g.strokeStyle = '#6b3a17'; g.lineWidth = 2; g.lineCap = 'round';
      g.beginPath(); g.moveTo(20, 40); g.lineTo(20, 50); g.stroke();
      g.beginPath();
      g.moveTo(20, 2);
      g.bezierCurveTo(34, 10, 38, 30, 20, 44);
      g.bezierCurveTo(2, 30, 6, 10, 20, 2);
      g.closePath();
      g.fillStyle = c; g.fill();
      g.strokeStyle = 'rgba(70,25,0,.35)'; g.lineWidth = 1.4;
      g.beginPath(); g.moveTo(20, 7); g.lineTo(20, 42);
      for (var y = 14; y < 38; y += 7) { g.moveTo(20, y + 5); g.lineTo(12, y); g.moveTo(20, y + 5); g.lineTo(28, y); }
      g.stroke();
    });
  }

  function pumpkin(face) {
    return sprite(64, 64, function (g) {
      g.fillStyle = '#5d7d2f';
      g.beginPath(); g.moveTo(29, 18); g.quadraticCurveTo(28, 9, 34, 4); g.lineTo(37, 6); g.quadraticCurveTo(33, 11, 35, 18); g.closePath(); g.fill();
      [[17, 38, 14, 20, '#c44d0c'], [47, 38, 14, 20, '#c44d0c'], [24, 38, 13, 22, '#e0640f'], [40, 38, 13, 22, '#e0640f'], [32, 38, 12, 23, '#f57d1f']].forEach(function (l) {
        g.beginPath(); g.ellipse(l[0], l[1], l[2], l[3], 0, 0, TAU); g.fillStyle = l[4]; g.fill();
      });
      var hl = g.createRadialGradient(26, 27, 2, 30, 32, 28);
      hl.addColorStop(0, 'rgba(255,220,160,.45)'); hl.addColorStop(1, 'rgba(255,220,160,0)');
      g.fillStyle = hl; g.beginPath(); g.ellipse(32, 38, 28, 21, 0, 0, TAU); g.fill();
      if (!face) return;
      g.fillStyle = '#ffd35a'; g.shadowColor = '#ffa41a'; g.shadowBlur = 6;
      g.beginPath();
      g.moveTo(19, 35); g.lineTo(28, 35); g.lineTo(24, 27); g.closePath();
      g.moveTo(36, 35); g.lineTo(45, 35); g.lineTo(40, 27); g.closePath();
      g.moveTo(18, 42); g.quadraticCurveTo(32, 60, 46, 42);
      g.lineTo(42, 45); g.lineTo(39, 43); g.lineTo(35, 46.5); g.lineTo(32, 44); g.lineTo(29, 46.5); g.lineTo(25, 43); g.lineTo(22, 45);
      g.closePath();
      g.fill();
    });
  }

  /* ---------- Effects ----------
     count: how many on screen at once on a 1280x800 window (scaled by window area)
     speed: their average speed in px/s, used to keep that count topped up
     dur: seconds before they stop arriving. rise: they float up instead of falling. wind: px/s */

  var EFFECTS = {
    snow: {
      count: 120, speed: 45, wind: 10, dur: 30,
      sprites: function () { return { dot: snowDot(), flake: snowFlake() }; },
      make: function (p, z, s) {
        var flake = Math.random() < .16;
        p.spr = flake ? s.flake : s.dot;
        p.w = flake ? 9 + 11 * z : 3 + 7 * z;
        p.vy = 20 + 50 * z;
        p.sa = 6 + 22 * z; p.sf = rand(.4, 1.1);
        p.rot = rand(0, TAU); p.vr = flake ? rand(-.8, .8) : 0;
        p.a = .3 + .65 * z;
      }
    },
    newyear: {
      count: 70, speed: 105, dur: 16, fireworks: 12,
      sprites: function () { return SPARK.concat('#ffd36b').map(confetti); },
      make: function (p, z, s) {
        p.spr = any(s); p.w = 6 + 5 * z;
        p.vy = 70 + 70 * z;
        p.sa = 8 + 14 * z; p.sf = rand(1, 2.2);
        p.rot = rand(0, TAU); p.vr = rand(-3, 3);
        p.ff = rand(4, 9); p.fy = true;
        p.a = .9;
      }
    },
    hearts: {
      count: 26, speed: 52, rise: true, dur: 22,
      sprites: function () { return [heart('#ff8197', '#ff4f7a'), heart('#ff8197', '#9b6bff'), heart('#ffc0cb', '#ff8197')]; },
      make: function (p, z, s) {
        p.spr = any(s); p.w = 12 + 20 * z;
        p.vy = 30 + 45 * z;
        p.sa = 10 + 18 * z; p.sf = rand(.6, 1.2);
        p.wa = .25; p.wf = rand(1, 2);
        p.a = .5 + .45 * z;
      }
    },
    eggs: {
      count: 14, min: 6, speed: 65, dur: 22,
      sprites: function () {
        var list = [];
        for (var i = 0; i < 5; i++) for (var st = 0; st < 3; st++) list.push(egg(PASTEL[i], st === 1 ? '#ffffff' : BRAND[(i + 2 + st) % 5], st));
        return list;
      },
      make: function (p, z, s) {
        p.spr = any(s); p.w = 18 + 16 * z;
        p.vy = 40 + 50 * z;
        p.sa = 10 + 22 * z; p.sf = rand(.5, 1);
        p.rot = rand(-.3, .3); p.wa = .35; p.wf = rand(1.2, 2.2);
        p.a = .75 + .25 * z;
      }
    },
    blossom: {
      count: 45, speed: 48, wind: 22, dur: 24,
      sprites: function () { return [petal('#ff8fab', '#ffe3ea'), petal('#ffb3c6', '#fff5f7'), petal('#f7a1c4', '#ffe9f2')]; },
      make: function (p, z, s) {
        p.spr = any(s); p.w = 10 + 10 * z;
        p.vy = 25 + 40 * z;
        p.sa = 12 + 26 * z; p.sf = rand(.5, 1.2);
        p.rot = rand(0, TAU); p.vr = rand(-1.2, 1.2);
        p.ff = rand(1.5, 3.5);
        p.a = .55 + .45 * z;
      }
    },
    bubbles: {
      count: 22, speed: 40, rise: true, dur: 22,
      sprites: function () { return [bubble()]; },
      make: function (p, z, s) {
        p.spr = s[0]; p.w = 12 + 34 * z;
        p.vy = 22 + 35 * z;
        p.sa = 10 + 18 * z; p.sf = rand(.5, 1.1);
        p.a = .5 + .4 * z;
        p.pop = rand(4, 14);
      }
    },
    leaves: {
      count: 26, speed: 58, wind: 26, dur: 24,
      sprites: function () { return ['#e8772e', '#d4462a', '#f2b134', '#b5651d', '#9c3a1c'].map(leaf); },
      make: function (p, z, s) {
        p.spr = any(s); p.w = 18 + 18 * z;
        p.vy = 35 + 45 * z;
        p.sa = 18 + 36 * z; p.sf = rand(.5, 1.1);
        p.rot = rand(0, TAU); p.vr = rand(-1.6, 1.6);
        p.ff = rand(1.2, 2.6);
        p.a = .7 + .3 * z;
      }
    },
    pumpkins: {
      count: 12, min: 5, speed: 65, dur: 22,
      sprites: function () { return [pumpkin(true), pumpkin(true), pumpkin(false)]; },
      make: function (p, z, s) {
        p.spr = any(s); p.w = 24 + 22 * z;
        p.vy = 40 + 50 * z;
        p.sa = 10 + 24 * z; p.sf = rand(.5, 1);
        p.rot = rand(-.3, .3); p.wa = .3; p.wf = rand(1, 2);
        p.a = .85 + .15 * z;
      }
    },
    fireworks: { count: 0, dur: 12, fireworks: 11 }
  };

  /* ---------- Engine ---------- */

  var canvas, ctx, W, H, dpr, scale, raf, fx, spr, t, last, acc, parts, rockets, sparks, flashes, nextRocket;

  function size() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    scale = Math.min(1.4, Math.max(.35, W * H / (1280 * 800)));
  }

  function target() { return Math.max(fx.min || 0, Math.round(fx.count * scale)); }

  function spawn(initial) {
    var z = rand(.35, 1);
    var p = { age: 0, z: z, vx: 0, sa: 0, sf: 1, ph: rand(0, TAU), rot: 0, vr: 0, wa: 0, wf: 1, ff: 0, fy: false, a: 1, pop: 0 };
    fx.make(p, z, spr);
    p.h = p.w * p.spr.ar;
    p.bx = rand(-20, W + 20);
    if (fx.rise) p.vy = -p.vy;
    if (initial) { p.y = rand(0, H); p.delay = rand(0, 1.6); }
    else { p.y = fx.rise ? H + p.h : -p.h; p.delay = 0; }
    return p;
  }

  function drift(dt) {
    var taper = t < fx.dur * .7 ? 1 : Math.max(0, (fx.dur - t) / (fx.dur * .3));
    acc += dt * taper * target() * fx.speed / (H + 80);
    for (; acc >= 1; acc--) parts.push(spawn(false));
    var wind = fx.wind ? fx.wind * (.4 + Math.sin(t * .23)) : 0;
    // Once they stop arriving, fade out whatever is still on screen over 4s.
    var fade = t > fx.dur ? 1 - (t - fx.dur) / 4 : 1;
    if (fade <= 0) { parts.length = 0; return; }
    for (var i = parts.length - 1; i >= 0; i--) {
      var p = parts[i];
      p.age += dt;
      p.y += p.vy * dt;
      p.bx += (p.vx + wind * p.z) * dt;
      p.rot += p.vr * dt;
      if (p.bx < -80) p.bx += W + 160; else if (p.bx > W + 80) p.bx -= W + 160;
      var gone = fx.rise ? p.y < -p.h - 12 : p.y > H + p.h + 12;
      var al = fade * p.a * Math.min(1, Math.max(0, (p.age - p.delay) / .8)), k = 1;
      if (p.pop && p.age > p.pop) {
        var over = (p.age - p.pop) / .22;
        al *= 1 - over; k = 1 + over * .45;
        if (over >= 1) gone = true;
      }
      if (gone) { parts.splice(i, 1); continue; }
      if (fx.rise) al *= Math.min(1, p.y / (H * .2));
      if (al <= .01) continue;
      var x = p.bx + Math.sin(p.age * p.sf + p.ph) * p.sa;
      var r = p.rot + (p.wa ? Math.sin(p.age * p.wf + p.ph) * p.wa : 0);
      var sx = k, sy = k;
      if (p.ff) {
        var f = Math.cos(p.age * p.ff + p.ph * 2);
        if (p.fy) sy *= f; else sx *= (f < 0 ? -1 : 1) * (.3 + .7 * Math.abs(f));
      }
      var c = Math.cos(r) * dpr, s = Math.sin(r) * dpr;
      ctx.globalAlpha = al;
      ctx.setTransform(c * sx, s * sx, -s * sy, c * sy, x * dpr, p.y * dpr);
      ctx.drawImage(p.spr, -p.w / 2, -p.h / 2, p.w, p.h);
    }
    ctx.globalAlpha = 1;
  }

  var GRAVITY = 520;

  function launch() {
    var climb = H * rand(.45, .75);
    rockets.push({ x: W * rand(.12, .88), y: H + 6, vx: rand(-30, 30), vy: -Math.sqrt(2 * GRAVITY * climb) });
  }

  function burst(r) {
    var c1 = any(SPARK), c2 = Math.random() < .4 ? any(SPARK) : c1;
    var n = Math.round(rand(70, 110) * Math.min(1, scale + .3));
    var v = rand(210, 320) * Math.min(1.15, Math.max(.55, Math.min(W, H) / 800));
    flashes.push({ x: r.x, y: r.y, age: 0, c: c1, rad: v * .45 });
    for (var i = 0; i < n; i++) {
      var a = i / n * TAU + rand(-.05, .05), sp = v * rand(.7, 1);
      sparks.push({ x: r.x, y: r.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, age: 0, life: rand(1.3, 2), c: i % 2 ? c1 : c2, lw: rand(1.8, 2.8) });
    }
  }

  function fireworks(dt) {
    if (t < fx.fireworks && t >= nextRocket) {
      launch();
      if (Math.random() < .4) launch();
      nextRocket = t + rand(.35, .85);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    var i, drag = Math.exp(-1.8 * dt);
    for (i = rockets.length - 1; i >= 0; i--) {
      var r = rockets[i];
      r.vy += GRAVITY * dt; r.x += r.vx * dt; r.y += r.vy * dt;
      if (r.vy > -40) { burst(r); rockets.splice(i, 1); continue; }
      ctx.globalAlpha = .9; ctx.strokeStyle = '#ffe2b0'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(r.x, r.y); ctx.lineTo(r.x - r.vx * .05, r.y - r.vy * .05); ctx.stroke();
    }
    for (i = sparks.length - 1; i >= 0; i--) {
      var s = sparks[i];
      s.age += dt;
      if (s.age >= s.life) { sparks.splice(i, 1); continue; }
      s.vx *= drag; s.vy = s.vy * drag + 110 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt;
      var left = 1 - s.age / s.life, al = Math.min(1, left * 1.5);
      if (left < .45 && Math.random() < .35) al *= .25;
      ctx.globalAlpha = al; ctx.strokeStyle = s.c; ctx.lineWidth = s.lw;
      ctx.beginPath(); ctx.moveTo(s.x - s.vx * .07, s.y - s.vy * .07); ctx.lineTo(s.x, s.y); ctx.stroke();
    }
    for (i = flashes.length - 1; i >= 0; i--) {
      var fl = flashes[i];
      fl.age += dt;
      if (fl.age > .35) { flashes.splice(i, 1); continue; }
      var glow = ctx.createRadialGradient(fl.x, fl.y, 0, fl.x, fl.y, fl.rad);
      glow.addColorStop(0, fl.c); glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = .45 * (1 - fl.age / .35); ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(fl.x, fl.y, fl.rad, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function frame(now) {
    var dt = last ? Math.min(.05, (now - last) / 1000) : 0;
    last = now; t += dt;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (fx.count) drift(dt);
    if (fx.fireworks) fireworks(dt);
    if (t > fx.dur && !parts.length && !rockets.length && !sparks.length && !flashes.length) return stop();
    raf = requestAnimationFrame(frame);
  }

  function play(name) {
    stop();
    fx = EFFECTS[name];
    if (!fx) return;
    spr = fx.sprites ? (fx.cache || (fx.cache = fx.sprites())) : null;
    canvas = document.createElement('canvas');
    canvas.className = 'season-fx';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:39';
    document.body.appendChild(canvas);
    ctx = canvas.getContext('2d');
    size();
    window.addEventListener('resize', size);
    window.addEventListener('beforeprint', stop);
    t = 0; last = 0; acc = 0; parts = []; rockets = []; sparks = []; flashes = []; nextRocket = .3;
    if (fx.count) for (var n = Math.round(target() * .8); n > 0; n--) parts.push(spawn(true));
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    if (!canvas) return;
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', size);
    window.removeEventListener('beforeprint', stop);
    canvas.remove();
    canvas = null;
  }

  var asked = (location.search.match(/[?&]season=([a-z]+)/i) || [])[1];
  var name = asked ? asked.toLowerCase() : pick(new Date());
  window.seasonal = { play: play, stop: stop, pick: pick, today: name };

  var quiet = (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) ||
              (navigator.connection && navigator.connection.saveData);
  if (!EFFECTS[name] || (quiet && !asked)) return;
  // Let the page's own entrance animations land first.
  setTimeout(function () { play(name); }, 900);
})();
