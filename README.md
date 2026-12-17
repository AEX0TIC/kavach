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

## Model results (seed data)

- 1,176 messages from 98 hand-written scam and normal templates (`model/dataset.py`), based on publicly reported Indian scam patterns.
- Scored on **whole templates held out of training** (GroupKFold, 5 folds), so on phrasings the model never saw: **precision 0.80, recall 0.88** for the scam head.
- The fusion weights in `web/kavach.js` are hand-set starting values; the pilot learns them from real outcomes.

This is a seed model. Production would train on consented user reports and Paytm's own fraud labels.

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
model/train.py     trains both heads, evaluates on held-out templates, exports web/model.json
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
