export type ParsedScanHints = {
  suggestedKind?: "card" | "pass" | "document";
  suggestedCategory?: string;
  suggestedTitle?: string;
  last4OrRef?: string;
  expiry?: string;
  phone?: string;
  note?: string;
};

/**
 * Pure client-side heuristic extractor for card / ID / ticket filenames and
 * OCR text. Never extracts or returns CVV/CVC/PIN/OTP values.
 */
export function parseDocumentHints(input: { fileName?: string; ocrText?: string }): ParsedScanHints {
  const name = (input.fileName ?? "").replace(/\.[^.]+$/, "").replace(/[._-]+/g, " ").trim();
  const text = `${name}\n${input.ocrText ?? ""}`;
  const lower = text.toLowerCase();
  const result: ParsedScanHints = {};

  if (/\baadh?aa?r\b|\buidai\b/.test(lower)) {
    result.suggestedKind = "document";
    result.suggestedCategory = "Aadhaar";
    result.suggestedTitle = "Aadhaar Card";
  } else if (/\bpan\b|income tax/.test(lower)) {
    result.suggestedKind = "document";
    result.suggestedCategory = "PAN Card";
    result.suggestedTitle = "PAN Card";
  } else if (/\bpassport\b/.test(lower)) {
    result.suggestedKind = "document";
    result.suggestedCategory = "Passport";
    result.suggestedTitle = "Passport";
  } else if (/\bdriv(?:ing|er)\s*licen[cs]e\b|\bdl\b/.test(lower)) {
    result.suggestedKind = "document";
    result.suggestedCategory = "Driver's license";
    result.suggestedTitle = "Driver's License";
  } else if (/\bvisa\b|\bhdfc\b|\bicici\b|\bsbi\b|\baxis\b|\bmastercard\b|\brupay\b|\bdebit\b|\bcredit\b/.test(lower)) {
    result.suggestedKind = "card";
    result.suggestedTitle = name ? name.slice(0, 48) : "Payment Card";
  } else if (/\bflight\b|\bboarding\b|\btrain\b|\bpnr\b|\bticket\b|\bpass\b/.test(lower)) {
    result.suggestedKind = "pass";
    result.suggestedTitle = name ? name.slice(0, 48) : "Travel Pass";
  } else if (name) {
    result.suggestedTitle = name.slice(0, 48);
  }

  // Expiry: MM/YY or MM/YYYY or YYYY-MM-DD (never matches CVV)
  const mmYy = /\b(0[1-9]|1[0-2])\s*\/\s*(\d{2}|\d{4})\b/.exec(text);
  const isoDate = /\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/.exec(text);
  if (isoDate) result.expiry = isoDate[1];
  else if (mmYy) result.expiry = `${mmYy[1]}/${mmYy[2].slice(-2)}`;

  // Extract ONLY last 4 digits from card/Aadhaar patterns (never stores full 12-16 digit numbers)
  const cardMatch = /\b(?:\d{4}[\s-]){3}(\d{4})\b/.exec(text);
  const aadhaarMatch = /\b\d{4}\s+\d{4}\s+(\d{4})\b/.exec(text);
  if (cardMatch) result.last4OrRef = cardMatch[1];
  else if (aadhaarMatch) result.last4OrRef = aadhaarMatch[1];

  const pnrMatch = /\b(?:pnr|ref|booking)[:\s#-]*([A-Z0-9]{5,12})\b/i.exec(text);
  if (!result.last4OrRef && pnrMatch) result.last4OrRef = pnrMatch[1].toUpperCase();

  const phoneMatch = /(?:^|[\s,(])(\+?\d{1,3}[\s-]?\d{10})\b/.exec(text);
  if (phoneMatch) result.phone = phoneMatch[1].trim();

  if (input.fileName) result.note = `Original file reference: ${input.fileName}`;
  return result;
}
