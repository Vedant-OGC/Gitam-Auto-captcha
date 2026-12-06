import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
WEIGHT_PATHS = [
    os.path.join(HERE, "weights", "cnn_model_a.json"),
    os.path.join(HERE, "weights", "cnn_model_b.json"),
]
OUT_JS = os.path.abspath(os.path.join(HERE, "..", "brain.js"))


def build_brain():
    loaded = []
    for p in WEIGHT_PATHS:
        with open(p, "r", encoding="utf-8") as f:
            loaded.append(json.load(f))

    payload = {
        "chars": loaded[0]["chars"],
        "models": [{"meta": m["meta"], "b64": m["b64"]} for m in loaded],
    }

    js_code = f"""(function (root) {{
    const BRAINROT_PACK = {json.dumps(payload, separators=(",", ":"))};
    let decodedSquad = null;

    // unpack base64 bytes
    function unboxBytes(b64) {{
        let raw;
        if (typeof atob === "function") {{
            const bin = atob(b64);
            raw = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i);
        }} else {{
            raw = new Uint8Array(Buffer.from(b64, "base64"));
        }}
        return raw.buffer;
    }}

    function hydrateTensor(buf, spec) {{
        if (spec.dtype === "f32") {{
            return new Float32Array(buf.slice(spec.offset, spec.offset + spec.len));
        }}
        const i8 = new Int8Array(buf, spec.offset, spec.len);
        const out = new Float32Array(i8.length);
        const sc = spec.scale;
        for (let i = 0; i < i8.length; i++) out[i] = i8[i] * sc;
        return out;
    }}

    function wakeSquad() {{
        if (decodedSquad) return decodedSquad;
        decodedSquad = BRAINROT_PACK.models.map(m => {{
            const buf = unboxBytes(m.b64);
            return {{
                w1: hydrateTensor(buf, m.meta.w1),
                b1: hydrateTensor(buf, m.meta.b1),
                w2: hydrateTensor(buf, m.meta.w2),
                b2: hydrateTensor(buf, m.meta.b2),
                w3: hydrateTensor(buf, m.meta.w3),
                b3: hydrateTensor(buf, m.meta.b3),
                wf: hydrateTensor(buf, m.meta.wf),
                bf: hydrateTensor(buf, m.meta.bf)
            }};
        }});
        return decodedSquad;
    }}

    // 3x3 valid conv + relu
    function gyattConv(inp, inC, inH, inW, weight, bias, outC, out) {{
        const outH = inH - 2;
        const outW = inW - 2;
        const inPlane = inH * inW;
        const outPlane = outH * outW;
        for (let oc = 0; oc < outC; oc++) {{
            const b = bias[oc];
            const outBase = oc * outPlane;
            const wOcBase = oc * inC * 9;
            for (let y = 0; y < outH; y++) {{
                const rowOff = outBase + y * outW;
                for (let x = 0; x < outW; x++) {{
                    let acc = b;
                    for (let ic = 0; ic < inC; ic++) {{
                        const wo = wOcBase + ic * 9;
                        const io = ic * inPlane + y * inW + x;
                        acc += inp[io] * weight[wo]
                            + inp[io + 1] * weight[wo + 1]
                            + inp[io + 2] * weight[wo + 2]
                            + inp[io + inW] * weight[wo + 3]
                            + inp[io + inW + 1] * weight[wo + 4]
                            + inp[io + inW + 2] * weight[wo + 5]
                            + inp[io + 2 * inW] * weight[wo + 6]
                            + inp[io + 2 * inW + 1] * weight[wo + 7]
                            + inp[io + 2 * inW + 2] * weight[wo + 8];
                    }}
                    out[rowOff + x] = acc > 0 ? acc : 0;
                }}
            }}
        }}
    }}

    // 2x2 max pool
    function rizzPool(inp, channels, inH, inW, out) {{
        const outH = inH >> 1;
        const outW = inW >> 1;
        const inPlane = inH * inW;
        const outPlane = outH * outW;
        for (let c = 0; c < channels; c++) {{
            const ioBase = c * inPlane;
            const ooBase = c * outPlane;
            for (let y = 0; y < outH; y++) {{
                const r0 = ioBase + (y * 2) * inW;
                const r1 = r0 + inW;
                const oo = ooBase + y * outW;
                for (let x = 0; x < outW; x++) {{
                    const x2 = x * 2;
                    let m = inp[r0 + x2];
                    if (inp[r0 + x2 + 1] > m) m = inp[r0 + x2 + 1];
                    if (inp[r1 + x2] > m) m = inp[r1 + x2];
                    if (inp[r1 + x2 + 1] > m) m = inp[r1 + x2 + 1];
                    out[oo + x] = m;
                }}
            }}
        }}
    }}

    const bufC1 = new Float32Array(16 * 26 * 26);
    const bufP1 = new Float32Array(16 * 13 * 13);
    const bufC2 = new Float32Array(32 * 11 * 11);
    const bufP2 = new Float32Array(32 * 5 * 5);
    const bufC3 = new Float32Array(48 * 3 * 3);
    const bufLogits = new Float32Array(62);
    const bufProbs = new Float32Array(62);

    function sigmaSoftmax(logits, probs) {{
        let maxL = -Infinity;
        for (let i = 0; i < 62; i++) {{
            if (logits[i] > maxL) maxL = logits[i];
        }}
        let sum = 0;
        for (let i = 0; i < 62; i++) {{
            const e = Math.exp(logits[i] - maxL);
            probs[i] = e;
            sum += e;
        }}
        const inv = 1 / sum;
        for (let i = 0; i < 62; i++) probs[i] *= inv;
    }}

    // forward ensemble probabilities
    function cookProbs(patch28) {{
        const squad = wakeSquad();
        const agg = new Float32Array(62);
        for (let mIdx = 0; mIdx < squad.length; mIdx++) {{
            const net = squad[mIdx];
            gyattConv(patch28, 1, 28, 28, net.w1, net.b1, 16, bufC1);
            rizzPool(bufC1, 16, 26, 26, bufP1);
            gyattConv(bufP1, 16, 13, 13, net.w2, net.b2, 32, bufC2);
            rizzPool(bufC2, 32, 11, 11, bufP2);
            gyattConv(bufP2, 32, 5, 5, net.w3, net.b3, 48, bufC3);

            for (let k = 0; k < 62; k++) {{
                let s = net.bf[k];
                const wo = k * 432;
                for (let j = 0; j < 432; j++) s += bufC3[j] * net.wf[wo + j];
                bufLogits[k] = s;
            }}
            sigmaSoftmax(bufLogits, bufProbs);
            for (let k = 0; k < 62; k++) agg[k] += bufProbs[k];
        }}
        const invN = 1 / squad.length;
        let bestIdx = 0;
        let bestProb = -1;
        for (let k = 0; k < 62; k++) {{
            agg[k] *= invN;
            if (agg[k] > bestProb) {{
                bestProb = agg[k];
                bestIdx = k;
            }}
        }}
        return {{
            ch: BRAINROT_PACK.chars[bestIdx],
            conf: bestProb,
            logProb: Math.log(bestProb + 1e-9)
        }};
    }}

    root.__acBrainrot = {{
        cookProbs,
        wakeSquad,
        chars: BRAINROT_PACK.chars
    }};
}})(typeof window !== "undefined" ? window : globalThis);
"""

    with open(OUT_JS, "w", encoding="utf-8") as f:
        f.write(js_code)
    print(f"Built {OUT_JS} ({len(js_code)} bytes)")


if __name__ == "__main__":
    build_brain()
