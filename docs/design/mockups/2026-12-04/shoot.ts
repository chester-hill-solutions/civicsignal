const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const dir = "/Users/ladmin/WebProjects/civicsignal/docs/design/mockups/2026-12-04";
const port = 9333;

const proc = Bun.spawn([
  chrome, "--headless=new", `--remote-debugging-port=${port}`,
  "--user-data-dir=/tmp/civicsignal-mockup-chrome", "--hide-scrollbars",
  "--allow-file-access-from-files", "--no-first-run", "--no-default-browser-check",
  "about:blank",
], { stdout: "ignore", stderr: "ignore" });

async function waitForPort() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error("Chrome did not start");
}
await waitForPort();

const targetRes = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" });
const target = await targetRes.json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 0;
const pending = new Map();
ws.addEventListener("message", ev => {
  const m = JSON.parse(ev.data as string);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) reject(new Error(JSON.stringify(m.error))); else resolve(m.result);
  }
});
await new Promise<void>(resolve => ws.addEventListener("open", () => resolve()));
const send = (method: string, params: any = {}): Promise<any> => new Promise((resolve, reject) => {
  const id = ++nextId;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});
await send("Page.enable");
await send("Runtime.enable");

async function shoot(name: string, url: string, width: number, height: number, full: boolean) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await send("Page.navigate", { url });
  await new Promise(r => setTimeout(r, 1200));
  await send("Runtime.evaluate", { expression: "document.fonts.ready", awaitPromise: true });
  await new Promise(r => setTimeout(r, 600));
  let clip = { x: 0, y: 0, width, height, scale: 1 };
  if (full) {
    const metrics = await send("Page.getLayoutMetrics");
    const h = Math.ceil(metrics.cssContentSize.height);
    clip = { x: 0, y: 0, width, height: h, scale: 1 };
  }
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip });
  await Bun.write(`${dir}/${name}`, Buffer.from(shot.data, "base64"));
  process.stdout.write(`${name} ${clip.width} ${clip.height}\n`);
}

const base = `file://${dir}`;
await shoot("chain-1440.png", `${base}/chain.html`, 1440, 900, true);
await shoot("chain-1440-fold.png", `${base}/chain.html`, 1440, 900, false);
await shoot("chain-320.png", `${base}/chain.html`, 320, 568, true);
await shoot("chain-320-fold.png", `${base}/chain.html`, 320, 568, false);
await shoot("chain-1440-fr.png", `${base}/chain.html?lang=fr`, 1440, 900, true);
await shoot("chain-320-fr.png", `${base}/chain.html?lang=fr`, 320, 568, true);
await shoot("chain-320-fr-fold.png", `${base}/chain.html?lang=fr`, 320, 568, false);
await shoot("watch-1440.png", `${base}/watch.html`, 1440, 900, true);
await shoot("watch-1440-fold.png", `${base}/watch.html`, 1440, 900, false);
await shoot("watch-320.png", `${base}/watch.html`, 320, 700, true);
await shoot("watch-320-fold.png", `${base}/watch.html`, 320, 568, false);
await shoot("watch-1440-fr.png", `${base}/watch.html?lang=fr`, 1440, 900, true);
await shoot("watch-320-fr.png", `${base}/watch.html?lang=fr`, 320, 700, true);

ws.close();
proc.kill();
process.stdout.write("done\n");