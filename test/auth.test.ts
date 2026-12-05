import { describe, expect, it } from "vitest";
import { issueAdminToken, safeEqual, verifyAdminToken } from "../src/worker/auth";

describe("admin tokens", () => {
  it("verifies a token signed with the same PIN", async () => {
    const token = await issueAdminToken("1234");
    expect(await verifyAdminToken("1234", token)).toBe(true);
  });

  it("rejects a token after the PIN changes", async () => {
    const token = await issueAdminToken("1234");
    expect(await verifyAdminToken("9999", token)).toBe(false);
  });

  it("rejects expired, tampered and malformed tokens", async () => {
    const now = Date.now();
    const token = await issueAdminToken("1234", now);
    expect(await verifyAdminToken("1234", token, now + 13 * 60 * 60 * 1000)).toBe(false);
    const [expiry, sig] = token.split(".");
    expect(await verifyAdminToken("1234", `${Number(expiry) + 1000}.${sig}`)).toBe(false);
    expect(await verifyAdminToken("1234", "nonsense")).toBe(false);
    expect(await verifyAdminToken("1234", null)).toBe(false);
  });

  it("compares PINs exactly", async () => {
    expect(await safeEqual("1234", "1234")).toBe(true);
    expect(await safeEqual("1234", "12345")).toBe(false);
    expect(await safeEqual("", "1234")).toBe(false);
  });
});
