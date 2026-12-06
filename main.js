(function () {
    const TARGET_HOST = "login.gitam.edu";
    const FLEX_LINES = [
        "logged you in in {time}",
        "got you here in {time}",
        "speedran gitam login in {time}",
        "cooked that captcha and got you here in {time}",
        "sniped the gate in {time}",
        "breezed past login in {time}"
    ];
    let observerLocked = false;
    let prefetchedCredsPromise = null;

    function sleepFr(ms) {
        return new Promise(res => setTimeout(res, ms));
    }

    function formatRizzTime(ms) {
        if (ms < 1000) return Math.max(1, Math.round(ms)) + "ms";
        return (ms / 1000).toFixed(2) + "s";
    }

    function pickFlexLine(ms) {
        const idx = Math.floor(Math.random() * FLEX_LINES.length);
        return FLEX_LINES[idx].replace("{time}", formatRizzTime(ms));
    }

    // post-login toast
    function popFlexBanner(msg) {
        if (!document.body) return;
        const old = document.getElementById("ac-flex-popup");
        if (old) old.remove();

        const el = document.createElement("div");
        el.id = "ac-flex-popup";
        el.style.position = "fixed";
        el.style.top = "16px";
        el.style.right = "16px";
        el.style.zIndex = "999999";
        el.style.padding = "10px 16px";
        el.style.borderRadius = "10px";
        el.style.background = "#0f172a";
        el.style.border = "1px solid #10b981";
        el.style.color = "#f8fafc";
        el.style.fontSize = "13px";
        el.style.fontWeight = "600";
        el.style.fontFamily = "system-ui, -apple-system, sans-serif";
        el.style.boxShadow = "0 8px 24px rgba(0,0,0,0.25)";
        el.style.cursor = "pointer";
        el.style.opacity = "0";
        el.style.transform = "translateY(-8px)";
        el.style.transition = "opacity 0.2s ease, transform 0.2s ease";
        el.textContent = msg;
        el.title = "Click to dismiss";
        el.addEventListener("click", () => el.remove());

        document.body.appendChild(el);
        requestAnimationFrame(() => {
            el.style.opacity = "1";
            el.style.transform = "translateY(0)";
        });

        setTimeout(() => {
            el.style.opacity = "0";
            el.style.transform = "translateY(-8px)";
            setTimeout(() => el.remove(), 220);
        }, 4500);
    }

    function flexLoginPopup() {
        if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return;
        chrome.storage.local.get(["pendingLoginFlex"], data => {
            const pending = data && data.pendingLoginFlex;
            if (!pending || !pending.startedAt) return;
            chrome.storage.local.remove("pendingLoginFlex");

            const elapsed = Date.now() - pending.startedAt;
            if (elapsed >= 0 && elapsed < 30000) {
                popFlexBanner(pickFlexLine(elapsed));
            }
        });
    }

    function yapStatus(msg) {
        let el = document.getElementById("ac-yap-banner");
        if (!el) {
            el = document.createElement("div");
            el.id = "ac-yap-banner";
            el.style.position = "fixed";
            el.style.top = "12px";
            el.style.right = "12px";
            el.style.zIndex = "99999";
            el.style.padding = "8px 14px";
            el.style.borderRadius = "8px";
            el.style.background = "#10b981";
            el.style.color = "#ffffff";
            el.style.fontSize = "12px";
            el.style.fontFamily = "sans-serif";
            el.style.boxShadow = "0 4px 12px rgba(0,0,0,0.15)";
            el.style.transition = "all 0.2s ease";
            document.body.appendChild(el);
        }
        el.textContent = msg;
        el.style.display = "block";
        setTimeout(() => {
            if (el) el.style.display = "none";
        }, 5000);
    }

    function spitError(msg) {
        let el = document.getElementById("ac-spit-error");
        if (!el) {
            el = document.createElement("div");
            el.id = "ac-spit-error";
            el.style.position = "fixed";
            el.style.top = "12px";
            el.style.right = "12px";
            el.style.zIndex = "99999";
            el.style.padding = "8px 14px";
            el.style.borderRadius = "8px";
            el.style.background = "#ef4444";
            el.style.color = "#ffffff";
            el.style.fontSize = "12px";
            el.style.fontFamily = "sans-serif";
            el.style.boxShadow = "0 4px 12px rgba(0,0,0,0.15)";
            document.body.appendChild(el);
        }
        el.textContent = msg;
        el.style.display = "block";
        setTimeout(() => {
            if (el) el.style.display = "none";
        }, 6000);
    }

    function vibeCheck() {
        return new Promise(res => {
            chrome.storage.local.get(["username", "password", "paused"], data => {
                res({
                    user: data.username || "",
                    pass: data.password || "",
                    isPaused: Boolean(data.paused)
                });
            });
        });
    }

    async function snagEl(selector, timeout = 10000) {
        const fast = document.querySelector(selector);
        if (fast) return fast;
        const start = Date.now();
        while (Date.now() - start < timeout) {
            await sleepFr(15);
            const el = document.querySelector(selector);
            if (el) return el;
        }
        return null;
    }

    function waitImgReady(imgEl, timeout = 2500) {
        if (imgEl.complete && imgEl.naturalWidth > 0) return Promise.resolve();
        return new Promise(res => {
            let settled = false;
            let timer = null;
            let poll = null;
            const done = () => {
                if (settled) return;
                settled = true;
                imgEl.removeEventListener("load", done);
                imgEl.removeEventListener("error", done);
                if (timer) clearTimeout(timer);
                if (poll) clearInterval(poll);
                res();
            };
            imgEl.addEventListener("load", done, { once: true });
            imgEl.addEventListener("error", done, { once: true });
            if (imgEl.complete && imgEl.naturalWidth > 0) {
                done();
                return;
            }
            poll = setInterval(() => {
                if (imgEl.complete && imgEl.naturalWidth > 0) done();
            }, 15);
            timer = setTimeout(done, timeout);
        });
    }

    // build 28x28 normalized patch
    function makePatch28(cleanRed, mask, w, x0, x1) {
        let minY = -1;
        let maxY = -1;
        const h = cleanRed.length / w;
        for (let y = 0; y < h; y++) {
            const rowOff = y * w;
            for (let x = x0; x <= x1; x++) {
                if (mask[rowOff + x]) {
                    if (minY === -1) minY = y;
                    maxY = y;
                    break;
                }
            }
        }
        const out = new Float32Array(784);
        if (minY === -1) return { patch: out, y0: 0, y1: 0 };

        const bw = x1 - x0 + 1;
        const bh = maxY - minY + 1;
        const scale = Math.min(24 / Math.max(1, bw), 24 / Math.max(26, bh));
        const nw = Math.max(1, Math.min(26, Math.round(bw * scale)));
        const nh = Math.max(1, Math.min(26, Math.round(bh * scale)));
        const ox = (28 - nw) >> 1;
        const oy = (28 - nh) >> 1;

        for (let dy = 0; dy < nh; dy++) {
            const sy = Math.max(0, Math.min(bh - 1, ((dy + 0.5) * bh) / nh - 0.5));
            const yLo = Math.floor(sy);
            const yHi = Math.min(bh - 1, yLo + 1);
            const wy = sy - yLo;
            const r0 = (minY + yLo) * w + x0;
            const r1 = (minY + yHi) * w + x0;
            const outRow = (oy + dy) * 28 + ox;

            for (let dx = 0; dx < nw; dx++) {
                const sx = Math.max(0, Math.min(bw - 1, ((dx + 0.5) * bw) / nw - 0.5));
                const xLo = Math.floor(sx);
                const xHi = Math.min(bw - 1, xLo + 1);
                const wx = sx - xLo;

                const v00 = cleanRed[r0 + xLo];
                const v01 = cleanRed[r0 + xHi];
                const v10 = cleanRed[r1 + xLo];
                const v11 = cleanRed[r1 + xHi];
                const top = v00 + (v01 - v00) * wx;
                const bot = v10 + (v11 - v10) * wx;
                out[outRow + dx] = top + (bot - top) * wy;
            }
        }
        return { patch: out, y0: minY, y1: maxY };
    }

    // extract red strokes
    function nukeNoise(rgba, w, h) {
        const total = w * h;
        const mask = new Uint8Array(total);
        const cleanRed = new Float32Array(total);

        for (let i = 0, p = 0; i < total; i++, p += 4) {
            const r = rgba[p];
            const g = rgba[p + 1];
            const b = rgba[p + 2];
            const red = r - (g > b ? g : b);
            if (red > 25) mask[i] = 1;
            if (red > 42) cleanRed[i] = red >= 128 ? 1 : red * 0.0078125;
        }

        // wipe tiny specks
        const seen = new Uint8Array(total);
        const stack = new Int32Array(total);
        const comp = new Int32Array(total);
        for (let i = 0; i < total; i++) {
            if (!mask[i] || seen[i]) continue;
            let sp = 0;
            let cp = 0;
            stack[sp++] = i;
            seen[i] = 1;
            while (sp > 0) {
                const cur = stack[--sp];
                comp[cp++] = cur;
                const cx = cur % w;
                const cy = (cur - cx) / w;
                for (let dy = -1; dy <= 1; dy++) {
                    const ny = cy + dy;
                    if (ny < 0 || ny >= h) continue;
                    for (let dx = -1; dx <= 1; dx++) {
                        if (dx === 0 && dy === 0) continue;
                        const nx = cx + dx;
                        if (nx < 0 || nx >= w) continue;
                        const ni = ny * w + nx;
                        if (mask[ni] && !seen[ni]) {
                            seen[ni] = 1;
                            stack[sp++] = ni;
                        }
                    }
                }
            }
            if (cp < 6) {
                for (let j = 0; j < cp; j++) mask[comp[j]] = 0;
            }
        }

        return { mask, cleanRed };
    }

    // slice character columns
    function chopDigits(mask, w, h) {
        const colSum = new Int32Array(w);
        for (let y = 0; y < h; y++) {
            const rowOff = y * w;
            for (let x = 0; x < w; x++) {
                if (mask[rowOff + x]) colSum[x]++;
            }
        }

        const segs = [];
        let inSeg = false;
        let sx = 0;
        for (let x = 0; x < w; x++) {
            if (colSum[x] > 0) {
                if (!inSeg) {
                    inSeg = true;
                    sx = x;
                }
            } else if (inSeg) {
                inSeg = false;
                if (x - sx >= 3) segs.push({ x0: sx, x1: x - 1 });
            }
        }
        if (inSeg && w - sx >= 3) segs.push({ x0: sx, x1: w - 1 });

        while (segs.length > 5) {
            let minIdx = 0;
            let minW = segs[0].x1 - segs[0].x0;
            for (let i = 1; i < segs.length; i++) {
                const sw = segs[i].x1 - segs[i].x0;
                if (sw < minW) {
                    minW = sw;
                    minIdx = i;
                }
            }
            if (minIdx === 0) {
                segs[1].x0 = segs[0].x0;
            } else if (minIdx === segs.length - 1) {
                segs[segs.length - 2].x1 = segs[minIdx].x1;
            } else {
                const dL = segs[minIdx].x0 - segs[minIdx - 1].x1;
                const dR = segs[minIdx + 1].x0 - segs[minIdx].x1;
                if (dL <= dR) segs[minIdx - 1].x1 = segs[minIdx].x1;
                else segs[minIdx + 1].x0 = segs[minIdx].x0;
            }
            segs.splice(minIdx, 1);
        }

        return segs;
    }

    // classify segments + split merged
    function cookCaptcha(cleanRed, mask, w, segs) {
        const brain = (typeof window !== "undefined" ? window : globalThis).__acBrainrot;
        if (!brain) throw new Error("CNN brain not loaded");

        const workSegs = segs.map(s => ({ ...s, pred: null }));
        while (workSegs.length < 5) {
            let wideIdx = -1;
            let maxW = 26;
            for (let i = 0; i < workSegs.length; i++) {
                const sw = workSegs[i].x1 - workSegs[i].x0 + 1;
                if (sw > maxW) {
                    maxW = sw;
                    wideIdx = i;
                }
            }
            if (wideIdx === -1) break;

            const { x0, x1 } = workSegs[wideIdx];
            let bestScore = -Infinity;
            let bestSx = -1;
            let bestPair = null;

            const evalSplit = sx => {
                if (sx < x0 + 10 || sx > x1 - 10) return;
                const leftBox = makePatch28(cleanRed, mask, w, x0, sx);
                const rightBox = makePatch28(cleanRed, mask, w, sx + 1, x1);
                const pL = brain.cookProbs(leftBox.patch);
                const pR = brain.cookProbs(rightBox.patch);
                const score = pL.logProb + pR.logProb;
                if (score > bestScore) {
                    bestScore = score;
                    bestSx = sx;
                    bestPair = [
                        { x0, x1: sx, pred: { ...pL, x0, x1: sx, y0: leftBox.y0, y1: leftBox.y1 } },
                        { x0: sx + 1, x1, pred: { ...pR, x0: sx + 1, x1, y0: rightBox.y0, y1: rightBox.y1 } }
                    ];
                }
            };

            for (let sx = x0 + 11; sx <= x1 - 11; sx += 2) evalSplit(sx);
            if (bestSx !== -1) {
                evalSplit(bestSx - 1);
                evalSplit(bestSx + 1);
            }
            if (!bestPair) break;
            workSegs.splice(wideIdx, 1, bestPair[0], bestPair[1]);
        }

        return workSegs.map(seg => {
            if (seg.pred) return seg.pred;
            const { patch, y0, y1 } = makePatch28(cleanRed, mask, w, seg.x0, seg.x1);
            const pred = brain.cookProbs(patch);
            return { ...pred, x0: seg.x0, x1: seg.x1, y0, y1 };
        });
    }

    function solvePixels(rgba, w, h) {
        const t0 = performance.now();
        const { mask, cleanRed } = nukeNoise(rgba, w, h);
        const segs = chopDigits(mask, w, h);
        if (segs.length === 0) {
            throw new Error("Failed to detect captcha chars");
        }
        const preds = cookCaptcha(cleanRed, mask, w, segs);
        const code = preds.map(p => p.ch).join("");
        const solveMs = performance.now() - t0;
        return { code, preds, mask, segs, solveMs };
    }

    // dump telemetry
    function dumpIntel(info) {
        console.group("[AutoCaptcha Diagnostics]");
        console.log("Attempt at:", new Date().toLocaleTimeString());
        console.log("Solved code:", info.code, "in", info.solveMs.toFixed(2) + "ms");
        console.log("Box count:", info.boxes.length);
        info.boxes.forEach((b, i) => {
            console.log(
                "Box " + i + ": char=" + b.ch +
                ", conf=" + b.conf.toFixed(2) +
                ", x=" + b.x0 + ".." + b.x1 +
                ", y=" + b.y0 + ".." + b.y1
            );
        });
        console.log("ASCII preview:\n" + info.ascii);
        console.log("Image DataURL:\n" + info.dataUrl);
        console.groupEnd();

        if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
            chrome.storage.local.set({
                lastDiagnostic: {
                    time: Date.now(),
                    code: info.code,
                    solveMs: info.solveMs,
                    boxes: info.boxes,
                    dataUrl: info.dataUrl
                }
            });
        }
    }

    // solve image captcha
    async function snatchCaptcha(imgEl) {
        await waitImgReady(imgEl, 2500);

        const cvs = document.createElement("canvas");
        cvs.width = imgEl.naturalWidth || 150;
        cvs.height = imgEl.naturalHeight || 45;
        const ctx = cvs.getContext("2d");
        ctx.drawImage(imgEl, 0, 0);

        const imgData = ctx.getImageData(0, 0, cvs.width, cvs.height);
        const { code, preds, mask, solveMs } = solvePixels(imgData.data, cvs.width, cvs.height);

        // build ascii preview off hot path
        setTimeout(() => {
            let ascii = "";
            for (let y = 0; y < cvs.height; y += 2) {
                let row = "";
                const rowOff = y * cvs.width;
                for (let x = 0; x < cvs.width; x++) {
                    row += mask[rowOff + x] ? "#" : " ";
                }
                ascii += row + "\n";
            }

            dumpIntel({
                code,
                solveMs,
                boxes: preds.map((p, idx) => ({
                    index: idx,
                    ch: p.ch,
                    conf: p.conf,
                    x0: p.x0,
                    x1: p.x1,
                    y0: p.y0,
                    y1: p.y1
                })),
                ascii,
                dataUrl: cvs.toDataURL()
            });
        }, 80);

        return { code, solveMs };
    }

    // fill credentials
    function dropDoxx(userInput, passInput, user, pass) {
        userInput.value = user;
        userInput.dispatchEvent(new Event("input", { bubbles: true }));
        userInput.dispatchEvent(new Event("change", { bubbles: true }));

        passInput.value = pass;
        passInput.dispatchEvent(new Event("input", { bubbles: true }));
        passInput.dispatchEvent(new Event("change", { bubbles: true }));
    }

    // submit form
    function yeetForm(captchaInput, code, submitBtn, startedAt, solveMs) {
        captchaInput.value = code;
        captchaInput.dispatchEvent(new Event("input", { bubbles: true }));
        captchaInput.dispatchEvent(new Event("change", { bubbles: true }));

        let clicked = false;
        const fireClick = () => {
            if (clicked) return;
            clicked = true;
            submitBtn.click();
        };

        if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
            chrome.storage.local.set({
                pendingLoginFlex: { startedAt, solveMs }
            }, fireClick);
            setTimeout(fireClick, 25);
        } else {
            fireClick();
        }

        yapStatus("Solved " + code + " in " + solveMs.toFixed(0) + "ms");
    }

    // main entrypoint
    async function lockIn(startedAt) {
        const tStart = startedAt || Date.now();
        const host = typeof window !== "undefined" ? window.__acBrainrot : null;
        if (host && host.wakeSquad) host.wakeSquad();

        const { user, pass, isPaused } = await (prefetchedCredsPromise || vibeCheck());
        if (isPaused) {
            yapStatus("AutoCaptcha is paused");
            return;
        }

        if (!user || !pass) {
            spitError("Please configure credentials in extension popup");
            return;
        }

        const [userInput, passInput, imgEl, captchaInput, submitBtn] = await Promise.all([
            snagEl("#txtusername"),
            snagEl("#password"),
            snagEl("#imgCaptcha"),
            snagEl("#txtCaptchaInput"),
            snagEl("#Submit")
        ]);

        if (!userInput || !passInput || !imgEl || !captchaInput || !submitBtn) {
            flexLoginPopup();
            return;
        }

        dropDoxx(userInput, passInput, user, pass);

        try {
            const { code, solveMs } = await snatchCaptcha(imgEl);
            yeetForm(captchaInput, code, submitBtn, tStart, solveMs);
        } catch (err) {
            spitError(err.message || "Failed solving captcha");
        }

        // observe for captcha refresh
        if (!observerLocked) {
            observerLocked = true;
            const observer = new MutationObserver(async () => {
                await sleepFr(30);
                try {
                    const { code: freshCode, solveMs } = await snatchCaptcha(imgEl);
                    yeetForm(captchaInput, freshCode, submitBtn, Date.now(), solveMs);
                } catch (e) {
                    // silent retry
                }
            });
            observer.observe(imgEl, { attributes: true, attributeFilter: ["src"] });
        }
    }

    function bootRizz() {
        const startedAt = Date.now();
        if (typeof location !== "undefined" && location.hostname === TARGET_HOST) {
            // overlap storage + cnn decode with html parse
            prefetchedCredsPromise = vibeCheck();
            const host = typeof window !== "undefined" ? window.__acBrainrot : null;
            if (host && host.wakeSquad) host.wakeSquad();

            if (document.readyState === "loading") {
                document.addEventListener("DOMContentLoaded", () => lockIn(startedAt));
            } else {
                lockIn(startedAt);
            }
        } else {
            if (document.readyState === "loading") {
                document.addEventListener("DOMContentLoaded", flexLoginPopup);
            } else {
                flexLoginPopup();
            }
        }
    }

    const hostScope = typeof window !== "undefined" ? window : globalThis;
    hostScope.__acSolvePixels = solvePixels;
    hostScope.__acPickFlexLine = pickFlexLine;
    hostScope.__acFlexLines = FLEX_LINES;
    hostScope.__acWaitImgReady = waitImgReady;

    if (typeof document !== "undefined") {
        bootRizz();
    }
})();
