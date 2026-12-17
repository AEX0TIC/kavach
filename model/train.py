"""Train Kavach's multilingual scam classifier and export it for the browser.

Two heads share one char_wb n-gram TF-IDF (works across English, Hinglish,
Hindi and Bengali):
  * scam head  - binary: is this message trying to scam the user?
  * type head  - which scam playbook (KYC, digital arrest, refund-collect, ...)
Output: ../web/model.json, read by kavach.js in the browser.
"""
import json, os
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold
from dataset import build

rows = build()
X = [r[0] for r in rows]; y = np.array([r[1] for r in rows]); g = [r[2] for r in rows]
yb = (y != "legit").astype(int)

def vec():
    return TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4), max_features=2500,
                           sublinear_tf=True, lowercase=True)

# Honest eval: whole templates held out -> scored only on phrasings never seen in training.
tp = fp = fn = 0
for tr, te in GroupKFold(n_splits=5).split(X, y, g):
    v = vec(); c = LogisticRegression(C=4, max_iter=3000)
    c.fit(v.fit_transform([X[i] for i in tr]), yb[tr])
    p = c.predict_proba(v.transform([X[i] for i in te]))[:, 1] > 0.5
    t = yb[te] == 1
    tp += (p & t).sum(); fp += (p & ~t).sum(); fn += (~p & t).sum()
P, R = tp / (tp + fp), tp / (tp + fn)
print(f"held-out-template scam precision {P:.2f} recall {R:.2f}")

v = vec(); M = v.fit_transform(X)
scam = LogisticRegression(C=4, max_iter=3000).fit(M, yb)
mask = y != "legit"
typ = LogisticRegression(C=4, max_iter=3000).fit(M[mask], y[mask])

r3 = lambda a: [round(float(x), 3) for x in a]
out = {
    "ngram": [2, 4], "vocab": {k: int(i) for k, i in v.vocabulary_.items()},
    "idf": [round(float(x), 4) for x in v.idf_],
    "scam": {"coef": r3(scam.coef_[0]), "intercept": round(float(scam.intercept_[0]), 4)},
    "type": {"classes": list(typ.classes_), "coef": [r3(row) for row in typ.coef_],
             "intercept": r3(typ.intercept_)},
    "eval": {"precision": round(float(P), 2), "recall": round(float(R), 2),
             "n_samples": len(X), "n_templates": len(set(g))},
}
json.dump(out, open("../web/model.json", "w"), ensure_ascii=False, separators=(",", ":"))

tests = ["Your KYC expired, update now at bit.ly/x or account blocked",
         "Bhai paise bhej diye, check kar lena",
         "আপনি ডিজিটাল অ্যারেস্টে আছেন, টাকা পাঠান"]
ref = {t: round(float(scam.predict_proba(v.transform([t]))[0, 1]), 4) for t in tests}
json.dump(ref, open("ref_probs.json", "w"), ensure_ascii=False, indent=1)
print(ref, "| samples", len(X), "templates", len(set(g)))
print("model.json KB", os.path.getsize("../web/model.json") // 1024)
