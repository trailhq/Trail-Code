// A pressed control keeps the focus, and the desktop app finds the focused
// control again by its key after every redraw: it stays lit as if selected,
// and a poll scrolls the window back to it. So a control whose press leaves
// it drawn is drawn under a new key after each press (room.tsx has the long
// story). Shared by both panes, so one press counts once.
const presses = new Map<string, number>()

export function pressedKey(key: string): string {
  const n = presses.get(key) ?? 0
  return n === 0 ? key : `${key}~${n}`
}

// A press: counted before it runs, so the drawing it causes has the new key.
export function pressing<A extends unknown[], T>(key: string, run: (...pressed: A) => T): (...pressed: A) => T {
  return (...pressed) => {
    presses.set(key, (presses.get(key) ?? 0) + 1)
    return run(...pressed)
  }
}

// A reload starts every count over, as the module's own variables do.
export function clearPresses(): void {
  presses.clear()
}
