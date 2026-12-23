import { memory } from "./memory.js";
import { monitor, PushError } from "./monitor.js";
import { markPermissions } from "./briefing.js";
import { enrich } from "./projects.js";
import { reviewStore } from "./review.js";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import { createDuetConnector, settings, type Backend } from "./connector.js";

const directory = join(homedir(), ".config", "paseo-duet");
const file = join(directory, "config.json");
const execute = promisify(execFile);
const noPaseo = "Cannot run paseo. Check that it is on the PATH of this process.";
// Printed when the current step fails. Raw errors can hold private data, so they are not shown.
let failure = "Check " + file + " and its permissions (0600). Run init once for a new configuration.";
async function cli(args: string[]) {
  const { stdout } = await execute(
    "paseo",
    [...args, "--home", join(homedir(), ".paseo"), "--json"],
    { timeout: 15000, maxBuffer: 8 * 1024 * 1024 },
  ).catch((error: NodeJS.ErrnoException) => {
    // Callers only see a generic failure, so leave the cause in the local log.
    if (error.code === "ENOENT") console.error(noPaseo);
    throw error;
  });
  return JSON.parse(stdout) as unknown;
}
let coordinatorDirectory = join(homedir(), "DuetCoordinator");
// Recheck the saved policy on every send. Storage or configuration changes
// require a fresh local review before the public connector can deliver again.
async function checkCoordinator(agentId: string) {
  const cwd = coordinatorDirectory;
  const record = JSON.parse(
    await readFile(
      join(homedir(), ".paseo", "agents", cwd.slice(1).replaceAll("/", "-"), agentId + ".json"),
      "utf8",
    ),
  );
  const approved = JSON.parse(await readFile(join(directory, "coordinator.json"), "utf8"));
  if (
    record.id !== agentId ||
    approved.id !== agentId ||
    record.provider !== "claude" ||
    record.cwd !== cwd ||
    record.lastModeId !== "default" ||
    record.archivedAt ||
    !isDeepStrictEqual(record.config, approved.config)
  )
    throw new Error("Coordinator settings changed");
}
let nextSend = 0;
const backend: Backend = {
  logs: (agentId) => cli(["logs", agentId, "--tail", "40"]),
  async agents() {
    const [rows, permits] = await Promise.all([
      cli(["ls", "--global"]),
      cli(["permit", "ls"]).catch(() => undefined),
    ]);
    return markPermissions(rows, permits);
  },
  workspaces: () => cli(["workspace", "ls"]).then(enrich),
  async send(agentId, prompt) {
    if (Date.now() < nextSend) throw new Error("Please wait before sending another task");
    nextSend = Date.now() + 15000;
    await checkCoordinator(agentId);
    // Keep user text out of the process list and CLI option parser.
    const dir = await mkdtemp(join(tmpdir(), "paseo-duet-"));
    try {
      const path = join(dir, "prompt");
      await writeFile(path, prompt, { mode: 0o600, flag: "wx" });
      await cli(["send", agentId, "--behavior", "queue", "--no-wait", "--prompt-file", path]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
};
async function main() {
  if (process.argv[2] === "monitor") {
    failure = "Monitor failed while scanning. The next scan will try again.";
    try {
      await monitor(directory);
    } catch (error) {
      const { code, path } = error as NodeJS.ErrnoException;
      if (error instanceof PushError)
        failure = "Monitor could not send its phone alert. The next scan will retry.";
      else if (code === "ENOENT" && path === "paseo") failure = noPaseo;
      throw error;
    }
    return;
  }
  if (process.argv[2] === "init") {
    failure = "Cannot create " + file + ".";
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(
      file,
      JSON.stringify(settings.parse({ key: randomBytes(32).toString("hex") }), null, 2) + "\n",
      { mode: 0o600, flag: "wx" },
    ).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST") failure = "Settings already exist in " + file + ". Nothing changed.";
      throw error;
    });
    console.log("Created private connector settings in " + file);
    return;
  }
  const handle = await open(file, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
      throw new Error("Private file required");
    const config = settings.parse(JSON.parse(await handle.readFile("utf8")));
    coordinatorDirectory = config.coordinatorDirectory ?? coordinatorDirectory;
    failure = "Cannot start the connector. Check access to " + directory + ".";
    const review = await reviewStore(join(directory, "review"));
    await review.cleanup();
    setInterval(
      () => void review.cleanup().catch(() => console.error("Duet cleanup failed")),
      60000,
    ).unref();
    const app = createDuetConnector(
      { ...config, publicHost: process.env.DUET_PUBLIC_HOST ?? config.publicHost },
      { ...backend, review, memory: memory(directory) },
    );
    const server = app.listen(config.port, "127.0.0.1", () =>
      console.log("Paseo Duet listening on http://127.0.0.1:" + config.port + "/mcp"),
    );
    server.on("error", () => {
      console.error("Cannot bind connector port");
      process.exitCode = 1;
    });
  } finally {
    await handle.close();
  }
}
main().catch(() => {
  console.error(failure);
  process.exitCode = 1;
});
