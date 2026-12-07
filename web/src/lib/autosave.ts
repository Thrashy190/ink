import type { Note } from "./types";
import { api, ApiError } from "./api";

export type SaveState = "saved" | "pending" | "saving" | "error";

const DELAY_MS = 600;
const RETRY_MS = 4000;

/**
 * Saves note content a moment after typing stops, one request per note at a time and in order.
 * Failed saves are retried; the latest text always wins.
 */
export class Autosaver {
  private pending = new Map<string, string>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private inflight = new Map<string, Promise<void>>();
  private failing = false;

  constructor(
    private readonly onChange: (state: SaveState) => void,
    private readonly onSaved: (note: Note) => void,
  ) {}

  get state(): SaveState {
    if (this.failing) return "error";
    if (this.inflight.size) return "saving";
    return this.pending.size ? "pending" : "saved";
  }

  hasPending(id: string) {
    return this.pending.has(id) || this.inflight.has(id);
  }

  schedule(id: string, content: string) {
    this.pending.set(id, content);
    this.arm(id, DELAY_MS);
    this.onChange(this.state);
  }

  /** Forgets unsaved changes to a note that is being deleted. */
  discard(id: string) {
    this.pending.delete(id);
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.onChange(this.state);
  }

  async flush(id: string): Promise<void> {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    await this.inflight.get(id);
    const content = this.pending.get(id);
    if (content === undefined) return this.inflight.get(id);
    this.pending.delete(id);

    const save = api
      .updateNote(id, { content })
      .then(({ note }) => {
        this.failing = false;
        this.onSaved(note);
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 404) return; // the note is gone
        if (!this.pending.has(id)) this.pending.set(id, content);
        this.failing = true;
        this.arm(id, RETRY_MS);
      })
      .finally(() => {
        if (this.inflight.get(id) === save) this.inflight.delete(id);
        this.onChange(this.state);
      });
    this.inflight.set(id, save);
    this.onChange(this.state);
    return save;
  }

  /** Waits until every change so far has reached the API. */
  async flushAll() {
    await Promise.all([...this.pending.keys()].map((id) => this.flush(id)));
    await Promise.all(this.inflight.values());
  }

  /** Last-chance save when the page is closing; keepalive lets the request outlive the page. */
  flushOnExit() {
    for (const [id, content] of this.pending) {
      void api.updateNote(id, { content }, { keepalive: true }).catch(() => {});
    }
    this.pending.clear();
  }

  private arm(id: string, delay: number) {
    clearTimeout(this.timers.get(id));
    this.timers.set(
      id,
      setTimeout(() => void this.flush(id), delay),
    );
  }
}
