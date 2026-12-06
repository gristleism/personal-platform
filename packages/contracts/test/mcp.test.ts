import { describe, expect, it } from "vitest";
import { McpToolDescriptor, redactArgs } from "../src";

describe("redactArgs", () => {
  it("keeps keys, numbers, booleans and id fields, and replaces other strings with their length", () => {
    expect(
      redactArgs({
        personId: "p_01",
        body: "Sam is moving to Lisbon",
        people: [{ id: "p_02", name: "Maya" }],
        personIds: ["p_03", "p_04"],
        dueOn: "2026-12-10",
        count: 3,
        confirm: true,
        none: null,
      }),
    ).toEqual({
      personId: "p_01",
      body: "<redacted 23 chars>",
      people: [{ id: "p_02", name: "<redacted 4 chars>" }],
      personIds: ["p_03", "p_04"],
      dueOn: "<redacted 10 chars>",
      count: 3,
      confirm: true,
      none: null,
    });
  });

  it("redacts a bare string and keys that only look like ids", () => {
    expect(redactArgs("hello")).toBe("<redacted 5 chars>");
    expect(redactArgs({ idea: "x", valid: "y", Id: "z" })).toEqual({ idea: "<redacted 1 chars>", valid: "<redacted 1 chars>", Id: "<redacted 1 chars>" });
  });
});

describe("McpToolDescriptor.audit", () => {
  it("is optional and only full or keys", () => {
    const base = { name: "x", title: "X", description: "x", access: "read", inputSchema: {}, annotations: {} };
    expect(McpToolDescriptor.parse(base).audit).toBeUndefined();
    expect(McpToolDescriptor.parse({ ...base, audit: "keys" }).audit).toBe("keys");
    expect(McpToolDescriptor.safeParse({ ...base, audit: "none" }).success).toBe(false);
  });
});
