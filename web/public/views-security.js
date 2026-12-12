"use strict";
/* Account › Security: two-step verification, recovery codes, password, signed-in devices, sign-in history. */
const SEC_EVENT = { success: ["Signed in", "ok"], recovery_code: ["Signed in with a recovery code", "warn"], wrong_password: ["Wrong password", "bad"], wrong_code: ["Wrong code", "bad"],
  locked: ["Blocked: account locked", "bad"], code_needed: ["Password right, code asked", "mut"], password_changed: ["Password changed", "info"], two_step_on: ["Two-step turned on", "ok"], two_step_off: ["Two-step turned off", "warn"] };
function secDevice(ua) {
  const u = String(ua || "");
  const b = /Edg\//.test(u) ? "Edge" : /Chrome\//.test(u) ? "Chrome" : /Firefox\//.test(u) ? "Firefox" : /Safari\//.test(u) ? "Safari" : "Browser";
  const o = /iPhone|iPad/.test(u) ? "iPhone or iPad" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac OS X/.test(u) ? "Mac" : /Linux/.test(u) ? "Linux" : "";
  return o ? `${b} on ${o}` : b;
}
VIEWS["account-security"] = () => {
  if (!S.sec) { api("GET", "/api/account/security").then(r => { S.sec = r; render(); }).catch(e => toast(e.message)); return head("Security", "") + `<p class="note">Loading…</p>`; }
  const X = S.sec, setup = S.secSetup, codes = S.secCodes;
  const top = head("Security", "Protect your Pulse Navigator account from stolen passwords and fake sign-in pages.");
  const status = strip([X.twoStep ? { t: "good", h: "Two-step verification is on", p: `since ${fmtD(X.twoStepSince)} · ${X.recoveryLeft} recovery codes left` } : { t: "bad", h: "Two-step verification is off", p: "a stolen password is enough to get in" },
    { h: `${X.sessions.length} signed-in device${X.sessions.length === 1 ? "" : "s"}`, p: `signed out after ${X.idleHours} hours of no use` },
    { h: "Encrypted", p: "connected-app keys and codes stored with AES-256" }]);
  let tfa;
  if (codes) tfa = `<p style="margin-top:0"><b>Save these recovery codes now.</b> Each works once if you lose your phone. They won't be shown again.</p>
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,160px));gap:6px 18px;font-family:ui-monospace,monospace;font-size:15px;margin:10px 0">${codes.map(c => `<span>${esc(c)}</span>`).join("")}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn sm" data-act="seccopy">Copy codes</button><button type="button" class="btn sm pri" data-act="secdone">I've saved them</button></div>`;
  else if (X.twoStep) tfa = `<p style="margin-top:0">When you sign in, Pulse Navigator asks for your password and a 6-digit code from your authenticator app. Someone who steals your password, for example through a fake sign-in page, still can't get in without your phone.</p>
      <form id="secRecForm" class="form" style="grid-template-columns:1fr auto;margin-top:12px"><label class="f">Password, to make new recovery codes<input class="inp" type="password" id="secRecPw" autocomplete="current-password"></label><button class="btn" type="submit">New recovery codes</button></form>
      <details style="margin-top:14px"><summary>Turn off two-step verification</summary><form id="secOffForm" class="form" style="grid-template-columns:1fr 1fr auto;margin-top:10px"><label class="f">Password<input class="inp" type="password" id="secOffPw" autocomplete="current-password"></label><label class="f">Code or recovery code<input class="inp" id="secOffCode" autocomplete="one-time-code"></label><button class="btn" type="submit">Turn off</button></form></details>`;
  else if (setup) tfa = `<ol style="margin:0 0 12px;padding-left:20px;line-height:1.7"><li>Install an authenticator app: Google Authenticator, Microsoft Authenticator or 1Password.</li>
      <li>Add an account and choose <b>Enter a setup key</b>. Name it Pulse Navigator and type this key: <code style="font-size:15px;letter-spacing:1px;user-select:all">${esc(setup.secret)}</code>. On this phone you can <a href="${esc(setup.uri)}">open it in your authenticator app</a> instead.</li>
      <li>Type the 6-digit code the app shows.</li></ol>
      <form id="secOnForm" class="form" style="grid-template-columns:200px auto"><label class="f">6-digit code<input class="inp" id="secOnCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label><button class="btn pri" type="submit">Turn on</button></form>`;
  else tfa = `<p style="margin-top:0">Add a second step to sign-in: a 6-digit code from an authenticator app on your phone. This is the best protection against phishing and stolen passwords. Recommended for everyone, and especially owners and admins.</p><button type="button" class="btn pri" data-act="secsetup" data-busy="Starting">Set up two-step verification</button>`;
  const tfaCard = card("Two-step verification", tfa);
  const pwCard = card("Password", `<p style="margin-top:0">${X.passwordChangedAt ? `Last changed ${fmtD(X.passwordChangedAt)}. ` : ""}Use at least 12 characters, ideally a few unrelated words. Changing it signs out your other devices.</p>
    <form id="secPwForm" class="form" style="grid-template-columns:1fr 1fr auto"><label class="f">Current password<input class="inp" type="password" id="secPwCur" autocomplete="current-password"></label><label class="f">New password<input class="inp" type="password" id="secPwNew" autocomplete="new-password" minlength="12"></label><button class="btn" type="submit">Change password</button></form>`);
  const devCard = card("Signed-in devices", table([{ l: "Device", left: true }, "IP address", "Signed in", "Last active", "Two-step", ""], X.sessions.map(s => [{ v: s.device || "", h: `${esc(secDevice(s.device))}${s.current ? ` ${pill("This device", "info").h}` : ""}` }, s.ip || "–", fmtDT(s.createdAt), fmtDT(s.lastSeenAt), s.twoStep ? pill("Yes", "ok") : pill("No", "mut"),
      s.current ? "" : { v: "", h: `<button type="button" class="btn sm ghost" data-act="secrevoke" data-id="${esc(s.id)}">Sign out</button>` }]), { name: "devices" })
    + `<p class="note">Don't recognise a device? Sign it out and change your password.</p>`, { right: X.sessions.length > 1 ? `<button type="button" class="btn sm" data-act="secothers">Sign out all other devices</button>` : "" });
  const evCard = card("Recent sign-in activity", X.events.length ? table([{ l: "When", left: true }, { l: "What happened", left: true }, "IP address", { l: "Device", left: true }], X.events.map(e => [fmtDT(e.created_at), pill(...(SEC_EVENT[e.outcome] || [e.outcome, "mut"])), e.ip || "–", secDevice(e.user_agent)]), { name: "sign-in-activity", max: 420 }) : `<p class="note" style="margin-top:0">Nothing yet.</p>`);
  const tips = card("Spotting fake sign-in pages", `<ul style="margin:0;padding-left:18px;line-height:1.7"><li>Pulse Navigator only lives at <b>www.dumbledo.com/pulse-navigator</b>. Check the address bar before typing your password.</li>
    <li>We never ask for your password, sign-in code or recovery codes by phone, email, SMS or WhatsApp.</li><li>Connect apps (Amazon, Meta, Google, Razorpay) only from Connections inside Pulse, never from a link someone sends you.</li>
    <li>After 5 wrong passwords an account is locked for 15 minutes, and every attempt shows up above.</li></ul>`);
  return top + status + tfaCard + pwCard + devCard + evCard + tips;
};
window.secAct = async (a, d, b) => {
  const reload = () => { S.sec = null; render(); };
  if (a === "secsetup") { const r = await act(() => api("POST", "/api/account/2fa/setup"), b); if (r) { S.secSetup = r; render(); } }
  if (a === "secdone") { S.secCodes = null; reload(); }
  if (a === "seccopy") { try { await navigator.clipboard.writeText(S.secCodes.join("\n")); toast("Copied"); } catch { toast("Select the codes and copy them."); } }
  if (a === "secrevoke") { if (await act(() => api("DELETE", `/api/account/sessions/${d.id}`, {}), b)) { toast("Device signed out"); reload(); } }
  if (a === "secothers") { const r = await act(() => api("POST", "/api/account/sessions/others"), b); if (r) { toast(`${r.signedOut} device${r.signedOut === 1 ? "" : "s"} signed out`); reload(); } }
};
window.secSubmit = async (id, btn) => {
  const val = x => ($(x) ? $(x).value : "");
  if (id === "secOnForm") { const r = await act(() => api("POST", "/api/account/2fa/enable", { code: val("secOnCode").trim() }), btn); if (r) { S.secSetup = null; S.secCodes = r.recoveryCodes; S.sec = null; toast("Two-step verification is on"); render(); } }
  if (id === "secRecForm") { const r = await act(() => api("POST", "/api/account/2fa/recovery", { password: val("secRecPw") }), btn); if (r) { S.secCodes = r.recoveryCodes; render(); } }
  if (id === "secOffForm") { const r = await act(() => api("POST", "/api/account/2fa/disable", { password: val("secOffPw"), code: val("secOffCode").trim() }), btn); if (r) { toast("Two-step verification is off"); S.sec = null; render(); } }
  if (id === "secPwForm") { const r = await act(() => api("POST", "/api/account/password", { current: val("secPwCur"), next: val("secPwNew") }), btn); if (r) { toast("Password changed. Other devices are signed out."); S.sec = null; render(); } }
};
