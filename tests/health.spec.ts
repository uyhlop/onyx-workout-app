import { expect, setupDone, test } from "./fixtures";

test("Connections screen explains sign-in when signed out", async ({ page, errors }) => {
  void errors;
  await page.route(/supabase\.co/, (r) => r.abort());
  await setupDone(page);
  await page.goto("/#health");
  await expect(page.getByRole("heading", { name: "Connections", exact: true })).toBeVisible();
  await expect(page.getByText("Sign in to bring in Apple Health")).toBeVisible();
  await page.getByRole("button", { name: "Go to Settings" }).click();
  await expect(page).toHaveURL(/#settings$/);
  await expect(page.getByRole("button", { name: "Sign in or create account" })).toBeVisible();
});
