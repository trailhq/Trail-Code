import type { RawEdge } from "./extract.js";
import { leanNameParts } from "./lean.js";
import type { EdgeV1, NodeV1 } from "./types.js";

type Add = (source: string, target: string, relation: EdgeV1["relation"], confidence: EdgeV1["confidence"]) => void;

/** A module path and a declaration namespace are independent in Lean.
 * First resolve module imports, then restrict name lookup to reachable files.
 * Recompute both from the complete graph even when extraction was cached. */
export function resolveLeanEdges(nodes: NodeV1[], edges: RawEdge[], add: Add): void {
  const files = new Map<string, string[]>();
  const names = new Map<string, NodeV1[]>();
  const imports = new Map<string, string[]>();
  for (const n of nodes) {
    if (n.kind === "file") {
      // The Lake source root may be several directories below the repository root.
      const parts = n.path.replace(/\.lean$/i, "").split("/");
      for (let i = 0; i < parts.length; i++) {
        const key = parts.slice(i).join("/");
        const paths = files.get(key) ?? [];
        paths.push(n.path);
        files.set(key, paths);
      }
    } else if (n.fqn && n.kind !== "module") {
      const defs = names.get(n.fqn) ?? [];
      defs.push(n);
      names.set(n.fqn, defs);
    }
  }
  for (const e of edges) {
    if (e.relation !== "imports" || !e.specifier) continue;
    const path = leanNameParts(e.specifier).map((p) => p.replace(/^«|»$/g, "")).join("/");
    let matches = files.get(path) ?? [];
    if (matches.length > 1) {
      // Two packages may have the same module. Prefer a shared source root
      // only when it uniquely identifies one candidate.
      matches = matches.filter((p) => e.file.startsWith(p.slice(0, -(path + ".lean").length)));
    }
    if (matches.length !== 1) {
      add(e.file, e.specifier, "imports", "extracted");
      continue;
    }
    add(e.file, matches[0], "imports", "extracted");
    const direct = imports.get(e.file) ?? [];
    direct.push(matches[0]);
    imports.set(e.file, direct);
  }

  // Raw edges arrive grouped by file. Retain a single transitive closure so
  // importing a large library from many files doesn't require quadratic space.
  let currentFile: string | undefined;
  const visible = new Set<string>();
  function candidates(file: string, fqn: string): NodeV1[] {
    const defs = names.get(fqn);
    if (!defs) return [];
    if (currentFile !== file) {
      currentFile = file;
      visible.clear();
      visible.add(file);
      for (const path of visible) for (const dep of imports.get(path) ?? []) visible.add(dep);
    }
    return defs.filter((d) => d.path === file || (d.exported && visible.has(d.path)));
  }

  let source: string | undefined;
  let prefixes: string[] = [];
  for (const e of edges) {
    if (!e.name || (e.relation !== "calls" && e.relation !== "references")) continue;
    if (source !== e.source) {
      source = e.source;
      const parts = leanNameParts(source.slice(e.file.length + 1));
      prefixes = [""];
      for (let i = 1; i < parts.length; i++) prefixes.unshift(parts.slice(0, i).join(".") + ".");
    }
    const name = e.name;
    let hits: NodeV1[] = [];
    if (name.startsWith("_root_.")) {
      hits = candidates(e.file, name.slice(7));
    } else {
      for (const prefix of prefixes) {
        hits = candidates(e.file, prefix + name);
        if (hits.length) break;
      }
      if (!hits.length && e.leanOpen) {
        for (const ns of new Set(e.leanOpen)) hits.push(...candidates(e.file, ns + "." + name));
      }
    }
    if (hits.length !== 1 || hits[0].id === e.source) continue;
    const target = hits[0];
    const relation = target.kind === "function" ? e.relation : "references";
    add(e.source, target.id, relation, "inferred");
  }
}
