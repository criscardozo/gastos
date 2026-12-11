import { describe, expect, it } from "vitest";

import { winAnsiText } from "./winansi";

describe("winAnsiText", () => {
  it("keeps Spanish, Latin-1 and the typographic marks Windows-1252 has", () => {
    expect(winAnsiText("Café — ñandú “sí” 5€ …")).toBe("Café — ñandú “sí” 5€ …");
  });

  it("stands in for arrows and drops what has no stand-in (WEB-32)", () => {
    expect(winAnsiText("Sydney → Melbourne")).toBe("Sydney -> Melbourne");
    expect(winAnsiText("Cumple 🎂 de Nati")).toBe("Cumple de Nati");
    expect(winAnsiText("寿司")).toBe("");
  });
});
