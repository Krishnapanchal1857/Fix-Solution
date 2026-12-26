import { describe, expect, it } from "vitest";
import { MemoryCaseStore } from "@/server/store-memory";
import { createInitialCaseState } from "@/domain/state";
import { createCaseInputSchema } from "@/domain/schemas";

const OWNER = "user-a";
const OTHER = "user-b";

function makeInput() {
  return createCaseInputSchema.parse({
    language: "en",
    description: "A pothole near Dadar station",
    consents: { aiProcessing: true, evidenceStorage: false, locationAccess: false, researchModelImprovement: false },
  });
}

describe("memory store integration", () => {
  it("creates a case from a parsed createCaseInput, lists it, and retrieves it by id", async () => {
    const store = new MemoryCaseStore();
    const input = makeInput();
    const state = createInitialCaseState(input);
    await store.createCase(OWNER, state, []);

    const list = await store.listCases(OWNER);
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe(state.id);
    expect(list[0]?.descriptionSnippet).toContain("pothole");

    const record = await store.getCase(OWNER, state.id);
    expect(record).not.toBeNull();
    expect(record!.state.id).toBe(state.id);
    expect(record!.state.description).toBe(state.description);
    expect(record!.events).toEqual([]);

    // Unknown id returns null.
    const missing = await store.getCase(OWNER, "case_does_not_exist");
    expect(missing).toBeNull();
  });

  it("scopes cases by owner: another user cannot see or fetch them", async () => {
    const store = new MemoryCaseStore();
    const state = createInitialCaseState(makeInput());
    await store.createCase(OWNER, state, []);

    // Other user sees nothing.
    expect(await store.listCases(OTHER)).toEqual([]);

    // Other user cannot get the case even with the right id.
    expect(await store.getCase(OTHER, state.id)).toBeNull();

    // And cannot save/delete the case of another owner.
    expect(await store.saveState(OTHER, state)).toBe(false);
    expect(await store.deleteCase(OTHER, state.id)).toBe(false);
  });

  it("rejects duplicate case ids", async () => {
    const store = new MemoryCaseStore();
    const state = createInitialCaseState(makeInput());
    await store.createCase(OWNER, state, []);
    await expect(store.createCase(OWNER, state, [])).rejects.toThrow(/already exists/);
  });
});
