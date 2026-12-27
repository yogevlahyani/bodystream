"""The encoder of NormWear, a model that was trained on body signals.

Written after https://github.com/Mobile-Sensing-and-UbiComp-Laboratory/NormWear (Apache 2.0), with only
the parts that turn a signal into numbers. The names match the authors' file of weights, which is
loaded as plain numbers, so no code of theirs runs here.
"""
import math

import torch
import torch.nn.functional as F
from torch import nn

WIDTH = 768
HEADS = 12
LAYERS = 12
SCALES = 65
PATCH = (9, 5)
# How many samples go in.
SAMPLES = 389
# Taking differences twice costs two samples.
LENGTH = SAMPLES - 2
PATCHES = (LENGTH // PATCH[0]) * (SCALES // PATCH[1])


class Block(nn.Module):
    def __init__(self):
        super().__init__()
        self.norm1 = nn.LayerNorm(WIDTH, eps=1e-6)
        self.attn = nn.ModuleDict({"qkv": nn.Linear(WIDTH, 3 * WIDTH), "proj": nn.Linear(WIDTH, WIDTH)})
        self.norm2 = nn.LayerNorm(WIDTH, eps=1e-6)
        self.mlp = nn.ModuleDict({"fc1": nn.Linear(WIDTH, 4 * WIDTH), "fc2": nn.Linear(4 * WIDTH, WIDTH)})

    def forward(self, x):
        batch, count, _ = x.shape
        qkv = self.attn["qkv"](self.norm1(x)).reshape(batch, count, 3, HEADS, WIDTH // HEADS)
        q, k, v = qkv.permute(2, 0, 3, 1, 4).unbind(0)
        seen = F.scaled_dot_product_attention(q, k, v).transpose(1, 2).reshape(batch, count, WIDTH)
        x = x + self.attn["proj"](seen)
        return x + self.mlp["fc2"](F.gelu(self.mlp["fc1"](self.norm2(x))))


class Layer(nn.Module):
    """Looks at each channel by itself. Every second layer then lets the channels' summaries meet."""

    def __init__(self, fuse):
        super().__init__()
        self.variate_encoder = Block()
        self.cls_fusion = Block() if fuse else None

    def forward(self, x, channels):
        x = self.variate_encoder(x)
        if self.cls_fusion is None:
            return x
        summary = self.cls_fusion(x[:, 0].reshape(-1, channels, WIDTH)).reshape(-1, 1, WIDTH)
        return torch.cat((summary, x[:, 1:]), 1)


class NormWear(nn.Module):
    def __init__(self):
        super().__init__()
        self.patch_embed = nn.ModuleDict({"proj": nn.Conv2d(3, WIDTH, PATCH, PATCH)})
        self.cls_token = nn.Parameter(torch.zeros(1, 1, WIDTH))
        self.pos_embed = nn.Parameter(torch.zeros(1, PATCHES + 1, WIDTH))
        self.encoder_blocks = nn.ModuleList(Layer(i % 2 == 0) for i in range(LAYERS))
        self.norm = nn.LayerNorm(WIDTH)

        a = torch.arange(SCALES)[:, None] + 0.1
        t = torch.arange(LENGTH) - (LENGTH - 1) / 2
        hats = 2 / (torch.sqrt(3 * a) * math.pi**0.25) * (1 - (t / a) ** 2) * torch.exp(-((t / a) ** 2) / 2)
        self.register_buffer("hats", torch.fft.rfft(hats, 2 * LENGTH), persistent=False)

    def picture(self, x):
        """How much of each speed is in the signal at each moment, for it and its two differences."""
        once = x.diff(dim=1)
        x = torch.stack((x[:, 2:], once[:, 1:], once.diff(dim=1)), 1)
        wide = torch.fft.irfft(torch.fft.rfft(x, 2 * LENGTH)[:, :, None] * self.hats, 2 * LENGTH)
        start = LENGTH // 2
        return wide[..., start : start + LENGTH].transpose(2, 3)

    def forward(self, x):
        """[batch, channels, SAMPLES] in, [batch, channels, WIDTH] out: the average over all patches."""
        batch, channels, _ = x.shape
        x = self.patch_embed["proj"](self.picture(x.reshape(-1, SAMPLES)))
        x = x.flatten(2).transpose(1, 2) + self.pos_embed[:, 1:]
        summary = (self.cls_token + self.pos_embed[:, :1]).expand(len(x), 1, WIDTH)
        x = torch.cat((summary, x), 1)
        for layer in self.encoder_blocks:
            x = layer(x, channels)
        return self.norm(x).mean(1).reshape(batch, channels, WIDTH)


def load(path):
    model = NormWear()
    model.load_state_dict(torch.load(path, map_location="cpu", weights_only=True, mmap=True))
    return model.eval()
