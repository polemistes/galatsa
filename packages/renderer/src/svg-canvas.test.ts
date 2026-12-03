// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { SvgCanvas, parseFont } from "./svg-canvas.ts";

function svg(draw: (c: SvgCanvas) => void, width = 100, height = 50): Promise<string> {
  const c = new SvgCanvas(width, height, (_font, text) => text.length * 5);
  draw(c);
  return c.finish();
}

describe("the SVG canvas", () => {
  it("writes a fill in the picture's coordinates, through the transform", async () => {
    const out = await svg((c) => {
      c.setTransform(2, 0, 0, 2, 10, 5);
      c.fillStyle = "#ff0000";
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(10, 0);
      c.lineTo(10, 10);
      c.closePath();
      c.fill("evenodd");
    });
    expect(out).toContain(
      '<path d="M10 5L30 5L30 25Z" fill="#ff0000" fill-rule="evenodd"/>',
    );
    expect(out).toMatch(
      /^<\?xml[^\n]*\n<svg xmlns="http:\/\/www.w3.org\/2000\/svg"[^>]* width="100" height="50" viewBox="0 0 100 50">/,
    );
  });

  it("writes a stroke in the coordinates it was stroked in, with its width and dashes", async () => {
    const out = await svg((c) => {
      c.setTransform(2, 0, 0, 2, 10, 5);
      c.lineWidth = 3;
      c.setLineDash([4, 2]);
      c.lineJoin = "round";
      c.strokeStyle = "blue";
      c.globalAlpha = 0.5;
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(10, 0);
      c.stroke();
    });
    expect(out).toContain(
      '<path d="M0 0L10 0" transform="matrix(2 0 0 2 10 5)" fill="none" stroke="blue" stroke-width="3" stroke-linejoin="round" stroke-linecap="butt" stroke-miterlimit="10" stroke-dasharray="4 2" opacity="0.5"/>',
    );
  });

  it("writes a colour's own transparency as an opacity of its own, which every SVG reader knows", async () => {
    const out = await svg((c) => {
      c.fillStyle = "#ff000080";
      c.strokeStyle = "#00f8";
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(10, 0);
      c.lineTo(10, 10);
      c.fill();
      c.stroke();
      const g = c.createLinearGradient(0, 0, 10, 0);
      g.addColorStop(0, "#00ff0040");
      g.addColorStop(1, "#00ff00");
      c.fillStyle = g;
      c.fill();
      c.fillStyle = "#11223380";
      c.fillText("a", 0, 0);
    });
    expect(out).toContain('fill="#ff0000" fill-opacity="0.502"');
    expect(out).toContain('stroke="#0000ff" stroke-opacity="0.533"');
    expect(out).toContain('stop-color="#00ff00" stop-opacity="0.251"');
    expect(out).toContain('<stop offset="1" stop-color="#00ff00"/>');
    expect(out).toContain('fill="#112233" fill-opacity="0.502"');
    expect(out).not.toMatch(/#[0-9a-f]{8}"/);
  });

  it("turns a full circle into four curves that end where they start", async () => {
    const out = await svg((c) => {
      c.beginPath();
      c.arc(50, 25, 10, 0, Math.PI * 2);
      c.fill();
    });
    const d = /d="([^"]+)"/.exec(out)![1]!;
    expect(d.startsWith("M60 25")).toBe(true);
    expect(d.match(/C/g)).toHaveLength(4);
    expect(d.endsWith("60 25")).toBe(true);
  });

  it("clips what is drawn until the state is restored", async () => {
    const out = await svg((c) => {
      c.save();
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(20, 0);
      c.lineTo(20, 20);
      c.closePath();
      c.clip();
      c.fillRect(0, 0, 50, 50);
      c.restore();
      c.fillRect(60, 0, 10, 10);
    });
    const open = out.indexOf('<g clip-path="url(#');
    const close = out.indexOf("</g>");
    expect(open).toBeGreaterThan(0);
    expect(close).toBeGreaterThan(open);
    expect(out.indexOf("M60 0")).toBeGreaterThan(close);
    expect(out).toContain("<clipPath id=");
  });

  it("writes gradients with the transform they were used with", async () => {
    const out = await svg((c) => {
      const g = c.createLinearGradient(0, 0, 10, 0);
      g.addColorStop(0, "#000");
      g.addColorStop(1, "#fff");
      c.setTransform(1, 0, 0, 1, 5, 0);
      c.fillStyle = g;
      c.fillRect(0, 0, 10, 10);
    });
    expect(out).toContain(
      '<linearGradient id="g1" gradientUnits="userSpaceOnUse" gradientTransform="matrix(1 0 0 1 5 0)" x1="0" y1="0" x2="10" y2="0"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient>',
    );
    expect(out).toContain('fill="url(#g1)"');
  });

  it("writes text as text, with its font and the width the canvas gives it", async () => {
    const out = await svg((c) => {
      c.font = 'italic 700 24px "Galatsa Sans", sans-serif';
      c.fillStyle = "#123456";
      c.setTransform(1.1, 0, 0, 1, 4, 30);
      c.fillText("Ål & <ø>", 0, 0);
    });
    expect(out).toContain(
      '<text x="0" y="0" transform="matrix(1.1 0 0 1 4 30)" font-family="&quot;Galatsa Sans&quot;, sans-serif" font-size="24" font-weight="700" font-style="italic" fill="#123456" xml:space="preserve" textLength="40" lengthAdjust="spacingAndGlyphs">Ål &amp; &lt;ø&gt;</text>',
    );
  });

  it("reads the font strings the renderer writes", () => {
    expect(parseFont("16px Galatsa Serif")).toEqual({
      style: "normal",
      weight: "400",
      size: 16,
      family: "Galatsa Serif",
    });
    expect(parseFont("bold 12.5px x")).toMatchObject({ weight: "bold", size: 12.5 });
  });

  it("closes what is open when it is finished, and puts the fonts and a background in", async () => {
    const c = new SvgCanvas(10, 10, null);
    c.save();
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(1, 1);
    c.clip();
    const out = await c.finish({ fontFaces: "@font-face{}", background: "#fff" });
    expect(out).toContain("<style>@font-face{}</style>");
    expect(out).toContain('<rect width="100%" height="100%" fill="#fff"/>');
    expect(out.match(/<g /g)?.length).toBe(out.match(/<\/g>/g)?.length);
  });
});
