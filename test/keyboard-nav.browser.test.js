import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const runBrowserE2e = process.env.LAVISH_AXI_BROWSER_E2E === "1";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function run(command, args, env, timeout = 45_000) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${command} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return `${result.stdout || ""}${result.stderr || ""}`;
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port: 0, host: "127.0.0.1" }, () => resolve(undefined));
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("failed to allocate a TCP port");
  await new Promise((resolve) => server.close(() => resolve(undefined)));
  return address.port;
}

// A slide deck that pages on ArrowRight from its own document keydown listener, so the test can
// prove navigation keys never reach the artifact while navigation is active.
const ARTIFACT_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>e2e-keyboard-nav</title></head>
<body style="background:#fff;color:#111">
<p id="slide">Slide 1</p>
<section><h2>First group</h2><p>Alpha paragraph</p><p>Beta paragraph</p></section>
<section><h2>Second group</h2><p>Gamma paragraph</p><button type="button">Native button</button></section>
<script>
var slide = 1;
document.addEventListener("keydown", function (event) {
  if (event.key === "ArrowRight") {
    slide += 1;
    document.getElementById("slide").textContent = "Slide " + slide;
  }
});
</script>
</body>
</html>
`;

test(
  "keyboard navigation walks groups and levels and comments through the annotation card",
  { skip: !runBrowserE2e, timeout: 240_000 },
  async () => {
    const temp = await mkdtemp(path.join(tmpdir(), "lavish-keyboard-nav-e2e-"));
    const port = await freePort();
    const lavishEnv = {
      LAVISH_AXI_PORT: String(port),
      LAVISH_AXI_STATE_DIR: path.join(temp, "state"),
      LAVISH_AXI_NO_OPEN: "1",
      LAVISH_AXI_TELEMETRY: "0",
      LAVISH_AXI_HOST: "127.0.0.1",
      LAVISH_AXI_LINK_HOST: "127.0.0.1",
    };
    const chromeEnv = {
      CHROME_DEVTOOLS_AXI_SESSION: `lavish-keyboard-nav-e2e-${process.pid}`,
      CHROME_DEVTOOLS_AXI_USER_DATA_DIR: path.join(temp, "chrome"),
    };
    const browser = (...args) => run("chrome-devtools-axi", args, chromeEnv);
    // Two Enters must land inside the double-Enter window, which separate CLI calls cannot.
    const script = (source) => {
      const result = spawnSync("chrome-devtools-axi", ["run"], {
        cwd: repoRoot,
        env: { ...process.env, ...chromeEnv },
        input: source,
        encoding: "utf8",
        timeout: 45_000,
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
      return result.stdout;
    };
    const status = (snapshot) =>
      snapshot.split("\n").find((line) => /"(Navigating|Commenting on|Left keyboard)/.test(line)) || "";
    const uidOf = (snapshot, pattern) => {
      const line = snapshot.split("\n").find((entry) => pattern.test(entry));
      assert.ok(line, `${pattern} missing from snapshot:\n${snapshot}`);
      return line.trim().split(/\s+/)[0].replace(/^uid=/, "");
    };
    const modifier = process.platform === "darwin" ? "Meta" : "Control";

    try {
      const artifact = path.join(temp, "nav.html");
      await writeFile(artifact, ARTIFACT_HTML);
      const output = run(process.execPath, ["bin/lavish-axi.js", artifact, "--no-open"], lavishEnv);
      const url = output.match(/url:\s*"([^"]+)"/)?.[1];
      assert.ok(url, output);

      browser("open", url);
      browser("wait", "Alpha paragraph");

      // The composer keeps its keys: the entry chord there does not start navigation.
      browser("click", `@${uidOf(browser("snapshot"), /textbox "Write a message/)}`);
      assert.equal(status(browser("press", `${modifier}+ArrowDown`)), "");

      // Entered from the chrome, focus moves into the artifact and lands on the first group.
      browser("eval", "() => document.activeElement.blur()");
      assert.match(status(browser("press", `${modifier}+ArrowDown`)), /Navigating p: Slide 1, level 1/);
      let snap = browser("press", "ArrowRight");
      assert.match(status(snap), /Navigating section: First group/);
      assert.match(snap, /"Slide 1"/, "plain arrows in navigation never reach the artifact");
      assert.match(status(browser("press", `${modifier}+ArrowDown`)), /Navigating section: Second group/);
      assert.match(status(browser("press", `${modifier}+ArrowUp`)), /Navigating section: First group/);

      // Enter descends one level, arrows walk siblings, Esc climbs back.
      assert.match(status(browser("press", "Enter")), /Navigating h2: First group, level 2/);
      assert.match(status(browser("press", "ArrowDown")), /Navigating p: Alpha paragraph, level 2/);

      // Double Enter opens the ordinary annotation card on the focused element.
      snap = script(
        'await page.press("Enter"); await page.press("Enter"); await page.wait(300); console.log(await page.snapshot());',
      );
      assert.match(status(snap), /Commenting on p: Alpha paragraph/);
      assert.match(snap, /textbox "Tell the agent[^"]*"[^\n]*focused/);

      // Shift+Enter is a newline; Enter queues and returns to navigation on the same element.
      browser("type", "first line");
      browser("press", "Shift+Enter");
      browser("type", "second line");
      snap = browser("press", "Enter");
      assert.match(status(snap), /Navigating p: Alpha paragraph, level 2/);
      assert.match(snap, /"QUEUED"/);
      assert.doesNotMatch(snap, /textbox "Tell the agent/);
      assert.match(snap, /first line\n\s*second line/, "Shift+Enter kept a newline in the queued note");

      // Ready for arrows and Enter again; Esc in the card closes it unsent.
      assert.match(status(browser("press", "ArrowDown")), /Navigating p: Beta paragraph, level 2/);
      snap = script(
        'await page.press("Enter"); await page.press("Enter"); await page.wait(300); await page.type("drop this"); await page.press("Escape"); await page.wait(200); console.log(await page.snapshot());',
      );
      assert.match(status(snap), /Navigating p: Beta paragraph, level 2/);
      assert.doesNotMatch(snap, /textbox "Tell the agent/);
      assert.doesNotMatch(snap, /drop this/);

      // Esc climbs to the top level, then leaves navigation and hands arrows back to the artifact.
      assert.match(
        status(browser("press", "Escape")),
        /Navigating section: First group Alpha paragraph Beta paragraph, level 1/,
      );
      assert.match(status(browser("press", "Escape")), /Left keyboard navigation/);
      assert.match(browser("press", "ArrowRight"), /"Slide 2"/);
    } finally {
      run(process.execPath, ["bin/lavish-axi.js", "stop", "--port", String(port)], lavishEnv, 15_000);
      run("chrome-devtools-axi", ["stop"], chromeEnv);
      await rm(temp, { recursive: true, force: true, maxRetries: 10 });
    }
  },
);
