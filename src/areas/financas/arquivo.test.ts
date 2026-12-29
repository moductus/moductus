import { describe, expect, it } from "vitest";
import { tamanhoLegivel } from "./arquivo.ts";

describe("tamanhoLegivel", () => {
  it("KB abaixo de 1 MB, MB com uma casa acima", () => {
    expect(tamanhoLegivel(13)).toBe("1 KB");
    expect(tamanhoLegivel(23_552)).toBe("23 KB");
    expect(tamanhoLegivel(10 * 1024 * 1024)).toBe("10 MB");
    expect(tamanhoLegivel(1.4 * 1024 * 1024)).toBe("1,4 MB");
  });
});
