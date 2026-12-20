<div align="center">

<img src="docs/banner.svg" alt="Kavach: stops a UPI scam in the second before you pay" width="100%">

<br><br>

![Languages](https://img.shields.io/badge/languages-12-1a2fb8?style=flat-square)
![On-device](https://img.shields.io/badge/runs-on%20the%20phone-0f7b55?style=flat-square)
![Message model](https://img.shields.io/badge/message%20model-359%20KB-1450c8?style=flat-square)
![Payee model](https://img.shields.io/badge/payee%20model-40%20KB-1450c8?style=flat-square)
![No build step](https://img.shields.io/badge/build%20step-none-5d6679?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-5d6679?style=flat-square)

**[Open it live](https://kavach-mu-olive.vercel.app/)** · **[Run it](#run-it)** · **[How it works](#how-it-works)** · **[Results](#model-results)** · **[Tests](#tests)** · **[About me](#about-me)**

</div>

---

Concept prototype for the **Paytm Build for India AI Hackathon (Bengaluru)**, theme *Cross-Cutting Plays → Trust as a product feature*. By Preet Parekh. Not a Paytm product.

Kavach runs at the moment a user taps **Pay**. It reads the message that set up the payment (SMS, WhatsApp, call script), combines it with what the app already knows about the payee and the user, and, if the payment looks like a scam, shows a short warning in the user's language with **Cancel** first. Before that, it checks **who** is being paid (does the account behave like a mule account?) and **the QR itself** (does the name on the QR match the bank account?). It works in the **12 languages Paytm offers**: English, Hindi, Hinglish, Bengali, Odia, Marathi, Malayalam, Kannada, Tamil, Telugu, Gujarati and Punjabi.

> Take the model away and there is nothing left: the product *is* the scam detection.

## Try it on your phone

<table>
  <tr>
    <td width="170"><img src="docs/open-on-phone.svg" alt="QR code for https://kavach-mu-olive.vercel.app/" width="160"></td>
    <td>
      <b>Scan with your phone camera</b>, or open <a href="https://kavach-mu-olive.vercel.app/">kavach-mu-olive.vercel.app</a>.<br><br>
      It runs fully in the browser over https, so the camera scanner works. Add it to the home screen to use it like an app, offline too.<br><br>
      To try the scanner, open the <a href="https://kavach-mu-olive.vercel.app/qr.html">test QR codes</a> on a laptop and scan them from the phone.
      No real money moves.
    </td>
  </tr>
</table>

## See it

<table>
  <tr>
    <td align="center" width="25%"><img src="docs/screens/home.png" alt="Home screen" width="200"></td>
    <td align="center" width="25%"><img src="docs/screens/payee-warning.png" alt="Warning on a risky payee" width="200"></td>
    <td align="center" width="25%"><img src="docs/screens/stop.png" alt="Stop warning after Pay" width="200"></td>
    <td align="center" width="25%"><img src="docs/screens/stop-hindi.png" alt="The same warning in Hindi" width="200"></td>
  </tr>
  <tr>
    <td align="center"><b>Pay anyone</b><br><sub>Scan, upload a QR or type a UPI ID</sub></td>
    <td align="center"><b>Checks the payee first</b><br><sub>Mule-account signs before the amount</sub></td>
    <td align="center"><b>Stop, with reasons</b><br><sub>Cancel first, Pay anyway waits 10 s</sub></td>
    <td align="center"><b>In the user's language</b><br><sub>All 12, and read aloud</sub></td>
  </tr>
</table>

<p align="center"><img src="docs/results.svg" alt="Message model: precision 0.92, recall 0.89, false alarms 4.8%, real SMS false alarms 0.05%" width="100%"></p>

<details>
<summary><b>Contents</b></summary>

1. [The problem](#the-problem)
2. [How it works](#how-it-works)
3. [The decision model](#the-decision-model)
4. [Three steps, not a block](#three-steps-not-a-block)
5. [The signals](#the-signals)
6. [Checking the QR](#checking-the-qr)
7. [NPCI rules](#npci-rules)
8. [UPI AutoPay](#upi-autopay)
9. [Payee model: mule accounts](#payee-model-mule-accounts)
10. [Demo UPI directory](#demo-upi-directory)
11. [False alarms and trusted payees](#false-alarms-and-trusted-payees)
12. [Model quality page](#model-quality-page)
13. [Training data](#training-data)
14. [Model results](#model-results)
15. [Why a calibrated linear model](#why-a-calibrated-linear-model)
16. [Privacy](#privacy)
17. [The app](#the-app)
18. [Run it](#run-it)
19. [Tests](#tests)
20. [Files](#files)
21. [Pilot (45 days)](#pilot-45-days)
22. [Limitations](#limitations)
23. [About me](#about-me)

</details>

## The problem

Most UPI scams are not hacks. The victim is talked into paying: a "refund" that is really a collect request, a fake KYC deadline, a "digital arrest" call, a task job that asks for a deposit. Bank-side fraud models see the payment only after the user has approved it, and by then the money is gone. The one moment where the app can still help is the second between the scam message and the Pay button.

<div align="center">

| UPI fraud cases, FY 2024-25 | Money lost in them |
|:---:|:---:|
| **12.64 lakh** | **₹981 crore** |

<sub>Finance Ministry reply in the Lok Sabha, 15 Dec 2025</sub>

</div>

## How it works

```mermaid
flowchart LR
    Q["UPI QR or UPI ID"] --> A
    P["Payee account"] --> B
    M["Message + pay screen"] --> C
    A["1 · QR checks<br/>valid UPI QR, QR name vs bank name,<br/>shop code, look-alike letters"] --> F
    B["2 · Payee model<br/>gradient-boosted trees<br/>14 account features → P(mule)"] --> F
    C["3 · Message model<br/>char n-gram TF-IDF + calibrated SGD<br/>→ P(scam) and scam type<br/>+ call, screen share, amount, collect"] --> F
    F["4 · Decision model<br/>trained logistic regression,<br/>stacked on 2 and 3 → one risk score"] --> S
    S["5 · Safe / Check first / Stop<br/>top reasons in 12 languages, spoken"]

    classDef input fill:#f4f5f8,stroke:#c9ced8,color:#101828
    classDef model fill:#e8f0fe,stroke:#1450c8,color:#0b3a9c
    classDef out fill:#1a2fb8,stroke:#0b2a7a,color:#ffffff
    class Q,P,M input
    class A,B,C,F model
    class S out
```

| Step | What happens |
|---|---|
| 1. QR checks | Rejects anything that is not a real UPI payment QR, then compares the name printed in the QR with the bank-verified name and looks for the tricks below: see [checking the QR](#checking-the-qr). |
| 2. Payee model | Scores the account being paid from how money moves through it: see [payee model](#payee-model-mule-accounts). |
| 3. Message model | Multilingual char n-gram (2–4, word-bounded) TF-IDF + a linear classifier (SGD, modified Huber loss, calibrated to a probability). One model reads English, Hinglish, Hindi, Bengali, Odia, Marathi, Malayalam, Kannada, Tamil, Telugu, Gujarati and Punjabi, because character n-grams don't need a tokenizer per language. Two heads: P(scam), and the scam type (fake KYC, digital arrest, refund/collect trick, prize fee, task job, guaranteed returns, power-cut threat, parcel/customs, sent-by-mistake, fake customer care). |
| | Plus facts the payment app already has: see [the signals](#the-signals). |
| 4. Decision model | A third model, trained on simulated payment sessions, weighs the two models' outputs and every signal into one risk score: see [the decision model](#the-decision-model). |
| 5. Explain | The step, plus the top reasons in plain words, in any of the 12 languages, also spoken aloud (the phone's own text-to-speech voice for that language). |

All three models are trained in Python (scikit-learn and NumPy) and exported as JSON (`web/model.json`, `web/payee_model.json`, `web/decision_model.json`). `web/kavach.js` is an exact JavaScript port of the TF-IDF, the linear models and the tree ensemble, so the score in the browser matches Python to within 0.0001. Nothing is sent to a server to score a payment.

## The decision model

Kavach's verdict comes from a trained model, not from hand-set rules. The rules only measure signals (is the QR name the bank name, is a call on, is this a collect request from a person); the **decision model** learns how much each one counts, together with the text model's P(scam) and the payee model's P(mule). Without the models Kavach gives no verdict at all: the engine refuses to score, and there is no hand-set fallback.

- **What it is:** a logistic regression stacked on the text and payee models (stacked generalisation), with sign constraints: a warning sign can only raise the risk and trust can only lower it, so a scammer cannot lower the score by adding a sign. Each reason on the warning screen is one learned weight times one measured signal, so every verdict can be explained.
- **What it learned from:** 40,000 simulated payment sessions (`model/session_sim.py`), tested on 20,000 more drawn with another seed. Scam sessions follow 13 published playbooks (KYC, digital arrest, refund, fake care, task job, investment, swapped sticker, power cut, AutoPay tricks, fees, quiet mule, account takeover) and show only some of their signs; a quarter leave no message and use an account not yet known, as call-only scams on fresh accounts do. Normal sessions include payments that look risky: paying an electrician during a call, a first rent payment, family helping over screen sharing.
- **Real model outputs as inputs:** the text-model input is its out-of-fold score on real and template messages (whole templates held out), and the payee-model input is its score on simulated accounts it never saw. So the decision model learns how far to trust each model as it really behaves.

| On 20,000 unseen sessions | Learned decision model | Old hand-set weights |
|---|---|---|
| AUC | **0.978** | 0.969 |
| Scams stopped (Stop) | **83.8%** | 73.3% |
| Scams flagged (Check first or Stop) | **91.0%** | 88.1% |
| Normal payments flagged | **3.5%** | 4.9% |
| Normal payments stopped | 0.96% | 0.89% |

It is hardest on scams with few signs: quiet mule accounts (59% stopped), task jobs (65%) and investment scams (66%), where the money goes to a careful account and no call or QR trick is involved. Retraining (`python model/train_decision.py`) gives the same file byte for byte. These numbers are on simulated sessions; the pilot retrains the model on labelled Paytm outcomes.

## Three steps, not a block

A guard that blocks too often gets switched off. Kavach never blocks a payment on its own: it warns in three steps, and the user always has the final say.

<p align="center"><img src="docs/risk-steps.svg" alt="Risk below 0.35 is Safe, 0.35 to 0.70 is Check first, 0.70 and above is Stop" width="100%"></p>

| Risk | Step | What the user sees |
|---|---|---|
| below 0.35 | **Safe** | Nothing. The payment goes through as normal. |
| 0.35 – 0.70 | **Check first** | A short card with the reasons and three one-tap buttons: **Yes, pay ₹X**, **This is safe, don't warn me for this payee again**, **Cancel**. |
| 0.70 and above | **Stop** | A full warning with **Cancel** first, **Ask family first** (sends the details on WhatsApp to someone the user trusts and puts the payment on hold), **Report scam**, and **Pay anyway**, which unlocks after a 10-second countdown. |

Every warning ends with the same line: *banks, police and Paytm never ask for your PIN, OTP or screen sharing.* The pause and the "ask family" button exist because most scams rely on panic and a ticking clock; ten seconds and a second opinion break the spell.

Before the amount is even entered, the payee screen already shows a warning if the account or the QR looks wrong, with **Exit** first. On a high-risk payee, *Continue anyway* unlocks after 5 seconds.

The *How Kavach decides* page shows the step ladder next to the phone so a judge can watch the score move between steps as signals change.

## The signals

Weights are learned by the [decision model](#the-decision-model) and are in log-odds. A positive weight pushes towards *Stop*; a negative one pulls back towards *Safe*. The learned base value is −2.67, so a payment with no signals at all scores about 0.07.

| Signal | Learned weight | Why it matters |
|---|---|---|
| Message model (log-odds of P(scam), clipped to −3…4) | × 0.92 | What the message is asking for |
| Payee model (log-odds of P(mule), clipped to −1…4) | × 1.66 | How money moves through the account. Replaces the UPI-ID-age and reports rows below when available |
| AutoPay set up by a person | +3.39 | AutoPay is for registered merchants; a person asking you to approve one is a scam |
| QR name differs from the bank-verified name | +3.23 | Swapped stickers and fake "official" QRs |
| Collect request from a person | +2.99 | NPCI stopped person-to-person collect requests on 1 Oct 2025, so one from a person cannot be genuine |
| "Official" name (bank, police, TRAI…) on a personal UPI ID | +2.98 | Real institutions don't take payments to `name1234@upi` |
| Shop QR (merchant code) on a personal account | +2.78 | A pasted-over shop sticker |
| QR or note says you will *receive* money | +2.76 | Paying a QR always sends money out |
| Screen-sharing app running | +2.71 | No real bank needs your screen |
| Look-alike letters (Cyrillic or Greek) in the UPI ID or name | +2.62 | `рaytm` with a Cyrillic р looks like `paytm` |
| AutoPay with *receive*, *refund* or *cashback* wording | +1.95 | Replaces the QR row above on a mandate: approving lets them take money again and again |
| Community scam reports on the UPI ID | +1.91 × log₂(1 + reports) | Used when the payee model has no score for the account |
| AutoPay cap ten times or more what the note or message said (and ₹2,000 or more) | +1.54 | "Approve ₹1 to verify" on a mandate that can take ₹15,000 |
| AutoPay that reached the user as a link or request | +1.04 | Real ones start in the company's own app or website |
| Late night | +0.93 | Adds up with others |
| User is on a call while paying | +0.82 | Digital arrest and fake care run on live calls, but so do many normal payments |
| Amount far above the user's usual payment | +0.75 per step (log₂ of ratio/3 + 1) | Scammers push for large one-off amounts |
| First payment to this payee | +0.58 | Scams almost always go to a new payee |
| Collect request from a verified merchant | +0.32 | Bills come this way too, so on its own it means little |
| UPI ID created recently (no payee score) | 0 | Learned to add nothing beyond reports and the other signs; kept so real data can give it weight |
| Unknown UPI handle (not a known bank or app) | 0 | The same |
| Trusted payee (paid 3+ times, or marked safe by the user) | −0.63 | Your chaiwala, your landlord, your family. Trust lowers risk but never switches checks off |

## Checking the QR

`web/upi.js` reads the QR before anything else. If it is not a valid UPI payment QR, the app says **Invalid QR** and stops: no payee screen, no amount.

- **Format:** must start with `upi://pay?` (or `upi://mandate?` for AutoPay, see below), at most 2,000 characters, no repeated fields (two `pa=` values is a known trick to show one payee and pay another), a valid UPI ID, currency INR, a sane amount, a 4-digit merchant code.
- **Name vs bank name:** the name printed in the QR (`pn`) is free text anyone can type. Kavach compares it with the bank-verified name of the account. "SBI KYC Desk" paying to *Ramesh Kumar Yadav* is a scam front; "Sharma Kirana Store" paying to *Manoj Kumar Paswan* is a swapped sticker.
- **Shop code on a personal account:** a merchant QR whose money goes to a personal account.
- **"Receive" wording:** "scan to receive refund" or "cashback" in the QR, in several languages.
- **Unknown handle** and **look-alike letters** (see the signals table).

The first time a person or shop is scanned, the app **speaks the payee's name** aloud in the chosen language, so the user hears who they are about to pay.

## NPCI rules

The pay flow follows the UPI rules from NPCI, the body that runs UPI, up to the latest circulars found (September and October 2025). The rules live in `web/upi.js` (`limitFor`, `checkLimits`, `NPCI`) so they can be updated in one place.

| Rule | What Kavach does | Source |
|---|---|---|
| Person to person: ₹1 lakh a payment and ₹1 lakh a day | Pay is disabled above the limit, with the reason and how much is left today (rolling 24 hours, counted from payment history on the phone) | NPCI; unchanged in the Aug 2025 circular |
| Verified merchants in some categories may take more: capital markets, insurance, travel, tax and government ₹5 lakh a payment, ₹10 lakh a day; hospitals and education ₹5 lakh; jewellery ₹2 lakh a payment, ₹6 lakh a day | Limit chosen from the merchant's category code (MCC) in Paytm's directory. A merchant code typed into a QR never raises the limit of a personal account | NPCI circular effective 15 Sep 2025; earlier circulars for hospitals, education and tax |
| About 20 person-to-person payments in 24 hours | The 21st is refused with a message | Commonly applied cap; banks may set their own |
| Person-to-person collect requests stopped on 1 Oct 2025 | A payment request from a person is now its own reason (learned weight +2.99): "NPCI stopped payment requests from people on 1 October 2025. A request for money from a person is fake." Requests from verified merchants keep the old weight | NPCI/UPI/OC/220/2025-26 (29 Jul 2025) |
| Only the bank's (CBS) name for the payee, no nicknames or QR names, on pay screens and in history | Pay screen, PIN screen, receipt and history show the bank name; a saved nickname appears only as "Saved as Mummy" | NPCI OC-101A, from 30 Jun 2025 |
| UPI PIN is 4 or 6 digits, set by the bank | PIN pad accepts 4 or 6 digits | NPCI |

Banks may set lower limits inside these ceilings. The ₹5,000 limit in the first 24 hours after a new UPI registration is applied by banks and is not modelled.

## UPI AutoPay

UPI AutoPay (an e-mandate) is how subscriptions, SIPs, insurance premiums and EMIs collect money every month. Most of it is genuine, so Kavach does not warn about AutoPay as such. It warns about the ways mandates are abused, which have grown since person-to-person collect requests ended in October 2025.

**How it works in UPI:** approving a mandate needs the UPI PIN but moves no money. Later debits up to ₹15,000 go through without the PIN (₹1 lakh for mutual funds, insurance premiums and credit card bills, RBI, December 2023), and the bank sends a notice at least 24 hours before each one. Any mandate can be paused or cancelled from the UPI app.

**What Kavach reads:** `upi://mandate?` links and QRs with the cap (`am`, `amrule`), how often (`recur`: monthly, yearly, "whenever they ask"…) and the end date (`validityend`). A mandate without an amount is rejected; an unknown frequency is treated as "whenever they ask".

| Trick | What Kavach does |
|---|---|
| A person asks you to set up AutoPay ("I'll send your refund through AutoPay") | +3.39: "A person is asking you to set up AutoPay. AutoPay is only for registered businesses." |
| "Approve AutoPay to receive your refund / cashback" | +1.95: "AutoPay never brings money in. Approving it lets them take money from you again and again." |
| "Approve ₹1 to verify KYC" on a mandate that can take ₹15,000 | +1.54: "You were told ₹1, but this AutoPay lets them take up to ₹15,000 each time." The amount told is read from the note or the pasted message |
| A mandate link sent over WhatsApp or SMS | +1.04 when it is shared into the app: "You did not start this AutoPay." |

The AutoPay reasons are shown first, because they say plainly what approving does. The usual checks still apply: the payee model, scam reports, a live call, screen sharing, and the cap compared with the user's usual payment.

A genuine mandate shows an AutoPay panel on the amount screen: *Up to ₹1,499 every month*, *Valid until 31 Dec 2027*, and "No money moves now. Later debits up to ₹15,000 go through without your PIN. You can cancel AutoPay any time in your UPI app." Approving it asks for the PIN and ends on an *AutoPay set up* receipt; it is not added to payment history, since no money moved. Only the per-payment limit applies to the cap.

| Mandate | Risk | Level |
|---|---|---|
| Gym, ₹1,499 a month, registered merchant | 0.02 | Safe |
| Electricity bill, up to ₹5,000 when billed | 0.03 | Safe |
| Mutual fund SIP, ₹5,000 a month, new merchant | 0.349 (just under Check first) | Safe |
| Refund Desk (a person), "approve AutoPay to receive your refund" | 1.00 | Stop |
| Shell merchant, "approve Rs 1 AutoPay to complete KYC", cap ₹15,000 | 0.99 | Stop |

Kavach does not yet list or cancel mandates that are already active; in Paytm that would sit next to the existing AutoPay list.

## Payee model: mule accounts

Most scam money lands in **mule accounts**: accounts rented or bought from real people that collect from many victims and pass the money on within minutes. A second model looks at the account being paid, not the message.

- **Features (14):** account age, payments and money received in 30 days, number of different payers and their states, share of first-time payers, share of round amounts, typical amount received, share sent straight out, how long money stays, share at night, busiest hour, scam reports, registered shop.
- **Model:** gradient-boosted trees (120 trees, depth 3), exported to `web/payee_model.json` (40 KB) and scored on the phone.
- **Data: simulated.** There is no public data on Indian mule accounts, and using real people's UPI IDs would be wrong. `model/upi_sim.py` simulates 90-day UPI ledgers for 7,900 accounts: people, new users, family members passing money on, shops, new shops, landlords, freelancers, group collectors, and four kinds of mule (plain, scam front, an old account sold to a scammer, and a careful mule that takes few payers and holds money longer). 1% of labels are deliberately wrong, as real fraud labels are.

| Model (5-fold) | AUC | Precision | Recall | False alarms |
|---|---|---|---|---|
| Logistic regression | 0.980 | 0.980 | 0.943 | 0.56% |
| Random forest (200 trees) | 0.981 | 0.990 | 0.946 | 0.28% |
| Gradient-boosted trees (120 x depth 3) (used) | 0.979 | 0.975 | 0.946 | 0.72% |

On a second population simulated with a different seed, gradient boosting keeps precision 0.96, recall 0.95 and false alarms 1.2%. The weak spot is freelancers (many small payers from many states), flagged 7.7% of the time; careful mules are caught 95% of the time.

The first version of the simulation was too easy (AUC 1.0), which is a sign of fake data, not a good model; the careful-mule and look-alike legitimate classes were added to make it realistic. These numbers show that the method works; real accuracy would come from training on Paytm's own fraud labels.

## Demo UPI directory


<details>
<summary>12 contacts, 11 shops, 10 scam accounts, 6 mules: what is in it</summary>

`web/upi_db.json` (written by `model/upi_db.py`) stands in for what a UPI app already knows. All names and UPI IDs are made up.

- **12 saved contacts** with payment history: family (Mummy, Papa, Khushi Didi, Nanaji, Ritika Mausi), friends, a roommate and a landlady.
- **11 shops** with real-looking UPI IDs (`paytmqr…@paytm`, `q…@ybl`, `bharatpe…@fbpe`), from a kirana to a petrol pump and BESCOM.
- **10 scam accounts** (fake KYC desk, power-cut officer, refund desk, task job, "RBI verification", fake customer care, customs fee, army-officer OLX seller, KBC lottery, a stock-market "mentor"), **6 mule accounts**, and **one swapped shop sticker**.

Each account has a bank-verified name, an "on UPI since" date and the 14 features above. The payee model was trained on accounts up to about 3,000 days old, so older accounts are scored as 3,000 days: without that cap an 11-year-old BESCOM account scored 0.22 instead of 0.004, because tree models guess at the edge of their training data. Scam and mule accounts score 0.95 or more on the payee model except the careful investment mentor (0.62). Typed by hand it gets no warning at small amounts and *Check first* at ₹20,000; from its QR, which shows a business name but pays a personal account, the decision model stops it. Contacts and shops score below 0.03.

</details>

## False alarms and trusted payees

False alarms are the real enemy of a scam guard, so the prototype handles them in four ways:

1. **Steps instead of blocks.** A borderline payment gets a one-tap *Check first* card, not a wall.
2. **Saved contacts go straight through.** Paying someone in your contacts skips the payee screen and goes straight to the amount. An unknown payee with nothing wrong gets no warning, only an offer to save the contact.
3. **"This is safe" button.** On a *Check first* card the user can tap *This is safe, don't warn me for this payee again*. The payee is added to a **trusted list** stored on the phone (`localStorage`), and the payment goes through. Next time that payee gets the trusted-payee weight (−2.0) and the label *Marked safe by the user*. The list is shown on the page, each entry can be removed, and the page counts how many false alarms the user has cleared.
4. **Trust never switches checks off.** Marking a payee safe lowers their score; it does not disable Kavach for them. If the same trusted payee later sends a collect request while the user is on a long call with screen sharing on, the score still reaches *Stop* (0.86 in the demo). This matters because scammers sometimes take over a contact's account.

Example from the demo: paying ₹20 to a new tea stall scores 0.21 (*Safe*, no warning at all), even though it is a first payment, because nothing else looks wrong.

## Model quality page


<details>
<summary>What the page shows</summary>

`web/quality.html` (the *Model quality* button in the app) shows how good the models are, on data they never saw during training:

- **Headline numbers**: precision, recall and false-alarm rate on held-out patterns, the false-alarm rate on 4,027 real normal SMS, and official scam quotes caught, each next to the old model's number.
- **Threshold slider**: move the cut-off from 0.05 to 0.95 and watch precision, recall and false alarms change. This is the trade-off a product team would actually tune.
- **Chart**: precision, recall and false alarms across all thresholds, with hover details and a table view.
- **Confusion matrix** at the chosen threshold.
- **Real test sets**: the official quotes one by one with the model's score, and the 4,027 real SMS result.
- **Per-language results** for the 8 regional languages.
- **Other model families** tried on the same data.
- **Payee model**, marked as simulated data: model comparison, flag rate by account type, and what the model leans on.
- **Limitations**, stated on the page.

All numbers come from `web/model.json` and `web/payee_model.json`, written by `model/train.py` and `model/train_payee.py`, so the page updates itself when the model is retrained.

</details>

## Training data


<details>
<summary>Sources and counts</summary>

| Data | Count | Source |
|---|---|---|
| Seed scam and normal templates (English, Hinglish, Hindi, Bengali) | 1,176 messages, 98 patterns | `model/dataset.py`, written from publicly reported Indian scam patterns |
| Scam messages written from official advisories | 28 patterns | `model/extra_data.py`, based on 44 I4C advisories and the RBI BE(A)WARE booklet |
| Money-related normal messages (refunds, bills, OTPs, job replies) | 12 patterns | `model/extra_data.py` |
| Tamil, Telugu, Kannada, Marathi, Gujarati, Odia, Malayalam and Punjabi scam and normal messages | 280 patterns (15 scam + 20 normal per language) | `model/regional_data.py`, written from the same scam patterns |
| Real normal SMS | 800 for training | UCI SMS Spam Collection, "ham" only (CC BY 4.0), `model/data/uci_ham.txt` |

UCI "spam" is marketing spam, not scams, so it is not used.

Datasets that were looked at but are not used by the message model: **PaySim** (synthetic mobile-money transactions) and **Elliptic** (Bitcoin transaction graph). They are transaction-level data with no message text. They are not Indian UPI data either, so the payee model uses its own simulation instead (see [payee model](#payee-model-mule-accounts)).

</details>

## Model results

| Test | Old model (seed only) | Current model |
|---|---|---|
| Held-out patterns (GroupKFold, 5 folds): precision | 0.80 | **0.923** |
| Held-out patterns: recall | 0.88 | **0.891** |
| Held-out patterns: false-alarm rate | 27.3% | **4.8%** |
| **4,027 real normal SMS never seen in training: false-alarm rate** | **54.0%** (2,176 messages) | **0.05%** (2 messages) |
| Scam messages quoted word for word in official documents | 3 of 4 | 2 of 4 |

All at the default cut-off of 0.5 on the message score alone, before any pay-screen signals.

- **Held-out patterns** means whole templates are kept out of training (GroupKFold), so the model is tested on scam *wordings* it has never seen, not just new slot values.
- The **real normal SMS** are the 4,027 UCI messages left out of training, so this is the false-alarm rate on real messages from real people. They are English messages from around 2011, not Indian payment messages, so treat it as indicative.
- The **4 official quotes** are the only scam messages quoted word for word in the I4C and RBI documents. They are kept out of training. The current model catches the power-cut SMS and "enter PIN to receive money". It misses two very short job-offer lines ("Your CV has been selected for a job", "Accept this job and earn daily salary") that have no request for money; at the pay screen, the payment signals still apply.
- Recall is close to the old model's (0.88 → 0.89) with about a sixth of the false alarms. The quality page shows the other trade-offs.
- Settings (4,000 features, 2–4 character n-grams) were picked on held-out patterns only, never on the real test sets. `model/tune.py` searched 128 settings (n-gram range, vocabulary size, regularisation, class weights): the few that scored a little better were up to three times larger on the phone and worse on the real SMS, so they were not used.
- The Platt calibration is fitted on the same out-of-fold scores the table is computed from. It has two parameters, so the effect on these numbers is small, but it is not zero.
- Reproduce the old model's numbers with `python train.py --seed-only`.

### By language

Held-out patterns in each language (whole wordings kept out of training), message score only, cut-off 0.5:

| Language | Scams caught | False alarms |
|---|---|---|
| Tamil | `█████████████████░░░` 85.7% | 0.4% |
| Telugu | `███████████████████░` 92.9% | 5.0% |
| Kannada | `███████████████████░` 92.9% | 10.0% |
| Marathi | `███████████████████░` 92.9% | 4.6% |
| Gujarati | `███████████████████░` 92.9% | 0.8% |
| Odia | `████████████████████` 100% | 10.8% |
| Malayalam | `███████████████████░` 92.9% | 5.0% |
| Punjabi | `██████████████████░░` 88.7% | 6.2% |

The first version had only 8 normal messages per language and false alarms of 25–43%: the model was learning "this script means scam". Adding 8 more everyday messages per language (chats, salary, recharge, school fees) brought them down to 5–12%. Each language then had only one OTP notice, one electricity bill and one "rent sent" message, so with that one held out the model flagged normal OTP and bill messages in that script. A second, differently worded message of each kind, plus a family message and a second drugs-parcel scam per language, together with the switch to the calibrated SGD model, brought the average regional false-alarm rate from 7.1% to 5.4% and raised the average share of scams caught from 89.4% to 92.4%. Kannada and Odia (10–11%) are still the weakest on false alarms.

Unseen test messages written in new wording score as expected: a Kannada KYC scam 0.996, a Tamil task-job scam 0.89, a Telugu family message 0.01, a Gujarati chat 0.04, an Odia KYC scam 0.86, a Malayalam digital-arrest message 0.96, a Punjabi chai message 0.00. A Marathi digital-arrest message scores 0.80 (0.58 before); note the training data now has a second Marathi drugs-parcel scam, so this one test is easier than it was.

This is still a seed model. Production would train on consented user reports and Paytm's own fraud labels.

## Why a calibrated linear model

Other model families were trained on the same features and scored on the same held-out patterns (`model/compare_models.py`):

<p align="center"><img src="docs/models.svg" alt="Recall against false alarms for six model families; calibrated SGD is top left" width="100%"></p>

| Model | Precision | Recall | False alarms | False alarms, real SMS |
|---|---|---|---|---|
| SGD, modified Huber, calibrated (current) | 0.923 | 0.891 | 4.8% | 0.08% |
| Logistic regression (previous) | 0.913 | 0.846 | 5.3% | 0.07% |
| Linear SVM | 0.719 | 0.950 | 24.2% | 5.47% |
| Naive Bayes (complement) | 0.728 | 0.828 | 20.2% | 0.15% |
| Random forest (300 trees) | 0.966 | 0.807 | 1.8% | 0.02% |
| Neural network (1 hidden layer, 64) | 0.891 | 0.840 | 6.7% | 0.31% |

The scam head is now an SGD classifier with modified Huber loss. It catches more scams than logistic regression with fewer false alarms, and the result holds across five random seeds (precision 0.94–0.96, recall 0.85–0.87, false alarms 2.7–3.7% before calibration). Its raw score is not a probability, so it is calibrated with Platt scaling (P = sigmoid(A × score + B), fitted on out-of-fold scores) and A and B are folded into the exported weights. The phone still computes sigmoid(w·x + b), so `kavach.js` did not change, and the model file stays 359 KB. The scam-type head is still logistic regression. The random forest makes fewer false alarms but misses more scams and would be many megabytes on the phone. Linear SVM and naive Bayes raise far too many false alarms. The neural network is worse on both counts. A linear model also has a real advantage here: every weight can be read, so the reasons shown to the user come straight from the model.

For the payee model the answer is different: account features interact (many payers is normal for a shop, suspicious for a new personal account), so trees do better there, and a 120-tree ensemble is only 40 KB.

## Privacy

- Everything runs on the device. The message text is never uploaded.
- The user chooses to share a message with Kavach (consent under the DPDP Act, 2023).
- The trusted-payee list and false-alarm count stay in the phone's local storage.
- Only a "reported as scam" flag for a UPI ID goes back to the server, to feed the community reports signal.
- "Ask family first" opens WhatsApp with a pre-filled message; nothing is sent until the user presses send.

## The app

`web/index.html` is an installable web app with a Paytm-style pay flow, one screen at a time. On a laptop it shows in a phone frame with *How Kavach decides* and *Model quality* buttons on top; on a phone it fills the screen.

1. **Pay anyone:** *Scan with camera* (phones), *Upload QR* (a photo or screenshot, or drag a QR image onto it on a laptop), or *Enter UPI ID*. Saved contacts are listed below.
2. **Payee screen:** avatar, name, UPI ID, "On UPI since", the **bank-verified name** with a tick, and *Shop* for merchants. If the account or the QR looks wrong, a warning with the reasons and **Exit** first. If the payee is not a contact and nothing is wrong, an offer to **save the contact**. Saved contacts skip this screen.
3. **Amount screen:** amount (fixed if the QR sets it), last payment to this person, a note, and an optional box to paste the SMS or WhatsApp that came with the payment. **Pay securely** runs the full check and shows Safe / Check first / Stop.
4. **UPI PIN:** once the user goes ahead, a PIN screen with its own keypad asks for the UPI PIN (4 or 6 digits, as the bank sets it), as a real UPI app does after its checks. In the demo any 4 or 6 digits work; the PIN is never saved or sent. Then the receipt.

<img src="docs/screens/message-check.png" alt="Check a message" width="180" align="right">

**AutoPay:** an AutoPay QR or link opens the same payee check, then an AutoPay panel with the cap, how often, the end date and the PIN-free debit limit, and an *Approve AutoPay* button. See [UPI AutoPay](#upi-autopay).

**Check a message:** long-press a suspicious SMS, tap *Share → Kavach* (installed app) or paste it under *Check a message*. Kavach gives a verdict and the scam type on the phone, reads it aloud, and keeps the message for the next payment, so it already counts on the payee screen.

**After a scam:** the receipt has an *I've been scammed* button. It offers 1930 (the cyber fraud helpline) to call, the cybercrime.gov.in link, and the complaint details ready to copy (payee, UPI ID, amount, time, reference number). Reporting the account so others are warned is a separate button that asks *Are you sure?* first, so one tap never flags a contact by mistake. The first hour matters: banks can freeze money that is reported fast.

**Payment history:** every demo payment is kept on the phone, so the list survives closing the app. Each payment in the history has its own *I've been scammed* button. Someone who realises an hour later still finds the payment there, taps that button, and gets 1930, the website and the complaint text for that exact payment. Each payment shows whether it was paid after a warning and whether it was already reported. Each payment also has *Delete*, which asks *Delete this payment from your history?* before removing it.

**Spoken warnings:** a risky payee is always read out with the warning and its top two reasons, and so is the *Check first* or *Stop* warning after *Pay*, in the chosen language. If the phone has no voice for that language, Kavach says so once and speaks in English; Marathi falls back to a Hindi voice first, since both use Devanagari. Speech stops the moment a screen or sheet is closed, so a spoken warning never keeps talking over the next screen.

**Family guardian:** in Settings the user can name a guardian ("Rahul, son") and add their WhatsApp number; both stay on the phone. Scammers keep the victim alone ("don't tell anyone, stay on the call"), so when a *Stop* warning fires the sheet adds, and reads aloud, "Scammers tell you not to tell your family. Tell Rahul before you pay." An *Alert Rahul on WhatsApp* button sends him the payee, UPI ID, amount and the top reason with one tap, and the receipt says "Do not pay anyone until Rahul calls you back." With a guardian set, *Pay anyway* waits at least 30 seconds. The home card shows who the guardian is, so the protection is visible. Without a guardian the sheet keeps *Ask family first*. In Paytm the alert would be a push notification to the guardian's own app; the demo uses WhatsApp so it needs no server.

**A caller coaching the victim:** the Stop warning says in a highlighted line that someone on the phone telling you to wait and press Pay is a scammer, and *Pay anyway* waits 30 seconds instead of 10 while a call is on.

A non-payment QR shows *Invalid QR* and goes no further. The first scan of any person or shop speaks their name. The language button switches all 12 languages, including the spoken voice where the phone has one.

Phone signals a web page cannot read (a live call, a screen-sharing app) are set from a hidden **presenter panel**: tap the green "Kavach is on" card five times, or open `/?demo`.

No money ever moves: every payment ends on a demo receipt with a made-up reference number. Kavach's check runs *before* the PIN, because once the PIN is entered the money is gone.

`web/qr.html` is a sheet of test QR codes from the demo directory (seven scams including a swapped shop sticker and two AutoPay tricks, four safe including a gym AutoPay, one invalid), each with a download link for laptop testing. `web/lab.html` shows the same engine with every signal and weight visible.

### Many users at once

There is no server. The models (360 KB and 40 KB) and the app are static files, and every check runs on the user's own phone. Hosted on any static host (GitHub Pages, Netlify, Cloudflare Pages), a whole room can use it at the same time; the host's CDN only serves files. After the first visit the app also works offline.

## Run it

Needs Python 3 only (no build step).

```bash
python serve.py
# laptop: http://127.0.0.1:8000
# phone on the same Wi-Fi: https://<laptop Wi-Fi IP>:8443   (printed when it starts)
```

`serve.py` serves the `web` folder on port 8000 (http) and 8443 (https) with security headers. Phones only allow the live camera on `https://`, so it makes a self-signed certificate for the laptop's Wi-Fi address with `openssl` (it comes with Git for Windows). The phone shows a certificate warning once: tap *Advanced → Proceed*. The laptop page shows a QR of the phone link. Without openssl it serves http only, and *Upload QR* still works from a photo.

The other pages: `/qr.html` (test QR codes), `/lab.html` (how Kavach decides), `/quality.html` (model quality).

### Host it anywhere

It is a static site with no build step: every host just serves the `web/` folder. The repo already has the config for each one, so connecting the GitHub repo is enough. All of them give an `https://` link, so the camera scanner works on phones.

| Host | What to do | Config in the repo |
|---|---|---|
| **Netlify** | *Add new site → Import from GitHub →* pick `kavach` → Deploy | `netlify.toml` (publish `web`), headers in `web/_headers` |
| **Vercel** | *Add New → Project →* import `kavach` → Deploy | `vercel.json` (output `web`, headers) |
| **Cloudflare Pages** | *Workers & Pages → Pages → Connect to Git →* `kavach`; build command empty, output directory `web` | headers in `web/_headers` |
| **Render** | *New → Blueprint →* `kavach` | `render.yaml` (static site from `web`) |
| **Firebase Hosting** | `firebase deploy --only hosting` | `firebase.json` (public `web`) |
| **GitHub Pages** | *Settings → Pages → Source: GitHub Actions* | `.github/workflows/pages.yml` (tests, then deploys `web`) |
| **Any other host** | Upload the `web/` folder, or the whole repo | the root `index.html` forwards to `web/` |

Live copy: **https://kavach-mu-olive.vercel.app/** (Vercel), mirrored at https://aex0tic.github.io/kavach/ (GitHub Pages). The end-to-end suite passes against both (`node tests/e2e.js https://kavach-mu-olive.vercel.app/`), and run the same command against any new host's link to check it.

Retrain the model:

```bash
pip install scikit-learn numpy
cd model
python train.py              # writes web/model.json, prints held-out and real-test results
python train.py --seed-only  # the old seed-only model, for comparison
python compare_models.py     # other model families on the same held-out patterns
python train_payee.py        # simulates UPI ledgers, trains the payee model, writes web/payee_model.json
python train_decision.py     # simulates payment sessions, trains the decision model, writes web/decision_model.json
python upi_db.py             # writes the demo directory web/upi_db.json
```

## Tests

```bash
node --test                                 # 54 engine tests: models, decision model, QR parsing, NPCI rules, AutoPay, fuzzing, properties, languages, speed
python tests/parity.py                      # phone engine vs scikit-learn on 4,838 messages (needs scikit-learn)
node tests/e2e.js                           # 83 checks in headless Chrome: every flow, NPCI limits, AutoPay, family guardian, injection attempts, all 12 languages
python tests/smoke.py                       # serves web/ on a spare port and loads every page and file
python tests/smoke.py https://<your-site>   # the same checks on the hosted copy, after each deploy
```

| Test | What it covers | Result |
|---|---|---|
| Reproducibility | Retrain all three models from scratch | `model.json`, `payee_model.json` and `decision_model.json` identical byte for byte |
| Decision model | No verdict without it; signs of learned weights; every reason = weight × signal; beats the old hand-set weights on unseen sessions | All hold |
| Parity | JavaScript engine vs scikit-learn, 4,838 real SMS + 12-language samples | Largest gap 2.8 × 10⁻¹⁵; no decision or scam-type differences |
| Fuzzing | 20,000 random and mutated QR strings, 3,000 random texts in mixed scripts, broken payee features | No crash; no invalid UPI ID or amount accepted |
| Properties | 5,000 random payments | Any warning sign never lowers the risk; trust never raises it; levels follow the 0.35 / 0.70 cut-offs |
| Messy text | Upper case, extra spaces, typos, emoji, changed numbers, zero-width characters | 8/8 scams still caught, 0/8 false alarms, for every change |
| Demo QR sheet | Every code on `qr.html` | Scam codes warn, safe codes pass, the website link is rejected |
| Injection | HTML in a QR name and note, a saved contact name, a checked message, a shared message | Shown as text, never run |
| Server | `../`, encoded traversal, `.git`, `.cert`, source files, POST/PUT | All refused |
| NPCI rules | Limits per payment, per day and per category, 20-a-day count, collect requests from people, 4 or 6-digit PIN | All enforced, edges exact (₹1,00,000 allowed, ₹1,00,001 refused) |
| AutoPay | Reading mandate links, genuine mandates (gym, electricity, streaming, SIP), refund and "₹1" mandate tricks, mandates from people, the per-payment limit and PIN-free debit limits | Genuine ones safe, every trick caught |
| End to end | Pay, PIN, receipt, history after reload, report and delete confirmations, NPCI limits and bank names, AutoPay approve and Stop, family guardian alert, Stop flow, 12 languages | 83/83 |
| Speed | Budget phone: 6× slower CPU, 1.6 Mbps, 150 ms latency | 0.7 ms per message check; first visit 7.5 s, then 0.35 s; opens offline |

The first visit is mostly downloading 1 MB of uncompressed files; static hosts that compress (Netlify, Cloudflare Pages) send about a third of that.

The smoke test needs only Python. It fetches every page, every file the pages, the manifest and the offline cache ask for, checks the data files parse and that the app page has nothing the security policy would block, and exits with 1 if anything fails. If a deploy fails it, publish the last version that passed again: the `demo-ready` tag on GitHub marks it.

## Files


<details>
<summary>Every file and what it does</summary>

```
serve.py                local server: http + https for the phone camera, security headers
tests/engine.test.js    engine tests (node --test)
tests/smoke.py          smoke test for a local or hosted copy of the site
tests/rigorous.test.js  fuzzing, property, robustness, demo-sheet, translation and speed tests
tests/parity.py         phone engine vs scikit-learn on 4,838 messages
tests/e2e.js            end-to-end test in headless Chrome
tests/npci.test.js      NPCI limits, collect-request rule and PIN length
model/dataset.py        seed dataset (templates + slot filling)
model/extra_data.py     official-advisory scam messages, extra normal messages, UCI split, real test quotes
model/regional_data.py  Tamil, Telugu, Kannada, Marathi, Gujarati, Odia, Malayalam and Punjabi templates
model/data/             UCI SMS normal messages (CC BY 4.0)
model/train.py          trains both message heads, evaluates on held-out patterns and real messages,
                        writes the threshold curve, exports web/model.json
model/compare_models.py other model families on the same held-out patterns
model/upi_sim.py        simulated 90-day UPI ledgers and the 14 account features
model/train_payee.py    trains and compares payee models, exports web/payee_model.json
model/session_sim.py    simulated payment sessions from scam playbooks and normal payments
model/train_decision.py trains the decision model on them, exports web/decision_model.json
model/upi_db.py         writes the demo UPI directory web/upi_db.json
web/index.html          the app: home, scan, payee, amount, warnings, presenter panel
web/app.js, app.css     app logic and styles
web/upi.js              reads UPI QR links, QR checks, builds the input for the engine
web/kavach.js           on-device engine: JS port of the message model, payee trees and decision model
web/i18n.js             all text in 12 languages
web/model.json          message model (vocab, idf, weights) and evaluation numbers
web/payee_model.json    payee model (trees) and evaluation numbers
web/decision_model.json decision model (learned weights, levels) and evaluation numbers
web/upi_db.json         demo directory: contacts, shops, scam and mule accounts
web/qr.html             test QR codes
web/lab.html            every signal and weight, for explaining the model
web/quality.html        model quality for both models
web/manifest.webmanifest, sw.js, icons/   install to home screen, offline use, share target
web/vendor/             jsQR (Apache 2.0) to read QR codes, qrcode-generator (MIT) to draw them
```

</details>

## Pilot (45 days)

- **Who:** Paytm users in one city, on payments to a payee they have never paid before.
- **Main measure:** the share of high-risk payments the user cancels after the warning.
- **Guard-rail:** false alarms on normal payments stay under a set limit, tracked through "This is safe" taps.
- **What it learns:** the decision model retrained on real outcomes, and new scam wordings from consented reports.
- **Success:** fewer scam losses per 1,000 users than a matched control group, with no drop in payment completion on safe payments.

## Limitations

- The message model is trained mostly on written templates; real scam text will drift and needs regular retraining on reported messages.
- The real-SMS test set is old English SMS, not Indian payment messages.
- The regional-language data is hand-written and small (35 patterns per language). Romanised text (Tanglish, Manglish, Romanised Telugu) is not covered yet; Hinglish is.
- Spoken warnings depend on the phone having a voice for that language; the text is always shown.
- Very short messages with no money request (some job-offer lines) score low on the message alone.
- The decision model is trained on simulated payment sessions; its real weights come from the pilot's labelled outcomes.
- The app simulates the payment; no money moves. Reading call state and screen sharing needs a native app's permissions, so the demo sets them from the presenter panel.
- The payee model is trained on simulated ledgers, and the demo directory is made up. Bank-verified names and account features would come from the UPI app's own systems.
- The certificate from `serve.py` is self-signed, so phones warn once; a hosted `https://` link avoids that.

## About me

I'm **Preet Parekh**, a cybersecurity student based in Bengaluru who works across AI, software and security. I focus on detection engineering and SOC work: understanding how attackers operate and turning that into detections that catch them early. Kavach applies the same thinking to everyday UPI scams. I speak Hindi and Gujarati which is why the warnings started there; Kavach now covers 12 languages.

- Blog and portfolio: [aex0tic.github.io](https://aex0tic.github.io)
- GitHub: [@AEX0TIC](https://github.com/AEX0TIC)
- LinkedIn: [pparekh2004](https://www.linkedin.com/in/pparekh2004)
