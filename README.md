# Kavach: stops a UPI scam before you pay

Concept prototype for the **Paytm Build for India AI Hackathon (Bengaluru)**, theme *Cross-Cutting Plays → Trust as a product feature*.
By Preet Parekh. Not a Paytm product.

Kavach runs at the moment a user taps **Pay**. It reads the message that set up the payment (SMS, WhatsApp, call script), combines it with what the app already knows about the payee and the user, and, if the payment looks like a scam, shows a short warning in the user's language with **Cancel** first. It works in **8 Indian languages**: English (and Hinglish), Hindi, Bengali, Tamil, Telugu, Kannada, Marathi and Gujarati.

Take the model away and there is nothing left: the product *is* the scam detection.

---

## Contents

1. [The problem](#the-problem)
2. [How it works](#how-it-works)
3. [Three steps, not a block](#three-steps-not-a-block)
4. [The signals](#the-signals)
5. [False alarms and trusted payees](#false-alarms-and-trusted-payees)
6. [Model quality page](#model-quality-page)
7. [Training data](#training-data)
8. [Model results](#model-results)
9. [Privacy](#privacy)
10. [The app](#the-app)
11. [Run it](#run-it)
12. [Files](#files)
13. [Pilot (45 days)](#pilot-45-days)
14. [Limitations](#limitations)
15. [About me](#about-me)

---

## The problem

Most UPI scams are not hacks. The victim is talked into paying: a "refund" that is really a collect request, a fake KYC deadline, a "digital arrest" call, a task job that asks for a deposit. Bank-side fraud models see the payment only after the user has approved it, and by then the money is gone. The one moment where the app can still help is the second between the scam message and the Pay button.

## How it works

```
 scam message (SMS / WhatsApp / call script)        pay-screen context
              │                                            │
              ▼                                            ▼
 ┌─────────────────────────────┐        ┌─────────────────────────────────┐
 │ 1. Message model            │        │ 2. Signals                      │
 │ char n-gram TF-IDF          │        │ collect request, new payee,     │
 │ + logistic regression       │        │ UPI ID age, scam reports,       │
 │ → P(scam), scam type        │        │ amount spike, on a call,        │
 └──────────────┬──────────────┘        │ screen sharing, name mismatch…  │
                │                       └────────────────┬────────────────┘
                └──────────────┬─────────────────────────┘
                               ▼
              ┌──────────────────────────────────┐
              │ 3. Fusion (log-odds sum)          │
              │ → one risk score 0–1              │
              └────────────────┬─────────────────┘
                               ▼
              ┌──────────────────────────────────┐
              │ 4. Step: Safe / Check first / Stop│
              │ top reasons in 8 languages        │
              └──────────────────────────────────┘
```

| Step | What happens |
|---|---|
| 1. Message model | Multilingual char n-gram (2–4, word-bounded) TF-IDF + logistic regression. One model reads English, Hinglish, Hindi, Bengali, Tamil, Telugu, Kannada, Marathi and Gujarati, because character n-grams don't need a tokenizer per language. Two heads: P(scam), and the scam type (fake KYC, digital arrest, refund/collect trick, prize fee, task job, guaranteed returns, power-cut threat, parcel/customs, sent-by-mistake, fake customer care). |
| 2. Pay-screen signals | Facts the payment app already has: see [the signals](#the-signals). |
| 3. Fusion | Each signal adds or subtracts log-odds; the sum goes through a sigmoid to give one risk score. |
| 4. Explain | The step, plus the top reasons in plain words, in any of the 8 languages, also spoken aloud (the phone's own text-to-speech voice for that language). |

The model is trained in Python (scikit-learn) and exported to `web/model.json`. `web/kavach.js` is an exact JavaScript port of the same TF-IDF and logistic regression, so the score in the browser matches Python to within 0.0002 in every script. Nothing is sent to a server to score a payment.

## Three steps, not a block

A guard that blocks too often gets switched off. Kavach never blocks a payment on its own: it warns in three steps, and the user always has the final say.

| Risk | Step | What the user sees |
|---|---|---|
| below 0.35 | **Safe** | Nothing. The payment goes through as normal. |
| 0.35 – 0.70 | **Check first** | A short card with the reasons and three one-tap buttons: **Yes, pay ₹X**, **This is safe, don't warn me for this payee again**, **Cancel**. |
| 0.70 and above | **Stop** | A full warning with **Cancel** first, **Ask family first** (sends the details on WhatsApp to someone the user trusts and puts the payment on hold), **Report scam**, and **Pay anyway**, which unlocks after a 10-second countdown. |

Every warning ends with the same line: *banks, police and Paytm never ask for your PIN, OTP or screen sharing.* The pause and the "ask family" button exist because most scams rely on panic and a ticking clock; ten seconds and a second opinion break the spell.

The live prototype shows the step ladder next to the phone so a judge can watch the score move between steps as signals change.

## The signals

Weights are in log-odds. A positive weight pushes towards *Stop*; a negative one pulls back towards *Safe*. Base value is −3.2, so a payment with no signals at all scores about 0.04.

| Signal | Weight | Why it matters |
|---|---|---|
| Message model (log-odds of P(scam)) | × 1.0 | What the message is asking for |
| Collect request (money leaves when you approve) | +1.6 | The "refund" trick: you are asked to *approve* a request to *receive* money |
| First payment to this payee | +0.8 | Scams almost always go to a new payee |
| UPI ID created recently | +1.1 | Mule accounts are fresh |
| Community scam reports on the UPI ID | +0.55 × log₂(1 + reports) | Grows slowly so one false report can't block a shop |
| Amount far above the user's usual payment | +0.9 | Scammers push for large one-off amounts |
| User is on a call while paying | +1.4 | Digital arrest and fake customer care run on live calls |
| Screen-sharing app running | +2.2 | Strongest single sign: no real bank needs your screen |
| "Official" name (bank, police, TRAI…) on a personal UPI ID | +1.2 | Real institutions don't take payments to `name1234@upi` |
| Late night | +0.4 | Weak on its own, adds up with others |
| Trusted payee (paid 3+ times, or marked safe by the user) | −2.0 | Your chaiwala, your landlord, your family |

The weights in `web/kavach.js` are hand-set starting values; the pilot would learn them from real outcomes (logistic regression over the same features, with the message score as one input).

## False alarms and trusted payees

False alarms are the real enemy of a scam guard, so the prototype handles them in three ways:

1. **Steps instead of blocks.** A borderline payment gets a one-tap *Check first* card, not a wall.
2. **"This is safe" button.** On a *Check first* card the user can tap *This is safe, don't warn me for this payee again*. The payee is added to a **trusted list** stored on the phone (`localStorage`), and the payment goes through. Next time that payee gets the trusted-payee weight (−2.0) and the label *Marked safe by the user*. The list is shown on the page, each entry can be removed, and the page counts how many false alarms the user has cleared.
3. **Trust never switches checks off.** Marking a payee safe lowers their score; it does not disable Kavach for them. If the same trusted payee later sends a collect request while the user is on a long call with screen sharing on, the score still reaches *Stop* (0.86 in the demo). This matters because scammers sometimes take over a contact's account.

Example from the demo: paying ₹20 to a new tea stall scores 0.21 (*Safe*, no warning at all), even though it is a first payment, because nothing else looks wrong.

## Model quality page

`web/quality.html` shows how good the message model is, on data it never saw during training:

- **Headline numbers**: precision, recall and false-alarm rate on held-out patterns, the false-alarm rate on 4,027 real normal SMS, and official scam quotes caught, each next to the old model's number.
- **Threshold slider**: move the cut-off from 0.05 to 0.95 and watch precision, recall and false alarms change. This is the trade-off a product team would actually tune.
- **Chart**: precision, recall and false alarms across all thresholds, with hover details and a table view.
- **Confusion matrix** at the chosen threshold.
- **Real test sets**: the official quotes one by one with the model's score, and the 4,027 real SMS result.
- **Per-language results** for Tamil, Telugu, Kannada, Marathi and Gujarati.
- **Limitations**, stated on the page.

All numbers come from `web/model.json`, written by `model/train.py`, so the page updates itself when the model is retrained.

## Training data

| Data | Count | Source |
|---|---|---|
| Seed scam and normal templates (English, Hinglish, Hindi, Bengali) | 1,176 messages, 98 patterns | `model/dataset.py`, written from publicly reported Indian scam patterns |
| Scam messages written from official advisories | 28 patterns | `model/extra_data.py`, based on 44 I4C advisories and the RBI BE(A)WARE booklet |
| Money-related normal messages (refunds, bills, OTPs, job replies) | 12 patterns | `model/extra_data.py` |
| Tamil, Telugu, Kannada, Marathi and Gujarati scam and normal messages | 145 patterns (13 scam + 16 normal per language) | `model/regional_data.py`, written from the same scam patterns |
| Real normal SMS | 800 for training | UCI SMS Spam Collection, "ham" only (CC BY 4.0), `model/data/uci_ham.txt` |

UCI "spam" is marketing spam, not scams, so it is not used.

Datasets that were looked at but are not used by the message model: **PaySim** (synthetic mobile-money transactions) and **Elliptic** (Bitcoin transaction graph). They are transaction-level data with no message text; they fit a future mule-account / payee-risk model, not this one.

## Model results

| Test | Old model (seed only) | Current model |
|---|---|---|
| Held-out patterns (GroupKFold, 5 folds): precision | 0.80 | **0.91** |
| Held-out patterns: recall | 0.88 | 0.84 |
| Held-out patterns: false-alarm rate | 27.3% | **5.5%** |
| **4,027 real normal SMS never seen in training: false-alarm rate** | **54.0%** (2,176 messages) | **0.05%** (2 messages) |
| Scam messages quoted word for word in official documents | 3 of 4 | 2 of 4 |

All at the default cut-off of 0.5 on the message score alone, before any pay-screen signals.

- **Held-out patterns** means whole templates are kept out of training (GroupKFold), so the model is tested on scam *wordings* it has never seen, not just new slot values.
- The **real normal SMS** are the 4,027 UCI messages left out of training, so this is the false-alarm rate on real messages from real people. They are English messages from around 2011, not Indian payment messages, so treat it as indicative.
- The **4 official quotes** are the only scam messages quoted word for word in the I4C and RBI documents. They are kept out of training. The current model catches the power-cut SMS and "enter PIN to receive money". It misses two very short job-offer lines ("Your CV has been selected for a job", "Accept this job and earn daily salary") that have no request for money; at the pay screen, the payment signals still apply.
- Recall dropped a little (0.88 → 0.84) in exchange for far fewer false alarms. For a guard that sits in front of every payment, that is the right trade; the quality page shows the other options.
- Settings (C=10, 4,000 features; 6,000 and 8,000 were tried and were no better) were picked on held-out patterns only, never on the real test sets.
- Reproduce the old model's numbers with `python train.py --seed-only`.

### By language (Tamil, Telugu, Kannada, Marathi, Gujarati)

Held-out patterns in each language (whole wordings kept out of training), message score only, cut-off 0.5:

| Language | Scams caught | False alarms |
|---|---|---|
| Tamil | 84.0% | 7.8% |
| Telugu | 84.6% | 4.7% |
| Kannada | 92.3% | 9.9% |
| Marathi | 84.6% | 12.0% |
| Gujarati | 84.6% | 5.7% |

The first version had only 8 normal messages per language and false alarms of 25–43%: the model was learning "this script means scam". Adding 8 more everyday messages per language (chats, salary, recharge, school fees) brought them down to 5–12%. Unseen test messages written in new wording score as expected: a Kannada KYC scam 0.995, a Tamil task-job scam 0.85, a Telugu family message 0.09, a Gujarati chat 0.22. A Marathi digital-arrest message worded very differently scores 0.51: flagged, but only just.

This is still a seed model. Production would train on consented user reports and Paytm's own fraud labels.

## Privacy

- Everything runs on the device. The message text is never uploaded.
- The user chooses to share a message with Kavach (consent under the DPDP Act, 2023).
- The trusted-payee list and false-alarm count stay in the phone's local storage.
- Only a "reported as scam" flag for a UPI ID goes back to the server, to feed the community reports signal.
- "Ask family first" opens WhatsApp with a pre-filled message; nothing is sent until the user presses send.

## The app

`web/index.html` is an installable web app that behaves like the pay flow of a UPI app:

1. **Scan any QR**: the phone camera reads a real UPI QR (`upi://pay?pa=…&pn=…&am=…&tn=…&mc=…`). Without a secure link, *Take a photo of the QR* does the same from a photo.
2. **Pay screen**: payee, UPI ID, merchant or personal ID, amount, the note inside the QR, and an optional box to paste the SMS or WhatsApp that came with it.
3. **Pay**: Kavach scores it on the phone and shows Safe / Check first / Stop in the user's language.

Also on the home screen: **Pay to UPI ID**, **Check a message** (paste any SMS), incoming **payment requests** (collect), and the **trusted payees** list. On Android, an installed Kavach shows up in the share sheet, so a suspicious SMS can be shared straight to it.

What the app reads from the QR itself: the payee name ("SBI KYC Desk" on a personal UPI ID is a red flag), merchant code, amount and note. What a real UPI app would add from its own data: UPI ID age, community scam reports and past payments. In this demo those come from `web/payees.json`; any UPI ID not in it is treated as a new payee with no history, so scanning a real shop's QR goes through without a warning.

Phone signals a web page cannot read (a live call, a screen-sharing app) are set from a hidden **presenter panel**: tap the green "Kavach is on" card five times, or open `/?demo`. The panel also plays ready-made scenes (refund request, digital arrest on a call, fake customer care with screen sharing, KYC trap in Kannada, task job in Tamil, power cut in Bengali, a big first payment, and three safe payments).

No money ever moves: every payment ends on a "Demo: no real money moved" screen.

`web/qr.html` is a sheet of demo QR codes (four scams, two safe) to put on a screen so anyone can scan them with the app. `web/lab.html` shows the same engine with every signal and weight visible.

### Many users at once

There is no server. The model (355 KB) and the app are static files, and every check runs on the user's own phone. Hosted on any static host (GitHub Pages, Netlify, Cloudflare Pages), a whole room can use it at the same time; the host's CDN only serves files. After the first visit the app also works offline.

## Run it

Needs Python 3 only (no build step).

On the laptop:

```bash
cd web
python -m http.server 8000 --bind 127.0.0.1
# http://127.0.0.1:8000             the app (phone frame on a laptop)
# http://127.0.0.1:8000/qr.html     demo QR codes to scan
# http://127.0.0.1:8000/lab.html    how Kavach decides
# http://127.0.0.1:8000/quality.html  model quality
```

On a phone on the same Wi-Fi:

```bash
cd web
python -m http.server 8000 --bind 0.0.0.0
# on the phone: http://<laptop Wi-Fi IP>:8000   (find the IP with ipconfig)
```

Over plain `http://` on Wi-Fi, browsers block the live camera, so use *Take a photo of the QR*. For live scanning and *Add to Home screen*, open the hosted `https://` link instead.

Host it: any static host works with `web` as the publish folder (Netlify, Cloudflare Pages, Vercel). GitHub Pages only publishes a repo's root or `/docs` folder, so it needs the contents of `web/` on a `gh-pages` branch.

Retrain the model:

```bash
pip install scikit-learn numpy
cd model
python train.py              # writes web/model.json, prints held-out and real-test results
python train.py --seed-only  # the old seed-only model, for comparison
```

## Files

```
model/dataset.py        seed dataset (templates + slot filling)
model/extra_data.py     official-advisory scam messages, extra normal messages, UCI split, real test quotes
model/regional_data.py  Tamil, Telugu, Kannada, Marathi and Gujarati scam and normal templates
model/data/             UCI SMS normal messages (CC BY 4.0)
model/train.py          trains both heads, evaluates on held-out patterns and real messages,
                        writes the threshold curve, exports web/model.json
web/index.html          the app: home, scan, pay, message check, warnings, presenter panel
web/app.js, app.css     app logic and styles
web/upi.js              reads UPI QR links and builds the input for the engine
web/kavach.js           on-device engine: exact JS port of the TF-IDF model + signal fusion
web/i18n.js             all text in 8 languages
web/model.json          exported model (vocab, idf, weights) and evaluation numbers
web/payees.json         demo stand-in for payee facts a UPI app already has
web/qr.html             demo QR codes to scan
web/lab.html            every signal and weight, for explaining the model
web/quality.html        model quality: metrics, threshold slider, chart, confusion matrix, per-language results
web/manifest.webmanifest, sw.js, icons/   install to home screen, offline use, share target
web/vendor/             jsQR (Apache 2.0) to read QR codes, qrcode-generator (MIT) to draw them
```

## Pilot (45 days)

- **Who:** Paytm users in one city, on payments to a payee they have never paid before.
- **Main measure:** the share of high-risk payments the user cancels after the warning.
- **Guard-rail:** false alarms on normal payments stay under a set limit, tracked through "This is safe" taps.
- **What it learns:** fusion weights fitted on real outcomes, and new scam wordings from consented reports.
- **Success:** fewer scam losses per 1,000 users than a matched control group, with no drop in payment completion on safe payments.

## Limitations

- The message model is trained mostly on written templates; real scam text will drift and needs regular retraining on reported messages.
- The real-SMS test set is old English SMS, not Indian payment messages.
- The Tamil, Telugu, Kannada, Marathi and Gujarati data is hand-written and small (29 patterns per language). Romanised text (Tanglish, Manglish, Romanised Telugu) is not covered yet; Hinglish is.
- Spoken warnings depend on the phone having a voice for that language; the text is always shown.
- Very short messages with no money request (some job-offer lines) score low on the message alone.
- Signal weights are hand-set until the pilot provides labelled outcomes.
- The app simulates the payment; no money moves. Reading call state and screen sharing needs a native app's permissions, so the demo sets them from the presenter panel.
- UPI ID age, scam reports and past payments come from a small demo file (`web/payees.json`), not from a live payee database.

## About me

I'm **Preet Parekh**, a cybersecurity student based in Bengaluru who works across AI, software and security. I focus on detection engineering and SOC work: understanding how attackers operate and turning that into detections that catch them early. Kavach applies the same thinking to everyday UPI scams. I speak Hindi and Gujarati which is why the warnings started there; Kavach now covers 8 languages.

- Blog and portfolio: [aex0tic.github.io](https://aex0tic.github.io)
- GitHub: [@AEX0TIC](https://github.com/AEX0TIC)
- LinkedIn: [pparekh2004](https://www.linkedin.com/in/pparekh2004)
