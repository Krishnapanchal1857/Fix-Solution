import { TOOL_SPECS } from "./tools";
import type { ToolSpec } from "./types";

export type ValidationResult =
  | { ok: true; args: unknown }
  | { ok: false; error: string };

export class ToolRegistry {
  private readonly tools = new Map<string, ToolSpec>();

  constructor(specs: ToolSpec[]) {
    for (const spec of specs) {
      if (this.tools.has(spec.name)) throw new Error(`Duplicate tool registration: ${spec.name}`);
      this.tools.set(spec.name, spec);
    }
  }

  get(name: string): ToolSpec | undefined {
    return this.tools.get(name);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  names(): string[] {
    return Array.from(this.tools.keys());
  }

  list(): ToolSpec[] {
    return Array.from(this.tools.values());
  }

  catalogue(): Array<{ name: string; title: string; description: string; argsHint: string }> {
    return this.list().map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      argsHint: t.argsHint,
    }));
  }

  validate(name: string, rawArgs: unknown): ValidationResult {
    const spec = this.tools.get(name);
    if (!spec) {
      return { ok: false, error: `Unknown tool “${name.slice(0, 60)}”. Only registered tools may be called.` };
    }
    const args = rawArgs ?? {};
    if (typeof args !== "object" || args === null || Array.isArray(args)) {
      return { ok: false, error: `Arguments for ${name} must be a JSON object.` };
    }
    const parsed = spec.schema.safeParse(args);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "args"}: ${issue.message}`)
        .join("; ");
      return { ok: false, error: `Invalid arguments for ${name}: ${detail}` };
    }
    return { ok: true, args: parsed.data };
  }
}

export function createDefaultRegistry(): ToolRegistry {
  return new ToolRegistry(TOOL_SPECS);
}

export const defaultRegistry = createDefaultRegistry();
