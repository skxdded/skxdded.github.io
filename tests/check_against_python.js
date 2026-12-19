/*
 * Checks the website's engine (js/core.js) against my Python build, seed by seed.
 *   node tests/check_against_python.js          everything (a few minutes)
 *   node tests/check_against_python.js quick    sizes up to 100 only
 * data/reference.json comes from: python experiment/make_reference.py
 */
var fs = require('fs'), path = require('path');
var root = path.join(__dirname, '..');
var Core = require(path.join(root, 'js', 'core.js'));
var ref = JSON.parse(fs.readFileSync(path.join(root, 'data', 'reference.json'), 'utf8'));
var quick = process.argv[2] === 'quick';
var P = Core.prep(Core.loadUCI(fs.readFileSync(path.join(root, 'data', 'ae.train'), 'utf8'),
                               fs.readFileSync(path.join(root, 'data', 'ae.test'), 'utf8')));
Core.setRadii(ref.radii);
var fails = 0, checks = 0;
function same(label, js, py) {
  checks++;
  var ok = js.correct === py.correct && Math.abs(js.alpha - py.alpha) <= 1e-9 * py.alpha;
  if (!ok) fails++;
  console.log((ok ? 'same  ' : 'DIFF  ') + label.padEnd(28) + ' JS ' + js.correct + '/370 alpha ' + js.alpha.toPrecision(3) +
              '   Python ' + py.correct + '/370 alpha ' + py.alpha.toPrecision(3));
}

same('baseline', Core.baseline(P), ref.baseline);
var cfg = { leak: ref.leak, density: ref.density, inputScale: ref.input_scale };
Object.keys(ref.radius).forEach(function (rho) {
  cfg.rho = +rho;
  ref.radius[rho].forEach(function (row) {
    if (quick && row.n > 100) return;
    row.runs.forEach(function (py, seed) { same('radius ' + rho + ', ' + row.n + ' neurons, seed ' + seed, Core.evalOne(P, cfg, row.n, seed, 0), py); });
  });
  if (quick) return;
  ref.noise[rho].forEach(function (row) {
    row.runs.forEach(function (py, seed) { same('radius ' + rho + ', noise ' + row.sigma + ', seed ' + seed, Core.evalOne(P, cfg, 300, seed, row.sigma), py); });
  });
});
if (!quick) { // the JS eigenvalue search itself, on one 1000-neuron reservoir
  Core.setRadii(null);
  var R = Core.makeReservoir(1000, { rho: 0.5, density: 0.1, inputScale: 1 }, 0), py = ref.radii['1000'][0];
  var rel = Math.abs(R.radius - py) / py; checks++; if (rel > 1e-12) fails++;
  console.log((rel <= 1e-12 ? 'same  ' : 'DIFF  ') + 'spectral radius, 1000 neurons JS ' + R.radius + ' numpy ' + py);
}
console.log('\n' + (checks - fails) + ' of ' + checks + ' checks match the Python build.');
process.exit(fails ? 1 : 0);
