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

test("evaluation dashboard renders", async ({ page }) => {
  await page.goto("/evaluation");
  await expect(page.getByText("Evaluation dashboard")).toBeVisible();
  await expect(page.getByText(/bootstrap evaluation — not real-world accuracy/)).toBeVisible();
});

test("review page prompts for a token", async ({ page }) => {
  await page.goto("/review");
  await expect(page.getByLabel("Reviewer token")).toBeVisible();
});
