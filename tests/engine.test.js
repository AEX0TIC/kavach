// Engine tests: message model, payee model, signal fusion, QR parsing and UI text.
// Run from the repo root:  node --test tests
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const WEB = path.join(__dirname, "..", "web");
const Kavach = require(path.join(WEB, "kavach.js"));
global.Kavach = Kavach;                       // upi.js looks for it on the global object
const Upi = require(path.join(WEB, "upi.js"));
require(path.join(WEB, "i18n.js"));
const T = globalThis.KavachText;
const model = require(path.join(WEB, "model.json"));
const payeeModel = require(path.join(WEB, "payee_model.json"));
const db = require(path.join(WEB, "upi_db.json"));

const pScam = (text) => Kavach.analyzeMessage(model, text).pScam;

test("scam messages are flagged", () => {
  const scams = [
    "Dear customer your SBI KYC has expired, account will be blocked today. Update now: http://sbi-kyc.in",
    "This is CBI officer. Your Aadhaar is linked to a drugs parcel. You are under digital arrest, transfer money to verify",
    "You have received a refund of Rs 4999. Enter your UPI PIN to receive the money",
    "प्रिय ग्राहक आपका KYC समाप्त हो गया है, खाता बंद हो जाएगा। तुरंत लिंक पर क्लिक करें",
    "Congratulations! You won KBC lottery Rs 25 lakh. Pay Rs 5000 processing fee to claim",
  ];
  for (const s of scams) assert.ok(pScam(s) > 0.5, `missed: ${s} (${pScam(s).toFixed(2)})`);
});

test("normal messages pass", () => {
  const legit = [
    "Your OTP for login is 482913. Do not share it with anyone.",
    "Rent for December sent, please confirm when you get it",
    "Reached office, will call you in the evening",
    "Rs 1,240 paid to BESCOM for your electricity bill. Thank you.",
  ];
  for (const s of legit) assert.ok(pScam(s) < 0.5, `false alarm: ${s} (${pScam(s).toFixed(2)})`);
});

test("message model picks the scam type", () => {
  const r = Kavach.analyzeMessage(model, "Your KYC has expired, your bank account will be blocked. Click the link to update KYC");
  assert.equal(r.type, "kyc_expiry");
  assert.ok(model.type.classes.includes(r.type));
});

test("empty message gives no message score", () => {
  assert.equal(Kavach.analyzeMessage(model, ""), null);
  assert.equal(Kavach.analyzeMessage(model, "   "), null);
});

test("model file is consistent", () => {
  const n = model.idf.length;
  assert.equal(Object.keys(model.vocab).length, n);
  assert.equal(model.scam.coef.length, n);
  assert.equal(model.type.coef.length, model.type.classes.length);
  for (const row of model.type.coef) assert.equal(row.length, n);
});

test("payee model returns a probability for every demo account", () => {
  for (const [vpa, a] of Object.entries(db.accounts)) {
    if (!a.f) continue;
    const p = Kavach.payeeRisk(payeeModel, a.f);
    assert.ok(p >= 0 && p <= 1, `${vpa}: ${p}`);
  }
});

const baseTx = { message: "", amount: 500, usualAmount: 600, pastPaymentsToPayee: 5, payeeAgeDays: 900,
  payeeReports: 0, isCollect: false, onCallMinutes: 0, screenShare: false, nameMismatch: false, lateNight: false };

test("a trusted, ordinary payment is safe", () => {
  assert.equal(Kavach.assess(model, baseTx).level, "safe");
});

test("collect request + screen sharing + call + scam text is stopped", () => {
  const r = Kavach.assess(model, { ...baseTx, pastPaymentsToPayee: 0, payeeAgeDays: 2, payeeReports: 6,
    isCollect: true, screenShare: true, onCallMinutes: 12, amount: 25000,
    message: "Enter your UPI PIN to receive the refund of Rs 4999" });
  assert.equal(r.level, "block");
  assert.ok(r.parts.length > 0 && r.parts[0].value >= r.parts[r.parts.length - 1].value);
});

test("trust lowers the score but strong signals still stop the payment", () => {
  const strong = { ...baseTx, userTrusted: true, isCollect: true, screenShare: true, onCallMinutes: 5 };
  assert.notEqual(Kavach.assess(model, strong).level, "safe");
  assert.equal(Kavach.assess(model, { ...strong, payeeReports: 4 }).level, "block");
});

test("UPI QR parsing accepts real QRs and rejects tampered ones", () => {
  const ok = Upi.parseUpi("upi://pay?pa=hemlata.shah62@oksbi&pn=Hemlata%20Shah&am=250&cu=INR");
  assert.ok(ok);
  assert.equal(Upi.parseUpi("upi://pay?pa=a.b@oksbi&pa=evil@ybl"), null, "two payees");
  assert.equal(Upi.parseUpi("upi://pay?pa=a.b@oksbi&am=100&am=1"), null, "two amounts");
  assert.equal(Upi.parseUpi("upi://pay?pa=a.b@oksbi&cu=USD"), null, "foreign currency");
  assert.equal(Upi.parseUpi("upi://pay?pa=not-an-id"), null, "bad UPI ID");
  assert.equal(Upi.parseUpi("https://example.com"), null, "not UPI");
  assert.equal(Upi.parseUpi("upi://pay?pa=a.b@oksbi&am=12abc"), null, "bad amount");
});

test("demo scam payees score higher than family contacts", () => {
  const ctx = { db, payeeModel, now: new Date("2026-12-19T14:00:00") };
  const risk = (vpa) => {
    const upi = Upi.parseUpi(`upi://pay?pa=${vpa}&pn=Test`);
    return Kavach.assess(model, Upi.buildTx(upi, ctx).tx).risk;
  };
  assert.ok(risk("sbikyc.update@ybl") > risk("hemlata.shah62@oksbi"));
  assert.ok(risk("refund.desk2291@ibl") > risk("hemlata.shah62@oksbi"));
});

test("every language has every English text key", () => {
  const keys = (o, p = "") => Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === "object" && !Array.isArray(v) ? keys(v, p + k + ".") : [p + k]);
  const en = keys(T.en);
  const langs = Object.keys(T);
  assert.equal(langs.length, 12);
  for (const l of langs) {
    const have = new Set(keys(T[l]));
    const missing = en.filter((k) => !have.has(k));
    assert.deepEqual(missing, [], `${l} is missing ${missing.join(", ")}`);
  }
});
