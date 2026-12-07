// Razorpay: the brand's own payments, fees (with GST), refunds and settlements.
// API keys: Razorpay Dashboard › Account & Settings › API Keys (key ID rzp_live_…, key secret). Basic auth.
// Webhooks (optional): Dashboard › Account & Settings › Webhooks, events payment.captured, payment.failed, refund.processed,
// settlement.processed, with a webhook secret; requests carry X-Razorpay-Signature = HMAC-SHA256 hex of the body.
const base = () => (process.env.RAZORPAY_API_URL || "https://api.razorpay.com").replace(/\/$/, "") + "/v1";
const rs = paise => Math.round(Number(paise || 0)) / 100;

async function get(f, path, params = {}) {
  if (!f.key_id || !f.key_secret) throw new Error("Enter the Razorpay key ID and key secret.");
  if (!/^rzp_(live|test)_\w+$/.test(f.key_id)) throw new Error("The key ID starts with rzp_live_ (or rzp_test_ for test mode).");
  const u = new URL(base() + path); for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  let res;
  try { res = await fetch(u, { headers: { authorization: "Basic " + Buffer.from(`${f.key_id}:${f.key_secret}`).toString("base64") }, signal: AbortSignal.timeout(30000) }); }
  catch (e) { throw new Error(e.name === "TimeoutError" ? "Razorpay did not answer within 30 seconds." : "Could not reach Razorpay."); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const auth = res.status === 401;
    throw Object.assign(new Error(auth ? "Razorpay refused the key ID or key secret. Check them in Razorpay Dashboard › Account & Settings › API Keys." : `Razorpay answered with an error: ${j?.error?.description || res.status}.`), { auth });
  }
  return j;
}

// All items of a collection between two times (count up to 100 per page, skip to page)
async function all(f, path, from, to, max = 20000) {
  const out = [];
  for (let skip = 0; skip < max; skip += 100) {
    const j = await get(f, path, { from, to, count: 100, skip });
    const items = j.items || [];
    out.push(...items);
    if (items.length < 100) break;
  }
  return out;
}

export async function razorpayCheck(f) {
  const j = await get(f, "/payments", { count: 1 });
  return { mode: f.key_id.startsWith("rzp_test_") ? "test" : "live", any: (j.items || []).length > 0 };
}

export async function savePayment(db, orgId, p) {
  if (!p?.id) return;
  await db.q(`insert into razorpay_payments (org_id, id, order_id, amount, currency, status, method, fee, tax, amount_refunded, international, created_at, updated_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, to_timestamp($12), now())
    on conflict (org_id, id) do update set order_id=excluded.order_id, amount=excluded.amount, status=excluded.status, method=excluded.method, fee=excluded.fee, tax=excluded.tax,
      amount_refunded=excluded.amount_refunded, international=excluded.international, updated_at=now()`,
    [orgId, p.id, p.order_id || null, rs(p.amount), p.currency || null, p.status || null, p.method || null, rs(p.fee), rs(p.tax), rs(p.amount_refunded), !!p.international, Number(p.created_at) || Date.now() / 1000]);
}
export async function saveSettlement(db, orgId, s) {
  if (!s?.id) return;
  await db.q(`insert into razorpay_settlements (org_id, id, amount, fees, tax, status, utr, created_at) values ($1,$2,$3,$4,$5,$6,$7, to_timestamp($8))
    on conflict (org_id, id) do update set amount=excluded.amount, fees=excluded.fees, tax=excluded.tax, status=excluded.status, utr=excluded.utr`,
    [orgId, s.id, rs(s.amount), rs(s.fees), rs(s.tax), s.status || null, s.utr || null, Number(s.created_at) || Date.now() / 1000]);
}

export async function syncRazorpay(db, orgId, f, { days = 3 } = {}) {
  const to = Math.floor(Date.now() / 1000), from = to - days * 86400;
  const payments = await all(f, "/payments", from, to);
  for (const p of payments) await savePayment(db, orgId, p);
  const settlements = await all(f, "/settlements", from, to, 2000);
  for (const s of settlements) await saveSettlement(db, orgId, s);
  const captured = payments.filter(p => p.status === "captured" || p.status === "refunded");
  const fees = captured.reduce((a, p) => a + rs(p.fee), 0);
  return `${payments.length} payment${payments.length === 1 ? "" : "s"} (${captured.length} captured, ₹${Math.round(fees).toLocaleString("en-IN")} in fees) and ${settlements.length} settlement${settlements.length === 1 ? "" : "s"} in the last ${days} days.`;
}

// Webhook events: payment.*, refund.*, settlement.processed
export async function applyRazorpayEvent(db, orgId, body) {
  const p = body?.payload;
  if (!p) return false;
  if (p.payment?.entity) await savePayment(db, orgId, p.payment.entity);
  if (p.settlement?.entity) await saveSettlement(db, orgId, p.settlement.entity);
  return !!(p.payment?.entity || p.settlement?.entity);
}
