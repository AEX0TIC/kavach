"""Train Kavach's decision model: the model that turns every signal into one risk score.

Stacked on the two other models (stacked generalisation): its inputs are the text
model's P(scam), the payee model's P(mule) and the signals from the QR, the phone
and the user's history. It is a logistic regression with sign constraints: every
warning sign may only raise the risk and trust may only lower it, so a scammer
cannot lower the score by adding a sign, and each weight still explains one reason
on the warning screen.

Data: model/session_sim.py, 40,000 simulated sessions to train, 20,000 drawn with
another seed to test. The text-model inputs are out-of-fold scores (same pipeline as
train.py, whole templates held out); the payee-model inputs are its scores on a
simulated account population it never saw. Writes ../web/decision_model.json.

Numbers here measure the model on simulated sessions only; the pilot would retrain
it on labelled Paytm outcomes (reported frauds, cancelled payments).
"""
import json, os, sys, time
import numpy as np
sys.stdout.reconfigure(encoding="utf-8")
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression, SGDClassifier
from sklearn.model_selection import GroupKFold
from sklearn.metrics import roc_auc_score
from dataset import build
from extra_data import extra_rows, uci_ham_split
from regional_data import regional_rows
from upi_sim import population
from session_sim import sessions, FEATURES, NEGATIVE

here = os.path.dirname(os.path.abspath(__file__))
t0 = time.time()
sigmoid = lambda z: 1 / (1 + np.exp(-z))

# 1. Text-model scores, out of fold (the same pipeline and Platt step as train.py).
rows = build() + extra_rows() + regional_rows()
X = [r[0] for r in rows]; lab = np.array([r[1] for r in rows]); g = [r[2] for r in rows]
yb = (lab != "legit").astype(int)
vec = lambda: TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4), max_features=4000, sublinear_tf=True, lowercase=True)
clf = lambda: SGDClassifier(loss="modified_huber", alpha=1e-4, random_state=0)
raw = np.zeros(len(X))
for tr, te in GroupKFold(n_splits=5).split(X, lab, g):
    v = vec(); c = clf(); c.fit(v.fit_transform([X[i] for i in tr]), yb[tr])
    raw[te] = c.decision_function(v.transform([X[i] for i in te]))
platt = LogisticRegression(C=1e6, max_iter=1000).fit(raw.reshape(-1, 1), yb)
oof = sigmoid(platt.coef_[0, 0] * raw + platt.intercept_[0])
v = vec(); c = clf().fit(v.fit_transform(X), yb)
_, uci_test = uci_ham_split()                 # real everyday SMS, never trained on
uci_p = sigmoid(platt.coef_[0, 0] * c.decision_function(v.transform(uci_test)) + platt.intercept_[0])
msg_pool = {k: oof[lab == k] for k in set(lab)}
msg_pool["legit"] = np.concatenate([oof[lab == "legit"], uci_p])
print(f"text-model scores: {len(X)} out-of-fold + {len(uci_test)} real SMS ({time.time() - t0:.0f}s)")

# 2. Payee-model scores on accounts it never saw (a population drawn with its own seed).
pm = json.load(open(os.path.join(here, "..", "web", "payee_model.json"), encoding="utf-8"))
def payee_risk(f):
    raw = pm["init"]
    for t in pm["trees"]:
        i = 0
        while t["l"][i] != -1: i = t["l"][i] if f[t["f"][i]] <= t["t"][i] else t["r"][i]
        raw += pm["lr"] * t["v"][i]
    return 1 / (1 + np.exp(-raw))
PX, _, pcls = population(seed=4242)
PX[:, 0] = np.minimum(PX[:, 0], 3000)        # the same age cap the app applies
pp = np.array([payee_risk(f) for f in PX])
payee_pool = {c: np.stack([pp[pcls == c], PX[pcls == c, 0], PX[pcls == c, 12], PX[pcls == c, 13]], 1) for c in set(pcls)}
print(f"payee-model scores: {len(pp)} unseen accounts ({time.time() - t0:.0f}s)")

# 3. Sessions.
Xtr, ytr, ktr = sessions(40000, 101, msg_pool, payee_pool)
Xte, yte, kte = sessions(20000, 202, msg_pool, payee_pool)
print(f"sessions: {len(ytr)} train, {len(yte)} test, scams {ytr.mean():.0%}")

# 4. Logistic regression with sign constraints, fitted by projected gradient descent (Adam).
sign = np.array([-1 if k in NEGATIVE else 1 for k in FEATURES], float)
def fit(X, y, l2=1e-4, steps=4000, lr=0.05):
    w = np.zeros(X.shape[1]); b = 0.0; m = np.zeros(X.shape[1] + 1); s = np.zeros_like(m)
    for t in range(1, steps + 1):
        p = sigmoid(X @ w + b); e = p - y
        gr = np.append(X.T @ e / len(y) + l2 * w, e.mean())
        m = .9 * m + .1 * gr; s = .999 * s + .001 * gr * gr
        step = lr * (m / (1 - .9 ** t)) / (np.sqrt(s / (1 - .999 ** t)) + 1e-8)
        w -= step[:-1]; b -= step[-1]
        w = np.where(sign * w < 0, 0.0, w)    # project: warning signs >= 0, trust <= 0
    return w, b
w, b = fit(Xtr, ytr)

# The hand-set weights Kavach used before, for comparison on the same test sessions.
OLD = {"message": 1.0, "payee": 0.8, "youngPayee": 1.1, "reports": 0.55, "qrName": 1.8, "fakeMerchant": 1.2,
       "receiveTrick": 1.6, "unknownHandle": 0.8, "lookalike": 1.5, "p2pCollect": 3.5, "collect": 1.6, "newPayee": 0.8,
       "trustedPayee": -2.0, "amountSpike": 0.9, "onCall": 1.4, "screenShare": 2.2, "nameMismatch": 1.2, "lateNight": 0.4,
       "mandateP2P": 3.0, "mandateReceive": 2.4, "mandateCap": 1.8, "mandateRequest": 1.2}
wo = np.array([OLD[k] for k in FEATURES]); bo = -3.2

def report(name, pr, y, k):
    legit, scam = y == 0, y == 1
    out = {"auc": round(float(roc_auc_score(y, pr)), 4),
           "scams_stopped": round(float((pr[scam] >= .70).mean()), 3), "scams_flagged": round(float((pr[scam] >= .35).mean()), 3),
           "normal_flagged": round(float((pr[legit] >= .35).mean()), 4), "normal_stopped": round(float((pr[legit] >= .70).mean()), 4)}
    print(f"{name:<22} AUC {out['auc']:.4f} | scams stopped {out['scams_stopped']:.1%}, flagged {out['scams_flagged']:.1%}"
          f" | normal payments flagged {out['normal_flagged']:.2%}, stopped {out['normal_stopped']:.2%}")
    return out
p_new = sigmoid(Xte @ w + b); p_old = sigmoid(Xte @ wo + bo)
ev_new = report("learned (shipped)", p_new, yte, kte)
ev_old = report("hand-set (before)", p_old, yte, kte)

# Recall per scam kind and false alarms per normal kind, on the test sessions.
per_kind = {}
for kd in sorted(set(kte)):
    idx = kte == kd; isscam = yte[idx].mean() > .5
    per_kind[kd] = {"scam": bool(isscam), "n": int(idx.sum()),
                    "stopped" if isscam else "flagged": round(float(((p_new[idx] >= (.70 if isscam else .35))).mean()), 3)}
for kd, r in per_kind.items():
    print(f"   {kd:<15} {'scam' if r['scam'] else 'normal':<6} " + (f"stopped {r['stopped']:.1%}" if r["scam"] else f"flagged {r['flagged']:.2%}"))

print("weights:", ", ".join(f"{k} {x:+.2f}" for k, x in zip(FEATURES, w)), f"| base {b:+.2f}")
out = {"model": "logistic regression, sign-constrained, stacked on the text and payee models",
       "features": FEATURES, "w": {k: round(float(x), 3) for k, x in zip(FEATURES, w)}, "b": round(float(b), 3),
       "levels": {"caution": 0.35, "block": 0.70},
       "eval": {"train_sessions": len(ytr), "test_sessions": len(yte), "learned": ev_new, "hand_set": ev_old, "per_kind": per_kind}}
json.dump(out, open(os.path.join(here, "..", "web", "decision_model.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"wrote web/decision_model.json ({time.time() - t0:.0f}s)")
