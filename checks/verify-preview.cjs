const assert = require("node:assert/strict");
const { createReadStream } = require("node:fs");
const { readFile, stat, writeFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const { setTimeout: wait } = require("node:timers/promises");
const path = require("node:path");
const { chromium } = require(process.env.GREYTIDE_PLAYWRIGHT_PATH ??
  "D:/UserData/云墨瑶/Desktop/戏科/output/qimingxing-studio-rework-20261203/qa-runtime/node_modules/playwright-core");

const stage = path.resolve(__dirname, "../site");
const localBuild = path.resolve(process.env.GREYTIDE_LOCAL_BUILD ?? path.join(__dirname, "../build-preview-v1"));
const localManifest = process.env.GREYTIDE_LOCAL_RUNTIME_MANIFEST;
const transferManifest = process.env.GREYTIDE_LOCAL_TRANSFER_MANIFEST;
const transferRoot = transferManifest && path.join(path.dirname(transferManifest), "parts");
const roots = [
  stage,
  "D:/UserData/云墨瑶/Desktop/戏科/output/greytide-web-release-20261204/site",
  "D:/UserData/云墨瑶/Desktop/戏科/output/greytide-web-release-20261204/../qimingxing-studio-rework-20261203/qimingxing-studio-main",
].map(folder => path.resolve(folder));
const mime = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "application/javascript; charset=utf-8"],
  [".json", "application/json"],
  [".unityweb", "application/octet-stream"],
  [".woff2", "font/woff2"],
  [".webp", "image/webp"],
  [".jpg", "image/jpeg"],
  [".png", "image/png"],
  [".mp4", "video/mp4"],
]);
const publicPage = "https://ice43.github.io/qimingxing-studio/";
const origin = process.argv.includes("--public") ? publicPage : undefined;
const layoutOnly = process.argv.includes("--layout");
const lighthouseOnly = process.argv.includes("--lighthouse");
const oathbridgeOnly = process.argv.includes("--oathbridge");
const bridgeMock = process.argv.includes("--bridge-mock");
const runtimeOnly = process.argv.includes("--runtime-only");
const entrySmoke = process.argv.includes("--entry-smoke");
const browserChannel = process.argv.includes("--edge") ? "msedge" : "chrome";
const http1Diagnostic = process.argv.includes("--http1-diagnostic");
const publicCold = Boolean(origin && entrySmoke && oathbridgeOnly);
const chapterList = lighthouseOnly ? [8] : oathbridgeOnly ? [6] : [1, 2, 3, 6, 8];
const testName = origin ? (http1Diagnostic ? "public-http1" : entrySmoke ? "public-entry" : "public") : layoutOnly ? "layout" : bridgeMock ? "bridge-mock" :
  lighthouseOnly ? "lighthouse-runtime" : oathbridgeOnly ? "oathbridge-runtime" : "runtime";
const publishedConfiguration = JSON.parse(require("node:fs").readFileSync(path.join(stage, "preview/runtime.json"), "utf8"));

async function localConfiguration() {
  const runtime = JSON.parse(await readFile(localManifest, "utf8"));
  for (const key of ["loader", "dataUrl", "frameworkUrl", "codeUrl", "streamingAssetsUrl"]) {
    runtime[key] = "/local-runtime/" + new URL(runtime[key]).pathname.split("/").slice(4).join("/");
  }
  if (transferManifest) runtime.transfer = {
    ...JSON.parse(await readFile(transferManifest, "utf8")),
    sources: ["/local-mirror-a/", "/local-mirror-b/"],
  };
  return runtime;
}

const server = createServer(async (request, response) => {
  const relative = decodeURIComponent(new URL(request.url, "http://localhost").pathname).replace(/^\/+/, "");
  const part = /^local-mirror-[ab]\/([a-z0-9._-]+\.bin)$/.exec(relative);
  if (transferRoot && part) {
    const file = path.join(transferRoot, part[1]);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) { response.writeHead(404).end(); return; }
    response.writeHead(200, {
      "Content-Type": "application/octet-stream", "Content-Length": info.size,
    });
    createReadStream(file).pipe(response);
    return;
  }
  if (localManifest && relative === "preview/runtime.json") {
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(await localConfiguration()));
    return;
  }
  if (localManifest && relative.startsWith("local-runtime/")) {
    const file = path.resolve(localBuild, relative.slice("local-runtime/".length));
    const info = file.startsWith(localBuild + path.sep) ? await stat(file).catch(() => null) : null;
    if (!info?.isFile()) { response.writeHead(404).end(); return; }
    response.writeHead(200, {
      "Content-Type": mime.get(path.extname(file)) ?? "application/octet-stream",
      "Content-Length": info.size,
    });
    if (request.method === "HEAD") response.end();
    else createReadStream(file).pipe(response);
    return;
  }
  const target = !relative || relative.endsWith("/") ? relative + "index.html" : relative;
  if (localManifest && target === "preview/index.html") {
    const configuration = await localConfiguration();
    const { renderPreviewPage } = await import("../render-preview.mjs");
    const [page, styles, code, loader, transferCode] = await Promise.all([
      readFile(path.join(stage, target), "utf8"),
      readFile(path.join(stage, "preview/preview.css"), "utf8"),
      readFile(path.join(stage, "preview/preview.js"), "utf8"),
      readFile(path.join(localBuild, "Build", path.basename(configuration.loader)), "utf8"),
      readFile(path.join(stage, "preview/runtime-transfer.js"), "utf8"),
    ]);
    response.writeHead(200, { "Content-Type": mime.get(".html") })
      .end(renderPreviewPage(page, { configuration, styles, code, loader, transferCode }));
    return;
  }
  for (const root of roots) {
    const file = path.resolve(root, target);
    if (!file.startsWith(root + path.sep)) continue;
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) continue;
    response.writeHead(200, {
      "Content-Type": mime.get(path.extname(file)) ?? "application/octet-stream",
      "Content-Length": info.size,
    });
    if (request.method === "HEAD") response.end();
    else createReadStream(file).pipe(response);
    return;
  }
  response.writeHead(404).end();
});

async function verify() {
  if (!origin) await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = origin ?? `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({
    channel: process.env.CI ? undefined : browserChannel,
    headless: true,
    args: ["--mute-audio", "--disable-background-networking", "--enable-unsafe-swiftshader",
      ...(http1Diagnostic ? ["--disable-http2", "--disable-quic"] : [])],
  });
  const pages = [];
  const errors = [];
  const events = [];
  const captures = [];
  let passed = false;
  let runtimeVersion;
  let missingLoader = false;
  let loaderFailures = 0;
  let runtimeRequests = 0;
  let bootRequests = 0;
  let resumedParts = 0;
  const observations = [];
  async function screenshot(page, name) {
    const file = path.join(__dirname, `five-chapter-${browserChannel}-${testName}-${name}.png`);
    await page.screenshot({ path: file });
    captures.push(file);
  }
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    pages.push(page);
    if (publicCold) page.setDefaultTimeout(55000);
    page.on("request", request => {
      const pathname = new URL(request.url()).pathname;
      if (pathname.endsWith("/preview/runtime.json")) runtimeRequests++;
      if (/(?:\/preview\/(?:preview\.(?:css|js)|runtime-transfer\.js)|\.loader\.js)$/.test(pathname)) bootRequests++;
    });
    if (transferManifest) {
      // Simulate one corrupt segment and require the retry to switch mirrors.
      const exercisePart = "build-preview-v2.data.unityweb.000.bin";
      await page.route("**/local-mirror-a/" + exercisePart, route =>
        route.fulfill({ body: "bad segment", contentType: "application/octet-stream" }));
      page.on("request", request => {
        if (new URL(request.url()).pathname === "/local-mirror-b/" + exercisePart) resumedParts++;
      });
    }
    page.on("pageerror", err => {
      errors.push(err.message);
      console.error(err.stack ?? err.message);
    });
    page.on("dialog", async dialog => {
      errors.push(dialog.message());
      console.error(dialog.message());
      await dialog.dismiss();
    });
    page.on("console", msg => {
      if (msg.type() === "error" || /(?:Error|exception|unsupported|Missing|NullReference)/i.test(msg.text())) {
        console.error(msg.text().slice(0, 1000));
      }
      if (!bridgeMock && /(?:NullReferenceException|InvalidOperationException|RuntimeError:|Aborted\()/i.test(msg.text())) {
        errors.push(msg.text().slice(0, 1000));
      }
    });
    if (bridgeMock) {
      await page.route("**/preview/runtime.json", route => route.abort());
      await page.route(publishedConfiguration.loader, route => {
        if (missingLoader || loaderFailures === 0) {
          loaderFailures++;
          return route.abort();
        }
        return route.fulfill({
        contentType: "application/javascript",
        body: `window.createUnityInstance = async () => {
          let currentChapter = "";
          window.greytideTestCommands = [];
          setTimeout(() => window.greytidePublish("ready", ""), 10);
          return { SendMessage(object, command, value) {
            window.greytideTestCommands.push([object, command, value]);
            if (command === "SelectChapter") {
              currentChapter = value;
              setTimeout(() => window.greytidePublish("playable", value), 30);
            } else if (command === "SetAgent") {
              setTimeout(() => window.greytidePublish("agent", value), 10);
            } else if (command === "RequestHint") {
              setTimeout(() => window.greytidePublish("explanation", "战术建议 " + currentChapter), 10);
            } else if (command === "ReturnToSelection") {
              setTimeout(() => window.greytidePublish("playable", currentChapter), 20);
              setTimeout(() => window.greytidePublish("selection", ""), 180);
            }
          } };
        };`,
        });
      });
    }
    if (!runtimeOnly) {
      await page.goto(address + (origin ? "#play" : "#footage"), {
        waitUntil: publicCold ? "commit" : "domcontentloaded", timeout: 55000,
      });
      const entry = origin ? page.locator("#web-preview-link") : page.getByRole("link", { name: "立即试玩" });
      await entry.scrollIntoViewIfNeeded();
      assert.equal(await entry.getAttribute("href"), "preview/");
      assert.equal(await page.locator('#formal-download a[download]').count(), 1);
      assert.equal(await page.locator('#trailer-video').count(), 1);
      if (!publicCold) await screenshot(page, "preview-official-entry");
      await entry.click(publicCold ? { noWaitAfter: true } : undefined);
      if (publicCold) await page.waitForURL("**/preview/", { waitUntil: "commit" });
    } else await page.goto(address + "preview/", { waitUntil: "domcontentloaded" });

    await page.locator(".chapter img").last().waitFor();
    if (!publicCold) await page.evaluate(() => Promise.all([...document.images].map(image => image.decode())));
    const cards = await page.locator(".chapter").evaluateAll(elements => elements.map(element => Number(element.dataset.chapter)));
    assert.deepEqual(cards, [1, 2, 3, 6, 8]);
    assert.equal(await page.locator("#guide").isVisible(), false);
    assert.equal(await page.locator("#player").isVisible(), false);
    if (!publicCold) {
      await screenshot(page, "preview-selection");
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await screenshot(page, "preview-selection-mobile");
    }
    if (layoutOnly) {
      assert.deepEqual(errors, []);
      passed = true;
      return;
    }
    if (!bridgeMock) {
      const configElement = await page.locator("#runtime-configuration").textContent();
      const runtimeConfig = JSON.parse(configElement);
      runtimeVersion = runtimeConfig.productVersion;
      assert.match(runtimeVersion ?? "", /^preview-[a-f0-9]{12}$/);
      if (publicCold) assert.ok(runtimeConfig.transfer?.sources?.length, "The published page must use resumable downloads.");
    }
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.exposeBinding("previewEvidence", (_, kind, value) => {
      events.push({ kind, value, seconds: Date.now() / 1000 });
      if (kind !== "explanation" || events.filter(event => event.kind === "explanation").length < 8)
        console.log(kind, value);
    });
    await page.evaluate(() => {
      const publish = window.greytidePublish;
      window.greytidePublish = (kind, value) => {
        publish(kind, value);
        window.previewEvidence(kind, value);
      };
    });
    for (const chapter of chapterList) {
      const button = chapter === 1 ? page.getByRole("button", { name: "快速开战" }) : page.locator(`.chapter[data-chapter="${chapter}"]`);
      await button.click();
      const guided = chapter === 6 || chapter === 8;
      const startWithAssist = guided && chapter === 8;
      if (guided) {
        const mode = page.getByRole("dialog", { name: "选择指挥方式" });
        await mode.getByRole("button", { name: startWithAssist ? "AI 辅助" : "手动指挥", exact: true }).click();
      }
      if (publicCold) {
        const started = Date.now();
        while (true) {
          const status = await page.evaluate(() => ({
            loading: !document.querySelector("#loading").hidden,
            failed: !document.querySelector("#retry").hidden,
            text: document.querySelector("#loading-text").textContent,
            bytes: Number(document.querySelector("#loading-progress").dataset.receivedBytes ?? 0),
            parts: Number(document.querySelector("#loading-progress").dataset.completedParts ?? 0),
          }));
          const elapsed = (Date.now() - started) / 1000;
          observations.push({ elapsed, ...status });
          console.log(JSON.stringify(observations.at(-1)));
          if (!status.loading) break;
          if (status.failed || elapsed >= 720) throw new Error(status.text);
          await wait(15000);
        }
      } else {
        await page.waitForFunction(() => document.querySelector("#loading").hidden, null, { timeout: 230000 });
      }
      assert.equal(await page.locator("#guide").isVisible(), chapter === 6 || chapter === 8);
      assert.match(await page.locator("#mission-title").innerText(), /一般$/);
      const subtitle = page.locator("#subtitle");
      assert.equal(await subtitle.isVisible(), true);
      assert.match(await subtitle.innerText(), /[\u4e00-\u9fff]/);
      const subtitleToggle = page.locator("#subtitle-toggle");
      await subtitleToggle.click();
      assert.equal(await subtitle.isVisible(), false);
      await subtitleToggle.click();
      assert.equal(await subtitle.isVisible(), true);
      await screenshot(page, `preview-chapter-${chapter}`);
      if (chapter === 1 || lighthouseOnly) {
        await page.locator("#fullscreen").click();
        await page.waitForFunction(() => document.fullscreenElement?.id === "player");
        await page.locator("#fullscreen").click();
        await page.waitForFunction(() => !document.fullscreenElement);
      }
      if (chapter === 6 || chapter === 8) {
        if (startWithAssist) {
          await page.waitForFunction(() => document.querySelector("#agent").getAttribute("aria-pressed") === "true");
          await page.locator("#agent").click();
          await page.waitForFunction(() => document.querySelector("#agent").getAttribute("aria-pressed") === "false");
        }
        assert.equal(await page.locator("#agent").getAttribute("aria-pressed"), "false");
        const dialog = page.getByRole("dialog", { name: "开启 AI 代理指挥？" });
        const checkAgent = state => page.waitForFunction(expected =>
          document.querySelector("#agent").getAttribute("aria-pressed") === expected, String(state));
        await page.locator("#agent").click();
        await dialog.waitFor();
        assert.equal(await page.locator("#agent").getAttribute("aria-pressed"), "false");
        await dialog.getByRole("button", { name: "保持手动" }).click();
        await dialog.waitFor({ state: "hidden" });
        await checkAgent(false);
        if (bridgeMock)
          assert.equal(await page.evaluate(() => window.greytideTestCommands.filter(([, command]) => command === "SetAgent").length),
            events.filter(event => event.kind === "agent").length);
        await page.locator("#hint").click();
        await page.waitForFunction(() => !document.querySelector("#player-message").hidden ||
          !document.querySelector("#explanation").textContent.startsWith("开战后"));
        await page.waitForFunction(() => document.querySelector("#subtitle").textContent ===
          document.querySelector("#explanation").textContent);
        await page.locator("#agent").click();
        await dialog.getByRole("button", { name: "确认开启" }).click();
        await checkAgent(true);
        assert.equal(await page.locator("#hint").isDisabled(), true);
        await page.locator("#agent").click();
        await checkAgent(false);
        assert.equal(await page.locator("#hint").isEnabled(), true);
      }
      if (chapter === 8 && !bridgeMock && !entrySmoke) {
        await page.locator("#agent").click();
        await page.getByRole("button", { name: "确认开启" }).click();
        await page.waitForFunction(() => document.querySelector("#agent").getAttribute("aria-pressed") === "true");
        await page.waitForFunction(
          () => document.querySelector("#player-message").textContent.startsWith("本关战斗胜利") ||
            document.querySelector("#player-message").textContent.startsWith("战斗结束"),
          null,
          { timeout: 900000 },
        );
        await screenshot(page, "preview-lighthouse-settlement");
        assert.equal(events.find(event => event.kind === "result")?.value, "victory");
      }
      await page.locator("#choose").click();
      if (bridgeMock) {
        assert.equal(await page.locator("#selection").isVisible(), false);
        assert.equal(await page.locator("#game").getAttribute("inert"), "");
      }
      await page.locator("#selection").waitFor();
    }
    if (bridgeMock) {
      assert.equal(loaderFailures, 1, "a failed first loader request should recover automatically");
      missingLoader = true;
      await page.goto(address + "preview/?chapter=6&mode=assist", { waitUntil: "domcontentloaded" });
      await page.locator("#retry").waitFor();
      assert.equal(loaderFailures, 3, "the loader should stop after two failed requests");
      assert.equal(await page.locator("#game").getAttribute("inert"), "");
      assert.match(await page.locator("#loading-text").innerText(), /连接超时/);
      assert.equal(await page.getByRole("link", { name: "前往正式版下载" }).isVisible(), true);
      missingLoader = false;
      let reloaded = false;
      page.on("framenavigated", () => { reloaded = true; });
      await page.locator("#retry").click();
      await page.locator("#loading").waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.querySelector("#agent").getAttribute("aria-pressed") === "true");
      assert.equal(reloaded, false, "retrying the bootstrap should preserve the current page and mode");
      assert.match(await page.locator("#mission-title").innerText(), /第 6 关/);
      await page.locator("#choose").click();
      await page.locator("#selection").waitFor();
      assert.equal(new URL(page.url()).searchParams.has("chapter"), false);
    }
    assert.equal(runtimeRequests, 0, "the browser should not need a separate runtime.json request");
    if (localManifest) assert.equal(bootRequests, 0, "the production selection page should include its styles and scripts");
    if (transferManifest) assert.equal(resumedParts, 1, "an invalid response should recover from the other mirror");
    assert.deepEqual(errors, []);
    passed = true;
  } finally {
    await writeFile(path.join(__dirname, `five-chapter-preview-${browserChannel}-${testName}.json`),
      JSON.stringify({ address, browserChannel, testName, passed, runtimeVersion, captures, events, observations, errors }, null, 2));
    await browser.close();
    server.close();
  }
}

verify().catch(error => {
  server.close();
  console.error(error);
  process.exitCode = 1;
});
