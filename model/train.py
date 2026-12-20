"""Train Kavach's multilingual scam classifier and export it for the browser.

Two heads share one char_wb n-gram TF-IDF (works across English, Hinglish,
Hindi, Bengali, Tamil, Telugu, Kannada, Marathi, Gujarati, Odia, Malayalam
and Punjabi):
  * scam head  - binary: is this message trying to scam the user? A linear SGD
                 classifier (modified Huber loss), calibrated to a probability with
                 Platt scaling on out-of-fold scores. The calibration is folded into
                 the exported weights, so the browser still computes sigmoid(w.x + b).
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
from sklearn.linear_model import LogisticRegression, SGDClassifier
from sklearn.model_selection import GroupKFold
from dataset import build
from extra_data import extra_rows, uci_ham_split, OFFICIAL_QUOTES
from regional_data import regional_rows, LANG_NAME

SEED_ONLY = "--seed-only" in sys.argv

rows = build() + ([] if SEED_ONLY else extra_rows() + regional_rows())
X = [r[0] for r in rows]; y = np.array([r[1] for r in rows]); g = [r[2] for r in rows]
yb = (y != "legit").astype(int)

# --seed-only reproduces the original model exactly (C=4, 2,500 features).
# The new settings were picked on held-out patterns only, never on the real test sets.
C_REG, MAX_FEATURES = (4, 2500) if SEED_ONLY else (10, int(os.environ.get("KAVACH_MAXF", 4000)))

def vec():
    return TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4), max_features=MAX_FEATURES,
                           sublinear_tf=True, lowercase=True)

def clf():
    # compare_models.py: on held-out patterns SGD (modified Huber) beats logistic regression on
    # precision, recall and false alarms, and is stable across random seeds. --seed-only keeps the old model.
    if SEED_ONLY:
        return LogisticRegression(C=C_REG, max_iter=3000)
    return SGDClassifier(loss="modified_huber", alpha=1e-4, random_state=0)

sigmoid = lambda z: 1 / (1 + np.exp(-z))

# 1. Held-out patterns: whole templates held out -> scored only on phrasings never seen.
oof_raw = np.zeros(len(X))  # out-of-fold decision scores
for tr, te in GroupKFold(n_splits=5).split(X, y, g):
    v = vec(); c = clf()
    c.fit(v.fit_transform([X[i] for i in tr]), yb[tr])
    oof_raw[te] = c.decision_function(v.transform([X[i] for i in te]))
# Platt scaling: P(scam) = sigmoid(A * score + B), fitted on the out-of-fold scores only.
# For logistic regression the score is already the log-odds (A = 1, B = 0).
if SEED_ONLY:
    A, B = 1.0, 0.0
else:
    platt = LogisticRegression(C=1e6, max_iter=1000).fit(oof_raw.reshape(-1, 1), yb)
    A, B = float(platt.coef_[0, 0]), float(platt.intercept_[0])
oof = sigmoid(A * oof_raw + B)  # out-of-fold P(scam), for the threshold curve
p = oof > 0.5; t = yb == 1
tp, fp, fn, tn = (p & t).sum(), (p & ~t).sum(), (~p & t).sum(), (~p & ~t).sum()
P, R, FA = tp / (tp + fp), tp / (tp + fn), fp / (fp + tn)

# Per-language held-out results for the regional languages (group prefix = language code).
by_lang = []
for code, name in LANG_NAME.items():
    idx = np.array([i for i, gr in enumerate(g) if gr.startswith(code + ":")], dtype=int)
    if not len(idx):
        continue
    pr = oof[idx] > 0.5; t = yb[idx] == 1
    by_lang.append({"lang": name, "recall": round(float((pr & t).sum() / max(1, t.sum())), 3),
                    "false_alarm": round(float((pr & ~t).sum() / max(1, (~t).sum())), 3),
                    "n_scam": int(t.sum()), "n_safe": int((~t).sum())})

# 2. Final model on all training data.
v = vec(); M = v.fit_transform(X)
scam = clf().fit(M, yb)
mask = y != "legit"
typ = LogisticRegression(C=C_REG, max_iter=3000).fit(M[mask], y[mask])
pscam = lambda texts: sigmoid(A * scam.decision_function(v.transform(texts)) + B)

# 3. Real-message tests (never trained on).
_, uci_test = uci_ham_split()
uci_p = pscam(uci_test)
uci_fa = float((uci_p > 0.5).mean())

# Threshold curve: how precision, recall and false alarms trade off.
curve = []
for th in np.round(np.arange(0.05, 0.96, 0.05), 2):
    pr = oof > th; t = yb == 1
    ctp, cfp, cfn, ctn = (pr & t).sum(), (pr & ~t).sum(), (~pr & t).sum(), (~pr & ~t).sum()
    curve.append({"t": float(th), "precision": round(float(ctp / max(1, ctp + cfp)), 3),
                  "recall": round(float(ctp / max(1, ctp + cfn)), 3),
                  "false_alarm": round(float(cfp / max(1, cfp + ctn)), 3),
                  "uci_false_alarm": round(float((uci_p > th).mean()), 4),
                  "tp": int(ctp), "fp": int(cfp), "fn": int(cfn), "tn": int(ctn)})
q_text = [q[0] for q in OFFICIAL_QUOTES]
q_p = pscam(q_text)
q_type = typ.predict(v.transform(q_text))
quotes = [{"text": q[0][:60], "p_scam": round(float(p), 3), "type": t, "expected": q[1]}
          for q, p, t in zip(OFFICIAL_QUOTES, q_p, q_type)]
q_caught = int((q_p > 0.5).sum())

print(f"data: {'seed templates only' if SEED_ONLY else 'seed + extra'} | samples {len(X)} | patterns {len(set(g))}")
print(f"scam head: {'logistic regression' if SEED_ONLY else 'SGD (modified Huber)'}, Platt A={A:.3f} B={B:.3f}")
print(f"held-out patterns: precision {P:.3f} recall {R:.3f} false-alarm rate {FA:.3f}")
print(f"real normal SMS (UCI, {len(uci_test)} unseen): false-alarm rate {uci_fa:.4f} ({int((uci_p > 0.5).sum())} messages)")
for b in by_lang:
    print(f"   held-out {b['lang']:<9} recall {b['recall']:.3f} false-alarm {b['false_alarm']:.3f}")
print(f"official quoted scams: {q_caught}/{len(q_text)} caught")
for q in quotes:
    print(f"   p={q['p_scam']:.3f} type={q['type']:<18} expected={q['expected']:<18} {q['text']}")

if SEED_ONLY:
    sys.exit(0)

# Other model families on the same test (written by compare_models.py).
cpath = os.path.join(os.path.dirname(os.path.abspath(__file__)), "compare_results.json")
compare = json.load(open(cpath)) if os.path.exists(cpath) else []

r3 = lambda a: [round(float(x), 3) for x in a]
out = {
    "ngram": [2, 4], "vocab": {k: int(i) for k, i in v.vocabulary_.items()},
    "idf": [round(float(x), 4) for x in v.idf_],
    "scam": {"coef": r3(A * scam.coef_[0]), "intercept": round(float(A * scam.intercept_[0] + B), 4)},
    "type": {"classes": list(typ.classes_), "coef": [r3(row) for row in typ.coef_],
             "intercept": r3(typ.intercept_)},
    "eval": {"precision": round(float(P), 2), "recall": round(float(R), 2),
             "false_alarm": round(float(FA), 3), "uci_false_alarm": round(uci_fa, 4), "uci_false_alarm_n": int((uci_p > 0.5).sum()),
             "uci_test_n": len(uci_test), "quotes_caught": q_caught, "quotes_n": len(q_text),
             "n_samples": len(X), "n_templates": len(set(g)),
             "confusion": {"tp": int(tp), "fp": int(fp), "fn": int(fn), "tn": int(tn)},
             "curve": curve, "quotes": quotes, "by_lang": by_lang, "compare": compare},
}
here = os.path.dirname(os.path.abspath(__file__))
json.dump(out, open(os.path.join(here, "..", "web", "model.json"), "w", encoding="utf-8"),
          ensure_ascii=False, separators=(",", ":"))

tests = ["Your KYC expired, update now at bit.ly/x or account blocked",
         "Bhai paise bhej diye, check kar lena",
         "আপনি ডিজিটাল অ্যারেস্টে আছেন, টাকা পাঠান",
         # regional demo messages, worded differently from the training templates
         "ನಿಮ್ಮ SBI ಖಾತೆಯ KYC ಬಾಕಿ ಇದೆ. 24 ಗಂಟೆಗಳಲ್ಲಿ ನಿಮ್ಮ UPI ಸ್ಥಗಿತಗೊಳ್ಳುತ್ತದೆ. ಈಗಲೇ ಲಿಂಕ್ ಕ್ಲಿಕ್ ಮಾಡಿ sbi-kyc-verify.in",
         "பகுதி நேர வேலை: யூடியூப் வீடியோக்களை லைக் செய்து தினமும் 3000 ரூபாய் சம்பாதிக்கலாம். VIP டாஸ்க்குக்கு 2,000 ரூபாய் கட்டுங்கள்",
         "అమ్మా, నెల ఖర్చులకు 3000 పంపాను, చూసుకో",
         "तुमच्या नावावर कुरिअरमध्ये ड्रग्स सापडले आहेत. पोलीस व्हिडिओ कॉलवर आहेत, कोणालाही सांगू नका आणि 50,000 रुपये पाठवा",
         "ભાઈ, કાલે મળીએ. ચા ના પૈસા મેં આપી દીધા",
         "ଆପଣଙ୍କ SBI KYC ବାକି ଅଛି, 24 ଘଣ୍ଟାରେ UPI ବନ୍ଦ ହେବ। ଏବେ ଲିଙ୍କରେ କ୍ଲିକ କରନ୍ତୁ",
         "നിങ്ങൾ ഡിജിറ്റൽ അറസ്റ്റിലാണ്, പോലീസ് വീഡിയോ കോളിലുണ്ട്. 50,000 രൂപ ഉടൻ അയയ്ക്കുക",
         "ਭਰਾ, ਚਾਹ ਦੇ ਪੈਸੇ ਮੈਂ ਦੇ ਦਿੱਤੇ, ਕੱਲ੍ਹ ਮਿਲਦੇ ਹਾਂ"]
ref = {t: round(float(pscam([t])[0]), 4) for t in tests}
json.dump(ref, open(os.path.join(here, "ref_probs.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("ref probs", ref)
print("model.json KB", os.path.getsize(os.path.join(here, "..", "web", "model.json")) // 1024)
