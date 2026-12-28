/**
 * Local-only password strength and reuse analyzer.
 * Never transmits or logs any password value.
 */
export type PasswordScore = {
  score: 0 | 1 | 2 | 3 | 4;
  label: "Critical" | "Weak" | "Fair" | "Strong" | "Excellent";
  issues: string[];
};

const COMMON_WEAK = new Set([
  "password", "123456", "12345678", "qwerty", "letmein", "admin", "welcome", "passw0rd", "iloveyou", "abc123",
]);

export function analyzePassword(password: string): PasswordScore {
  const issues: string[] = [];
  if (!password) return { score: 0, label: "Critical", issues: ["Empty password"] };
  if (COMMON_WEAK.has(password.toLowerCase())) issues.push("Common breached password");
  if (password.length < 12) issues.push("Shorter than 12 characters");
  if (!/[a-z]/.test(password)) issues.push("Missing lowercase letter");
  if (!/[A-Z]/.test(password)) issues.push("Missing uppercase letter");
  if (!/\d/.test(password)) issues.push("Missing digit");
  if (!/[^a-zA-Z0-9]/.test(password)) issues.push("Missing symbol");

  if (COMMON_WEAK.has(password.toLowerCase()) || password.length < 8) {
    return { score: 0, label: "Critical", issues };
  }
  let points = 0;
  if (password.length >= 12) points++;
  if (password.length >= 16) points++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) points++;
  if (/\d/.test(password) || /[^a-zA-Z0-9]/.test(password)) points++;
  if (points >= 4 && issues.length === 0) return { score: 4, label: "Excellent", issues };
  if (points >= 3) return { score: 3, label: "Strong", issues };
  if (points >= 2) return { score: 2, label: "Fair", issues };
  return { score: 1, label: "Weak", issues };
}

export function findReusedPasswords(entries: { id: string; name: string; password: string }[]): { count: number; groups: { name: string; id: string }[][] } {
  const buckets = new Map<string, { name: string; id: string }[]>();
  for (const entry of entries) {
    if (!entry.password) continue;
    const list = buckets.get(entry.password) ?? [];
    list.push({ id: entry.id, name: entry.name });
    buckets.set(entry.password, list);
  }
  const groups = [...buckets.values()].filter(group => group.length > 1);
  return { count: groups.reduce((sum, g) => sum + g.length, 0), groups };
}
