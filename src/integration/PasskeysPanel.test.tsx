import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PasskeysPanel } from "./PasskeysPanel";

describe("PasskeysPanel", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("loads registered passkeys and removes one", async () => {
    const fetcher = vi.fn(async (path: string) => {
      if (path === "/api/auth/passkeys") {
        return new Response(
          JSON.stringify({
            passkeys: [
              { id: "cred-1", label: "Windows Hello", alg: -7, createdAt: 1_700_000_000_000, lastUsedAt: null },
            ],
          }),
          { status: 200 },
        );
      }
      if (path === "/api/auth/passkeys/delete") {
        return new Response(JSON.stringify({ ok: true, passkeys: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
    });
    vi.stubGlobal("fetch", fetcher);

    render(<PasskeysPanel accountId={"a".repeat(32)} />);

    await screen.findByText("Windows Hello");
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(screen.getByText("Passkey removed.")).toBeTruthy());
    expect(screen.queryByText("Windows Hello")).toBeNull();
  });
});
