import { describe, expect, it } from "vitest";

import { recipientsOf } from "@/lib/chat/recipients";

describe("recipientsOf", () => {
  it("reads the names on the card's To line in the three languages and splits groups", () => {
    expect(recipientsOf({ lines: [{ label: "To", value: "Ahmed Karim" }, { label: "Message", value: "hi" }] })).toEqual(["Ahmed Karim"]);
    expect(recipientsOf({ lines: [{ label: "إلى", value: "سارة" }] })).toEqual(["سارة"]);
    expect(recipientsOf({ lines: [{ label: "بۆ", value: "A + B" }] })).toEqual(["A", "B"]);
  });

  it("is empty when the card names nobody", () => {
    expect(recipientsOf({ lines: [{ label: "Message", value: "To Ahmed" }] })).toEqual([]);
  });
});
