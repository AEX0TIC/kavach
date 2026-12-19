"""Train Kavach's multilingual scam classifier and export it for the browser.

Two heads share one char_wb n-gram TF-IDF (works across English, Hinglish,
Hindi and Bengali):
  * scam head  - binary: is this message trying to scam the user?
  * type head  - which scam playbook (KYC, digital arrest, refund-collect, ...)
Output: ../web/model.json, read by kavach.js in the browser.

Usage:
  python train.py              # seed templates + extra data (default), writes model.json
  python train.py --seed-only  # original seed templates only, report only (no file written)
"""
import json, os, sys, warnings
import numpy as np
warnings.filterwarnings("ignore", category=FutureWarning)
sys.stdout.reconfigure(encoding="utf-8")
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold
from dataset import build
from extra_data import extra_rows, uci_ham_split, OFFICIAL_QUOTES

SEED_ONLY = "--seed-only" in sys.argv

rows = build() + ([] if SEED_ONLY else extra_rows())
X = [r[0] for r in rows]; y = np.array([r[1] for r in rows]); g = [r[2] for r in rows]
yb = (y != "legit").astype(int)

# --seed-only reproduces the original model exactly (C=4, 2,500 features).
# The new settings were picked on held-out patterns only, never on the real test sets.
C_REG, MAX_FEATURES = (4, 2500) if SEED_ONLY else (10, 4000)

def vec():
    return TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4), max_features=MAX_FEATURES,
                           sublinear_tf=True, lowercase=True)

def clf():
    return LogisticRegression(C=C_REG, max_iter=3000)

# 1. Held-out patterns: whole templates held out -> scored only on phrasings never seen.
tp = fp = fn = tn = 0
for tr, te in GroupKFold(n_splits=5).split(X, y, g):
    v = vec(); c = clf()
    c.fit(v.fit_transform([X[i] for i in tr]), yb[tr])
    p = c.predict_proba(v.transform([X[i] for i in te]))[:, 1] > 0.5
    t = yb[te] == 1
    tp += (p & t).sum(); fp += (p & ~t).sum(); fn += (~p & t).sum(); tn += (~p & ~t).sum()
P, R, FA = tp / (tp + fp), tp / (tp + fn), fp / (fp + tn)

# 2. Final model on all training data.
v = vec(); M = v.fit_transform(X)
scam = clf().fit(M, yb)
mask = y != "legit"
typ = LogisticRegression(C=C_REG, max_iter=3000).fit(M[mask], y[mask])
pscam = lambda texts: scam.predict_proba(v.transform(texts))[:, 1]

# 3. Real-message tests (never trained on).
_, uci_test = uci_ham_split()
uci_fa = float((pscam(uci_test) > 0.5).mean())
q_text = [q[0] for q in OFFICIAL_QUOTES]
q_p = pscam(q_text)
q_type = typ.predict(v.transform(q_text))
quotes = [{"text": q[0][:60], "p_scam": round(float(p), 3), "type": t, "expected": q[1]}
          for q, p, t in zip(OFFICIAL_QUOTES, q_p, q_type)]
q_caught = int((q_p > 0.5).sum())

print(f"data: {'seed templates only' if SEED_ONLY else 'seed + extra'} | samples {len(X)} | patterns {len(set(g))}")
print(f"held-out patterns: precision {P:.3f} recall {R:.3f} false-alarm rate {FA:.3f}")
print(f"real normal SMS (UCI, {len(uci_test)} unseen): false-alarm rate {uci_fa:.3f}")
print(f"official quoted scams: {q_caught}/{len(q_text)} caught")
for q in quotes:
    print(f"   p={q['p_scam']:.3f} type={q['type']:<18} expected={q['expected']:<18} {q['text']}")

if SEED_ONLY:
    sys.exit(0)

r3 = lambda a: [round(float(x), 3) for x in a]
out = {
    "ngram": [2, 4], "vocab": {k: int(i) for k, i in v.vocabulary_.items()},
    "idf": [round(float(x), 4) for x in v.idf_],
    "scam": {"coef": r3(scam.coef_[0]), "intercept": round(float(scam.intercept_[0]), 4)},
    "type": {"classes": list(typ.classes_), "coef": [r3(row) for row in typ.coef_],
             "intercept": r3(typ.intercept_)},
    "eval": {"precision": round(float(P), 2), "recall": round(float(R), 2),
             "false_alarm": round(float(FA), 3), "uci_false_alarm": round(uci_fa, 3),
             "uci_test_n": len(uci_test), "quotes_caught": q_caught, "quotes_n": len(q_text),
             "n_samples": len(X), "n_templates": len(set(g))},
}
here = os.path.dirname(os.path.abspath(__file__))
json.dump(out, open(os.path.join(here, "..", "web", "model.json"), "w", encoding="utf-8"),
          ensure_ascii=False, separators=(",", ":"))

tests = ["Your KYC expired, update now at bit.ly/x or account blocked",
         "Bhai paise bhej diye, check kar lena",
         "আপনি ডিজিটাল অ্যারেস্টে আছেন, টাকা পাঠান"]
ref = {t: round(float(pscam([t])[0]), 4) for t in tests}
json.dump(ref, open(os.path.join(here, "ref_probs.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("ref probs", ref)
print("model.json KB", os.path.getsize(os.path.join(here, "..", "web", "model.json")) // 1024)
