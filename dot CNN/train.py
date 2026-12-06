import argparse
import base64
import json
import os
import random
import time
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader, TensorDataset
from PIL import Image, ImageDraw, ImageFont

CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
NUM_CLASSES = len(CHARS)

FONTS = [
    r"C:\Windows\Fonts\verdanab.ttf",
    r"C:\Windows\Fonts\calibrib.ttf",
    r"C:\Windows\Fonts\tahomabd.ttf",
    r"C:\Windows\Fonts\arialbd.ttf",
    r"C:\Windows\Fonts\segoeuib.ttf",
    r"C:\Windows\Fonts\trebucbd.ttf",
]
FONTS = [f for f in FONTS if os.path.exists(f)]


def resize_glyph_28(patch: np.ndarray) -> np.ndarray:
    bh, bw = patch.shape
    scale = min(24.0 / max(1, bw), 24.0 / max(26, bh))
    nw = max(1, min(26, int(round(bw * scale))))
    nh = max(1, min(26, int(round(bh * scale))))
    pil_im = Image.fromarray(np.clip(patch * 255.0, 0, 255).astype(np.uint8), mode="L")
    resized = np.array(pil_im.resize((nw, nh), Image.BILINEAR), dtype=np.float32) / 255.0
    out = np.zeros((28, 28), dtype=np.float32)
    oy = (28 - nh) // 2
    ox = (28 - nw) // 2
    out[oy:oy + nh, ox:ox + nw] = resized
    return out


def make_synth_dataset(n_samples: int, seed: int, hard_cut_prob: float = 0.25):
    rng = random.Random(seed)
    fonts = [ImageFont.truetype(fp, sz) for fp in FONTS for sz in (24, 26, 28, 30, 32)]
    xs_out = np.zeros((n_samples, 1, 28, 28), dtype=np.float32)
    ys_out = np.zeros((n_samples,), dtype=np.int64)

    for idx in range(n_samples):
        c_idx = idx % NUM_CLASSES
        ch = CHARS[c_idx]
        fnt = rng.choice(fonts)

        canvas = Image.new("RGB", (48, 48), (255, 255, 255))
        draw = ImageDraw.Draw(canvas)
        red_r = rng.randint(152, 212)
        red_gb = rng.randint(32, 68)
        draw.text((12, 8), ch, fill=(red_r, red_gb, red_gb), font=fnt)

        rot = canvas.rotate(rng.uniform(-16.0, 16.0), resample=Image.BILINEAR, fillcolor=(255, 255, 255))
        if rng.random() < 0.45:
            sx = rng.uniform(0.90, 1.10)
            sy = rng.uniform(0.92, 1.08)
            rot = rot.resize((max(10, int(48 * sx)), max(10, int(48 * sy))), Image.BILINEAR)

        draw_rot = ImageDraw.Draw(rot)
        rw, rh = rot.size
        for _ in range(rng.randint(4, 15)):
            cx = rng.randint(6, rw - 6)
            cy = rng.randint(6, rh - 6)
            rad = rng.uniform(1.2, 4.0)
            lum = rng.randint(110, 238)
            draw_rot.ellipse((cx - rad, cy - rad, cx + rad, cy + rad), fill=(lum, lum, lum))

        arr = np.array(rot, dtype=np.float32)
        red = arr[:, :, 0] - np.maximum(arr[:, :, 1], arr[:, :, 2])
        mask = red > 25.0
        cut = 42.0 if rng.random() < hard_cut_prob else 25.0
        red_clean = np.where(red > cut, np.clip(red / 128.0, 0.0, 1.0), 0.0)

        ys, xs = np.where(mask)
        if len(ys) > 0:
            y0, y1 = int(ys.min()), int(ys.max())
            x0, x1 = int(xs.min()), int(xs.max())
            if rng.random() < 0.30:
                x0 = max(0, x0 + rng.randint(-1, 1))
                x1 = min(rw - 1, max(x0 + 2, x1 + rng.randint(-1, 1)))
            xs_out[idx, 0] = resize_glyph_28(red_clean[y0:y1 + 1, x0:x1 + 1])
        ys_out[idx] = c_idx

    return torch.from_numpy(xs_out), torch.from_numpy(ys_out)


class TinyCharCNN(nn.Module):
    def __init__(self, num_classes=NUM_CLASSES):
        super().__init__()
        self.conv1 = nn.Conv2d(1, 16, 3)
        self.bn1 = nn.BatchNorm2d(16)
        self.conv2 = nn.Conv2d(16, 32, 3)
        self.bn2 = nn.BatchNorm2d(32)
        self.conv3 = nn.Conv2d(32, 48, 3)
        self.bn3 = nn.BatchNorm2d(48)
        self.drop = nn.Dropout(0.15)
        self.fc = nn.Linear(48 * 3 * 3, num_classes)

    def forward(self, x):
        x = F.max_pool2d(F.relu(self.bn1(self.conv1(x))), 2)
        x = F.max_pool2d(F.relu(self.bn2(self.conv2(x))), 2)
        x = F.relu(self.bn3(self.conv3(x)))
        x = self.drop(x.flatten(1))
        return self.fc(x)


def fuse_conv_bn(conv: nn.Conv2d, bn: nn.BatchNorm2d):
    w = conv.weight.detach().clone()
    b = conv.bias.detach().clone() if conv.bias is not None else torch.zeros(w.size(0))
    scale = bn.weight.detach() / torch.sqrt(bn.running_var.detach() + bn.eps)
    fused_w = w * scale.view(-1, 1, 1, 1)
    fused_b = (b - bn.running_mean.detach()) * scale + bn.bias.detach()
    return fused_w.cpu().numpy(), fused_b.cpu().numpy()


def quantize_pack(model: TinyCharCNN) -> dict:
    w1, b1 = fuse_conv_bn(model.conv1, model.bn1)
    w2, b2 = fuse_conv_bn(model.conv2, model.bn2)
    w3, b3 = fuse_conv_bn(model.conv3, model.bn3)
    wf = model.fc.weight.detach().cpu().numpy()
    bf = model.fc.bias.detach().cpu().numpy()

    tensors = [
        ("w1", w1), ("b1", b1),
        ("w2", w2), ("b2", b2),
        ("w3", w3), ("b3", b3),
        ("wf", wf), ("bf", bf),
    ]
    meta = {}
    raw_bytes = bytearray()
    for name, arr in tensors:
        if name.startswith("b"):
            f32 = arr.astype("<f4").tobytes()
            meta[name] = {"dtype": "f32", "shape": list(arr.shape), "offset": len(raw_bytes), "len": len(f32)}
            raw_bytes.extend(f32)
        else:
            max_abs = float(np.max(np.abs(arr)))
            scale = max_abs / 127.0 if max_abs > 0 else 1.0
            q = np.clip(np.round(arr / scale), -127, 127).astype(np.int8).tobytes()
            meta[name] = {"dtype": "i8", "scale": scale, "shape": list(arr.shape), "offset": len(raw_bytes), "len": len(q)}
            raw_bytes.extend(q)

    return {"chars": CHARS, "meta": meta, "b64": base64.b64encode(bytes(raw_bytes)).decode("ascii")}


def train_one(seed: int, samples: int, epochs: int, hard_cut_prob: float, out_json: str):
    torch.manual_seed(seed)
    tx, ty = make_synth_dataset(samples, seed=seed, hard_cut_prob=hard_cut_prob)
    vx, vy = make_synth_dataset(3100, seed=999, hard_cut_prob=hard_cut_prob)
    train_loader = DataLoader(TensorDataset(tx, ty), batch_size=128, shuffle=True)
    val_loader = DataLoader(TensorDataset(vx, vy), batch_size=256, shuffle=False)

    model = TinyCharCNN()
    opt = torch.optim.AdamW(model.parameters(), lr=3e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs)

    for epoch in range(1, epochs + 1):
        model.train()
        t0 = time.time()
        loss_sum = 0.0
        for xb, yb in train_loader:
            opt.zero_grad()
            loss = F.cross_entropy(model(xb), yb)
            loss.backward()
            opt.step()
            loss_sum += float(loss.item())
        sched.step()

        model.eval()
        val_ok = sum(int((model(xb).argmax(dim=1) == yb).sum()) for xb, yb in val_loader)
        print(f"Epoch {epoch:2d}/{epochs} | loss={loss_sum/len(train_loader):.3f} | val={val_ok/len(vy)*100:.2f}% | {time.time()-t0:.1f}s")

    os.makedirs(os.path.dirname(out_json), exist_ok=True)
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(quantize_pack(model), f)
    print(f"Saved {out_json}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--samples", type=int, default=49600)
    parser.add_argument("--epochs", type=int, default=14)
    parser.add_argument("--hard-cut-prob", type=float, default=0.65)
    parser.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "weights", "cnn_model_a.json"))
    args = parser.parse_args()
    train_one(args.seed, args.samples, args.epochs, args.hard_cut_prob, args.out)
