import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";

const PASSWORD = "Correct-Horse-9";
const NEW_PASSWORD = "Battery-Staple-7";
const ORIGIN = "http://localhost:3000";
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

let counter = 0;
function uniqueEmail(prefix: string): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}_${counter}@example.test`;
}

async function registerViaUi(page: Page, email: string, name = "Asha Tester") {
  await page.goto("/workspace");
  await page.getByTestId("open-auth").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Create an account" }).click();
  await dialog.getByLabel("Display name").fill(name);
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByLabel("Password").fill(PASSWORD);
  await dialog.getByTestId("auth-submit-signup").click();
  await expect(dialog).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId("open-profile-top")).toBeVisible({ timeout: 20_000 });
}

async function signInViaUi(page: Page, email: string, password: string) {
  await page.getByTestId("open-auth").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByLabel("Password").fill(password);
  await dialog.getByTestId("auth-submit-signin").click();
}

async function createCivicCase(page: Page): Promise<string> {
  await page.getByLabel("What happened?").fill(
    "There is a large pothole on the main road outside Dadar station that has been open for two weeks and damages vehicles.",
  );
  await page.getByRole("button", { name: "Use demo area" }).click();
  await page.getByText("Allow AI processing for this case (required).").click();
  await page.getByTestId("start-investigation").click();
  await expect(page.getByTestId("approve-handoff")).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/cases\/case_[0-9a-f]+$/i);
  return new URL(page.url()).pathname.split("/").pop()!;
}

test("account keeps an investigation at a persistent /cases/<id> URL across reload and sign-in", async ({ page }) => {
  const email = uniqueEmail("persist");
  await registerViaUi(page, email);

  const caseId = await createCivicCase(page);
  // The persistent page survives a full reload (state, events and canvas come from the store).
  await page.reload();
  await expect(page.getByTestId("investigation-canvas")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("approve-handoff")).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(new RegExp(`/cases/${caseId}$`));

  // Sign out, then sign back in: the case belongs to the account, not the browser.
  await page.getByTestId("open-profile-top").click();
  const dialog = page.getByRole("dialog", { name: /Profile, account & privacy/i });
  await dialog.getByRole("tab", { name: "Sessions & security" }).click();
  await dialog.getByTestId("sign-out").click();
  await expect(page.getByTestId("open-auth")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("What went wrong?")).toBeVisible();

  await signInViaUi(page, email, PASSWORD);
  await expect(page.getByTestId("open-profile-top")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^There is a large pothole/i }).first().click();
  await expect(page).toHaveURL(new RegExp(`/cases/${caseId}$`));
  await expect(page.getByTestId("investigation-canvas")).toBeVisible({ timeout: 15_000 });

  // Another guest session cannot open the account's case by URL.
  const other = await page.context().browser()!.newContext();
  const otherPage = await other.newPage();
  await otherPage.goto(`/cases/${caseId}`);
  await expect(otherPage.getByRole("heading", { name: /This case isn’t available here/i })).toBeVisible({ timeout: 15_000 });
  await other.close();
});

test("profile photo, language, granular consents and consent history persist", async ({ page }) => {
  const email = uniqueEmail("profile");
  await registerViaUi(page, email, "Meera Tester");
  await page.getByTestId("open-profile-top").click();
  const dialog = page.getByRole("dialog", { name: /Profile, account & privacy/i });
  await expect(dialog.getByText(email, { exact: true })).toBeVisible();

  // Photo upload: a 1x1 PNG is decoded, cropped and re-encoded to a JPEG data URL under 200 KB.
  await page.setInputFiles("#profile-avatar-file", { name: "avatar.png", mimeType: "image/png", buffer: PNG_1X1 });
  await expect(dialog.getByText(/Profile photo updated/i)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-testid="open-profile-top"] span[style*="background-image"]')).toBeVisible();

  // Privacy & consents tab: everything off by default, each consent recorded separately.
  await dialog.getByRole("tab", { name: "Privacy & consents" }).click();
  await expect(dialog.getByTestId("pref-shareLocation")).not.toBeChecked();
  await expect(dialog.getByTestId("pref-dataSharing")).not.toBeChecked();
  await expect(dialog.getByTestId("pref-researchModelImprovement")).not.toBeChecked();

  // The checkbox is controlled by the server response, so click and await the recorded notice.
  await dialog.getByTestId("pref-researchModelImprovement").click();
  await expect(dialog.getByText(/Recorded 1 consent change in your consent history/)).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByTestId("pref-researchModelImprovement")).toBeChecked();
  await expect(dialog.locator("li", { hasText: "Research / model improvement" }).first()).toContainText("granted");

  await dialog.getByTestId("pref-shareLocation").click();
  await expect(dialog.locator("li", { hasText: "Location sharing preference" }).first()).toContainText("granted");
  await expect(dialog.getByTestId("pref-shareLocation")).toBeChecked();

  await dialog.getByTestId("pref-notify-followUpReminders").click();
  await expect(dialog.getByText("Preference saved.")).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByTestId("pref-notify-followUpReminders")).not.toBeChecked();

  // Language lives on the Profile tab; wait for the PATCH instead of a message on another tab.
  await dialog.getByRole("tab", { name: "Profile" }).click();
  const [langRes] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/profile") && r.request().method() === "PATCH"),
    page.locator("#profile-language").selectOption("hi"),
  ]);
  expect(langRes.ok()).toBeTruthy();
  await expect(page.locator("#profile-language")).toHaveValue("hi");

  // Resend the verification email and confirm it appears in the development outbox.
  await dialog.getByTestId("resend-verification").click();
  await expect(dialog.getByText(/fresh verification link is on its way/i)).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByRole("link", { name: /Open the captured verification link/i })).toBeVisible({ timeout: 15_000 });

  // Reload: the stored bundle restores every choice and the consent history.
  await page.reload();
  await expect(page.getByTestId("open-profile-top")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-testid="open-profile-top"] span[style*="background-image"]')).toBeVisible();
  await page.getByTestId("open-profile-top").click();
  const dialog2 = page.getByRole("dialog", { name: /Profile, account & privacy/i });
  // The dialog opens on the Profile tab, where the saved language selector lives.
  await expect(page.locator("#profile-language")).toHaveValue("hi");
  await dialog2.getByRole("tab", { name: "Privacy & consents" }).click();
  await expect(dialog2.getByTestId("pref-researchModelImprovement")).toBeChecked();
  await expect(dialog2.getByTestId("pref-shareLocation")).toBeChecked();
  await expect(dialog2.getByTestId("pref-dataSharing")).not.toBeChecked();
  await expect(dialog2.getByTestId("pref-notify-followUpReminders")).not.toBeChecked();
  await expect(dialog2.locator("li", { hasText: "Research / model improvement" }).first()).toContainText("granted");
  await expect(dialog2.locator("li", { hasText: "Location sharing preference" }).first()).toContainText("granted");
});

test("email verification via the development outbox updates the account status", async ({ page }) => {
  const email = uniqueEmail("verify");
  await registerViaUi(page, email);
  await page.getByTestId("open-profile-top").click();
  const dialog = page.getByRole("dialog", { name: /Profile, account & privacy/i });
  await expect(dialog.getByText("Not verified").first()).toBeVisible();

  await dialog.getByTestId("resend-verification").click();
  const link = dialog.getByRole("link", { name: /Open the captured verification link/i });
  await expect(link).toBeVisible({ timeout: 15_000 });
  const href = await link.getAttribute("href");
  expect(href).toContain("/api/auth/verify-email");

  await page.goto(href!);
  // Better Auth verifies the token, signs the account in and redirects to /workspace.
  await expect(page).toHaveURL(/\/workspace$/, { timeout: 15_000 });
  await expect(page.getByTestId("open-profile-top")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("open-profile-top").click();
  const dialog2 = page.getByRole("dialog", { name: /Profile, account & privacy/i });
  await expect(dialog2.getByText(/email verified/i)).toBeVisible({ timeout: 15_000 });
  await expect(dialog2.getByText("Verified").first()).toBeVisible();
  await expect(dialog2.getByTestId("resend-verification")).toHaveCount(0);
});

test("sessions, data export download, sign out, and account deletion with password guard", async ({ page }) => {
  const email = uniqueEmail("danger");
  await registerViaUi(page, email, "Ravi Tester");
  await createCivicCase(page);

  await page.getByTestId("open-profile-top").click();
  const dialog = page.getByRole("dialog", { name: /Profile, account & privacy/i });
  await dialog.getByRole("tab", { name: "Sessions & security" }).click();

  // Active sessions + login history.
  await expect(dialog.getByText("This device").first()).toBeVisible();
  await expect(dialog.getByText("current", { exact: true }).first()).toBeVisible();
  await expect(dialog.getByText("auth.login").first()).toBeVisible({ timeout: 15_000 });

  await dialog.getByTestId("revoke-others").click();
  await expect(dialog.getByRole("status").filter({ hasText: /other session|no other active sessions/i })).toBeVisible({ timeout: 15_000 });

  // Export triggers a JSON download of the account and its cases (evidence files excluded).
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByTestId("export-data").click()]);
  expect(download.suggestedFilename()).toMatch(/^fixsolution-export-\d{4}-\d{2}-\d{2}\.json$/);
  const exported = JSON.parse(readFileSync(await download.path(), "utf8")) as {
    account: { email: string };
    cases: Array<{ state: { id: string } }>;
    consents: unknown[];
  };
  expect(exported.account.email).toBe(email);
  expect(exported.cases.length).toBe(1);
  expect(Array.isArray(exported.consents)).toBeTruthy();
  await expect(dialog.getByText(/Downloaded a JSON copy/i)).toBeVisible({ timeout: 15_000 });

  // Delete account: wrong password is refused, right password wipes everything.
  await dialog.getByRole("tab", { name: "Delete account" }).click();
  await dialog.getByTestId("delete-all-start").click();
  await dialog.locator("#profile-delete-password").fill("wrong-password-1");
  await dialog.getByTestId("delete-all-confirm").click();
  await expect(dialog.getByText(/That password is incorrect\. Nothing was deleted\./)).toBeVisible({ timeout: 15_000 });

  await dialog.locator("#profile-delete-password").fill(PASSWORD);
  await dialog.getByTestId("delete-all-confirm").click();
  await expect(dialog).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByText("All cases and session data were deleted.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("open-auth")).toBeVisible();
  await expect(page.getByText("What went wrong?")).toBeVisible();

  // The deleted account can no longer sign in.
  await signInViaUi(page, email, PASSWORD);
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(/did not match an account/i, { timeout: 15_000 });
});

test("password reset through the development outbox signs in with the new password", async ({ page }) => {
  const email = uniqueEmail("reset");
  await registerViaUi(page, email);
  await page.request.post("/api/auth/sign-out", { headers: { origin: ORIGIN }, data: {} });
  await page.goto("/workspace");

  await page.getByTestId("open-auth").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Forgot password?" }).click();
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByTestId("auth-submit-reset").click();

  await dialog.getByRole("button", { name: /Show development outbox/i }).click();
  const link = dialog.getByTestId("dev-outbox-link");
  await expect(link).toBeVisible({ timeout: 15_000 });
  const href = await link.getAttribute("href");
  expect(href).toContain("/reset-password/");

  await page.goto(href!);
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await page.locator("#reset-password").fill(NEW_PASSWORD);
  await page.locator("#reset-confirm").fill(NEW_PASSWORD);
  await page.getByTestId("reset-submit").click();
  await expect(page.getByRole("heading", { name: "Password updated" })).toBeVisible({ timeout: 15_000 });

  await page.getByRole("link", { name: /Continue to workspace/i }).click();
  await expect(page.getByText("What went wrong?")).toBeVisible();
  await signInViaUi(page, email, PASSWORD);
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(/did not match an account/i, { timeout: 15_000 });
  await page.getByRole("dialog").getByLabel("Password").fill(NEW_PASSWORD);
  await page.getByRole("dialog").getByTestId("auth-submit-signin").click();
  await expect(page.getByTestId("open-profile-top")).toBeVisible({ timeout: 20_000 });
});

test("guest removes phone check data and deletes all session data from the profile panel", async ({ page }) => {
  await page.goto("/workspace");
  await page.getByLabel("What happened?").fill(
    "I am in immediate danger right now, someone is attacking me outside my home. Please call 112 for help now.",
  );
  await page.getByText("Allow AI processing for this case (required).").click();
  await page.getByTestId("start-investigation").click();
  await expect(page.getByText("Please get emergency help now")).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: /Profile & privacy/i }).first().click();
  const dialog = page.getByRole("dialog", { name: /Profile, account & privacy/i });
  await dialog.getByRole("tab", { name: "Privacy & consents" }).click();
  await expect(dialog.getByTestId("pref-shareLocation")).not.toBeChecked();
  await expect(dialog.locator("li", { hasText: "AI processing (case)" }).first()).toContainText("granted");

  await dialog.getByRole("tab", { name: "Delete data" }).click();
  await dialog.getByTestId("delete-all-start").click();
  await dialog.getByTestId("delete-all-confirm").click();
  await expect(dialog).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByText("All cases and session data were deleted.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/No cases yet/)).toBeVisible();
  await expect(page.getByText("What went wrong?")).toBeVisible();
  await expect(page.getByTestId("open-auth")).toBeVisible();
});
