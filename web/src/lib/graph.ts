import type { Attachment, Folder, Note } from "./types";
import { folderPath, rootFolderOf } from "./folders";
import type { LinkIndex } from "./links";

export type NodeKind = "note" | "unresolved" | "tag" | "folder" | "root" | "attachment" | "planner";

export interface GraphNode {
  id: string;
  label: string;
  kind: NodeKind;
  /** Top-level folder, for colouring by folder. */
  group: string | null;
  degree: number;
  /** In the hierarchy: a folder whose contents are hidden, and how many items it holds. */
  collapsed?: number;
  /** A page, a card or an event: the target of the links to it, which opens it. */
  target?: string;
}

/** "mention": a note links to another, or to a tag; "folder": a folder holds a note or another folder. */
export type LinkKind = "mention" | "folder";

export interface GraphLink {
  source: string;
  target: string;
  kind: LinkKind;
}

export interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
}

export interface GraphOptions {
  showUnresolved: boolean;
  showOrphans: boolean;
  showTags: boolean;
  /** The vault's attachments: links to them are never "notes that don't exist yet", and show when showAttachments. */
  attachments?: Attachment[];
  showAttachments?: boolean;
  /** The names of the boards and calendars in the tree, in lower case: links to them are not to missing notes. */
  pages?: { has(name: string): boolean };
  /** Where a link that is not to a note or an attachment leads: a page of the tree, a card, an event. Each is a node. */
  destination?: (target: string) => { id: string; label: string } | null;
  /** Keep only nodes whose label contains this text. */
  search?: string;
  /** Keep only the neighbourhood of this note (the local graph). */
  focusId?: string | null;
  depth?: number;
}

export const unresolvedId = (key: string) => `unresolved:${key}`;
export const attachmentId = (id: string) => `file:${id}`;
export const tagId = (key: string) => `tag:${key}`;

export function buildGraphData(notes: Note[], folders: Record<string, Folder>, index: LinkIndex, opts: GraphOptions): GraphData {
  const nodes = new Map<string, GraphNode>();
  const links: GraphLink[] = [];
  const seen = new Set<string>();
  const addLink = (a: string, b: string) => {
    if (a === b) return;
    const key = a < b ? `${a}\n${b}` : `${b}\n${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ source: a, target: b, kind: "mention" });
  };

  const files = new Map((opts.attachments ?? []).map((a) => [a.name.toLowerCase(), a]));
  for (const n of notes) nodes.set(n.id, { id: n.id, label: n.title, kind: "note", group: rootFolderOf(n.folderId, folders), degree: 0 });
  for (const n of notes) {
    for (const target of index.outgoing.get(n.id) ?? []) addLink(n.id, target);
    for (const [key, title] of index.unresolved.get(n.id) ?? []) {
      const file = files.get(title.toLowerCase());
      if (file) {
        if (!opts.showAttachments) continue;
        const id = attachmentId(file.id);
        if (!nodes.has(id)) nodes.set(id, { id, label: file.name, kind: "attachment", group: rootFolderOf(file.folderId, folders), degree: 0 });
        addLink(n.id, id);
        continue;
      }
      const dest = opts.destination?.(title);
      if (dest) {
        if (!nodes.has(dest.id)) nodes.set(dest.id, { id: dest.id, label: dest.label, kind: "planner", group: null, degree: 0, target: title });
        addLink(n.id, dest.id);
        continue;
      }
      if (opts.showUnresolved && !opts.pages?.has(title.toLowerCase())) {
        const id = unresolvedId(key);
        if (!nodes.has(id)) nodes.set(id, { id, label: title, kind: "unresolved", group: null, degree: 0 });
        addLink(n.id, id);
      }
    }
    if (opts.showTags) {
      for (const [key, tag] of index.tags.get(n.id) ?? []) {
        const id = tagId(key);
        if (!nodes.has(id)) nodes.set(id, { id, label: `#${tag}`, kind: "tag", group: null, degree: 0 });
        addLink(n.id, id);
      }
    }
  }

  let keep: Set<string> | null = null;
  if (opts.focusId && nodes.has(opts.focusId)) {
    const adjacent = new Map<string, string[]>();
    for (const l of links) {
      (adjacent.get(l.source) ?? adjacent.set(l.source, []).get(l.source)!).push(l.target);
      (adjacent.get(l.target) ?? adjacent.set(l.target, []).get(l.target)!).push(l.source);
    }
    keep = new Set([opts.focusId]);
    let frontier = [opts.focusId];
    for (let d = 0; d < (opts.depth ?? 1); d++) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const other of adjacent.get(id) ?? []) {
          if (!keep.has(other)) {
            keep.add(other);
            next.push(other);
          }
        }
      }
      frontier = next;
    }
  } else if (opts.search?.trim()) {
    const q = opts.search.trim().toLowerCase();
    keep = new Set([...nodes.values()].filter((n) => n.label.toLowerCase().includes(q)).map((n) => n.id));
  }

  const kept = keep;
  const finalLinks = kept ? links.filter((l) => kept.has(l.source) && kept.has(l.target)) : links;
  const degree = new Map<string, number>();
  for (const l of finalLinks) {
    degree.set(l.source, (degree.get(l.source) ?? 0) + 1);
    degree.set(l.target, (degree.get(l.target) ?? 0) + 1);
  }
  const finalNodes = [...nodes.values()]
    .filter((n) => !kept || kept.has(n.id))
    .map((n) => ({ ...n, degree: degree.get(n.id) ?? 0 }))
    .filter((n) => opts.showOrphans || n.degree > 0 || n.id === opts.focusId);
  return { nodes: finalNodes, links: finalLinks };
}

export const ROOT_ID = "root";

export interface HierarchyOptions {
  /** Keep the matches and the folders that lead to them. */
  search?: string;
  /** Folders whose contents are hidden. */
  collapsed?: ReadonlySet<string>;
  /** The root's label: the vault's name. */
  root?: string;
}

/**
 * The hierarchy: the vault at the root, then folders and notes, each linked to the folder that holds it. Folders
 * come before notes, each sorted by name, as in the sidebar. A search keeps the matches and the folders that lead to
 * them; a collapsed folder hides what it holds and says how many items that is.
 */
export function buildHierarchy(notes: Note[], folders: Record<string, Folder>, opts: HierarchyOptions = {}): GraphData {
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const childFolders = new Map<string | null, Folder[]>();
  const childNotes = new Map<string | null, Note[]>();
  for (const f of Object.values(folders)) {
    const parent = f.parentId && folders[f.parentId] ? f.parentId : null;
    childFolders.set(parent, [...(childFolders.get(parent) ?? []), f]);
  }
  for (const n of notes) {
    const parent = n.folderId && folders[n.folderId] ? n.folderId : null;
    childNotes.set(parent, [...(childNotes.get(parent) ?? []), n]);
  }

  const q = opts.search?.trim().toLowerCase() ?? "";
  const matches = (label: string) => !q || label.toLowerCase().includes(q);
  // Whether a folder holds a match anywhere below it
  const holdsMatch = new Map<string, boolean>();
  const scan = (id: string): boolean => {
    const hit =
      (childNotes.get(id) ?? []).some((n) => matches(n.title)) || (childFolders.get(id) ?? []).some((f) => matches(f.name) || scan(f.id));
    holdsMatch.set(id, hit);
    return hit;
  };
  for (const f of Object.values(folders)) if (!holdsMatch.has(f.id)) scan(f.id);
  const countItems = (id: string): number =>
    (childNotes.get(id)?.length ?? 0) + (childFolders.get(id) ?? []).reduce((sum, f) => sum + 1 + countItems(f.id), 0);

  const nodes: GraphNode[] = [{ id: ROOT_ID, label: opts.root || "Vault", kind: "root", group: null, degree: 0 }];
  const links: GraphLink[] = [];
  const visit = (parent: string | null, parentNodeId: string, group: string | null) => {
    const subfolders = [...(childFolders.get(parent) ?? [])].sort((a, b) => collator.compare(a.name, b.name));
    for (const f of subfolders) {
      if (q && !matches(f.name) && !holdsMatch.get(f.id)) continue;
      const node: GraphNode = { id: f.id, label: f.name, kind: "folder", group: group ?? f.id, degree: 0 };
      nodes.push(node);
      links.push({ source: parentNodeId, target: f.id, kind: "folder" });
      if (!q && opts.collapsed?.has(f.id)) node.collapsed = countItems(f.id);
      else visit(f.id, f.id, group ?? f.id);
    }
    const leaves = [...(childNotes.get(parent) ?? [])].sort((a, b) => collator.compare(a.title, b.title));
    for (const n of leaves) {
      if (!matches(n.title)) continue;
      nodes.push({ id: n.id, label: n.title, kind: "note", group, degree: 0 });
      links.push({ source: parentNodeId, target: n.id, kind: "folder" });
    }
  };
  visit(null, ROOT_ID, null);
  return withDegrees({ nodes, links });
}

/**
 * Both graphs in one: the hierarchy, plus the mentions between what it shows. A note hidden in a collapsed folder
 * hands its links to that folder, so folding a folder still shows what it is connected to.
 */
export function buildCombined(notes: Note[], folders: Record<string, Folder>, index: LinkIndex, opts: GraphOptions & HierarchyOptions): GraphData {
  const tree = buildHierarchy(notes, folders, opts);
  const shown = new Set(tree.nodes.map((n) => n.id));
  const folded = new Set(tree.nodes.filter((n) => n.collapsed !== undefined).map((n) => n.id));
  // Where each note is drawn: itself, the collapsed folder that hides it, or nowhere when the search left it out
  const drawnAs = (note: Note): string | null => {
    if (shown.has(note.id)) return note.id;
    for (let id = note.folderId; id && folders[id]; id = folders[id].parentId) if (folded.has(id)) return id;
    return null;
  };
  const byId = new Map(notes.map((n) => [n.id, n]));
  const nodes = [...tree.nodes];
  const links = [...tree.links];
  const seen = new Set<string>();
  const addLink = (a: string | null, b: string | null) => {
    if (!a || !b || a === b) return;
    const key = a < b ? `${a}\n${b}` : `${b}\n${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ source: a, target: b, kind: "mention" });
  };
  const q = opts.search?.trim().toLowerCase() ?? "";
  const addExtra = (from: string | null, id: string, label: string, kind: "unresolved" | "tag" | "planner", target?: string) => {
    if (!from || (q && !label.toLowerCase().includes(q))) return;
    if (!shown.has(id)) {
      shown.add(id);
      nodes.push({ id, label, kind, group: null, degree: 0, ...(target ? { target } : {}) });
    }
    addLink(from, id);
  };

  for (const n of notes) {
    const from = drawnAs(n);
    for (const target of index.outgoing.get(n.id) ?? []) {
      const other = byId.get(target);
      if (other) addLink(from, drawnAs(other));
    }
    for (const [key, title] of index.unresolved.get(n.id) ?? []) {
      const dest = opts.destination?.(title);
      if (dest) addExtra(from, dest.id, dest.label, "planner", title);
      else if (opts.showUnresolved && !opts.pages?.has(title.toLowerCase())) addExtra(from, unresolvedId(key), title, "unresolved");
    }
    if (opts.showTags) for (const [key, tag] of index.tags.get(n.id) ?? []) addExtra(from, tagId(key), `#${tag}`, "tag");
  }
  return withDegrees({ nodes, links });
}

function withDegrees({ nodes, links }: GraphData): GraphData {
  const degree = new Map<string, number>();
  for (const l of links) {
    degree.set(l.source, (degree.get(l.source) ?? 0) + 1);
    degree.set(l.target, (degree.get(l.target) ?? 0) + 1);
  }
  return { nodes: nodes.map((n) => ({ ...n, degree: degree.get(n.id) ?? 0 })), links };
}

/** A group of the vault's graph: a search ("folder:Projects" for what is in a folder, or words of a title) and its
 * colour. */
export interface GraphGroup {
  query: string;
  color: string;
}

/**
 * The colour each note and folder of the graph takes from the first group it matches: "folder:Path/Inside" matches
 * what is in that folder or the folders inside it, other words a note's title. Case is ignored.
 */
export function groupColors(nodes: GraphNode[], notes: Record<string, Note>, folders: Record<string, Folder>, groups: GraphGroup[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!groups.length) return out;
  const path = (folderId: string | null) => folderPath(folderId, folders).join("/").toLowerCase();
  for (const node of nodes) {
    const note = node.kind === "note" ? notes[node.id] : undefined;
    const where = note ? path(note.folderId) : node.kind === "folder" && folders[node.id] ? path(node.id) : null;
    if (where === null) continue;
    const group = groups.find((g) => {
      const q = g.query.trim().toLowerCase();
      if (q.startsWith("folder:")) {
        const f = q.slice(7).trim().replace(/^\/+|\/+$/g, "");
        return !!f && (where === f || where.startsWith(`${f}/`));
      }
      return !!note && !!q && note.title.toLowerCase().includes(q);
    });
    if (group) out.set(node.id, group.color);
  }
  return out;
}
