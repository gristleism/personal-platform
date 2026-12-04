import { contains, GAP, keyboardScroll, ROOM_BELOW } from "./model";

const view = { x: 0, y: 100, width: 390, height: 600 }; // list from 100 to 700
const field = (y: number, height = 96) => ({ x: 16, y, width: 358, height });

describe("keyboardScroll", () => {
  it("lifts the whole field and its button row above the keyboard, not just the caret", () => {
    // Keyboard top at 500; field 420..516 must end ROOM_BELOW + GAP above it.
    expect(keyboardScroll({ field: field(420), view, keyboardTop: 500 })).toBe(420 + 96 + ROOM_BELOW - (500 - GAP));
  });
  it("does nothing when the field and its buttons already show", () => {
    expect(keyboardScroll({ field: field(200), view, keyboardTop: 500 })).toBe(0);
  });
  it("never pushes the field's top out of the view", () => {
    // A tall field: only as far as its top reaching the view's top (plus GAP).
    expect(keyboardScroll({ field: field(300, 400), view, keyboardTop: 500 })).toBe(300 - (100 + GAP));
  });
  it("uses the view's own bottom when it is above the keyboard", () => {
    expect(keyboardScroll({ field: field(560), view: { ...view, height: 500 }, keyboardTop: 650 })).toBe(560 + 96 + ROOM_BELOW - (600 - GAP));
  });
  it("leaves views alone that the field is not in, hidden views and a hidden keyboard", () => {
    expect(keyboardScroll({ field: field(800), view, keyboardTop: 500 })).toBe(0);
    expect(keyboardScroll({ field: field(420), view: { x: 0, y: 0, width: 0, height: 0 }, keyboardTop: 500 })).toBe(0);
    expect(keyboardScroll({ field: field(420), view, keyboardTop: 0 })).toBe(0);
  });
});

describe("contains", () => {
  it("is about where the field starts", () => {
    expect(contains(view, field(650))).toBe(true);
    expect(contains(view, field(90))).toBe(false);
  });
});
