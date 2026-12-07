// Where a new attachment goes, from the vault's settings: the rule of the folder nearest the note, or the vault's own.
import type { Attachment, AttachmentPlace, Folder, VaultSettings } from "./types";

/** A folder to put the file in: inside parentId (null: the root), down the folders named in path, made if missing. */
export interface Place {
  parentId: string | null;
  path: string[];
}

export function placeFor(noteFolderId: string | null, settings: VaultSettings, folders: Record<string, Folder>): Place {
  const rules = new Map((settings.attachments.rules ?? []).map((r) => [r.folderId, r]));
  let rule: AttachmentPlace = settings.attachments;
  for (let id = noteFolderId; id && folders[id]; id = folders[id].parentId) {
    const r = rules.get(id);
    if (r) {
      rule = r;
      break;
    }
  }
  const split = (p: string | undefined) =>
    (p ?? "")
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean);
  switch (rule.where) {
    case "root":
      return { parentId: null, path: [] };
    case "same":
      return { parentId: noteFolderId, path: [] };
    case "subfolder":
      return { parentId: noteFolderId, path: split(rule.subfolder) };
    case "folder":
      return { parentId: null, path: split(rule.folder) };
  }
}

const IMAGE = /^image\//;
export const isImage = (a: Pick<Attachment, "mime">) => IMAGE.test(a.mime);

/** File extensions attachments have, to tell ![[photo.png]] from a note's title. */
export const ATTACHMENT_EXT = /\.(png|jpe?g|gif|webp|pdf)$/i;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
