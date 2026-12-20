/* Kavach app: scan or upload a UPI QR (or type a UPI ID), check who is being
 * paid, then the payment itself, and warn in steps. No money moves; payments
 * are simulated. Everything runs on this device. */
(function () {
"use strict";
const $ = (id) => document.getElementById(id);
const T = window.KavachText, LG = window.KavachLangs, U = window.KavachUpi;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fill = (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");
const inr = (n) => Number(n || 0).toLocaleString("en-IN", {maximumFractionDigits: 2});
const initials = (s) => String(s || "?").replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]).join("").toUpperCase() || "?";
const USUAL_AMOUNT = 600;   // the demo user's typical payment

// ---------- storage (this phone only) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem("kavach." + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("kavach." + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
};
const navLang = (navigator.language || "en").slice(0, 2);
let L = store.get("lang", null) || (LG.names[navLang] ? navLang : "en");
if (!T[L]) L = "en";
let myContacts = store.get("contacts", {});     // vpa -> name saved on this phone
let trusted = store.get("trusted", {});         // vpa -> name, from "This is safe"
let myReports = store.get("reports", {});       // vpa -> reports added from this phone
let seen = store.get("seen", {});               // vpa -> true once its name was read out
let paidLog = store.get("paid", {});            // vpa -> {n, a, d}
const device = store.get("device", {call: 0, share: false});   // set from the presenter panel
let guardian = store.get("guardian", null);     // {name, phone}: alerted with one tap when a payment is stopped
let MODEL = null, PAYEE = null, DB = {accounts: {}, contacts: {}, qr_names: {}};
let cur = null;           // {upi, fromQr, name, contact}
let timer = null, pinDigits = "", pendingMsg = "";
let helpPay = null, delAsk = null;   // delAsk: ref of the payment waiting for a delete confirmation
let payHist = store.get("history", []);         // newest first: {ref, name, vpa, amt, at, warned, reported}
const t = () => T[L];

// ---------- language ----------
function applyLang() {
  document.documentElement.lang = LG.tag(L);
  document.querySelectorAll("[data-t]").forEach((el) => { const v = t()[el.dataset.t]; if (v) el.textContent = v; });
  document.querySelectorAll("[data-t-ph]").forEach((el) => { el.placeholder = t()[el.dataset.tPh] || ""; });
  $("idIn").placeholder = t().idHint;
  $("langCode").textContent = L === "hinglish" ? "HI-EN" : L.toUpperCase();
  $("langs").innerHTML = Object.entries(LG.names).map(([k, v]) => `<button lang="${LG.tag(k)}" data-l="${k}" aria-pressed="${k === L}">${esc(v)}</button>`).join("");
  renderPeople(); renderGuardian();
  if ($("sHist").classList.contains("on")) renderHist();
  if ($("sAmount").classList.contains("on")) refreshPay();
  if ($("sPayee").classList.contains("on") && cur) renderPayee();
}
function setLang(l) { if (!T[l]) return; L = l; store.set("lang", l); applyLang(); }

// ---------- navigation (Android back button works) ----------
// Every screen is a history entry, so the phone's back button walks back through them.
// `depth` counts entries above home; the scan screen is replaced, never kept, once a QR is read.
const screens = ["sHome", "sScan", "sId", "sMsg", "sHist", "sPayee", "sAmount"];
let depth = 0;
const onScreen = () => screens.find((s) => $(s).classList.contains("on")) || "sHome";
function show(id, mode = "push") {
  if (mode === "push" && onScreen() === "sScan" && id !== "sScan") mode = "replace";
  screens.forEach((s) => $(s).classList.toggle("on", s === id));
  if (id !== "sScan") stopCamera();
  if (id === "sHome") depth = 0;
  if (mode === "push" && id !== "sHome") { depth++; history.pushState({s: id, d: depth}, ""); }
  else if (mode !== "none") history.replaceState({s: id, d: depth}, "");
  window.scrollTo(0, 0);
}
// Stops anything Kavach is saying. Called whenever the user closes, cancels or goes back,
// so a spoken warning never keeps talking over the next screen.
function hush() { try { if ("speechSynthesis" in window) speechSynthesis.cancel(); } catch (e) { /* no speech */ } }
function back() { hush(); if (depth > 0) history.back(); else show("sHome", "replace"); }
function closeLayers() {
  hush();
  ["sheet", "settings", "demo", "done", "checking", "pin", "paying", "scamHelp"].forEach((id) => $(id).classList.remove("on"));
  pinDigits = "";
  clearInterval(timer);
}
function goHome() {
  hush();
  closeLayers(); cur = null;
  if (depth > 0) history.go(-depth); else show("sHome", "replace");
}
const openLayer = () => ["sheet", "settings", "demo", "pin"].find((id) => $(id).classList.contains("on"));
document.addEventListener("visibilitychange", () => { if (document.hidden) hush(); });
window.addEventListener("pagehide", hush);
window.addEventListener("popstate", (e) => {
  hush();
  if (!$("viewer").hidden) { closeViewer(); return; }
  const st = e.state || {s: "sHome", d: 0};
  if ($("scamHelp").classList.contains("on")) { $("scamHelp").classList.remove("on"); history.pushState({s: onScreen(), d: depth}, ""); return; }
  // Back while a sheet or the receipt is open closes it instead of changing screen.
  if (openLayer() || $("done").classList.contains("on")) {
    const wasDone = $("done").classList.contains("on");
    closeLayers();
    if (wasDone) { cur = null; depth = st.d || 0; if (depth > 0) history.go(-depth); else show("sHome", "none"); return; }
    history.pushState({s: onScreen(), d: depth}, ""); return;
  }
  depth = st.d || 0;
  if ((st.s === "sPayee" || st.s === "sAmount") && !cur) { goHome(); return; }
  if (st.s === "sScan") { show("sScan", "none"); startCamera(); return; }
  show(st.s || "sHome", "none");
});
document.querySelectorAll("[data-back]").forEach((b) => b.addEventListener("click", back));

let toastT = null;
function toast(msg, bad) {
  const el = $("toast"); el.textContent = msg; el.classList.toggle("bad", !!bad); el.classList.add("on");
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("on"), 3200);
}

// ---------- contacts ----------
function contactOf(vpa) {
  if (myContacts[vpa]) return {saved: myContacts[vpa], mine: true};
  const c = DB.contacts[vpa];
  return c ? {saved: c.saved, history: c.history, paid: c.paid} : null;
}
function renderPeople() {
  const list = [...Object.entries(myContacts).map(([v, n]) => [v, n]), ...Object.entries(DB.contacts).map(([v, c]) => [v, c.saved])]
    .filter(([v], i, a) => a.findIndex(([w]) => w === v) === i);
  $("people").innerHTML = list.map(([v, n]) => `<li><button data-v="${esc(v)}" title="${esc(v)}"><span class="av">${esc(initials(n))}</span><span>${esc(n)}</span></button></li>`).join("");
}
$("people").addEventListener("click", (e) => {
  const b = e.target.closest("[data-v]"); if (!b) return;
  const vpa = b.dataset.v, a = DB.accounts[vpa];
  openPayee({vpa, name: (a && a.bank) || "", amount: null, note: "", merchantCode: ""}, {fromQr: false});
});

// ---------- home actions ----------
const canLiveScan = () => window.isSecureContext && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
$("bCam").addEventListener("click", () => { if (canLiveScan()) { show("sScan"); startCamera(); } else $("fileCam").click(); });
$("bUpload").addEventListener("click", () => $("fileGallery").click());
$("bGallery").addEventListener("click", () => $("fileGallery").click());
$("bId").addEventListener("click", () => { $("idIn").value = ""; $("idErr").hidden = true; show("sId"); setTimeout(() => $("idIn").focus(), 200); });
$("bSettings").addEventListener("click", () => $("settings").classList.add("on"));
$("bLang").addEventListener("click", () => $("settings").classList.add("on"));
$("setClose").addEventListener("click", () => { hush(); $("settings").classList.remove("on"); });
$("langs").addEventListener("click", (e) => { const b = e.target.closest("[data-l]"); if (b) setLang(b.dataset.l); });

// ---------- family guardian ----------
// Scammers keep the victim alone ("don't tell anyone, stay on the call"). A guardian is someone the user
// trusts; when Kavach stops a payment, one tap tells them on WhatsApp. Saved on this phone only.
function guardianPhone(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  if (!d) return "";
  if (/^[6-9]\d{9}$/.test(d)) return "91" + d;
  if (/^91[6-9]\d{9}$/.test(d)) return d;
  if (/^0[6-9]\d{9}$/.test(d)) return "91" + d.slice(1);
  return null;
}
function renderGuardian() {
  const x = t();
  $("gName").value = guardian ? guardian.name : "";
  $("gPhone").value = guardian && guardian.phone ? "+" + guardian.phone : "";
  $("gRemove").hidden = !guardian; $("gErr").hidden = true;
  const sub = document.querySelector("#guard small");
  sub.textContent = guardian ? fill(x.guardOn, {n: guardian.name}) : x.onSub;
}
$("gForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("gName").value.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 30);
  if (!name) { $("gName").focus(); return; }
  const phone = guardianPhone($("gPhone").value);
  if (phone === null) { $("gErr").textContent = t().guardBadPhone; $("gErr").hidden = false; $("gPhone").focus(); return; }
  guardian = {name, phone}; store.set("guardian", guardian);
  renderGuardian(); toast(t().guardSaved);
});
$("gRemove").addEventListener("click", () => { guardian = null; store.set("guardian", null); renderGuardian(); });
function alertGuardian(text) {
  const url = "https://wa.me/" + (guardian.phone || "") + "?text=" + encodeURIComponent(text);
  try { window.open(url, "_blank", "noopener,noreferrer"); } catch (e) { /* blocked */ }
}

// ---------- reading a QR from the camera or an image ----------
let stream = null, scanning = false, detector = null;
const grab = document.createElement("canvas");
const gctx = grab.getContext("2d", {willReadFrequently: true});
// The browser's own QR reader where it exists. On some Android phones it exists but
// never finds anything, so jsQR always runs as well when it comes back empty.
let detectorReady = null;
function getDetector() {
  if (detector === null) {
    detector = false;
    if ("BarcodeDetector" in window) {
      detectorReady = Promise.resolve(BarcodeDetector.getSupportedFormats ? BarcodeDetector.getSupportedFormats() : ["qr_code"])
        .then((f) => { if (f.includes("qr_code")) detector = new BarcodeDetector({formats: ["qr_code"]}); })
        .catch(() => { detector = false; });
    }
  }
  return detector || null;
}
async function nativeRead(src) {
  const d = getDetector(); if (!d) return null;
  try { const c = await d.detect(src); return (c[0] && c[0].rawValue) || null; } catch (e) { return null; }
}
function jsqrRead(src, w, h, maxSide, mode) {
  if (!window.jsQR || !w || !h) return null;
  const s = Math.min(1, maxSide / Math.max(w, h));
  grab.width = Math.round(w * s); grab.height = Math.round(h * s);
  gctx.drawImage(src, 0, 0, grab.width, grab.height);
  const r = jsQR(gctx.getImageData(0, 0, grab.width, grab.height).data, grab.width, grab.height, {inversionAttempts: mode});
  return r && r.data;
}
async function startCamera() {
  $("scanHint").textContent = t().scanHint;
  stopCamera(); getDetector();
  try {
    const st = await navigator.mediaDevices.getUserMedia({video: {facingMode: "environment", width: {ideal: 1280}}, audio: false});
    if (onScreen() !== "sScan") { st.getTracks().forEach((tr) => tr.stop()); return; }
    stream = st;
    const v = $("video"); v.srcObject = stream; await v.play();
    scanning = true; requestAnimationFrame(scanFrame);
  } catch (e) { $("scanHint").textContent = t().noCam; }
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
      let text = await nativeRead(v);
      if (!text && scanning) text = jsqrRead(v, v.videoWidth, v.videoHeight, 640, "dontInvert");
      if (text && scanning) { if (navigator.vibrate) navigator.vibrate(40); stopCamera(); handleQr(text, true); return; }
    } catch (e) { /* keep scanning */ }
  }
  setTimeout(() => requestAnimationFrame(scanFrame), 120);
}
async function readImage(file) {
  // Camera photos sometimes come with no type, so only reject things that are clearly not images.
  if (!file || (file.type && !/^image\//.test(file.type)) || file.size > 25e6) { toast(t().noQrFound, true); return; }
  try {
    getDetector(); if (detectorReady) await detectorReady;
    const img = await loadImage(file);
    const w = img.width || img.naturalWidth, h = img.height || img.naturalHeight;
    let text = await nativeRead(img);
    // A phone photo is large and the QR may be small in it: try a few sizes.
    for (const side of [1000, 1600, 700]) { if (text) break; text = jsqrRead(img, w, h, side, "attemptBoth"); }
    if (img.close) img.close();
    if (text) handleQr(text, true); else toast(t().noQrFound, true);
  } catch (err) { toast(t().noQrFound, true); }
}
["fileGallery", "fileCam"].forEach((id) => $(id).addEventListener("change", (e) => {
  const f = e.target.files && e.target.files[0]; e.target.value = ""; if (f) readImage(f);
}));
function loadImage(file) {
  if (window.createImageBitmap) return createImageBitmap(file, {imageOrientation: "from-image"}).catch(() => createImageBitmap(file)).catch(() => viaImg(file));
  return viaImg(file);
}
function viaImg(file) {
  return new Promise((ok, bad) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => { URL.revokeObjectURL(url); ok(im); };
    im.onerror = () => { URL.revokeObjectURL(url); bad(new Error("image")); };
    im.src = url;
  });
}
// Laptop: drop a QR image on the phone.
const app = $("app");
app.addEventListener("dragover", (e) => { e.preventDefault(); app.classList.add("drag"); });
app.addEventListener("dragleave", (e) => { if (!app.contains(e.relatedTarget)) app.classList.remove("drag"); });
app.addEventListener("drop", (e) => { e.preventDefault(); app.classList.remove("drag"); const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (f) readImage(f); });

// requested: the QR or link reached the user from someone else (shared into the app), so they did not start it.
function handleQr(text, fromQr, requested) {
  const upi = U.parseUpi(text);
  if (!upi) {
    toast(t().invalidQr, true);
    if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
    if ($("sScan").classList.contains("on")) setTimeout(startCamera, 1500);
    return;
  }
  openPayee(upi, {fromQr: !!fromQr, requested: !!requested});
}

// ---------- UPI ID ----------
$("idForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("idIn").value.trim().toLowerCase();
  const upi = U.parseUpi("upi://pay?pa=" + encodeURIComponent(v).replace(/%40/g, "@"));
  if (!upi) { $("idErr").textContent = t().idBad; $("idErr").hidden = false; return; }
  const a = DB.accounts[upi.vpa];
  upi.name = (a && a.bank) || "";
  openPayee(upi, {fromQr: false});
});

// ---------- risk ----------
function assess(amount, message) {
  const extra = myReports[cur.upi.vpa] || 0;
  const b = U.buildTx(cur.upi, {
    db: DB, payeeModel: PAYEE, trusted: {...myContacts, ...trusted}, message: message || "", amount, usualAmount: USUAL_AMOUNT,
    callMinutes: +device.call || 0, screenShare: !!device.share, fromQr: cur.fromQr, extraReports: extra,
    mandateRequested: !!cur.requested,
  });
  if (cur.contact && cur.contact.paid) b.tx.pastPaymentsToPayee = Math.max(b.tx.pastPaymentsToPayee, cur.contact.paid);
  if (paidLog[cur.upi.vpa]) b.tx.pastPaymentsToPayee += paidLog[cur.upi.vpa].n;
  return {b, r: Kavach.assess(MODEL, b.tx)};
}
function reasons(r, b, lang) {
  const out = [], x = T[lang || L];
  // On an AutoPay request the AutoPay reasons come first: they say plainly what approving it does.
  const ap = (p) => p.key.startsWith("mandate") ? 1 : 0;
  const parts = [...r.parts].sort((p, q) => ap(q) - ap(p) || q.value - p.value);
  for (const p of parts) {
    if (p.value <= 0.3) continue;
    if (p.key === "message") { if (r.msg && r.msg.pScam > 0.5) out.push(x.type[r.msg.type]); continue; }
    const d = p.detail || {};
    if (p.key === "payee") {
      if (d.p < 0.5) continue;
      out.push(fill(x.sig.payee, {payers: Math.round(d.payers), states: Math.round(d.states)}));
      if (d.days != null && d.days <= 30) out.push(fill(x.sig.youngPayee, {days: d.days}));
      if (d.reports > 0) out.push(fill(x.sig.reports, {n: d.reports}));
      continue;
    }
    const s = x.sig[p.key]; if (!s) continue;
    out.push(fill(s, {days: d.days, n: d.n, x: Math.round(r.ratio), m: d.m, h: d.h, qr: d.qr, bank: d.bank, claim: b.claim || cur.upi.name,
      t: d.t != null ? inr(d.t) : "", a: d.a != null ? inr(d.a) : ""}));
  }
  return [...new Set(out)].slice(0, 4);
}

// ---------- speak the payee's name the first time ----------
let voices = [];
function loadVoices() { try { voices = speechSynthesis.getVoices(); } catch (e) { voices = []; } }
if ("speechSynthesis" in window) { loadVoices(); speechSynthesis.addEventListener("voiceschanged", loadVoices); }
// Marathi is written in Devanagari, so a Hindi voice can read it when the phone has no Marathi voice.
const VOICE_ALT = {mr: "hi-IN", hinglish: "hi-IN"};
const voiceFor = (want) => voices.find((x) => x.lang.replace("_", "-") === want) || voices.find((x) => x.lang.slice(0, 2) === want.slice(0, 2));
let noVoiceTold = {};
function speak(text, lang, enText) {
  if (!("speechSynthesis" in window)) return;
  if (!voices.length) loadVoices();
  const want = LG.voice[lang] || "en-IN";
  const v = voiceFor(want) || (VOICE_ALT[lang] && voiceFor(VOICE_ALT[lang]));
  let say = text, tag = v ? v.lang : want;
  // Voices not loaded yet (common on the first tap on Android): ask for the language by tag
  // and let the phone pick its voice. Only fall back to English when the phone has no voice for it.
  if (!v && voices.length && lang !== "en") {
    say = enText || fill(T.en.speakPay, {n: cur ? cur.name : ""}); tag = "en-IN";
    if (!noVoiceTold[lang]) { noVoiceTold[lang] = true; toast(t().noVoice); }
  }
  const u = new SpeechSynthesisUtterance(say);
  u.lang = tag; u.rate = 0.95;
  if (v) { try { u.voice = v; } catch (e) { /* lang alone still picks a voice */ } }
  try { speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) { /* no speech */ }
}
// Reads a warning out loud: the headline and the top reasons, in the chosen language.
function speakWarning(head, headEn, r, b) {
  const why = reasons(r, b).slice(0, 2), whyEn = reasons(r, b, "en").slice(0, 2);
  const join = (h, w) => [h].concat(w).join(". ").replace(/([.!?।])\./g, "$1");
  speak(join(head, why), L, join(headEn, whyEn));
}
function announce() {
  if (seen[cur.upi.vpa]) return;
  seen[cur.upi.vpa] = true; store.set("seen", seen);
  speak(fill(t().speakPay, {n: cur.name}), L);
}

// ---------- step 2: who are you paying? ----------
function openPayee(upi, opts) {
  closeLayers();
  const a = DB.accounts[upi.vpa];
  const contact = contactOf(upi.vpa);
  // NPCI (OC-101A, from 30 Jun 2025): pay screens and history show the bank's name for the account,
  // never a nickname or the name typed into a QR. Shops show their registered merchant name.
  const name = (a && (a.kind === "merchant" ? (DB.qr_names[upi.vpa] || a.bank) : a.bank)) || upi.name || (contact && contact.saved) || upi.vpa;
  const nick = contact && contact.saved && contact.saved !== name ? contact.saved : "";
  cur = {upi, fromQr: !!opts.fromQr, requested: !!opts.requested, name, nick, contact};
  // A message checked or shared just before counts already on the payee screen.
  const {r, b} = assess(upi.amount || 0, pendingMsg);
  cur.pre = {r, b};
  // A risky payee is always read out with the warning; a normal one only by name, the first time.
  if (r.level !== "safe") {
    seen[upi.vpa] = true; store.set("seen", seen);
    const x = t(), k = r.level === "block" ? "warnBlock" : "warnCaution";
    speakWarning(fill(x.speakPay, {n: name}) + ". " + x[k], fill(T.en.speakPay, {n: name}) + ". " + T.en[k], r, b);
  } else announce();
  // Saved contact and nothing wrong: straight to the amount.
  if (contact && r.level === "safe") { openAmount(false); return; }
  renderPayee();
  show("sPayee");
}
function renderPayee() {
  const x = t(), {upi, name, contact} = cur, a = DB.accounts[upi.vpa], {r, b} = cur.pre;
  $("pAv").textContent = initials(name);
  $("pName").textContent = name;
  $("pVpa").textContent = upi.vpa;
  $("pSince").textContent = a ? fill(x.since, {d: a.since}) : "";
  $("pSince").hidden = !a;
  $("pBank").hidden = !a; $("pNoBank").hidden = !!a;
  if (a) $("pBankName").textContent = a.bank;
  $("pMerchant").hidden = !(a && a.kind === "merchant");
  const risky = r.level !== "safe";
  $("pWarn").hidden = !risky;
  $("pSave").hidden = risky || !!contact;
  $("pGo").hidden = risky;
  clearInterval(timer);
  if (risky) {
    const why = reasons(r, b);
    $("pWarn").className = "warn " + r.level;
    $("pWarnT").textContent = r.level === "block" ? x.warnBlock : x.warnCaution;
    $("pWarnP").textContent = x.lvl[r.level] + " · " + Math.min(99, Math.round(r.risk * 100)) + "%";
    $("pWhy").innerHTML = why.map((w) => `<li>${esc(w)}</li>`).join("");
    const go = $("pGoOn");
    if (r.level === "block") {
      let s = 5; go.disabled = true; go.textContent = fill(x.goOnIn, {s});
      timer = setInterval(() => { s--; if (s <= 0) { clearInterval(timer); go.disabled = false; go.textContent = x.goOn; } else go.textContent = fill(x.goOnIn, {s}); }, 1000);
      if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
    } else { go.disabled = false; go.textContent = x.goOn; }
  } else if (!contact) {
    $("pSaveName").value = name === upi.vpa ? "" : name;
    $("pSaveName").placeholder = x.saveName;
  }
}
$("pExit").addEventListener("click", () => finish(t().doneCancel, t().doneCancelP, "stop"));
$("pReport").addEventListener("click", () => {
  myReports[cur.upi.vpa] = (myReports[cur.upi.vpa] || 0) + 1; store.set("reports", myReports);
  finish(t().doneReport, t().doneReportP, "stop");
});
$("pGoOn").addEventListener("click", () => openAmount(false));
$("pSave").addEventListener("submit", (e) => {
  e.preventDefault();
  const n = $("pSaveName").value.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);
  if (!n) { $("pSaveName").focus(); return; }
  myContacts[cur.upi.vpa] = n; store.set("contacts", myContacts);
  cur.nick = n !== cur.name ? n : ""; cur.contact = {saved: n, mine: true};
  renderPeople(); toast(t().saved);
  openAmount(false);
});
$("pGo").addEventListener("click", () => openAmount(false));

// ---------- step 3: amount ----------
function openAmount(replace) {
  const x = t(), {upi, name, contact} = cur;
  $("aAv").textContent = initials(name);
  $("aName").textContent = name;
  $("aVpa").textContent = (cur.nick ? fill(x.savedAs, {n: cur.nick}) + " · " : "") + upi.vpa;
  const last = paidLog[upi.vpa] || (contact && contact.history && contact.history.find((h) => h.dir === "sent"));
  $("aLast").hidden = !last;
  if (last) $("aLast").textContent = fill(x.lastPaid, {a: inr(last.amount || last.a), d: new Date(last.date || last.d).toLocaleDateString(LG.tag(L) === "hi-Latn" ? "en-IN" : LG.tag(L) + "-IN", {day: "numeric", month: "short"})});
  $("aAmt").value = upi.amount ? String(upi.amount) : "";
  $("aAmt").readOnly = !!upi.amount;
  const m = upi.mandate;
  $("aLock").hidden = !upi.amount || !!m;
  // AutoPay: the amount is the most it may take each time. Nothing is debited when it is approved.
  $("aMandate").hidden = !m;
  if (m) {
    $("apMax").textContent = fill(x.apMax, {a: inr(m.max), f: x.freq[m.recur] || ""});
    $("apUntil").hidden = !m.end;
    if (m.end) $("apUntil").textContent = fill(x.apUntil, {d: new Date(m.end).toLocaleDateString(dateLocale(), {day: "numeric", month: "short", year: "numeric"})});
    $("apInfo").textContent = fill(x.apInfo, {p: inr(U.buildTx(upi, {db: DB}).tx.mandate.pinFree)});
  }
  $("aQrNote").hidden = !upi.note; $("aQrNote").textContent = upi.note ? "“" + upi.note + "”" : "";
  $("aNote").value = ""; $("aMsg").value = pendingMsg; $("aMsg").closest("details").open = !!pendingMsg;
  refreshPay();
  show("sAmount", replace ? "replace" : "push");
  if (!upi.amount) setTimeout(() => $("aAmt").focus(), 250);
}
const amountNow = () => { const n = Number(String($("aAmt").value).replace(/[^\d.]/g, "")); return n > 0 && n < 1e7 ? Math.round(n * 100) / 100 : 0; };
// NPCI limits: Rs 1 lakh a payment and a day for people, more for some verified merchants, 20 P2P payments a day.
const overLimit = () => cur && amountNow() > 0 ? U.checkLimits(amountNow(), cur.upi, DB.accounts[cur.upi.vpa], payHist, DB.accounts) : null;
function refreshPay() {
  const x = t(), lim = overLimit();
  $("aPay").textContent = cur && cur.upi.mandate ? x.apApprove : fill(x.payNow, {a: inr(amountNow())});
  $("aPay").disabled = amountNow() <= 0 || !!lim;
  $("aLimit").hidden = !lim;
  if (lim) $("aLimit").textContent = lim.code === "count" ? fill(x.limitCount, {n: lim.max})
    : fill(lim.code === "tx" ? x.limitTx : x.limitDay, {a: inr(lim.max), left: inr(Math.max(0, lim.max - (lim.used || 0)))});
}
$("aAmt").addEventListener("input", (e) => {
  const v = e.target.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1").replace(/^(\d{0,7})(\.\d{0,2})?.*$/, "$1$2");
  if (v !== e.target.value) e.target.value = v;
  refreshPay();
});

function finish(title, body, kind, meta) {
  hush();
  $("sheet").classList.remove("on"); clearInterval(timer);
  $("doneT").textContent = title; $("doneP").textContent = body; $("doneMeta").textContent = meta || "";
  $("doneMeta").hidden = !meta;
  $("doneScam").hidden = true;
  $("doneIcon").className = "tick" + (kind ? " " + kind : ""); $("doneIcon").textContent = kind === "stop" ? "✕" : kind === "wait" ? "…" : "✓";
  $("done").classList.add("on");
}
$("doneHome").addEventListener("click", goHome);

// ---------- after a scam: 1930 and a ready complaint ----------
const dateLocale = () => LG.tag(L) === "hi-Latn" ? "en-IN" : LG.tag(L) + "-IN";
// Opens the help sheet for one payment (or with no payment chosen: 1930 and the website still work).
function openScamHelp(p) {
  const x = t();
  $("hLabel").hidden = $("hText").hidden = $("hCopy").hidden = !p;
  if (p) {
    const when = new Date(p.at).toLocaleString("en-IN", {day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"});
    $("hText").value = ["UPI fraud complaint", "Paid to: " + p.name, "UPI ID: " + p.vpa, "Amount: Rs " + inr(p.amt),
      "Date and time: " + when, "UPI reference no.: " + p.ref, "Paid from: Kavach Demo Bank, account ending 4821"].join("\n");
  }
  // Reporting the account is a separate step the user confirms; opening this sheet reports nothing.
  helpPay = p;
  $("hRep").hidden = !p;
  $("hRepAsk").hidden = true;
  $("hRepBtn").hidden = !p || p.reported;
  $("hRepDone").hidden = !p || !p.reported;
  if ($("sHist").classList.contains("on")) renderHist();
  $("scamHelp").classList.add("on");
  speak(x.helpP, L, T.en.helpP);
}
$("doneScam").addEventListener("click", () => openScamHelp(payHist[0]));

// ---------- payment history ----------
function renderHist() {
  const x = t();
  $("hsEmpty").hidden = payHist.length > 0;
  $("hsList").innerHTML = payHist.map((p, i) => {
    const when = new Date(p.at).toLocaleString(dateLocale(), {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"});
    const tags = (p.warned ? `<span class="htag">${esc(x.warnedTag)}</span>` : "") + (p.reported ? `<span class="htag rep">${esc(x.reported)}</span>` : "");
    return `<li data-i="${i}"><div class="hrow"><span class="av">${esc(initials(p.name))}</span><span class="hm"><b>${esc(p.name)}</b><small>${p.nick ? esc(fill(x.savedAs, {n: p.nick})) + " · " : ""}${esc(p.vpa)}</small><small>${esc(when)} · ${esc(fill(x.refNo, {r: p.ref}))}</small></span><b class="ha">₹${esc(inr(p.amt))}</b></div>`
      + (tags ? `<div class="htags">${tags}</div>` : "")
      + (delAsk === p.ref
        ? `<div class="hdelask" role="alertdialog"><p>${esc(x.delSure)}</p><div class="hacts"><button class="hdelyes" type="button" data-i="${i}">${esc(x.delYes)}</button><button class="hdelno" type="button">${esc(x.repNo)}</button></div></div>`
        : `<div class="hacts"><button class="hrep" type="button" data-i="${i}">${esc(x.scammed)}</button><button class="hdel" type="button" data-i="${i}">${esc(x.del)}</button></div>`)
      + `</li>`;
  }).join("");
}
$("bHist").addEventListener("click", () => { delAsk = null; renderHist(); show("sHist"); });
$("hsList").addEventListener("click", (e) => {
  const rep = e.target.closest(".hrep");
  const del = e.target.closest(".hdel"), yes = e.target.closest(".hdelyes"), no = e.target.closest(".hdelno");
  if (del) {   // ask first: deleting cannot be undone
    delAsk = payHist[+del.dataset.i].ref; renderHist();
    const q = $("hsList").querySelector(".hdelask p"); speak(q.textContent, L, T.en.delSure);
    $("hsList").querySelector(".hdelno").focus();
  } else if (no) { hush(); delAsk = null; renderHist(); }
  else if (yes) {
    hush(); payHist.splice(+yes.dataset.i, 1); store.set("history", payHist);
    delAsk = null; renderHist();
  }
  else if (rep) openScamHelp(payHist[+rep.dataset.i]);
});
$("hRepBtn").addEventListener("click", () => {
  const p = helpPay; if (!p) return;
  $("hRepQ").textContent = fill(t().repSure, {n: p.name, v: p.vpa});
  $("hRepBtn").hidden = true; $("hRepAsk").hidden = false;
  speak($("hRepQ").textContent, L, fill(T.en.repSure, {n: p.name, v: p.vpa}));
  $("hRepNo").focus();
});
$("hRepNo").addEventListener("click", () => { hush(); $("hRepAsk").hidden = true; $("hRepBtn").hidden = false; });
$("hRepYes").addEventListener("click", () => {
  const p = helpPay; if (!p) return;
  hush();
  if (!p.reported) {
    p.reported = true; store.set("history", payHist);
    myReports[p.vpa] = (myReports[p.vpa] || 0) + 1; store.set("reports", myReports);   // flags the account for others
  }
  $("hRepAsk").hidden = true; $("hRepDone").hidden = false;
  if ($("sHist").classList.contains("on")) renderHist();
});
$("hClose").addEventListener("click", () => { hush(); $("scamHelp").classList.remove("on"); });
$("hCopy").addEventListener("click", async () => {
  const text = $("hText").value;
  try { await navigator.clipboard.writeText(text); }
  catch (e) { $("hText").select(); try { document.execCommand("copy"); } catch (e2) { /* select is the fallback */ } }
  toast(t().copied);
});

// ---------- check a message (pasted, or shared from the SMS app) ----------
$("bMsg").addEventListener("click", () => { $("mIn").value = pendingMsg; $("mRes").hidden = true; show("sMsg"); setTimeout(() => $("mIn").focus(), 200); });
$("msgForm").addEventListener("submit", (e) => { e.preventDefault(); checkMessage(); });
function checkMessage() {
  const text = $("mIn").value.trim(), x = t();
  if (!text || !MODEL) return;
  const m = Kavach.analyzeMessage(MODEL, text);
  const scam = !!m && m.pScam >= 0.5;
  pendingMsg = text;
  $("mRes").className = "verdict" + (scam ? "" : " ok");
  $("mIcon").innerHTML = `<use href="#${scam ? "i-warn" : "i-tick"}"/>`;
  $("mResT").textContent = scam ? x.msgScam : x.msgOk;
  $("mResP").textContent = Math.max(1, Math.min(99, Math.round((m ? m.pScam : 0) * 100))) + "%";
  $("mResP").hidden = !scam;
  $("mType").textContent = scam ? x.type[m.type] : "";
  $("mType").hidden = !scam;
  $("mResP2").textContent = scam ? x.msgScamP : x.msgOkP;
  $("mRes").hidden = false;
  if (scam && navigator.vibrate) navigator.vibrate([80, 60, 80]);
  speak(scam ? x.msgScam + ". " + x.type[m.type] : x.msgOk, L, scam ? T.en.msgScam + ". " + T.en.type[m.type] : T.en.msgOk);
}
// ---------- UPI PIN ----------
// Demo only: any 4 digits go through. The digits live in this variable until
// submit and are then dropped; they are never stored, logged or sent anywhere.
function paid() {
  const x = t();
  $("sheet").classList.remove("on"); clearInterval(timer);
  $("pinTo").textContent = cur.upi.mandate ? x.apHead + ": " + cur.name : fill(x.speakPay, {n: cur.name});
  $("pinAmt").textContent = "₹" + inr(amountNow());
  pinDigits = ""; drawPin();
  $("pin").classList.add("on");
}
// The UPI PIN is 4 or 6 digits; the bank decides which. Six dots appear once a fifth digit is typed.
function drawPin() {
  const slots = pinDigits.length > 4 ? 6 : 4, dots = $("pinDots");
  if (dots.children.length !== slots) dots.innerHTML = "<i></i>".repeat(slots);
  [...dots.children].forEach((d, i) => d.classList.toggle("f", i < pinDigits.length));
  dots.setAttribute("aria-label", pinDigits.length + " of " + slots + " digits");
  $("pinKeys").querySelector(".ok").disabled = !U.NPCI.pinLengths.includes(pinDigits.length);
}
function pinKey(k) {
  if (!$("pin").classList.contains("on")) return;
  if (k === "del") pinDigits = pinDigits.slice(0, -1);
  else if (k === "ok") { if (U.NPCI.pinLengths.includes(pinDigits.length)) submitPin(); return; }
  else if (/^\d$/.test(k) && pinDigits.length < 6) pinDigits += k;
  else if (/^\d$/.test(k)) { $("pinDots").classList.remove("shake"); void $("pinDots").offsetWidth; $("pinDots").classList.add("shake"); }
  drawPin();
  if (navigator.vibrate) navigator.vibrate(12);
}
function submitPin() {
  pinDigits = ""; drawPin();
  $("pin").classList.remove("on"); $("paying").classList.add("on");
  setTimeout(() => { $("paying").classList.remove("on"); completePayment(); }, 1100);
}
$("pinKeys").addEventListener("click", (e) => { const b = e.target.closest("[data-k]"); if (b) pinKey(b.dataset.k); });
$("pinClose").addEventListener("click", () => { hush(); pinDigits = ""; $("pin").classList.remove("on"); });
document.addEventListener("keydown", (e) => {
  if (!$("pin").classList.contains("on")) return;
  if (/^\d$/.test(e.key)) pinKey(e.key);
  else if (e.key === "Backspace") pinKey("del");
  else if (e.key === "Enter") pinKey("ok");
  else if (e.key === "Escape") $("pinClose").click();
  else return;
  e.preventDefault();
});
function completePayment() {
  const amt = amountNow(), x = t();
  pendingMsg = "";
  if (cur.upi.mandate) {   // a mandate moves no money now: no payment in history, nothing to report yet
    const m = cur.upi.mandate, when = new Date().toLocaleString("en-IN", {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"});
    finish(x.apDone, fill(x.apDoneP, {n: cur.name, a: inr(m.max), f: x.freq[m.recur] || ""}), "", when);
    return;
  }
  paidLog[cur.upi.vpa] = {n: ((paidLog[cur.upi.vpa] || {}).n || 0) + 1, a: amt, d: new Date().toISOString()};
  store.set("paid", paidLog);
  const ref = String(Date.now()).slice(-6) + String(Math.floor(1e5 + Math.random() * 9e5));
  const when = new Date().toLocaleString("en-IN", {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"});
  finish(x.donePaid, fill(x.paidTo, {a: inr(amt), n: cur.name}), "", when + " · " + fill(x.refNo, {r: ref}));
  payHist.unshift({ref, name: cur.name, nick: cur.nick || "", vpa: cur.upi.vpa, amt, at: new Date().toISOString(),
    warned: cur.payLevel && cur.payLevel !== "safe" ? cur.payLevel : "", reported: false});
  payHist = payHist.slice(0, 50); store.set("history", payHist);
  $("doneScam").hidden = false;
}

// ---------- step 4: pay ----------
$("aPay").addEventListener("click", () => {
  if (!MODEL || amountNow() <= 0 || overLimit()) return;
  const msg = [$("aNote").value, $("aMsg").value].filter((s) => s.trim()).join("\n");
  const {b, r} = assess(amountNow(), msg), x = t(), amt = inr(amountNow()), name = cur.name;
  cur.payLevel = r.level;
  $("checking").classList.add("on");
  setTimeout(() => {
    $("checking").classList.remove("on");
    if (r.level === "safe") { paid(); return; }
    const why = reasons(r, b), col = r.level === "block" ? "var(--red)" : "var(--amber)";
    $("vLvl").textContent = x.lvl[r.level] + " · " + Math.min(99, Math.round(r.risk * 100)) + "%"; $("vLvl").style.background = col;
    $("vTitle").textContent = x.title[r.level]; $("vTitle").style.color = col;
    $("vWhy").innerHTML = why.map((w) => `<li>${esc(w)}</li>`).join("");
    if (r.level === "caution") {
      $("vBtns").innerHTML = `<button class="b go" id="bPay">${esc(fill(x.confirm, {a: amt}))}</button>`
        + `<button class="b soft" id="bSafe">${esc(fill(x.safe, {p: name}))}</button>`
        + `<button class="b cancel" id="bCancel">${esc(x.cancel)}</button>`;
      $("bSafe").onclick = () => { trusted[cur.upi.vpa] = name; store.set("trusted", trusted); paid(); };
    } else {
      $("vBtns").innerHTML = `<button class="b cancel" id="bCancel">${esc(x.cancel)}</button>`
        + (guardian ? `<button class="b fam" id="bGuard">${esc(fill(x.guardBtn, {n: guardian.name}))}</button>` : `<button class="b soft" id="bAsk">${esc(x.ask)}</button>`)
        + `<button class="b soft" id="bReport">${esc(x.report)}</button>`
        + `<button class="b go" id="bPay"></button>`;
      $("bReport").onclick = () => { myReports[cur.upi.vpa] = (myReports[cur.upi.vpa] || 0) + 1; store.set("reports", myReports); finish(x.doneReport, x.doneReportP, "stop"); };
      if (guardian) $("bGuard").onclick = () => {
        alertGuardian(fill(x.guardMsg, {a: amt, p: name, v: cur.upi.vpa, r: why[0] || ""}));
        cur.guardAlerted = true;
        finish(fill(x.guardSent, {n: guardian.name}), fill(x.guardSentP, {n: guardian.name}), "wait");
      };
      else $("bAsk").onclick = () => {
        const text = fill(x.askMsg, {a: amt, p: name, v: cur.upi.vpa, r: why[0] || ""});
        try { window.open("https://wa.me/?text=" + encodeURIComponent(text), "_blank", "noopener,noreferrer"); } catch (e) { /* blocked */ }
        finish(x.doneAsk, x.doneAskP, "wait");
      };
      // A scammer on the call will coach the victim through the wait, so it is longer then.
      // With a guardian set, the wait is never shorter than 30 seconds: time to tell them first.
      const bp = $("bPay"); let s = (+device.call || 0) > 0 || guardian ? 30 : 10; bp.disabled = true; bp.textContent = fill(x.payIn, {s});
      timer = setInterval(() => { s--; if (s <= 0) { clearInterval(timer); bp.disabled = false; bp.textContent = x.pay; } else bp.textContent = fill(x.payIn, {s}); }, 1000);
    }
    $("vCoach").textContent = x.coach; $("vCoach").hidden = r.level !== "block";
    $("vGuard").hidden = !(guardian && r.level === "block");
    if (guardian) $("vGuard").textContent = fill(x.guardLine, {n: guardian.name});
    $("vHelp").textContent = x.never + " " + x.help;
    $("bCancel").onclick = () => finish(x.doneCancel, x.doneCancelP, "stop");
    $("bPay").onclick = paid;
    $("sheet").classList.add("on");
    // The guardian line is read out too: the person on the call cannot stop the phone saying it.
    if (guardian && r.level === "block") speakWarning(x.title.block + ". " + fill(x.guardLine, {n: guardian.name}), T.en.title.block + ". " + fill(T.en.guardLine, {n: guardian.name}), r, b);
    else speakWarning(x.title[r.level], T.en.title[r.level], r, b);
    if (navigator.vibrate && r.level === "block") navigator.vibrate([80, 60, 80]);
  }, 700);
});

// ---------- explainer pages ----------
function openViewer(src, title) {
  $("settings").classList.remove("on");
  $("viewT").textContent = title; $("viewFrame").src = src + "?embed=1&lang=" + encodeURIComponent(L);
  $("viewer").hidden = false; history.pushState({s: onScreen(), d: depth, v: 1}, "");
}
function closeViewer() { hush(); try { $("viewFrame").contentWindow.speechSynthesis.cancel(); } catch (e) { /* not loaded */ } $("viewer").hidden = true; $("viewFrame").src = "about:blank"; }
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => openViewer(b.dataset.view, b.textContent)));
$("viewClose").addEventListener("click", () => history.back());
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("viewer").hidden) history.back(); });

// ---------- presenter panel ----------
function openDemo() { $("dCall").value = device.call || 0; $("dShare").checked = !!device.share; $("demo").classList.add("on"); }
$("dCall").addEventListener("input", () => { device.call = Math.max(0, Math.min(240, +$("dCall").value || 0)); store.set("device", device); });
$("dShare").addEventListener("change", () => { device.share = $("dShare").checked; store.set("device", device); });
$("dReset").addEventListener("click", () => {
  myContacts = {}; trusted = {}; myReports = {}; seen = {}; paidLog = {}; payHist = [];
  ["contacts", "trusted", "reports", "seen", "paid"].forEach((k) => store.set(k, {})); store.set("history", []);
  renderPeople(); toast("Reset");
});
$("dClose").addEventListener("click", () => $("demo").classList.remove("on"));
let taps = [];
$("guard").addEventListener("click", () => { const now = Date.now(); taps = taps.filter((x) => now - x < 2500).concat(now); if (taps.length >= 5) { taps = []; openDemo(); } });

// ---------- install ----------
let installEvt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $("bInstall").hidden = false; });
$("bInstall").addEventListener("click", async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $("bInstall").hidden = true; });
if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("sw.js").catch(() => {});

// ---------- laptop: QR to open this app on a phone ----------
async function renderOpenQr() {
  let url = location.origin + location.pathname.replace(/index\.html$/, "");
  try { const r = await fetch("__lan", {cache: "no-store"}); if (r.ok) { const j = await r.json(); if (j.url) url = j.url; } } catch (e) { /* plain static host */ }
  // 127.0.0.1 on a phone means the phone itself, so never offer that as a QR.
  if (/^https?:\/\/(127\.|localhost|\[::1\])/i.test(url)) {
    $("openQr").innerHTML = ""; $("openQr").hidden = true;
    $("openUrl").textContent = "Start Kavach with: python serve.py";
    return;
  }
  $("openQr").hidden = false;
  $("openUrl").textContent = url;
  if (window.qrcode) { const q = qrcode(0, "M"); q.addData(url); q.make(); $("openQr").innerHTML = q.createSvgTag({cellSize: 4, margin: 2, scalable: true}); }
}

// ---------- start ----------
history.replaceState({s: "sHome", d: 0}, "");
applyLang(); renderOpenQr();
Promise.all([
  fetch("model.json").then((r) => r.json()),
  fetch("payee_model.json").then((r) => r.json()).catch(() => null),
  fetch("upi_db.json").then((r) => r.json()).catch(() => null),
  fetch("decision_model.json").then((r) => r.json()),
]).then(([m, p, d, dm]) => {
  Kavach.useDecision(dm);                 // no decision model, no verdict: there is no hand-set fallback
  MODEL = m; PAYEE = p; if (d) DB = d;
  renderPeople();
  const q = new URLSearchParams(location.search);
  // A UPI link shared into the installed app (Android share sheet) or a ?text= link.
  const shared = [q.get("title"), q.get("text"), q.get("url")].filter(Boolean).join(" ");
  const upiInText = (shared.match(/upi:\/\/\S+/i) || [])[0];
  if (upiInText) handleQr(upiInText, true, true);
  else if (shared.trim()) { $("mIn").value = shared.trim().slice(0, 2000); show("sMsg"); checkMessage(); }
  if (q.has("demo")) openDemo();
}).catch(() => toast("Could not load the model. Check your connection and reload.", true));
window.__kavachApp = {handleQr, openPayee, state: () => ({cur, device, L})};
})();
