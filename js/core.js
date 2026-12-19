/*
 * core.js: the experiment engine. No dependencies apart from nprandom.js.
 * Same method AND the same random numbers as THEBUILD/brainowareBuild/reservoir_vowels.py:
 *   scaled speech -> fixed random reservoir (echo state network) -> mean + final state
 *   -> ridge classifier readout (alpha chosen by leave-one-out, as scikit-learn's RidgeClassifierCV) -> speaker.
 * Reservoirs are drawn with nprandom.js, a JavaScript copy of np.random.default_rng, so seed 3 here is
 * the same reservoir as seed 3 in Python. tests/check_against_python.js checks every run against data/reference.json.
 * Runs in a Web Worker (worker.js), in the page (inspector) and in Node (tests).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./nprandom.js'));
  else root.Core = factory(root.NPRandom);
})(typeof self !== 'undefined' ? self : this, function (NPRandom) {
  'use strict';

  var NIN = 12;
  var TEST_COUNTS = [31, 35, 88, 44, 29, 24, 40, 50, 29]; // utterances per speaker in ae.test
  var TRAIN_PER = 30;                                       // utterances per speaker in ae.train

  // ---------------------------------------------------------------- random numbers
  var Generator = NPRandom.Generator;   // numpy-identical: random(), uniform(lo, hi), normal()
  // small fast generator, only for the made-up synthetic data
  function rng(seed) {
    var s = seed | 0;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(r) {
    var u = 0, v;
    while (u === 0) u = r();
    v = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  // ---------------------------------------------------------------- data
  // UCI format: each utterance is a block of lines (12 numbers per line), blocks split by blank lines.
  function parseBlocks(text) {
    text = text.replace(/\r/g, '').trim();
    return text.split(/\n[ \t]*\n/).filter(function (b) { return b.trim(); }).map(function (b) {
      return b.trim().split('\n').map(function (l) {
        return Float64Array.from(l.trim().split(/\s+/).map(Number));
      });
    });
  }
  function labels(counts) {
    var y = [], k, i;
    for (k = 0; k < counts.length; k++) for (i = 0; i < counts[k]; i++) y.push(k);
    return y;
  }
  function loadUCI(trainText, testText) {
    var tr = parseBlocks(trainText), te = parseBlocks(testText);
    if (tr.length !== 270 || te.length !== 370) {
      throw new Error('Expected 270 train and 370 test utterances, got ' + tr.length + ' and ' + te.length +
        '. Are these the ae.train and ae.test files from the Japanese Vowels zip?');
    }
    return {
      train: tr, test: te,
      ytr: labels(TEST_COUNTS.map(function () { return TRAIN_PER; })),
      yte: labels(TEST_COUNTS),
      source: 'UCI Japanese Vowels', synthetic: false
    };
  }
  // FAKE data for a pipeline check only. Never report numbers from it.
  function synthetic(seed) {
    var r = rng(seed || 7), protos = [], k, c, j;
    for (k = 0; k < 9; k++) { var p = []; for (c = 0; c < NIN; c++) p.push([gauss(r), gauss(r), gauss(r)]); protos.push(p); }
    function make(counts) {
      var X = [], y = [], i, t;
      counts.forEach(function (cnt, cls) {
        for (i = 0; i < cnt; i++) {
          var T = 7 + Math.floor(r() * 21), seq = [];
          for (t = 0; t < T; t++) {
            var row = new Float64Array(NIN), tt = t / (T - 1);
            for (j = 0; j < NIN; j++) row[j] = protos[cls][j][0] + protos[cls][j][1] * tt + protos[cls][j][2] * tt * tt + 1.6 * gauss(r);
            seq.push(row);
          }
          X.push(seq); y.push(cls);
        }
      });
      return { X: X, y: y };
    }
    var a = make(TEST_COUNTS.map(function () { return TRAIN_PER; })), b = make(TEST_COUNTS);
    return { train: a.X, ytr: a.y, test: b.X, yte: b.y, source: 'SYNTHETIC (pipeline check only)', synthetic: true };
  }
  // Scale every channel to [-1, 1] using TRAINING data only, so the test set cannot leak in.
  function prep(data) {
    var lo = new Float64Array(NIN).fill(Infinity), hi = new Float64Array(NIN).fill(-Infinity);
    data.train.forEach(function (seq) { seq.forEach(function (row) {
      for (var c = 0; c < NIN; c++) { if (row[c] < lo[c]) lo[c] = row[c]; if (row[c] > hi[c]) hi[c] = row[c]; }
    }); });
    function sc(seq) { return seq.map(function (row) {
      var o = new Float64Array(NIN); for (var c = 0; c < NIN; c++) o[c] = 2 * (row[c] - lo[c]) / (hi[c] - lo[c] + 1e-9) - 1; return o; }); }
    return { train: data.train.map(sc), test: data.test.map(sc), ytr: data.ytr, yte: data.yte, synthetic: !!data.synthetic };
  }

  // ---------------------------------------------------------------- spectral radius (= max(abs(np.linalg.eigvals(W))))
  // Balance, reduce to Hessenberg form, then shifted QR for all eigenvalues (after Numerical Recipes balanc/elmhes/hqr).
  function spectralRadius(W, n) {
    var a = [], i, j, k, m;
    for (i = 0; i <= n; i++) a.push(new Float64Array(n + 1));          // 1-based copy
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) a[i + 1][j + 1] = W[i * n + j];
    // balance
    var done = false, r, c, f, g, s;
    while (!done) {
      done = true;
      for (i = 1; i <= n; i++) {
        r = 0; c = 0;
        for (j = 1; j <= n; j++) if (j !== i) { c += Math.abs(a[j][i]); r += Math.abs(a[i][j]); }
        if (c && r) {
          g = r / 2; f = 1; s = c + r;
          while (c < g) { f *= 2; c *= 4; }
          g = r * 2;
          while (c > g) { f /= 2; c /= 4; }
          if ((c + r) / f < 0.95 * s) {
            done = false; g = 1 / f;
            for (j = 1; j <= n; j++) a[i][j] *= g;
            for (j = 1; j <= n; j++) a[j][i] *= f;
          }
        }
      }
    }
    // Hessenberg (elimination with pivoting)
    var x, y, tmp, row;
    for (m = 2; m < n; m++) {
      x = 0; i = m;
      for (j = m; j <= n; j++) if (Math.abs(a[j][m - 1]) > Math.abs(x)) { x = a[j][m - 1]; i = j; }
      if (i !== m) {
        tmp = a[i]; a[i] = a[m]; a[m] = tmp;  // swap rows (whole rows: columns < m-1 are already zero below the subdiagonal)
        for (j = 1; j <= n; j++) { tmp = a[j][i]; a[j][i] = a[j][m]; a[j][m] = tmp; }
      }
      if (x) {
        // A <- L^-1 A L with L = I + sum_i y_i e_i e_m^T: all the row operations, then all the column operations
        // (same matrix as doing them one pair at a time, but the column pass reads memory row by row, which is much faster)
        var am = a[m], ys = new Float64Array(n + 1), any = false;
        for (i = m + 1; i <= n; i++) {
          row = a[i]; y = row[m - 1];
          if (y !== 0) {
            y /= x; row[m - 1] = 0; ys[i] = y; any = true;
            for (j = m; j <= n; j++) row[j] -= y * am[j];
          }
        }
        if (any) for (j = 1; j <= n; j++) {
          row = a[j]; var acc = 0;
          for (i = m + 1; i <= n; i++) acc += ys[i] * row[i];
          row[m] += acc;
        }
      }
    }
    // QR iterations, eigenvalues only
    var anorm = 0, nn = n, t = 0, its, l, p, q, z, w, u, v, mmin, best = 0, eps = 2.220446049250313e-16;
    for (i = 1; i <= n; i++) for (j = Math.max(i - 1, 1); j <= n; j++) anorm += Math.abs(a[i][j]);
    function keep(re, im) { var mag = Math.hypot(re, im); if (mag > best) best = mag; }
    while (nn >= 1) {
      its = 0;
      do {
        for (l = nn; l >= 2; l--) {
          s = Math.abs(a[l - 1][l - 1]) + Math.abs(a[l][l]);
          if (s === 0) s = anorm;
          if (Math.abs(a[l][l - 1]) <= eps * s) { a[l][l - 1] = 0; break; }
        }
        x = a[nn][nn];
        if (l === nn) { keep(x + t, 0); nn--; }
        else {
          y = a[nn - 1][nn - 1]; w = a[nn][nn - 1] * a[nn - 1][nn];
          if (l === nn - 1) {
            p = 0.5 * (y - x); q = p * p + w; z = Math.sqrt(Math.abs(q)); x += t;
            if (q >= 0) { z = p + (p >= 0 ? Math.abs(z) : -Math.abs(z)); keep(x + z, 0); keep(z ? x - w / z : x + z, 0); }
            else { keep(x + p, z); }
            nn -= 2;
          } else {
            if (its >= 60) throw new Error('eigenvalue search did not converge');
            if (its === 10 || its === 20 || its === 40) {
              t += x;
              for (i = 1; i <= nn; i++) a[i][i] -= x;
              s = Math.abs(a[nn][nn - 1]) + Math.abs(a[nn - 1][nn - 2]);
              y = x = 0.75 * s; w = -0.4375 * s * s;
            }
            ++its;
            for (m = nn - 2; m >= l; m--) {
              z = a[m][m]; r = x - z; s = y - z;
              p = (r * s - w) / a[m + 1][m] + a[m][m + 1];
              q = a[m + 1][m + 1] - z - r - s;
              r = a[m + 2][m + 1];
              s = Math.abs(p) + Math.abs(q) + Math.abs(r);
              p /= s; q /= s; r /= s;
              if (m === l) break;
              u = Math.abs(a[m][m - 1]) * (Math.abs(q) + Math.abs(r));
              v = Math.abs(p) * (Math.abs(a[m - 1][m - 1]) + Math.abs(z) + Math.abs(a[m + 1][m + 1]));
              if (u <= eps * v) break;
            }
            for (i = m + 2; i <= nn; i++) { a[i][i - 2] = 0; if (i !== m + 2) a[i][i - 3] = 0; }
            for (k = m; k <= nn - 1; k++) {
              if (k !== m) {
                p = a[k][k - 1]; q = a[k + 1][k - 1]; r = 0;
                if (k !== nn - 1) r = a[k + 2][k - 1];
                if ((x = Math.abs(p) + Math.abs(q) + Math.abs(r)) !== 0) { p /= x; q /= x; r /= x; }
              }
              s = Math.sqrt(p * p + q * q + r * r); if (p < 0) s = -s;
              if (s !== 0) {
                if (k === m) { if (l !== m) a[k][k - 1] = -a[k][k - 1]; }
                else a[k][k - 1] = -s * x;
                p += s; x = p / s; y = q / s; z = r / s; q /= p; r /= p;
                var rk = a[k], rk1 = a[k + 1], rk2 = k !== nn - 1 ? a[k + 2] : null;
                for (j = k; j <= nn; j++) {
                  p = rk[j] + q * rk1[j];
                  if (rk2) { p += r * rk2[j]; rk2[j] -= p * z; }
                  rk1[j] -= p * y; rk[j] -= p * x;
                }
                mmin = nn < k + 3 ? nn : k + 3;
                for (i = l; i <= mmin; i++) {
                  var ai = a[i];
                  p = x * ai[k] + y * ai[k + 1];
                  if (rk2) { p += z * ai[k + 2]; ai[k + 2] -= p * r; }
                  ai[k + 1] -= p * q; ai[k] -= p;
                }
              }
            }
          }
        }
      } while (nn >= 1 && l < nn - 1);
    }
    return best;
  }

  // ---------------------------------------------------------------- reservoir
  // x_t = (1 - leak) * x_{t-1} + leak * tanh(W_in u_t + W x_{t-1}) (+ noise). W_in and W are random and never trained.
  // Drawn exactly like the Python build:
  //   rng = np.random.default_rng(seed)
  //   W_in = rng.uniform(-input_scale, input_scale, size=(n, 12))
  //   W = rng.normal(size=(n, n)) * (rng.random((n, n)) < density)   (redrawn while its radius is ~0)
  //   W *= spectral_radius / max(abs(eigvals(W)))
  // RADII: optional table { "1000": [radius for seed 0, 1, ...] } of numpy's radii at density 0.1 (data/reference.json).
  // Sizes above 300 read their radius from it when they can, because the eigenvalue search takes ~9 s for 1000
  // neurons in JavaScript. tests/check_against_python.js checks that the JS solver gives the same radius.
  var RADII = null;
  function setRadii(t) { RADII = t || null; }
  function makeReservoir(n, opts, seed) {
    var g = Generator(seed), i, c, tries = 0, rad, N = new Float64Array(n * n), W = new Float64Array(n * n);
    var Win = new Float64Array(n * NIN);
    for (i = 0; i < Win.length; i++) Win[i] = g.uniform(-opts.inputScale, opts.inputScale);
    var known = n > 300 && opts.density === 0.1 && RADII && RADII[n] && RADII[n][seed];
    do {
      for (i = 0; i < N.length; i++) N[i] = g.normal();
      for (i = 0; i < N.length; i++) W[i] = g.random() < opts.density ? N[i] : 0;
      rad = known && !tries ? known : spectralRadius(W, n);
      tries++;
    } while (rad <= 1e-6 && tries < 1000);
    var sc = opts.rho / rad;
    var rowptr = new Int32Array(n + 1), cc = [], vv = [];
    for (i = 0; i < n; i++) {
      for (c = 0; c < n; c++) { var v = W[i * n + c]; if (v !== 0) { cc.push(c); vv.push(v * sc); } }
      rowptr[i + 1] = cc.length;
    }
    return { n: n, Win: Win, rowptr: rowptr, col: Int32Array.from(cc), val: Float64Array.from(vv), radius: rad };
  }
  // Runs one utterance. Returns [mean state, final state] joined, and the full state history if asked.
  // noise > 0 adds g.normal() * noise to every neuron at every step, drawn in the same order as numpy's rng.normal(size=n).
  function features(R, seq, leak, noise, g, keep) {
    var n = R.n, x = new Float64Array(n), nx = new Float64Array(n), sum = new Float64Array(n), t, i, p, c, hist = keep ? [] : null;
    var noiseV = noise ? new Float64Array(n) : null;
    for (t = 0; t < seq.length; t++) {
      var u = seq[t];
      if (noise) for (i = 0; i < n; i++) noiseV[i] = noise * g.normal();
      for (i = 0; i < n; i++) {
        var a = 0, b = 0;
        for (c = 0; c < NIN; c++) a += R.Win[i * NIN + c] * u[c];
        for (p = R.rowptr[i]; p < R.rowptr[i + 1]; p++) b += R.val[p] * x[R.col[p]];
        nx[i] = (1 - leak) * x[i] + leak * Math.tanh(a + b);
        if (noise) nx[i] += noiseV[i];
      }
      var tmp = x; x = nx; nx = tmp;
      for (i = 0; i < n; i++) sum[i] += x[i];
      if (keep) hist.push(Float64Array.from(x));
    }
    var f = new Float64Array(2 * n);
    for (i = 0; i < n; i++) { f[i] = sum[i] / seq.length; f[n + i] = x[i]; }
    return keep ? { f: f, hist: hist } : f;
  }
  // Memory test only (not part of the Python build). Runs one utterance, then `silences[last]` extra steps of
  // silence (zero input), and returns the FINAL state after each silence length in `silences` (sorted, ascending),
  // plus `ctrl`: the usual [mean state, final state] at the end of the speech, the same numbers features() gives.
  // During silence the input term is exactly 0, so it is skipped.
  function memoryFeatures(R, seq, leak, silences) {
    var n = R.n, x = new Float64Array(n), nx = new Float64Array(n), sum = new Float64Array(n), t, i, p, c, j = 0;
    var T = seq.length, K = silences[silences.length - 1], finals = [], ctrl = new Float64Array(2 * n);
    for (t = 0; t < T + K; t++) {
      var u = t < T ? seq[t] : null;
      for (i = 0; i < n; i++) {
        var a = 0, b = 0;
        if (u) for (c = 0; c < NIN; c++) a += R.Win[i * NIN + c] * u[c];
        for (p = R.rowptr[i]; p < R.rowptr[i + 1]; p++) b += R.val[p] * x[R.col[p]];
        nx[i] = (1 - leak) * x[i] + leak * Math.tanh(a + b);
      }
      var tmp = x; x = nx; nx = tmp;
      if (t < T) for (i = 0; i < n; i++) sum[i] += x[i];
      if (t === T - 1) for (i = 0; i < n; i++) { ctrl[i] = sum[i] / T; ctrl[n + i] = x[i]; }
      while (j < silences.length && t === T - 1 + silences[j]) { finals.push(Float64Array.from(x)); j++; }
    }
    return { finals: finals, ctrl: ctrl };
  }
  // The memory test: for each seed and radius, one reservoir; the readout is trained on the final state after each
  // silence length, and once on the usual mean + final state (the control). Seeds go in the outer loop so a full
  // first pass over all radii arrives early. cfg: { radii, silences, seeds, n, leak, density, inputScale }.
  function runMemory(P, cfg, emit) {
    var t0 = Date.now(), sil = cfg.silences.slice().sort(function (a, b) { return a - b; });
    var rawLast = function (seq) { return Float64Array.from(seq[seq.length - 1]); };
    var b = ridgeAccuracy(P.train.map(rawLast), P.ytr, P.test.map(rawLast), P.yte);
    emit({ type: 'mbaseline', acc: b.acc, correct: b.correct, total: b.total });
    for (var s = 0; s < cfg.seeds; s++) {
      cfg.radii.forEach(function (rho) {
        var t1 = Date.now();
        var R = makeReservoir(cfg.n, { rho: rho, density: cfg.density, inputScale: cfg.inputScale }, s);
        var Ftr = P.train.map(function (q) { return memoryFeatures(R, q, cfg.leak, sil); });
        var Fte = P.test.map(function (q) { return memoryFeatures(R, q, cfg.leak, sil); });
        var accs = sil.map(function (k, j) {
          var r = ridgeAccuracy(Ftr.map(function (f) { return f.finals[j]; }), P.ytr, Fte.map(function (f) { return f.finals[j]; }), P.yte);
          return { silence: k, acc: r.acc, correct: r.correct };
        });
        var rc = ridgeAccuracy(Ftr.map(function (f) { return f.ctrl; }), P.ytr, Fte.map(function (f) { return f.ctrl; }), P.yte);
        emit({ type: 'mpoint', seed: s, rho: rho, accs: accs, ctrl: { acc: rc.acc, correct: rc.correct }, total: P.yte.length, ms: Date.now() - t1 });
      });
    }
    emit({ type: 'done', kind: 'memory', ms: Date.now() - t0 });
  }

  function rawFeatures(seq) { // baseline: no reservoir, just average + last frame of the raw numbers
    var f = new Float64Array(2 * NIN), t, c;
    for (t = 0; t < seq.length; t++) for (c = 0; c < NIN; c++) f[c] += seq[t][c];
    for (c = 0; c < NIN; c++) { f[c] /= seq.length; f[NIN + c] = seq[seq.length - 1][c]; }
    return f;
  }

  // ---------------------------------------------------------------- linear algebra
  // Symmetric eigen-decomposition (Householder + implicit QL, after JAMA). V starts as the matrix, ends as eigenvectors.
  function eigSym(A) {
    var n = A.length, V = A.map(function (r) { return Float64Array.from(r); }), d = new Float64Array(n), e = new Float64Array(n);
    var i, j, k, f, g, h, hh, scale;
    for (j = 0; j < n; j++) d[j] = V[n - 1][j];
    for (i = n - 1; i > 0; i--) {
      scale = 0; h = 0;
      for (k = 0; k < i; k++) scale += Math.abs(d[k]);
      if (scale === 0) {
        e[i] = d[i - 1];
        for (j = 0; j < i; j++) { d[j] = V[i - 1][j]; V[i][j] = 0; V[j][i] = 0; }
      } else {
        for (k = 0; k < i; k++) { d[k] /= scale; h += d[k] * d[k]; }
        f = d[i - 1]; g = Math.sqrt(h); if (f > 0) g = -g;
        e[i] = scale * g; h -= f * g; d[i - 1] = f - g;
        for (j = 0; j < i; j++) e[j] = 0;
        for (j = 0; j < i; j++) {
          f = d[j]; V[j][i] = f; g = e[j] + V[j][j] * f;
          for (k = j + 1; k <= i - 1; k++) { g += V[k][j] * d[k]; e[k] += V[k][j] * f; }
          e[j] = g;
        }
        f = 0;
        for (j = 0; j < i; j++) { e[j] /= h; f += e[j] * d[j]; }
        hh = f / (h + h);
        for (j = 0; j < i; j++) e[j] -= hh * d[j];
        for (j = 0; j < i; j++) {
          f = d[j]; g = e[j];
          for (k = j; k <= i - 1; k++) V[k][j] -= (f * e[k] + g * d[k]);
          d[j] = V[i - 1][j]; V[i][j] = 0;
        }
      }
      d[i] = h;
    }
    for (i = 0; i < n - 1; i++) {
      V[n - 1][i] = V[i][i]; V[i][i] = 1; h = d[i + 1];
      if (h !== 0) {
        for (k = 0; k <= i; k++) d[k] = V[k][i + 1] / h;
        for (j = 0; j <= i; j++) {
          g = 0;
          for (k = 0; k <= i; k++) g += V[k][i + 1] * V[k][j];
          for (k = 0; k <= i; k++) V[k][j] -= g * d[k];
        }
      }
      for (k = 0; k <= i; k++) V[k][i + 1] = 0;
    }
    for (j = 0; j < n; j++) { d[j] = V[n - 1][j]; V[n - 1][j] = 0; }
    V[n - 1][n - 1] = 1; e[0] = 0;
    // QL iterations
    for (i = 1; i < n; i++) e[i - 1] = e[i];
    e[n - 1] = 0;
    var tst1 = 0, eps = Math.pow(2, -52), l, m, iter, p, r, c, c2, c3, el1, s, s2, dl1;
    f = 0;
    for (l = 0; l < n; l++) {
      tst1 = Math.max(tst1, Math.abs(d[l]) + Math.abs(e[l]));
      m = l;
      while (m < n) { if (Math.abs(e[m]) <= eps * tst1) break; m++; }
      if (m > l) {
        iter = 0;
        do {
          iter++;
          g = d[l]; p = (d[l + 1] - g) / (2 * e[l]); r = Math.hypot(p, 1); if (p < 0) r = -r;
          d[l] = e[l] / (p + r); d[l + 1] = e[l] * (p + r); dl1 = d[l + 1]; h = g - d[l];
          for (i = l + 2; i < n; i++) d[i] -= h;
          f += h; p = d[m]; c = 1; c2 = c; c3 = c; el1 = e[l + 1]; s = 0; s2 = 0;
          for (i = m - 1; i >= l; i--) {
            c3 = c2; c2 = c; s2 = s;
            g = c * e[i]; h = c * p; r = Math.hypot(p, e[i]);
            e[i + 1] = s * r; s = e[i] / r; c = p / r;
            p = c * d[i] - s * g; d[i + 1] = h + s * (c * g + s * d[i]);
            for (k = 0; k < n; k++) {
              h = V[k][i + 1]; V[k][i + 1] = s * V[k][i] + c * h; V[k][i] = c * V[k][i] - s * h;
            }
          }
          p = -s * s2 * c3 * el1 * e[l] / dl1; e[l] = s * p; d[l] = c * p;
        } while (Math.abs(e[l]) > eps * tst1 && iter < 200);
      }
      d[l] += f; e[l] = 0;
    }
    return { values: d, vectors: V };
  }


  // Ridge classifier with the regularisation strength picked by leave-one-out error, written to follow
  // scikit-learn's RidgeClassifierCV step by step: labels as +1/-1, X and Y centred, kernel K = Xc Xc^T + 1,
  // the intercept direction left unpenalised, alpha = the one with the lowest mean squared leave-one-out error
  // (first one wins a tie), then predict with argmax of (x - mean) . coef + mean(Y).
  var ALPHAS = []; for (var q = 0; q < 15; q++) ALPHAS.push(Math.pow(10, -4 + 7 * q / 14)); // np.logspace(-4, 3, 15)
  function ridgeAccuracy(Ftr, ytr, Fte, yte) {
    var m = Ftr.length, d = Ftr[0].length, K = 9, i, j, k, t;
    var mean = new Float64Array(d);
    for (i = 0; i < m; i++) for (j = 0; j < d; j++) mean[j] += Ftr[i][j];
    for (j = 0; j < d; j++) mean[j] /= m;
    var Fc = Ftr.map(function (f) { var o = new Float64Array(d); for (var j2 = 0; j2 < d; j2++) o[j2] = f[j2] - mean[j2]; return o; });
    var Y = [], ymean = new Float64Array(K);
    for (i = 0; i < m; i++) { var row = new Float64Array(K); for (k = 0; k < K; k++) { row[k] = ytr[i] === k ? 1 : -1; ymean[k] += row[k]; } Y.push(row); }
    for (k = 0; k < K; k++) ymean[k] /= m;
    for (i = 0; i < m; i++) for (k = 0; k < K; k++) Y[i][k] -= ymean[k];
    var G = []; for (i = 0; i < m; i++) G.push(new Float64Array(m));
    for (i = 0; i < m; i++) for (j = i; j < m; j++) { var s = 1, a = Fc[i], b = Fc[j]; for (t = 0; t < d; t++) s += a[t] * b[t]; G[i][j] = s; G[j][i] = s; }
    var eg = eigSym(G), lam = eg.values, U = eg.vectors;
    // the eigenvector closest to the all-ones direction carries the intercept: never penalise it
    var icpt = 0, bestCos = -1;
    for (j = 0; j < m; j++) { var cs = 0; for (i = 0; i < m; i++) cs += U[i][j]; cs = Math.abs(cs); if (cs > bestCos) { bestCos = cs; icpt = j; } }
    var UtY = []; for (j = 0; j < m; j++) { var ro = new Float64Array(K); for (i = 0; i < m; i++) for (k = 0; k < K; k++) ro[k] += U[i][j] * Y[i][k]; UtY.push(ro); }
    var bestA = ALPHAS[0], bestE = Infinity, bestC = null;
    ALPHAS.forEach(function (al) {
      var w = new Float64Array(m); for (var jj = 0; jj < m; jj++) w[jj] = 1 / (lam[jj] + al);
      w[icpt] = 0;
      var err = 0, C = [];
      for (var ii = 0; ii < m; ii++) {
        var gii = 0, c = new Float64Array(K), Ui = U[ii];
        for (var jj2 = 0; jj2 < m; jj2++) { var wu = Ui[jj2] * w[jj2]; gii += wu * Ui[jj2]; var uy = UtY[jj2]; for (var kk = 0; kk < K; kk++) c[kk] += wu * uy[kk]; }
        for (var kk2 = 0; kk2 < K; kk2++) { var e = c[kk2] / gii; err += e * e; }
        C.push(c);
      }
      if (err < bestE) { bestE = err; bestA = al; bestC = C; }
    });
    // coef = Xc^T c  (d x K)
    var coef = []; for (j = 0; j < d; j++) coef.push(new Float64Array(K));
    for (t = 0; t < m; t++) { var ft = Fc[t], ct = bestC[t]; for (j = 0; j < d; j++) { var fv = ft[j]; for (k = 0; k < K; k++) coef[j][k] += fv * ct[k]; } }
    var icp = new Float64Array(K); for (k = 0; k < K; k++) { var sm = 0; for (j = 0; j < d; j++) sm += mean[j] * coef[j][k]; icp[k] = ymean[k] - sm; }
    var correct = 0, pred = [], scores = [];
    for (i = 0; i < Fte.length; i++) {
      var sc = readout({ coef: coef, icp: icp }, Fte[i]);
      var arg = 0; for (k = 1; k < K; k++) if (sc[k] > sc[arg]) arg = k;
      pred.push(arg); scores.push(sc);
      if (arg === yte[i]) correct++;
    }
    return { acc: correct / Fte.length, alpha: bestA, correct: correct, total: Fte.length, pred: pred, scores: scores, coef: coef, icp: icp };
  }
  // the trained readout applied to one feature vector: one score per speaker, the highest is the guess
  function readout(model, f) {
    var sc = Float64Array.from(model.icp), d = model.coef.length, K = sc.length;
    for (var j = 0; j < d; j++) { var v = f[j], cj = model.coef[j]; for (var k = 0; k < K; k++) sc[k] += v * cj[k]; }
    return sc;
  }

  // ---------------------------------------------------------------- experiments
  function mean(a) { var s = 0; a.forEach(function (v) { s += v; }); return s / a.length; }
  function std(a) { var m = mean(a), s = 0; a.forEach(function (v) { s += (v - m) * (v - m); }); return Math.sqrt(s / a.length); }

  function baseline(P) {
    return ridgeAccuracy(P.train.map(rawFeatures), P.ytr, P.test.map(rawFeatures), P.yte);
  }
  // One reservoir, trained and tested. Noise draws come from default_rng(100 + seed), as in the build's noise test.
  function evalOne(P, cfg, n, seed, sigma) {
    var R = makeReservoir(n, { rho: cfg.rho, density: cfg.density, inputScale: cfg.inputScale }, seed);
    var g = sigma ? Generator(100 + seed) : null;
    var Ftr = P.train.map(function (s) { return features(R, s, cfg.leak, sigma, g); });
    var Fte = P.test.map(function (s) { return features(R, s, cfg.leak, sigma, g); });
    var res = ridgeAccuracy(Ftr, P.ytr, Fte, P.yte);
    res.radius = R.radius;
    return res;
  }
  // emit({type, ...}) reports progress.
  function runExperiment(P, cfg, emit) {
    var t0 = Date.now();
    cfg.sizes.forEach(function (n) {
      var accs = [];
      for (var s = 0; s < cfg.seeds; s++) {
        var t1 = Date.now(), res = evalOne(P, cfg, n, s, 0);
        accs.push(res.acc);
        emit({ type: 'point', n: n, seed: s, seeds: cfg.seeds, acc: res.acc, correct: res.correct, total: res.total, alpha: res.alpha, ms: Date.now() - t1 });
      }
      emit({ type: 'size_done', n: n, mean: mean(accs), std: std(accs), accs: accs });
    });
    emit({ type: 'done', kind: 'run', ms: Date.now() - t0 });
  }
  function runNoise(P, cfg, emit) {
    var t0 = Date.now();
    cfg.noiseSigmas.forEach(function (sg) {
      var accs = [];
      for (var s = 0; s < cfg.seeds; s++) {
        var t1 = Date.now(), res = evalOne(P, cfg, cfg.noiseUnits, s, sg);
        accs.push(res.acc);
        emit({ type: 'npoint', sigma: sg, seed: s, seeds: cfg.seeds, acc: res.acc, correct: res.correct, total: res.total, alpha: res.alpha, ms: Date.now() - t1 });
      }
      emit({ type: 'noise_done', sigma: sg, mean: mean(accs), std: std(accs), accs: accs });
    });
    emit({ type: 'done', kind: 'noise', ms: Date.now() - t0 });
  }

  return {
    NIN: NIN, TEST_COUNTS: TEST_COUNTS, TRAIN_PER: TRAIN_PER, ALPHAS: ALPHAS,
    Generator: Generator, rng: rng, gauss: gauss, parseBlocks: parseBlocks, loadUCI: loadUCI, synthetic: synthetic, prep: prep,
    makeReservoir: makeReservoir, setRadii: setRadii, spectralRadius: spectralRadius, features: features, rawFeatures: rawFeatures, eigSym: eigSym,
    ridgeAccuracy: ridgeAccuracy, readout: readout, baseline: baseline, evalOne: evalOne, runExperiment: runExperiment, runNoise: runNoise,
    memoryFeatures: memoryFeatures, runMemory: runMemory,
    mean: mean, std: std
  };
});
