import { expect, test } from "@playwright/test";
import { callbackUrl, parseCallback, redirectOrigin, safeNext } from "../../src/lib/authRedirect";

const PROD = "https://workout-app-iota-six-71.vercel.app";

test("email links point at production unless the current origin is a known Onyx origin", () => {
  expect(redirectOrigin(PROD)).toBe(PROD);
  expect(redirectOrigin("http://localhost:3000")).toBe("http://localhost:3000");
  expect(redirectOrigin("https://workout-app-git-claude-onyx-production-uyhlops-projects.vercel.app")).toBe(
    "https://workout-app-git-claude-onyx-production-uyhlops-projects.vercel.app",
  );
  for (const bad of [null, "", "http://localhost:8080", "https://evil.example", "https://workout-app-iota-six-71.vercel.app.evil.example", "https://x-uyhlops-projects.vercel.app"])
    expect(redirectOrigin(bad)).toBe(PROD);
  expect(callbackUrl(PROD)).toBe(`${PROD}/auth/callback`);
  expect(callbackUrl("https://evil.example", "reset")).toBe(`${PROD}/auth/reset`);
});

test("safeNext blocks open redirects", () => {
  expect(safeNext(null)).toBe("/");
  expect(safeNext("/")).toBe("/");
  expect(safeNext("#history")).toBe("/#history");
  expect(safeNext("/#settings")).toBe("/#settings");
  for (const bad of [
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "%2F%2Fevil.example",
    "javascript:alert(1)",
    "/auth/callback",
    "/%0d%0aLocation:x",
    "/foo?x=https://evil",
    "/" + "a".repeat(250),
    "%E0%A4%A",
  ])
    expect(safeNext(bad), bad).toBe("/");
});

test("parseCallback reads codes, token hashes, implicit tokens and errors", () => {
  expect(parseCallback(`${PROD}/auth/callback?code=abc12345-def`)).toEqual({ kind: "code", code: "abc12345-def" });
  expect(parseCallback(`${PROD}/auth/reset?token_hash=pkce_abcdef123&type=recovery`)).toEqual({ kind: "token_hash", tokenHash: "pkce_abcdef123", type: "recovery" });
  expect(parseCallback(`${PROD}/auth/callback?token_hash=abcdef123&type=evil`).kind).toBe("none");
  expect(parseCallback(`${PROD}/auth/callback#access_token=a&refresh_token=b&type=signup`)).toMatchObject({ kind: "implicit", type: "signup" });
  expect(parseCallback(`${PROD}/auth/callback#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid`)).toMatchObject({
    kind: "error",
    code: "otp_expired",
  });
  expect(parseCallback(`${PROD}/auth/callback`).kind).toBe("none");
  expect(parseCallback(`${PROD}/auth/callback?code=<script>`).kind).toBe("none");
});
