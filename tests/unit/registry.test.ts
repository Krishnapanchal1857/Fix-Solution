import { describe, expect, it } from "vitest";
import { ToolRegistry, createDefaultRegistry } from "@/agent/registry";
import { TOOL_SPECS } from "@/agent/tools";

describe("registry", () => {
  it("createDefaultRegistry().catalogue() contains expected tool names", () => {
    const catalogue = createDefaultRegistry().catalogue();
    expect(catalogue.length).toBeGreaterThan(0);
    for (const entry of catalogue) {
      expect(typeof entry.name).toBe("string");
      expect(entry.name.length).toBeGreaterThan(0);
      expect(typeof entry.title).toBe("string");
      expect(typeof entry.description).toBe("string");
      expect(typeof entry.argsHint).toBe("string");
    }
    // The default registry exposes the full set of built-in tools.
    expect(catalogue.map((c) => c.name)).toEqual(TOOL_SPECS.map((t) => t.name));
  });

  it("rejects a planner proposing an unknown tool", () => {
    const registry = createDefaultRegistry();
    const result = registry.validate("definitely_not_a_tool", {});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("Unknown tool");
      expect(result.error).toContain("definitely_not_a_tool");
    }
  });

  it("accepts registered tools with valid args and rejects invalid args", () => {
    const registry = createDefaultRegistry();
    expect(registry.has("classify_issue")).toBe(true);
    const ok = registry.validate("classify_issue", {});
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.args).toEqual({});
    const bad = registry.validate("classify_issue", { unexpected: 1 });
    expect(bad.ok).toBe(false);
    // A non-object args payload is also rejected.
    const notObject = registry.validate("classify_issue", "nope");
    expect(notObject.ok).toBe(false);
  });

  it("rejects duplicate tool registration", () => {
    const first = TOOL_SPECS[0];
    expect(first).toBeDefined();
    if (!first) return;
    expect(() => new ToolRegistry([first, { ...first }])).toThrow(/Duplicate tool registration/);
  });
});
