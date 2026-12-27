/* softGlow — 极克制的暗红柔光背景（Canvas 2D，无依赖）。
   形态不是固定的圆：由几团缓慢游走、互相融合的柔光云组成，鼠标只是“轻轻靠近”其中几团，
   不会完全跟随；鼠标在一边时，另一边也会残留一点亮度。
   用法：softGlow(canvas, { color:[r,g,b], strength, ease, grain }) */
(function () {
  'use strict';

  function softGlow(target, options) {
    options = options || {};
    var canvas = typeof target === 'string' ? document.querySelector(target) : target;
    if (!canvas || canvas.tagName !== 'CANVAS') return null;
    var ctx = canvas.getContext('2d');
    if (!ctx) return null;

    var color = options.color || [150, 56, 56];
    var strength = options.strength != null ? options.strength : 0.22;   // 整体亮度，越小越隐约
    var ease = options.ease != null ? options.ease : 0.045;
    var grain = options.grain != null ? options.grain : 0.03;
    var r = color[0], g = color[1], b = color[2];

    // 柔光云：位置/大小/形状都各自漂移，彼此不同步
    // x,y 为基准位置（0~1，相对画布）；ax/ay 为漂移幅度；sp 为速度；rad 为半径（相对短边）
    var blobs = [
      { x: 0.34, y: 0.40, ax: 0.16, ay: 0.12, sp: 0.55, ph: 0.0, rad: 0.52, sx: 1.25, sy: 0.82, pa: 0.21, pull: 0.30 },
      { x: 0.70, y: 0.62, ax: 0.14, ay: 0.14, sp: 0.42, ph: 1.9, rad: 0.46, sx: 0.86, sy: 1.20, pa: 0.19, pull: 0.22 },
      { x: 0.58, y: 0.30, ax: 0.12, ay: 0.10, sp: 0.68, ph: 3.4, rad: 0.38, sx: 1.10, sy: 0.90, pa: 0.17, pull: 0.16 },
      { x: 0.22, y: 0.72, ax: 0.10, ay: 0.09, sp: 0.47, ph: 4.7, rad: 0.40, sx: 0.92, sy: 1.15, pa: 0.16, pull: 0.12 },
      { x: 0.80, y: 0.24, ax: 0.11, ay: 0.10, sp: 0.36, ph: 2.6, rad: 0.36, sx: 1.18, sy: 0.88, pa: 0.15, pull: 0.08 }
    ];

    var reduce = false;
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { reduce = false; }

    var w = 0, h = 0, scale = 1;            // 内部以较低分辨率绘制，柔光足够模糊，省性能
    var pointer = { x: 0.5, y: 0.45 };      // 当前（缓动后的）鼠标位置
    var goal = { x: 0.5, y: 0.45 };
    var mouseEnergy = 0;                     // 鼠标移动时略微提升亮度
    var energyGoal = 0;
    var active = false, visible = true, raf = 0, t0 = 0, lastNow = 0;
    var noise = null;
    var sprite = null, SPRITE = 256;   // 柔光云预先画成一张贴图，每帧只做缩放贴图，不再逐帧新建渐变
    var rect = null;                   // 鼠标换算用的画布位置，resize 时更新，避免每次移动都读布局
    var FRAME_MS = 1000 / 30;          // 柔光本身极慢，30fps 足够，省一半绘制开销

    function buildSprite() {
      var c = document.createElement('canvas');
      c.width = c.height = SPRITE;
      var sc = c.getContext('2d');
      var half = SPRITE / 2;
      var grad = sc.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0.0, 'rgba(' + r + ',' + g + ',' + b + ',0.9)');
      grad.addColorStop(0.35, 'rgba(' + r + ',' + g + ',' + b + ',0.55)');
      grad.addColorStop(0.65, 'rgba(' + r + ',' + g + ',' + b + ',0.22)');
      grad.addColorStop(0.85, 'rgba(' + r + ',' + g + ',' + b + ',0.07)');
      grad.addColorStop(1.0, 'rgba(' + r + ',' + g + ',' + b + ',0)');
      sc.fillStyle = grad;
      sc.fillRect(0, 0, SPRITE, SPRITE);
      sprite = c;
    }

    function buildNoise() {
      var n = document.createElement('canvas');
      n.width = n.height = 96;
      var nc = n.getContext('2d');
      var img = nc.createImageData(96, 96);
      for (var i = 0; i < img.data.length; i += 4) {
        var v = Math.random() * 255 | 0;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      nc.putImageData(img, 0, 0);
      noise = ctx.createPattern(n, 'repeat');
    }

    function resize() {
      var pw = Math.max(1, canvas.parentElement.clientWidth);
      var ph = Math.max(1, canvas.parentElement.clientHeight);
      scale = Math.min(1, 720 / Math.max(pw, ph));
      w = Math.max(1, Math.round(pw * scale));
      h = Math.max(1, Math.round(ph * scale));
      canvas.width = w;
      canvas.height = h;
      rect = null;
      draw(0);
    }

    function draw(now) {
      var t = (now - t0) / 1000;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#080808';
      ctx.fillRect(0, 0, w, h);

      var m = Math.min(w, h);
      var boost = 1 + mouseEnergy * 0.22;

      // 叠加发光：每团云是一个拉长/压扁的柔边椭圆，越靠中心越亮，边缘完全消散
      if (!sprite) buildSprite();
      ctx.globalCompositeOperation = 'lighter';
      for (var i = 0; i < blobs.length; i++) {
        var o = blobs[i];
        // 缓慢游走：两个不同频率的正弦叠加，轨迹不重复、不规则
        var ox = o.ax * (Math.sin(t * o.sp + o.ph) * 0.7 + Math.sin(t * o.sp * 0.53 + o.ph * 2.1) * 0.3);
        var oy = o.ay * (Math.cos(t * o.sp * 0.81 + o.ph * 1.3) * 0.7 + Math.sin(t * o.sp * 0.37 + o.ph) * 0.3);
        var bx = (o.x + ox) * w;
        var by = (o.y + oy) * h;

        // 鼠标只是“拉”一点点：每团云按自身权重朝鼠标偏移，所以鼠标在一侧时另一侧仍有亮度
        var near = Math.exp(-((pointer.x - o.x) * (pointer.x - o.x) + (pointer.y - o.y) * (pointer.y - o.y)) / 0.28);
        var pull = o.pull * (0.5 + 0.5 * near);
        bx += (pointer.x * w - bx) * pull;
        by += (pointer.y * h - by) * pull;

        // 形状缓慢呼吸
        var breathe = 1 + 0.10 * Math.sin(t * o.sp * 0.9 + o.ph * 1.7);
        var rot = 0.6 * Math.sin(t * o.sp * 0.31 + o.ph) + o.ph * 0.5;
        var rx = o.rad * m * o.sx * breathe;
        var ry = o.rad * m * o.sy * breathe;
        var alpha = o.pa * strength / 0.22 * boost * (0.82 + 0.18 * near);

        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(rot);
        ctx.scale(1, ry / rx);
        ctx.globalAlpha = alpha > 1 ? 1 : alpha;
        ctx.drawImage(sprite, -rx, -rx, rx * 2, rx * 2);
        ctx.restore();
      }
      ctx.globalCompositeOperation = 'source-over';

      // 很轻的颗粒，打散渐变色带
      if (grain > 0) {
        if (!noise) buildNoise();
        ctx.globalCompositeOperation = 'overlay';
        ctx.globalAlpha = grain;
        ctx.fillStyle = noise;
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }
    }

    function tick(now) {
      raf = 0;
      if (!active || !visible) return;
      if (!lastNow) lastNow = now;
      var elapsed = now - lastNow;
      if (elapsed < FRAME_MS - 1) { raf = requestAnimationFrame(tick); return; }   // 不到 30fps 就先不画
      var dt = Math.min(0.05, elapsed / 1000);
      lastNow = now;
      var k = dt * 60;                                   // 缓动按时间折算，帧率变了手感也不变
      var ke = 1 - Math.pow(1 - ease, k);
      pointer.x += (goal.x - pointer.x) * ke;
      pointer.y += (goal.y - pointer.y) * ke;
      mouseEnergy += (energyGoal - mouseEnergy) * (1 - Math.pow(0.97, k));
      energyGoal *= Math.pow(0.985, k);
      draw(now);
      raf = requestAnimationFrame(tick);
    }

    function wake() {
      if (active && visible && !raf) { lastNow = 0; raf = requestAnimationFrame(tick); }
    }

    function onMove(e) {
      if (!active || e.pointerType === 'touch') return;
      if (!rect) rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      goal.x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      goal.y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
      energyGoal = Math.min(1, energyGoal + 0.5);
    }

    function onVisibility() { if (!document.hidden) wake(); }

    var ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    if (ro) ro.observe(canvas.parentElement); else window.addEventListener('resize', resize);
    var io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(function (entries) {
      visible = entries.some(function (en) { return en.isIntersecting; });
      if (visible) wake();
    }) : null;
    if (io) io.observe(canvas);
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    resize();

    return {
      setActive: function (on) {
        active = !!on;
        if (active) { t0 = performance.now(); wake(); }
        else { cancelAnimationFrame(raf); raf = 0; }
      },
      destroy: function () {
        cancelAnimationFrame(raf);
        if (ro) ro.disconnect(); else window.removeEventListener('resize', resize);
        if (io) io.disconnect();
        window.removeEventListener('pointermove', onMove);
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }

  window.softGlow = softGlow;
})();
