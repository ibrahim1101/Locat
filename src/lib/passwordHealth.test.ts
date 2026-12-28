import { expect, it } from "vitest";
import { analyzePassword, findReusedPasswords } from "./passwordHealth";

it("scores passwords accurately and detects duplicate reuse groups", () => {
  expect(analyzePassword("password").score).toBe(0);
  expect(analyzePassword("short").score).toBe(0);
  expect(analyzePassword("Correct-Horse-Battery-9!").score).toBe(4);
  const reused = findReusedPasswords([
    { id: "1", name: "A", password: "same-value" },
    { id: "2", name: "B", password: "same-value" },
    { id: "3", name: "C", password: "unique-value" },
  ]);
  expect(reused.count).toBe(2);
  expect(reused.groups).toHaveLength(1);
});
