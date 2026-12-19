"""Build the demo UPI directory the app uses: web/upi_db.json.

Everything here is made up for the demo. No real person's UPI ID is used.
Handles and formats follow what real apps issue (@okaxis, @oksbi, @ybl,
@ibl, @paytm, @ptsbi, @apl, @upi; shop QRs such as paytmqr...@paytm,
Q...@ybl, BHARATPE...@fbpe), merchant category codes are real MCCs, and the
scam / mule accounts follow patterns from I4C, RBI and news reports.

Each account gets 90 days of simulated activity from upi_sim.py, so the
payee model scores it exactly as it would score a real account's features.

  python upi_db.py      -> web/upi_db.json
"""
import json, os, random, sys
from datetime import date, timedelta
import numpy as np
sys.stdout.reconfigure(encoding="utf-8")
from upi_sim import simulate, features, FEATURES

TODAY = date(2026, 12, 19)
random.seed(19)

# ---- people saved in the demo user's phone (they pay these people often) ----
CONTACTS = [
    # vpa, saved as, bank verified name, relation, typical notes, (min, max) amount
    ("hemlata.shah62@oksbi", "Mummy", "Hemlata Shah", "Mother", ["Ghar kharcha", "Medicines", "Sabzi", "Electricity bill"], (500, 6000)),
    ("rajesh.shah1965@okicici", "Papa", "Rajesh Kumar Shah", "Father", ["Fees", "Petrol", "Pocket money"], (1000, 15000)),
    ("khushi.s2001@ybl", "Khushi Didi", "Khushi Shah", "Sister", ["Birthday gift", "Movie tickets", "Shopping split"], (200, 3000)),
    ("nanaji.patel@sbi", "Nanaji", "Mahendrabhai Patel", "Grandfather", ["Diwali", "Ashirwad"], (1001, 5001)),
    ("kavya.iyer@okhdfcbank", "Kavya (college)", "Kavya Iyer", "Friend", ["Canteen", "Notes printout", "Cab share"], (60, 800)),
    ("arjunreddy.k@ibl", "Arjun Reddy", "Kotha Arjun Reddy", "Friend", ["Goa trip share", "Dinner", "Football turf"], (150, 4500)),
    ("sneha.kulkarni09@okaxis", "Sneha", "Sneha Kulkarni", "Friend", ["Dinner split", "Chai", "Book"], (80, 1200)),
    ("aman.verma.blr@paytm", "Aman Roommate", "Aman Verma", "Roommate", ["Rent share", "Wifi bill", "Groceries"], (300, 9500)),
    ("mohammed.faiz@ptaxis", "Faiz", "Mohammed Faiz Khan", "Friend", ["Biryani", "Match tickets"], (100, 1500)),
    ("ritika.das93@apl", "Ritika Mausi", "Ritika Das", "Aunt", ["Shagun", "Puja"], (501, 2100)),
    ("gurpreet.singh.ldh@okicici", "Gurpreet Bhaiya", "Gurpreet Singh", "Cousin", ["Wedding gift", "Train tickets"], (500, 5100)),
    ("anitha.menon@oksbi", "Anitha (landlady)", "Anitha Menon", "Landlady", ["Rent December", "Rent November", "Maintenance"], (12000, 18000)),
]

# ---- shops and services (real-looking merchant QRs) ----
MERCHANTS = [
    # vpa, QR name, bank verified name, MCC, city, age_days, past payments by this user
    ("paytmqr2810050501011ks7@paytm", "Sharma Kirana Store", "SHARMA KIRANA STORE", "5411", "Bengaluru", 1460, 14),
    ("q482019374@ybl", "Annapurna Sweets", "ANNAPURNA SWEETS AND SNACKS", "5441", "Bengaluru", 980, 3),
    ("bharatpe.9070184420@fbpe", "Raju Fruits & Vegetables", "RAJU FRUITS AND VEGETABLES", "5499", "Bengaluru", 620, 6),
    ("gpay-11238847562@okbizaxis", "Apollo Pharmacy Koramangala", "APOLLO PHARMACIES LIMITED", "5912", "Bengaluru", 2600, 2),
    ("paytmqr1y7xk2m9pq@paytm", "Chai Tapri", "CHAI TAPRI", "5812", "Bengaluru", 6, 0),
    ("hpcl.koramangala@hdfcbank", "HP Petrol Pump", "SRI LAKSHMI FUELS", "5541", "Bengaluru", 3100, 1),
    ("q713390251@ybl", "Udupi Grand Restaurant", "UDUPI GRAND", "5812", "Bengaluru", 1900, 1),
    ("bescom.billdesk@hdfcbank", "BESCOM Electricity Bill", "BANGALORE ELECTRICITY SUPPLY COMPANY LTD", "4900", "Bengaluru", 3600, 4),
    ("paytmqr5k2n8w1x3a@paytm", "Ramesh Auto Rickshaw", "RAMESH B", "4121", "Bengaluru", 340, 0),
    ("cultfit.payments@icici", "cult.fit Indiranagar", "CUREFIT HEALTHCARE PVT LTD", "7997", "Bengaluru", 2200, 0),
    ("bharatpe.8105562293@fbpe", "Lakshmi Tailors", "LAKSHMI TAILORS", "5699", "Bengaluru", 25, 0),
]

# ---- unknown but genuine people (not saved, nothing wrong) ----
STRANGERS = [
    ("anil.k1987@okaxis", "Anil Kumar", "Anil Kumar", 1200),          # selling a used cycle on OLX
    ("priya.electrician@ybl", "Priya Electric Works", "Priya Nair", 700),   # electrician paid at home
]

# ---- scam collection accounts and mules ----
# QR / display name (what the scammer types) vs bank verified name (the real account holder,
# often a student or labourer who rented out the account). cls = simulator class.
SCAMS = [
    ("sbikyc.update@ybl", "SBI KYC Desk", "Ramesh Kumar Yadav", "scam_front", 4, "Fake KYC update"),
    ("9933221100@axl", "Electricity Bill Officer", "Sonu Kumar", "scam_front", 11, "Power cut threat"),
    ("refund.desk2291@ibl", "Refund Desk", "Mukesh Mandal", "scam_front", 2, "Refund trick"),
    ("viptask.earn@okaxis", "VIP Task Team", "Ajay Prajapati", "mule", 9, "Task job deposit"),
    ("9988776655@ybl", "RBI Verification Account", "Imran Sheikh", "mule", 5, "Digital arrest"),
    ("walletcare.help@apl", "Wallet Customer Care", "Pintu Kumar Mahto", "scam_front", 3, "Fake customer care"),
    ("customs.clearance77@paytm", "India Post Customs", "Deepak Saini", "mule", 14, "Parcel customs fee"),
    ("army.olx.seller@ybl", "Indian Army CSD Canteen", "Rahul Bhardwaj", "mule_aged", 1700, "Army officer OLX trick"),
    ("kbc.lottery.cell@ibl", "KBC Lottery Department", "Sahil Ansari", "scam_front", 7, "Lottery fee"),
    ("trading.profits.vip@axl", "Stock Market Mentor", "Nitin Choudhary", "mule_patient", 160, "Investment group"),
]
# Second-level mules: receive from the accounts above and pass money on (not shown in QRs).
MULES = [
    ("rohitk.2004@ybl", "Rohit Kumar", "mule"), ("babluyadav@axl", "Bablu Yadav", "mule"),
    ("sanjay.m.1999@ibl", "Sanjay Meena", "mule_aged"), ("farhan.q@okaxis", "Farhan Qureshi", "mule_patient"),
    ("vikasbind@paytm", "Vikas Bind", "mule"), ("raju.mahato88@ybl", "Raju Mahato", "mule"),
]
# A shop QR sticker pasted over by a fraudster: says "Sharma Kirana Store", pays a mule.
SWAPPED = ("sharmakirana.store@axl", "Sharma Kirana Store", "Manoj Kumar Paswan", "mule", 8)


def since(age):
    d = TODAY - timedelta(days=int(age))
    return d.strftime("%b %Y")


def feats(cls, seed, age=None, reports=None, merchant=None):
    rng = np.random.default_rng(seed)
    inc, out, meta = simulate(cls, rng)
    if age is not None:
        meta["age"] = int(age)
    if reports is not None:
        meta["reports"] = reports
    if merchant is not None:
        meta["is_merchant"] = merchant
    return [round(float(v), 4) for v in features(inc, out, meta)]


def history(notes, lo, hi, n):
    rows, day = [], TODAY
    for _ in range(n):
        day -= timedelta(days=random.randint(2, 21))
        amt = random.choice([random.randint(lo, hi), round(random.randint(lo, hi), -2)])
        rows.append({"date": day.isoformat(), "amount": amt, "dir": random.choice(["sent", "sent", "received"]),
                     "note": random.choice(notes)})
    return rows


accounts, contacts = {}, {}
seed = 100
for vpa, saved, bank, rel, notes, (lo, hi) in CONTACTS:
    seed += 1
    cls = "landlord" if rel == "Landlady" else "person"
    age = random.randint(900, 3300)
    f = feats(cls, seed, age=age, reports=0, merchant=0)
    accounts[vpa] = {"bank": bank, "kind": "person", "age": age, "since": since(age), "reports": 0, "f": f}
    hist = history(notes, lo, hi, random.randint(6, 14))
    contacts[vpa] = {"saved": saved, "relation": rel, "history": hist,
                     "paid": sum(1 for h in hist if h["dir"] == "sent")}
for vpa, qr, bank, mcc, city, age, past in MERCHANTS:
    seed += 1
    cls = "new_merchant" if age < 30 else "merchant"
    f = feats(cls, seed, age=age, reports=0, merchant=1)
    accounts[vpa] = {"bank": bank, "kind": "merchant", "mcc": mcc, "city": city, "age": age, "since": since(age),
                     "reports": 0, "past": past, "f": f}
for vpa, qr, bank, age in STRANGERS:
    seed += 1
    accounts[vpa] = {"bank": bank, "kind": "person", "age": age, "since": since(age), "reports": 0,
                     "f": feats("person", seed, age=age, reports=0, merchant=0)}
for vpa, qr, bank, cls, age, scheme in SCAMS:
    seed += 1
    f = feats(cls, seed, age=age, merchant=0)
    accounts[vpa] = {"bank": bank, "kind": "person", "age": age, "since": since(age), "reports": int(f[12]),
                     "f": f, "scheme": scheme}
for vpa, bank, cls in MULES:
    seed += 1
    f = feats(cls, seed, merchant=0)
    accounts[vpa] = {"bank": bank, "kind": "person", "age": int(f[0]), "since": since(f[0]), "reports": int(f[12]),
                     "f": f, "scheme": "Second-level mule"}
vpa, qr, bank, cls, age = SWAPPED
accounts[vpa] = {"bank": bank, "kind": "person", "age": age, "since": since(age), "reports": 1,
                 "f": feats(cls, 999, age=age, reports=1, merchant=0), "scheme": "Swapped shop QR sticker"}

# Money trail between scam fronts and second-level mules (for the "how money moves" view).
trail = []
mule_vpas = [m[0] for m in MULES]
for s in SCAMS:
    for m in random.sample(mule_vpas, 2):
        trail.append({"from": s[0], "to": m, "amount": random.choice([9500, 19000, 24500, 48000, 49500]),
                      "minutes_after": random.randint(3, 40)})

db = {
    "_about": "Demo UPI directory. All names and UPI IDs are made up; activity is simulated (model/upi_sim.py). "
              "In the product these facts come from Paytm's side at the pay screen.",
    "today": TODAY.isoformat(),
    "features": FEATURES,
    "accounts": accounts,
    "contacts": contacts,
    "qr_names": {v: q for v, q, *_ in MERCHANTS} | {v: q for v, q, *_ in STRANGERS} | {s[0]: s[1] for s in SCAMS} | {SWAPPED[0]: SWAPPED[1]},
    "trail": trail,
}
here = os.path.dirname(os.path.abspath(__file__))
path = os.path.join(here, "..", "web", "upi_db.json")
json.dump(db, open(path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(f"accounts {len(accounts)} (contacts {len(contacts)}, merchants {len(MERCHANTS)}, strangers {len(STRANGERS)}, "
      f"scam {len(SCAMS)}, mules {len(MULES)}, swapped 1) -> upi_db.json {os.path.getsize(path) // 1024} KB")

# Score every account with the exported payee model, the same way the app does.
pm = json.load(open(os.path.join(here, "..", "web", "payee_model.json")))


def score(f):
    raw = pm["init"]
    for t in pm["trees"]:
        i = 0
        while t["l"][i] != -1:
            i = t["l"][i] if f[t["f"][i]] <= t["t"][i] else t["r"][i]
        raw += pm["lr"] * t["v"][i]
    return 1 / (1 + np.exp(-raw))


for vpa, a in accounts.items():
    tag = contacts.get(vpa, {}).get("saved") or db["qr_names"].get(vpa) or a["bank"]
    print(f"  {score(a['f']):.3f}  {a['kind']:<8} {tag:<28} {vpa}")
