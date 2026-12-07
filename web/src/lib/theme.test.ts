// Text stays readable in both themes: every text colour is at least 4.5:1 on every surface it sits on, read from the
// tokens in styles.css, so a token changed by hand cannot quietly drop below it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PALETTE, textOn } from "./palette";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

/** The --ink-* tokens declared in the block that starts with selector. */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no ${selector} in styles.css`);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...block.matchAll(/--ink-([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

type RGBA = [number, number, number, number];

/** "#0b0e0e", "rgb(230 245 245 / 0.05)" or "143 163 184" (a callout). */
function parse(value: string): RGBA {
  if (value.startsWith("#")) return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)).concat(1) as RGBA;
  const [r, g, b, a = "1"] = value.replace(/^rgb\(|\)$/g, "").split(/[\s/]+/).filter(Boolean);
  return [Number(r), Number(g), Number(b), Number(a)];
}

const over = (top: RGBA, under: RGBA): RGBA => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as RGBA;

const luminance = ([r, g, b]: RGBA) => {
  const ch = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
};

const contrast = (a: RGBA, b: RGBA) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const dark = tokens(":root");
const light = { ...dark, ...tokens(':root[data-theme="light"]') };
const themes: Record<string, Record<string, string>> = { dark, light };
// Each accent, in both themes
for (const accent of ["blue", "violet", "rose", "amber", "green"]) {
  const own = tokens(`:root[data-accent="${accent}"]`);
  themes[`dark ${accent}`] = { ...dark, ...own };
  themes[`light ${accent}`] = { ...light, ...own, ...tokens(`:root[data-theme="light"][data-accent="${accent}"]`) };
}

describe.each(Object.entries(themes))("the %s theme", (_, t) => {
  const color = (name: string) => parse(t[name]);
  // The sidebar, the page and what sits above them, also under the pointer or pressed
  const surfaces: Record<string, RGBA> = {};
  for (const name of ["sidebar", "bg", "raised"]) {
    surfaces[name] = color(name);
    surfaces[`${name} hovered`] = over(color("hover"), color(name));
    surfaces[`${name} pressed`] = over(color("press"), color(name));
  }

  it.each(["fg", "soft", "muted", "accent", "danger"])("keeps --ink-%s readable on every surface", (name) => {
    for (const [surface, under] of Object.entries(surfaces)) {
      expect(contrast(color(name), under), `on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps white readable on the brand colour", () => {
    expect(contrast([255, 255, 255, 1], color("brand"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast([255, 255, 255, 1], color("brand-hover"))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the text on each colour of the palette readable", () => {
    for (const fill of PALETTE) {
      const text = textOn(fill);
      const ink = text === "white" ? ([255, 255, 255, 1] as RGBA) : color(text.replace(/^var\(--ink-|\)$/g, ""));
      expect(contrast(ink, parse(fill)), fill).toBeGreaterThanOrEqual(4.5);
    }
  });

    it("keeps the code in fenced blocks readable", () => {
    const block = over(color("code-bg"), color("bg"));
    for (const name of Object.keys(t).filter((k) => k.startsWith("code-") && k !== "code-bg")) {
      expect(contrast(color(name), block), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps the title of each callout readable on its wash", () => {
    for (const name of Object.keys(t).filter((k) => k.startsWith("callout-"))) {
      const [r, g, b] = color(name);
      expect(contrast(color(name), over([r, g, b, 0.07], color("bg"))), name).toBeGreaterThanOrEqual(4.5);
    }
  });
});
