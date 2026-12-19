/* app.js: everything on the page apart from the experiment engine (core.js, run in worker.js).
   Sections: hero art · live demo · experiment (controls + terminal + live chart, one run object) ·
   findings (Python reference charts) · inspector · validation grid · navigation. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var clone = function (o) { return JSON.parse(JSON.stringify(o)); };
  var pct = function (x, d) { return (x * 100).toFixed(d == null ? 1 : d) + '%'; };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var fmtList = function (a) { return a.join(', '); };

  // the settings of my Python build (THEBUILD/brainowareBuild/reservoir_vowels.py)
  var BUILD = { kind: 'size', sizes: [10, 50, 100, 300, 1000], sigmas: [0, 0.01, 0.05, 0.1, 0.3], seeds: 5,
                rho: 0.5, leak: 0.5, density: 0.1, noiseUnits: 300, inputScale: 1 };
  var SIZE_CHOICES = [10, 25, 50, 100, 200, 300, 500, 1000];
  var SIGMA_CHOICES = [0, 0.01, 0.05, 0.1, 0.2, 0.3, 0.5];
  var cfg = clone(BUILD); cfg.sizes = [10, 50, 100, 300];   // opens a little faster than the full build

  var data = null, P = null, ref = null, worker = null, job = null;

  // ------------------------------------------------------------ colours for canvas (resolved from CSS)
  var probe = document.createElement('span'); probe.style.display = 'none'; document.body.appendChild(probe);
  var C = {};
  function resolve(v) { probe.style.color = 'var(' + v + ')'; var m = getComputedStyle(probe).color.match(/[\d.]+/g) || [128, 128, 128]; return [+m[0], +m[1], +m[2]]; }
  function readColours() { ['--field', '--field-ink', '--neg', '--green', '--off', '--soft', '--ink', '--bg'].forEach(function (v) { C[v] = resolve(v); }); }
  function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (a == null ? 1 : a) + ')'; }
  function mix(a, b, t) { return 'rgb(' + Math.round(a[0] + (b[0] - a[0]) * t) + ',' + Math.round(a[1] + (b[1] - a[1]) * t) + ',' + Math.round(a[2] + (b[2] - a[2]) * t) + ')'; }
  function sized(c, h) {
    var d = window.devicePixelRatio || 1, w = c.clientWidth || 300;
    if (h) c.style.height = h + 'px'; else h = c.clientHeight || 200;
    c.width = Math.round(w * d); c.height = Math.round(h * d);
    var g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); return { g: g, w: w, h: h };
  }
  readColours();

  // ============================================================ hero art + idea icons (static SVG, drawn once)
  (function art() {
    var r = Core.rng(11), s = '', i, j;
    // left: an organoid on an electrode array
    s += '<defs><radialGradient id="org" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="var(--bio-hi)"/><stop offset="1" stop-color="var(--bio)"/></radialGradient></defs>';
    s += '<rect x="10" y="40" width="290" height="320" rx="22" fill="var(--chip)"/>';
    for (i = 0; i < 8; i++) for (j = 0; j < 8; j++) {
      var ex = 45 + i * 31, ey = 82 + j * 31;
      s += '<line x1="' + ex + '" y1="' + ey + '" x2="' + ex + '" y2="' + (ey + 10) + '" stroke="var(--trace)" stroke-width="1.5"/><rect x="' + (ex - 4) + '" y="' + (ey - 4) + '" width="8" height="8" rx="2" fill="var(--pad)"/>';
    }
    var pts = [], k, n = 26;
    for (k = 0; k < n; k++) { var a = k / n * Math.PI * 2, rr = 92 + (r() - 0.5) * 22; pts.push([155 + Math.cos(a) * rr, 200 + Math.sin(a) * rr * 0.9]); }
    var path = 'M' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1);
    for (k = 0; k < n; k++) { var p0 = pts[k], p1 = pts[(k + 1) % n], mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2; path += ' Q' + p0[0].toFixed(1) + ' ' + p0[1].toFixed(1) + ' ' + mx.toFixed(1) + ' ' + my.toFixed(1); }
    s += '<ellipse cx="160" cy="300" rx="95" ry="14" fill="var(--shadow)"/>';
    s += '<path d="' + path + 'Z" fill="url(#org)"/>';
    for (k = 0; k < 70; k++) { var ra = Math.sqrt(r()) * 78, an = r() * Math.PI * 2; s += '<circle cx="' + (155 + Math.cos(an) * ra).toFixed(1) + '" cy="' + (200 + Math.sin(an) * ra * 0.88).toFixed(1) + '" r="' + (2 + r() * 3).toFixed(1) + '" fill="var(--bio-dark)" fill-opacity="' + (0.15 + r() * 0.3).toFixed(2) + '"/>'; }
    // right: a simulated network
    s += '<rect x="340" y="40" width="290" height="320" rx="22" fill="var(--field)"/>';
    var N = [], m = 46;
    for (k = 0; k < m; k++) { var rad = Math.sqrt((k + 0.5) / m) * 120, ang = k * 2.39996 + (r() - 0.5) * 0.4; N.push([485 + Math.cos(ang) * rad, 200 + Math.sin(ang) * rad]); }
    for (k = 0; k < m; k++) for (j = 0; j < 3; j++) { var t = Math.floor(r() * m); if (t !== k) s += '<line x1="' + N[k][0].toFixed(1) + '" y1="' + N[k][1].toFixed(1) + '" x2="' + N[t][0].toFixed(1) + '" y2="' + N[t][1].toFixed(1) + '" stroke="var(--field-ink)" stroke-opacity="0.16"/>'; }
    N.forEach(function (q) { var v = r(); s += '<circle cx="' + q[0].toFixed(1) + '" cy="' + q[1].toFixed(1) + '" r="' + (3.5 + v * 4).toFixed(1) + '" fill="' + (v > 0.55 ? 'var(--field-ink)' : 'var(--neg)') + '" stroke="var(--field-ink)" stroke-opacity="0.45"/>'; });
    // the shared role
    s += '<g class="role"><rect x="270" y="186" width="100" height="28" rx="14" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.5"/><text x="320" y="205" text-anchor="middle">same role</text></g>';
    $('heroArt').innerHTML = s;

    var ICO = {
      wave: function () { var o = ''; for (var c = 0; c < 6; c++) { var d = ''; for (var x = 0; x <= 120; x += 6) d += (x ? 'L' : 'M') + x + ' ' + (10 + c * 10 + Math.sin(x / 14 + c) * 3.5).toFixed(1); o += '<path d="' + d + '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-opacity="' + (0.35 + c * 0.11) + '"/>'; } return o; },
      net: function () { var q = [[18, 20], [45, 12], [75, 22], [102, 14], [30, 48], [60, 40], [90, 52], [50, 62], [110, 40]], e = [[0, 1], [1, 2], [2, 3], [0, 4], [4, 5], [5, 2], [5, 6], [6, 3], [4, 7], [7, 6], [6, 8], [1, 5], [3, 8]], o = '';
        e.forEach(function (x) { o += '<line x1="' + q[x[0]][0] + '" y1="' + q[x[0]][1] + '" x2="' + q[x[1]][0] + '" y2="' + q[x[1]][1] + '" stroke="currentColor" stroke-opacity="0.35"/>'; });
        q.forEach(function (x, i) { o += '<circle cx="' + x[0] + '" cy="' + x[1] + '" r="5" fill="' + (i % 3 ? 'currentColor' : 'var(--bg)') + '" stroke="currentColor"/>'; }); return o; },
      bars: function () { var w = [40, 62, 100, 30, 52], o = ''; w.forEach(function (x, i) { o += '<rect x="10" y="' + (6 + i * 12) + '" width="' + x + '" height="8" rx="2" fill="currentColor" fill-opacity="' + (i === 2 ? 1 : 0.3) + '"/>'; }); return o; },
      tag: function () { return '<rect x="14" y="18" width="92" height="34" rx="17" fill="none" stroke="currentColor" stroke-width="2"/><text x="60" y="40" text-anchor="middle" font-size="14" font-weight="700" fill="currentColor">speaker 3</text>'; }
    };
    document.querySelectorAll('svg[data-ico]').forEach(function (el) { el.innerHTML = ICO[el.getAttribute('data-ico')](); });
  })();

  // ============================================================ worker + jobs
  // One worker. A job is either an experiment run (src 'exp', from the controls or the terminal) or a verification run (src 'verify').
  function startWorker() {
    if (worker) worker.terminate();
    worker = new Worker('js/worker.js?v=2');
    worker.onmessage = function (e) { if (job) job.onMsg(e.data); };
    worker.onerror = function (e) { if (job) job.onMsg({ type: 'error', text: e.message || 'the worker stopped unexpectedly' }); };
    if (data) worker.postMessage({ cmd: 'init', data: data, radii: ref && ref.radii });
  }
  function busy() { return !!job; }
  function setBusy() {
    var b = busy(), exp = b && job.src === 'exp', ver = b && job.src === 'verify';
    $('runBtn').disabled = b; $('stopBtn').hidden = !exp; $('resetBtn').disabled = b;
    $('rep').disabled = b; $('repQ').disabled = b; $('repStop').hidden = !ver;
    $('runBtn').textContent = exp ? 'Running…' : 'Run experiment';
    var mem = b && job.src === 'mem';
    $('mRunBtn').disabled = b; $('mStopBtn').hidden = !mem; $('mRunBtn').textContent = mem ? 'Running…' : 'Run memory test';
  }
  function comparable(c, kind) {
    return !!(ref && data && !data.synthetic && c.leak === BUILD.leak && c.density === BUILD.density &&
              c.inputScale === BUILD.inputScale && ref.radius[String(c.rho)] && (kind === 'run' || c.noiseUnits === 300));
  }
  function pyAt(kind, rho, key, seed) {
    if (!ref) return null;
    var rows = kind === 'run' ? ref.radius[String(rho)] : ref.noise[String(rho)];
    if (!rows) return null;
    for (var i = 0; i < rows.length; i++) {
      if ((kind === 'run' ? rows[i].n : rows[i].sigma) === key) return rows[i].runs[seed] ? rows[i].runs[seed].correct : null;
    }
    return null;
  }
  // Start a job: kind 'run' (sizes) or 'noise'. Returns the run object, or null if it could not start.
  function startJob(kind, c, src, onMsg) {
    if (!data) { tLn('The dataset has not loaded yet.', 'warn'); return null; }
    if (busy()) { tLn('Already running. Type stop to cancel.', 'warn'); return null; }
    var keys = kind === 'run' ? c.sizes.slice() : c.sigmas.slice();
    var run = { kind: kind, cfg: c, keys: keys, rows: {}, base: null, cmp: comparable(c, kind), done: 0, total: keys.length * c.seeds,
                match: 0, miss: 0, t0: Date.now(), status: 'running', err: null, src: src };
    job = { src: src, run: run, onMsg: function (m) { absorb(run, m); onMsg(run, m); if (m.type === 'done' || m.type === 'error') { job = null; setBusy(); } } };
    worker.postMessage({ cmd: 'baseline' });
    worker.postMessage(kind === 'run' ? { cmd: 'experiment', cfg: { sizes: c.sizes, seeds: c.seeds, rho: c.rho, leak: c.leak, density: c.density, inputScale: c.inputScale } }
                                      : { cmd: 'noise', cfg: { noiseSigmas: c.sigmas, noiseUnits: c.noiseUnits, seeds: c.seeds, rho: c.rho, leak: c.leak, density: c.density, inputScale: c.inputScale } });
    setBusy();
    return run;
  }
  // fold one worker message into a run object (shared by both kinds of job)
  function absorb(run, m) {
    var key, row, py;
    if (m.type === 'baseline') run.base = m;
    else if (m.type === 'point' || m.type === 'npoint') {
      key = m.type === 'point' ? m.n : m.sigma;
      row = run.rows[key] || (run.rows[key] = { accs: [], correct: [], done: false });
      row.accs[m.seed] = m.acc; row.correct[m.seed] = m.correct; run.done++;
      py = run.cmp ? pyAt(run.kind, run.cfg.rho, key, m.seed) : null;
      m.py = py;
      if (py != null) { if (py === m.correct) run.match++; else run.miss++; }
    } else if (m.type === 'size_done' || m.type === 'noise_done') {
      row = run.rows[m.type === 'size_done' ? m.n : m.sigma]; row.done = true; row.mean = m.mean; row.std = m.std;
    } else if (m.type === 'done') { run.status = 'done'; run.ms = Date.now() - run.t0; }
    else if (m.type === 'error') { run.status = 'error'; run.err = m.text; run.ms = Date.now() - run.t0; }
  }
  function stopJob() {
    if (!job) return;
    var run = job.run; run.status = 'stopped'; run.ms = Date.now() - run.t0;
    var src = job.src; job = null; startWorker(); setBusy();
    if (src === 'exp') { tLn('Stopped after ' + run.done + ' of ' + run.total + ' reservoirs.', 'warn'); renderExp(); } else if (src === 'mem') renderMem(); else renderVerify();
  }

  // ============================================================ data
  function setData(d) {
    data = d; P = Core.prep(d);
    $('badge').textContent = d.synthetic ? 'data: SYNTHETIC' : 'data: Japanese Vowels'; $('badge').className = 'badge ' + (d.synthetic ? 'warn' : 'ok');
    startWorker();
    tLn('Loaded ' + d.source + ': ' + d.train.length + ' training / ' + d.test.length + ' test recordings, 12 numbers per moment, 9 speakers.', d.synthetic ? 'warn' : 'ok');
    tLn('Press Run experiment, or type help.', 'dim');
    insp.cache = {}; renderExp(); renderMem(); renderVerify(); drawInspector();
    setTimeout(trainDemo, 30);
  }
  async function loadRef() {
    try { var r = await fetch('data/reference.json'); if (r.ok) { ref = await r.json(); Core.setRadii(ref.radii); } } catch (e) { ref = null; }
  }
  async function tryAutoLoad() {
    try {
      var a = await fetch('data/ae.train'), b = await fetch('data/ae.test');
      if (!a.ok || !b.ok) throw new Error('missing');
      setData(Core.loadUCI(await a.text(), await b.text()));
    } catch (err) {
      $('badge').textContent = 'data: not loaded';
      tLn('Could not load data/ae.train and data/ae.test from this address.', 'err');
      tLn('Open the page from a web server (python -m http.server) or the live site, or type load to pick the files.', 'dim');
      $('dCap').textContent = 'The dataset could not be loaded here. Open the page from a web server or the live site.';
      renderExp();
    }
  }
  function loadJSZip() {
    return new Promise(function (res, rej) {
      if (window.JSZip) return res();
      var s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
      s.onload = res; s.onerror = function () { rej(new Error('Could not load the zip reader. Unzip the file and choose ae.train and ae.test instead.')); };
      document.head.appendChild(s);
    });
  }
  $('file').addEventListener('change', async function (e) {
    var files = Array.prototype.slice.call(e.target.files), tr = null, te = null;
    try {
      for (var i = 0; i < files.length; i++) {
        var f = files[i], nm = f.name.toLowerCase();
        if (nm.slice(-4) === '.zip') {
          await loadJSZip();
          var z = await window.JSZip.loadAsync(f), ftr = z.file(/ae\.train$/)[0], fte = z.file(/ae\.test$/)[0];
          if (!ftr || !fte) throw new Error('That zip does not contain ae.train and ae.test.');
          tr = await ftr.async('string'); te = await fte.async('string');
        } else if (nm.indexOf('train') >= 0) tr = await f.text();
        else if (nm.indexOf('test') >= 0) te = await f.text();
      }
      if (!tr || !te) throw new Error('Choose both ae.train and ae.test (or the zip).');
      setData(Core.loadUCI(tr, te));
    } catch (err) { tLn('Could not load: ' + err.message, 'err'); }
    e.target.value = '';
  });

  // ============================================================ live demo
  var demo = { R: null, model: null, nodes: null, edges: null, cur: null, raf: 0, ready: false };
  var spk = $('dSpk');
  for (var s9 = 0; s9 < 9; s9++) { var op = document.createElement('option'); op.value = s9; op.textContent = 'Speaker ' + (s9 + 1); spk.appendChild(op); }
  $('dBars').innerHTML = Array.from({ length: 9 }, function (_, k) { return '<div class="r" id="db' + k + '"><span>' + (k + 1) + '</span><div class="t"><div class="f"></div></div></div>'; }).join('');

  function trainDemo() {
    if (!P || data.synthetic) { $('dCap').textContent = 'The demo needs the real dataset.'; return; }
    $('dCap').textContent = 'Training the readout on the 270 training recordings…';
    setTimeout(function () {
      var R = Core.makeReservoir(100, { rho: 0.5, density: 0.1, inputScale: 1 }, 0);
      var Ftr = P.train.map(function (s) { return Core.features(R, s, 0.5, 0, null); });
      var Fte = P.test.map(function (s) { return Core.features(R, s, 0.5, 0, null); });
      var res = Core.ridgeAccuracy(Ftr, P.ytr, Fte, P.yte);
      demo.R = R; demo.model = { coef: res.coef, icp: res.icp }; demo.correct = res.correct;
      var n = R.n, i, p, jr = Core.rng(5);
      demo.nodes = [];
      for (i = 0; i < n; i++) { var r = Math.sqrt((i + 0.5) / n) * 0.92, a = i * 2.399963 + (jr() - 0.5) * 0.3; demo.nodes.push([r * Math.cos(a), r * Math.sin(a)]); }
      var E = [];
      for (i = 0; i < n; i++) for (p = R.rowptr[i]; p < R.rowptr[i + 1]; p++) if (R.col[p] !== i) E.push([i, R.col[p], Math.abs(R.val[p])]);
      E.sort(function (u, v) { return v[2] - u[2]; });
      demo.edges = E.slice(0, 170); demo.emax = demo.edges.length ? demo.edges[0][2] : 1;
      demo.ready = true;
      play();
    }, 20);
  }
  function pickTest() {
    var want = +spk.value, idx = [];
    for (var i = 0; i < P.yte.length; i++) if (want < 0 || P.yte[i] === want) idx.push(i);
    var cur = demo.cur ? demo.cur.idx : -1, k;
    do { k = idx[Math.floor(Math.random() * idx.length)]; } while (idx.length > 1 && k === cur);
    return k;
  }
  function play() {
    if (!demo.ready) return;
    cancelAnimationFrame(demo.raf);
    var idx = pickTest(), seq = P.test[idx], res = Core.features(demo.R, seq, 0.5, 0, null, true), H = res.hist, T = H.length, n = demo.R.n;
    var sum = new Float64Array(n), scores = [];
    for (var t = 0; t < T; t++) {
      var f = new Float64Array(2 * n);
      for (var i = 0; i < n; i++) { sum[i] += H[t][i]; f[i] = sum[i] / (t + 1); f[n + i] = H[t][i]; }
      scores.push(Core.readout(demo.model, f));   // the readout's guess if the recording ended at this moment
    }
    var truth = P.yte[idx], first = P.yte.indexOf(truth);
    demo.cur = { idx: idx, seq: seq, H: H, T: T, scores: scores, truth: truth, rec: idx - first + 1, of: Core.TEST_COUNTS[truth] };
    $('dCap').innerHTML = 'Playing speaker ' + (truth + 1) + ', test recording ' + demo.cur.rec + ' of ' + demo.cur.of + '…';
    var STEP = 190, t0 = performance.now();
    function frame(now) {
      var pos = reduce ? T - 1 : Math.max(0, Math.min(T - 1, (now - t0) / STEP));
      drawDemo(pos);
      if (pos < T - 1) demo.raf = requestAnimationFrame(frame); else endDemo();
    }
    demo.raf = requestAnimationFrame(frame);
  }
  function endDemo() {
    demo.raf = 0;
    var c = demo.cur, sc = c.scores[c.T - 1], g = 0;
    for (var k = 1; k < 9; k++) if (sc[k] > sc[g]) g = k;
    var ok = g === c.truth;
    $('dCap').innerHTML = (ok ? '<b>Correct.</b> ' : '<b>A miss.</b> ') + 'Speaker ' + (c.truth + 1) + ' said this (test recording ' + c.rec + ' of ' + c.of + '); the readout guessed speaker ' + (g + 1) + '.' +
      (ok ? '' : ' This reservoir gets ' + (370 - demo.correct) + ' of the 370 test recordings wrong, and this is one of them.');
  }
  function drawDemo(pos) {
    var c = demo.cur, T = c.T, t0 = Math.floor(pos), t1 = Math.min(T - 1, t0 + 1), fr = pos - t0, n = demo.R.n, i;
    var ink = C['--field-ink'], neg = C['--neg'];
    var A = sized($('dNet')), g = A.g, w = A.w, h = A.h, R0 = Math.min(w, h) / 2 - 8, cx = w / 2, cy = h / 2;
    var x = new Float64Array(n);
    for (i = 0; i < n; i++) x[i] = c.H[t0][i] * (1 - fr) + c.H[t1][i] * fr;
    g.beginPath(); g.arc(cx, cy, R0 + 4, 0, Math.PI * 2); g.fillStyle = rgba(ink, 0.05); g.fill();
    demo.edges.forEach(function (e) {
      var a = demo.nodes[e[1]], b = demo.nodes[e[0]], act = Math.min(1, Math.abs(x[e[1]]) * 2);
      g.strokeStyle = rgba(ink, 0.05 + 0.3 * act * e[2] / demo.emax); g.lineWidth = 0.6 + act * 0.9;
      g.beginPath(); g.moveTo(cx + a[0] * R0, cy + a[1] * R0); g.lineTo(cx + b[0] * R0, cy + b[1] * R0); g.stroke();
    });
    for (i = 0; i < n; i++) {
      var v = Math.max(-1, Math.min(1, x[i] * 1.6)), p = demo.nodes[i], rr = 2.6 + Math.abs(v) * 4.2;
      g.beginPath(); g.arc(cx + p[0] * R0, cy + p[1] * R0, rr, 0, Math.PI * 2);
      g.fillStyle = v >= 0 ? rgba(ink, 0.2 + 0.8 * v) : rgba(neg, 0.35 + 0.65 * -v); g.fill();
      g.strokeStyle = rgba(ink, 0.35); g.lineWidth = 0.8; g.stroke();
    }
    var B = sized($('dIn')), gi = B.g, cw = B.w / T, rh = (B.h - 4) / 12;
    for (var ch = 0; ch < 12; ch++) for (var t = 0; t < T; t++) {
      var u = c.seq[t][ch];
      gi.fillStyle = u >= 0 ? rgba(ink, 0.08 + 0.75 * u) : rgba(neg, 0.25 + 0.7 * -u);
      gi.fillRect(t * cw + 0.5, 2 + ch * rh + 0.5, cw - 1, rh - 1);
    }
    gi.fillStyle = rgba(ink, 0.9); gi.fillRect(Math.min(B.w - 2, (pos + 0.5) * cw - 1), 0, 2, B.h);
    var sc = c.scores[t0], best = 0, k;
    for (k = 1; k < 9; k++) if (sc[k] > sc[best]) best = k;
    for (k = 0; k < 9; k++) {
      var el = $('db' + k), val = Math.max(0, Math.min(1, (sc[k] + 1) / 2));
      el.querySelector('.f').style.width = (val * 100).toFixed(1) + '%';
      el.className = 'r' + (k === best ? ' win' : '') + (k === c.truth ? ' truth' : '');
    }
  }
  $('dPlay').addEventListener('click', play);
  spk.addEventListener('change', play);

  // ============================================================ charts (one SVG function for every chart on the page)
  // spec: { box, kind: 'size'|'noise', series: [{ label, cls, points: [{k, mean, std}], dots: [{k, y}], end }], base, xLabel, aria }
  // optional (memory test only): noVals (no value labels), vline: { k, label }, baseText, endLabels (series.end drawn right of the last point)
  function chart(spec) {
    var box = spec.box, W = Math.max(260, box.clientWidth || 600), H = Math.round(Math.min(360, Math.max(240, W * 0.56)));
    var Lm = 46, Rm = spec.endLabels ? 30 : 14, Tm = 26, Bm = 46, pw = W - Lm - Rm, ph = H - Tm - Bm, pad = 24;
    var keys = [];
    spec.series.forEach(function (sr) { sr.points.concat(sr.dots).forEach(function (p) { if (keys.indexOf(p.k) < 0) keys.push(p.k); }); });
    if (spec.keys) spec.keys.forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    keys.sort(function (a, b) { return a - b; });
    var vals = [];
    if (spec.base != null) vals.push(spec.base);
    spec.series.forEach(function (sr) { sr.points.forEach(function (p) { vals.push(p.mean - p.std, p.mean); }); sr.dots.forEach(function (d) { vals.push(d.y); }); });
    if (!vals.length) vals.push(95);
    var lo = Math.floor(Math.min.apply(null, vals) - 1), hi = 100;
    if (hi - lo < 6) lo = hi - 6;
    var Y = function (v) { return Tm + (hi - v) / (hi - lo) * ph; };
    var logx = spec.kind === 'size' && keys.length && keys[0] > 0;
    var X = function (k) {
      var f, i = keys.indexOf(k);
      if (logx) f = keys.length > 1 ? (Math.log(k) - Math.log(keys[0])) / (Math.log(keys[keys.length - 1]) - Math.log(keys[0])) : 0.5;
      else f = keys.length > 1 ? i / (keys.length - 1) : 0.5;
      return Lm + pad + f * (pw - 2 * pad);
    };
    var step = hi - lo > 50 ? 10 : hi - lo > 20 ? 5 : hi - lo > 8 ? 2 : 1, s = '';
    for (var v = Math.ceil(lo / step) * step; v <= hi; v += step)
      s += '<line x1="' + Lm + '" x2="' + (W - Rm) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" class="grid"/><text x="' + (Lm - 8) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + v + '%</text>';
    keys.forEach(function (k) { s += '<text x="' + X(k) + '" y="' + (H - Bm + 20) + '" text-anchor="middle">' + k + '</text>'; });
    s += '<text x="' + (Lm + pw / 2) + '" y="' + (H - 6) + '" text-anchor="middle">' + esc(spec.xLabel) + '</text>';
    if (spec.vline && keys.indexOf(spec.vline.k) >= 0) {
      s += '<line x1="' + X(spec.vline.k) + '" x2="' + X(spec.vline.k) + '" y1="' + Tm + '" y2="' + (H - Bm) + '" class="vline"/>';
      s += '<text x="' + X(spec.vline.k) + '" y="' + (Tm - 8) + '" text-anchor="middle">' + esc(spec.vline.label) + '</text>';
    }
    if (spec.base != null && spec.baseText) {
      s += '<line x1="' + Lm + '" x2="' + (W - Rm) + '" y1="' + Y(spec.base) + '" y2="' + Y(spec.base) + '" class="base"/>';
      s += '<text x="' + (Lm + 6) + '" y="' + (Y(spec.base) + 16) + '">' + esc(spec.baseText) + '</text>';
    } else if (spec.base != null) {
      s += '<line x1="' + Lm + '" x2="' + (W - Rm) + '" y1="' + Y(spec.base) + '" y2="' + Y(spec.base) + '" class="base"/>';
      s += spec.kind === 'size' ? '<text x="' + (W - Rm) + '" y="' + (Y(spec.base) + 16) + '" text-anchor="end">no reservoir ' + spec.base.toFixed(1) + '%</text>'
                                : '<text x="' + (Lm + 6) + '" y="' + (Y(spec.base) + 16) + '">no reservoir ' + spec.base.toFixed(1) + '%</text>';
    }
    var ends = [];
    spec.series.forEach(function (sr, si) {
      sr.dots.forEach(function (d) { s += '<circle cx="' + X(d.k).toFixed(1) + '" cy="' + Y(d.y).toFixed(1) + '" r="3" class="dot ' + sr.cls + '"/>'; });
      var pts = sr.points.slice().sort(function (a, b) { return a.k - b.k; });
      if (pts.length > 1) s += '<path d="' + pts.map(function (p, i) { return (i ? 'L' : 'M') + X(p.k).toFixed(1) + ' ' + Y(p.mean).toFixed(1); }).join('') + '" class="line ' + sr.cls + '"/>';
      pts.forEach(function (p) {
        var x = X(p.k), a = Y(Math.max(lo, p.mean - p.std)), b = Y(Math.min(hi, p.mean + p.std));
        s += '<line x1="' + x + '" x2="' + x + '" y1="' + a + '" y2="' + b + '" class="err ' + sr.cls + '"/>';
        s += '<circle cx="' + x + '" cy="' + Y(p.mean) + '" r="5" class="mean ' + sr.cls + '"><title>' + esc(sr.label + ': ' + p.k + ' → ' + p.mean.toFixed(1) + '% ± ' + p.std.toFixed(1)) + '</title></circle>';
        if (si === 0 && !spec.noVals) { var ty = Math.min(b, Y(p.mean) - 6) - 6; if (ty < 12) ty = a + 16; s += '<text class="val" x="' + x + '" y="' + ty + '" text-anchor="middle">' + p.mean.toFixed(1) + '</text>'; }
      });
      if (spec.endLabels && sr.end != null && pts.length) { var lp = pts[pts.length - 1]; ends.push({ x: X(lp.k) + 9, y: Y(lp.mean) + 4, t: sr.end }); }
    });
    // end labels: push apart vertically so close lines stay readable
    ends.sort(function (a, b) { return a.y - b.y; });
    for (var ei = 1; ei < ends.length; ei++) if (ends[ei].x === ends[ei - 1].x && ends[ei].y < ends[ei - 1].y + 13) ends[ei].y = ends[ei - 1].y + 13;
    ends.forEach(function (e) { s += '<text class="endlab" x="' + e.x + '" y="' + e.y + '">' + esc(e.t) + '</text>'; });
    box.innerHTML = '<svg class="chart" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(spec.aria) + '">' + s + '</svg>' +
      '<div class="legend">' + spec.series.map(function (sr) { return '<span><i class="' + sr.cls + '"></i>' + esc(sr.label) + '</span>'; }).join('') +
      (spec.base != null ? '<span><i class="basekey"></i>' + esc(spec.baseLabel || 'No reservoir') + '</span>' : '') + '</div>';
  }
  function runSeries(run, label, cls) { // a run object -> one chart series
    var pts = [], dots = [];
    run.keys.forEach(function (k) {
      var r = run.rows[k]; if (!r) return;
      r.accs.forEach(function (a) { if (a != null) dots.push({ k: k, y: a * 100 }); });
      if (r.done) pts.push({ k: k, mean: r.mean * 100, std: r.std * 100 });
    });
    return { label: label, cls: cls, points: pts, dots: dots };
  }

  // ============================================================ experiment: settings, terminal and live chart
  var runs = [];                 // every experiment run this visit, newest last
  var showPrev = false;

  // ---- controls <-> cfg
  function pills(box, choices, chosen, fmt) {
    box.innerHTML = choices.map(function (v) { return '<button type="button" class="pill" data-v="' + v + '" aria-pressed="' + (chosen.indexOf(v) >= 0) + '">' + fmt(v) + '</button>'; }).join('');
  }
  function syncControls() {
    $('kSize').setAttribute('aria-checked', cfg.kind === 'size'); $('kNoise').setAttribute('aria-checked', cfg.kind === 'noise');
    $('fsSizes').hidden = cfg.kind !== 'size'; $('fsNoise').hidden = cfg.kind !== 'noise';
    $('kHint').textContent = cfg.kind === 'size' ? 'Compare networks with different numbers of neurons.' : 'Add random jitter inside one network and see how much it can take.';
    pills($('sizes'), SIZE_CHOICES.concat(cfg.sizes.filter(function (n) { return SIZE_CHOICES.indexOf(n) < 0; })).sort(function (a, b) { return a - b; }), cfg.sizes, function (v) { return v; });
    pills($('sigmas'), SIGMA_CHOICES.concat(cfg.sigmas.filter(function (n) { return SIGMA_CHOICES.indexOf(n) < 0; })).sort(function (a, b) { return a - b; }), cfg.sigmas, function (v) { return v; });
    [['rho', 'rhoO'], ['seeds', 'seedsO'], ['leak', 'leakO'], ['density', 'densityO'], ['nUnits', 'nUnitsO2']].forEach(function (p) {
      var key = p[0] === 'nUnits' ? 'noiseUnits' : p[0]; $(p[0]).value = cfg[key]; $(p[1]).textContent = cfg[key];
    });
    $('nUnitsO').textContent = cfg.noiseUnits;
    estimate();
  }
  function estimate() {
    var per = function (n) { return n <= 100 ? 0.25 : n <= 300 ? 1 : n <= 500 ? 2.2 : 5; }, t = 0, count;
    if (cfg.kind === 'size') { count = cfg.sizes.length * cfg.seeds; cfg.sizes.forEach(function (n) { t += per(n) * cfg.seeds; }); }
    else { count = cfg.sigmas.length * cfg.seeds; t = count * per(cfg.noiseUnits) * 1.4; }
    var cmp = comparable(cfg, cfg.kind === 'size' ? 'run' : 'noise');
    $('estimate').textContent = count + ' reservoirs, about ' + (t < 60 ? Math.max(2, Math.round(t)) + ' seconds' : Math.round(t / 60) + ' minutes') + ' on a laptop. ' +
      (cmp ? 'My Python build ran these settings, so the results will be checked against it.' : 'My Python build never ran these settings, so there is nothing to check them against.');
  }
  function setting(cmdLine) { tLn(cmdLine, 'cmd'); }   // log a change made with the controls, as the command it equals
  $('kSize').onclick = function () { cfg.kind = 'size'; syncControls(); setting('$ set test sizes'); };
  $('kNoise').onclick = function () { cfg.kind = 'noise'; syncControls(); setting('$ set test noise'); };
  $('sizes').addEventListener('click', function (e) {
    var b = e.target.closest('.pill'); if (!b) return; var v = +b.getAttribute('data-v'), i = cfg.sizes.indexOf(v);
    if (i >= 0) { if (cfg.sizes.length === 1) return; cfg.sizes.splice(i, 1); } else { if (cfg.sizes.length >= 8) return; cfg.sizes.push(v); cfg.sizes.sort(function (a, c) { return a - c; }); }
    syncControls(); setting('$ set units ' + cfg.sizes.join(','));
  });
  $('sigmas').addEventListener('click', function (e) {
    var b = e.target.closest('.pill'); if (!b) return; var v = +b.getAttribute('data-v'), i = cfg.sigmas.indexOf(v);
    if (i >= 0) { if (cfg.sigmas.length === 1) return; cfg.sigmas.splice(i, 1); } else { cfg.sigmas.push(v); cfg.sigmas.sort(function (a, c) { return a - c; }); }
    syncControls(); setting('$ set noise ' + cfg.sigmas.join(','));
  });
  [['rho', 'rho', 'radius', parseFloat], ['seeds', 'seeds', 'seeds', parseInt], ['leak', 'leak', 'leak', parseFloat], ['density', 'density', 'density', parseFloat], ['nUnits', 'noiseUnits', 'noiseunits', parseInt]].forEach(function (p) {
    var el = $(p[0]);
    el.addEventListener('input', function () { cfg[p[1]] = +(p[3](el.value)).toFixed(2); syncControls(); });
    el.addEventListener('change', function () { setting('$ set ' + p[2] + ' ' + cfg[p[1]]); });
  });
  $('runBtn').onclick = function () { exec(cfg.kind === 'size' ? 'run' : 'noise'); };
  $('stopBtn').onclick = function () { exec('stop'); };
  $('resetBtn').onclick = function () { exec('reset'); };
  $('prevChk').onchange = function () { showPrev = this.checked; renderExp(); };

  // ---- running
  function runExp(kind, c) {
    var run = startJob(kind, c, 'exp', onExpMsg);
    if (!run) return;
    run.id = runs.length + 1; runs.push(run);
    var what = kind === 'run' ? c.sizes.length + ' sizes (' + fmtList(c.sizes) + ' neurons)' : c.sigmas.length + ' noise levels at ' + c.noiseUnits + ' neurons';
    tLn('Run ' + run.id + ': ' + what + ' × ' + c.seeds + ' seeds, radius ' + c.rho + ', leak ' + c.leak + ', density ' + c.density, 'bold');
    if (kind === 'run' && c.sizes.some(function (n) { return n > 300; })) tLn('Reservoirs over 300 neurons take a few seconds each.', 'dim');
    prog = tLn(bar(0, run.total), 'acc');
    renderExp();
  }
  var prog = null;
  function onExpMsg(run, m) {
    if (m.type === 'baseline') tLn('  baseline, no reservoir: ' + pct(m.acc) + '  (' + m.correct + '/' + m.total + ')' + (run.cmp ? (m.correct === ref.baseline.correct ? '   = Python ✓' : '   Python ' + ref.baseline.correct) : ''), 'warn');
    else if (m.type === 'point' || m.type === 'npoint') {
      var key = m.type === 'point' ? 'n=' + String(m.n).padEnd(5) : 'noise ' + String(m.sigma).padEnd(5);
      tLn('  ' + key + ' seed ' + m.seed + '   ' + pct(m.acc) + '  (' + m.correct + '/' + m.total + ')' + (m.py == null ? '' : m.py === m.correct ? '   = Python ✓' : '   Python ' + m.py) + '   ' + (m.ms / 1000).toFixed(1) + 's', 'dim');
      if (prog) prog.textContent = bar(run.done, run.total);
    } else if (m.type === 'size_done' || m.type === 'noise_done') {
      tLn('→ ' + (m.type === 'size_done' ? String(m.n).padEnd(5) + ' neurons' : 'noise ' + String(m.sigma).padEnd(5)) + ': ' + pct(m.mean) + ' ± ' + pct(m.std), 'acc');
    } else if (m.type === 'done') {
      tLn('Done in ' + (run.ms / 1000).toFixed(1) + 's. The chart now shows run ' + run.id + '.', 'ok');
      if (run.match + run.miss) tLn(run.miss ? run.miss + ' reservoir(s) differ from the Python build.' : 'All ' + run.match + ' reservoirs match my Python build exactly.', run.miss ? 'err' : 'ok');
      if (data.synthetic) tLn('These are SYNTHETIC results: a pipeline check only. Do not report them.', 'warn');
    } else if (m.type === 'error') tLn('Error: ' + m.text, 'err');
    renderExp();
  }

  // ---- rendering the run
  function cfgText(run) {
    var c = run.cfg;
    return (run.kind === 'run' ? 'Sizes ' + fmtList(c.sizes) + ' neurons' : 'Noise ' + fmtList(c.sigmas) + ' at ' + c.noiseUnits + ' neurons') +
      ' · ' + c.seeds + ' seed' + (c.seeds > 1 ? 's' : '') + ' each · radius ' + c.rho + ' · leak ' + c.leak + ' · density ' + c.density + (data && data.synthetic ? ' · SYNTHETIC data' : '');
  }
  function renderExp() {
    var run = runs[runs.length - 1], box = $('liveChart');
    var prev = null;
    for (var i = runs.length - 2; i >= 0; i--) if (runs[i].kind === (run && run.kind) && runs[i].done) { prev = runs[i]; break; }
    $('prevWrap').hidden = !prev;
    if (!run) {
      $('runTitle').textContent = 'No run yet';
      $('runCfg').textContent = data ? 'Choose settings and press Run experiment. The chart will be drawn from what the run returns.' : 'Waiting for the dataset to load…';
      box.innerHTML = '<div class="empty"><svg viewBox="0 0 200 90" aria-hidden="true"><path d="M10 80 L190 80 M10 10 L10 80" class="ax"/><path d="M20 60 L60 30 L110 22 L180 20" class="ghost"/></svg><p>Results will appear here after you run the experiment.</p></div>';
      $('liveStats').innerHTML = ''; $('liveCheck').hidden = true; $('prog').hidden = true; return;
    }
    var st = run.status === 'running' ? 'running, ' + run.done + ' of ' + run.total + ' reservoirs' : run.status === 'done' ? 'finished in ' + (run.ms / 1000).toFixed(1) + ' s' : run.status === 'stopped' ? 'stopped after ' + run.done + ' of ' + run.total : 'failed';
    $('runTitle').textContent = 'Run ' + run.id + ': ' + (run.kind === 'run' ? 'reservoir size' : 'noise') + ', ' + st;
    $('runCfg').textContent = cfgText(run);
    $('prog').hidden = run.status !== 'running'; $('progBar').style.width = (run.total ? run.done / run.total * 100 : 0) + '%';
    if (run.status === 'error') { box.innerHTML = '<div class="empty err"><p>The run failed: ' + esc(run.err) + '</p><p>Nothing is drawn for a failed run. Try again, or reload the page.</p></div>'; $('liveStats').innerHTML = ''; $('liveCheck').hidden = true; return; }
    if (!run.done && !run.base) { box.innerHTML = '<div class="empty"><p>Building the first reservoir…</p></div>'; }
    else {
      var series = [runSeries(run, 'Run ' + run.id + ' (this run)', 's-live')];
      if (showPrev && prev) series.push(runSeries(prev, 'Run ' + prev.id + ': ' + cfgText(prev), 's-prev'));
      chart({ box: box, kind: run.kind === 'run' ? 'size' : 'noise', series: series, keys: run.keys, base: run.base ? run.base.acc * 100 : null, baseLabel: 'No reservoir (this run)',
              xLabel: run.kind === 'run' ? 'reservoir size (neurons)' : 'noise added inside a ' + run.cfg.noiseUnits + '-neuron reservoir', aria: 'Test accuracy from run ' + run.id });
    }
    // headline numbers, from this run only
    var s = '', rows = run.keys.map(function (k) { return { k: k, r: run.rows[k] }; }).filter(function (x) { return x.r && x.r.done; });
    if (run.base) s += '<div><b>' + pct(run.base.acc) + '</b><span>no reservoir (' + run.base.correct + ' of 370)</span></div>';
    if (rows.length) {
      if (run.kind === 'run') {
        var best = rows.reduce(function (a, x) { return x.r.mean > a.r.mean ? x : a; });
        s += '<div><b class="g">' + pct(best.r.mean) + '</b><span>best: ' + best.k + ' neurons, ± ' + pct(best.r.std) + ' across seeds</span></div>';
        if (run.base) { var d = (best.r.mean - run.base.acc) * 100; s += '<div><b>' + (d >= 0 ? '+' : '') + d.toFixed(1) + '</b><span>points ' + (d >= 0 ? 'above' : 'below') + ' the baseline</span></div>'; }
      } else {
        var firstR = rows[0], lastR = rows[rows.length - 1];
        s += '<div><b class="g">' + pct(firstR.r.mean) + '</b><span>at noise ' + firstR.k + '</span></div>';
        if (rows.length > 1) s += '<div><b>' + pct(lastR.r.mean) + '</b><span>at noise ' + lastR.k + '</span></div>';
      }
    }
    $('liveStats').innerHTML = s;
    // verification line
    var ck = $('liveCheck'); ck.hidden = false;
    if (!run.cmp) ck.innerHTML = '<span class="na">Not checked</span> My Python build never ran these settings, so there is no reference to compare this run with.';
    else {
      var checked = run.match + run.miss, extra = run.done > checked ? ' The other ' + (run.done - checked) + ' use sizes or seeds my Python build didn’t run, so they aren’t checked.' : '';
      if (!checked && run.done) ck.innerHTML = '<span class="na">Not checked</span> None of these sizes or seeds were in my Python build.';
      else if (!checked) ck.innerHTML = '<span class="na">Checking</span> Each reservoir will be compared with the same seed in my Python build.';
      else if (run.miss) ck.innerHTML = '<span class="no">' + run.miss + ' differ</span> ' + run.match + ' of ' + checked + ' checked reservoirs match my Python build.' + extra;
      else ck.innerHTML = '<span class="ok">' + run.match + ' of ' + checked + ' match</span> Each checked reservoir gives exactly the same result as the same seed in my Python build.' + extra;
    }
  }
  new ResizeObserver(function () { if (runs.length) renderExp(); }).observe($('liveChart'));

  // ============================================================ memory test tab (Core.runMemory, not part of the Python build)
  // Same engine; the readout sees only the final state, read after k moments of silence. Fixed settings, chosen in a Node
  // prototype before this tab was built: the effect is clear with these and a run takes well under a minute.
  var MEM = { radii: [0.1, 0.3, 0.5, 0.7, 0.9, 1.0, 1.2, 1.5], silences: [0, 10, 20, 40], n: 100, leak: 1, density: 0.1, inputScale: 1, seeds: 3 };
  var MEM_CLS = ['s-m0', 's-m1', 's-m2', 's-m3'];
  var memRuns = [];

  function selectTab(mem, focus) {
    $('tabMain').setAttribute('aria-selected', !mem); $('tabMem').setAttribute('aria-selected', mem);
    $('tabMain').tabIndex = mem ? -1 : 0; $('tabMem').tabIndex = mem ? 0 : -1;
    $('panelMain').hidden = mem; $('panelMem').hidden = !mem;
    if (focus) $(mem ? 'tabMem' : 'tabMain').focus();
    if (mem) renderMem(); else if (runs.length) renderExp();
  }
  $('tabMain').onclick = function () { selectTab(false); };
  $('tabMem').onclick = function () { selectTab(true); };
  $('tabMain').parentNode.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'Home') { e.preventDefault(); selectTab(false, true); }
    else if (e.key === 'ArrowRight' || e.key === 'End') { e.preventDefault(); selectTab(true, true); }
  });

  function syncMem() {
    Array.prototype.forEach.call($('mSeeds').children, function (b) { b.setAttribute('aria-checked', +b.getAttribute('data-v') === MEM.seeds); });
    var count = MEM.seeds * MEM.radii.length, t = count * 1.9;   // about 1.9 s per reservoir (measured: 3 seeds took 44 s in the browser)
    $('mEstimate').textContent = count + ' reservoirs, about ' + Math.round(t / 5) * 5 + ' seconds on a laptop.' +
      (MEM.seeds > 1 ? ' The chart fills in one pass over all radii per seed, so a first full picture appears after about ' + Math.round(t / MEM.seeds / 5) * 5 + ' seconds.' : '');
  }
  $('mSeeds').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || busy()) return;
    MEM.seeds = +b.getAttribute('data-v'); syncMem();
  });
  $('mRunBtn').onclick = function () { runMem(); };
  $('mStopBtn').onclick = function () { if (job && job.src === 'mem') stopJob(); };

  function runMem() {
    if (!data || busy()) return;
    var c = clone(MEM);
    var run = { cfg: c, rows: {}, ctrl: {}, base: null, done: 0, total: c.seeds * c.radii.length, t0: Date.now(), status: 'running', err: null, id: memRuns.length + 1 };
    memRuns.push(run);
    job = { src: 'mem', run: run, onMsg: function (m) {
      if (m.type === 'mbaseline') run.base = m;
      else if (m.type === 'mpoint') {
        m.accs.forEach(function (a) { var key = a.silence + '|' + m.rho; (run.rows[key] = run.rows[key] || [])[m.seed] = a.acc; });
        (run.ctrl[m.rho] = run.ctrl[m.rho] || [])[m.seed] = m.ctrl.acc;
        run.done++;
      } else if (m.type === 'done') { run.status = 'done'; run.ms = Date.now() - run.t0; }
      else if (m.type === 'error') { run.status = 'error'; run.err = m.text; run.ms = Date.now() - run.t0; }
      if (m.type === 'done' || m.type === 'error') { job = null; setBusy(); }
      renderMem();
    } };
    worker.postMessage({ cmd: 'memory', cfg: { radii: c.radii, silences: c.silences, seeds: c.seeds, n: c.n, leak: c.leak, density: c.density, inputScale: c.inputScale } });
    setBusy(); renderMem();
  }

  function memStats(arr) { var a = (arr || []).filter(function (v) { return v != null; }); return a.length ? { mean: Core.mean(a) * 100, std: Core.std(a) * 100, all: a } : null; }
  function memSeries(run, get, label, cls, end) {
    var pts = [], dots = [];
    run.cfg.radii.forEach(function (r) {
      var st = memStats(get(r)); if (!st) return;
      st.all.forEach(function (a) { dots.push({ k: r, y: a * 100 }); });
      pts.push({ k: r, mean: st.mean, std: st.std });
    });
    return { label: label, cls: cls, points: pts, dots: dots, end: end };
  }
  function renderMem() {
    var run = memRuns[memRuns.length - 1], box = $('mChart');
    syncMem();
    if (!run) {
      $('mTitle').textContent = 'No run yet';
      $('mCfg').textContent = data ? 'Press Run memory test. The chart will be drawn from what the run returns.' : 'Waiting for the dataset to load…';
      box.innerHTML = '<div class="empty"><svg viewBox="0 0 200 90" aria-hidden="true"><path d="M10 80 L190 80 M10 10 L10 80" class="ax"/><path d="M20 70 L70 40 L110 22 L150 30 L180 55" class="ghost"/></svg><p>Results will appear here after you run the memory test.</p></div>';
      $('mStats').innerHTML = ''; $('mNote').textContent = ''; $('mProg').hidden = true; return;
    }
    var c = run.cfg;
    var st = run.status === 'running' ? 'running, ' + run.done + ' of ' + run.total + ' reservoirs' : run.status === 'done' ? 'finished in ' + (run.ms / 1000).toFixed(1) + ' s' : run.status === 'stopped' ? 'stopped after ' + run.done + ' of ' + run.total : 'failed';
    $('mTitle').textContent = 'Memory run ' + run.id + ', ' + st;
    $('mCfg').textContent = 'Radius ' + fmtList(c.radii) + ' · silence ' + fmtList(c.silences) + ' moments · final state only · ' + c.n + ' neurons · leak ' + c.leak +
      ' · density ' + c.density + ' · ' + c.seeds + ' seed' + (c.seeds > 1 ? 's (0–' + (c.seeds - 1) + ')' : ' (0)') + ' per radius' + (data && data.synthetic ? ' · SYNTHETIC data' : '');
    $('mProg').hidden = run.status !== 'running'; $('mProgBar').style.width = (run.done / run.total * 100) + '%';
    if (run.status === 'error') { box.innerHTML = '<div class="empty err"><p>The run failed: ' + esc(run.err) + '</p><p>Nothing is drawn for a failed run. Try again, or reload the page.</p></div>'; $('mStats').innerHTML = ''; $('mNote').textContent = ''; return; }
    if (!run.done) { box.innerHTML = '<div class="empty"><p>Building the first reservoir…</p></div>'; $('mStats').innerHTML = ''; $('mNote').textContent = ''; return; }
    var series = c.silences.map(function (k, i) {
      return memSeries(run, function (r) { return run.rows[k + '|' + r]; }, k ? k + ' silent moments, final state' : 'No silence, final state', MEM_CLS[i] || 's-m3', String(k));
    });
    series.push(memSeries(run, function (r) { return run.ctrl[r]; }, 'Control: main setup (average + final state, no silence)', 's-ctrl', 'ctrl'));
    chart({ box: box, kind: 'noise', series: series, keys: c.radii, noVals: true, endLabels: true, vline: { k: 1, label: 'radius 1' },
            base: run.base ? run.base.acc * 100 : null, baseText: run.base ? 'no reservoir, last moment: ' + pct(run.base.acc) : null,
            baseLabel: 'No reservoir (last moment only, no silence)', xLabel: 'spectral radius (' + c.n + ' neurons, leak ' + c.leak + ')', aria: 'Memory test accuracy against spectral radius, memory run ' + run.id });
    // headline numbers, from this run only
    var kMax = c.silences[c.silences.length - 1], best = null, s = '', lastR = c.radii[c.radii.length - 1];
    c.radii.forEach(function (r) { var m = memStats(run.rows[kMax + '|' + r]); if (m && (!best || m.mean > best.m.mean)) best = { r: r, m: m }; });
    if (best) s += '<div><b class="g">' + best.m.mean.toFixed(1) + '%</b><span>best with ' + kMax + ' silent moments:<br>radius ' + best.r + '</span></div>';
    var hiR = memStats(run.rows[kMax + '|' + lastR]), loR = memStats(run.rows[kMax + '|' + c.radii[0]]);
    if (loR) s += '<div><b>' + loR.mean.toFixed(1) + '%</b><span>' + kMax + ' silent moments,<br>radius ' + c.radii[0] + '</span></div>';
    if (hiR && best && best.r !== lastR) s += '<div><b>' + hiR.mean.toFixed(1) + '%</b><span>' + kMax + ' silent moments,<br>radius ' + lastR + '</span></div>';
    var cm = c.radii.map(function (r) { var m = memStats(run.ctrl[r]); return m && m.mean; }).filter(function (v) { return v != null; });
    if (cm.length) s += '<div><b>' + Math.min.apply(null, cm).toFixed(1) + '–' + Math.max.apply(null, cm).toFixed(1) + '%</b><span>control, across ' + (cm.length === c.radii.length ? 'all radii' : cm.length + ' radii so far') + '</span></div>';
    $('mStats').innerHTML = s;
    // plain-language reading of this run
    var peaks = c.silences.map(function (k) {
      var b = null; c.radii.forEach(function (r) { var m = memStats(run.rows[k + '|' + r]); if (m && (!b || m.mean > b.mean)) b = { r: r, mean: m.mean }; });
      return b ? (k ? k + ' silent' : 'no silence') + ' → radius ' + b.r : null;
    }).filter(Boolean);
    var one = 100 * Core.TEST_COUNTS[0] / 370, sawOne = false;
    Object.keys(run.rows).forEach(function (key) { var m = memStats(run.rows[key]); if (m && Math.abs(m.mean - one) < 1e-9 && m.std < 1e-9) sawOne = true; });
    $('mNote').textContent = 'Best radius in this run: ' + peaks.join(' · ') + '.' +
      (sawOne ? ' ' + one.toFixed(1) + '% (31 of 370) means the echo had faded to almost nothing, so the readout gave the same answer, speaker 1, for every recording.' : '') +
      ' Without a reservoir the readout would see only the silence, so with any silence it would be stuck giving one answer for everything.';
  }
  new ResizeObserver(function () { if (memRuns.length && !$('panelMem').hidden) renderMem(); }).observe($('mChart'));

  // ---- terminal
  var out = $('out'), inp = $('cmd');
  function tLn(text, cls) {
    var d = document.createElement('div'); d.className = 'ln' + (cls ? ' ' + cls : ''); d.textContent = text;
    out.appendChild(d); out.scrollTop = out.scrollHeight; return d;
  }
  function bar(n, t) { var w = 24, f = Math.round(w * n / t); return '[' + '█'.repeat(f) + '░'.repeat(w - f) + '] ' + n + '/' + t; }
  var HELP = [
    ['run', 'run the size experiment with the current settings'],
    ['run quick', 'the same, with sizes up to 100 only'],
    ['noise', 'run the noise experiment with the current settings'],
    ['baseline', 'the readout alone, with no reservoir'],
    ['set radius 0.9', 'spectral radius, 0.1 to 1.5'],
    ['set units 10,50,100', 'reservoir sizes, up to 8, each 2 to 1000'],
    ['set seeds 3', 'random reservoirs per setting, 1 to 10'],
    ['set leak 0.5', 'leak, 0.1 to 1'],
    ['set density 0.1', 'connection density, 0.02 to 0.5'],
    ['set noise 0,0.1,0.3', 'noise levels for the noise experiment'],
    ['set noiseunits 300', 'neurons in the noise experiment'],
    ['config', 'show the current settings'],
    ['reset', 'go back to my Python build settings'],
    ['stop', 'cancel the running experiment'],
    ['export', 'print the last run as CSV'],
    ['info', 'describe the dataset'],
    ['load', 'load ae.train and ae.test from your computer'],
    ['data synthetic', 'made-up data to test the pipeline (never report it)'],
    ['clear', 'clear the screen']
  ];
  var NAMES = ['help', 'run', 'noise', 'baseline', 'set', 'config', 'reset', 'stop', 'export', 'info', 'load', 'data', 'clear'];
  function showConfig() {
    tLn('  test       ' + (cfg.kind === 'size' ? 'reservoir size' : 'noise'));
    tLn('  units      ' + fmtList(cfg.sizes));
    tLn('  noise      ' + fmtList(cfg.sigmas) + ' at ' + cfg.noiseUnits + ' units');
    tLn('  seeds      ' + cfg.seeds);
    tLn('  radius     ' + cfg.rho);
    tLn('  leak       ' + cfg.leak);
    tLn('  density    ' + cfg.density);
  }
  function exec(line) {
    line = line.trim(); if (!line) return;
    tLn('$ ' + line, 'cmd');
    var a = line.split(/\s+/), c = a[0].toLowerCase(), rest = a.slice(1);
    switch (c) {
      case 'help': HELP.forEach(function (h) { tLn('  ' + h[0].padEnd(22) + h[1], 'dim'); }); break;
      case 'run': {
        var rc = clone(cfg);
        if (rest[0] === 'quick') { rc.sizes = rc.sizes.filter(function (n) { return n <= 100; }); if (!rc.sizes.length) rc.sizes = [10, 50, 100]; }
        cfg.kind = 'size'; syncControls(); runExp('run', rc); break;
      }
      case 'noise': cfg.kind = 'noise'; syncControls(); runExp('noise', clone(cfg)); break;
      case 'baseline': {
        if (!P) { tLn('The dataset has not loaded yet.', 'warn'); break; }
        var b = Core.baseline(P), pyb = ref && !data.synthetic ? ref.baseline.correct : null;
        tLn('  baseline, no reservoir: ' + pct(b.acc) + '  (' + b.correct + '/' + b.total + ', penalty ' + b.alpha.toPrecision(2) + ')' + (pyb == null ? '' : pyb === b.correct ? '   = Python ✓' : '   Python ' + pyb), 'warn');
        break;
      }
      case 'set': setKey(rest); break;
      case 'config': showConfig(); break;
      case 'reset': cfg = clone(BUILD); syncControls(); tLn('Back to my Python build settings.', 'ok'); break;
      case 'stop': if (!busy() || job.src !== 'exp') { tLn('Nothing is running here.', 'dim'); break; } stopJob(); break;
      case 'export': tLn(csv()); break;
      case 'info':
        tLn('  UCI Japanese Vowels: 9 men each say the vowel /ae/; 12 LPC cepstrum numbers per moment, 7 to 29 moments per recording', 'dim');
        tLn('  270 training recordings (30 per speaker), 370 test recordings', 'dim'); break;
      case 'load': $('file').click(); break;
      case 'data':
        if (rest[0] === 'synthetic') { tLn('Using SYNTHETIC data: made up, only to check the pipeline runs. Never report these numbers.', 'warn'); setData(Core.synthetic(7)); }
        else tLn('Usage: data synthetic', 'dim'); break;
      case 'clear': out.innerHTML = ''; break;
      default: tLn('Unknown command: ' + c + '. Type help.', 'err');
    }
  }
  function setKey(a) {
    var k = (a[0] || '').toLowerCase(), v = a.slice(1).join('').replace(/\s/g, ''), x, list;
    function bad(msg) { tLn(msg, 'err'); }
    if (!k || !v) return bad('Usage: set <key> <value>, for example set radius 0.9');
    if (k === 'test') { if (v !== 'sizes' && v !== 'noise') return bad('set test sizes, or set test noise'); cfg.kind = v === 'sizes' ? 'size' : 'noise'; }
    else if (k === 'seeds') { x = parseInt(v, 10); if (!(x >= 1 && x <= 10)) return bad('seeds must be 1 to 10'); cfg.seeds = x; }
    else if (k === 'units' || k === 'sizes') {
      list = v.split(',').map(Number);
      if (!list.length || list.length > 8 || list.some(function (n) { return !(n >= 2 && n <= 1000 && n === Math.round(n)); })) return bad('units: up to 8 whole numbers from 2 to 1000, e.g. 10,50,100');
      cfg.sizes = list.filter(function (n, i) { return list.indexOf(n) === i; }).sort(function (p, q) { return p - q; });
    }
    else if (k === 'noise' || k === 'sigmas') {
      list = v.split(',').map(Number);
      if (!list.length || list.length > 8 || list.some(function (n) { return !(n >= 0 && n <= 2); })) return bad('noise: up to 8 numbers from 0 to 2, e.g. 0,0.1,0.3');
      cfg.sigmas = list.filter(function (n, i) { return list.indexOf(n) === i; }).sort(function (p, q) { return p - q; });
    }
    else if (k === 'radius') { x = parseFloat(v); if (!(x >= 0.05 && x <= 1.5)) return bad('radius must be 0.05 to 1.5'); cfg.rho = x; }
    else if (k === 'leak') { x = parseFloat(v); if (!(x >= 0.05 && x <= 1)) return bad('leak must be 0.05 to 1'); cfg.leak = x; }
    else if (k === 'density') { x = parseFloat(v); if (!(x >= 0.01 && x <= 0.5)) return bad('density must be 0.01 to 0.5'); cfg.density = x; }
    else if (k === 'noiseunits') { x = parseInt(v, 10); if (!(x >= 10 && x <= 1000)) return bad('noiseunits must be 10 to 1000'); cfg.noiseUnits = x; }
    else return bad('Unknown setting: ' + k + '. Type help.');
    syncControls(); tLn('OK. ' + $('estimate').textContent, 'ok');
  }
  function csv() {
    var run = runs[runs.length - 1]; if (!run) return 'Nothing has run yet.';
    var L = ['# run ' + run.id + ': ' + cfgText(run), 'setup,value,mean_accuracy,std_accuracy,seeds'];
    if (run.base) L.push('baseline,none,' + run.base.acc.toFixed(4) + ',,1');
    run.keys.forEach(function (k) { var r = run.rows[k]; if (r && r.done) L.push((run.kind === 'run' ? 'reservoir_units,' : 'noise_sigma_at_' + run.cfg.noiseUnits + '_units,') + k + ',' + r.mean.toFixed(4) + ',' + r.std.toFixed(4) + ',' + r.accs.length); });
    return L.join('\n');
  }
  var hist = [], hi = 0;
  inp.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { var v = inp.value; if (v.trim()) hist.push(v); hi = hist.length; inp.value = ''; exec(v); }
    else if (e.key === 'ArrowUp') { if (hi > 0) { hi--; inp.value = hist[hi]; } e.preventDefault(); }
    else if (e.key === 'ArrowDown') { if (hi < hist.length - 1) { hi++; inp.value = hist[hi]; } else { hi = hist.length; inp.value = ''; } e.preventDefault(); }
    else if (e.key === 'Tab') { e.preventDefault(); var t = inp.value.trim().toLowerCase(); if (!t) return; var m = NAMES.filter(function (n) { return n.indexOf(t) === 0; }); if (m.length === 1) inp.value = m[0] + ' '; }
  });
  out.addEventListener('click', function () { if (!window.getSelection().toString()) inp.focus({ preventScroll: true }); });

  // ============================================================ findings: Python reference charts
  var refRho = '0.5';
  function refSeries(rho, rowsKey, label, cls) {
    var rows = ref[rowsKey][rho], pts = [], dots = [];
    rows.forEach(function (r) { var k = rowsKey === 'radius' ? r.n : r.sigma; pts.push({ k: k, mean: r.mean * 100, std: r.std * 100 }); r.runs.forEach(function (x) { dots.push({ k: k, y: x.acc * 100 }); }); });
    return { label: label, cls: cls, points: pts, dots: dots };
  }
  function renderFindings() {
    if (!ref) { $('refChart').innerHTML = $('refNoise').innerHTML = '<p class="hint">The reference results (data/reference.json) could not be loaded.</p>'; return; }
    var series = refRho === 'both' ? [refSeries('0.5', 'radius', 'Radius 0.5 (my build), 5 seeds', 's-live'), refSeries('0.9', 'radius', 'Radius 0.9, 5 seeds', 's-alt')]
                                   : [refSeries(refRho, 'radius', 'Radius ' + refRho + (refRho === '0.5' ? ' (my build)' : '') + ': average and spread of 5 seeds; dots are single seeds', refRho === '0.5' ? 's-live' : 's-alt')];
    chart({ box: $('refChart'), kind: 'size', series: series, base: ref.baseline.acc * 100, xLabel: 'reservoir size (neurons)', aria: 'Python reference: accuracy by reservoir size' });
    chart({ box: $('refNoise'), kind: 'noise', series: [refSeries('0.5', 'noise', 'Radius 0.5, 300 neurons: average and spread of 5 seeds', 's-live')], base: ref.baseline.acc * 100, xLabel: 'noise level', aria: 'Python reference: accuracy by noise level' });
    ['fr05', 'fr09', 'frBoth'].forEach(function (id, i) { $(id).setAttribute('aria-pressed', ['0.5', '0.9', 'both'][i] === refRho); });
  }
  $('fr05').onclick = function () { refRho = '0.5'; renderFindings(); };
  $('fr09').onclick = function () { refRho = '0.9'; renderFindings(); };
  $('frBoth').onclick = function () { refRho = 'both'; renderFindings(); };
  var fro = new ResizeObserver(function () { if (ref) renderFindings(); }); fro.observe($('refChart'));

  // ============================================================ inspector
  var insp = { seed: 0, cache: {}, timer: 0 };
  function inspModel(R, n, seed) { // a readout trained for this reservoir, cached per size and seed
    var key = n + '_' + seed;
    if (!insp.cache[key]) {
      var Ftr = P.train.map(function (s) { return Core.features(R, s, 0.5, 0, null); });
      var Fte = P.test.map(function (s) { return Core.features(R, s, 0.5, 0, null); });
      var res = Core.ridgeAccuracy(Ftr, P.ytr, Fte, P.yte);
      insp.cache[key] = { coef: res.coef, icp: res.icp, correct: res.correct };
    }
    return insp.cache[key];
  }
  function strip(canvas, vals, scale) {
    var V = sized(canvas, 16), g = V.g, n = vals.length, w = V.w / n, surf = C['--soft'], acc = C['--green'], off = C['--off'];
    for (var i = 0; i < n; i++) { var m = Math.max(-1, Math.min(1, vals[i] * scale)); g.fillStyle = m >= 0 ? mix(surf, acc, m) : mix(surf, off, -m); g.fillRect(i * w, 0, w + 0.6, V.h); }
  }
  function panel(p, R, model) {
    var sp = +$(p + 'S').value, slider = $(p + 'R'), max = P.synthetic ? 30 : Core.TEST_COUNTS[sp];
    slider.max = max; if (+slider.value > max) slider.value = max;
    var rec = +slider.value, first = P.yte.indexOf(sp), idx = first + rec - 1, seq = P.test[idx];
    $(p + 'Ro').textContent = rec + ' of ' + max;
    var res = Core.features(R, seq, 0.5, 0, null, true), H = res.hist, T = H.length, n = R.n;
    $(p + 'Cap').textContent = 'Speaker ' + (sp + 1) + ', test recording ' + rec + ': ' + T + ' moments long' + (P.synthetic ? ' (SYNTHETIC data)' : '');
    var surf = C['--soft'], acc = C['--green'], off = C['--off'];
    var A = sized($(p + 'In'), 80), g = A.g, c, t, i;
    for (c = 0; c < 12; c++) {
      g.strokeStyle = mix(acc, off, c / 11); g.globalAlpha = 0.8; g.lineWidth = 1.4; g.beginPath();
      for (t = 0; t < T; t++) { var x = T > 1 ? t / (T - 1) * (A.w - 2) + 1 : A.w / 2, y = A.h / 2 - seq[t][c] * (A.h / 2 - 5); if (t) g.lineTo(x, y); else g.moveTo(x, y); }
      g.stroke();
    }
    g.globalAlpha = 1;
    var M = sized($(p + 'Map'), 140), gm = M.g, cw = M.w / T, rh = M.h / n;
    for (i = 0; i < n; i++) for (t = 0; t < T; t++) {
      var v = Math.max(-1, Math.min(1, H[t][i] * 1.8)); gm.fillStyle = v >= 0 ? mix(surf, acc, v) : mix(surf, off, -v); gm.fillRect(t * cw, i * rh, cw + 0.6, rh + 0.6);
    }
    strip($(p + 'Avg'), Array.prototype.slice.call(res.f, 0, n), 2.6);
    strip($(p + 'Fin'), Array.prototype.slice.call(res.f, n), 1.8);
    var sc = Core.readout(model, res.f), best = 0, k;
    for (k = 1; k < 9; k++) if (sc[k] > sc[best]) best = k;
    $(p + 'Out').innerHTML = Array.from(sc).map(function (s, k2) {
      return '<div class="r' + (k2 === best ? ' win' : '') + (k2 === sp ? ' truth' : '') + '"><span>' + (k2 + 1) + '</span><div class="t"><div class="f" style="width:' + (Math.max(0, Math.min(1, (s + 1) / 2)) * 100).toFixed(1) + '%"></div></div></div>';
    }).join('') + '<p class="verdict">' + (best === sp ? 'Guessed speaker ' + (best + 1) + ', correct.' : 'Guessed speaker ' + (best + 1) + ', but it was speaker ' + (sp + 1) + '.') + '</p>';
  }
  function drawInspector() {
    if (!P) return;
    var n = +$('inN').value; $('inNo').textContent = n;
    var R = Core.makeReservoir(n, { rho: 0.5, density: 0.1, inputScale: 1 }, insp.seed), model = inspModel(R, n, insp.seed);
    $('inSource').textContent = 'Random wiring seed ' + insp.seed + ', radius 0.5. A readout trained for this exact reservoir gets ' + model.correct + ' of 370 test recordings right.';
    panel('a', R, model); panel('b', R, model);
  }
  function drawInspectorSoon() { clearTimeout(insp.timer); insp.timer = setTimeout(drawInspector, 120); }
  ['aS', 'bS'].forEach(function (id, k) {
    var s = $(id); for (var i = 0; i < 9; i++) { var o = document.createElement('option'); o.value = i; o.textContent = 'Speaker ' + (i + 1); s.appendChild(o); }
    s.value = k === 0 ? 0 : 4;
  });
  $('inN').addEventListener('input', function () { $('inNo').textContent = this.value; drawInspectorSoon(); });
  ['aS', 'bS', 'aR', 'bR'].forEach(function (id) { $(id).addEventListener('input', drawInspector); });
  $('inSeed').addEventListener('click', function () { insp.seed++; drawInspector(); });

  // ============================================================ validation grid (re-runs the Python reference seeds)
  var view = 'size', rhoView = '0.5', vrun = null;
  function syncSeg() {
    $('vSize').setAttribute('aria-pressed', view === 'size'); $('vNoise').setAttribute('aria-pressed', view === 'noise');
    $('r05').setAttribute('aria-pressed', rhoView === '0.5'); $('r09').setAttribute('aria-pressed', rhoView === '0.9');
  }
  $('vSize').onclick = function () { view = 'size'; syncSeg(); renderVerify(); };
  $('vNoise').onclick = function () { view = 'noise'; syncSeg(); renderVerify(); };
  $('r05').onclick = function () { rhoView = '0.5'; syncSeg(); renderVerify(); };
  $('r09').onclick = function () { rhoView = '0.9'; syncSeg(); renderVerify(); };
  function vShown() { return vrun && vrun.kind === (view === 'size' ? 'run' : 'noise') && String(vrun.cfg.rho) === rhoView ? vrun : null; }
  function renderVerify() {
    var g = $('grid'), st = $('repStatus');
    if (!ref) { g.innerHTML = ''; st.textContent = 'The reference results could not be loaded.'; return; }
    var rows = view === 'size' ? ref.radius[rhoView] : ref.noise[rhoView], L = vShown(), keyOf = function (r) { return view === 'size' ? r.n : r.sigma; };
    var h = '<thead><tr><th></th>' + rows[0].runs.map(function (_, sd) { return '<th scope="col">seed ' + sd + '</th>'; }).join('') + '</tr></thead><tbody>';
    var rk = null, rs = -1;
    if (L && L.status === 'running' && L.done < L.total) { rk = L.keys[Math.floor(L.done / L.cfg.seeds)]; rs = L.done % L.cfg.seeds; }
    rows.forEach(function (r) {
      var k = keyOf(r), lr = L && L.rows[k];
      h += '<tr><th scope="row">' + (view === 'size' ? k + ' neurons' : 'noise ' + k) + '</th>';
      r.runs.forEach(function (py, sd) {
        var js = lr && lr.correct[sd], cls = '', txt = py.correct;
        if (js != null) { cls = js === py.correct ? 'ok' : 'no'; txt = js === py.correct ? js : js + '≠' + py.correct; }
        else if (k === rk && sd === rs) cls = 'run';
        else if (L && (L.keys.indexOf(k) < 0 || sd >= L.cfg.seeds)) cls = 'na';
        h += '<td class="' + cls + '" title="Python: ' + py.correct + ' of 370' + (js != null ? ', browser: ' + js : '') + '">' + txt + '</td>';
      });
      h += '</tr>';
    });
    g.innerHTML = h + '</tbody>';
    if (!L) { st.textContent = 'Python baseline: ' + ref.baseline.correct + ' of 370. Nothing checked in this browser yet.'; return; }
    var parts = [];
    if (L.base) parts.push('Baseline ' + L.base.correct + '/370 ' + (L.base.correct === ref.baseline.correct ? '✓' : '(Python ' + ref.baseline.correct + ')'));
    if (L.status === 'running') parts.push(L.done + ' of ' + L.total + ' checked' + (L.miss ? ', ' + L.miss + ' differ' : ', all the same so far'));
    else if (L.status === 'done') parts.push(L.miss ? L.miss + ' of ' + L.done + ' differ' : '<b>All ' + L.done + ' match the Python build exactly</b>, in ' + (L.ms / 1000).toFixed(0) + ' s');
    else if (L.status === 'stopped') parts.push('Stopped after ' + L.done + ' of ' + L.total);
    else parts.push('Failed: ' + esc(L.err));
    st.innerHTML = parts.join(' · ');
  }
  function reproduce(quick) {
    var c = clone(BUILD); c.rho = +rhoView;
    var kind = view === 'size' ? 'run' : 'noise';
    if (quick) { if (kind === 'run') c.sizes = [10, 50, 100]; else c.seeds = 2; }
    var r = startJob(kind, c, 'verify', function () { renderVerify(); });
    if (r) { vrun = r; renderVerify(); }
  }
  $('rep').onclick = function () { reproduce(false); };
  $('repQ').onclick = function () { reproduce(true); };
  $('repStop').onclick = stopJob;

  // ============================================================ navigation: highlight the section in view
  var links = Array.prototype.slice.call(document.querySelectorAll('#nav a'));
  var spy = new IntersectionObserver(function (es) {
    es.forEach(function (e) {
      if (!e.isIntersecting) return;
      links.forEach(function (a) { a.toggleAttribute('aria-current', a.getAttribute('href') === '#' + e.target.id); });
    });
  }, { rootMargin: '-45% 0px -50% 0px' });
  ['top', 'idea', 'demo', 'experiment', 'findings', 'inside', 'validation'].forEach(function (id) { spy.observe($(id)); });

  // ============================================================ theme + resize
  function redrawAll() { readColours(); drawInspector(); if (demo.cur) drawDemo(demo.cur.T - 1); }
  var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { readColours(); drawInspector(); if (demo.cur && !demo.raf) drawDemo(demo.cur.T - 1); }, 150); });
  if (window.matchMedia) { var mq = window.matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', redrawAll); }
  new MutationObserver(redrawAll).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  // ============================================================ start
  async function boot() {
    syncControls(); syncSeg(); setBusy(); renderExp(); renderMem();
    tLn('Brainoware Reservoir Lab: same engine and same random numbers as my Python build.', 'bold');
    await loadRef();
    renderFindings(); renderVerify(); estimate();
    await tryAutoLoad();
  }
  boot();
})();
