// End-to-end verification of FixSolution 2.0 account flows against a running dev server.
// Usage: node scripts/verify-accounts.mjs [baseUrl]
// It registers throwaway accounts, exercises verification/magic-link/reset/export/delete,
// and prints a PASS/FAIL line per check. It never prints secrets or session cookie values.

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const results = [];
let failures = 0;

function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

class Jar {
  constructor() {
    this.cookies = new Map();
  }
  absorb(response) {
    const list = response.headers.getSetCookie?.() ?? [];
    for (const raw of list) {
      const [pair, ...attrs] = raw.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some((a) => /max-age=0/i.test(a.trim())) || value === "";
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }
  has(fragment) {
    return Array.from(this.cookies.keys()).some((name) => name.includes(fragment));
  }
}

async function call(jar, method, path, body, extraHeaders = {}) {
  const headers = { origin: base, ...extraHeaders };
  if (jar?.header()) headers.cookie = jar.header();
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${base}${path}`, { method, headers, body: payload, redirect: "manual" });
  jar?.absorb(response);
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status: response.status, json, text, headers: response.headers };
}

async function waitForServer() {
  for (let i = 0; i < 90; i += 1) {
    try {
      const res = await fetch(`${base}/api/session`);
      if (res.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

const stamp = Date.now();
const ownerEmail = `owner_${stamp}@example.test`;
const otherEmail = `other_${stamp}@example.test`;
const adminEmail = "admin@fixsolution.local";
const password = "Correct-Horse-9";
const newPassword = "Battery-Staple-7";

if (!(await waitForServer())) {
  console.error("Server not reachable at", base);
  process.exit(2);
}

try {
  /* ── Guest bootstrap + guest case ─────────────────────────────────────── */
  const guest = new Jar();
  const s0 = await call(guest, "GET", "/api/session");
  check("guest session bootstraps", s0.status === 200 && s0.json?.auth?.kind === "guest" && guest.has("fs_session"));

  const created = await call(guest, "POST", "/api/cases", {
    description: "Large pothole on 100 Feet Road near the bus stop is causing two-wheeler skids every morning.",
    language: "en",
    title: "Pothole near bus stop",
    consents: { aiProcessing: true, evidenceStorage: false, locationAccess: false, researchModelImprovement: false },
  });
  check("guest can create a case", created.status === 201 && Boolean(created.json?.case?.state?.id), `status=${created.status}`);
  const guestCaseId = created.json?.case?.state?.id;

  /* ── Register owner via Better Auth ───────────────────────────────────── */
  const owner = new Jar();
  const signUp = await call(owner, "POST", "/api/auth/sign-up/email", {
    name: "Owner Tester",
    email: ownerEmail,
    password,
  });
  check("register account (Better Auth email/password)", signUp.status === 200 && Boolean(signUp.json?.user?.id) && owner.has("better-auth.session_token"), `status=${signUp.status} ${signUp.json?.message ?? ""}`);

  const s1 = await call(owner, "GET", "/api/session");
  check(
    "account session resolves with unverified email + user role",
    s1.status === 200 && s1.json?.auth?.kind === "account" && s1.json?.user?.email === ownerEmail && s1.json?.user?.emailVerified === false && s1.json?.auth?.role === "user",
    `status=${s1.status} kind=${s1.json?.auth?.kind}`,
  );

  // A real browser keeps the guest cookie when an account signs in. Mirror that
  // so the claim endpoint can find the guest session being transferred.
  owner.cookies.set("fs_session", guest.cookies.get("fs_session"));
  const claim = await call(owner, "POST", "/api/account/claim", {});
  check("guest case claimed into account", claim.status === 200 && claim.json?.casesMoved === 1, `status=${claim.status} moved=${claim.json?.casesMoved}`);

  const ownerCases = await call(owner, "GET", "/api/cases");
  check("claimed case appears in owner's case list", ownerCases.status === 200 && ownerCases.json.cases.some((c) => c.id === guestCaseId));

  const guestAfter = await call(guest, "GET", "/api/cases");
  check("old guest cookie no longer lists the claimed case", guestAfter.status === 401 || guestAfter.json?.cases?.length === 0);

  /* ── Ownership isolation ──────────────────────────────────────────────── */
  const other = new Jar();
  const signUp2 = await call(other, "POST", "/api/auth/sign-up/email", { name: "Other Tester", email: otherEmail, password });
  check("second account registers", signUp2.status === 200);
  const otherList = await call(other, "GET", "/api/cases");
  check("second account sees no cases", otherList.status === 200 && otherList.json.cases.length === 0);
  const otherGet = await call(other, "GET", `/api/cases/${guestCaseId}`);
  check("second account gets 404 for another owner's case", otherGet.status === 404, `status=${otherGet.status}`);
  const otherDelete = await call(other, "DELETE", `/api/cases/${guestCaseId}`);
  check("second account cannot delete another owner's case", otherDelete.status === 404, `status=${otherDelete.status}`);
  const otherRun = await call(other, "POST", `/api/cases/${guestCaseId}/run`, {});
  check("second account cannot run another owner's case", otherRun.status === 404, `status=${otherRun.status}`);
  const reviewAsUser = await call(other, "GET", "/api/review/items");
  check("normal user is blocked from review queue (403)", reviewAsUser.status === 403, `status=${reviewAsUser.status}`);

  /* ── Run the case as owner + persist after "refresh" ──────────────────── */
  const run = await call(owner, "POST", `/api/cases/${guestCaseId}/run`, {});
  check("owner can run the investigation", run.status === 200 && run.text.includes('"type":"state"') && run.text.includes('"type":"event"'), `status=${run.status}`);
  const reopened = await call(owner, "GET", `/api/cases/${guestCaseId}`);
  check(
    "case state + real events persist after reload",
    reopened.status === 200 && reopened.json.case.events.length > 0 && reopened.json.case.state.status !== "DRAFT",
    `events=${reopened.json?.case?.events?.length}`,
  );

  /* ── Email verification via dev outbox ────────────────────────────────── */
  const outbox1 = await call(null, "GET", `/api/dev/outbox?email=${encodeURIComponent(ownerEmail)}`);
  const verifyMsg = outbox1.json?.messages?.find((m) => m.kind === "email_verification");
  check("verification email captured in development outbox", outbox1.status === 200 && Boolean(verifyMsg?.url), `status=${outbox1.status}`);
  if (verifyMsg?.url) {
    const verifyRes = await fetch(verifyMsg.url, { redirect: "manual" });
    check("verification link is accepted", verifyRes.status >= 200 && verifyRes.status < 400, `status=${verifyRes.status}`);
    const verified = await call(owner, "GET", "/api/session");
    check("emailVerified becomes true after verification", verified.json?.user?.emailVerified === true, `emailVerified=${verified.json?.user?.emailVerified}`);
  }

  /* ── Profile, consents, avatar, export ────────────────────────────────── */
  const profile = await call(owner, "PATCH", "/api/profile", {
    theme: "dark",
    language: "hi",
    researchModelImprovement: true,
    evidenceRetentionDays: 14,
    notifications: { followUpReminders: false },
  });
  check(
    "profile preferences + granular consent recorded",
    profile.status === 200 && profile.json?.preferences?.researchModelImprovement === true && profile.json?.preferences?.language === "hi" && profile.json?.preferences?.notifications?.followUpReminders === false && profile.json?.consentHistory?.some((c) => c.purpose === "research_model_improvement" && c.granted === true && c.scope === "account"),
    `status=${profile.status} recorded=${JSON.stringify(profile.json?.recordedConsents)}`,
  );
  check("location sharing remains off by default", profile.json?.preferences?.shareLocation === false);

  const png1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const avatar = await call(owner, "PUT", "/api/profile/avatar", { image: `data:image/png;base64,${png1x1}` });
  check("profile photo validated and stored", avatar.status === 200 && String(avatar.json?.user?.image ?? "").startsWith("data:image/png;base64,"), `status=${avatar.status}`);
  const badAvatar = await call(owner, "PUT", "/api/profile/avatar", { image: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" });
  check("unsupported avatar type is rejected", badAvatar.status === 400, `status=${badAvatar.status}`);

  const sessions = await call(owner, "GET", "/api/account/sessions");
  check("session list shows current session", sessions.status === 200 && sessions.json.sessions.length >= 1 && sessions.json.sessions.some((s) => s.current), `status=${sessions.status}`);

  const exported = await call(owner, "GET", "/api/account/export");
  check(
    "data export downloads owned cases, consents and preferences",
    exported.status === 200 && exported.json?.account?.email === ownerEmail && exported.json?.cases?.some((c) => c.state.id === guestCaseId) && Array.isArray(exported.json?.consents) && exported.json?.preferences?.language === "hi",
    `status=${exported.status}`,
  );

  /* ── Magic link sign-in (existing account) ────────────────────────────── */
  const magicReq = await call(null, "POST", "/api/auth/sign-in/magic-link", { email: ownerEmail, callbackURL: "/workspace" });
  const outbox2 = await call(null, "GET", `/api/dev/outbox?email=${encodeURIComponent(ownerEmail)}`);
  const magicMsg = outbox2.json?.messages?.find((m) => m.kind === "magic_link");
  check("magic link requested + captured in outbox", magicReq.status === 200 && Boolean(magicMsg?.url), `status=${magicReq.status}`);
  if (magicMsg?.url) {
    const magicJar = new Jar();
    const magicRes = await fetch(magicMsg.url, { redirect: "manual" });
    magicJar.absorb(magicRes);
    const magicSession = await call(magicJar, "GET", "/api/session");
    check("magic link signs in to the existing account", magicSession.status === 200 && magicSession.json?.auth?.kind === "account" && magicSession.json?.user?.email === ownerEmail, `magicStatus=${magicRes.status} kind=${magicSession.json?.auth?.kind}`);
    const revoked = await call(owner, "DELETE", "/api/account/sessions");
    check("sign out other devices revokes the magic-link session", revoked.status === 200 && revoked.json.revoked >= 1, `revoked=${revoked.json?.revoked}`);
    const magicSessionAfter = await call(magicJar, "GET", "/api/session");
    check("revoked session can no longer access the account", magicSessionAfter.json?.auth?.kind === "guest" || magicSessionAfter.status === 401, `kind=${magicSessionAfter.json?.auth?.kind}`);
  }

  /* ── Password reset via dev outbox ────────────────────────────────────── */
  const resetReq = await call(null, "POST", "/api/auth/request-password-reset", { email: ownerEmail, redirectTo: "/reset-password" });
  const outbox3 = await call(null, "GET", `/api/dev/outbox?email=${encodeURIComponent(ownerEmail)}`);
  const resetMsg = outbox3.json?.messages?.find((m) => m.kind === "password_reset");
  check("password reset email captured in outbox", resetReq.status === 200 && Boolean(resetMsg?.url), `status=${resetReq.status}`);
  if (resetMsg?.url) {
    // Better Auth emails /reset-password/<token>?callbackURL=...
    const token = new URL(resetMsg.url).pathname.split("/").filter(Boolean).pop();
    const reset = await call(null, "POST", "/api/auth/reset-password", { newPassword, token });
    check("password reset with emailed token succeeds", reset.status === 200, `status=${reset.status}`);
    const oldLogin = await call(null, "POST", "/api/auth/sign-in/email", { email: ownerEmail, password });
    check("old password no longer works", oldLogin.status === 401 || oldLogin.status === 400, `status=${oldLogin.status}`);
    const newLogin = await call(null, "POST", "/api/auth/sign-in/email", { email: ownerEmail, password: newPassword });
    check("new password signs in", newLogin.status === 200, `status=${newLogin.status}`);
  }

  /* ── Sign out ─────────────────────────────────────────────────────────── */
  const signOut = await call(owner, "POST", "/api/auth/sign-out", {});
  const afterSignOut = await call(owner, "GET", "/api/session");
  check("sign out ends the account session", signOut.status === 200 && afterSignOut.json?.auth?.kind === "guest", `status=${signOut.status} kind=${afterSignOut.json?.auth?.kind}`);

  /* ── Admin allowlist role + review queue access ───────────────────────── */
  const admin = new Jar();
  let adminSignUp = await call(admin, "POST", "/api/auth/sign-up/email", { name: "Admin", email: adminEmail, password });
  if (adminSignUp.status !== 200) {
    // The fixed allowlisted admin may already exist from an earlier verification run.
    adminSignUp = await call(admin, "POST", "/api/auth/sign-in/email", { email: adminEmail, password });
  }
  const adminSession = await call(admin, "GET", "/api/session");
  check("ADMIN_EMAILS allowlist grants admin role on registration", adminSignUp.status === 200 && adminSession.json?.auth?.role === "admin", `status=${adminSignUp.status} role=${adminSession.json?.auth?.role}`);
  const reviewAsAdmin = await call(admin, "GET", "/api/review/items");
  check("admin can open review queue API", reviewAsAdmin.status === 200 && Array.isArray(reviewAsAdmin.json?.items), `status=${reviewAsAdmin.status}`);

  /* ── Account deletion with password ───────────────────────────────────── */
  const loginAgain = new Jar();
  const relog = await call(loginAgain, "POST", "/api/auth/sign-in/email", { email: ownerEmail, password: newPassword });
  check("owner signs back in for deletion", relog.status === 200);
  const wrongDelete = await call(loginAgain, "DELETE", "/api/account", { confirm: "DELETE", password: "wrong-password-1" });
  check("account deletion refuses a wrong password", wrongDelete.status === 400, `status=${wrongDelete.status}`);
  const caseStillThere = await call(loginAgain, "GET", `/api/cases/${guestCaseId}`);
  check("case survives a refused deletion", caseStillThere.status === 200);
  const deleted = await call(loginAgain, "DELETE", "/api/account", { confirm: "DELETE", password: newPassword });
  check("account deletion succeeds with password", deleted.status === 200 && deleted.json?.ok === true, `status=${deleted.status} ${deleted.json?.error ?? ""}`);
  const deletedSession = await call(loginAgain, "GET", "/api/session");
  check("deleted account's session no longer resolves to the account", deletedSession.json?.auth?.kind === "guest", `kind=${deletedSession.json?.auth?.kind}`);
  const loginAfterDelete = await call(null, "POST", "/api/auth/sign-in/email", { email: ownerEmail, password: newPassword });
  check("deleted account can no longer sign in", loginAfterDelete.status === 401 || loginAfterDelete.status === 400, `status=${loginAfterDelete.status}`);

  /* ── Unauthenticated / CSRF guard ─────────────────────────────────────── */
  const crossOrigin = await call(null, "POST", "/api/auth/sign-up/email", { name: "X", email: `x_${stamp}@example.test`, password }, { origin: "https://evil.example" });
  check("cross-origin auth request is blocked", crossOrigin.status === 403, `status=${crossOrigin.status}`);
} catch (error) {
  console.error("Verification script crashed:", error);
  failures += 1;
}

console.log(`\n${results.length - failures}/${results.length} checks passed`);
process.exit(failures === 0 ? 0 : 1);
