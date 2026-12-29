const { EventEmitter } = require("events");

const mockSpawnWorker = jest.fn();

jest.mock("../../models/eventLogs", () => ({
  EventLogs: { logEvent: jest.fn(async () => ({})) },
}));

jest.mock("../../utils/BackgroundWorkers", () => ({
  BackgroundService: class {
    constructor() {
      this.jobsRoot = "/tmp/anythingllm-jobs";
    }

    spawnWorker(scriptPath) {
      return mockSpawnWorker(scriptPath);
    }

    removeJob() {
      return Promise.resolve();
    }
  },
}));

class FakeWorker extends EventEmitter {
  constructor() {
    super();
    this.connected = true;
    this.exitCode = null;
    this.sent = [];
  }

  send(message, callback) {
    this.sent.push(message);
    if (this.onSend) this.onSend(message, callback);
    else if (callback) callback(null);
    return true;
  }

  exit() {
    this.connected = false;
    this.exitCode = 0;
    this.emit("exit", 0);
  }
}

let seq = 0;
const nextSlug = () => `worker-test-${++seq}`;

function spawnResult(worker, jobId) {
  return { worker, jobId };
}

describe("EmbeddingWorkerManager embedFiles", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockSpawnWorker.mockReset();
    jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it("starts a new worker for files added after all_complete", async () => {
    const manager = require("../../utils/EmbeddingWorkerManager");
    const slug = nextSlug();
    const first = new FakeWorker();
    const second = new FakeWorker();
    mockSpawnWorker
      .mockResolvedValueOnce(spawnResult(first, "job-1"))
      .mockResolvedValueOnce(spawnResult(second, "job-2"));

    await manager.embedFiles(slug, ["a.json"], 1, null);
    first.emit("message", {
      type: "all_complete",
      workspaceSlug: slug,
      embedded: 1,
      failed: 0,
    });
    await manager.embedFiles(slug, ["b.json"], 1, null);

    expect(mockSpawnWorker).toHaveBeenCalledTimes(2);
    expect(first.sent.some((msg) => msg.type === "add_files")).toBe(false);
    expect(second.sent).toEqual([
      expect.objectContaining({ type: "embed", files: ["b.json"] }),
    ]);
  });

  it("appends files to a live worker once it acknowledges the queue", async () => {
    const manager = require("../../utils/EmbeddingWorkerManager");
    const slug = nextSlug();
    const worker = new FakeWorker();
    mockSpawnWorker.mockResolvedValueOnce(spawnResult(worker, "job-1"));

    await manager.embedFiles(slug, ["a.json"], 1, null);
    const pending = manager.embedFiles(slug, ["b.json"], 1, null);
    const addMessage = worker.sent.find((msg) => msg.type === "add_files");
    expect(addMessage).toEqual(
      expect.objectContaining({ type: "add_files", files: ["b.json"] })
    );
    worker.emit("message", {
      type: "queue_accepted",
      ackId: addMessage.ackId,
    });
    await pending;

    expect(mockSpawnWorker).toHaveBeenCalledTimes(1);
  });

  it("starts a new worker when the worker exits before acknowledging add_files", async () => {
    const manager = require("../../utils/EmbeddingWorkerManager");
    const slug = nextSlug();
    const first = new FakeWorker();
    const second = new FakeWorker();
    mockSpawnWorker
      .mockResolvedValueOnce(spawnResult(first, "job-1"))
      .mockResolvedValueOnce(spawnResult(second, "job-2"));

    await manager.embedFiles(slug, ["a.json"], 1, null);
    const pending = manager.embedFiles(slug, ["b.json"], 1, null);
    first.exit();
    await pending;

    expect(mockSpawnWorker).toHaveBeenCalledTimes(2);
    expect(second.sent).toEqual([
      expect.objectContaining({ type: "embed", files: ["b.json"] }),
    ]);
  });
});
