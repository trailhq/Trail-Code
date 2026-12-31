// The page of "Visit your room" for people with little or a lot to show: with
// no todos, no room or no sessions it says what would put something there, and
// a list longer than the map says what is left off. cafe/world.js lays the
// map out and cafe/hud.js words it; these run them in node, with a canvas that
// draws nothing.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const cafe = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "cafe");

class El {
  constructor() {
    Object.assign(this, { style: {}, children: [], width: 1, height: 1 });
  }
  append(...kids) {
    this.children.push(...kids);
  }
  replaceChildren(...kids) {
    this.children = kids;
  }
  get firstChild() {
    return this.children[0] ?? { remove: () => {} };
  }
  querySelector() {
    return (this.first ??= new El());
  }
  addEventListener() {}
  remove() {}
  getContext() {
    const image = (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
    return new Proxy({}, { get: (o, k) => (k === "getImageData" ? (x, y, w, h) => image(w, h) : k in o ? o[k] : () => ({ addColorStop() {} })), set: (o, k, v) => ((o[k] = v), true) });
  }
  // What a person reads in it.
  get said() {
    return [this.textContent, ...this.children.map((c) => (typeof c === "string" ? c : c.said))].filter(Boolean).join(" ");
  }
}

function page() {
  const ids = new Map();
  const byId = (id) => ids.get(id) ?? ids.set(id, new El()).get(id);
  const kept = new Map();
  const window = {};
  const context = vm.createContext({
    window,
    document: { createElement: () => new El(), getElementById: byId },
    sessionStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) },
    ImageData: class {
      constructor(w, h) {
        this.data = new Uint8ClampedArray(w * h * 4);
      }
    },
    setTimeout: () => 0,
  });
  for (const file of ["art.js", "world.js", "hud.js"]) vm.runInContext(fs.readFileSync(path.join(cafe, file), "utf8"), context);
  const show = (data, sel = { type: "capital" }) => {
    const w = window.World.build(data);
    window.Hud.update(data, w, sel);
    return { w, panel: `${byId("about").said} ${byId("rows").said}`, scores: byId("score").said };
  };
  return { show };
}
const realm = (more) => ({ inRoom: true, me: "Sam", room: "garden", allies: [], messages: [], todos: [], done: [], agents: [], ...more });
const todo = (n, more) => ({ key: `list:${n}`, num: String(n), title: `Todo ${n}`, status: "todo", with: [], sessions: [], subtasks: [], ...more });

test("with nothing yet, the page says what would put something on the map", () => {
  const { show } = page();
  const none = show(realm({ inRoom: false, me: null, room: null }));
  assert.match(none.panel, /^Your castle/);
  assert.match(none.panel, /no todos yet\. Ask Claude to add one/);
  assert.match(none.panel, /isn’t in a room/);
  assert.match(none.panel, /Nothing is waiting on you/);
  assert.match(show(realm()).panel, /^Sam’s castle.*Nobody else is in this room yet\. Invite someone/s);
  assert.match(show(realm(), { type: "camp" }).panel, /No Claude session is open/);
  assert.match(show(realm(), { type: "hall" }).panel, /Nothing finished yet/);
  const full = show(realm({ todos: [todo(1)], allies: [{ name: "Kim", state: "idle" }] })).panel;
  assert.doesNotMatch(full, /no todos yet|isn’t in a room|Nobody else/);
});

test("a list longer than the map gives what is going on a plot first, and says how many are left off", () => {
  const { show } = page();
  const many = Array.from({ length: 30 }, (_, i) => todo(i + 1, i === 29 ? { status: "doing" } : i === 28 ? { due: "2020-01-01" } : {}));
  const { w, panel } = show(realm({ todos: many }));
  const on = w.empires.map((e) => e.t.num);
  assert.ok(on.includes("30") && on.includes("29"), "the one being worked on and the late one");
  assert.equal(on.length + w.left, 30);
  assert.ok(w.left > 0);
  assert.ok(panel.includes(`The map holds ${on.length} of them; ${w.left} more are on your list.`), panel);
});

test("todos are told apart by their list, not their number, and one without a number goes by its words", () => {
  const { show } = page();
  const todos = [todo(1), todo(1, { key: "other:1", title: "Same number" }), todo(2, { num: undefined, title: "No number" })];
  const { w, scores } = show(realm({ todos }));
  assert.equal(w.empires.length, 3);
  assert.match(scores, /#1 Todo 1/);
  assert.match(scores, /#1 Same number/);
  assert.match(scores, /(^| )No number: no steps/);
  // Each keeps its place while the others come and go.
  const plotOf = (world) => world.empires.map((e) => [e.t.key, e.px, e.py]).find(([key]) => key === "other:1");
  assert.deepEqual(plotOf(show(realm({ todos: todos.slice(1) })).w), plotOf(w));
});
