// A change to the shipped plugin must ship under a new version, or installed
// copies keep the cached one (tools/fork-version.mjs).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { pluginHash, readRecord, RECORD } from "../tools/fork-version.mjs";

const version = readFileSync(new URL("../VERSION", import.meta.url), "utf8").trim();

describe("fork version", () => {
  test("VERSION is a release version or a numbered Projects update", () => {
    // A separately distributed fork can match the upstream release number.
    // Keep the hash/record checks below for both stable and suffixed versions.
    expect(version).toMatch(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-projects\.[1-9]\d*)?$/);
  });

  test(`${RECORD} records the current VERSION`, () => {
    expect(readRecord().version, "bump VERSION, then run bun tools/fork-version.mjs").toBe(version);
  });

  test("plugins/pstack matches the hash recorded for VERSION", () => {
    expect(
      pluginHash(),
      `plugins/pstack changed since ${readRecord().version} was recorded. Use a new VERSION for changed plugin contents, add its CHANGES.md entry, run bun tools/generate.mjs, then bun tools/fork-version.mjs.`,
    ).toBe(readRecord().sha256);
  });
});
