/* Reads a UPI QR (upi://pay?pa=...&pn=...&am=...&tn=...&mc=...), checks it for
 * signs of a fake or tampered QR, and turns it, plus what the app knows about
 * the payee and the phone, into the input for Kavach.assess().
 * Runs in the browser and in Node (for tests). */
(function (root) {
  "use strict";

  const AGE_CAP = 3000;                 // oldest account age (days) the payee model has seen
  const VPA_RE = /^[a-z0-9][a-z0-9.\-_]{1,255}@[a-z][a-z0-9]{1,63}$/i;

  // UPI AutoPay (e-mandate) frequencies, as written in upi://mandate links.
  const RECUR = ["ONETIME", "DAILY", "WEEKLY", "FORTNIGHTLY", "MONTHLY", "BIMONTHLY", "QUARTERLY", "HALFYEARLY", "YEARLY", "ASPRESENTED"];
  const ddmmyyyy = (v) => { const m = /^(\d{2})(\d{2})(\d{4})$/.exec(v || ""); return m ? m[3] + "-" + m[2] + "-" + m[1] : ""; };

  /** Returns the parsed payment, or null if this is not a valid UPI payment QR.
   *  upi://mandate links (AutoPay) come back with a `mandate` field: {max, rule, recur, start, end}. */
  function parseUpi(text) {
    const s = String(text || "").trim();
    if (s.length > 2000 || !/^upi:\/\/(pay|mandate)\/?\?/i.test(s)) return null;
    const isMandate = /^upi:\/\/mandate/i.test(s);
    const p = {};
    for (const part of s.slice(s.indexOf("?") + 1).split("&")) {
      const i = part.indexOf("=");
      if (i < 1) continue;
      let v = part.slice(i + 1).replace(/\+/g, " ");
      try { v = decodeURIComponent(v); } catch (e) { /* real QRs sometimes carry a bare "%": keep the raw text */ }
      const k = part.slice(0, i).toLowerCase().trim();
      if (k in p) {
        // Two payees or two amounts is the classic tampered-QR trick. Other repeats are just sloppy QRs.
        if (["pa", "pn", "am"].includes(k) && p[k] !== v) return null;
        continue;
      }
      p[k] = v.trim();
    }
    if (!p.pa || !VPA_RE.test(p.pa)) return null;
    if (p.cu && p.cu.toUpperCase() !== "INR") return null;
    if (p.am && !/^\d{1,7}(\.\d{1,2})?$/.test(p.am)) return null;
    if (p.am && Number(p.am) === 0) p.am = "";            // "am=0.00" means "you enter the amount"
    if (p.mc && (!/^\d{4}$/.test(p.mc) || p.mc === "0000")) p.mc = "";  // malformed, or 0000 = personal QR
    let mandate = null;
    if (isMandate) {
      // An AutoPay mandate must say how much it may take; with amrule=MAX that is the most per debit.
      if (!p.am) return null;
      const recur = String(p.recur || "").toUpperCase();
      mandate = {
        max: Number(p.am),
        rule: String(p.amrule || "MAX").toUpperCase() === "EXACT" ? "EXACT" : "MAX",
        recur: RECUR.includes(recur) ? recur : "ASPRESENTED",
        start: ddmmyyyy(p.validitystart), end: ddmmyyyy(p.validityend),
      };
    }
    return {
      vpa: p.pa.toLowerCase(),
      name: (p.pn || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80),
      amount: p.am ? Number(p.am) : null,
      note: (p.tn || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 200),
      merchantCode: (p.mc || "").trim(),
      mandate,
    };
  }

  function makeUpi({ vpa, name = "", amount = null, note = "", merchantCode = "", mandate = null }) {
    const q = new URLSearchParams({ pa: vpa, pn: name });
    if (amount) q.set("am", String(amount));
    if (note) q.set("tn", note);
    if (merchantCode) q.set("mc", merchantCode);
    if (mandate) {
      q.set("amrule", mandate.rule || "MAX");
      q.set("recur", mandate.recur || "MONTHLY");
      const d = (iso) => iso.slice(8, 10) + iso.slice(5, 7) + iso.slice(0, 4);
      if (mandate.start) q.set("validitystart", d(mandate.start));
      if (mandate.end) q.set("validityend", d(mandate.end));
    }
    q.set("cu", "INR");
    return "upi://" + (mandate ? "mandate" : "pay") + "?" + q.toString().replace(/\+/g, "%20").replace(/%40/g, "@");
  }

  // Handles issued by UPI apps and banks (NPCI's published list, most used ones).
  const HANDLES = new Set(("okaxis okhdfcbank okicici oksbi okbizaxis okbizicici ybl ibl axl paytm ptyes ptaxis pthdfc ptsbi " +
    "apl yapl rapl upi sbi icici hdfcbank axisbank kotak kmbl fbpe yesbank yesbankltd ikwik freecharge pockets " +
    "idfcfirst idfcbank indus federal barodampay pnb cnrb unionbank uboi boi aubank rbl dbs airtel jio superyes " +
    "slc naviaxis jupiteraxis waicici waaxis wahdfcbank wasbi abfspay timecosmos kbl kvb sib citi hsbc sc " +
    "postbank indianbank iob centralbank mahb ucobank psb equitas ujjivan fino nsdl").split(" "));
  const handleOf = (vpa) => String(vpa).split("@")[1] || "";
  const knownHandle = (vpa) => HANDLES.has(handleOf(vpa).toLowerCase());

  // Names that claim to be a bank, government office, utility or support desk.
  const OFFICIAL = /\b(sbi|hdfc|icici|axis|pnb|kotak|canara|baroda|rbi|reserve bank|bank|police|cbi|cyber ?cell|court|customs|income ?tax|gst|electricity|bijli|bescom|power|kyc|refund|support|customer ?care|helpline|desk|officer|verification|government|govt|trai|uidai|aadhaar|courier|india post|army|lottery|kbc)\b/i;
  const officialClaim = (name) => { const m = String(name || "").match(OFFICIAL); return m ? m[0] : ""; };

  // "Pay to receive" wording: scanning a QR or entering a PIN never brings money in.
  const RECEIVE = /\b(receive|refund|cashback|claim|reward|prize|won|winning|credit(ed)? to you)\b|पाने|प्राप्त|रिफंड|कैशबैक|ইনাম|রিফান্ড|ரீஃபண்ட்|రీఫండ్|ರೀಫಂಡ್|રિફંડ|ਰਿਫੰਡ|ରିଫଣ୍ଡ|റീഫണ്ട്/i;

  // Latin letters mixed with look-alike Cyrillic or Greek letters ("SBІ" with a Cyrillic І).
  const lookalike = (s) => /[A-Za-z]/.test(s) && /[\u0370-\u03ff\u0400-\u04ff]/.test(s);

  const words = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z\s]/g, " ").split(/\s+/)
    .filter((w) => w.length >= 3 && !["the", "and", "store", "shop", "pvt", "ltd", "limited", "services", "kumar", "bhai"].includes(w));
  /** Does the name on the QR plausibly belong to the bank account holder? */
  function namesMatch(qrName, bankName) {
    if (!qrName || !bankName) return true;
    const a = words(qrName), b = new Set(words(bankName));
    if (!a.length || !b.size) return true;
    return a.some((w) => b.has(w) || [...b].some((x) => x.startsWith(w.slice(0, 4)) && w.length >= 4));
  }

  /** Checks on the QR itself. entry: directory facts for this UPI ID (or undefined). */
  function qrChecks(upi, entry, fromQr) {
    const out = {};
    if (!knownHandle(upi.vpa)) out.unknownHandle = handleOf(upi.vpa);
    if (fromQr && entry && entry.kind === "person" && upi.name && !namesMatch(upi.name, entry.bank))
      out.nameMismatch = { qr: upi.name, bank: entry.bank };
    if (fromQr && upi.merchantCode && entry && entry.kind === "person") out.fakeMerchant = true;
    if (RECEIVE.test(upi.note) || (fromQr && RECEIVE.test(upi.name))) out.receiveTrick = true;
    if (lookalike(upi.name) || lookalike(upi.vpa)) out.lookalike = true;
    return out;
  }


  // ---- NPCI rules for UPI payments ----
  // P2P: Rs 1 lakh a payment and a day (unchanged by the circular of Aug 2025).
  // Verified merchants in some categories may take more (NPCI, from 15 Sep 2025; earlier
  // circulars for hospitals, education and tax). Banks may set lower limits inside these.
  const LAKH = 100000;
  const CATEGORIES = [
    { key: "capital", mcc: ["6211"], perTx: 5 * LAKH, perDay: 10 * LAKH },               // capital markets
    { key: "insurance", mcc: ["6300", "5960"], perTx: 5 * LAKH, perDay: 10 * LAKH },
    { key: "travel", mcc: ["4511", "4722", "4112", "4131", "7011"], perTx: 5 * LAKH, perDay: 10 * LAKH },
    { key: "government", mcc: ["9311", "9399", "9222", "9402"], perTx: 5 * LAKH, perDay: 10 * LAKH },   // tax, GeM, government
    { key: "health", mcc: ["8062", "8011", "8099"], perTx: 5 * LAKH, perDay: 5 * LAKH },   // hospitals
    { key: "education", mcc: ["8211", "8220", "8241", "8244", "8249", "8299"], perTx: 5 * LAKH, perDay: 5 * LAKH },
    { key: "jewellery", mcc: ["5944"], perTx: 2 * LAKH, perDay: 6 * LAKH },
  ];
  const NPCI = {
    p2pPerTx: LAKH, p2pPerDay: LAKH, merchantPerTx: LAKH, merchantPerDay: LAKH,
    p2pCountPerDay: 20,                       // person-to-person payments in a rolling 24 hours
    p2pCollectEnd: "2025-10-01",              // NPCI/UPI/OC/220/2025-26: no P2P collect requests from this date
    pinLengths: [4, 6],                       // the bank decides which
    categories: CATEGORIES,
    // UPI AutoPay: setting up a mandate always needs the PIN. Later debits up to Rs 15,000 go
    // through without it (Rs 1 lakh for mutual funds, insurance premiums and credit card bills,
    // RBI, Dec 2023). The bank sends a notice at least 24 hours before each debit.
    mandatePinFree: 15000,
    mandatePinFreeHigh: { amount: LAKH, mcc: ["6211", "6300", "5960"] },
  };

  /** Debits up to this amount go through without the PIN for this payee's AutoPay. */
  const mandatePinFree = (upi, a) => NPCI.mandatePinFreeHigh.mcc.includes(String((a && a.mcc) || upi.merchantCode || ""))
    ? NPCI.mandatePinFreeHigh.amount : NPCI.mandatePinFree;

  // Amounts written in a note or message ("Rs 1", "₹1", "1 rupee"): what the person was told they will pay.
  const AMOUNT_RE = /(?:₹|rs\.?|inr|rupees?)\s*([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*(?:rs\b|rupees?|रुपये|रुपए)/gi;
  function toldAmounts(text) {
    const out = [];
    for (const m of String(text || "").matchAll(AMOUNT_RE)) {
      const n = Number(String(m[1] || m[2]).replace(/,/g, ""));
      if (n > 0 && n < 1e7) out.push(n);
    }
    return out;
  }

  /** A payee is a verified merchant only if Paytm's directory says so; a merchant code on a personal account is not enough. */
  const verifiedMerchant = (upi, a) => a ? a.kind === "merchant" : false;

  /** NPCI limits for paying this payee: {kind: "p2p"|"merchant"|category key, perTx, perDay}. */
  function limitFor(upi, a) {
    if (!verifiedMerchant(upi, a)) return { kind: "p2p", perTx: NPCI.p2pPerTx, perDay: NPCI.p2pPerDay };
    const mcc = String((a && a.mcc) || upi.merchantCode || "");
    const c = CATEGORIES.find((x) => x.mcc.includes(mcc));
    return c ? { kind: c.key, perTx: c.perTx, perDay: c.perDay } : { kind: "merchant", perTx: NPCI.merchantPerTx, perDay: NPCI.merchantPerDay };
  }

  /** Checks a payment against the NPCI limits, given the payments already made on this phone.
   *  history: [{vpa, amt, at}], newest first. Returns null if allowed, else {code: "tx"|"day"|"count", max, used?}. */
  function checkLimits(amount, upi, a, history, accounts, now) {
    const lim = limitFor(upi, a);
    if (amount > lim.perTx) return { code: "tx", max: lim.perTx, kind: lim.kind };
    // Approving an AutoPay mandate moves no money now, so only the per-payment limit applies to its cap.
    if (upi.mandate) return null;
    const since = (now || new Date()).getTime() - 24 * 3600 * 1000;
    const recent = (history || []).filter((h) => new Date(h.at).getTime() > since);
    // Category payments count against their own daily limit; P2P and ordinary merchant payments share Rs 1 lakh a day.
    const standard = (k) => k === "p2p" || k === "merchant";
    const kindOf = (h) => limitFor({ vpa: h.vpa }, (accounts || {})[h.vpa]).kind;
    const same = recent.filter((h) => standard(lim.kind) ? standard(kindOf(h)) : kindOf(h) === lim.kind);
    const used = same.reduce((s, h) => s + (+h.amt || 0), 0);
    if (used + amount > lim.perDay) return { code: "day", max: lim.perDay, used, kind: lim.kind };
    if (lim.kind === "p2p" && recent.filter((h) => kindOf(h) === "p2p").length >= NPCI.p2pCountPerDay)
      return { code: "count", max: NPCI.p2pCountPerDay, kind: lim.kind };
    return null;
  }

  /** upi: parsed QR. ctx: {db, payeeModel, trusted, message, amount, usualAmount, isCollect, callMinutes, screenShare, fromQr, extraReports, now} */
  function buildTx(upi, ctx) {
    const db = ctx.db || { accounts: {}, contacts: {} };
    const a = (db.accounts || {})[upi.vpa];
    const c = (db.contacts || {})[upi.vpa];
    const qr = qrChecks(upi, a, !!ctx.fromQr);
    const claim = officialClaim(upi.name);
    const isMerchant = !!upi.merchantCode || (a && a.kind === "merchant");
    const hour = (ctx.now || new Date()).getHours();
    const extra = ctx.extraReports || 0;
    let payeeMule = null, payeeFacts = null;
    if (a && a.f && ctx.payeeModel && root.Kavach) {
      const f = a.f.slice();
      f[12] += extra;                                   // reports added from this phone
      // The payee model was trained on accounts up to about 3,000 days old; older ones fall
      // off the edge of its trees (an 11-year-old utility scored 0.22), so age is capped there.
      f[0] = Math.min(f[0], AGE_CAP);
      payeeMule = root.Kavach.payeeRisk(ctx.payeeModel, f);
      payeeFacts = { days: a.age, payers: f[3], states: f[4], hold: Math.round(Math.pow(10, f[9]) - 1), reports: f[12] };
    }
    const past = c ? c.paid : (a && a.past) || 0;
    const message = [ctx.message, upi.note].filter((x) => x && x.trim()).join("\n");
    const told = upi.mandate ? toldAmounts(message) : [];
    return {
      claim, isMerchant, known: !!a, contact: c || null, account: a || null, qr,
      tx: {
        message,
        amount: ctx.amount || upi.amount || 0,
        usualAmount: ctx.usualAmount || 600,
        pastPaymentsToPayee: past,
        payeeAgeDays: a ? a.age : null,
        payeeReports: (a ? a.reports : 0) + extra,
        payeeMule, payeeFacts, qr,
        isCollect: !!ctx.isCollect,
        payeeIsMerchant: verifiedMerchant(upi, a) || (!a && !!upi.merchantCode),
        // An official-sounding name on a UPI ID that is not a registered merchant.
        nameMismatch: !!claim && !isMerchant,
        screenShare: !!ctx.screenShare,
        onCallMinutes: ctx.callMinutes || 0,
        lateNight: hour >= 23 || hour < 5,
        // AutoPay: the most it can take each time, how often, the smallest amount the note or
        // message mentioned, and whether it reached the user as a link or request they did not start.
        mandate: upi.mandate ? {
          max: upi.mandate.max, recur: upi.mandate.recur, told: told.length ? Math.min(...told) : null,
          requested: !!ctx.mandateRequested, pinFree: mandatePinFree(upi, a),
        } : null,
        userTrusted: !!c || Object.prototype.hasOwnProperty.call(ctx.trusted || {}, upi.vpa),
      },
    };
  }

  root.KavachUpi = { parseUpi, makeUpi, officialClaim, qrChecks, namesMatch, knownHandle, buildTx, limitFor, checkLimits, toldAmounts, NPCI };
  if (typeof module !== "undefined") module.exports = root.KavachUpi;
})(typeof window !== "undefined" ? window : globalThis);
