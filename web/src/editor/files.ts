// Attachments in the editor: dropping or pasting images and PDFs uploads them and writes ![[name]] where they went;
// "/file" picks one from the computer.
import type { EditorView } from "@codemirror/view";
import { ATTACHMENT_EXT } from "../lib/attachments";
import { useVault } from "../stores/vault";

/** Uploads files for the open note and writes an embed of each at pos (or where the cursor is by then). */
export async function attachFiles(view: EditorView, files: File[], pos?: number) {
  const s = useVault.getState();
  const noteId = s.activeNoteId;
  const uploaded = await s.uploadFiles(files, noteId);
  if (!uploaded.length || useVault.getState().activeNoteId !== noteId) return;
  const at = Math.min(pos ?? view.state.selection.main.head, view.state.doc.length);
  const line = view.state.doc.lineAt(at);
  const before = at > line.from ? "\n" : "";
  const text = before + uploaded.map((a) => `![[${a.name}]]`).join("\n") + "\n";
  view.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, userEvent: "input.paste" });
  view.focus();
}

/** Asks the computer for files, then attaches them where the cursor is. */
export function pickFiles(view: EditorView) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = "image/png,image/jpeg,image/gif,image/webp,application/pdf";
  input.addEventListener("change", () => {
    if (input.files?.length) void attachFiles(view, [...input.files]);
  });
  input.click();
}

/** Whether a dropped or pasted transfer carries files (not text that happens to come with an image). */
export function filesIn(data: DataTransfer | null): File[] {
  return data ? [...data.files] : [];
}

/** Whether a [[target]] names an attachment rather than a note. */
export const looksLikeFile = (target: string) => ATTACHMENT_EXT.test(target);
