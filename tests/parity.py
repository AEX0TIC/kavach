"""Checks that the phone's JavaScript engine gives the same scores as scikit-learn.

  python tests/parity.py

Scores every real SMS in model/data/uci_ham.txt plus the reference messages in
model/ref_probs.json (12 languages) twice: once with scikit-learn's own char_wb
analyzer and the weights from web/model.json, once with web/kavach.js in Node.
Fails if any probability or scam type differs. Needs scikit-learn, numpy and node.
"""
import json, math, os, subprocess, sys

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
model = json.load(open(os.path.join(ROOT, "web", "model.json"), encoding="utf-8"))
ham = [l.strip() for l in open(os.path.join(ROOT, "model", "data", "uci_ham.txt"), encoding="utf-8") if l.strip()]
ref = json.load(open(os.path.join(ROOT, "model", "ref_probs.json"), encoding="utf-8"))
texts = list(ref) + ham

vec = TfidfVectorizer(analyzer="char_wb", ngram_range=tuple(model["ngram"]), sublinear_tf=True,
                      vocabulary=model["vocab"], lowercase=True)
vec.idf_ = np.array(model["idf"])
X = vec.transform(texts)
w, b = np.array(model["scam"]["coef"]), model["scam"]["intercept"]
p_py = 1 / (1 + np.exp(-(X @ w + b)))
tw, tb = np.array(model["type"]["coef"]), np.array(model["type"]["intercept"])
t_py = [model["type"]["classes"][i] for i in np.argmax(X @ tw.T + tb, axis=1)]

js = r"""
const K = require(process.argv[1]); const m = require(process.argv[2]);
const texts = JSON.parse(require("fs").readFileSync(0, "utf8"));
process.stdout.write(JSON.stringify(texts.map((t) => { const r = K.analyzeMessage(m, t); return r ? [r.pScam, r.type] : null; })));
"""
out = subprocess.run(["node", "-e", js, os.path.join(ROOT, "web", "kavach.js"), os.path.join(ROOT, "web", "model.json")],
                     input=json.dumps(texts), capture_output=True, text=True, encoding="utf-8", check=True)
res = json.loads(out.stdout)

worst, type_diff, flip, skipped = 0.0, 0, 0, 0
for i, r in enumerate(res):
    if r is None:                      # JS returns null when no n-gram is in the vocabulary
        skipped += 1
        if X[i].nnz:
            print("JS gave no score but Python found features:", texts[i][:60]); sys.exit(1)
        continue
    worst = max(worst, abs(r[0] - p_py[i]))
    type_diff += r[1] != t_py[i]
    flip += (r[0] > 0.5) != (p_py[i] > 0.5)
# The exported weights are rounded, so the trained model (ref_probs.json, itself rounded to
# 4 places) can differ from the phone by a few 1e-5. That is checked separately and loosely.
export_gap = max(abs(p - p_py[texts.index(t)]) for t, p in ref.items())

print(f"messages scored: {len(texts)} ({skipped} with no known n-grams, both sides agree)")
print(f"largest probability difference, JS vs scikit-learn on the same weights: {worst:.2e}")
print(f"largest difference, phone vs the unrounded trained model (12 languages): {export_gap:.2e}")
print(f"scam-type disagreements: {type_diff}   decision flips at 0.5: {flip}")
ok = worst < 1e-9 and export_gap < 1e-3 and type_diff == 0 and flip == 0
print("PARITY OK" if ok else "PARITY FAILED")
sys.exit(0 if ok else 1)
