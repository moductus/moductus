import { expect, test } from "vitest";
import { MISSOES_QUE_VALEM, MISSOES_TUTORIAL } from "./primeiro-uso.ts";

test("a missão da Tula vale com Finanças; só a dos Downloads fica para depois", () => {
  expect(MISSOES_QUE_VALEM).toEqual(["alba-lembrete", "tula-extrato", "faina-aprovacao", "nuno-sessao"]);
  expect(MISSOES_TUTORIAL.filter((m) => !(MISSOES_QUE_VALEM as readonly string[]).includes(m))).toEqual([
    "faina-downloads",
  ]);
});
