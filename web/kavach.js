/* Kavach risk engine — runs fully on-device (no message text leaves the phone).
 *
 * 1. Message model: multilingual char n-gram TF-IDF + calibrated linear model (SGD, Platt-scaled)
 *    (trained in model/train.py) -> P(scam) and the scam playbook.
 * 2. Transaction signals Paytm already has at the pay screen.
 * 3. Payee model: gradient-boosted trees (model/train_payee.py) score the
 *    receiving account's activity -> P(mule account).
 * 4. QR checks: name on the QR vs bank-verified name, fake shop QR, "scan to
 *    receive money" trick, unknown bank handle, look-alike letters.
 * 5. Fusion: weighted sum in log-odds space -> one risk score + reasons.
 * Fusion weights are hand-set priors; the 45-day pilot learns them from
 * labelled outcomes (reported fraud, cancelled payments).
 */
(function (root) {
  "use strict";

  // ---- 1. message model (exact port of sklearn char_wb + sublinear TF-IDF) ----
  function charWbNgrams(text, minN, maxN) {
    const out = [];
    const words = text.toLowerCase().replace(/\s\s+/g, " ").split(/\s+/).filter(Boolean);
    for (const raw of words) {
      const w = " " + raw + " ";
      const L = [...w].length, chars = [...w];
      for (let n = minN; n <= maxN; n++) {
        let off = 0;
        out.push(chars.slice(off, off + n).join(""));
        while (off + n < L) { off++; out.push(chars.slice(off, off + n).join("")); }
        if (off === 0) break;
      }
    }
    return out;
  }

  function vectorize(model, text) {
    const tf = new Map();
    for (const g of charWbNgrams(text, model.ngram[0], model.ngram[1])) {
      const i = model.vocab[g];
      if (i !== undefined) tf.set(i, (tf.get(i) || 0) + 1);
    }
    let norm = 0;
    for (const [i, c] of tf) { const v = (1 + Math.log(c)) * model.idf[i]; tf.set(i, v); norm += v * v; }
    norm = Math.sqrt(norm) || 1;
    for (const [i, v] of tf) tf.set(i, v / norm);
    return tf;
  }

  const dot = (w, x) => { let s = 0; for (const [i, v] of x) s += w[i] * v; return s; };
  const sigmoid = (z) => 1 / (1 + Math.exp(-z));

  function analyzeMessage(model, text) {
    if (!text || !text.trim()) return null;
    const x = vectorize(model, text);
    if (x.size === 0) return null;
    const pScam = sigmoid(dot(model.scam.coef, x) + model.scam.intercept);
    const z = model.type.coef.map((w, k) => dot(w, x) + model.type.intercept[k]);
    const m = Math.max(...z), e = z.map((v) => Math.exp(v - m)), s = e.reduce((a, b) => a + b, 0);
    let best = 0; e.forEach((v, k) => { if (v > e[best]) best = k; });
    return { pScam, type: model.type.classes[best], typeConf: e[best] / s };
  }

  // ---- payee model: gradient-boosted trees over the receiving account's features ----
  function payeeRisk(pm, f) {
    if (!pm || !f) return null;
    let raw = pm.init;
    for (const t of pm.trees) {
      let i = 0;
      while (t.l[i] !== -1) i = f[t.f[i]] <= t.t[i] ? t.l[i] : t.r[i];
      raw += pm.lr * t.v[i];
    }
    return 1 / (1 + Math.exp(-raw));
  }

  // ---- signal fusion ----
  const logit = (p) => Math.log(p / (1 - p));
  const W = {
    base: -3.2,
    message: 1.0,            // multiplied by logit(P(scam)), clipped
    collect: 1.6,            // pull request: user is being asked to approve a debit
    p2pCollect: 3.5,         // collect request from a person: NPCI stopped these on 1 Oct 2025, so it is fake
    newPayee: 0.8,
    youngPayee: 1.1,         // VPA created in the last 7 days
    reports: 0.55,           // per log2(1+community reports)
    amountSpike: 0.9,        // per doubling above the user's usual payment
    onCall: 1.4,             // live call while paying (digital arrest / fake care)
    screenShare: 2.2,        // screen-sharing / remote-access app running
    nameMismatch: 1.2,       // claims to be a business/govt, VPA is a personal number
    lateNight: 0.4,
    trustedPayee: -2.0,      // paid this payee many times before
    payee: 0.8,              // multiplied by logit(P(mule)), clipped to [-1, 4]
    qrName: 1.8,             // QR name differs from the bank-verified name on a personal account
    fakeMerchant: 1.2,       // shop QR (merchant code) that pays a personal account
    receiveTrick: 1.6,       // QR/note promises money "to receive"
    unknownHandle: 0.8,      // @handle that no UPI bank or app issues
    lookalike: 1.5,          // look-alike letters from another script in the name
    // UPI AutoPay (mandates). A genuine mandate from a business the user chose scores nothing extra.
    mandateP2P: 3.0,         // AutoPay set up by a person: AutoPay is for registered merchants
    mandateReceive: 2.4,     // "approve AutoPay to get your refund": a mandate only ever takes money
    mandateCap: 1.8,         // told "Rs 1", but the mandate may take ten times that or more
    mandateRequest: 1.2,     // arrived as a link or request; real ones start in the company's own app
  };

  function assess(model, tx) {
    const msg = analyzeMessage(model, tx.message);
    const parts = [];
    const add = (key, value, detail) => { if (value) parts.push({ key, value, detail }); };

    if (msg) add("message", W.message * Math.max(-3, Math.min(4, logit(Math.min(0.995, Math.max(0.005, msg.pScam))))),
      { p: msg.pScam, type: msg.type });
    // NPCI ended person-to-person collect requests on 1 Oct 2025 (NPCI/UPI/OC/220/2025-26). Only
    // verified merchants may still send them, so a "request" from a person cannot be genuine.
    const p2pCollect = tx.isCollect && tx.payeeIsMerchant === false;
    add("p2pCollect", p2pCollect ? W.p2pCollect : 0);
    add("collect", tx.isCollect && !p2pCollect ? W.collect : 0);
    // Trusted: paid 3+ times, or the user tapped "This is safe" on an earlier warning.
    // Trust lowers the score but never switches checks off: strong signals together
    // (collect request, screen sharing, live call, scam reports) still reach "Stop".
    const trusted = tx.pastPaymentsToPayee >= 3 || !!tx.userTrusted;
    add("trustedPayee", trusted ? W.trustedPayee : 0, { n: tx.pastPaymentsToPayee, marked: !!tx.userTrusted });
    add("newPayee", tx.pastPaymentsToPayee === 0 && !tx.userTrusted ? W.newPayee : 0);
    // With the payee model, account age and reports are already among its features.
    if (tx.payeeMule != null) {
      const p = Math.min(0.995, Math.max(0.005, tx.payeeMule));
      add("payee", W.payee * Math.max(-1, Math.min(4, logit(p))), { p: tx.payeeMule, ...(tx.payeeFacts || {}) });
    } else {
      add("youngPayee", tx.payeeAgeDays !== null && tx.payeeAgeDays <= 7 ? W.youngPayee : 0, { days: tx.payeeAgeDays });
      add("reports", tx.payeeReports > 0 ? W.reports * Math.log2(1 + tx.payeeReports) : 0, { n: tx.payeeReports });
    }
    const q = tx.qr || {};
    add("qrName", q.nameMismatch ? W.qrName : 0, q.nameMismatch);
    add("fakeMerchant", q.fakeMerchant ? W.fakeMerchant : 0);
    const m = tx.mandate;
    // On a mandate, "receive" wording is worse than on a QR: it lets them take money again and again.
    add("receiveTrick", q.receiveTrick && !m ? W.receiveTrick : 0);
    if (m) {
      const toPerson = tx.payeeIsMerchant === false;
      add("mandateP2P", toPerson ? W.mandateP2P : 0);
      add("mandateReceive", q.receiveTrick ? W.mandateReceive : 0);
      add("mandateCap", m.told != null && m.max >= 2000 && m.max >= 10 * m.told ? W.mandateCap : 0, { t: m.told, a: m.max });
      add("mandateRequest", m.requested && !toPerson ? W.mandateRequest : 0);
    }
    add("unknownHandle", q.unknownHandle ? W.unknownHandle : 0, { h: q.unknownHandle });
    add("lookalike", q.lookalike ? W.lookalike : 0);
    const ratio = tx.amount / Math.max(1, tx.usualAmount);
    add("amountSpike", ratio > 3 ? Math.min(2.5, W.amountSpike * Math.log2(ratio / 3 + 1)) : 0, { x: ratio });
    add("onCall", tx.onCallMinutes > 0 ? W.onCall : 0, { m: tx.onCallMinutes });
    add("screenShare", tx.screenShare ? W.screenShare : 0);
    add("nameMismatch", tx.nameMismatch ? W.nameMismatch : 0);
    add("lateNight", tx.lateNight ? W.lateNight : 0);

    const z = W.base + parts.reduce((s, p) => s + p.value, 0);
    const risk = sigmoid(z);
    // Three steps, never a hard block: safe = pay silently, caution = one-tap confirm,
    // block = full warning with a 10-second pause. The user always decides.
    const level = risk >= 0.7 ? "block" : risk >= 0.35 ? "caution" : "safe";
    parts.sort((a, b) => b.value - a.value);
    return { risk, level, msg, parts, ratio };
  }

  root.Kavach = { analyzeMessage, assess, payeeRisk, charWbNgrams, W };
  if (typeof module !== "undefined") module.exports = root.Kavach;
})(typeof window !== "undefined" ? window : globalThis);
