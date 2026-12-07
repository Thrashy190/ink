import { describe, expect, it } from "vitest";
import { guideFor } from "./guides";

describe("guideFor", () => {
  const api = { x: 100, y: 100, w: 160, h: 72 };
  it("lines up a left edge that comes close", () => {
    expect(guideFor({ x: 104, y: 300, w: 110, h: 100 }, [api], 6)).toMatchObject({ dx: -4, dy: 0, x: 100, y: undefined });
  });
  it("lines up middles, down and across", () => {
    // The middle of a 110-wide shape at 125 is 180, the API's too; its middle down, 136, 3 from the API's
    const g = guideFor({ x: 125, y: 83, w: 110, h: 100 }, [api], 6);
    expect(g).toMatchObject({ dx: 0, x: 180, dy: 3, y: 136 });
  });
  it("leaves a shape alone when nothing is close", () => {
    expect(guideFor({ x: 400, y: 400, w: 10, h: 10 }, [api], 6)).toEqual({ dx: 0, dy: 0, x: undefined, y: undefined });
  });
});
