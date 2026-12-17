import { describe, expect, it } from "vitest";
import { sanitizeSetColorRules } from "./color-rule-preference.js";

const rule = { id: "login", field: "title", comparison: "notContains", value: " Login ", color: "blue" };
describe("custom color and label preference sanitizing", () => {
  it("persists valid custom hex colors and discards unsafe or incomplete values", () => {
    const custom = { ...rule, id: "custom", color: "#3A7fC2" };
    const invalid = ["#fff", "#1234567", "#12gg45", "red; color: blue", "var(--color-primary)"]
      .map((color, index) => ({ ...rule, id: `invalid-${index}`, color }));
    expect(sanitizeSetColorRules({ testCases: [custom, ...invalid] })).toEqual({ testCases: [custom] });
  });
  it("keeps rule names and the shared label visibility setting per set", () => {
    expect(sanitizeSetColorRules({ bugs: [{ ...rule, label: "  Login-Probleme  " }], showBugLabels: false }))
      .toEqual({ bugs: [{ ...rule, label: "Login-Probleme" }], showBugLabels: false });
    expect(sanitizeSetColorRules({ showBugLabels: true })).toEqual({ showBugLabels: true });
    expect(sanitizeSetColorRules({ bugs: [{ ...rule, label: "   " }], showBugLabels: "false" }))
      .toEqual({ bugs: [rule] });
  });
});
