import type { Folder } from "./types";

/** Folder names from the root down to `folderId`. */
export function folderPath(folderId: string | null, folders: Record<string, Folder>): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (let id = folderId; id && folders[id] && !seen.has(id); id = folders[id].parentId) {
    seen.add(id);
    names.unshift(folders[id].name);
  }
  return names;
}

/** The top-level folder that contains `folderId`, used to colour the graph by folder. */
export function rootFolderOf(folderId: string | null, folders: Record<string, Folder>): string | null {
  let id = folderId;
  const seen = new Set<string>();
  while (id && folders[id]?.parentId && !seen.has(id)) {
    seen.add(id);
    id = folders[id].parentId;
  }
  return id && folders[id] ? id : null;
}

/** `folderId` and every folder inside it. */
export function folderWithDescendants(folderId: string, folders: Record<string, Folder>): Set<string> {
  const ids = new Set([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of Object.values(folders)) {
      if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) {
        ids.add(f.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** Folders to expand so that the contents of `folderId` are visible. */
export function ancestorsOf(folderId: string | null, folders: Record<string, Folder>): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (let id = folderId; id && folders[id] && !seen.has(id); id = folders[id].parentId) {
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** A v4 UUID. crypto.randomUUID only exists on HTTPS and localhost, so build one from random bytes. */
export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
