# Kavach: stops a UPI scam before you pay

Concept prototype for the **Paytm Build for India AI Hackathon (Bengaluru)**, theme *Cross-Cutting Plays → Trust as a product feature*.
By Preet Parekh. Not a Paytm product.

Kavach runs at the moment a user taps **Pay**. It reads the message that set up the payment (SMS, WhatsApp, call script), combines it with what the app already knows about the payee and the user, and, if the payment looks like a scam, shows a short warning in the user's language with **Cancel** first.

## What the AI does

| Step | What happens |
|---|---|
| 1. Message model | Multilingual char n-gram TF-IDF + logistic regression. One model reads English, Hinglish, Hindi and Bengali. Two heads: P(scam), and the scam playbook (fake KYC, digital arrest, refund/collect trick, prize fee, task job, guaranteed returns, power-cut threat, parcel/customs, sent-by-mistake, fake customer care). |
| 2. Pay-screen signals | Collect request, first payment to payee, UPI ID age, community scam reports, amount vs the user's usual payment, live call while paying, screen-sharing app running, "official" name on a personal UPI ID. |
| 3. Fusion | Weighted sum in log-odds space → one risk score → Safe / Check first / Stop. |
| 4. Explain | The top reasons, in English, हिन्दी or বাংলা, also spoken aloud. "Stop" adds a 10-second pause before *Pay anyway*. |

Take the model away and there is nothing left: the product *is* the scam detection.

Everything runs on the device. The message text is never uploaded (DPDP consent). Only a "reported as scam" flag for a UPI ID goes back to the server.

## Training data

| Data | Count | Source |
|---|---|---|
| Seed scam and normal templates (English, Hinglish, Hindi, Bengali) | 1,176 messages, 98 patterns | `model/dataset.py`, written from publicly reported Indian scam patterns |
| Scam messages written from official advisories | 28 patterns | `model/extra_data.py`, based on 44 I4C advisories and the RBI BE(A)WARE booklet |
| Money-related normal messages (refunds, bills, OTPs, job replies) | 12 patterns | `model/extra_data.py` |
| Real normal SMS | 800 for training | UCI SMS Spam Collection, "ham" only (CC BY 4.0), `model/data/uci_ham.txt` |

UCI "spam" is marketing spam, not scams, so it is not used.

## Model results

| Test | Old model (seed only) | Current model |
|---|---|---|
| Held-out patterns (GroupKFold, 5 folds): precision | 0.80 | **0.91** |
| Held-out patterns: recall | 0.88 | 0.82 |
| Held-out patterns: false-alarm rate | 27.3% | **4.7%** |
| **4,027 real normal SMS never seen in training: false-alarm rate** | **54.0%** | **0.0%** |
| Scam messages quoted word for word in official documents | 3 of 4 | 2 of 4 |

- The real normal SMS are the 4,027 UCI messages left out of training, so this is the false-alarm rate on real messages from real people. They are English messages from around 2011, not Indian payment messages, so treat it as indicative.
- The 4 official quotes are the only scam messages quoted word for word in the I4C and RBI documents. They are kept out of training. The current model catches the power-cut SMS and "enter PIN to receive money". It misses two very short job-offer lines ("Your CV has been selected for a job", "Accept this job and earn daily salary") that have no request for money; at the pay screen, the payment signals still apply.
- Settings (C=10, 4,000 features) were picked on held-out patterns only, never on the real test sets.
- Reproduce the old model's numbers with `python train.py --seed-only`.
- The fusion weights in `web/kavach.js` are hand-set starting values; the pilot learns them from real outcomes.

This is still a seed model. Production would train on consented user reports and Paytm's own fraud labels.

## Run it

```bash
cd web
python3 -m http.server 8000
# open http://localhost:8000
```

Retrain the model:

```bash
pip install scikit-learn numpy
cd model && python3 train.py   # writes web/model.json and prints held-out precision/recall
```

## Files

```
model/dataset.py   seed dataset (templates + slot filling)
model/extra_data.py  official-advisory scam messages, extra normal messages, UCI split, real test quotes
model/data/        UCI SMS normal messages (CC BY 4.0)
model/train.py     trains both heads, evaluates on held-out templates and real messages, exports web/model.json
web/kavach.js      on-device engine: exact JS port of the TF-IDF model + signal fusion
web/model.json     exported model (vocab, idf, weights)
web/index.html     prototype: scenario picker, phone pay screen, "what the AI sees" panel
```

## Pilot (45 days)

Who: Paytm users in one city making a first payment to a new payee.
Measure: the share of high-risk payments the user cancels after the warning, while keeping false alarms on normal payments under a set limit.

## About me

I'm **Preet Parekh**, a cybersecurity student based in Bengaluru who works across AI, software and security. I focus on detection engineering and SOC work: understanding how attackers operate and turning that into detections that catch them early. Kavach applies the same thinking to everyday UPI scams. I speak Hindi and Bengali, which is why the warnings work in both.

- Blog and portfolio: [aex0tic.github.io](https://aex0tic.github.io)
- GitHub: [@AEX0TIC](https://github.com/AEX0TIC)
- LinkedIn: [pparekh2004](https://www.linkedin.com/in/pparekh2004)
