/* Kavach risk engine — runs fully on-device (no message text leaves the phone).
 *
 * 1. Message model: multilingual char n-gram TF-IDF + calibrated linear model (SGD, Platt-scaled)
 *    (trained in model/train.py) -> P(scam) and the scam playbook.
 * 2. Transaction signals Paytm already has at the pay screen.
 * 3. Payee model: gradient-boosted trees (model/train_payee.py) score the
 *    receiving account's activity -> P(mule account).
 * 4. QR checks: name on the QR vs bank-verified name, fake shop QR, "scan to
 *    receive money" trick, unknown bank handle, look-alike letters.
 * 5. Decision model (model/train_decision.py): a logistic regression stacked on 1-4,
 *    trained on simulated payment sessions with sign constraints -> one risk score +
 *    the reasons, each reason being one learned weight x one signal. The 45-day pilot
 *    retrains it on labelled outcomes (reported fraud, cancelled payments).
 * All three models are needed: the engine refuses to score without them.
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

  // ---- decision model ----
  // The decision is made by a trained model (model/train_decision.py), stacked on the text and
  // payee models: a sign-constrained logistic regression over every signal below. The rules in
  // upi.js and here only measure signals; the learned weights decide how much each one counts.
  // There is no hand-set fallback: without decision_model.json Kavach gives no verdict.
  const logit = (p) => Math.log(p / (1 - p));
  let DM = null;
  function useDecision(dm) {
    if (!dm || !dm.w || typeof dm.b !== "number" || !dm.levels) throw new Error("Kavach: invalid decision model");
    DM = dm;
  }

  function assess(model, tx) {
    if (!DM) throw new Error("Kavach: decision model not loaded");
    if (!model) throw new Error("Kavach: text model not loaded");
    const W = DM.w;
    const msg = analyzeMessage(model, tx.message);
    const parts = [];
    // x = the measured signal; its part of the score = the learned weight x the signal.
    const add = (key, x, detail) => { const value = x ? (W[key] || 0) * x : 0; if (value) parts.push({ key, value, x, detail }); };

    if (msg) add("message", Math.max(-3, Math.min(4, logit(Math.min(0.995, Math.max(0.005, msg.pScam))))),
      { p: msg.pScam, type: msg.type });
    // NPCI ended person-to-person collect requests on 1 Oct 2025 (NPCI/UPI/OC/220/2025-26). Only
    // verified merchants may still send them, so a "request" from a person cannot be genuine.
    const p2pCollect = tx.isCollect && tx.payeeIsMerchant === false;
    add("p2pCollect", p2pCollect ? 1 : 0);
    add("collect", tx.isCollect && !p2pCollect ? 1 : 0);
    // Trusted: paid 3+ times, or the user tapped "This is safe" on an earlier warning.
    // Trust lowers the score but never switches checks off: strong signals together
    // (collect request, screen sharing, live call, scam reports) still reach "Stop".
    const trusted = tx.pastPaymentsToPayee >= 3 || !!tx.userTrusted;
    add("trustedPayee", trusted ? 1 : 0, { n: tx.pastPaymentsToPayee, marked: !!tx.userTrusted });
    add("newPayee", tx.pastPaymentsToPayee === 0 && !tx.userTrusted ? 1 : 0);
    // With the payee model, account age and reports are already among its features.
    if (tx.payeeMule != null) {
      const p = Math.min(0.995, Math.max(0.005, tx.payeeMule));
      add("payee", Math.max(-1, Math.min(4, logit(p))), { p: tx.payeeMule, ...(tx.payeeFacts || {}) });
    } else {
      add("youngPayee", tx.payeeAgeDays !== null && tx.payeeAgeDays <= 7 ? 1 : 0, { days: tx.payeeAgeDays });
      add("reports", tx.payeeReports > 0 ? Math.log2(1 + tx.payeeReports) : 0, { n: tx.payeeReports });
    }
    const q = tx.qr || {};
    add("qrName", q.nameMismatch ? 1 : 0, q.nameMismatch);
    add("fakeMerchant", q.fakeMerchant ? 1 : 0);
    const m = tx.mandate;
    // On a mandate, "receive" wording is worse than on a QR: it lets them take money again and again.
    add("receiveTrick", q.receiveTrick && !m ? 1 : 0);
    if (m) {
      const toPerson = tx.payeeIsMerchant === false;
      add("mandateP2P", toPerson ? 1 : 0);
      add("mandateReceive", q.receiveTrick ? 1 : 0);
      add("mandateCap", m.told != null && m.max >= 2000 && m.max >= 10 * m.told ? 1 : 0, { t: m.told, a: m.max });
      add("mandateRequest", m.requested && !toPerson ? 1 : 0);
    }
    add("unknownHandle", q.unknownHandle ? 1 : 0, { h: q.unknownHandle });
    add("lookalike", q.lookalike ? 1 : 0);
    const ratio = tx.amount / Math.max(1, tx.usualAmount);
    add("amountSpike", ratio > 3 ? Math.min(2.5 / 0.9, Math.log2(ratio / 3 + 1)) : 0, { x: ratio });
    add("onCall", tx.onCallMinutes > 0 ? 1 : 0, { m: tx.onCallMinutes });
    add("screenShare", tx.screenShare ? 1 : 0);
    add("nameMismatch", tx.nameMismatch ? 1 : 0);
    add("lateNight", tx.lateNight ? 1 : 0);

    const z = DM.b + parts.reduce((s, p) => s + p.value, 0);
    const risk = sigmoid(z);
    // Three steps, never a hard block: safe = pay silently, caution = one-tap confirm,
    // block = full warning with a 10-second pause. The user always decides.
    const level = risk >= DM.levels.block ? "block" : risk >= DM.levels.caution ? "caution" : "safe";
    parts.sort((a, b) => b.value - a.value);
    return { risk, level, msg, parts, ratio };
  }

  root.Kavach = { analyzeMessage, assess, payeeRisk, charWbNgrams, useDecision, decision: () => DM };
  if (typeof module !== "undefined") {
    useDecision(require("./decision_model.json"));    // Node (tests): load it beside this file
    module.exports = root.Kavach;
  }
})(typeof window !== "undefined" ? window : globalThis);
