/* eslint-env jest, node */
const fs = require("fs");
const os = require("os");
const path = require("path");

// `documentsFolder` is resolved at require-time from STORAGE_DIR, so the storage
// location must exist before the module under test is loaded.
const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "obsidian-vault-test-"));
process.env.STORAGE_DIR = storageDir;

// `writeToServerDocuments` stays real (files are actually written to the temp
// storage) but is wrapped so individual failures can be simulated.
jest.mock("../../../../utils/files", () => {
  const actual = jest.requireActual("../../../../utils/files");
  return {
    ...actual,
    writeToServerDocuments: jest.fn(actual.writeToServerDocuments),
  };
});

const { loadObsidianVault } = require("../../../../utils/extensions/ObsidianVault");
const files = require("../../../../utils/files");

const note = (name, subPath, content) => ({
  name,
  path: subPath,
  content,
});

afterAll(() => {
  fs.rmSync(storageDir, { recursive: true, force: true });
});

describe("loadObsidianVault", () => {
  beforeEach(() => {
    files.writeToServerDocuments.mockClear();
  });

  test("counts skipped empty notes separately so the results add up to total", async () => {
    const response = await loadObsidianVault({
      files: [
        note(
          "atomic-habits-summary.md",
          "MyVault/notes/atomic-habits-summary.md",
          "# Atomic Habits\n\nSmall changes compound over time."
        ),
        note(
          "research-notes.md",
          "MyVault/projects/research-notes.md",
          "# Research Notes\n\nChunking strategies for RAG pipelines."
        ),
        note("untitled.md", "MyVault/inbox/untitled.md", ""),
        note("template.md", "MyVault/templates/template.md", "   \n\t  \n  "),
      ],
    });

    expect(response.success).toBe(true);
    expect(response.data.processed).toBe(2);
    expect(response.data.failed).toBe(0);
    expect(response.data.skipped).toBe(2);
    expect(response.data.total).toBe(4);
    expect(
      response.data.processed + response.data.failed + response.data.skipped
    ).toBe(response.data.total);

    const statuses = response.data.results.map((r) => r.status);
    expect(statuses).toEqual(["success", "success", "skipped", "skipped"]);
    expect(response.data.results[2]).toMatchObject({
      file: "MyVault/inbox/untitled.md",
      status: "skipped",
      reason: "Empty or whitespace-only note",
    });

    // Only the real notes are written to storage.
    const destination = path.resolve(storageDir, "documents", response.data.destination);
    const written = fs.readdirSync(destination);
    expect(written).toHaveLength(2);
    expect(written.every((f) => f.endsWith(".json"))).toBe(true);
  });

  test("reports no skips for a vault of fully populated notes", async () => {
    const response = await loadObsidianVault({
      files: [
        note("a.md", "MyVault/a.md", "# A\n\nContent."),
        note("b.md", "MyVault/b.md", "# B\n\nMore content."),
      ],
    });

    expect(response.success).toBe(true);
    expect(response.data.processed).toBe(2);
    expect(response.data.failed).toBe(0);
    expect(response.data.skipped).toBe(0);
    expect(response.data.total).toBe(2);
    expect(
      response.data.processed + response.data.failed + response.data.skipped
    ).toBe(response.data.total);
  });

  test("skips every file in a vault of only empty notes without failing", async () => {
    const response = await loadObsidianVault({
      files: [
        note("empty.md", "MyVault/empty.md", ""),
        note("blank.md", "MyVault/blank.md", "\n \n"),
      ],
    });

    expect(response.success).toBe(true);
    expect(response.data.processed).toBe(0);
    expect(response.data.failed).toBe(0);
    expect(response.data.skipped).toBe(2);
    expect(response.data.total).toBe(2);
    expect(files.writeToServerDocuments).not.toHaveBeenCalled();
  });

  test("still counts real failures as failed alongside skipped files", async () => {
    files.writeToServerDocuments.mockImplementation(({ data }) => {
      if (data.title === "broken.md") throw new Error("disk full");
    });

    const response = await loadObsidianVault({
      files: [
        note("good.md", "MyVault/good.md", "# Good\n\nWrites fine."),
        note("broken.md", "MyVault/broken.md", "# Broken\n\nThis write fails."),
        note("empty.md", "MyVault/empty.md", ""),
      ],
    });

    expect(response.success).toBe(true);
    expect(response.data.processed).toBe(1);
    expect(response.data.failed).toBe(1);
    expect(response.data.skipped).toBe(1);
    expect(response.data.total).toBe(3);
    expect(response.data.results[1]).toMatchObject({
      file: "MyVault/broken.md",
      status: "failed",
      reason: "disk full",
    });
    expect(
      response.data.processed + response.data.failed + response.data.skipped
    ).toBe(response.data.total);
  });
});
