import { describe, expect, it } from "vitest";
import { parseDocumentHints } from "./documentScan";

describe("parseDocumentHints", () => {
  it("detects Aadhaar, masked last 4 digits, and never leaks CVV", () => {
    const out = parseDocumentHints({
      fileName: "my_aadhaar_scan.jpg",
      ocrText: "UIDAI 1234 5678 9012 CVV 999 PIN 1234",
    });
    expect(out.suggestedKind).toBe("document");
    expect(out.suggestedCategory).toBe("Aadhaar");
    expect(out.last4OrRef).toBe("9012");
    expect(JSON.stringify(out)).not.toContain("999");
  });

  it("detects payment card expiry and last 4", () => {
    const out = parseDocumentHints({
      fileName: "hdfc_visa_debit.png",
      ocrText: "4532 1111 2222 8844 09/28",
    });
    expect(out.suggestedKind).toBe("card");
    expect(out.last4OrRef).toBe("8844");
    expect(out.expiry).toBe("09/28");
  });

  it("detects travel pass PNR and ISO date", () => {
    const out = parseDocumentHints({
      fileName: "flight_boarding_pass.pdf",
      ocrText: "PNR: AB12CD 2027-04-15 +91 9876543210",
    });
    expect(out.suggestedKind).toBe("pass");
    expect(out.last4OrRef).toBe("AB12CD");
    expect(out.expiry).toBe("2027-04-15");
    expect(out.phone).toBe("+91 9876543210");
  });
});
