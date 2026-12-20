"""Simulated payment sessions for training Kavach's decision model.

A session is one payment at the moment before the UPI PIN: the message that came
with it, the receiving account, the QR, the phone's state and the user's history
with the payee. No app publishes labelled sessions, so they are simulated from the
scam playbooks in public sources (I4C and RBI advisories, NPCI circulars, news
reports of digital arrest, KYC, refund, task-job and AutoPay frauds) and from
ordinary payment behaviour.

Two inputs are not simulated but come from Kavach's other models:
  * msg: the text model's out-of-fold P(scam) on real and template messages of the
    session's kind (never scored by a model that saw them in training);
  * payee: the payee model's P(mule) on simulated accounts from a population the
    payee model never saw.
So the decision model learns how far to trust each model's output, as it is.

Signals are partial on purpose: a scam session shows only some of its playbook's
signs (scammers vary their script), and normal sessions carry some risky-looking
ones (paying an electrician while on a call, a first big rent payment, a family
member helping over screen sharing), so no single sign decides on its own.
"""
import math
import numpy as np

FEATURES = ["message", "payee", "youngPayee", "reports", "qrName", "fakeMerchant", "receiveTrick",
            "unknownHandle", "lookalike", "p2pCollect", "collect", "newPayee", "trustedPayee",
            "amountSpike", "onCall", "screenShare", "nameMismatch", "lateNight",
            "mandateP2P", "mandateReceive", "mandateCap", "mandateRequest"]
NEGATIVE = {"trustedPayee"}            # the only sign allowed to lower risk

logit = lambda p: math.log(p / (1 - p))
msg_x = lambda p: max(-3.0, min(4.0, logit(min(0.995, max(0.005, p)))))
payee_x = lambda p: max(-1.0, min(4.0, logit(min(0.995, max(0.005, p)))))
spike_x = lambda ratio: min(2.5 / 0.9, math.log2(ratio / 3 + 1)) if ratio > 3 else 0.0

# kind: (share, is_scam, message kind or None, payee pool, {signal: probability}, amount ratio (lo, hi))
LEGIT = {
    "contact":      (25, None,      "person",   {"trusted": .9, "msg": .25, "onCall": .10, "late": .06}, (.3, 3)),
    "shop":         (20, None,      "merchant", {"trusted": .7, "msg": .03, "late": .04}, (.05, 1.5)),
    "new_shop":     (10, None,      "new_merchant", {"msg": .02, "unknownHandle": .01, "late": .03}, (.05, 2)),
    "first_person": (14, None,      "person",   {"msg": .3, "onCall": .2, "late": .05, "nameMismatch": .03}, (.3, 12)),
    "bill_collect": (6,  None,      "merchant", {"trusted": .5, "msg": .2, "collect": 1}, (.5, 6)),
    "autopay":      (8,  None,      "merchant", {"mandate": 1, "requested": .1, "capLegit": .04, "msg": .1}, (.5, 10)),
    "big_first":    (6,  None,      "landlord", {"msg": .1, "onCall": .15}, (8, 50)),
    "remote_help":  (.3, None,      "person",   {"trusted": .8, "screenShare": 1, "onCall": .7}, (.5, 4)),
    "unknown":      (9,  None,      None,       {"msg": .1, "merchantQr": .5, "unknownHandle": .03}, (.1, 4)),
}
SCAM = {
    "kyc_qr":        (12, "kyc_expiry",         "scam_front",   {"msg": .6, "qrName": .7, "nameMismatch": .8, "onCall": .3, "unknownHandle": .1}, (.02, 4)),
    "digital_arrest":(12, "digital_arrest",     "mule",         {"msg": .6, "nameMismatch": .5, "onCall": .85, "screenShare": .15}, (10, 150)),
    "refund":        (10, "refund_collect",     "mule",         {"msg": .6, "p2pCollect": .7, "shellCollect": .3, "receive": .6}, (2, 15)),
    "fake_care":     (8,  "customer_care",      "mule",         {"msg": .5, "screenShare": .75, "onCall": .8}, (2, 25)),
    "task_job":      (10, "job_task",           "mule",         {"msg": .75, "late": .2}, (1, 8)),
    "investment":    (8,  "investment",         "mule_patient", {"msg": .6}, (5, 80)),
    "sticker":       (8,  None,                 "scam_front",   {"fakeMerchant": .85, "qrName": .85}, (.05, 2)),
    "utility":       (8,  "utility_disconnect", "mule",         {"msg": .7, "nameMismatch": .8, "onCall": .5}, (1, 6)),
    "autopay_refund":(6,  "refund_collect",     "mule",         {"mandate": 1, "msg": .6, "mandateP2P": .7, "receive": .7, "onCall": .4}, (2, 15)),
    # a person asking for AutoPay as "monthly instalments", "loan EMI" or "rent": no refund wording
    "autopay_person":(3,  "investment",         "mule",         {"mandate": 1, "msg": .3, "mandateP2P": 1, "onCall": .3}, (1, 10)),
    "autopay_kyc":   (6,  "kyc_expiry",         None,           {"mandate": 1, "msg": .6, "cap": .7, "requested": .7, "merchantQr": 1}, (8, 40)),
    "fee":           (6,  "parcel_customs",     "mule",         {"msg": .7, "nameMismatch": .4, "onCall": .2}, (1, 20)),
    "quiet_mule":    (6,  None,                 "mule_aged",    {}, (.5, 10)),
    # a contact's account taken over, or a trusted payee turned mule: trust is not a free pass
    "takeover":      (4,  "refund_collect",     "mule_aged",    {"trusted": 1, "msg": .3, "screenShare": .5, "onCall": .7, "shellCollect": .5}, (2, 20)),
}
# Share of scam sessions that leave no message and use an account not yet in the directory
# (call-only scams, fresh mule accounts): they must still be caught from the other signs.
STEALTH = 0.25
PRIZE_SHARE = .5   # half of the "fee" sessions use prize wording instead of parcel wording


def sessions(n, seed, msg_pool, payee_pool, scam_rate=0.35):
    """msg_pool: {kind: array of P(scam)}; payee_pool: {pool: array of (p_mule, age_days, reports, is_merchant)}."""
    rng = np.random.default_rng(seed)
    def pick(table):
        keys = list(table); w = np.array([table[k][0] for k in keys], float)
        return keys[rng.choice(len(keys), p=w / w.sum())]
    X = np.zeros((n, len(FEATURES))); y = np.zeros(n, int); kinds = []
    for i in range(n):
        scam = rng.random() < scam_rate
        kind = pick(SCAM if scam else LEGIT)
        _, mkind, pool, pr, (lo, hi) = (SCAM if scam else LEGIT)[kind]
        flags = {k: rng.random() < v for k, v in pr.items() if k != "late"}   # each sign drawn once
        stealth = scam and rng.random() < STEALTH
        if stealth: flags["msg"] = False; pool = None
        has = lambda k: flags.get(k, False)
        f = dict.fromkeys(FEATURES, 0.0)
        # message: the text model's out-of-fold score on a message of this kind
        if has("msg"):
            mk = mkind if scam else "legit"
            if scam and kind == "fee" and rng.random() < PRIZE_SHARE: mk = "prize"
            f["message"] = msg_x(float(rng.choice(msg_pool[mk])))
        # payee: known with the payee model (70%), known by age and reports only (15%), not in the directory (15%)
        mandate = has("mandate")
        if has("p2pCollect"): flags["shellCollect"] = False
        merchant = pool in ("merchant", "new_merchant") or has("merchantQr") or has("shellCollect") or (mandate and not has("mandateP2P"))
        if pool is not None:
            p, age, rep, _ = payee_pool[pool][rng.integers(len(payee_pool[pool]))]
            u = rng.random()
            if u < .70: f["payee"] = payee_x(p)
            elif u < .85:
                f["youngPayee"] = float(age <= 7); f["reports"] = math.log2(1 + rep)
        trusted = has("trusted")
        f["trustedPayee"] = float(trusted)
        f["newPayee"] = float(not trusted)
        f["qrName"] = float(has("qrName")); f["fakeMerchant"] = float(has("fakeMerchant"))
        f["unknownHandle"] = float(has("unknownHandle")); f["lookalike"] = float(scam and rng.random() < .05)
        receive = has("receive")
        if has("p2pCollect"): f["p2pCollect"] = 1.0; flags["shellCollect"] = False
        elif has("collect") or has("shellCollect"): f["collect"] = 1.0
        if mandate:
            p2p = has("mandateP2P")
            f["mandateP2P"] = float(p2p)
            f["mandateReceive"] = float(receive)
            f["mandateCap"] = float(has("cap") or has("capLegit"))
            f["mandateRequest"] = float(has("requested") and not p2p)
        else:
            f["receiveTrick"] = float(receive)
        ratio = math.exp(rng.uniform(math.log(lo), math.log(hi)))
        f["amountSpike"] = spike_x(ratio)
        f["onCall"] = float(has("onCall")); f["screenShare"] = float(has("screenShare"))
        f["nameMismatch"] = float(has("nameMismatch") and not merchant)
        f["lateNight"] = float(rng.random() < (pr.get("late", .15 if scam else .05)))
        X[i] = [f[k] for k in FEATURES]; y[i] = int(scam); kinds.append(kind)
        # 1% of labels are wrong, as with report-based labels
        if rng.random() < .01: y[i] = 1 - y[i]
    return X, y, np.array(kinds)
