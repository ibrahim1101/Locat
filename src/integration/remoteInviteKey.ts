export async function invitationKey(key: CryptoKey | undefined, pairId: string) {
  if (!key) throw Error("This invitation belongs to a different window. Close the request and generate another code.");
  const encoder = new TextEncoder();
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: encoder.encode(pairId), info: encoder.encode("Locat Remote guest signaling v1") },
    key,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
