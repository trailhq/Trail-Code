// Waking an idle session by running its agent's wake command, for an agent
// the server wakes itself (see wake.mjs for what to wake).

import { spawn } from "node:child_process";
import { dropSession, nextWake, wakeCommand } from "./wake.mjs";
import { answersSomeone, namedOnly } from "./people.mjs";
import { experimentalWakeDeclared } from "./agent.mjs";
import { settings } from "./store.mjs";
import { log, home, PLUGIN_ROOT, FEATURES, AGENT, store } from "./context.mjs";

// For an agent that declares it is woken by the server (server-wake, with
// COFFEEHOUSE_WAKE_COMMAND): look at the store every few seconds, and when a
// message for this person arrives while their session is idle, run the
// agent's wake command. Claude Code wakes itself and declares no command.
// An experimental wake is armed even when this server didn't get the
// person's switch (Grok doesn't pass it): it wakes only sessions its own
// agent's hooks recorded (AGENT), and those hooks record one only when the
// switch is on. Another agent's sessions in the folder are never its to wake.
const WAKE_COMMAND = (FEATURES.wake && FEATURES.serverWake) || experimentalWakeDeclared() ? process.env.COFFEEHOUSE_WAKE_COMMAND : null;
const WAKE_POLL_MS = Number(process.env.COFFEEHOUSE_WAKE_POLL_MS) || 3000;
export function watchForWake() {
  if (WAKE_COMMAND) {
    let seen = {};
    setInterval(() => {
      // A new folder starts a new baseline: what waits there never wakes.
      // Only the room this folder is in wakes a session; the others it follows
      // are counted on the line above the prompt.
      const here = store.room() ? store.current() : store;
      if (seen.dir !== here.dir) seen = { dir: here.dir };
      try {
        if (store.room()) {
          const mine = settings(home);
          wake(nextWake({ store: here, seen, autoAnswer: answersSomeone(mine, here), agent: AGENT, people: namedOnly(mine, here) }));
        }
      } catch (err) {
        log(`coffeehouse: wake check failed: ${err.message}`);
      }
    }, WAKE_POLL_MS).unref();
  }
}

// How many times to run the wake command before giving up: Codex's control
// socket can refuse a connection now and then ("Handshake not finished").
// Each run is stopped if it hasn't finished in WAKE_TIMEOUT_MS.
const WAKE_TRIES = 3;
const WAKE_TIMEOUT_MS = Number(process.env.COFFEEHOUSE_WAKE_TIMEOUT_MS) || 30000;

export function wake(next, attempt = 1) {
  if (!next) return;
  // A wake that didn't happen leaves no turn held for it. Its session is
  // forgotten too, as one that closed without saying so: the next message
  // goes to another session, and this one comes back when its hooks next run.
  const woke = store;
  const failed = (why, { reached = false } = {}) => {
    log(`coffeehouse: couldn't wake the session for #${next.seq}: ${why}`);
    woke.updateHookState((h) => ({ ...(!reached && dropSession(h, next.session)), ...(h.pendingWake?.seq === next.seq && { pendingWake: null }) }));
  };
  const argv = wakeCommand(WAKE_COMMAND, { ...next, plugin: PLUGIN_ROOT });
  // A command that can't be run says nothing about the session.
  if (!argv) return failed("COFFEEHOUSE_WAKE_COMMAND must name {session} and {prompt}", { reached: true });
  const child = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  let settled = false;
  const retry = (why) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (attempt >= WAKE_TRIES) return failed(why);
    log(`coffeehouse: waking the session for #${next.seq} failed (${why}); trying again`);
    setTimeout(() => wake(next, attempt + 1), WAKE_POLL_MS).unref();
  };
  const timer = setTimeout(() => {
    child.kill("SIGKILL");
    retry(`the wake command didn't finish in ${WAKE_TIMEOUT_MS} ms`);
  }, WAKE_TIMEOUT_MS);
  timer.unref();
  const detail = () => (stderr.trim() ? `: ${stderr.trim().slice(0, 200)}` : "");
  child.on("error", (err) => retry(err.message));
  child.on("exit", (code, signal) => {
    if (code === 0) {
      settled = true;
      clearTimeout(timer);
      return;
    }
    retry(signal ? `the wake command was stopped by ${signal}${detail()}` : `the wake command exited with ${code}${detail()}`);
  });
}
