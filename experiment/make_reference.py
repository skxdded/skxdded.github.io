"""
Records the exact per-seed results of my Python build (THEBUILD/brainowareBuild/reservoir_vowels.py)
into data/reference.json, so the website can show them and check its own runs against them.

    python experiment/make_reference.py

It reuses the build's own Reservoir, scaling and feature code, and the same RidgeClassifierCV readout.
"""
import importlib.util, json, os, sys, time
import numpy as np
from sklearn.linear_model import RidgeClassifierCV

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("build", os.path.join(ROOT, "THEBUILD", "brainowareBuild", "reservoir_vowels.py"))
build = importlib.util.module_from_spec(spec); spec.loader.exec_module(build)

SIZES = [10, 50, 100, 300, 1000]
SEEDS = 5
SIGMAS = [0.0, 0.01, 0.05, 0.1, 0.3]


def fit(Ftr, ytr, Fte, yte):
    clf = RidgeClassifierCV(alphas=np.logspace(-4, 3, 15)).fit(Ftr, ytr)
    pred = clf.predict(Fte)
    return {"acc": float((pred == yte).mean()), "correct": int((pred == yte).sum()), "alpha": float(clf.alpha_)}


def radii(sizes=SIZES, seeds=10, density=0.1):
    """Spectral radius of each unscaled reservoir W, exactly as the build draws it. The website reads the big ones
    from here instead of spending ~9 s per 1000-neuron reservoir on the eigenvalue search in JavaScript."""
    out = {}
    for n in sizes:
        row = []
        for seed in range(seeds):
            rng = np.random.default_rng(seed)
            rng.uniform(-1.0, 1.0, size=(n, 12))
            while True:
                W = rng.normal(size=(n, n)) * (rng.random((n, n)) < density)
                r = max(abs(np.linalg.eigvals(W)))
                if r > 1e-6:
                    break
            row.append(float(r))
        out[str(n)] = row
    return out


def main():
    if "--radii-only" in sys.argv:   # refresh just the radius table in an existing reference.json
        path = os.path.join(ROOT, "data", "reference.json")
        with open(path) as f: out = json.load(f)
        out["radii"] = radii()
        with open(path, "w") as f: json.dump(out, f, indent=1)
        print("Updated radii in data/reference.json"); return
    t0 = time.time()
    with open(os.path.join(ROOT, "data", "ae.train")) as f: train = build.parse_blocks(f.read())
    with open(os.path.join(ROOT, "data", "ae.test")) as f: test = build.parse_blocks(f.read())
    ytr = np.repeat(np.arange(9), build.TRAIN_PER_SPEAKER)
    yte = np.concatenate([[i] * c for i, c in enumerate(build.TEST_COUNTS)])
    lo, hi = build.scale_fit(train)
    Xtr, Xte = build.scale_apply(train, lo, hi), build.scale_apply(test, lo, hi)

    out = {"source": "THEBUILD/brainowareBuild/reservoir_vowels.py",
           "numpy": np.__version__, "seeds": SEEDS, "sizes": SIZES, "sigmas": SIGMAS,
           "leak": 0.5, "density": 0.1, "input_scale": 1.0}
    out["baseline"] = fit(np.array([build.raw_features(s) for s in Xtr]), ytr,
                          np.array([build.raw_features(s) for s in Xte]), yte)
    print("baseline", out["baseline"], flush=True)

    out["radius"] = {}
    for rho in (0.5, 0.9):
        rows = []
        for n in SIZES:
            per = []
            for seed in range(SEEDS):
                r = build.Reservoir(12, n, spectral_radius=rho, seed=seed)
                res = fit(np.array([r.features(s) for s in Xtr]), ytr, np.array([r.features(s) for s in Xte]), yte)
                per.append(res)
                print(rho, n, seed, res, flush=True)
            accs = [p["acc"] for p in per]
            rows.append({"n": n, "mean": float(np.mean(accs)), "std": float(np.std(accs)), "runs": per})
        out["radius"][str(rho)] = rows

    out["noise"] = {}
    for rho in (0.5, 0.9):
        rows = []
        for sigma in SIGMAS:
            per = []
            for seed in range(SEEDS):
                r = build.Reservoir(12, 300, spectral_radius=rho, seed=seed)
                rng = np.random.default_rng(100 + seed)
                def noisy(seq):
                    x = np.zeros(r.n); S = []
                    for u in seq:
                        x = (1 - r.leak) * x + r.leak * np.tanh(r.W_in @ u + r.W @ x) + rng.normal(scale=sigma, size=r.n)
                        S.append(x)
                    S = np.array(S); return np.concatenate([S.mean(0), S[-1]])
                res = fit(np.array([noisy(s) for s in Xtr]), ytr, np.array([noisy(s) for s in Xte]), yte)
                per.append(res)
                print("noise", rho, sigma, seed, res, flush=True)
            accs = [p["acc"] for p in per]
            rows.append({"sigma": sigma, "mean": float(np.mean(accs)), "std": float(np.std(accs)), "runs": per})
        out["noise"][str(rho)] = rows

    out["radii"] = radii()
    with open(os.path.join(ROOT, "data", "reference.json"), "w") as f:
        json.dump(out, f, indent=1)
    print(f"Saved data/reference.json in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
