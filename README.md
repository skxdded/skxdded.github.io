# Brainoware Reservoir Lab

An interactive rebuild of the computing method behind **Brainoware** (Cai et al., *Nature Electronics*, 2023): a fixed random "reservoir" of neurons plus a trained linear readout, applied to speaker recognition on the UCI Japanese Vowels dataset.

**Live site:** https://skxdded.github.io/

The reservoir is **simulated**. No living neurons are involved, and the dataset differs from the paper's, so my accuracies cannot be compared with Brainoware's ~78%. What I rebuilt is the method, not the result.

## What's in this repo

```
skxdded.github.io/
├─ index.html            the website
├─ css/style.css
├─ js/
│  ├─ nprandom.js        numpy's random number generator, rebuilt in JavaScript
│  ├─ core.js            the experiment in JavaScript: reservoir + readout
│  ├─ worker.js          runs it off the main thread
│  └─ app.js             live demo, results, terminal, inspector
├─ data/                 ae.train and ae.test, plus reference.json (my Python results, per seed)
├─ experiment/           clean copy of the Python version + make_reference.py
├─ tests/                check_against_python.js: the website engine vs the Python results
└─ THEBUILD/             my original build: the run behind my article
   ├─ brainowareBuild/   the Python script I ran
   ├─ data/              dataset download used by the Python script
   ├─ results.csv        results from the last run
   └─ accuracy_vs_size.png
```

## Use the website
Open https://skxdded.github.io/. The page tells the project as one story:

1. **The idea**: sound in, a fixed reservoir, a trained readout, a speaker guess.
2. **Demo**: a real test recording plays through a 100-neuron reservoir and the readout's scores update moment by moment.
3. **Experiment**: pick sizes or noise levels, spectral radius, seeds, leak and density, then press Run. The chart, the summary numbers and the terminal all show that one run, drawn from what the engine returns; nothing is shown before the first run. When the settings match my Python build, every reservoir is checked against it. The terminal takes the same settings as commands (`set radius 0.9`, `run quick`, `help`).
4. **Findings**: my stored Python results, kept separate from live runs.
5. **Inside**: compare two recordings in the same reservoir, from the input to the readout's guess.
6. **Validation**: rebuild the Python reservoirs seed by seed in the browser, plus the comparison with Brainoware and the limits.

Everything runs on your own device and nothing is uploaded.

To run it locally:
```
python -m http.server
# open http://localhost:8000
```

## Run the Python version
```
pip install numpy scikit-learn matplotlib
python THEBUILD\brainowareBuild\reservoir_vowels.py --noise
```
The script downloads the dataset on its own the first time. It saves `results.csv` and `accuracy_vs_size.png` into the folder you ran it from.

## My results (Python, 5 random reservoirs per size, 270 training / 370 test recordings)

Baseline with no reservoir: **97.8%** (362 of 370)

| Reservoir size | Spectral radius 0.9 | Spectral radius 0.5 |
|---|---|---|
| 10 neurons | 91.9% ± 3.8% | 92.7% ± 3.4% |
| 50 neurons | 98.3% ± 0.3% | 98.8% ± 0.4% |
| 100 neurons | 99.0% ± 0.3% | 99.1% ± 0.1% |
| 300 neurons | 99.2% ± 0.2% | 99.0% ± 0.4% |
| 1000 neurons | 99.1% ± 0.3% | 99.3% ± 0.1% |

`THEBUILD/brainowareBuild/reservoir_vowels.py` runs at radius 0.5 (the run in `THEBUILD/results.csv`); the copy in `experiment/` defaults to 0.9. The website shows both and starts at 0.5.

The reservoir was slightly but consistently better than the baseline from 50 neurons up. Changing the spectral radius from 0.9 to 0.5 made little or no real difference, since most gaps are inside the error bars. This task is easy (a plain classifier already scores 97.8%), so these results show the method works, not that the reservoir is much better.

## How the website matches the Python build exactly
The website does not just use the same method: it builds the same reservoirs and gets the same answers.

- `js/nprandom.js` is a JavaScript copy of `np.random.default_rng`: the same SeedSequence seeding, the same PCG64 stream, and numpy's own ziggurat tables for normal numbers. Seed 3 on the website is the same reservoir as seed 3 in Python.
- The spectral radius is computed with a full eigenvalue search, like `np.linalg.eigvals`. It agrees with numpy to about 14 digits. For 1000-neuron reservoirs the page reads numpy's radius from `data/reference.json`, because the search takes about 9 seconds each in JavaScript.
- The readout follows scikit-learn's `RidgeClassifierCV` step by step, including how it handles the intercept and how it picks alpha.

`python experiment/make_reference.py` records every per-seed result of `THEBUILD/brainowareBuild/reservoir_vowels.py` into `data/reference.json`. `node tests/check_against_python.js` then runs the website engine on the same settings: the baseline, 5 sizes x 5 seeds at both radii, and the noise test at both radii. All 102 checks match: the same number of correct test recordings and the same chosen alpha, every time.

## Limits
- No living neurons and no electrode array.
- A different dataset from the paper's.
- One dataset, one task, one test split.
- Brainoware's organoid changes as it is stimulated; my reservoir is fixed.

## Credits
- Cai et al. (2023), *Brain organoid reservoir computing for artificial intelligence*, Nature Electronics. https://doi.org/10.1038/s41928-023-01069-w
- Lukoševičius & Jaeger (2009), *Reservoir computing approaches to recurrent neural network training*.
- UCI Machine Learning Repository, Japanese Vowels. https://doi.org/10.24432/C5NS47
- I used Claude, an AI assistant, to help write the code. I ran, debugged and tested it myself.

By Moksha Chaudhari, Grade 11, Sinclair Secondary (TKS).