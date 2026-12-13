const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");

(async () => {
  process.env.ALTER_HARNESS = "sample";
  delete process.env.ALTER_HARNESS_DIR;
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: "scripts/ui-harness/vite.config.mjs",
    server: { port: 52833, host: "127.0.0.1", hmr: false },
    logLevel: "error",
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch();
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const codex = delta => [
      [100, JSON.stringify({ method: "item/agentMessage/delta", params: { itemId: "m", delta } })],
      [10, JSON.stringify({ method: "turn/completed", params: { turn: { status: "completed" } } })],
    ];
    const claude = result => [[150, JSON.stringify({ type: "result", result })]];
    const replay = {
      static: { bridge_connector: { command: "node", script: "sample.mjs" }, bridge_unread: [1, 1] },
      claude_code: [claude("Waiting for proposal."), claude("Review delivered.")],
      codex_chat: [codex("Waiting for review."), codex("Addressed review.")],
    };
    await page.route("**/@harness/boot.js", async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace("const CHATS =", `
        window.__HARNESS_REPLAY__ = ${JSON.stringify(replay)};
        const settings = JSON.parse(localStorage.getItem("alter.settings"));
        settings.connections.push({ id: "cx", baseUrl: "codex://local", model: "codex", name: "Codex", apiKey: "" });
        localStorage.setItem("alter.settings", JSON.stringify(settings));
        const CHATS =`);
      await route.fulfill({ response, body });
    });
    await page.goto(server.resolvedUrls.local[0]);
    await page.getByText("Fix the login redirect", { exact: true }).first().click();
    const box = page.getByLabel("Message Alter", { exact: true });
    await box.fill("/bridge Review the sample change");
    await box.press("Enter");
    await page.getByText("Addressed review.", { exact: true }).first().waitFor();
    await page.waitForTimeout(800);
    const log = await page.evaluate(() => window.__HARNESS_LOG__);
    assert.deepEqual(log.filter(x => ["codex_chat", "claude_code"].includes(x)).sort(),
      ["claude_code", "claude_code", "codex_chat", "codex_chat"]);
    assert.equal(await page.getByText(/Use alter-bridge bridge_read/).count(), 0);
    assert.deepEqual(errors, []);
    console.log("Passed delayed review, one follow-up per participant and hidden routing instructions.");
  } finally {
    await browser?.close();
    await server.close();
  }
})();
