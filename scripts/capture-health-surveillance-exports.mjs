import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const WEEKLY = {
  en: "https://health-infobase.canada.ca/respiratory-virus-surveillance/explore.html",
  fr: "https://sante-infobase.canada.ca/surveillance-virus-respiratoires/explorer.html",
};
const CHRONIC = {
  en: "https://health-infobase.canada.ca/ccdss/data-tool/?G=00&M=5&V=1",
  fr: "https://sante-infobase.canada.ca/scsmc/outil-de-donnees/?G=00&M=5&V=1",
};
const CONTROLS = { lab: "labDataDownload", clinical: "clinicalDataDownload" };

function encodeBlob(blob) {
  return blob.arrayBuffer().then((binary) => {
    const bytes = new Uint8Array(binary);
    if (!bytes.length || bytes.length > 2_000_000) throw new Error("Unexpected export length");
    let text = "";
    for (let i = 0; i < bytes.length; i += 16_384) {
      text += String.fromCharCode(...bytes.subarray(i, i + 16_384));
    }
    return { base64: btoa(text), bytes: bytes.length };
  });
}

async function weeklyCapture(controls, encode) {
  const exports = {};
  for (const [kind, id] of Object.entries(controls)) {
    const anchor = document.getElementById(id);
    const body = await (await fetch(anchor.href)).blob();
    exports[kind] = { filename: anchor.download, ...await encode(body) };
  }
  return { url: location.href, language: document.documentElement.lang, exports };
}

function chronicCapture() {
  const native = URL.createObjectURL;
  let summaryDownloadAvailable = false;
  URL.createObjectURL = (blob) => {
    summaryDownloadAvailable = true;
    return native(blob);
  };
  try {
    document.querySelector("#DLSTb").click();
  } finally {
    URL.createObjectURL = native;
  }
  const table = document.querySelector("#summaryTable");
  return {
    url: location.href,
    language: document.documentElement.lang,
    summaryDownloadAvailable,
    printedRows: table.querySelectorAll("tbody tr").length,
    detailLink: document.querySelector("#DLDTb").href,
    source: document.querySelector("#DBsrc").textContent,
    caption: table.querySelector("caption").textContent.trim(),
    headers: [...table.querySelectorAll("thead th")].map((node) => node.textContent.trim()),
  };
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const pending = new Map();
  let sequence = 0;
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const request = pending.get(id);
    if (!request) return;
    clearTimeout(request.timer);
    pending.delete(id);
    if (error) request.reject(new Error(error.message));
    else request.resolve(result);
  };
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, 12_000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression, returnByValue: true, awaitPromise: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  return { send, evaluate, close: () => socket.close() };
}

async function visit(connection, url, ready) {
  const { errorText } = await connection.send("Page.navigate", { url });
  if (errorText) throw new Error(errorText);
  const condition = `location.href === ${JSON.stringify(url)} && (${ready})`;
  for (let i = 0; i < 60; i++) {
    try {
      if (await connection.evaluate(condition)) return;
    } catch (error) {
      if (!error.message.includes("Cannot find context")) throw error;
    }
    await delay(500);
  }
  throw new Error(`Publisher export controls did not initialize at ${url}`);
}

async function main() {
  const [directory, chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"] = process.argv.slice(2);
  if (!directory) throw new Error("Usage: node scripts/capture-health-surveillance-exports.mjs <directory> [chrome]");
  const output = resolve(directory);
  await mkdir(output, { recursive: true });
  const profile = await mkdtemp(join(output, ".chrome-"));
  const browser = spawn(chrome, [
    "--headless", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    "--disable-extensions", "--disable-sync", "--metrics-recording-only",
    "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", "--user-data-dir=" + profile, "about:blank",
  ], { stdio: "ignore" });
  let launchError;
  browser.once("error", (error) => { launchError = error; });
  let connection;
  try {
    let port;
    for (let i = 0; i < 80 && !port; i++) {
      if (launchError) throw launchError;
      if (browser.exitCode !== null) throw new Error("Chrome exited before the export capture");
      try {
        port = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        await delay(250);
      }
    }
    if (!port) throw new Error("Chrome did not open its temporary debugging connection");
    const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
    connection = await connect(targets.find((target) => target.type === "page").webSocketDebuggerUrl);
    const controls = JSON.stringify(CONTROLS);
    for (const lang of Object.keys(WEEKLY)) {
      await visit(connection, WEEKLY[lang],
        `Object.values(${controls}).every(id => document.getElementById(id)?.href.startsWith("blob:"))`);
      const observation = await connection.evaluate(`(${weeklyCapture})(${controls}, ${encodeBlob})`);
      for (const [kind, item] of Object.entries(observation.exports)) {
        await writeFile(join(output, `export-${lang}-${kind}.csv`), Buffer.from(item.base64, "base64"));
        delete item.base64;
      }
      observation.observedAt = new Date().toISOString();
      await writeFile(join(output, `browser-${lang}.json`), JSON.stringify(observation, null, 2));
      await visit(connection, CHRONIC[lang],
        '!!document.querySelector("#summaryTable tbody tr") && typeof exportSTb === "function"');
      const chronic = await connection.evaluate(`(${chronicCapture})()`);
      chronic.observedAt = new Date().toISOString();
      await writeFile(join(output, `chronic-browser-${lang}.json`), JSON.stringify(chronic, null, 2));
      console.log(`Captured the ${lang} publisher export controls`);
    }
  } finally {
    connection?.close();
    if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
      const exited = once(browser, "exit");
      browser.kill();
      await Promise.race([exited, delay(3000)]);
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

await main();
