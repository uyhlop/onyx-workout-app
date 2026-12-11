import { expect, setupDone, test } from "./fixtures";

// Email-link landing pages. No real Supabase calls: every request to Supabase is
// blocked, so these exercise only the client-side handling.
test.beforeEach(async ({ page }) => {
  await page.route(/supabase\.co/, (r) => r.abort());
});

test("expired confirmation link shows a clear message and strips the tokens from the URL", async ({ page, errors }) => {
  void errors;
  await page.goto("/auth/callback#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired");
  await expect(page.getByRole("heading", { name: "Link not valid" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: /./ })).toContainText("expired");
  expect(new URL(page.url()).hash).toBe("");
  expect(new URL(page.url()).search).toBe("");
});

test("a link with no code is rejected", async ({ page, errors }) => {
  void errors;
  await page.goto("/auth/callback");
  await expect(page.getByRole("heading", { name: "Link not valid" })).toBeVisible();
});

test("confirmation opened in a different browser (no PKCE verifier) tells the user to sign in", async ({ page, errors }) => {
  void errors;
  await page.goto("/auth/callback?code=0f6c1a2b-synthetic-code&next=https://evil.example");
  await expect(page.getByRole("heading", { name: "Now sign in to Onyx" })).toBeVisible();
  expect(page.url()).not.toContain("code=");
  await page.getByRole("button", { name: "Open Onyx" }).click();
  await expect(page).toHaveURL(/\/#settings$/);
});

test("sign-up sheet: validation and forgot-password mode", async ({ page, errors }) => {
  void errors;
  await setupDone(page);
  await page.goto("/#settings");
  await page.getByRole("button", { name: "Sign in or create account" }).click();
  await page.getByRole("radio", { name: "Create account" }).click();
  await page.getByLabel("Email").fill("someone@example.com");
  await page.getByLabel("Password", { exact: true }).fill("short");
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: /./ })).toHaveText("Use a password of at least 8 characters.");
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByRole("button", { name: "Email me a reset link" })).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
});

test.describe("installed app", () => {
  test.use({ serviceWorkers: "allow" });
  test("email links reach the auth page even when the service worker controls the app", async ({ page, errors }) => {
    void errors;
    await page.goto("/");
    await page.waitForFunction(async () => (await navigator.serviceWorker.ready) && !!navigator.serviceWorker.controller, null, { timeout: 15_000 }).catch(async () => {
      await page.reload();
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    });
    await page.goto("/auth/callback#error=access_denied&error_code=otp_expired");
    await expect(page.getByRole("heading", { name: "Link not valid" })).toBeVisible();
  });
});
