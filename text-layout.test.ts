import { expect, test } from "bun:test";
import { LayoutText, WrapText } from "./text-layout";

test("word wrapping and measurement use terminal columns", () => {
    expect(LayoutText("one two three", 7)).toEqual({ lines: ["one two", "three"], width: 7, height: 2 });
    expect(WrapText("one two three", 5)).toEqual(["one", "two", "three"]);
    expect(WrapText("  ab cd", 5)).toEqual(["  ab", "cd"]);
    expect(WrapText("a  b", 4)).toEqual(["a  b"]);
});

test("explicit breaks preserve empty and trailing lines", () => {
    expect(LayoutText("one two\n\n", 3).lines).toEqual(["one", "two", "", ""]);
    expect(WrapText("one\r\n\r\ntwo\n", 8)).toEqual(["one", "", "two", ""]);
    expect(WrapText("", 4)).toEqual([""]);
    expect(WrapText("abc", 0)).toEqual([]);
});

test("long words split only at grapheme boundaries", () => {
    expect(WrapText("abcdef", 3)).toEqual(["abc", "def"]);
    expect(WrapText("e\u0301x", 1)).toEqual(["e\u0301", "x"]);
    expect(WrapText("你好a", 3)).toEqual(["你", "好a"]);
    expect(WrapText("👩‍💻a", 2)).toEqual(["👩‍💻", "a"]);
    expect(WrapText("你", 1)).toEqual(["你"]);
});
