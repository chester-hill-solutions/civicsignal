const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const dir = "/Users/ladmin/WebProjects/civicsignal/docs/design/mockups/2026-12-04";
const port = 9334;
const proc = Bun.spawn([
  chrome, "--headless=new", `--remote-debugging-port=${port}`,
  "--user-data-dir=/tmp/civicsignal-implemented-chrome", "--hide-scrollbars",
  "--allow-file-access-from-files", "--no-first-run", "--no-default-browser-check", "about:blank",
], { stdout: "ignore", stderr: "ignore" });
for (let i = 0; i < 80; i++) {
  try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) break; } catch {}
  await new Promise(r => setTimeout(r, 150));
}
const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 0;
const pending = new Map();
ws.addEventListener("message", ev => {
  const m = JSON.parse(ev.data as string);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
    if (m.error) reject(new Error(JSON.stringify(m.error))); else resolve(m.result);
  }
});
await new Promise<void>(resolve => ws.addEventListener("open", () => resolve()));
const send = (method: string, params: any = {}): Promise<any> => new Promise((resolve, reject) => {
  const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
});
await send("Page.enable"); await send("Runtime.enable");
async function shoot(name: string, file: string, width: number, height: number, full: boolean) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await send("Page.navigate", { url: `file://${dir}/${file}` });
  await new Promise(r => setTimeout(r, 1000));
  await send("Runtime.evaluate", { expression: "document.fonts.ready", awaitPromise: true });
  await new Promise(r => setTimeout(r, 500));
  let clip = { x: 0, y: 0, width, height, scale: 1 };
  if (full) {
    const metrics = await send("Page.getLayoutMetrics");
    clip = { x: 0, y: 0, width, height: Math.ceil(metrics.cssContentSize.height), scale: 1 };
  }
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip });
  await Bun.write(`${dir}/${name}`, Buffer.from(shot.data, "base64"));
  process.stdout.write(`${name} ${clip.width} ${clip.height}\n`);
}
await shoot("chain-implemented-1440.png", "chain-implemented.html", 1440, 900, true);
await shoot("chain-implemented-1440-fold.png", "chain-implemented.html", 1440, 900, false);
await shoot("chain-implemented-320.png", "chain-implemented.html", 320, 568, true);
await shoot("chain-implemented-320-fold.png", "chain-implemented.html", 320, 568, false);
await shoot("chain-implemented-1440-fr.png", "chain-implemented-fr.html", 1440, 900, true);
await shoot("chain-implemented-320-fr.png", "chain-implemented-fr.html", 320, 568, true);
await shoot("watch-implemented-1440.png", "watch-implemented.html", 1440, 900, true);
await shoot("watch-implemented-320.png", "watch-implemented.html", 320, 568, true);
await shoot("watch-implemented-1440-fr.png", "watch-implemented-fr.html", 1440, 900, true);
await shoot("watch-implemented-320-fr.png", "watch-implemented-fr.html", 320, 568, true);
ws.close(); proc.kill(); process.stdout.write("done\n");