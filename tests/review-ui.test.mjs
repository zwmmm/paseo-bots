import assert from "node:assert/strict";
import { test } from "node:test";

test("edits show signed line changes and omit unchanged sections", async () => {
  const { skillDiff } = await import("../client/review-content.ts");
  assert.deepEqual(skillDiff(
    "name: weekly\ndescription: Before\n1\n2\n3\n4\n5\n6\n7\n8\nKeep the summary.\n",
    "name: weekly\ndescription: After\n1\n2\n3\n4\n5\n6\n7\n8\nKeep the summary.\nAdd next steps.\n",
  ), [
    { kind: "context", before: 1, after: 1, text: "name: weekly" },
    { kind: "remove", before: 2, after: null, text: "description: Before" },
    { kind: "add", before: null, after: 2, text: "description: After" },
    { kind: "context", before: 3, after: 3, text: "1" },
    { kind: "context", before: 4, after: 4, text: "2" },
    { kind: "context", before: 5, after: 5, text: "3" },
    { kind: "gap" },
    { kind: "context", before: 9, after: 9, text: "7" },
    { kind: "context", before: 10, after: 10, text: "8" },
    { kind: "context", before: 11, after: 11, text: "Keep the summary." },
    { kind: "add", before: null, after: 12, text: "Add next steps." },
  ]);
});
