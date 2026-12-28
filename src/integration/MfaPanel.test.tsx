import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MfaPanel } from "./MfaPanel";

describe("MfaPanel", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("loads status, starts TOTP setup, verifies 6-digit code, and disables 2FA", async () => {
    const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/auth/mfa") {
        return new Response(JSON.stringify({ enabled: false, pending: false }), { status: 200 });
      }
      if (path === "/api/auth/mfa/setup") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        expect(body.currentPassword).toBe("correct-horse-password");
        return new Response(
          JSON.stringify({
            secret: "JBSWY3DPEHPK3PXP",
            otpauthUri: "otpauth://totp/Locat:alice?secret=JBSWY3DPEHPK3PXP&issuer=Locat&digits=6&period=30",
          }),
          { status: 200 },
        );
      }
      if (path === "/api/auth/mfa/verify") {
        return new Response(JSON.stringify({ ok: true, enabled: true }), { status: 200 });
      }
      if (path === "/api/auth/mfa/disable") {
        return new Response(JSON.stringify({ ok: true, enabled: false }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetcher);

    render(<MfaPanel accountId={"a".repeat(32)} />);

    await screen.findByText("Off");
    fireEvent.change(screen.getByLabelText(/Current password to set up 2FA/i), {
      target: { value: "correct-horse-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set up authenticator 2FA" }));

    await screen.findByText("JBSWY3DPEHPK3PXP");
    expect(screen.getByRole("img", { name: "Authenticator QR code" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/6-digit authenticator code/i), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify and enable 2FA" }));

    await screen.findByText("Enabled");
    expect(screen.getByText("Two-factor authentication is now enabled.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Current password to disable 2FA/i), {
      target: { value: "correct-horse-password" },
    });
    fireEvent.change(screen.getByLabelText(/Current 6-digit authenticator code/i), {
      target: { value: "654321" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Disable two-factor authentication" }));

    await waitFor(() => expect(screen.getByText("Off")).toBeTruthy());
  });
});
