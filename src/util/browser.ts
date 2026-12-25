import { spawn } from "node:child_process";

/** Open `url` in the default browser. Best-effort: the printed URL is the fallback. */
export function openBrowser(url: string): void {
  if (process.env.GRAFT_NO_BROWSER) return;
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  try {
    const child = spawn(opener, [url], { stdio: "ignore", detached: true, shell: process.platform === "win32" });
    // OS launch failures (e.g. missing xdg-open) arrive asynchronously as 'error'.
    child.once("error", () => {});
    child.unref();
  } catch {
    /* the printed URL is the fallback */
  }
}
