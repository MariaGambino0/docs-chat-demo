import assert from "node:assert/strict";
import test from "node:test";
import { partialString } from "./partial-json";

/**
 * These are the cases that matter, because each one is a way the answer could
 * visibly corrupt itself on screen if the extractor guessed instead of waiting.
 *
 * Run with: npm test
 */

test("returns null before the property has arrived", () => {
  assert.equal(partialString("", "answer"), null);
  assert.equal(partialString('{"found": true', "answer"), null);
  assert.equal(partialString('{"found": true, "answ', "answer"), null);
});

test("returns null when the value has not started", () => {
  assert.equal(partialString('{"answer"', "answer"), null);
  assert.equal(partialString('{"answer":', "answer"), null);
  assert.equal(partialString('{"answer": ', "answer"), null);
});

test("reads a value that is still being written", () => {
  assert.deepEqual(partialString('{"answer": "At least thir', "answer"), {
    text: "At least thir",
    closed: false,
  });
});

test("reports closed once the quote lands", () => {
  assert.deepEqual(partialString('{"answer": "Thirty days.", "used": [1]}', "answer"), {
    text: "Thirty days.",
    closed: true,
  });
});

test("decodes escapes", () => {
  assert.deepEqual(partialString('{"answer": "line one\\nline two", "used": []}', "answer"), {
    text: "line one\nline two",
    closed: true,
  });
  assert.deepEqual(partialString('{"answer": "she said \\"no\\"", "used": []}', "answer"), {
    text: 'she said "no"',
    closed: true,
  });
  assert.deepEqual(partialString('{"answer": "a\\\\b", "used": []}', "answer"), {
    text: "a\\b",
    closed: true,
  });
});

test("withholds a half-arrived escape rather than guessing", () => {
  // The backslash is there but not what it escapes. Emitting it would put a
  // stray "\" on screen that the next chunk could not take back.
  assert.deepEqual(partialString('{"answer": "line one\\', "answer"), {
    text: "line one",
    closed: false,
  });
  // A \u escape split across chunks, at every possible break point.
  for (const tail of ["\\u", "\\u0", "\\u00", "\\u00e"]) {
    assert.deepEqual(
      partialString(`{"answer": "caff${tail}`, "answer"),
      { text: "caff", closed: false },
      `should withhold "${tail}"`,
    );
  }
  assert.deepEqual(partialString('{"answer": "caff\\u00e8', "answer"), {
    text: "caffè",
    closed: false,
  });
});

test("never shrinks as more text arrives", () => {
  const full = '{"found": true, "answer": "Pay within forty-five (45) days.", "used": [1]}';
  let previous = "";
  for (let i = 1; i <= full.length; i++) {
    const partial = partialString(full.slice(0, i), "answer");
    if (!partial) continue;
    assert.ok(
      partial.text.startsWith(previous),
      `at ${i} chars, "${partial.text}" is not an extension of "${previous}"`,
    );
    previous = partial.text;
  }
  assert.equal(previous, "Pay within forty-five (45) days.");
});

test("is not confused by the key appearing inside another value", () => {
  // A model that quotes the question back could legitimately write the word
  // in an earlier field. The match must be on the key, not the text.
  const raw = '{"found": true, "answer": "the real one", "used": []}';
  assert.equal(partialString(raw, "answer")?.text, "the real one");
});

test("ignores a property whose value is not a string", () => {
  assert.equal(partialString('{"answer": 42}', "answer"), null);
  assert.equal(partialString('{"answer": null}', "answer"), null);
});
