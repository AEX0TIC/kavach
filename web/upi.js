/* Reads a UPI QR (upi://pay?pa=...&pn=...&am=...&tn=...&mc=...) and turns it,
 * plus what the app knows about the payee and the phone, into the input for
 * Kavach.assess(). Runs in the browser and in Node (for tests). */
(function (root) {
  "use strict";

  function parseUpi(text) {
    const s = String(text || "").trim();
    if (!/^upi:\/\/(pay|collect)\?/i.test(s)) return null;
    const p = {};
    for (const part of s.slice(s.indexOf("?") + 1).split("&")) {
      const i = part.indexOf("=");
      if (i < 1) continue;
      let v = part.slice(i + 1);
      try { v = decodeURIComponent(v.replace(/\+/g, " ")); } catch (e) { /* keep raw */ }
      p[part.slice(0, i).toLowerCase()] = v;
    }
    if (!p.pa || !/^[\w.\-]{2,256}@[a-z][\w]{1,64}$/i.test(p.pa)) return null;
    const am = Number(p.am);
    return {
      vpa: p.pa.toLowerCase(),
      name: (p.pn || "").trim().slice(0, 80),
      amount: p.am && am > 0 ? am : null,
      note: (p.tn || "").trim().slice(0, 200),
      merchantCode: (p.mc || "").trim(),
    };
  }

  function makeUpi({ vpa, name = "", amount = null, note = "", merchantCode = "" }) {
    const q = new URLSearchParams({ pa: vpa, pn: name });
    if (amount) q.set("am", String(amount));
    if (note) q.set("tn", note);
    if (merchantCode) q.set("mc", merchantCode);
    q.set("cu", "INR");
    return "upi://pay?" + q.toString().replace(/\+/g, "%20").replace(/%40/g, "@");
  }

  // Names that claim to be a bank, government office, utility or support desk.
  const OFFICIAL = /\b(sbi|hdfc|icici|axis|pnb|kotak|canara|baroda|rbi|reserve bank|bank|police|cbi|cyber ?cell|court|customs|income ?tax|gst|electricity|bijli|bescom|power|kyc|refund|support|customer ?care|helpline|desk|officer|verification|government|govt|trai|uidai|aadhaar|courier|india post)\b/i;
  const officialClaim = (name) => { const m = String(name || "").match(OFFICIAL); return m ? m[0] : ""; };

  /** upi: parsed QR. ctx: {directory, trusted, message, amount, usualAmount, isCollect, callMinutes, screenShare, now} */
  function buildTx(upi, ctx) {
    const d = (ctx.directory || {})[upi.vpa] || {};
    const claim = officialClaim(upi.name);
    const isMerchant = !!upi.merchantCode || d.type === "merchant";
    const hour = (ctx.now || new Date()).getHours();
    return {
      claim, isMerchant, known: !!(ctx.directory || {})[upi.vpa],
      tx: {
        message: [ctx.message, upi.note].filter((x) => x && x.trim()).join("\n"),
        amount: ctx.amount || upi.amount || 0,
        usualAmount: ctx.usualAmount || 600,
        pastPaymentsToPayee: d.past || 0,
        payeeAgeDays: d.age ?? null,
        payeeReports: d.reports || 0,
        isCollect: !!ctx.isCollect,
        // An official-sounding name on a UPI ID that is not a registered merchant.
        nameMismatch: !!claim && !isMerchant,
        screenShare: !!ctx.screenShare,
        onCallMinutes: ctx.callMinutes || 0,
        lateNight: hour >= 23 || hour < 5,
        userTrusted: Object.prototype.hasOwnProperty.call(ctx.trusted || {}, upi.vpa),
      },
    };
  }

  root.KavachUpi = { parseUpi, makeUpi, officialClaim, buildTx };
  if (typeof module !== "undefined") module.exports = root.KavachUpi;
})(typeof window !== "undefined" ? window : globalThis);
