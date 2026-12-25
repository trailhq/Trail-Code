/**
 * Dynamic dispatch as call edges.
 *
 * A call on a receiver typed as an interface or a base class links to that type's own
 * method, which says nothing about the code that runs. A method on a supertype gets one
 * `calls` edge to each method a subtype declares with the same name, so a walk that reaches
 * the interface method (`callers`, `blast`, `ask`) continues into the implementations.
 *
 * Edges are `inferred`, the lowest confidence there is: the call may run any of them.
 * They are derived from the already-resolved `extends`, `implements` and `contains` edges, so
 * a supertype whose name is ambiguous in the repo (and so stayed a bare name) has no children
 * here, and nothing is guessed.
 */
import type { EdgeV1, NodeV1 } from "./types.js";

/** How many levels of subtypes (and of supertypes, in the typed-member walk) are followed. */
export const MAX_HIERARCHY_DEPTH = 3;

/** Languages whose `extends` and `implements` mean overriding. Go embeds rather than overrides
 * and has no `implements`, PHP spells trait use as `implements`, and C# has no typed calls. */
export const OVERRIDING = /\.(java|kts?|[cm]?tsx?|[cm]?jsx?|pyi?)$/;

/** Methods that never dispatch on the receiver's runtime type. */
const CONSTRUCTORS: ReadonlySet<string> = new Set(["constructor", "__init__", "__new__"]);
const NON_VIRTUAL_MODIFIERS: ReadonlySet<string> = new Set(["static", "private"]);

function dispatches(method: NodeV1): boolean {
  if (CONSTRUCTORS.has(method.name)) return false;
  // Everything before the parameter list is modifiers, type parameters, return type and name.
  const signature = method.signature ?? "";
  const header = signature.slice(0, Math.max(0, signature.indexOf("(")));
  return !header.split(/\s+/).some((word) => NON_VIRTUAL_MODIFIERS.has(word));
}

/** Methods of one name and arity, or none when that pair is not unique (overloads that differ
 * only by parameter type, which are not read). */
function byNameAndArity(methods: NodeV1[]): Map<string, NodeV1 | null> {
  const out = new Map<string, NodeV1 | null>();
  for (const m of methods) {
    const key = `${m.name}/${m.arity ?? ""}`;
    out.set(key, out.has(key) ? null : m);
  }
  return out;
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const arr = map.get(key);
  if (arr) arr.push(value);
  else map.set(key, [value]);
}

export function dispatchEdges(byId: Map<string, NodeV1>, edges: EdgeV1[]): EdgeV1[] {
  const methodsOf = new Map<string, NodeV1[]>();
  const subtypes = new Map<string, string[]>();
  for (const e of edges) {
    const target = byId.get(e.target);
    if (!target || !OVERRIDING.test(target.path)) continue;
    if (e.relation === "contains" && target.kind === "method" && dispatches(target)) {
      push(methodsOf, e.source, target);
    } else if (e.relation === "extends" || e.relation === "implements") {
      push(subtypes, e.target, e.source);
    }
  }

  const out: EdgeV1[] = [];
  for (const [type, methods] of methodsOf) {
    if (!subtypes.has(type)) continue;
    const declared = byNameAndArity(methods);
    const seen = new Set<string>([type]);
    let level = [type];
    for (let depth = 0; depth < MAX_HIERARCHY_DEPTH && level.length; depth++) {
      const next: string[] = [];
      for (const parent of level) {
        for (const child of subtypes.get(parent) ?? []) {
          if (seen.has(child)) continue;
          seen.add(child);
          next.push(child);
          const overrides = byNameAndArity(methodsOf.get(child) ?? []);
          for (const [key, method] of declared) {
            const override = overrides.get(key);
            if (method && override) out.push({ source: method.id, target: override.id, relation: "calls", confidence: "inferred" });
          }
        }
      }
      level = next;
    }
  }
  return out;
}
