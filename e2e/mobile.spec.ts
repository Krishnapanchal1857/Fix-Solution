import { test, expect } from "@playwright/test";

test.describe("mobile viewport (390 × 844)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("workspace fits a phone: bottom nav, drawer, account dialog and profile sheet", async ({ page }) => {
    await page.goto("/workspace");
    await expect(page.getByText("What went wrong?")).toBeVisible();

    const nav = page.getByRole("navigation", { name: "Mobile workspace navigation" });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole("button", { name: /Cases/i })).toBeVisible();
    await expect(nav.getByRole("link", { name: /Safety 112/i })).toBeVisible();

    // Nothing may push the page wider than the viewport.
    const overflowOf = () =>
      page.evaluate(() => {
        const doc = document.documentElement;
        const nodes = [doc, document.body];
        return Math.max(...nodes.map((el) => el.scrollWidth)) - window.innerWidth;
      });
    expect(await overflowOf()).toBeLessThanOrEqual(1);

    // Drawer from the bottom nav (Cases).
    await nav.getByRole("button", { name: /Cases/i }).click();
    const drawer = page.getByRole("dialog", { name: "Workspace menu" });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId("new-investigation")).toBeVisible();
    await drawer.getByTestId("open-profile").click();

    const profile = page.getByRole("dialog", { name: /Profile, account & privacy/i });
    await expect(profile).toBeVisible();
    const box = await profile.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(390);
    await expect(profile.getByRole("tab", { name: "Privacy & consents" })).toBeVisible();
    await profile.getByRole("button", { name: "Close profile and privacy" }).click();
    await expect(profile).toHaveCount(0);

    // Account dialog from the top bar fits too.
    await page.getByTestId("open-auth").click();
    const auth = page.getByRole("dialog", { name: /Sign in to FixSolution/i });
    await expect(auth).toBeVisible();
    const authBox = await auth.boundingBox();
    expect(authBox!.width).toBeLessThanOrEqual(390);
    await auth.getByRole("button", { name: "Close account dialog" }).click();
  });

  test("staff gate, safety and demo pages have no horizontal overflow on a phone", async ({ page }) => {
    const targets: Array<{ path: string; ready: () => ReturnType<typeof page.locator> }> = [
      { path: "/evaluation", ready: () => page.getByRole("heading", { name: /AI evaluation dashboard is for authorized staff/i }) },
      { path: "/review", ready: () => page.getByRole("heading", { name: /Human review queue is for authorized staff/i }) },
      { path: "/safety", ready: () => page.getByTestId("emergency-panel") },
      { path: "/demo", ready: () => page.getByText(/Demonstration only/).first() },
    ];
    for (const { path, ready } of targets) {
      await page.goto(path);
      await expect(ready()).toBeVisible();
      const overflow = await page.evaluate(
        () => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth,
      );
      expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(1);
    }
  });
});
