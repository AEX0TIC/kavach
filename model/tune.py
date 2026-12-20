"""Search the message model's settings on held-out patterns only.

Every setting is scored the way train.py scores the final model: whole templates are
held out (GroupKFold, 5 folds), so a setting only wins if it works on wordings it never
saw. The real test sets (UCI normal SMS, official quotes) are not used here at all, so
they stay an honest final check.

Only settings the browser engine already supports are searched (char_wb n-gram range,
vocabulary size, C, class weights), so kavach.js needs no change.

Usage:  python tune.py            # prints the best settings and writes tune_results.json
"""
import json, os, sys, time, warnings
import numpy as np
from joblib import Parallel, delayed
warnings.filterwarnings("ignore")
sys.stdout.reconfigure(encoding="utf-8")
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold
from dataset import build
from extra_data import extra_rows
from regional_data import regional_rows, LANG_NAME

rows = build() + extra_rows() + regional_rows()
X = [r[0] for r in rows]; y = np.array([r[1] for r in rows]); g = [r[2] for r in rows]
yb = (y != "legit").astype(int)
folds = list(GroupKFold(n_splits=5).split(X, y, g))
lang_idx = {c: np.array([i for i, gr in enumerate(g) if gr.startswith(c + ":")], dtype=int) for c in LANG_NAME}


def score(ngram, maxf, C, cw):
    oof = np.zeros(len(X))
    for tr, te in folds:
        v = TfidfVectorizer(analyzer="char_wb", ngram_range=ngram, max_features=maxf, sublinear_tf=True, lowercase=True)
        c = LogisticRegression(C=C, max_iter=3000, class_weight=cw)
        c.fit(v.fit_transform([X[i] for i in tr]), yb[tr])
        oof[te] = c.predict_proba(v.transform([X[i] for i in te]))[:, 1]
    p = oof > 0.5; t = yb == 1
    tp, fp, fn, tn = (p & t).sum(), (p & ~t).sum(), (~p & t).sum(), (~p & ~t).sum()
    P, R, FA = tp / max(1, tp + fp), tp / max(1, tp + fn), fp / max(1, fp + tn)
    reg_fa = [float((p[i] & ~t[i]).sum() / max(1, (~t[i]).sum())) for i in lang_idx.values() if len(i)]
    reg_r = [float((p[i] & t[i]).sum() / max(1, t[i].sum())) for i in lang_idx.values() if len(i)]
    return {"ngram": list(ngram), "max_features": maxf, "C": C, "class_weight": cw or "none",
            "precision": round(float(P), 3), "recall": round(float(R), 3), "false_alarm": round(float(FA), 3),
            "f1": round(float(2 * P * R / max(1e-9, P + R)), 3),
            "regional_false_alarm": round(float(np.mean(reg_fa)), 3), "regional_recall": round(float(np.mean(reg_r)), 3)}


grid = [(ng, mf, C, cw)
        for ng in [(2, 4), (1, 4), (2, 5), (1, 5)]
        for mf in [4000, 6000, 8000, 12000]
        for C in [5, 10, 20, 40]
        for cw in [None, "balanced"]]
t0 = time.time()
res = Parallel(n_jobs=-1)(delayed(score)(*a) for a in grid)
print(f"{len(res)} settings in {time.time() - t0:.0f}s")

base = next(r for r in res if r["ngram"] == [2, 4] and r["max_features"] == 4000 and r["C"] == 10 and r["class_weight"] == "none")
# A guard in front of every payment must not cry wolf: only settings that make no more false alarms
# than the current model, overall and in the regional languages, can win; then the best F1.
ok = [r for r in res if r["false_alarm"] <= base["false_alarm"] and r["regional_false_alarm"] <= base["regional_false_alarm"]]
best = sorted(ok, key=lambda r: (-r["f1"], r["max_features"]))
print("current:", base)
for r in best[:8]:
    print(r)
here = os.path.dirname(os.path.abspath(__file__))
json.dump({"current": base, "ranked": best, "all": res}, open(os.path.join(here, "tune_results.json"), "w"), indent=1)
