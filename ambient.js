/* ambientScore — 极简环境音乐（Web Audio 实时合成，无音频文件、无依赖、无版权风险）。
   气质：温暖、缓慢、留白多。以 D 大调的四组和弦缓慢交替作底（长音铺底），
   上面零星落几个五声音阶的轻音，像光线落在材质上。
   用法：ambientScore().toggle() / .start() / .stop() / .isPlaying */
(function () {
  'use strict';

  function ambientScore() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;

    var ctx = null, master = null, wet = null, timer = 0, playing = false, step = 0, started = false;
    var VOLUME = 0.5;

    // 和弦进行：每组 6~7 秒，缓慢交替
    var CHORDS = [
      [38, 45, 54, 57, 61, 64],   // Dmaj9
      [35, 42, 50, 57, 61],       // Bm9
      [43, 50, 54, 57, 59],       // Gmaj9
      [45, 52, 59, 61, 66]        // A6/9
    ];
    var SCALE = [62, 64, 66, 69, 71, 74, 76, 78, 81, 83];   // D 大调五声

    function hz(m) { return 440 * Math.pow(2, (m - 69) / 12); }

    function build() {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0;

      var comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18; comp.ratio.value = 2.5; comp.attack.value = 0.05; comp.release.value = 0.6;
      master.connect(comp); comp.connect(ctx.destination);

      // 混响：用衰减噪声生成一个长尾脉冲响应
      var len = Math.floor(ctx.sampleRate * 4.2), ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (var ch = 0; ch < 2; ch++) {
        var d = ir.getChannelData(ch);
        for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
      }
      var conv = ctx.createConvolver(); conv.buffer = ir;
      var wetGain = ctx.createGain(); wetGain.gain.value = 0.55;
      conv.connect(wetGain); wetGain.connect(master);
      wet = conv;
    }

    function send(node, amount) {
      var g = ctx.createGain(); g.gain.value = amount;
      node.connect(g); g.connect(wet);
    }

    /* 长音铺底：每组和弦一次，缓起缓落 */
    function pad(notes, at, dur) {
      notes.forEach(function (m, i) {
        var f = hz(m), t = at + i * 0.12;
        var g = ctx.createGain(), lp = ctx.createBiquadFilter();
        lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 0.4;
        var peak = (i === 0 ? 0.11 : 0.07) / (1 + i * 0.12);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(peak, t + 2.6);
        g.gain.setValueAtTime(peak, t + dur - 2.2);
        g.gain.linearRampToValueAtTime(0, t + dur + 1.6);
        [['sine', 0, 1], ['triangle', 5, 0.5], ['sine', -6, 0.6]].forEach(function (v) {
          var o = ctx.createOscillator(), og = ctx.createGain();
          o.type = v[0]; o.frequency.value = f; o.detune.value = v[1];
          og.gain.value = v[2];
          o.connect(og); og.connect(lp);
          o.start(t); o.stop(t + dur + 1.8);
        });
        lp.connect(g); g.connect(master); send(g, 0.5);
      });
    }

    /* 轻音：短促、衰减快，几乎全靠混响托住 */
    function pluck(m, at, vel) {
      var f = hz(m), g = ctx.createGain(), lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.setValueAtTime(2400, at);
      lp.frequency.exponentialRampToValueAtTime(600, at + 1.6);
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(0.085 * vel, at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 3.2);
      var o = ctx.createOscillator(), o2 = ctx.createOscillator(), g2 = ctx.createGain();
      o.type = 'triangle'; o.frequency.value = f;
      o2.type = 'sine'; o2.frequency.value = f * 2; g2.gain.value = 0.22;
      o.connect(lp); o2.connect(g2); g2.connect(lp);
      lp.connect(g); g.connect(master); send(g, 0.9);
      o.start(at); o2.start(at); o.stop(at + 3.4); o2.stop(at + 3.4);
    }

    function schedule() {
      if (!playing) return;
      var now = ctx.currentTime + 0.1, dur = 6.4;
      var chord = CHORDS[step % CHORDS.length];
      pad(chord, now, dur);
      // 每组和弦里零星落 1~3 个轻音，位置和力度都随机，避免机械
      var n = 1 + Math.floor(Math.random() * 3), t = now + 1.2;
      for (var i = 0; i < n; i++) {
        t += 1.1 + Math.random() * 2.6;
        if (t < now + dur) pluck(SCALE[Math.floor(Math.random() * SCALE.length)], t, 0.6 + Math.random() * 0.5);
      }
      step++;
      timer = setTimeout(schedule, dur * 1000);
    }

    function fadeTo(v, sec) {
      var g = master.gain, now = ctx.currentTime;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(v, now + sec);
    }

    return {
      start: function () {
        if (!ctx) build();
        if (ctx.state === 'suspended') ctx.resume();
        if (playing) return;
        playing = true;
        if (!started) { started = true; step = 0; }
        fadeTo(VOLUME, 3.5);          // 缓慢淡入
        schedule();
      },
      stop: function () {
        if (!ctx || !playing) return;
        playing = false;
        clearTimeout(timer);
        fadeTo(0, 2.2);               // 缓慢淡出，尾音靠混响自然收掉
      },
      toggle: function () { if (playing) this.stop(); else this.start(); return playing; },
      isPlaying: function () { return playing; },
      resume: function () { if (ctx && ctx.state === 'suspended') ctx.resume(); }
    };
  }

  window.ambientScore = ambientScore;
})();
