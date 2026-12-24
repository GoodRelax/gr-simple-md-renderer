import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { inflateSync } from "node:zlib";

const START_MS = 20_000;
const COMMAND_MS = 30_000; // Why: The print of 30 diagrams takes about 6 s, and one command at this limit after the longest start still ends before the test does (90 s).
const LOOK_EVERY_MS = 250;
const A4_CM = { width: 21, height: 29.7 };

const pause = (ms) => new Promise((go) => setTimeout(go, ms));

/** Summary: The function shall return a port of this computer that nothing uses now. */
const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** Summary: The function shall settle as the promise does, or fail when that takes longer than the limit. */
async function within(limitMs, what, promise) {
  let timer;
  const timeOver = new Promise((_, refuse) => {
    timer = setTimeout(() => refuse(new Error(`${what} took longer than ${limitMs} ms`)), limitMs);
  });
  try {
    return await Promise.race([promise, timeOver]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Summary: The function shall return the open connection, as soon as the browser that starts takes one.
 * @param isGivenUp - tells whether nobody waits for the connection any more
 */
async function connected(url, isGivenUp) {
  while (!isGivenUp()) {
    const socket = await new Promise((settle) => {
      const next = new WebSocket(url);
      next.onopen = () => settle(next);
      next.onerror = () => settle(null);
    });
    if (socket) return socket;
    await pause(LOOK_EVERY_MS);
  }
  throw new Error("Nobody waits for this Firefox any more");
}

/**
 * Summary: The function shall return the function that sends a WebDriver BiDi command and answers with its result.
 * Summary: When the connection ends, or an answer takes too long, the command shall fail.
 * Why: A command without an end would keep the caller from stopping its Firefox, which then stays after the test.
 */
function commandsOf(socket) {
  let lastId = 0;
  const waiting = new Map();
  let refuseAll;
  const ended = new Promise((_, refuse) => (refuseAll = refuse));
  ended.catch(() => {}); // Why: The connection also ends when no command waits.
  socket.onclose = () => refuseAll(new Error("The connection to Firefox ended"));
  socket.onerror = () => refuseAll(new Error("The connection to Firefox failed"));
  socket.onmessage = ({ data }) => {
    const answer = JSON.parse(data);
    waiting.get(answer.id)?.(answer);
    waiting.delete(answer.id);
  };
  return async (method, params) => {
    const id = ++lastId;
    const answered = new Promise((settle) => waiting.set(id, settle));
    socket.send(JSON.stringify({ id, method, params }));
    const answer = await within(COMMAND_MS, method, Promise.race([answered, ended]));
    if (answer.type === "error") throw new Error(`${method}: ${answer.message}`);
    return answer.result;
  };
}

/**
 * Summary: The function shall open the address in a Firefox of its own, run prepare in the page, and return the PDF that this Firefox prints of it.
 * Why: Playwright prints with Chromium only, and window.print() writes no file in a Firefox without a window; the print of WebDriver BiDi lays out the paper as the browser's own does, with beforeprint and afterprint.
 * @param folder - an empty folder for the profile
 * @param prepare - runs in the page, with arg, and may return a promise
 */
export async function printInFirefox({ executablePath, folder, url, prepare, arg }) {
  const profile = join(folder, "profile");
  mkdirSync(profile, { recursive: true });
  const port = await freePort();
  const firefox = spawn(executablePath, ["--headless", "--remote-debugging-port", String(port), "--profile", profile, "--no-remote", "about:blank"], { stdio: "ignore" });
  const notStarted = new Promise((_, refuse) => firefox.once("error", refuse));
  const exited = new Promise((settle) => firefox.once("exit", settle));
  let isOver = false;
  try {
    const connection = connected(`ws://127.0.0.1:${port}/session`, () => isOver);
    const socket = await within(START_MS, "The start of Firefox", Promise.race([connection, notStarted]));
    const send = commandsOf(socket);
    await send("session.new", { capabilities: {} });
    const { contexts } = await send("browsingContext.getTree", { maxDepth: 0 });
    const { context } = contexts[0];
    await send("browsingContext.navigate", { context, url, wait: "complete" });
    const prepared = await send("script.evaluate", { expression: `(${prepare})(${JSON.stringify(arg)})`, target: { context }, awaitPromise: true });
    if (prepared.type !== "success") throw new Error(prepared.exceptionDetails.text);
    const { data } = await send("browsingContext.print", { context, page: A4_CM });
    socket.close();
    return Buffer.from(data, "base64");
  } finally {
    isOver = true;
    if (firefox.kill()) await within(START_MS, "The end of Firefox", exited);
  }
}

/** Summary: The function shall return which of the letters the fonts of a PDF hold; a font holds the letters that are printed with it. */
export function lettersIn(pdf, letters) {
  const text = pdf.toString("latin1");
  const parts = [...text.matchAll(/stream\r?\n/g)].map(({ index, 0: mark }) => {
    try {
      return inflateSync(pdf.subarray(index + mark.length, text.indexOf("endstream", index))).toString("latin1");
    } catch {
      return ""; // Why: A picture can be stored in another way.
    }
  });
  const maps = parts.filter((part) => part.includes("beginbf")).join().toLowerCase();
  return letters.filter((letter) => maps.includes(`<${letter.codePointAt(0).toString(16).padStart(4, "0")}>`));
}
