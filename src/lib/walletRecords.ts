/**
 * Client-side structured records for Wallet Cards, Tickets/Passes,
 * Identity Documents, and TOTP authenticators stored inside the existing
 * AES-256-GCM encrypted Secrets store.
 *
 * SECURITY RULE: Payment-card records explicitly reject CVV/CVC, payment PINs,
 * and banking authentication secrets. Only non-secret card metadata + last 4 digits.
 */
export const WALLET_PREFIX = "LOCAT_WALLET_V1:";

export const IDENTITY_CATEGORIES = [
  "Aadhaar",
  "PAN card",
  "Passport",
  "Voter ID",
  "Driving licence",
  "Vehicle RC",
  "Vehicle insurance",
  "PUC certificate",
  "Educational certificate",
  "Employment",
  "Medical",
  "Tax / Financial",
  "Property",
  "Legal",
  "Custom",
] as const;

export type WalletRecord =
  | {
      kind: "card";
      bank: string;
      cardholder: string;
      last4: string;
      expiry: string; // MM/YY
      lostCardPhone: string;
      notes: string;
    }
  | {
      kind: "pass";
      category: "movie" | "metro" | "train" | "flight" | "bus" | "event" | "loyalty" | "hotel" | "other";
      issuer: string;
      reference: string;
      validUntil: string; // YYYY-MM-DD
      notes: string;
    }
  | {
      kind: "document";
      category: typeof IDENTITY_CATEGORIES[number];
      maskedNumber: string;
      issuer: string;
      expiry: string; // YYYY-MM-DD or empty
      notes: string;
    };

const FORBIDDEN_CARD_SECRET = /\b(?:cvv|cvc|cvv2|mpin)\b|\b(?:pin|otp)\s*(?:[:=]\s*\S+|\s+\d{3,8})\b/i;

export function maskIdentifier(value: string): string {
  const cleaned = value.trim();
  if (cleaned.length <= 4) return cleaned;
  return `${"•".repeat(Math.min(12, cleaned.length - 4))}${cleaned.slice(-4)}`;
}

export function serializeWalletRecord(record: WalletRecord): string {
  if (record.kind === "card") {
    if (!/^\d{4}$/.test(record.last4)) {
      throw new Error("Enter only the last 4 digits of the card.");
    }
    if (record.expiry && !/^(0[1-9]|1[0-2])\/\d{2}$/.test(record.expiry)) {
      throw new Error("Use MM/YY format for expiry.");
    }
    if (FORBIDDEN_CARD_SECRET.test(record.notes)) {
      throw new Error("Never store CVV/CVC, payment PINs, or OTP codes in Wallet records.");
    }
  }
  return WALLET_PREFIX + JSON.stringify(record);
}

export function parseWalletRecord(note: string): WalletRecord | null {
  if (!note.startsWith(WALLET_PREFIX)) return null;
  try {
    const raw = JSON.parse(note.slice(WALLET_PREFIX.length)) as Partial<WalletRecord>;
    if (!raw || typeof raw !== "object") return null;
    if (raw.kind === "card" && typeof raw.bank === "string" && /^\d{4}$/.test(raw.last4 ?? "")) {
      return {
        kind: "card",
        bank: raw.bank.slice(0, 80),
        cardholder: String(raw.cardholder ?? "").slice(0, 80),
        last4: raw.last4!,
        expiry: String(raw.expiry ?? "").slice(0, 5),
        lostCardPhone: String(raw.lostCardPhone ?? "").slice(0, 40),
        notes: String(raw.notes ?? "").slice(0, 2000),
      };
    }
    if (raw.kind === "pass" && typeof raw.reference === "string") {
      return {
        kind: "pass",
        category: ["movie", "metro", "train", "flight", "bus", "event", "loyalty", "hotel", "other"].includes(raw.category ?? "")
          ? raw.category!
          : "other",
        issuer: String(raw.issuer ?? "").slice(0, 80),
        reference: raw.reference.slice(0, 80),
        validUntil: String(raw.validUntil ?? "").slice(0, 20),
        notes: String(raw.notes ?? "").slice(0, 2000),
      };
    }
    if (raw.kind === "document" && typeof raw.maskedNumber === "string") {
      return {
        kind: "document",
        category: IDENTITY_CATEGORIES.includes(raw.category as typeof IDENTITY_CATEGORIES[number])
          ? (raw.category as typeof IDENTITY_CATEGORIES[number])
          : "Custom",
        maskedNumber: raw.maskedNumber.slice(0, 40),
        issuer: String(raw.issuer ?? "").slice(0, 80),
        expiry: String(raw.expiry ?? "").slice(0, 20),
        notes: String(raw.notes ?? "").slice(0, 2000),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function isExpiringSoon(dateStr: string, days = 45): boolean {
  if (!dateStr) return false;
  let ts = NaN;
  const mmyy = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(dateStr);
  if (mmyy) {
    ts = new Date(2000 + Number(mmyy[2]), Number(mmyy[1]), 0).getTime();
  } else {
    ts = Date.parse(dateStr);
  }
  if (!Number.isFinite(ts)) return false;
  const deltaDays = (ts - Date.now()) / (24 * 60 * 60 * 1000);
  return deltaDays <= days;
}
