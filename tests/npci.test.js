// NPCI rules: transaction limits, the end of P2P collect requests, PIN length.
// Run from the repo root: node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const WEB = path.join(__dirname, "..", "web");
const Kavach = require(path.join(WEB, "kavach.js"));
global.Kavach = Kavach;
const Upi = require(path.join(WEB, "upi.js"));
const model = require(path.join(WEB, "model.json"));
const payeeModel = require(path.join(WEB, "payee_model.json"));
const db = require(path.join(WEB, "upi_db.json"));
const A = db.accounts;
const LAKH = 100000;
const now = new Date("2026-12-20T12:00:00");
const hoursAgo = (h) => new Date(now.getTime() - h * 3600 * 1000).toISOString();
const mummy = { vpa: "hemlata.shah62@oksbi" }, papa = { vpa: "rajesh.shah1965@okicici" }, kirana = { vpa: "paytmqr2810050501011ks7@paytm" };
const hospital = { kind: "merchant", mcc: "8062" }, broker = { kind: "merchant", mcc: "6211" }, jeweller = { kind: "merchant", mcc: "5944" };

test("limits: people Rs 1 lakh, ordinary shops Rs 1 lakh, listed merchant categories more", () => {
  assert.deepEqual(Upi.limitFor(mummy, A[mummy.vpa]), { kind: "p2p", perTx: LAKH, perDay: LAKH });
  assert.deepEqual(Upi.limitFor(kirana, A[kirana.vpa]), { kind: "merchant", perTx: LAKH, perDay: LAKH });
  assert.deepEqual(Upi.limitFor({ vpa: "h@icici" }, hospital), { kind: "health", perTx: 5 * LAKH, perDay: 5 * LAKH });
  assert.deepEqual(Upi.limitFor({ vpa: "b@icici" }, broker), { kind: "capital", perTx: 5 * LAKH, perDay: 10 * LAKH });
  assert.deepEqual(Upi.limitFor({ vpa: "j@icici" }, jeweller), { kind: "jewellery", perTx: 2 * LAKH, perDay: 6 * LAKH });
  for (const mcc of ["6300", "4511", "9311", "8211"]) assert.equal(Upi.limitFor({ vpa: "x@icici" }, { kind: "merchant", mcc }).perTx, 5 * LAKH, mcc);
});

test("limits: a merchant code in a QR does not raise the limit of a personal account", () => {
  const fake = { vpa: "sharmakirana.store@axl", merchantCode: "8062" };
  assert.equal(Upi.limitFor(fake, A[fake.vpa]).kind, "p2p");
  assert.equal(Upi.limitFor({ vpa: "unknown@ybl", merchantCode: "6211" }, undefined).kind, "p2p");
});

test("limits: one payment above the limit is refused, exactly the limit is allowed", () => {
  assert.equal(Upi.checkLimits(LAKH, mummy, A[mummy.vpa], [], A, now), null);
  assert.deepEqual(Upi.checkLimits(LAKH + 1, mummy, A[mummy.vpa], [], A, now), { code: "tx", max: LAKH, kind: "p2p" });
  assert.equal(Upi.checkLimits(4.5 * LAKH, { vpa: "h@icici" }, hospital, [], { "h@icici": hospital }, now), null);
  assert.equal(Upi.checkLimits(5 * LAKH + 1, { vpa: "h@icici" }, hospital, [], { "h@icici": hospital }, now).code, "tx");
});

test("limits: the Rs 1 lakh a day is shared by people and ordinary shops, over a rolling 24 hours", () => {
  const hist = [{ vpa: papa.vpa, amt: 60000, at: hoursAgo(3) }, { vpa: kirana.vpa, amt: 30000, at: hoursAgo(5) }];
  assert.equal(Upi.checkLimits(10000, mummy, A[mummy.vpa], hist, A, now), null);
  assert.deepEqual(Upi.checkLimits(10001, mummy, A[mummy.vpa], hist, A, now), { code: "day", max: LAKH, used: 90000, kind: "p2p" });
  const old = [{ vpa: papa.vpa, amt: 90000, at: hoursAgo(25) }];
  assert.equal(Upi.checkLimits(LAKH, mummy, A[mummy.vpa], old, A, now), null, "payments older than 24 hours do not count");
});

test("limits: category payments have their own daily limit", () => {
  const accounts = { ...A, "b@icici": broker };
  const hist = [{ vpa: papa.vpa, amt: 95000, at: hoursAgo(1) },
    { vpa: "b@icici", amt: 3 * LAKH, at: hoursAgo(2) }, { vpa: "b@icici", amt: 3 * LAKH, at: hoursAgo(4) }];
  assert.equal(Upi.checkLimits(4 * LAKH, { vpa: "b@icici" }, broker, hist, accounts, now), null, "P2P spending does not use the broker limit; 6 + 4 = 10 lakh is allowed");
  assert.deepEqual(Upi.checkLimits(4 * LAKH + 1, { vpa: "b@icici" }, broker, hist, accounts, now),
    { code: "day", max: 10 * LAKH, used: 6 * LAKH, kind: "capital" }, "one rupee over 10 lakh a day is refused");
});

test("limits: 20 payments to people in 24 hours", () => {
  const hist = Array.from({ length: 20 }, (_, i) => ({ vpa: papa.vpa, amt: 10, at: hoursAgo(i * 0.5) }));
  assert.deepEqual(Upi.checkLimits(10, mummy, A[mummy.vpa], hist, A, now), { code: "count", max: 20, kind: "p2p" });
  assert.equal(Upi.checkLimits(10, kirana, A[kirana.vpa], hist, A, now), null, "the count is for P2P only");
});

const tx = (extra) => ({ message: "", amount: 4999, usualAmount: 600, pastPaymentsToPayee: 0, payeeAgeDays: 400, payeeReports: 0,
  isCollect: false, onCallMinutes: 0, screenShare: false, nameMismatch: false, lateNight: false, ...extra });

test("collect requests: from a person since 1 Oct 2025 is its own, strong reason", () => {
  const r = Kavach.assess(model, tx({ isCollect: true, payeeIsMerchant: false }));
  assert.equal(r.parts[0].key, "p2pCollect");
  assert.ok(!r.parts.some((p) => p.key === "collect"));
  assert.notEqual(r.level, "safe");
  const withRefund = Kavach.assess(model, tx({ isCollect: true, payeeIsMerchant: false, message: "Approve the request to receive your refund" }));
  assert.equal(withRefund.level, "block");
});

test("collect requests: from a verified merchant keep the old, milder weight", () => {
  const r = Kavach.assess(model, tx({ isCollect: true, payeeIsMerchant: true, pastPaymentsToPayee: 5 }));
  assert.ok(r.parts.some((p) => p.key === "collect"));
  assert.ok(!r.parts.some((p) => p.key === "p2pCollect"));
  const unknown = Kavach.assess(model, tx({ isCollect: true }));   // merchant status unknown: old behaviour
  assert.ok(unknown.parts.some((p) => p.key === "collect"));
});

test("collect requests: the app marks people and merchants correctly", () => {
  const ctx = { db, payeeModel, isCollect: true };
  assert.equal(Upi.buildTx(Upi.parseUpi("upi://pay?pa=refund.desk2291@ibl"), ctx).tx.payeeIsMerchant, false);
  assert.equal(Upi.buildTx(Upi.parseUpi("upi://pay?pa=paytmqr2810050501011ks7@paytm"), ctx).tx.payeeIsMerchant, true);
  assert.equal(Upi.buildTx(Upi.parseUpi("upi://pay?pa=sharmakirana.store@axl&mc=5411"), ctx).tx.payeeIsMerchant, false, "swapped sticker");
});

test("UPI PIN is 4 or 6 digits; a QR with am=0 asks the user for the amount", () => {
  assert.deepEqual(Upi.NPCI.pinLengths, [4, 6]);
  const q = Upi.parseUpi("upi://pay?pa=hemlata.shah62@oksbi&am=0.00");
  assert.ok(q && !q.amount);
  assert.equal(Upi.NPCI.p2pCollectEnd, "2025-10-01");
});
