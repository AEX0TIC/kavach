"""Which message model? Compare model families on the same held-out test.

Same data and same test as train.py: whole templates are held out (GroupKFold),
so every score is on phrasings the model never saw, plus the 4,027 real UCI
SMS messages that are never trained on. Results go into web/model.json
("compare") via train.py and are shown on the Model quality page.

  python compare_models.py
"""
import json, os, sys, time, warnings
import numpy as np
warnings.filterwarnings("ignore")
sys.stdout.reconfigure(encoding="utf-8")
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression, SGDClassifier
from sklearn.svm import LinearSVC
from sklearn.calibration import CalibratedClassifierCV
from sklearn.naive_bayes import ComplementNB
from sklearn.ensemble import RandomForestClassifier
from sklearn.neural_network import MLPClassifier
from sklearn.model_selection import GroupKFold
from dataset import build
from extra_data import extra_rows, uci_ham_split
from regional_data import regional_rows

rows = build() + extra_rows() + regional_rows()
X = [r[0] for r in rows]; y = np.array([r[1] != "legit" for r in rows]).astype(int); g = [r[2] for r in rows]
_, uci = uci_ham_split()

MODELS = {
    "Logistic regression (previous)": lambda: LogisticRegression(C=10, max_iter=3000),
    "Linear SVM": lambda: CalibratedClassifierCV(LinearSVC(C=1.0), cv=3),
    "Naive Bayes (complement)": lambda: ComplementNB(alpha=0.3),
    # Scored exactly as train.py uses it: decision scores calibrated with Platt scaling.
    "SGD, modified Huber, calibrated (current)": lambda: SGDClassifier(loss="modified_huber", alpha=1e-4, random_state=0),
    "Random forest (300 trees)": lambda: RandomForestClassifier(n_estimators=300, n_jobs=-1, random_state=0),
    "Neural network (1 hidden layer, 64)": lambda: MLPClassifier(hidden_layer_sizes=(64,), max_iter=300, random_state=0),
}
vec = lambda: TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4), max_features=4000, sublinear_tf=True)
out = []
for name, mk in MODELS.items():
    t0 = time.time(); oof = np.zeros(len(X)); uci_s = []
    calibrate = "calibrated" in name
    score = (lambda m, M: m.decision_function(M)) if calibrate else (lambda m, M: m.predict_proba(M)[:, 1])
    for tr, te in GroupKFold(n_splits=5).split(X, y, g):
        v = vec(); m = mk().fit(v.fit_transform([X[i] for i in tr]), y[tr])
        oof[te] = score(m, v.transform([X[i] for i in te]))
        uci_s.append(score(m, v.transform(uci)))
    if calibrate:   # Platt scaling on the out-of-fold scores, as in train.py
        pl = LogisticRegression(C=1e6, max_iter=1000).fit(oof.reshape(-1, 1), y)
        A, B = pl.coef_[0, 0], pl.intercept_[0]
        oof = 1 / (1 + np.exp(-(A * oof + B))); uci_s = [1 / (1 + np.exp(-(A * u + B))) for u in uci_s]
    uci_fa = [float((u > 0.5).mean()) for u in uci_s]
    p = oof > 0.5; t = y == 1
    tp, fp, fn, tn = (p & t).sum(), (p & ~t).sum(), (~p & t).sum(), (~p & ~t).sum()
    r = {"model": name, "precision": round(float(tp / max(1, tp + fp)), 3), "recall": round(float(tp / max(1, tp + fn)), 3),
         "false_alarm": round(float(fp / max(1, fp + tn)), 3), "uci_false_alarm": round(float(np.mean(uci_fa)), 4),
         "f1": round(float(2 * tp / max(1, 2 * tp + fp + fn)), 3), "seconds": round(time.time() - t0, 1)}
    out.append(r)
    print(f"{name:<38} P {r['precision']:.3f}  R {r['recall']:.3f}  F1 {r['f1']:.3f}  FA {r['false_alarm']:.3f}  UCI FA {r['uci_false_alarm']:.4f}  ({r['seconds']}s)")
here = os.path.dirname(os.path.abspath(__file__))
json.dump(out, open(os.path.join(here, "compare_results.json"), "w"), indent=1)
