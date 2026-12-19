"""Simulated UPI ledger for training the payee (mule-account) model.

No bank or NPCI publishes account-level UPI data, and scam/mule lists are not
public, so this is a simulation. Each account gets 90 days of incoming and
outgoing payments drawn from behaviour described in public sources:

  * I4C / MHA advisories and RBI's 2024-25 annual report on mule accounts:
    new or rented accounts, money in from many unrelated people across states,
    sent onward within minutes, often at night, in round amounts.
  * Normal behaviour: friends and family (few repeat payers, odd amounts,
    money stays for days), shops (many small payments from local customers,
    weekly payouts to suppliers), landlords, freelancers, new shops, students.

Hard cases are included on purpose so the model cannot cheat on one feature:
new legit shops (young account, many new payers), freelancers (payers in many
states), landlords (round amounts), families who forward money quickly, aged
accounts that were sold to fraudsters (old account, sudden burst), patient
mules that hold money for days, and unreported mules (zero reports).

The features are ones a payments app or bank can compute for a receiving
account. In the product they come from Paytm's side as one score; the phone
never sees anyone else's transactions.
"""
import math
import numpy as np

FEATURES = [
    "age_days",            # days since the UPI ID was created
    "in_cnt_30",           # incoming payments, last 30 days
    "in_sum_30_log",       # log10 of rupees received, last 30 days
    "payers_30",           # distinct people who paid in, last 30 days
    "payer_states_30",     # distinct states those payers are in
    "new_payer_frac",      # share of last-30-day payers who never paid before
    "round_frac",          # share of incoming amounts that are round (>=1000, /500)
    "median_in_log",       # log10 of the median incoming amount
    "passthrough",         # rupees sent out / rupees received, last 30 days
    "hold_min_log",        # log10 minutes money stays before the next payout (median)
    "night_frac",          # share of incoming payments between 23:00 and 05:00
    "burst",               # last 7 days vs the 90-day weekly average
    "reports",             # scam reports from users
    "is_merchant",         # registered merchant (has a merchant code)
]

STATES = 28
MULE_CLASSES = {"mule", "mule_aged", "mule_patient", "scam_front"}


def _round_amt(rng, lo, hi):
    return float(rng.choice(np.arange(lo, hi + 1, 500)))


def simulate(cls, rng):
    """Return (incoming, outgoing, meta) for one account of class `cls`.

    incoming: list of (days_ago, amount, payer_id, payer_state, is_new_payer)
    outgoing: list of days_ago
    """
    inc, out = [], []
    home = int(rng.integers(STATES))
    meta = {"reports": 0, "is_merchant": 0}

    def payers(n_pool, local=0.9):
        return [(i, home if rng.random() < local else int(rng.integers(STATES))) for i in range(n_pool)]

    if cls in ("person", "new_person", "family_forward"):
        age = rng.integers(400, 3200) if cls != "new_person" else rng.integers(1, 40)
        pool = payers(int(rng.integers(2, 14)), local=0.75)
        n = int(rng.poisson(10 if cls != "new_person" else 4)) + 1
        for _ in range(n):
            pid, st = pool[int(rng.integers(len(pool)))]
            amt = float(rng.choice([rng.integers(50, 3000), rng.integers(100, 900) * 10, _round_amt(rng, 500, 5000)], p=[.6, .25, .15]))
            inc.append((rng.uniform(0, 90), amt, pid, st, rng.random() < (0.15 if cls != "new_person" else 0.6)))
        n_out = int(rng.poisson(14)) + 1
        out = list(rng.uniform(0, 90, n_out))
        if cls == "family_forward":   # e.g. pools money from siblings and pays a hospital the same hour
            out += [d - rng.uniform(0.005, 0.05) for d, *_ in inc]
        if rng.random() < 0.02:
            meta["reports"] = 1       # false or spiteful report
    elif cls in ("merchant", "new_merchant"):
        age = rng.integers(200, 3500) if cls == "merchant" else rng.integers(1, 30)
        meta["is_merchant"] = 1 if rng.random() < 0.92 else 0   # some small shops use a personal QR
        per_day = rng.uniform(8, 80)
        pool_n = int(per_day * 25)
        pool = payers(pool_n, local=0.97)
        days = 90 if cls == "merchant" else min(90, int(age))
        n = int(per_day * days * rng.uniform(0.8, 1.2))
        for _ in range(n):
            pid, st = pool[int(rng.integers(len(pool)))]
            amt = float(max(5, rng.lognormal(math.log(rng.uniform(60, 400)), 0.7)))
            day = rng.uniform(0, days)
            inc.append((day, amt, pid, st, rng.random() < (0.35 if cls == "merchant" else 0.8)))
        out = list(rng.uniform(0, days, int(days / 7 * rng.uniform(1, 3)) + 1))   # supplier payouts
        if rng.random() < 0.01:
            meta["reports"] = 1
    elif cls == "landlord":
        age = rng.integers(500, 3500)
        pool = payers(int(rng.integers(1, 6)), local=0.9)
        for m in range(3):
            for pid, st in pool:
                inc.append((m * 30 + rng.uniform(0, 5), _round_amt(rng, 5000, 30000), pid, st, False))
        out = list(rng.uniform(0, 90, int(rng.poisson(8)) + 1))
    elif cls == "freelancer":
        age = rng.integers(300, 3000)
        pool = payers(int(rng.integers(8, 40)), local=0.3)
        for _ in range(int(rng.poisson(12)) + 2):
            pid, st = pool[int(rng.integers(len(pool)))]
            inc.append((rng.uniform(0, 90), float(rng.choice([rng.integers(2000, 40000), _round_amt(rng, 2000, 25000)])), pid, st, rng.random() < 0.5))
        out = list(rng.uniform(0, 90, int(rng.poisson(12)) + 1))
    elif cls == "collector":   # collects for a group trip, society maintenance or a chit fund
        age = rng.integers(60, 3000)
        pool = payers(int(rng.integers(10, 60)), local=0.6)
        for pid, st in pool:
            inc.append((rng.uniform(0, 20), _round_amt(rng, 1000, 15000) if rng.random() < 0.8 else float(rng.integers(300, 9000)),
                        pid, st, rng.random() < 0.5))
        out = [rng.uniform(0, 18) for _ in range(int(rng.integers(1, 4)))] + list(rng.uniform(0, 90, int(rng.poisson(10)) + 1))
        if rng.random() < 0.03:
            meta["reports"] = 1
    else:   # mule classes and scam collection accounts
        # sophistication s: 0 = careless mule, 1 = careful mule that looks like a normal person
        s = float(rng.beta(1.4, 2.6)) if cls != "mule_patient" else float(rng.uniform(0.5, 1))
        age = {"mule": rng.integers(2, 150), "scam_front": rng.integers(1, 45),
               "mule_aged": rng.integers(400, 3000), "mule_patient": rng.integers(10, 600)}[cls]
        active = float(min(int(age), rng.integers(5, 40) + 50 * s))   # mules burn out within weeks
        pool = payers(int(rng.integers(3, 150) * (1 - 0.75 * s)) + 2, local=0.12 + 0.6 * s)   # victims all over India
        n = int(len(pool) * rng.uniform(0.8, 1.4))
        for _ in range(n):
            pid, st = pool[int(rng.integers(len(pool)))]
            amt = _round_amt(rng, 1000, 50000) if rng.random() < 0.7 - 0.45 * s else float(rng.integers(300, 30000))
            day = rng.uniform(0, active)
            inc.append((day, amt, pid, st, rng.random() < 0.95 - 0.45 * s))
            hold_days = rng.lognormal(math.log(25), 1.0) * 10 ** (3 * s) / 1440
            if rng.random() < 0.9:
                out.append(day - hold_days)    # sent onward, usually soon after
        out += list(rng.uniform(0, 90, int(rng.poisson(6 * s))))   # careful mules also spend normally
        if cls == "mule_aged":   # a few old genuine-looking payments before it was sold
            for _ in range(int(rng.poisson(4))):
                inc.append((rng.uniform(40, 90), float(rng.integers(100, 2000)), -1, home, False))
        # Most mule accounts are never reported before they are used.
        meta["reports"] = int(rng.choice([0, 0, 0, 0, 1, 2, 3, 6])) if s < 0.5 else int(rng.choice([0, 0, 0, 0, 0, 0, 1, 2]))
        if rng.random() < 0.12:
            meta["is_merchant"] = 1            # fake "merchant" onboarded with forged papers
        meta["s"] = s
    # night hours: careless mules run late, others mostly daytime (some people work night shifts)
    night_p = 0.38 - 0.32 * meta["s"] if "s" in meta else (0.04 if rng.random() > 0.05 else 0.3)
    meta["night"] = [rng.random() < night_p for _ in inc]
    meta["age"] = int(age)
    return inc, out, meta


def features(inc, out, meta):
    inc30 = [(d, a, p, s, nw) for (d, a, p, s, nw), _ in zip(inc, meta["night"]) if d <= 30]
    nights30 = [nt for (d, *_), nt in zip(inc, meta["night"]) if d <= 30]
    amts = [a for _, a, *_ in inc30]
    in_sum = sum(amts)
    payer_ids = {p for _, _, p, _, _ in inc30}
    new_payers = {p for _, _, p, _, nw in inc30 if nw}
    states = {s for _, _, _, s, _ in inc30}
    # money sent out in the same 30 days, approximated from payout count x average inflow
    out30 = sorted(d for d in out if 0 <= d <= 30)
    passthrough = min(2.0, (len(out30) * (np.mean(amts) if amts else 0)) / in_sum) if in_sum else 0.0
    holds = []
    out_sorted = sorted(out)
    for d, *_ in inc30[:400]:
        later = [o for o in out_sorted if o < d]          # days_ago smaller = later in time
        holds.append((d - max(later)) * 1440 if later else 90 * 1440)
    in7 = sum(1 for d, *_ in inc if d <= 7)
    weekly = len(inc) / (90 / 7)
    return [
        meta["age"],
        len(inc30),
        math.log10(1 + in_sum),
        len(payer_ids),
        len(states),
        len(new_payers) / max(1, len(payer_ids)),
        sum(1 for a in amts if a >= 1000 and a % 500 == 0) / max(1, len(amts)),
        math.log10(1 + float(np.median(amts))) if amts else 0.0,
        passthrough,
        math.log10(1 + float(np.median(holds))) if holds else math.log10(1 + 90 * 1440),
        sum(nights30) / max(1, len(nights30)),
        min(10.0, in7 / max(0.5, weekly)),
        meta["reports"],
        meta["is_merchant"],
    ]


# Population mix: roughly one in five receiving accounts in the set is a mule.
MIX = {"person": 3000, "new_person": 400, "family_forward": 250, "merchant": 1400, "new_merchant": 350,
       "landlord": 200, "freelancer": 300, "collector": 250, "mule": 1000, "scam_front": 250, "mule_aged": 250, "mule_patient": 250}


def population(seed=11, mix=MIX):
    rng = np.random.default_rng(seed)
    X, y, cls = [], [], []
    for c, n in mix.items():
        for _ in range(n):
            inc, out, meta = simulate(c, rng)
            label = int(c in MULE_CLASSES)
            if rng.random() < 0.01:
                label = 1 - label              # 1% wrong labels, as in real report-based labels
            X.append(features(inc, out, meta)); y.append(label); cls.append(c)
    return np.array(X, dtype=float), np.array(y), np.array(cls)
