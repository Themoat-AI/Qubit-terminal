"""Santa's face recogniser: Google's SigLIP B/16 image-text model, in plain NumPy.

The network was never trained by us on anything. It scores how well a picture fits
a sentence, so "santa claus" is all the description it needs.
"""
import re
import urllib.request
from pathlib import Path

import numpy as np

CACHE = Path(__file__).parent / "cache"
WEIGHTS = "https://storage.googleapis.com/big_vision/siglip/webli_en_b16_224_63724782.npz"
VOCAB = "https://storage.googleapis.com/t5-data/vocabs/cc_en.32000/sentencepiece.model"

SANTA = ["santa claus", "a person dressed as santa claus",
         "santa claus and his sleigh with reindeer", "cctv footage of santa claus"]
# What a street camera shows instead, above all the red things
OTHER = ["a street at night seen from a traffic camera", "an empty road", "cars in traffic",
         "a red london bus", "a red traffic light", "tail lights of a car",
         "a person walking", "a person in a red coat", "a cyclist or motorcyclist",
         "christmas lights", "a christmas tree", "a shop front", "a camera error message",
         "a dark blurry picture", "a red sign",
         "blurry coloured lights", "glare from headlights", "a shop window display", "a crowd of people", "a portrait of a person"]


def _fetch(url, name):
    f = CACHE / name
    if not f.exists():
        CACHE.mkdir(exist_ok=True)
        part = f.with_suffix(".part")
        urllib.request.urlretrieve(url, part)
        part.rename(f)
    return f


def _norm(x, p):
    m = x.mean(-1, keepdims=True)
    return (x - m) / np.sqrt(x.var(-1, keepdims=True) + 1e-6) * p["scale"] + p["bias"]


def _attend(q, x, p):
    Q, K, V = (np.tensordot(a, p[k]["kernel"], 1) + p[k]["bias"]
               for a, k in ((q, "query"), (x, "key"), (x, "value")))
    Q, K, V = (a.transpose(0, 2, 1, 3) for a in (Q, K, V))
    w = Q @ K.transpose(0, 1, 3, 2) / np.sqrt(Q.shape[-1], dtype="f4")
    w = np.exp(w - w.max(-1, keepdims=True)); w /= w.sum(-1, keepdims=True)
    return np.tensordot((w @ V).transpose(0, 2, 1, 3), p["out"]["kernel"], 2) + p["out"]["bias"]


def _mlp(x, p):
    h = x @ p["Dense_0"]["kernel"] + p["Dense_0"]["bias"]
    h = 0.5 * h * (1 + np.tanh(np.float32(0.7978846) * (h + np.float32(0.044715) * h * h * h)))
    return h @ p["Dense_1"]["kernel"] + p["Dense_1"]["bias"]


def _blocks(x, p):
    for i in range(12):
        b = p[f"encoderblock_{i}"]
        n = _norm(x, b["LayerNorm_0"])
        x = x + _attend(n, n, b["MultiHeadDotProductAttention_0"])
        x = x + _mlp(_norm(x, b["LayerNorm_1"]), b["MlpBlock_0"])
    return _norm(x, p["encoder_norm"])


class Eyes:
    def __init__(self):
        import sentencepiece
        z = np.load(_fetch(WEIGHTS, "siglip_b16.npz"))
        self.p = {}
        for k in z.files:
            d = self.p
            *path, last = k.removeprefix("params/").split("/")
            for q in path:
                d = d.setdefault(q, {})
            d[last] = z[k].astype("f4")
        self.sp = sentencepiece.SentencePieceProcessor(model_file=str(_fetch(VOCAB, "c4_en.model")))
        self.scale, self.bias = float(np.exp(self.p["t"][0])), float(self.p["b"][0])
        self.words = self.text(SANTA + OTHER)

    def text(self, lines):
        ids = np.ones((len(lines), 64), int)
        for i, s in enumerate(lines):
            q = self.sp.encode(re.sub(r"[^\w\s]", "", s.lower()))[:63]
            ids[i, :len(q)] = q
        p = self.p["txt"]
        x = _blocks(p["Embed_0"]["embedding"][ids] + p["pos_embedding"], p["Encoder_0"])
        x = x[:, -1] @ p["head"]["kernel"] + p["head"]["bias"]
        return x / np.linalg.norm(x, axis=-1, keepdims=True)

    def image(self, batch):
        """uint8 RGB pictures, (n, 224, 224, 3) -> unit vectors."""
        p = self.p["img"]
        x = batch.astype("f4") / 127.5 - 1
        n = len(x)
        x = x.reshape(n, 14, 16, 14, 16, 3).transpose(0, 1, 3, 2, 4, 5).reshape(n, 196, 768)
        x = x @ p["embedding"]["kernel"].reshape(768, 768) + p["embedding"]["bias"]
        x = _blocks(x + p["pos_embedding"], p["Transformer"])
        h = p["MAPHead_0"]
        x = _attend(np.repeat(h["probe"], n, 0), x, h["MultiHeadDotProductAttention_0"])
        x = (x + _mlp(_norm(x, h["LayerNorm_0"]), h["MlpBlock_0"]))[:, 0]
        return x / np.linalg.norm(x, axis=-1, keepdims=True)

    def look(self, batch):
        """Santa score per picture: how much better the best Santa sentence fits than
        the best other one, in log-odds. Also returns that best other sentence."""
        s = self.image(batch) @ self.words.T * self.scale + self.bias
        k = len(SANTA)
        return s[:, :k].max(1) - s[:, k:].max(1), s[:, k:].argmax(1), s[:, :k].max(1)
