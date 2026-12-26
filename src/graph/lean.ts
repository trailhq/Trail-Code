/** Lean 4 commands are siblings in the syntax tree. Walk them in source order
 * so that sections, reopened namespaces and `open … in` have lexical scope. */
import type { Node, Range, Tree } from "web-tree-sitter";
import { contentHash } from "../util/id.js";
import { fileResidual, type ExtractResult, type RawEdge } from "./extract.js";
import type { Kind, NodeV1 } from "./types.js";

const KINDS: Record<string, Kind> = {
  def: "function", theorem: "function", lemma: "function", example: "function", abbrev: "type",
  structure: "struct", class: "class", inductive: "type", instance: "constant",
  axiom: "constant", opaque: "constant", constant: "constant",
};

interface Scope {
  namespace: string;
  opens: { name: string; only: string[] }[];
  variables: Set<string>;
}

function qualify(ns: string, name: string): string {
  if (name.startsWith("_root_.")) return name.slice(7);
  return ns ? `${ns}.${name}` : name;
}

/** Dots inside «escaped.identifiers» are part of the name. */
export function leanNameParts(name: string): string[] {
  return name.match(/«[^»]*»|[^.]+/g) ?? [];
}

/** Custom notation can make one syntax error swallow many subsequent commands.
 * In that case restart the grammar at top-level command boundaries. Tree-sitter
 * included ranges retain the original offsets, including after Unicode text. */
function recoveryRanges(root: Node, source: string): Range[] {
  if (!root.hasError) return [];
  // Inside a malformed module the grammar also returns bare identifiers and
  // binders at column zero. These don't count as a recognized command.
  const commands = new Set(["declaration", "namespace", "section", "public_section", "mutual",
    "end", "open", "import", "variable", "set_option"]);
  const starts = new Set(root.namedChildren.filter((n) => commands.has(n.type)).map((n) => n.startIndex));
  const protectedRows = new Set<number>();
  for (const n of root.descendantsOfType(["block_comment", "doc_comment", "module_doc_comment", "str_lit", "raw_string_literal", "interpolated_str", "quotation"])) {
    for (let row = n.startPosition.row + 1; row <= n.endPosition.row; row++) protectedRows.add(row);
  }
  const ranges: Range[] = [];
  let startIndex = 0, startPosition = { row: 0, column: 0 };
  let index = 0, continuation = false, missing = false;
  for (const [row, line] of source.split("\n").entries()) {
    if (!protectedRows.has(row) && !continuation && index > 0 &&
        /^(?:@\[|(?:private|protected|public|noncomputable|partial|unsafe|meta|def|lemma|theorem|axiom|opaque|abbrev|class|structure|inductive|instance|example|section|namespace|end|mutual|open|variable|set_option|import)(?:\s|$))/.test(line)) {
      if (!starts.has(index)) missing = true;
      const endPosition = { row, column: 0 };
      ranges.push({ startIndex, startPosition, endIndex: index, endPosition });
      startIndex = index;
      startPosition = endPosition;
    }
    continuation = /(?:\bin|^@\[.*\])\s*$/.test(line);
    index += line.length + 1;
  }
  if (!missing) return [];
  ranges.push({ startIndex, startPosition, endIndex: root.endIndex, endPosition: root.endPosition });
  return ranges;
}

export function extractLean(root: Node, file: NodeV1, source: string, reparse: (range: Range) => Tree | null): ExtractResult {
  const nodes: NodeV1[] = [file];
  const rawEdges: RawEdge[] = [];
  const ordinals = new Map<string, number>();
  const stack: Scope[] = [];
  let scope: Scope = { namespace: "", opens: [], variables: new Set() };

  function define(whole: Node, decl: Node, name: string, kind: Kind, parent?: NodeV1): NodeV1 {
    const anonymous = !name;
    const local = name || decl.type;
    const fqn = qualify(parent?.fqn ?? scope.namespace, local);
    const ordinal = (ordinals.get(fqn) ?? 0) + 1;
    ordinals.set(fqn, ordinal);
    const id = `${file.path}#${fqn}${ordinal === 1 ? "" : "~" + ordinal}`;
    // Cut at a direct child only. A binder or an attribute can itself contain :=.
    const body = decl.children.find((n, i) => ["body", "default"].includes(decl.fieldNameForChild(i) ?? "") ||
      (decl.isError && n.type === ":=") ||
      ["where", "where_struct", "match_alt", "ctor_alt"].includes(n.type));
    const signature = source.slice(whole.startIndex, body?.startIndex ?? whole.endIndex).trim().replace(/\s+/g, " ");
    const text = source.slice(whole.startIndex, whole.endIndex).trimEnd();
    const endLine = whole.isError ? whole.startPosition.row + text.split("\n").length : whole.endPosition.row + 1;
    const modifiers = whole.namedChildren.find((c) => c.type === "decl_modifiers");
    const node: NodeV1 = {
      id, name: leanNameParts(local).at(-1) ?? local, kind, path: file.path,
      ...(anonymous || kind === "module" ? {} : { fqn }),
      span: `L${whole.startPosition.row + 1}-L${endLine}`,
      signature, exported: !anonymous && parent?.exported !== false && !/\b(private|local)\b/.test(modifiers?.text ?? ""),
      origin: "generic", body_hash: contentHash(text),
      body_text: `${parent?.fqn ?? scope.namespace} ${text}`.trim().replace(/\s+/g, " ").slice(0, 5000),
      summary_state: "pending", summary: null, crux: null,
    };
    nodes.push(node);
    rawEdges.push({ source: parent?.id ?? file.path, targetId: id, file: file.path, relation: "contains" });
    return node;
  }

  function command(cmd: Node): void {
    // Error recovery can insert a zero-width `mutual` after a dangling `in`.
    // It must not consume a later namespace's closing `end`.
    if (cmd.isMissing) return;
    const name = cmd.childForFieldName("name")?.text;
    switch (cmd.type) {
      case "import":
        if (name) rawEdges.push({ source: file.path, file: file.path, relation: "imports", specifier: name });
        break;
      case "namespace":
        if (!name) break;
        define(cmd, cmd, name, "module");
        for (const segment of leanNameParts(name)) {
          stack.push(scope);
          scope = { ...scope, namespace: qualify(scope.namespace, segment) };
        }
        break;
      case "section":
      case "public_section":
      case "mutual":
        stack.push(scope);
        break;
      case "end":
        for (let i = 0; i < (name ? leanNameParts(name).length : 1); i++) scope = stack.pop() ?? scope;
        break;
      case "open":
      case "variable":
      case "set_option": {
        const saved = scope;
        if (cmd.type === "open") {
          const only = cmd.childrenForFieldName("only").map((n) => n.text);
          const opened = cmd.childrenForFieldName("namespace").map((n) => ({ name: n.text, only }));
          scope = { ...scope, opens: [...scope.opens, ...opened] };
        } else if (cmd.type === "variable") {
          const variables = new Set(scope.variables);
          for (const binder of cmd.namedChildren) {
            if (binder.type.endsWith("_binder")) {
              for (const n of binder.childrenForFieldName("name")) variables.add(n.text);
            }
          }
          scope = { ...scope, variables };
        }
        const body = cmd.childForFieldName("body");
        if (body) {
          command(body);
          scope = saved;
        }
        break;
      }
      case "declaration": {
        const decl = cmd.namedChildren.find((n) => Object.hasOwn(KINDS, n.type));
        if (!decl) break;
        const ident = decl.childForFieldName("name")?.text;
        if (!ident && decl.type !== "instance" && decl.type !== "example") break;
        const kind = decl.firstChild?.type === "class" ? "class" : KINDS[decl.type];
        const node = define(cmd, decl, ident ?? "", kind);
        references(decl, node, scope, rawEdges);
        if (decl.type === "structure" || decl.type === "inductive") {
          for (const member of decl.namedChildren) {
            if (!["field", "ctor", "ctor_alt"].includes(member.type)) continue;
            const field = member.childForFieldName("name")?.text;
            if (field && field !== "_") define(member, member, field, member.type === "field" ? "variable" : "constant", node);
          }
        }
        break;
      }
      case "ERROR": {
        // The grammar sometimes keeps the declaration keyword and name field
        // intact when a do block or proof uses syntax it cannot finish parsing.
        // ERROR nodes retain field names on children but cannot look them up by name.
        const children = cmd.children;
        const i = children.findIndex((c, j) => c.type === "identifier" && cmd.fieldNameForChild(j) === "name");
        const keyword = children[i - 1]?.type;
        if (children[i]?.text && keyword && Object.hasOwn(KINDS, keyword)) {
          const node = define(cmd, cmd, children[i].text, KINDS[keyword]);
          references(cmd, node, scope, rawEdges);
          break;
        }
        for (const child of cmd.namedChildren) command(child);
        break;
      }
    }
  }

  const ranges = recoveryRanges(root, source);
  function visit(module: Node): void {
    if (module.isError) command(module);
    else for (const cmd of module.namedChildren) command(cmd);
  }
  if (!ranges.length) visit(root);
  for (const range of ranges) {
    const tree = reparse(range);
    try {
      if (tree) visit(tree.rootNode);
    } finally {
      tree?.delete();
    }
  }
  file.body_text = fileResidual(source, nodes.slice(1));
  return { nodes, rawEdges };
}

/** Keep explicit identifiers in types, terms and proofs. A tactic's head (e.g.
 * `apply`) is syntax, but its argument can be a genuine theorem dependency.
 * Conservatively drop locally bound names even if used in another subterm. */
function references(decl: Node, node: NodeV1, scope: Scope, edges: RawEdge[]): void {
  const bound = new Set(scope.variables);
  const uses = new Map<string, "calls" | "references">();
  const cursor = decl.walk();
  const parents: string[] = [];
  let tacticStart = -1;
  try {
    do {
      const type = cursor.nodeType;
      const depth = cursor.currentDepth;
      const parent = parents[depth - 1];
      if (parent === "by" && cursor.nodeIsNamed) tacticStart = cursor.startIndex;
      if (type === "identifier") {
        const field = cursor.currentFieldName;
        const name = cursor.nodeText;
        if (parent === "binders" || field === "binder" || (field === "name" &&
            (parent.endsWith("_binder") || ["have", "let", "suffices", "obtain", "where_aux_def"].includes(parent)))) {
          bound.add(name);
        } else if (name && cursor.startIndex !== tacticStart && field !== "name" && field !== "field" &&
                   field !== "arg_name" && field !== "level" && field !== "pattern") {
          if (field === "fn") uses.set(name, "calls");
          else if (!uses.has(name)) uses.set(name, "references");
        }
      }
      parents[depth] = type;
      if (cursor.gotoFirstChild()) continue;
      while (!cursor.gotoNextSibling()) {
        if (!cursor.gotoParent()) break;
      }
    } while (cursor.currentDepth > 0);
  } finally {
    cursor.delete();
  }
  for (const [name, relation] of uses) {
    if (bound.has(name) || bound.has(name.split(".")[0])) continue;
    const opened = scope.opens.filter((o) => !o.only.length || o.only.includes(name)).map((o) => o.name);
    edges.push({ source: node.id, file: node.path, relation, name, ...(opened.length ? { leanOpen: opened } : {}) });
  }
}
