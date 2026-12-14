import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const cssPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "local-ui-relations.css");

describe("local relations UI", () => {
  it("keeps the relation corridor free of decorative labels and gradients", async () => {
    const css = await readFile(cssPath, "utf8");

    expect(css).not.toContain(".relations-view::before");
    expect(css).not.toMatch(/content:\s*["']Relations["']/);
  });

  it("gives resolved its own yellower chip color while closed and done stay green", async () => {
    const css = await readFile(cssPath, "utf8");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
      selectors: selector!.split(",").map((part) => part.trim()),
      body: body!
    }));
    const ruleFor = (state: string) =>
      rules.filter((rule) => rule.selectors.includes(`.relations-view-state-chip-${state}`));

    expect(ruleFor("resolved")).toHaveLength(1);
    expect(ruleFor("resolved")[0]!.body).toContain("var(--color-state-resolved)");
    for (const state of ["closed", "done"]) {
      expect(ruleFor(state)).toHaveLength(1);
      expect(ruleFor(state)[0]!.body).toContain("var(--color-secondary)");
      expect(ruleFor(state)[0]!.body).not.toContain("--color-state-resolved");
    }
  });
});
