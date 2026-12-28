import { beforeEach, describe, expect, it } from "vitest";
import {
  autoLockTimeoutMs,
  getAppLockStatus,
  removeAppLockPasscode,
  setAppLockAutoLock,
  setAppLockPasscode,
  verifyAppLockPasscode,
} from "./appLock";

describe("appLock", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("requires 6 to 128 character passcodes and verifies salted hashes", async () => {
    const short = await setAppLockPasscode("user-1", "12345");
    expect(short.status).toBe("error");

    const ok = await setAppLockPasscode("user-1", "246810");
    expect(ok.status).toBe("ok");
    expect(getAppLockStatus("user-1")).toEqual({ configured: true, autoLock: "5m" });
    expect(getAppLockStatus("user-2")).toEqual({ configured: false, autoLock: "5m" });

    // Stored record must not contain plaintext passcode
    const raw = localStorage.getItem("locat:appLock:v1:user-1") ?? "";
    expect(raw).not.toContain("246810");

    expect((await verifyAppLockPasscode("user-1", "000000")).status).toBe("error");
    expect((await verifyAppLockPasscode("user-1", "246810")).status).toBe("ok");
  });

  it("updates auto-lock interval and requires current passcode to remove lock", async () => {
    await setAppLockPasscode("user-1", "secret-pass");
    expect(setAppLockAutoLock("user-1", "1m").status).toBe("ok");
    expect(getAppLockStatus("user-1").autoLock).toBe("1m");
    expect(autoLockTimeoutMs("1m")).toBe(60_000);
    expect(autoLockTimeoutMs("immediate")).toBe(0);
    expect(autoLockTimeoutMs("never")).toBeNull();

    expect((await removeAppLockPasscode("user-1", "wrong-pass")).status).toBe("error");
    expect(getAppLockStatus("user-1").configured).toBe(true);

    expect((await removeAppLockPasscode("user-1", "secret-pass")).status).toBe("ok");
    expect(getAppLockStatus("user-1").configured).toBe(false);
  });
});
