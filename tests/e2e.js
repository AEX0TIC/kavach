// End-to-end test in a real (headless) Chrome: drives the app like a user would.
//   node tests/e2e.js                 serves web/ itself on a spare port
//   node tests/e2e.js https://site/   tests a hosted copy
// Chrome is found in the usual places, or set CHROME=<path>. Prints one line per check.
const { spawn } = require("child_process");
const fs = require("fs"), http = require("http"), os = require("os"), path = require("path");

const WEB = path.join(__dirname, "..", "web");
const CHROME = process.env.CHROME || [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
].find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
let failed = 0, passed = 0;
const check = (ok, what) => { console.log((ok ? "  ok    " : "  FAIL  ") + what); ok ? passed++ : failed++; };

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (p.endsWith("/")) p += "index.html";
      const f = path.join(WEB, path.normalize(p));
      if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" });
      fs.createReadStream(f).pipe(res);
    }).listen(0, "127.0.0.1", () => resolve([srv, `http://127.0.0.1:${srv.address().port}/`]));
  });
}

(async () => {
  if (!CHROME) { console.log("Chrome or Edge not found: set CHROME=<path>"); process.exit(2); }
  let srv = null, BASE = process.argv[2];
  if (!BASE) [srv, BASE] = await serve();
  if (!BASE.endsWith("/")) BASE += "/";
  const port = 9300 + Math.floor(Math.random() * 500);
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), "kavach-e2e-"));
  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`,
    "--no-first-run", "--mute-audio", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
  let targets = [];
  for (let i = 0; i < 60 && !targets.length; i++) {
    try { targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === "page"); } catch (e) {}
    await sleep(250);
  }
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0; const wait = new Map(), errors = [];
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); }
    if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errors.push(d.params.args.map((a) => a.value || a.description).join(" "));
  });
  const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const js = async (expr) => {
    const r = await cdp("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error("page JS failed: " + JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
    return r.result.result.value;
  };
  await cdp("Page.enable"); await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  const fresh = async (setup = "", query = "") => {
    await cdp("Page.navigate", { url: BASE }); await sleep(900);
    await js(`localStorage.clear(); ${setup}`);
    await cdp("Page.navigate", { url: BASE + query }); await sleep(1600);
  };
  const on = (el) => js(`return document.getElementById("${el}").classList.contains("on")`);
  const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const injected = () => js(`return document.querySelectorAll("img[src='x'], svg[onload], [onerror], [onmouseover]").length + (window.__pwn ? 100 : 0)`);
  const XSS = `<img src=x onerror="window.__pwn=1">`;

  console.log(`Testing ${BASE}\n`);

  console.log("Home");
  await fresh();
  check(await on("sHome"), "home screen opens");
  check(await js(`return document.querySelectorAll("#people li").length`) === 12, "12 saved contacts listed");
  check(await js(`return !!window.__kavachApp && document.getElementById("toast").textContent.indexOf("Could not load") < 0`), "app started and the model loaded");

  console.log("\nInvalid QR");
  await js(`window.__kavachApp.handleQr("https://example.com/offer", true)`); await sleep(400);
  check(await on("sHome") && !(await on("sPayee")), "a website QR goes nowhere");
  check(/invalid|QR/i.test(await js(`return document.getElementById("toast").textContent`)), "and says Invalid QR");

  console.log("\nInjection attempts (all should show as plain text)");
  await js(`window.__kavachApp.handleQr("upi://pay?pa=xss.test@ybl&pn=" + encodeURIComponent(${JSON.stringify(XSS + "KYC Desk")}) + "&tn=" + encodeURIComponent("<b onmouseover=x>refund</b>"), true)`);
  await sleep(600);
  check(await on("sPayee"), "QR with markup in the name opens the payee screen");
  check(await injected() === 0, "markup in the QR name and note is not run or rendered");
  check((await js(`return document.getElementById("pName").textContent`)).includes("<img"), "the name is shown as text");
  await js(`document.getElementById("pSaveName").value = ${JSON.stringify(XSS + "Bad")}; document.getElementById("pSave").requestSubmit()`);
  await sleep(500);
  await cdp("Page.reload"); await sleep(1500);
  check(await injected() === 0, "markup in a saved contact name is not rendered");
  await fresh();
  await click("#bMsg"); await sleep(300);
  await js(`document.getElementById("mIn").value = ${JSON.stringify(XSS + " Your KYC expired, account blocked, update now")}; document.getElementById("msgForm").requestSubmit()`);
  await sleep(800);
  check(await injected() === 0, "markup in a checked message is not rendered");
  await fresh("", "?text=" + encodeURIComponent(`<svg onload="window.__pwn=1"></svg> KYC expired, click link`));
  check(await injected() === 0, "markup in a shared message (share target) is not rendered");

  console.log("\nSafe payment to a saved contact, then history");
  await fresh();
  await click('#people [data-v="hemlata.shah62@oksbi"]'); await sleep(500);
  check(await on("sAmount"), "a saved contact goes straight to the amount screen");
  await js(`const a = document.getElementById("aAmt"); a.value = "250"; a.dispatchEvent(new Event("input", {bubbles: true}))`);
  await click("#aPay"); await sleep(1100);
  check(await on("pin") && !(await on("sheet")), "no warning, the UPI PIN screen opens");
  for (const k of ["1", "2", "3", "4"]) await click(`#pinKeys [data-k="${k}"]`);
  await click('#pinKeys [data-k="ok"]'); await sleep(1500);
  check(await on("done"), "receipt shown after the PIN");
  check(await js(`return JSON.parse(localStorage.getItem("kavach.history")).length`) === 1, "payment saved in history");
  await cdp("Page.reload"); await sleep(1500);
  await click("#bHist"); await sleep(400);
  check(await js(`return document.querySelectorAll("#hsList li").length`) === 1, "history survives closing the app");
  check(await js(`return !document.querySelector("#hsScam")`), "no top 'I've been scammed' button, only per payment");

  console.log("\nReport needs a yes");
  await click("#hsList .hrep"); await sleep(400);
  check(await on("scamHelp"), "'I've been scammed' opens help with 1930 and the complaint text");
  check(await js(`return !localStorage.getItem("kavach.reports") || localStorage.getItem("kavach.reports") === "{}"`), "opening help reports nothing");
  await click("#hRepBtn"); await sleep(200);
  check(await js(`return !document.getElementById("hRepAsk").hidden`), "report asks 'Are you sure?'");
  await click("#hRepNo"); await sleep(200);
  check(await js(`return !(JSON.parse(localStorage.getItem("kavach.reports") || "{}")["hemlata.shah62@oksbi"])`), "No reports nothing");
  await click("#hRepBtn"); await sleep(200); await click("#hRepYes"); await sleep(300);
  check(await js(`return JSON.parse(localStorage.getItem("kavach.reports"))["hemlata.shah62@oksbi"] === 1`), "Yes reports the account once");
  check(await js(`return JSON.parse(localStorage.getItem("kavach.history"))[0].reported === true`), "the payment is tagged Reported");
  await click("#hClose"); await sleep(200);

  console.log("\nDelete needs a yes");
  await click("#hsList .hdel"); await sleep(200);
  check(await js(`return !!document.querySelector("#hsList .hdelask")`), "delete asks first");
  await click("#hsList .hdelno"); await sleep(200);
  check(await js(`return JSON.parse(localStorage.getItem("kavach.history")).length`) === 1, "No keeps the payment");
  await click("#hsList .hdel"); await sleep(200); await click("#hsList .hdelyes"); await sleep(200);
  check(await js(`return JSON.parse(localStorage.getItem("kavach.history")).length`) === 0, "Yes deletes it");
  check(await js(`return !document.getElementById("hsEmpty").hidden`), "empty history message shown");

  console.log("\nNPCI rules: bank name, limits, 4 or 6-digit PIN");
  await fresh();
  await click('#people [data-v="hemlata.shah62@oksbi"]'); await sleep(500);
  check(await js(`return document.getElementById("aName").textContent`) === "Hemlata Shah", "pay screen shows the bank's name, not the nickname");
  check(/Mummy/.test(await js(`return document.getElementById("aVpa").textContent`)), "the nickname is only a hint ('Saved as Mummy')");
  const setAmt = (v) => js(`const a = document.getElementById("aAmt"); a.value = "${v}"; a.dispatchEvent(new Event("input", {bubbles: true}))`);
  await setAmt("150000");
  check(!(await js(`return document.getElementById("aLimit").hidden`)) && await js(`return document.getElementById("aPay").disabled`),
    "₹1,50,000 to a person: NPCI limit shown, Pay disabled");
  check(/1,00,000/.test(await js(`return document.getElementById("aLimit").textContent`)), "and the message names the ₹1,00,000 limit");
  await setAmt("100000");
  check(await js(`return document.getElementById("aLimit").hidden && !document.getElementById("aPay").disabled`), "exactly ₹1,00,000 is allowed");
  await setAmt("60000");
  await click("#aPay"); await sleep(1100);
  if (await on("sheet")) { await js(`document.getElementById("bPay").disabled = false`); await click("#bPay"); await sleep(300); }
  for (const k of "12345") await click(`#pinKeys [data-k="${k}"]`);
  check(await js(`return document.querySelectorAll("#pinDots i").length === 6 && document.querySelector("#pinKeys .ok").disabled`), "5 digits: six dots, OK still disabled");
  await click('#pinKeys [data-k="6"]');
  check(!(await js(`return document.querySelector("#pinKeys .ok").disabled`)), "6-digit PIN accepted");
  await click('#pinKeys [data-k="ok"]'); await sleep(1500);
  check(await on("done"), "payment of ₹60,000 completes");
  check(JSON.parse(await js(`return localStorage.getItem("kavach.history")`))[0].name === "Hemlata Shah", "history keeps the bank's name");
  await js(`document.getElementById("doneHome").click()`); await sleep(500);
  await click('#people [data-v="hemlata.shah62@oksbi"]'); await sleep(500);
  await setAmt("50000");
  const day = await js(`return document.getElementById("aLimit").textContent`);
  check(/40,000/.test(day) && await js(`return document.getElementById("aPay").disabled`), "₹50,000 more the same day: daily limit, ₹40,000 left");

  console.log("\nScam payment is stopped");
  await fresh();
  await click("#bId"); await sleep(300);
  await js(`document.getElementById("idIn").value = "sbikyc.update@ybl"; document.getElementById("idForm").requestSubmit()`); await sleep(600);
  check(!(await js(`return document.getElementById("pWarn").hidden`)), "typed scam UPI ID: warning before the amount");
  check(/warn block/.test(await js(`return document.getElementById("pWarn").className`)), "typed known scam-front account: the payee model is sure, so 'Stop'");
  // Check first: the careful mule account (few payers) typed by hand, at a large amount.
  await fresh();
  await click("#bId"); await sleep(300);
  await js(`document.getElementById("idIn").value = "trading.profits.vip@axl"; document.getElementById("idForm").requestSubmit()`); await sleep(600);
  check(await js(`return document.getElementById("pWarn").hidden`), "careful mule typed by hand: no warning before the amount");
  await click("#pGo"); await sleep(400);
  await js(`const a = document.getElementById("aAmt"); a.value = "20000"; a.dispatchEvent(new Event("input", {bubbles: true}));`);
  await click("#aPay"); await sleep(1100);
  check(await on("sheet") && !!(await js(`return document.getElementById("bSafe")`)) && !(await js(`return document.getElementById("bPay").disabled`)),
    "₹20,000 to it: 'Check first', one tap to go on, with 'This is safe'");
  await fresh();
  await js(`window.__kavachApp.handleQr("upi://pay?pa=sbikyc.update@ybl&pn=SBI%20KYC%20Desk", true)`); await sleep(600);
  check(/warn block/.test(await js(`return document.getElementById("pWarn").className`)), "scanned fake 'SBI KYC Desk' QR is 'Stop' at the payee screen");
  check(await js(`return document.getElementById("pGoOn").disabled`), "'Continue anyway' is locked at first");
  await sleep(5600);
  check(!(await js(`return document.getElementById("pGoOn").disabled`)), "and unlocks after 5 seconds");
  await click("#pGoOn"); await sleep(400);
  await js(`const a = document.getElementById("aAmt"); a.value = "4999"; a.dispatchEvent(new Event("input", {bubbles: true}));
    document.getElementById("aMsg").value = "Your SBI KYC has expired. Account blocked today. Pay 4999 verification fee";`);
  await click("#aPay"); await sleep(1100);
  check(await on("sheet"), "Stop warning opens after Pay");
  check(/99%/.test(await js(`return document.getElementById("vLvl").textContent`)), "risk shown as 99%");
  check(await js(`return document.getElementById("bPay").disabled`), "'Pay anyway' is locked during the countdown");
  await click("#bCancel"); await sleep(400);
  check(!(await js(`return localStorage.getItem("kavach.history")`)) || await js(`return JSON.parse(localStorage.getItem("kavach.history")).length === 0`), "cancelled payment is not saved as paid");

  console.log("\nStop warning in all 12 languages (live call + screen sharing from the presenter panel)");
  const langs = await js(`return Object.keys(window.KavachText)`);
  const enTitle = await js(`return window.KavachText.en.title.block`);
  for (const l of langs) {
    await fresh(`localStorage.setItem("kavach.lang", ${JSON.stringify(JSON.stringify(l))}); localStorage.setItem("kavach.device", JSON.stringify({call: 12, share: true}));`);
    await click("#bId"); await sleep(250);
    await js(`document.getElementById("idIn").value = "newfriend.test@okaxis"; document.getElementById("idForm").requestSubmit()`); await sleep(500);
    await click("#pGo"); await sleep(300);
    await js(`const a = document.getElementById("aAmt"); a.value = "20000"; a.dispatchEvent(new Event("input", {bubbles: true}));`);
    await click("#aPay"); await sleep(1100);
    const v = await js(`return {on: document.getElementById("sheet").classList.contains("on"), title: document.getElementById("vTitle").textContent,
      why: document.getElementById("vWhy").innerText, all: document.getElementById("sheet").innerText,
      wait: document.getElementById("bPay").textContent}`);
    const clean = v.on && v.title && v.why.length > 20 && !/undefined|\{[a-z]+\}|NaN/.test(v.all);
    const translated = ["en", "hinglish"].includes(l) || v.title !== enTitle;
    check(clean && translated && /30/.test(v.wait), `${l}: Stop shown, reasons filled, translated, 30 s wait while on a call`);
  }

  console.log("\nUPI AutoPay (mandates)");
  await fresh();
  const gym = "upi://mandate?pa=cultfit.payments@icici&pn=cult.fit&am=1499&amrule=MAX&recur=MONTHLY&validityend=31122027&mc=7997&cu=INR";
  await js(`window.__kavachApp.handleQr(${JSON.stringify(gym)}, true)`); await sleep(600);
  check(await on("sPayee") && await js(`return document.getElementById("pWarn").hidden`), "real gym AutoPay: no warning at the payee screen");
  await click("#pGo"); await sleep(400);
  check(!(await js(`return document.getElementById("aMandate").hidden`)), "AutoPay panel shown instead of a plain amount");
  check(/1,499 every month/.test(await js(`return document.getElementById("apMax").textContent`)), "panel says 'Up to ₹1,499 every month'");
  check(/15,000/.test(await js(`return document.getElementById("apInfo").textContent`)), "panel names the ₹15,000 no-PIN debit limit");
  check(/AutoPay/.test(await js(`return document.getElementById("aPay").textContent`)), "button says Approve AutoPay");
  await click("#aPay"); await sleep(1100);
  check(await on("pin") && !(await on("sheet")), "no warning, UPI PIN asked to approve");
  for (const k of "1234") await click(`#pinKeys [data-k="${k}"]`);
  await click('#pinKeys [data-k="ok"]'); await sleep(1500);
  check(await on("done") && /AutoPay/.test(await js(`return document.getElementById("doneT").textContent`)), "receipt says AutoPay set up");
  check(!(await js(`return localStorage.getItem("kavach.history")`)) || await js(`return JSON.parse(localStorage.getItem("kavach.history")).length === 0`),
    "approving a mandate is not saved as a payment");
  await fresh();
  const refund = "upi://mandate?pa=refund.desk2291@ibl&pn=Refund%20Desk&am=4999&amrule=MAX&recur=MONTHLY&tn=Approve%20AutoPay%20to%20receive%20your%20refund&cu=INR";
  await js(`window.__kavachApp.handleQr(${JSON.stringify(refund)}, true)`); await sleep(600);
  check(/warn block/.test(await js(`return document.getElementById("pWarn").className`)), "AutoPay 'refund' from a person: Stop at the payee screen");
  check(/AutoPay/.test(await js(`return document.querySelector("#pWhy li").textContent`)), "the first reason is about AutoPay");
  await fresh();
  const kyc = "upi://mandate?pa=kycverify.desk@ybl&pn=KYC%20Verification&am=15000&amrule=MAX&recur=ASPRESENTED&mc=7399&tn=Approve%20Rs%201%20AutoPay%20to%20complete%20KYC&cu=INR";
  await js(`window.__kavachApp.handleQr(${JSON.stringify(kyc)}, true, true)`); await sleep(600);
  const kycWhy = await js(`return document.getElementById("pWhy").innerText`);
  check(/₹1\b/.test(kycWhy) && /15,000/.test(kycWhy), "'approve ₹1' AutoPay: says it can take ₹15,000");

  console.log("\nFamily guardian");
  await fresh();
  await click("#bSettings"); await sleep(200);
  await js(`document.getElementById("gName").value = "Rahul (son)"; document.getElementById("gPhone").value = "12345"; document.getElementById("gForm").requestSubmit()`);
  check(!(await js(`return document.getElementById("gErr").hidden`)) && !(await js(`return localStorage.getItem("kavach.guardian")`)), "a wrong number is refused, nothing saved");
  await js(`document.getElementById("gPhone").value = "98765 43210"; document.getElementById("gForm").requestSubmit()`);
  check(JSON.parse(await js(`return localStorage.getItem("kavach.guardian")`)).phone === "919876543210", "a 10-digit number is saved with 91 in front");
  check(/Rahul/.test(await js(`return document.querySelector("#guard small").textContent`)), "home card names the guardian");
  await click("#setClose"); await sleep(200);
  await js(`window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }`);
  await js(`window.__kavachApp.handleQr("upi://pay?pa=sbikyc.update@ybl&pn=SBI%20KYC%20Desk", true)`); await sleep(600);
  await js(`document.getElementById("pGoOn").disabled = false`); await click("#pGoOn"); await sleep(400);
  await js(`const a = document.getElementById("aAmt"); a.value = "4999"; a.dispatchEvent(new Event("input", {bubbles: true}));
    document.getElementById("aMsg").value = "Your SBI KYC has expired. Account blocked today. Pay 4999 verification fee";`);
  await click("#aPay"); await sleep(1100);
  check(/Rahul/.test(await js(`return document.getElementById("vGuard").hidden ? "" : document.getElementById("vGuard").textContent`)), "Stop sheet says to tell Rahul before paying");
  check(/30/.test(await js(`return document.getElementById("bPay").textContent`)), "Pay anyway waits 30 seconds with a guardian set");
  await click("#bGuard"); await sleep(300);
  const wa = await js(`return window.__opened[0] || ""`);
  check(wa.startsWith("https://wa.me/919876543210?text=") && /4%2C999|4,999/.test(wa) && /sbikyc\.update/.test(decodeURIComponent(wa)), "one tap opens WhatsApp to Rahul with the amount and UPI ID");
  check(await on("done") && /Rahul/.test(await js(`return document.getElementById("doneT").textContent`)), "receipt says Rahul has been alerted, nothing paid");
  await fresh();
  await js(`window.__kavachApp.handleQr("upi://pay?pa=sbikyc.update@ybl&pn=SBI%20KYC%20Desk", true)`); await sleep(600);
  await js(`document.getElementById("pGoOn").disabled = false`); await click("#pGoOn"); await sleep(400);
  await js(`const a = document.getElementById("aAmt"); a.value = "4999"; a.dispatchEvent(new Event("input", {bubbles: true}));`);
  await click("#aPay"); await sleep(1100);
  check(await js(`return document.getElementById("vGuard").hidden && !!document.getElementById("bAsk") && !document.getElementById("bGuard")`), "without a guardian the sheet is as before (Ask family first)");

  console.log("\nOther pages");
  for (const p of ["lab.html", "quality.html", "qr.html"]) {
    const before = errors.length;
    await cdp("Page.navigate", { url: BASE + p }); await sleep(1800);
    const ok = await js(`return document.body.innerText.length > 200`);
    check(ok && errors.slice(before).filter((e) => !/vibrate|service ?worker|fonts\.g/i.test(e)).length === 0, `${p} loads with no script errors`);
  }

  const real = errors.filter((e) => !/vibrate|service ?worker|fonts\.g|ERR_|Failed to load resource/i.test(e));
  check(real.length === 0, "no script errors anywhere" + (real.length ? `: ${real.slice(0, 3).join(" | ")}` : ""));

  console.log(`\n${passed} passed, ${failed} failed`);
  ws.close(); chrome.kill(); if (srv) srv.close();
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {}
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
