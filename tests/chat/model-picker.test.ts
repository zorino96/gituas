import { describe, expect, it } from "vitest";
import { modelBlocks, type PickerModel } from "@/app/app/assistant/chat-model";

const m = (o: Partial<PickerModel>): PickerModel => ({ id: "x", label: "X", cost: "low", image: false, file: false, video: false, ...o });

describe("modelBlocks", () => {
  it("blocks files the model cannot read", () => {
    expect(modelBlocks(m({}), [{ kind: "image" }])).toBe(true);
    expect(modelBlocks(m({ image: true }), [{ kind: "image" }])).toBe(false);
    expect(modelBlocks(m({ image: true }), [{ kind: "document" }])).toBe(true);
    expect(modelBlocks(m({ file: true }), [{ kind: "document" }])).toBe(false);
    expect(modelBlocks(m({}), [{ kind: "video" }])).toBe(true);
    expect(modelBlocks(m({}), [])).toBe(false);
  });
});
