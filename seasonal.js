/* Seasonal effects for olivernewton.uk, portal.olivernewton.uk and admin.olivernewton.uk.
   The same file lives in all three repos: change them together.

   Effects run at Christmas and New Year only. Today's date picks one, drawn on a canvas that
   never takes clicks. Snow keeps falling while the page is open and gets lighter after a minute. New Year
   plays once per page load (about 20 seconds), eases off and removes itself. Nothing plays for visitors
   who ask for reduced motion or for less data.

   A page can ask for snow that stops after about 35 seconds instead:
     <script src="seasonal.js" data-snow="once" defer></script>
   The portal and admin do, so it doesn't keep falling over their lists.

   Calendar
     1 - 30 Dec        snow        Christmas
     31 Dec - 1 Jan    newyear     fireworks and confetti
     Any other day     nothing

   Preview any effect on any page with ?season=<name>, or turn it off with ?season=off.
   From the console: seasonal.play('newyear'), seasonal.stop(). */
(function () {
  'use strict';

  var TAU = Math.PI * 2;
  function rand(a, b) { return a + Math.random() * (b - a); }
  function any(list) { return list[Math.floor(Math.random() * list.length)]; }

  function pick(d) {
    var m = d.getMonth() + 1, day = d.getDate();
    if ((m === 12 && day === 31) || (m === 1 && day === 1)) return 'newyear';
    return m === 12 ? 'snow' : 'off';
  }

  /* ---------- Sprites: drawn once at twice their box size, then stamped ---------- */

  var BRAND = ['#10daa4', '#3ea8ff', '#9b6bff', '#ff8197', '#ffc35c'];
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

  /* ---------- Effects ----------
     count: how many on screen at once on a 1280x800 window (scaled by window area)
     speed: their average speed in px/s, used to keep that count topped up
     dur: seconds before they stop arriving (Infinity: they never do). wind: px/s. fireworks: seconds of rockets
     light: [seconds, level] thins the effect to that level (0-1) from that time, easing over 10s */

  var EFFECTS = {
    snow: {
      count: 120, speed: 45, wind: 10, dur: Infinity, light: [60, .4],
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
        p.ff = rand(4, 9);
        p.a = .9;
      }
    }
  };

  /* ---------- Engine ---------- */

  var canvas, ctx, W, H, dpr, scale, raf, fx, spr, t, last, acc, parts, rockets, sparks, flashes, nextRocket;

  function size() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    scale = Math.min(1.4, Math.max(.35, W * H / (1280 * 800)));
  }

  function target() { return Math.round(fx.count * scale); }

  function spawn(initial) {
    var z = rand(.35, 1);
    var p = { age: 0, z: z, vx: 0, sa: 0, sf: 1, ph: rand(0, TAU), rot: 0, vr: 0, ff: 0, a: 1 };
    fx.make(p, z, spr);
    p.h = p.w * p.spr.ar;
    p.bx = rand(-20, W + 20);
    if (initial) { p.y = rand(0, H); p.delay = rand(0, 1.6); }
    else { p.y = -p.h; p.delay = 0; }
    return p;
  }

  function drift(dt) {
    var taper = t < fx.dur * .7 ? 1 : Math.max(0, (fx.dur - t) / (fx.dur * .3));
    var level = fx.light ? 1 - (1 - fx.light[1]) * Math.min(1, Math.max(0, (t - fx.light[0]) / 10)) : 1;
    acc += dt * taper * level * target() * fx.speed / (H + 80);
    for (; acc >= 1; acc--) parts.push(spawn(false));
    var wind = fx.wind ? fx.wind * (.4 + Math.sin(t * .23)) : 0;
    // Once they stop arriving, fade out whatever is still on screen over 4s. Until then, thinner also means fainter.
    var fade = t > fx.dur ? 1 - (t - fx.dur) / 4 : .5 + .5 * level;
    if (fade <= 0) { parts.length = 0; return; }
    for (var i = parts.length - 1; i >= 0; i--) {
      var p = parts[i];
      p.age += dt;
      p.y += p.vy * dt;
      p.bx += (p.vx + wind * p.z) * dt;
      p.rot += p.vr * dt;
      if (p.bx < -80) p.bx += W + 160; else if (p.bx > W + 80) p.bx -= W + 160;
      if (p.y > H + p.h + 12) { parts.splice(i, 1); continue; }
      var al = fade * p.a * Math.min(1, Math.max(0, (p.age - p.delay) / .8));
      if (al <= .01) continue;
      var x = p.bx + Math.sin(p.age * p.sf + p.ph) * p.sa;
      var flip = p.ff ? Math.cos(p.age * p.ff + p.ph * 2) : 1;
      var c = Math.cos(p.rot) * dpr, s = Math.sin(p.rot) * dpr;
      ctx.globalAlpha = al;
      ctx.setTransform(c, s, -s * flip, c * flip, x * dpr, p.y * dpr);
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
    // 39: photos, artwork and the booking form on the site are at 40, so the effects pass behind them.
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

  // Read while this script runs: currentScript is empty inside callbacks.
  var me = document.currentScript;
  if (me && me.getAttribute('data-snow') === 'once') { EFFECTS.snow.dur = 30; EFFECTS.snow.light = null; }

  var asked = (location.search.match(/[?&]season=([a-z]+)/i) || [])[1];
  var name = asked ? asked.toLowerCase() : pick(new Date());
  window.seasonal = { play: play, stop: stop, pick: pick, today: name };

  var quiet = (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) ||
              (navigator.connection && navigator.connection.saveData);
  if (!EFFECTS[name] || (quiet && !asked)) return;
  // Let the page's own entrance animations land first.
  setTimeout(function () { play(name); }, 900);
})();
