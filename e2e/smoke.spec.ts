import { test, expect } from "@playwright/test";

test("workspace page loads with intake prompt", async ({ page }) => {
  await page.goto("/workspace");
  await expect(page.getByText("What went wrong?")).toBeVisible();
});

test("safety page shows emergency guidance first", async ({ page }) => {
  await page.goto("/safety");
  await expect(page.getByTestId("emergency-panel")).toBeVisible();
  await expect(page.getByTestId("call-112")).toBeVisible();
  await expect(page.getByTestId("call-181")).toBeVisible();
});

test("demo page shows the demonstration banner", async ({ page }) => {
  await page.goto("/demo");
  await expect(page.getByText(/Demonstration only/)).toBeVisible();
});

test("evaluation dashboard is role-gated for signed-out guests", async ({ page }) => {
  await page.goto("/evaluation");
  await expect(page.getByTestId("access-gate")).toBeVisible();
  await expect(page.getByRole("heading", { name: /AI evaluation dashboard is for authorized staff/i })).toBeVisible();
  await expect(page.getByTestId("gate-signin")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Capability tabs" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Evaluation dashboard", exact: true })).toHaveCount(0);
});

test("review queue is role-gated for signed-out guests", async ({ page }) => {
  await page.goto("/review");
  await expect(page.getByTestId("access-gate")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Human review queue is for authorized staff/i })).toBeVisible();
  await expect(page.getByLabel("Reviewer token")).toHaveCount(0);
});

test("unknown case link shows a not-found state without leaking ownership", async ({ page }) => {
  await page.goto("/cases/00000000-0000-4000-8000-000000000000");
  await expect(page.getByRole("heading", { name: /This case isn’t available here/i })).toBeVisible();
  await expect(page.getByText(/existence is never disclosed/i)).toBeVisible();
});
