import { expect, it } from "vitest";
import { isExpiringSoon, maskIdentifier, parseWalletRecord, serializeWalletRecord } from "./walletRecords";

it("validates Wallet card records, rejects CVV/PIN secrets, masks IDs and checks expiry", () => {
  expect(maskIdentifier("123456789012")).toBe("••••••••9012");
  const serialized = serializeWalletRecord({
    kind: "card",
    bank: "Demo Bank",
    cardholder: "Ibrahim",
    last4: "4242",
    expiry: "12/30",
    lostCardPhone: "1800-000-000",
    notes: "Primary card",
  });
  const parsed = parseWalletRecord(serialized);
  expect(parsed).toMatchObject({ kind: "card", bank: "Demo Bank", last4: "4242" });

  expect(() => serializeWalletRecord({
    kind: "card", bank: "X", cardholder: "Y", last4: "4242", expiry: "12/30", lostCardPhone: "", notes: "cvv: 123",
  })).toThrow(/CVV/);
  expect(() => serializeWalletRecord({
    kind: "card", bank: "X", cardholder: "Y", last4: "4242", expiry: "12/30", lostCardPhone: "", notes: "pin 1234",
  })).toThrow(/CVV/);
  expect(() => serializeWalletRecord({
    kind: "card", bank: "X", cardholder: "Y", last4: "4111111111114242", expiry: "12/30", lostCardPhone: "", notes: "",
  })).toThrow(/last 4/);
  expect(isExpiringSoon("2020-01-01")).toBe(true);
  expect(isExpiringSoon("2099-12-31")).toBe(false);
});
