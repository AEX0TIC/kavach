// UPI AutoPay (e-mandates): reading upi://mandate links and the ways they are abused.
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
const now = new Date("2026-12-20T14:00:00");

const score = (upi, ctx = {}) => {
  const b = Upi.buildTx(Upi.parseUpi(Upi.makeUpi(upi)), { db, payeeModel, fromQr: true, now, ...ctx });
  return { b, r: Kavach.assess(model, b.tx) };
};
const keys = (r) => r.parts.map((p) => p.key);

const GYM = { vpa: "cultfit.payments@icici", name: "cult.fit", amount: 1499, merchantCode: "7997", mandate: { recur: "MONTHLY", end: "2027-12-31" } };
const BESCOM = { vpa: "bescom.billdesk@hdfcbank", name: "BESCOM", amount: 5000, merchantCode: "4900", mandate: { recur: "ASPRESENTED" } };
const NETFLIX = { vpa: "netflix.upi@icici", name: "Netflix", amount: 649, merchantCode: "4899", mandate: { recur: "MONTHLY" } };
const SIP = { vpa: "mfsip.collect@hdfcbank", name: "Mutual Fund SIP", amount: 5000, merchantCode: "6211", mandate: { recur: "MONTHLY" } };
const REFUND = { vpa: "refund.desk2291@ibl", name: "Refund Desk", amount: 4999, note: "Approve AutoPay to receive your refund of Rs 4999", mandate: { recur: "MONTHLY" } };
const KYC = { vpa: "kycverify.desk@ybl", name: "KYC Verification", amount: 15000, merchantCode: "7399",
  note: "Approve Rs 1 AutoPay to complete KYC. Account blocked today otherwise", mandate: { recur: "ASPRESENTED" } };

test("parse: upi://mandate links carry the cap, frequency and validity", () => {
  const m = Upi.parseUpi("upi://mandate?pa=cultfit.payments@icici&pn=cult.fit&am=1499.00&amrule=MAX&recur=MONTHLY&validitystart=01012027&validityend=31122027&mc=7997&cu=INR");
  assert.deepEqual(m.mandate, { max: 1499, rule: "MAX", recur: "MONTHLY", start: "2027-01-01", end: "2027-12-31" });
  assert.equal(m.amount, 1499);
  assert.equal(Upi.parseUpi("upi://pay?pa=hemlata.shah62@oksbi").mandate, null, "a normal QR has no mandate");
});

test("parse: a mandate must say how much it may take; odd fields fall back safely", () => {
  assert.equal(Upi.parseUpi("upi://mandate?pa=cultfit.payments@icici&recur=MONTHLY"), null, "no amount");
  assert.equal(Upi.parseUpi("upi://mandate?pa=cultfit.payments@icici&am=0&recur=MONTHLY"), null, "zero amount");
  const odd = Upi.parseUpi("upi://mandate?pa=cultfit.payments@icici&am=500&recur=EVERYHOUR&amrule=weird&validityend=2027");
  assert.equal(odd.mandate.recur, "ASPRESENTED", "unknown frequency is treated as 'whenever they ask'");
  assert.equal(odd.mandate.rule, "MAX");
  assert.equal(odd.mandate.end, "");
  assert.equal(Upi.parseUpi("upi://mandate?pa=x@ybl&am=500&cu=USD"), null, "not rupees");
});

test("parse: makeUpi and parseUpi round-trip a mandate", () => {
  const link = Upi.makeUpi(GYM);
  assert.match(link, /^upi:\/\/mandate\?/);
  const m = Upi.parseUpi(link);
  assert.equal(m.vpa, GYM.vpa);
  assert.deepEqual(m.mandate, { max: 1499, rule: "MAX", recur: "MONTHLY", start: "", end: "2027-12-31" });
});

test("genuine AutoPay from businesses gets no warning", () => {
  for (const [name, upi] of [["gym", GYM], ["electricity", BESCOM], ["streaming", NETFLIX], ["SIP", SIP]]) {
    const { r } = score(upi);
    assert.equal(r.level, "safe", `${name}: ${r.risk.toFixed(2)} ${keys(r)}`);
    assert.ok(!keys(r).some((k) => k.startsWith("mandate")), name);
  }
});

test("AutoPay 'refund' from a person is stopped, with both AutoPay reasons", () => {
  const { r } = score(REFUND);
  assert.equal(r.level, "block");
  assert.ok(keys(r).includes("mandateP2P"));
  assert.ok(keys(r).includes("mandateReceive"));
  assert.ok(!keys(r).includes("receiveTrick"), "the stronger AutoPay version replaces the QR one");
});

test("'approve Rs 1' on an AutoPay that can take Rs 15,000 is stopped", () => {
  const { b, r } = score(KYC);
  assert.equal(b.tx.mandate.told, 1);
  assert.equal(r.level, "block");
  const cap = r.parts.find((p) => p.key === "mandateCap");
  assert.deepEqual(cap.detail, { t: 1, a: 15000 });
});

test("mandate cap signal: only when the cap is far above what was said", () => {
  const base = { vpa: "quickserv.pay@ybl", name: "QuickServ", merchantCode: "7399", mandate: { recur: "MONTHLY" } };
  const has = (amount, note) => keys(score({ ...base, amount, note }).r).includes("mandateCap");
  assert.ok(has(15000, "Rs 1 verification"));
  assert.ok(has(2000, "Pay ₹200 only"));
  assert.ok(!has(1499, "Rs 1 verification"), "small caps are left alone");
  assert.ok(!has(5000, "Plan Rs 4,999 a month"), "cap matches what was said");
  assert.ok(!has(15000, ""), "nothing was said");
});

test("an AutoPay the user did not start adds a mild reason, not a block on its own", () => {
  const { r } = score(GYM, { mandateRequested: true });
  assert.ok(keys(r).includes("mandateRequest"));
  assert.equal(r.level, "safe");
  const person = score({ vpa: "anil.k1987@okaxis", name: "Anil Kumar", amount: 2000, mandate: { recur: "MONTHLY" } }, { mandateRequested: true }).r;
  assert.ok(!keys(person).includes("mandateRequest"), "not counted twice when the person signal already fires");
  assert.notEqual(person.level, "safe");
});

test("told amounts are read from notes and messages in common forms", () => {
  assert.deepEqual(Upi.toldAmounts("Pay Rs 1 now, then ₹2,500 later or INR 10.50"), [1, 2500, 10.5]);
  assert.deepEqual(Upi.toldAmounts("सिर्फ 1 रुपये का वेरिफिकेशन"), [1]);
  assert.deepEqual(Upi.toldAmounts("no money talk here, 12 items"), []);
});

test("NPCI: approving a mandate moves no money, so only the per-payment limit applies", () => {
  const gym = Upi.parseUpi(Upi.makeUpi(GYM)), a = db.accounts[GYM.vpa];
  const fullDay = [{ vpa: "hemlata.shah62@oksbi", amt: 100000, at: now.toISOString() }];
  assert.equal(Upi.checkLimits(1499, gym, a, fullDay, db.accounts, now), null, "daily limit used up, mandate still allowed");
  assert.equal(Upi.checkLimits(100001, gym, a, [], db.accounts, now).code, "tx");
});

test("NPCI: debits up to Rs 15,000 skip the PIN, Rs 1 lakh for mutual funds and insurance", () => {
  assert.equal(score(GYM).b.tx.mandate.pinFree, 15000);
  assert.equal(score(SIP).b.tx.mandate.pinFree, 100000);
  assert.equal(score({ ...SIP, merchantCode: "6300" }).b.tx.mandate.pinFree, 100000);
});

test("a normal payment is unchanged by the AutoPay code", () => {
  const { b, r } = score({ vpa: "refund.desk2291@ibl", name: "Refund Desk", amount: 4999, note: "Scan to receive your refund" });
  assert.equal(b.tx.mandate, null);
  assert.ok(keys(r).includes("receiveTrick"));
  assert.ok(!keys(r).some((k) => k.startsWith("mandate")));
});
