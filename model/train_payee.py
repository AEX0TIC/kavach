"""Train Kavach's payee model: is the account receiving this payment a mule?

Data: model/upi_sim.py (simulated 90-day ledgers, 7,900 accounts, about 22% mules).
Compares three model families with 5-fold cross-validation, then checks the
chosen one on a second simulated population drawn with a different seed.
Exports gradient-boosted trees to ../web/payee_model.json for kavach.js.

Numbers here measure the model on simulated behaviour only. Real precision and
recall need Paytm or NPCI account data and would be measured in the pilot.
"""
import json, os, sys, time
import numpy as np
sys.stdout.reconfigure(encoding="utf-8")
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.model_selection import StratifiedKFold, cross_val_predict
from sklearn.metrics import roc_auc_score
from upi_sim import population, FEATURES, MULE_CLASSES

t0 = time.time()
X, y, cls = population(seed=11)
X2, y2, cls2 = population(seed=2027)          # second population, never used for training or tuning
print(f"simulated {len(y)} + {len(y2)} accounts in {time.time() - t0:.0f}s, mules {y.mean():.0%}")

def rates(p, yt, th=0.5):
    pr = p >= th; t = yt == 1
    tp, fp, fn, tn = (pr & t).sum(), (pr & ~t).sum(), (~pr & t).sum(), (~pr & ~t).sum()
    return {"precision": round(float(tp / max(1, tp + fp)), 3), "recall": round(float(tp / max(1, tp + fn)), 3),
            "false_alarm": round(float(fp / max(1, fp + tn)), 4), "auc": round(float(roc_auc_score(yt, p)), 4)}

MODELS = {
    "Logistic regression": make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000)),
    "Random forest (200 trees)": RandomForestClassifier(n_estimators=200, min_samples_leaf=3, n_jobs=-1, random_state=0),
    "Gradient-boosted trees (120 x depth 3)": GradientBoostingClassifier(n_estimators=120, max_depth=3, learning_rate=0.1, subsample=0.9, random_state=0),
}
cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=0)
compare = []
for name, m in MODELS.items():
    p = cross_val_predict(m, X, y, cv=cv, method="predict_proba")[:, 1]
    r = rates(p, y); r["model"] = name
    compare.append(r)
    print(f"{name:<40} AUC {r['auc']:.4f}  precision {r['precision']:.3f}  recall {r['recall']:.3f}  false alarms {r['false_alarm']:.4f}")

# Chosen: gradient-boosted trees (best or tied-best, and small enough to run on a phone).
gb = MODELS["Gradient-boosted trees (120 x depth 3)"].fit(X, y)
p2 = gb.predict_proba(X2)[:, 1]
shift = rates(p2, y2)
print(f"second population: {shift}")
by_class = {}
for c in sorted(set(cls2)):
    m = cls2 == c
    by_class[c] = {"n": int(m.sum()), "flagged": round(float((p2[m] >= 0.5).mean()), 3), "mule": c in MULE_CLASSES}
    print(f"   {c:<15} flagged {by_class[c]['flagged']:.3f}  ({'mule' if by_class[c]['mule'] else 'legit'})")
imp = sorted(zip(FEATURES, gb.feature_importances_), key=lambda t: -t[1])

# Export the trees: raw score = init + lr * sum(leaf values); P(mule) = sigmoid(raw).
trees = []
for est in gb.estimators_[:, 0]:
    tr = est.tree_
    trees.append({"f": tr.feature.tolist(), "t": [round(float(v), 5) for v in tr.threshold],
                  "l": tr.children_left.tolist(), "r": tr.children_right.tolist(),
                  "v": [round(float(v), 5) for v in tr.value[:, 0, 0]]})
raw_trees = sum(est.predict(X[:1])[0] for est in gb.estimators_[:, 0]) * gb.learning_rate
init = float(gb.decision_function(X[:1])[0] - raw_trees)
out = {"features": FEATURES, "init": round(init, 6), "lr": gb.learning_rate, "trees": trees,
       "eval": {"n_accounts": int(len(y)), "mule_share": round(float(y.mean()), 3), "compare": compare,
                "second_population": shift, "by_class": by_class,
                "importance": [{"feature": f, "importance": round(float(v), 3)} for f, v in imp]}}
here = os.path.dirname(os.path.abspath(__file__))
path = os.path.join(here, "..", "web", "payee_model.json")
json.dump(out, open(path, "w", encoding="utf-8"), separators=(",", ":"))
print("payee_model.json KB", os.path.getsize(path) // 1024)
np.save(os.path.join(here, "payee_ref.npy"), np.c_[X2[:200], gb.predict_proba(X2[:200])[:, 1]])
