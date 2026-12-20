// The decision model: Kavach's verdict comes from a trained model stacked on the text and payee models.
// Run from the repo root: node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const WEB = path.join(__dirname, "..", "web");
const Kavach = require(path.join(WEB, "kavach.js"));
const model = require(path.join(WEB, "model.json"));
const dm = require(path.join(WEB, "decision_model.json"));

// A copy of the engine as a browser page gets it: no decision model until the app loads one.
const fresh = () => { const ctx = {}; vm.runInNewContext(fs.readFileSync(path.join(WEB, "kavach.js"), "utf8"), { globalThis: ctx, Math, Map, Error }); return ctx.Kavach; };
const tx = { message: "Your KYC expired, update now or account blocked", amount: 4999, usualAmount: 600, pastPaymentsToPayee: 0,
  payeeAgeDays: 3, payeeReports: 2, isCollect: false, onCallMinutes: 10, screenShare: false, nameMismatch: true, lateNight: false };

test("no decision model, no verdict: there is no hand-set fallback", () => {
  const K = fresh();
  assert.throws(() => K.assess(model, tx), /decision model not loaded/);
  assert.throws(() => K.useDecision({ w: {} }), /invalid decision model/);
  K.useDecision(dm);
  assert.equal(K.assess(model, tx).level, Kavach.assess(model, tx).level);
});

test("no text model, no verdict", () => {
  assert.throws(() => Kavach.assess(null, tx), /text model not loaded/);
});

test("learned weights keep their signs: warning signs only raise risk, trust only lowers it", () => {
  for (const [k, w] of Object.entries(dm.w)) {
    if (k === "trustedPayee") assert.ok(w <= 0, k); else assert.ok(w >= 0, k);
  }
  assert.ok(dm.w.trustedPayee < 0, "trust is learned to matter");
});

test("every signal the engine measures has a learned weight, and nothing else", () => {
  const seen = new Set();
  const all = { ...tx, message: "Enter your UPI PIN to receive the refund", isCollect: true, payeeIsMerchant: false, screenShare: true,
    lateNight: true, amount: 90000, qr: { nameMismatch: { qr: "a", bank: "b" }, fakeMerchant: true, receiveTrick: true, unknownHandle: "x", lookalike: true },
    mandate: { max: 15000, told: 1, requested: true } };
  for (const t of [all, { ...all, payeeIsMerchant: true }, { ...all, userTrusted: true, mandate: null }, { ...all, payeeMule: 0.9 }])
    for (const p of Kavach.assess(model, t).parts) seen.add(p.key);
  for (const k of seen) assert.ok(k in dm.w, `${k} has no learned weight`);
  assert.deepEqual(Object.keys(dm.w).sort(), [...dm.features].sort());
});

test("each reason on screen is the learned weight times the measured signal", () => {
  const r = Kavach.assess(model, tx);
  for (const p of r.parts) assert.ok(Math.abs(p.value - dm.w[p.key] * p.x) < 1e-12, p.key);
  const z = dm.b + r.parts.reduce((s, p) => s + p.value, 0);
  assert.ok(Math.abs(r.risk - 1 / (1 + Math.exp(-z))) < 1e-12);
});

test("on unseen simulated sessions the learned model beats the old hand-set weights", () => {
  const { learned, hand_set } = dm.eval;
  assert.ok(learned.auc > hand_set.auc, "AUC");
  assert.ok(learned.scams_stopped > hand_set.scams_stopped, "scams stopped");
  assert.ok(learned.normal_flagged < hand_set.normal_flagged, "normal payments flagged");
  assert.ok(dm.eval.test_sessions >= 20000);
});
