import { describe, expect, it } from "vitest";
import type { AvailabilityContext } from "../contracts/adapter";
import { liveModuleAvailability } from "./liveModuleAvailability";

const context: AvailabilityContext = {
  authenticated: true, isAdmin: false,
  connection: { mode: "server", server: "connected", pendingOutbox: 0 },
  platform: { kind: "browser", os: "unknown", capabilities: {
    nativeSaveDialog: false, notifications: false, pictureInPicture: false,
    biometric: false, shareTarget: false, widgets: false, mediaStore: false, backgroundAudio: false,
  } },
};

describe("live integration module policy", () => {
  it("enables implemented ecosystem modules for authenticated sessions", () => {
    expect(liveModuleAvailability("calendar", context).availability).toBe("available");
    expect(liveModuleAvailability("equalizer", context).availability).toBe("available");
  });
  it("blocks server-only modules when disconnected", () => {
    expect(liveModuleAvailability("messages", { ...context, connection: { ...context.connection, server: "disconnected" } }).availability).toBe("offline");
  });
  it("preserves locally capable media while disconnected", () => {
    expect(liveModuleAvailability("music", { ...context, connection: { ...context.connection, server: "disconnected" } }).availability).toBe("beta");
  });
  it("does not expose authenticated modules to signed-out sessions", () => {
    expect(liveModuleAvailability("messages", { ...context, authenticated: false }).availability).toBe("locked");
  });
  it("restricts administration", () => {
    expect(liveModuleAvailability("admin", context).availability).toBe("admin-only");
  });
});
