# Gitam Auto Captcha Rebuilt

Author: Newton Mishra

[![Download Latest Release](https://img.shields.io/github/v/release/Vedant-OGC/Gitam-Auto-captcha?label=Download%20Latest&style=for-the-badge&color=10b981)](https://github.com/Vedant-OGC/Gitam-Auto-captcha/releases/latest)
[![All Releases](https://img.shields.io/badge/All%20Releases-GitHub-181717?style=for-the-badge&logo=github)](https://github.com/Vedant-OGC/Gitam-Auto-captcha/releases)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-2563eb?style=for-the-badge)](https://github.com/Vedant-OGC/Gitam-Auto-captcha/releases/latest)

## Download & Install

Grab the latest extension zip straight from the **[GitHub Releases Page](https://github.com/Vedant-OGC/Gitam-Auto-captcha/releases/latest)**:

1. Download **`gitam-autocaptcha-v1.2.0.zip`** from the latest release and unzip it.
2. Open `chrome://extensions/` (Chrome/Brave) or `edge://extensions/` (Edge) and turn on **Developer mode**.
3. Click **Load unpacked** and pick the extracted folder.
4. Click the extension icon once to save your credentials, then open [login.gitam.edu](https://login.gitam.edu/).

---

## What Happened

Gitam dumped Google reCaptcha, tried 5 black digits for a bit, and then switched `CaptchaImage.ashx` to **5 tilted case-sensitive alphanumeric chars (`0-9`, `A-Z`, `a-z`) in dark red** buried under **gray circular dot noise** (including dots overlapping letters and tight touching pairs).

Still zero external servers, zero WASM, zero Tesseract. Everything runs 100% locally inside the extension in pure JS.

---

## How It Works

1. **bootRizz & vibeCheck**: Prefetches student credentials and decodes the CNN weights at `document_start` while HTML is still parsing, then fills as soon as DOM is ready.
2. **dropDoxx**: Fills `#txtusername` and `#password` synchronously with zero artificial sleep.
3. **nukeNoise**: Pulls `#imgCaptcha` onto an offscreen canvas and computes chromatic redness (`R - max(G, B)`). Neutral gray dots drop straight to zero, leaving a clean segmentation mask (`red > 25` with `< 6px` specks wiped) and stroke intensities (`red > 42`).
4. **chopDigits & makePatch28**: Slices character columns, merges tiny dot-split fragments, and scales each crop bilinearly to `28x28` while preserving uppercase vs lowercase height proportions.
5. **cookCaptcha (`brain.js`)**: Runs each `28x28` patch through a pure-JS 2-model INT8 quantized CNN ensemble. If adjacent characters touch (`< 5` segments), a coarse-to-fine CNN log-probability split separates them.
6. **yeetForm & popFlexBanner**: Slaps the 5 solved chars into `#txtCaptchaInput`, clicks `#Submit` right away, and pops up a shuffled speed toast once you land inside the student portal.
7. **Observer**: Watches `#imgCaptcha` for `src` attribute changes and re-solves immediately on refresh.

---

## The CNN Model (`dot CNN/`)

- **Architecture (`TinyCharCNN`)**: `28x28` redness input -> `Conv3x3(1->16)` + `MaxPool2x2` -> `Conv3x3(16->32)` + `MaxPool2x2` -> `Conv3x3(32->48)` -> `Linear(432->62)` for all 62 alphanumeric classes.
- **Quantization & Speed**: BatchNorm layers are folded into conv weights and quantized to INT8 (`~46 KB` per model, two-model ensemble packed into `brain.js` at `~130 KB` total). Solves clean 5-segment captchas in `~12-17ms` and merged splits in `~65-90ms`.
- **Training**: Trained in PyTorch (`dot CNN/train.py`) on synthetic tilted red characters occluded with random gray dots across bold sans-serif fonts, then packed via `dot CNN/export_brain.py`.

---

## Project Structure

- `manifest.json`: Manifest V3 config (`run_at: document_start` on `*://*.gitam.edu/*`).
- `brain.js`: Packed INT8 dual-CNN weights and pure-JS forward pass (`__acBrainrot`).
- `main.js`: Redness extractor, segmenter, autofill, post-login toast, and refresh observer.
- `dot CNN/`: PyTorch model/training script (`train.py`), JS weight exporter (`export_brain.py`), quantized weights (`weights/`), and synthetic sample generator (`make_samples.py` + `synthetic_samples/`).
- `popup.html` / `popup.js` / `popup.css`: Extension popup for saving credentials and pause toggle.
- `background.js`: Service worker for credential storage and pause toggle.
- `graveyard.js`: Dump file holding all obsolete reCaptcha and DOM span experiments.
