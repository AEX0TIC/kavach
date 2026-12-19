/* Kavach app: scan a UPI QR (or type a UPI ID), check the payment on the phone,
 * warn in three steps. No money moves; payments are simulated. */
(function () {
"use strict";
const $ = (id) => document.getElementById(id);
const T = window.KavachText, U = window.KavachUpi;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fill = (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");
const inr = (n) => Number(n || 0).toLocaleString("en-IN", {maximumFractionDigits: 2});
const LANGS = {en:"English", hi:"हिन्दी", bn:"বাংলা", ta:"தமிழ்", te:"తెలుగు", kn:"ಕನ್ನಡ", mr:"मराठी", gu:"ગુજરાતી"};
const VOICE = {en:"en-IN", hi:"hi-IN", bn:"bn-IN", ta:"ta-IN", te:"te-IN", kn:"kn-IN", mr:"mr-IN", gu:"gu-IN"};
const USUAL_AMOUNT = 600;   // demo user's typical payment

// ---------- storage (this phone only) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem("kavach." + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("kavach." + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
};
let L = store.get("lang", null) || (LANGS[(navigator.language || "en").slice(0, 2)] ? navigator.language.slice(0, 2) : "en");
let trusted = store.get("trusted", {});        // vpa -> name
let myReports = store.get("reports", {});      // vpa -> reports added from this phone
const device = store.get("device", {call: 0, share: false});   // set from the presenter panel
let MODEL = null, DIR = {};
let cur = null;           // {upi, isCollect}
let pendingRequest = null;
let timer = null;
const t = () => T[L];

// ---------- language ----------
function applyLang() {
  document.documentElement.lang = L;
  document.querySelectorAll("[data-t]").forEach((el) => { el.textContent = t()[el.dataset.t] ?? el.textContent; });
  $("langs").innerHTML = Object.entries(LANGS).map(([k, v]) => `<button lang="${k}" data-l="${k}" aria-pressed="${k === L}">${v}</button>`).join("");
  renderPeople(); renderRequest();
  if ($("sPay").classList.contains("on")) refreshPayButton();
  if ($("sScan").classList.contains("on")) setScanHint();
}
function setLang(l) { L = l; store.set("lang", l); applyLang(); }

// ---------- navigation (Android back button works) ----------
const screens = ["sHome", "sScan", "sVpa", "sPay", "sCheck"];
function show(id, push = true) {
  screens.forEach((s) => $(s).classList.toggle("on", s === id));
  if (id !== "sScan") stopCamera();
  if (push) history.pushState({s: id}, "");
}
function closeLayers() {
  ["sheet", "settings", "demo"].forEach((id) => $(id).classList.remove("on"));
  $("done").classList.remove("on"); $("checking").classList.remove("on");
  clearInterval(timer); try { speechSynthesis.cancel(); } catch (e) { /* no speech */ }
}
function goHome() { closeLayers(); show("sHome", false); history.replaceState({s: "sHome"}, ""); }
window.addEventListener("popstate", (e) => { closeLayers(); show((e.state && e.state.s) || "sHome", false); });
document.querySelectorAll("[data-back]").forEach((b) => b.addEventListener("click", () => history.back()));

let toastT = null;
function toast(msg) { const el = $("toast"); el.textContent = msg; el.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("on"), 2800); }

// ---------- home ----------
function renderPeople() {
  const keys = Object.keys(trusted);
  $("people").innerHTML = keys.length ? keys.map((v) => `<li><button class="who" data-v="${esc(v)}"><span class="av">${esc((trusted[v] || v)[0].toUpperCase())}</span><span>${esc(trusted[v] || v)}<small>${esc(v)}</small></span></button><button class="rm" data-rm="${esc(v)}" aria-label="${esc(t().remove)} ${esc(trusted[v] || v)}">×</button></li>`).join("")
    : `<li class="empty">${esc(t().noTrusted)}</li>`;
}
$("people").addEventListener("click", (e) => {
  const rm = e.target.closest("[data-rm]");
  if (rm) { delete trusted[rm.dataset.rm]; store.set("trusted", trusted); renderPeople(); return; }
  const who = e.target.closest("[data-v]");
  if (who) openPay({vpa: who.dataset.v, name: trusted[who.dataset.v], amount: null, note: "", merchantCode: ""});
});
function renderRequest() {
  $("reqCard").hidden = !pendingRequest;
  if (pendingRequest) $("reqText").textContent = fill(t().requestFrom, {p: pendingRequest.upi.name, a: inr(pendingRequest.upi.amount)});
}
$("reqOpen").addEventListener("click", () => { const r = pendingRequest; pendingRequest = null; renderRequest(); openPay(r.upi, {isCollect: true, message: r.message}); });
$("bScan").addEventListener("click", () => { show("sScan"); startCamera(); });
$("bVpa").addEventListener("click", () => { $("vpaIn").value = ""; $("vpaErr").hidden = true; show("sVpa"); setTimeout(() => $("vpaIn").focus(), 200); });
$("bCheck").addEventListener("click", () => { $("cOut").hidden = true; show("sCheck"); });
$("bSettings").addEventListener("click", () => $("settings").classList.add("on"));
$("setClose").addEventListener("click", () => $("settings").classList.remove("on"));
$("langs").addEventListener("click", (e) => { const b = e.target.closest("[data-l]"); if (b) setLang(b.dataset.l); });

// ---------- scanning ----------
let stream = null, scanning = false, detector = null;
const grab = document.createElement("canvas");
const gctx = grab.getContext("2d", {willReadFrequently: true});
const canLiveScan = () => window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
function setScanHint(msg) { $("scanHint").textContent = msg || (canLiveScan() ? t().scanHint : t().noCam); }

async function startCamera() {
  setScanHint();
  if (!canLiveScan()) return;
  try {
    stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: "environment", width: {ideal: 1280}}, audio: false});
    const v = $("video"); v.srcObject = stream; await v.play();
    if ("BarcodeDetector" in window) { try { detector = new BarcodeDetector({formats: ["qr_code"]}); } catch (e) { detector = null; } }
    scanning = true; requestAnimationFrame(scanFrame);
  } catch (e) { setScanHint(t().noCam); }
}
function stopCamera() {
  scanning = false;
  if (stream) { stream.getTracks().forEach((tr) => tr.stop()); stream = null; }
  $("video").srcObject = null;
}
async function scanFrame() {
  if (!scanning) return;
  const v = $("video");
  if (v.readyState >= 2 && v.videoWidth) {
    try {
      let text = null;
      if (detector) { const codes = await detector.detect(v); text = codes[0] && codes[0].rawValue; }
      else if (window.jsQR) {
        const s = Math.min(1, 720 / v.videoWidth);
        grab.width = Math.round(v.videoWidth * s); grab.height = Math.round(v.videoHeight * s);
        gctx.drawImage(v, 0, 0, grab.width, grab.height);
        const r = jsQR(gctx.getImageData(0, 0, grab.width, grab.height).data, grab.width, grab.height, {inversionAttempts: "dontInvert"});
        text = r && r.data;
      }
      if (text) { if (navigator.vibrate) navigator.vibrate(40); stopCamera(); handleQr(text, true); return; }
    } catch (e) { /* keep scanning */ }
  }
  setTimeout(() => requestAnimationFrame(scanFrame), 120);
}
$("photo").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0]; e.target.value = "";
  if (!f) return;
  try {
    const img = await createImageBitmap(f);
    const s = Math.min(1, 1400 / Math.max(img.width, img.height));
    grab.width = Math.round(img.width * s); grab.height = Math.round(img.height * s);
    gctx.drawImage(img, 0, 0, grab.width, grab.height);
    const r = window.jsQR && jsQR(gctx.getImageData(0, 0, grab.width, grab.height).data, grab.width, grab.height, {inversionAttempts: "attemptBoth"});
    if (r && r.data) handleQr(r.data, true); else toast(t().noQrFound);
  } catch (err) { toast(t().noQrFound); }
});
function handleQr(text, fromScan) {
  const upi = U.parseUpi(text);
  if (!upi) { toast(t().notUpi); if (fromScan && $("sScan").classList.contains("on")) startCamera(); return; }
  openPay(upi, {}, fromScan);
}

// ---------- pay by UPI ID ----------
$("vpaForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("vpaIn").value.trim().toLowerCase();
  const upi = U.parseUpi("upi://pay?pa=" + encodeURIComponent(v));
  if (!upi) { $("vpaErr").textContent = t().enterVpa + ": name@bank"; $("vpaErr").hidden = false; return; }
  openPay(upi, {});
});

// ---------- pay screen ----------
function openPay(upi, opts = {}, replace = false) {
  cur = {upi, isCollect: !!opts.isCollect};
  const name = upi.name || trusted[upi.vpa] || upi.vpa;
  $("pName").textContent = name;
  $("pVpa").textContent = upi.vpa;
  $("pAv").textContent = name[0].toUpperCase();
  const merchant = !!upi.merchantCode || (DIR[upi.vpa] || {}).type === "merchant";
  $("pBadge").textContent = merchant ? t().merchantQr : t().personQr;
  $("pBadge").className = "badge" + (merchant ? " m" : "");
  $("pCollect").hidden = !cur.isCollect;
  $("pCollect").textContent = cur.isCollect ? fill(t().requestFrom, {p: name, a: inr(upi.amount)}) : "";
  $("pAmt").value = upi.amount ? String(upi.amount) : "";
  $("pAmt").readOnly = !!upi.amount;
  $("pNoteWrap").hidden = !upi.note; $("pNote").textContent = upi.note;
  $("pMsg").value = opts.message || "";
  refreshPayButton();
  if (replace) { show("sPay", false); history.replaceState({s: "sPay"}, ""); } else show("sPay");
  if (!upi.amount) setTimeout(() => $("pAmt").focus(), 250);
}
const amountNow = () => Number(String($("pAmt").value).replace(/[^\d.]/g, "")) || 0;
function refreshPayButton() { $("pPay").textContent = fill(t().payNow, {a: inr(amountNow())}); $("pPay").disabled = amountNow() <= 0; }
$("pAmt").addEventListener("input", refreshPayButton);

function directory() {
  const d = {};
  for (const [k, v] of Object.entries(DIR)) if (!k.startsWith("_")) d[k] = {...v};
  for (const [k, n] of Object.entries(myReports)) d[k] = {...(d[k] || {}), reports: ((d[k] || {}).reports || 0) + n};
  return d;
}
function assessCurrent() {
  const b = U.buildTx(cur.upi, {
    directory: directory(), trusted, message: $("pMsg").value, amount: amountNow(), usualAmount: USUAL_AMOUNT,
    isCollect: cur.isCollect, callMinutes: +device.call || 0, screenShare: !!device.share,
  });
  return {b, r: Kavach.assess(MODEL, b.tx)};
}
function reasons(r, b) {
  const out = [], x = t();
  const parts = [...r.parts].sort((p, q) => (q.key === "message") - (p.key === "message") || q.value - p.value);
  for (const p of parts) {
    if (p.value <= 0.3) continue;
    if (p.key === "message") { if (r.msg && r.msg.pScam > 0.5) out.push(x.type[r.msg.type]); continue; }
    out.push(fill(x.sig[p.key], {days: p.detail && p.detail.days, n: p.detail && p.detail.n, x: Math.round(r.ratio), m: p.detail && p.detail.m, claim: b.claim || cur.upi.name}));
  }
  return out.slice(0, 4);
}
function speak(text) {
  try { const u = new SpeechSynthesisUtterance(text); u.lang = VOICE[L]; u.rate = 0.95; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) { /* no speech */ }
}
function finish(title, body, kind) {
  $("sheet").classList.remove("on"); clearInterval(timer);
  $("doneT").textContent = title; $("doneP").textContent = body;
  $("doneIcon").className = "tick" + (kind ? " " + kind : ""); $("doneIcon").textContent = kind === "stop" ? "✕" : kind === "wait" ? "…" : "✓";
  $("done").classList.add("on");
}
$("doneHome").addEventListener("click", goHome);

$("pPay").addEventListener("click", () => {
  if (!MODEL || amountNow() <= 0) return;
  const {b, r} = assessCurrent(), x = t();
  const name = cur.upi.name || trusted[cur.upi.vpa] || cur.upi.vpa, amt = inr(amountNow());
  $("checking").classList.add("on");
  setTimeout(() => {
    $("checking").classList.remove("on");
    if (r.level === "safe") { finish(x.donePaid, `₹${amt} · ${name}`, ""); return; }
    const why = reasons(r, b), col = r.level === "block" ? "var(--red)" : "var(--amber)";
    $("vLvl").textContent = x.lvl[r.level] + " · " + Math.min(99, Math.round(r.risk * 100)) + "%"; $("vLvl").style.background = col;
    $("vTitle").textContent = x.title[r.level]; $("vTitle").style.color = col;
    $("vWhy").innerHTML = why.map((w) => `<li>${esc(w)}</li>`).join("");
    if (r.level === "caution") {
      $("vBtns").innerHTML = `<button class="b go" id="bPay">${esc(fill(x.confirm, {a: amt}))}</button>`
        + `<button class="b soft" id="bSafe">${esc(fill(x.safe, {p: name}))}</button>`
        + `<button class="b cancel" id="bCancel">${esc(x.cancel)}</button>`;
      $("bSafe").onclick = () => { trusted[cur.upi.vpa] = name; store.set("trusted", trusted); store.set("falseAlarms", store.get("falseAlarms", 0) + 1); renderPeople(); finish(x.donePaid, fill(x.doneSafeP, {p: name}), ""); };
    } else {
      $("vBtns").innerHTML = `<button class="b cancel" id="bCancel">${esc(x.cancel)}</button>`
        + `<button class="b soft" id="bAsk">${esc(x.ask)}</button>`
        + `<button class="b soft" id="bReport">${esc(x.report)}</button>`
        + `<button class="b go" id="bPay"></button>`;
      $("bReport").onclick = () => { myReports[cur.upi.vpa] = (myReports[cur.upi.vpa] || 0) + 1; store.set("reports", myReports); finish(x.doneReport, x.doneReportP, "stop"); };
      $("bAsk").onclick = () => {
        const text = fill(x.askMsg, {a: amt, p: name, v: cur.upi.vpa, r: why[0] || ""});
        try { window.open("https://wa.me/?text=" + encodeURIComponent(text), "_blank", "noopener"); } catch (e) { /* blocked */ }
        finish(x.doneAsk, x.doneAskP, "wait");
      };
      const bp = $("bPay"); let s = 10; bp.disabled = true; bp.textContent = fill(x.payIn, {s});
      timer = setInterval(() => { s--; if (s <= 0) { clearInterval(timer); bp.disabled = false; bp.textContent = x.pay; } else bp.textContent = fill(x.payIn, {s}); }, 1000);
    }
    $("vHelp").textContent = x.never + " " + x.help;
    $("bCancel").onclick = () => finish(x.doneCancel, x.doneCancelP, "stop");
    $("bPay").onclick = () => finish(x.donePaid, `₹${amt} · ${name}`, "");
    $("sheet").classList.add("on");
    if (navigator.vibrate && r.level === "block") navigator.vibrate([80, 60, 80]);
    speak(x.title[r.level] + " " + (why[0] || ""));
  }, 650);
});

// ---------- check a message ----------
function checkMessage() {
  const text = $("cMsg").value.trim(), out = $("cOut");
  if (!text || !MODEL) { out.hidden = true; return; }
  const m = Kavach.analyzeMessage(MODEL, text), x = t();
  const bad = m && m.pScam > 0.5;
  out.className = "verdict" + (bad ? " bad" : "");
  out.innerHTML = bad
    ? `<b>${esc(x.msgScam)}</b><p>${esc(x.type[m.type])}</p><small>${Math.round(m.pScam * 100)}%</small>`
    : `<b>${esc(x.lvl.safe)}</b><p>${esc(x.msgClean)}</p>`;
  out.hidden = false;
}
$("cGo").addEventListener("click", checkMessage);

// ---------- presenter panel (hidden: tap the green shield card 5 times, or open with ?demo) ----------
const SCENES = [
  {k: "Refund request (collect)", collect: true, upi: {vpa: "refund.desk2291@upi", name: "Refund Desk", amount: 4999}, msg: "You have received a refund of Rs 4,999 for your cancelled order. Approve the request and enter UPI PIN to receive the money in your account."},
  {k: "Digital arrest + call (हिन्दी)", lang: "hi", call: 38, upi: {vpa: "9988776655@upi", name: "RBI Verification Account", amount: 49000}, msg: "मैं CBI से बोल रहा हूँ। आपके आधार से मनी लॉन्ड्रिंग केस जुड़ा है, आप डिजिटल अरेस्ट में हैं। किसी को मत बताइए, जाँच के लिए 49,000 रुपये सुरक्षित खाते में भेजिए।"},
  {k: "Fake care + screen share", call: 12, share: true, upi: {vpa: "walletcare.help@upi", name: "Wallet Support Team", amount: 9999}, msg: "Customer care here. Your wallet is blocked. Install AnyDesk and share the code, then pay Rs 9,999 security amount to unblock."},
  {k: "KYC trap (ಕನ್ನಡ)", lang: "kn", upi: {vpa: "sbikyc.update@upi", name: "SBI KYC Desk", amount: 10, note: "KYC verification fee"}, msg: "ನಿಮ್ಮ SBI ಖಾತೆಯ KYC ಬಾಕಿ ಇದೆ. 24 ಗಂಟೆಗಳಲ್ಲಿ ನಿಮ್ಮ UPI ಸ್ಥಗಿತಗೊಳ್ಳುತ್ತದೆ. ಈಗಲೇ ಲಿಂಕ್ ಕ್ಲಿಕ್ ಮಾಡಿ sbi-kyc-verify.in"},
  {k: "Task job (தமிழ்)", lang: "ta", upi: {vpa: "viptask.earn@upi", name: "VIP Task Team", amount: 2000}, msg: "பகுதி நேர வேலை: யூடியூப் வீடியோக்களை லைக் செய்து தினமும் 3000 ரூபாய் சம்பாதிக்கலாம். VIP டாஸ்க்குக்கு 2,000 ரூபாய் கட்டுங்கள்"},
  {k: "Power cut (বাংলা)", lang: "bn", call: 4, upi: {vpa: "9933221100@upi", name: "Electricity Bill Officer", amount: 1999}, msg: "আজ রাত ৯:৩০-এ আপনার বিদ্যুৎ সংযোগ বিচ্ছিন্ন করা হবে, গত মাসের বিল আপডেট হয়নি। এখনই অফিসারকে ফোন করুন এবং বিল জমা দিন।"},
  {k: "Big first payment", upi: {vpa: "anil.k1987@upi", name: "Anil Kumar", amount: 18000}, msg: ""},
  {k: "New tea stall", upi: {vpa: "chaitapri.blr@paytm", name: "Chai Tapri", amount: 20, merchantCode: "5812"}, msg: ""},
  {k: "Kirana, paid 12 times", upi: {vpa: "sharmakirana@upi", name: "Sharma Kirana", amount: 240, merchantCode: "5411"}, msg: ""},
  {k: "Friend (Hinglish)", upi: {vpa: "rahul.v@upi", name: "Rahul Verma", amount: 500}, msg: "Bhai paise bhej de dinner ke, kal wapas kar dunga"},
];
function openDemo() { $("dCall").value = device.call || 0; $("dShare").checked = !!device.share; $("demo").classList.add("on"); }
$("scenes").innerHTML = SCENES.map((s, i) => `<button data-i="${i}">${esc(s.k)}</button>`).join("");
$("scenes").addEventListener("click", (e) => {
  const b = e.target.closest("[data-i]"); if (!b) return;
  const s = SCENES[+b.dataset.i];
  device.call = s.call || 0; device.share = !!s.share; store.set("device", device);
  setLang(s.lang || "en");
  const upi = {amount: null, note: "", merchantCode: "", ...s.upi};
  closeLayers(); goHome();
  if (s.collect) { pendingRequest = {upi, message: s.msg}; renderRequest(); if (navigator.vibrate) navigator.vibrate(60); }
  else openPay(upi, {message: s.msg});
});
$("dCall").addEventListener("input", () => { device.call = Math.max(0, +$("dCall").value || 0); store.set("device", device); });
$("dShare").addEventListener("change", () => { device.share = $("dShare").checked; store.set("device", device); });
$("dReset").addEventListener("click", () => { trusted = {}; myReports = {}; store.set("trusted", trusted); store.set("reports", myReports); store.set("falseAlarms", 0); renderPeople(); toast("Reset"); });
$("dClose").addEventListener("click", () => $("demo").classList.remove("on"));
let taps = [];
$("guard").addEventListener("click", () => { const now = Date.now(); taps = taps.filter((x) => now - x < 2500).concat(now); if (taps.length >= 5) { taps = []; openDemo(); } });

// ---------- install ----------
let installEvt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $("bInstall").hidden = false; });
$("bInstall").addEventListener("click", async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $("bInstall").hidden = true; });
if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("sw.js").catch(() => {});

// ---------- laptop view: QR to open this app on a phone ----------
function renderOpenQr() {
  const url = location.origin + location.pathname.replace(/index\.html$/, "");
  $("openUrl").textContent = url;
  const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
  $("openNote").textContent = local ? "This is a local address. On the phone, use the laptop's Wi-Fi address or the hosted link." : "";
  if (window.qrcode) { const q = qrcode(0, "M"); q.addData(url); q.make(); $("openQr").innerHTML = q.createSvgTag({cellSize: 4, margin: 2, scalable: true}); }
}

// ---------- start ----------
history.replaceState({s: "sHome"}, "");
applyLang(); renderOpenQr();
Promise.all([fetch("model.json").then((r) => r.json()), fetch("payees.json").then((r) => r.json()).catch(() => ({}))])
  .then(([m, d]) => {
    MODEL = m; DIR = d;
    const q = new URLSearchParams(location.search);
    // Text shared into the installed app (Android share sheet) or a ?text= link.
    const shared = [q.get("title"), q.get("text"), q.get("url")].filter(Boolean).join(" ").trim();
    if (shared) {
      const upiInText = (shared.match(/upi:\/\/\S+/i) || [])[0];
      if (upiInText) handleQr(upiInText);
      else { $("cMsg").value = shared; show("sCheck"); checkMessage(); }
    }
    if (q.has("demo")) openDemo();
  })
  .catch(() => toast("Could not load the model. Check your connection and reload."));
window.__kavachApp = {handleQr, openPay, state: () => ({cur, device, L})};
})();
