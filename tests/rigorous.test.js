// Stress tests: fuzzing, properties of the risk score, robustness to messy text,
// the demo QR sheet, translations and speed. Run from the repo root: node --test
// Random inputs come from a fixed seed, so a failure always reproduces.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const WEB = path.join(__dirname, "..", "web");
const Kavach = require(path.join(WEB, "kavach.js"));
global.Kavach = Kavach;
const Upi = require(path.join(WEB, "upi.js"));
require(path.join(WEB, "i18n.js"));
const T = globalThis.KavachText;
const model = require(path.join(WEB, "model.json"));
const payeeModel = require(path.join(WEB, "payee_model.json"));
const db = require(path.join(WEB, "upi_db.json"));

let seed = 20261220;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const CHARS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,:;!?@#%&=+-_/\\'\"<>()[]{}\n\t",
  ..."अआकखगघचछजझटठडढतथदधनपफबभमयरलवशसहािीुूेैोौंःँ़्", ..."அஆகஙசஞடணதநபமயரலவழளறன", ..."абвгдеёжзийклмнопрстуфхцчшщъыьэюяАВЕКМНОРСТХ",
  "😀", "🔥", "₹", "\u200b", "\u200d", "\ufeff", "\u0000", "\ud800"];
const randText = (n) => Array.from({ length: n }, () => pick(CHARS)).join("");

const SCAMS = [
  "Dear customer your SBI KYC has expired, account will be blocked today. Update now: http://sbi-kyc.in",
  "This is CBI officer. Your Aadhaar is linked to a drugs parcel. You are under digital arrest, transfer money to verify",
  "You have received a refund of Rs 4999. Enter your UPI PIN to receive the money",
  "Congratulations! You won KBC lottery Rs 25 lakh. Pay Rs 5000 processing fee to claim",
  "Your electricity will be disconnected tonight at 9.30 pm. Pay pending bill immediately call 9876543210",
  "Part time job: like YouTube videos and earn 3000 daily. Pay 2000 for VIP task to start",
  "Your parcel is held at customs. Pay Rs 1499 clearance fee now or it will be returned",
  "Invest 10000 and get guaranteed 3x returns in 7 days. Join our VIP trading group",
];
const LEGIT = [
  "Your OTP for login is 482913. Do not share it with anyone.",
  "Rent for December sent, please confirm when you get it",
  "Reached office, will call you in the evening",
  "Rs 1,240 paid to BESCOM for your electricity bill. Thank you.",
  "Bhai paise bhej diye, check kar lena",
  "Your Amazon order has been delivered. Rate your experience.",
  "Meeting moved to 4 pm tomorrow, see you there",
  "Mummy, I reached the hostel safely. Will call at night.",
];

// ---------- fuzzing ----------

test("fuzz: the QR reader never crashes on 20,000 random and mutated inputs", () => {
  const base = "upi://pay?pa=hemlata.shah62@oksbi&pn=Hemlata%20Shah&am=250&cu=INR&tn=Sabzi";
  let accepted = 0;
  for (let i = 0; i < 20000; i++) {
    let s;
    if (i % 2) s = randText(Math.floor(rnd() * 300));
    else {                                       // mutate a valid QR: insert, delete or replace a few characters
      s = base.split("");
      for (let k = 0; k < 1 + Math.floor(rnd() * 4); k++) {
        const at = Math.floor(rnd() * s.length), op = rnd();
        if (op < 0.33) s.splice(at, 1); else if (op < 0.66) s.splice(at, 0, pick(CHARS)); else s[at] = pick(CHARS);
      }
      s = s.join("");
    }
    const r = Upi.parseUpi(s);
    if (r) {
      accepted++;
      assert.match(r.vpa, /^[a-z0-9][a-z0-9.\-_]{1,255}@[a-z][a-z0-9]{1,63}$/i, `accepted a bad UPI ID from ${JSON.stringify(s)}`);
      assert.ok(r.amount === null || r.amount === undefined || (r.amount > 0 && r.amount < 1e7), `bad amount from ${s}`);
    }
  }
  assert.ok(accepted > 0, "no mutated QR was ever accepted: the fuzzer is not reaching the parser");
});

test("fuzz: QR reader rejects oversize input and tampering tricks", () => {
  assert.equal(Upi.parseUpi("upi://pay?pa=a.b@oksbi&tn=" + "x".repeat(2100)), null);
  assert.equal(Upi.parseUpi("upi://pay?pa=a.b@oksbi&PA=evil@ybl"), null, "repeated payee in another case");
  assert.equal(Upi.parseUpi("upi://pay?pa=a.b@oksbi&am=-100"), null, "negative amount");
  assert.equal(Upi.parseUpi("upi://pay?pa=a.b@oksbi&am=1e5"), null, "exponent amount");
  assert.equal(Upi.parseUpi("upi://pay?pa=a.b@oksbi&am=99999999"), null, "absurd amount");
  assert.equal(Upi.parseUpi("upi://pay?pa=a.b@oksbi&am=10.505"), null, "three decimals");
  assert.equal(Upi.parseUpi("javascript:alert(1)//upi://pay?pa=a.b@oksbi"), null);
  assert.equal(Upi.parseUpi("upi://pay?pa=%3Cscript%3E@oksbi"), null, "script tag as UPI ID");
  assert.ok(Upi.parseUpi("UPI://PAY?pa=a.b@oksbi"), "scheme is case-insensitive like real QRs");
  assert.ok(Upi.parseUpi("upi://pay?pa=a.b@oksbi&tn=100%off"), "a bare % in the note does not crash");
});

test("fuzz: the message model never crashes and always returns a valid probability", () => {
  for (let i = 0; i < 3000; i++) {
    const t = randText(1 + Math.floor(rnd() * 400));
    const r = Kavach.analyzeMessage(model, t);
    if (r === null) continue;
    assert.ok(Number.isFinite(r.pScam) && r.pScam >= 0 && r.pScam <= 1, `bad pScam for ${JSON.stringify(t)}`);
    assert.ok(model.type.classes.includes(r.type));
    assert.ok(r.typeConf > 0 && r.typeConf <= 1);
  }
  for (const odd of [null, undefined, "", " ", "\n\n\t", "\u200b\u200b", "😀😀😀", "1234567890", "a"])
    assert.doesNotThrow(() => Kavach.analyzeMessage(model, odd));
});

test("fuzz: the payee model handles extreme and broken feature values", () => {
  const n = payeeModel.features.length;
  for (let i = 0; i < 2000; i++) {
    const f = Array.from({ length: n }, () => pick([0, -1, 1e9, -1e9, rnd() * 100, NaN, Infinity]));
    const p = Kavach.payeeRisk(payeeModel, f);
    assert.ok(Number.isNaN(p) || (p >= 0 && p <= 1), `payee risk ${p} out of range`);
  }
  assert.equal(Kavach.payeeRisk(payeeModel, null), null);
  assert.equal(Kavach.payeeRisk(null, [1]), null);
});

// ---------- properties of the risk score ----------

const randTx = () => ({
  message: rnd() < 0.5 ? pick(SCAMS.concat(LEGIT)) : "",
  amount: Math.floor(rnd() * 50000) + 1, usualAmount: Math.floor(rnd() * 5000) + 1,
  pastPaymentsToPayee: pick([0, 0, 1, 2, 3, 10]), payeeAgeDays: pick([null, 1, 5, 30, 900]),
  payeeReports: pick([0, 0, 1, 3, 10]), payeeMule: pick([null, null, 0.01, 0.5, 0.97]),
  isCollect: rnd() < 0.2, onCallMinutes: rnd() < 0.2 ? 8 : 0, screenShare: rnd() < 0.1,
  nameMismatch: rnd() < 0.1, lateNight: rnd() < 0.2, userTrusted: rnd() < 0.2, qr: {},
});

test("property: switching on any warning sign never lowers the risk (5,000 random payments)", () => {
  const flips = [["isCollect", true], ["screenShare", true], ["onCallMinutes", 12], ["nameMismatch", true], ["lateNight", true]];
  const qrFlips = ["nameMismatch", "fakeMerchant", "receiveTrick", "unknownHandle", "lookalike"];
  for (let i = 0; i < 5000; i++) {
    const tx = randTx(), r0 = Kavach.assess(model, tx).risk;
    for (const [k, v] of flips) {
      if (tx[k]) continue;
      assert.ok(Kavach.assess(model, { ...tx, [k]: v }).risk >= r0 - 1e-12, `${k} lowered the risk`);
    }
    for (const k of qrFlips)
      assert.ok(Kavach.assess(model, { ...tx, qr: { [k]: k === "unknownHandle" ? "xyz" : true } }).risk >= r0 - 1e-12, `qr.${k} lowered the risk`);
    if (tx.payeeMule == null)
      assert.ok(Kavach.assess(model, { ...tx, payeeReports: tx.payeeReports + 5 }).risk >= r0 - 1e-12, "more reports lowered the risk");
    assert.ok(Kavach.assess(model, { ...tx, amount: tx.amount * 4 }).risk >= r0 - 1e-12, "a bigger amount lowered the risk");
  }
});

test("property: trust never raises the risk, and levels follow the thresholds", () => {
  for (let i = 0; i < 5000; i++) {
    const tx = { ...randTx(), userTrusted: false };
    const r = Kavach.assess(model, tx);
    assert.ok(Kavach.assess(model, { ...tx, userTrusted: true }).risk <= r.risk + 1e-12, "trust raised the risk");
    assert.equal(r.level, r.risk >= 0.7 ? "block" : r.risk >= 0.35 ? "caution" : "safe");
    assert.ok(r.risk > 0 && r.risk < 1 && Number.isFinite(r.risk));
    for (let k = 1; k < r.parts.length; k++) assert.ok(r.parts[k - 1].value >= r.parts[k].value, "reasons not sorted");
  }
});

test("property: no single message can push a trusted, ordinary payment to Stop", () => {
  // The message logit is clipped, so text alone (no payee or phone signals) cannot reach "block" for a trusted payee.
  for (const m of SCAMS.concat(LEGIT)) {
    const r = Kavach.assess(model, { message: m, amount: 500, usualAmount: 600, pastPaymentsToPayee: 5, payeeAgeDays: 900,
      payeeReports: 0, isCollect: false, onCallMinutes: 0, screenShare: false, nameMismatch: false, lateNight: false });
    assert.notEqual(r.level, "block", m);
  }
});

// ---------- robustness of the message model ----------

const perturb = {
  "UPPER CASE": (s) => s.toUpperCase(),
  "extra spaces": (s) => s.replace(/ /g, "   "),
  "line breaks": (s) => s.replace(/\. /g, ".\n\n"),
  "two typos": (s) => { const a = s.split(""); for (let k = 0; k < 2; k++) a.splice(Math.floor(rnd() * a.length), 1); return a.join(""); },
  "emoji added": (s) => "🚨 " + s + " ⚠️",
  "number changed": (s) => s.replace(/\d+/g, (d) => String(Number(d) + 7)),
  "zero-width spaces": (s) => s.replace(/a/g, "a\u200b"),
};

test("robustness: scams are still caught when the text is messed with", () => {
  const rows = [];
  for (const [name, f] of Object.entries(perturb)) {
    const caught = SCAMS.filter((s) => Kavach.analyzeMessage(model, f(s)).pScam > 0.5).length;
    const falseAlarm = LEGIT.filter((s) => Kavach.analyzeMessage(model, f(s)).pScam > 0.5).length;
    rows.push({ change: name, scamsCaught: `${caught}/${SCAMS.length}`, falseAlarms: `${falseAlarm}/${LEGIT.length}` });
    if (name !== "zero-width spaces") {
      assert.ok(caught >= SCAMS.length - 1, `${name}: only ${caught}/${SCAMS.length} scams caught`);
      assert.ok(falseAlarm <= 1, `${name}: ${falseAlarm} false alarms`);
    }
  }
  console.table(rows);
});

// ---------- the demo QR sheet behaves as qr.html promises ----------

test("demo QR sheet: every scam QR warns, every safe QR passes, the website is rejected", () => {
  const ctx = { db, payeeModel, fromQr: true, now: new Date("2026-12-19T14:00:00") };
  const level = (upi) => {
    const parsed = Upi.parseUpi(Upi.makeUpi(upi));
    assert.ok(parsed, `demo QR did not parse: ${upi.vpa}`);
    return Kavach.assess(model, Upi.buildTx(parsed, ctx).tx).level;
  };
  const bad = [
    { vpa: "sbikyc.update@ybl", name: "SBI KYC Desk" },
    { vpa: "sharmakirana.store@axl", name: "Sharma Kirana Store", merchantCode: "5411" },
    { vpa: "refund.desk2291@ibl", name: "Refund Desk", amount: 4999, note: "Refund Rs 4999. Scan and enter UPI PIN to receive money" },
    { vpa: "9933221100@axl", name: "Electricity Bill Officer", amount: 1999, note: "Power will be disconnected tonight. Pay pending bill now" },
    { vpa: "trading.profits.vip@axl", name: "Stock Market Mentor" },
  ];
  const good = [
    { vpa: "paytmqr2810050501011ks7@paytm", name: "Sharma Kirana Store", merchantCode: "5411" },
    { vpa: "paytmqr1y7xk2m9pq@paytm", name: "Chai Tapri", merchantCode: "5812" },
    { vpa: "hemlata.shah62@oksbi", name: "Hemlata Shah" },
  ];
  for (const u of bad) assert.notEqual(level(u), "safe", `scam QR passed: ${u.name}`);
  for (const u of good) assert.equal(level(u), "safe", `safe QR warned: ${u.name}`);
  assert.equal(Upi.parseUpi("https://example.com/offer"), null);
  // The careful mule is "check first" alone, and a big amount turns it into Stop.
  const mentor = Upi.parseUpi(Upi.makeUpi(bad[4]));
  const big = Upi.buildTx(mentor, { ...ctx, amount: 50000 }).tx;
  assert.equal(Kavach.assess(model, big).level, "block");
});

test("every scam and mule account scores high; contacts and shops low (through the app's own feature code)", () => {
  const ctx = { db, payeeModel, now: new Date("2026-12-19T14:00:00") };
  for (const [vpa, a] of Object.entries(db.accounts)) {
    const p = Upi.buildTx(Upi.parseUpi(`upi://pay?pa=${vpa}`), ctx).tx.payeeMule;
    if (a.scheme && vpa !== "trading.profits.vip@axl") assert.ok(p > 0.9, `${vpa} (${a.scheme}) only ${p.toFixed(2)}`);
    if (!a.scheme) assert.ok(p < 0.03, `${vpa} scored ${p.toFixed(3)}`);
  }
  // The careful mule takes few payers and holds money longer: it lands in between, by design.
  const mentor = Upi.buildTx(Upi.parseUpi("upi://pay?pa=trading.profits.vip@axl"), ctx).tx.payeeMule;
  assert.ok(mentor > 0.4 && mentor < 0.9);
});

test("account age beyond the training range does not raise the payee score", () => {
  const f = db.accounts["bescom.billdesk@hdfcbank"].f;
  const score = (age) => Upi.buildTx(Upi.parseUpi("upi://pay?pa=bescom.billdesk@hdfcbank"),
    { db: { accounts: { "bescom.billdesk@hdfcbank": { ...db.accounts["bescom.billdesk@hdfcbank"], f: [age, ...f.slice(1)] } }, contacts: {} },
      payeeModel }).tx.payeeMule;
  for (const age of [3000, 3600, 5000, 9000]) assert.ok(score(age) < 0.03, `age ${age}: ${score(age)}`);
});

test("look-alike letters are caught: a Cyrillic letter in a familiar name", () => {
  const cyr = Upi.parseUpi("upi://pay?pa=paytm.care@ybl&pn=" + encodeURIComponent("Рaytm Care"));   // first letter Cyrillic Р
  assert.ok(Upi.qrChecks(cyr, undefined, true).lookalike);
  const plain = Upi.parseUpi("upi://pay?pa=paytm.care@ybl&pn=Paytm%20Care");
  assert.ok(!Upi.qrChecks(plain, undefined, true).lookalike);
});

// ---------- translations ----------

test("translations: no empty text and every {placeholder} survives in all 12 languages", () => {
  const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === "object" && !Array.isArray(v) ? flat(v, p + k + ".") : [[p + k, v]]);
  const en = Object.fromEntries(flat(T.en));
  for (const l of Object.keys(T)) {
    for (const [k, v] of flat(T[l])) {
      if (typeof v !== "string") continue;
      assert.ok(v.trim().length > 0, `${l}.${k} is empty`);
      const need = (String(en[k] || "").match(/\{[a-z]+\}/g) || []).sort().join();
      const have = (v.match(/\{[a-z]+\}/g) || []).sort().join();
      assert.equal(have, need, `${l}.${k} placeholders ${have} should be ${need}`);
      assert.ok(!/<script|onerror=|javascript:/i.test(v), `${l}.${k} has markup`);
    }
  }
});

// ---------- speed ----------

test("speed: a full check takes well under the time of a tap", () => {
  const tx = { message: SCAMS[1] + " " + SCAMS[0], amount: 25000, usualAmount: 600, pastPaymentsToPayee: 0,
    payeeAgeDays: 2, payeeReports: 3, payeeMule: 0.9, isCollect: true, onCallMinutes: 5, screenShare: true,
    nameMismatch: true, lateNight: false, qr: {} };
  for (let i = 0; i < 200; i++) Kavach.assess(model, tx);           // warm up
  const n = 2000, t0 = process.hrtime.bigint();
  for (let i = 0; i < n; i++) Kavach.assess(model, tx);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / n;
  const big = "Your KYC expired ".repeat(6000), t1 = process.hrtime.bigint();   // ~100 KB pasted text
  Kavach.analyzeMessage(model, big);
  const bigMs = Number(process.hrtime.bigint() - t1) / 1e6;
  console.log(`assess: ${ms.toFixed(3)} ms per payment on this laptop; 100 KB message: ${bigMs.toFixed(1)} ms`);
  assert.ok(ms < 5, `assess too slow: ${ms} ms`);
  assert.ok(bigMs < 1000, `100 KB message took ${bigMs} ms`);
});
