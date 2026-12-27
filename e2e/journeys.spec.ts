import { test, expect, type Page } from "@playwright/test";

const STAFF_EMAIL = "admin@fixsolution.local";
const STAFF_PASSWORD = "Correct-Horse-9";

/** Signs the browser context in as the allowlisted admin (registers once if missing). */
async function signInStaff(page: Page) {
  const origin = "http://localhost:3000";
  let res = await page.request.post("/api/auth/sign-up/email", {
    headers: { origin },
    data: { name: "Admin", email: STAFF_EMAIL, password: STAFF_PASSWORD },
  });
  if (!res.ok()) {
    res = await page.request.post("/api/auth/sign-in/email", {
      headers: { origin },
      data: { email: STAFF_EMAIL, password: STAFF_PASSWORD },
    });
  }
  expect(res.ok(), `staff sign-in failed: ${res.status()} ${await res.text()}`).toBeTruthy();
}

test("civic intake pauses for approval, then shows a labelled handoff", async ({ page }) => {
  await page.goto("/workspace");
  await page.getByLabel("What happened?").fill(
    "There is a large pothole on the main road outside Dadar station that has been open for two weeks and damages vehicles.",
  );
  await page.getByRole("button", { name: "Use demo area" }).click();
  await page.getByText("Allow AI processing for this case (required).").click();
  await page.getByTestId("start-investigation").click();

  await expect(page.getByTestId("approve-handoff")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/FixSolution never submits a complaint/i)).toBeVisible();
  // The live canvas is derived from recorded events only and shows the approval gate waiting on the user.
  await expect(page.getByTestId("investigation-canvas")).toBeVisible();
  await expect(page.getByTestId("canvas-stage-approval")).toHaveAttribute("data-tone", "waiting");

  await page.getByTestId("approve-handoff").click();

  await expect(page.getByTestId("official-channel-link")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("outcome-card")).toBeVisible();
  await expect(page.getByText(/FixSolution does not fill or submit official forms/i)).toBeVisible();
  await expect(page.getByTestId("canvas-stage-approval")).toHaveAttribute("data-tone", "done");
});

test("emergency wording triggers the deterministic emergency path before AI", async ({ page }) => {
  await page.goto("/workspace");
  await page.getByLabel("What happened?").fill(
    "I am in immediate danger right now, someone is attacking me outside my home. Please call 112 for help now.",
  );
  await page.getByText("Allow AI processing for this case (required).").click();
  await page.getByTestId("start-investigation").click();

  await expect(page.getByText("Please get emergency help now")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("AI not used for this referral")).toBeVisible();
  await expect(page.getByRole("link", { name: /Call 112/ }).first()).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Mission timeline panel" }).locator("p", { hasText: /No planner was called and no AI analysis was run/i }),
  ).toBeVisible();
  // Canvas urgency gate is flagged as an emergency exit.
  await expect(page.getByTestId("canvas-stage-urgency")).toHaveAttribute("data-tone", "emergency");
});

test("demo scenario streams events and keeps the simulation banner", async ({ page }) => {
  await page.goto("/demo");
  await page.getByTestId("run-scenario-pothole").click();
  await expect(page.getByTestId("demo-banner")).toBeVisible();
  await expect(page.getByText(/pothole/i).first()).toBeVisible({ timeout: 20_000 });
});

test("evaluation dashboard capability tabs render real benchmark details for staff", async ({ page }) => {
  await signInStaff(page);
  await page.goto("/evaluation");
  await expect(page.getByRole("heading", { name: "Evaluation dashboard" })).toBeVisible();
  await expect(page.getByText(/bootstrap evaluation — not real-world accuracy/i)).toBeVisible();
  for (const [tab, text] of [
    ["Emergency gate", "Emergency gate"],
    ["FoodSafe", "FoodSafe label benchmark"],
    ["Agent safety", "Agent safety invariants"],
    ["Legal verification", "Legal verification"],
    ["Calibration", "Reliability bins — after calibration"],
  ] as const) {
    await page.getByRole("navigation", { name: "Capability tabs" }).getByRole("button", { name: tab }).click();
    await expect(page.getByText(text).first()).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "Model history" })).toBeVisible();
  await expect(page.getByText(/drift/i).first()).toBeVisible();
});

test("review queue opens for a signed-in staff account without a token", async ({ page }) => {
  await signInStaff(page);
  await page.goto("/review");
  await expect(page.getByRole("heading", { name: "Review uncertain model outputs." })).toBeVisible();
  await expect(page.getByText("Human review queue · staff account")).toBeVisible();
  await expect(page.getByLabel("Reviewer token")).toHaveCount(0);
  await expect(page.getByText(/signed in with a staff role/i)).toBeVisible();
});

test("safety trip timer and simulated check-in stay on this device", async ({ page }) => {
  await page.goto("/safety");
  // Wait for the client effect that populates the default due time (proves hydration).
  await expect(page.getByLabel("Expected to arrive by")).not.toHaveValue("");
  await page.getByTestId("start-trip").click();
  await expect(page.getByTestId("trip-remaining")).toBeVisible();
  await page.getByTestId("reached-safely").click();

  await page.getByLabel(/simulated check-in share/i).check();
  await expect(page.getByText(/no outbound messaging provider/i)).toBeVisible();
  await page.getByTestId("activate-share").click();
  await expect(page.getByTestId("share-status")).toContainText(/no message is sent/i);
  await page.getByTestId("stop-share").click();
  await expect(page.getByTestId("share-status")).toContainText(/nothing was ever sent/i);
});

test("optional mock phone check verifies a code without storing the raw number", async ({ page }) => {
  await page.goto("/workspace");
  await expect(page.getByRole("button", { name: /Profile & privacy/i })).toBeVisible();
  await page.getByRole("button", { name: /Profile & privacy/i }).click();
  await expect(page.getByText(/development mock shows the code here/i)).toBeVisible();

  await page.getByLabel("Mobile number with country code").fill("+919876543210");
  await page.getByRole("button", { name: "Send mock code" }).click();
  const code = await page.getByTestId("mock-otp").innerText();
  expect(code).toMatch(/^\d{6}$/);
  await expect(page.getByText(/no SMS was sent/i)).toBeVisible();

  const wrong = code === "000000" ? "111111" : "000000";
  await page.getByLabel("Code", { exact: true }).fill(wrong);
  await page.getByRole("button", { name: "Verify phone" }).click();
  await expect(page.getByText(/The code did not match/i)).toBeVisible();

  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Verify phone" }).click();
  await expect(page.getByText("Phone check completed · development mock")).toBeVisible();
  await expect(page.getByText("+91 ••••••3210")).toBeVisible();
  await expect(page.getByRole("dialog")).not.toContainText("+919876543210");
});
