import { describe, expect, it, vi } from "vitest";
import { dropBlanks, removedNames, saveReportFields, type DraftField, type DraftUnit } from "./reportFieldsDraft";

const field = (key: string, patch: Partial<DraftField> = {}): DraftField => ({ key, id: key, label: key, inputType: "INT", groupLabel: "", isBillable: false, required: false, ...patch });
const unit = (key: string, fields: DraftField[], patch: Partial<DraftUnit> = {}): DraftUnit => ({ key, id: key, name: key, fields, ...patch });

function server(failAt = 0) {
  let count = 0;
  const calls: string[] = [];
  const request = vi.fn(async (path: string, init: { method: string }) => {
    count += 1;
    if (count === failAt) throw new Error("保存できません");
    calls.push(`${init.method} ${path}`);
    return { unit: { id: `u${count}` }, field: { id: `f${count}` } };
  });
  return { calls, request: request as unknown as Parameters<typeof saveReportFields>[0]["request"] };
}

describe("日報の項目のまとめ保存", () => {
  it("変わったところだけを、削除から順に送る", async () => {
    const saved = [unit("a", [field("a1"), field("a2")]), unit("b", [field("b1")])];
    const draft = [unit("a", [field("a1", { required: true }), field("new", { id: undefined })])];
    const { calls, request } = server();
    await saveReportFields({ carrierId: "c", saved, draft, request, onProgress: () => {} });
    expect(calls).toEqual(["DELETE /api/admin/unit-fields/a2", "DELETE /api/admin/units/b", "PATCH /api/admin/unit-fields/a1", "POST /api/admin/unit-fields"]);
  });

  it("変更がなければ何も送らない", async () => {
    const units = [unit("a", [field("a1")])];
    const { calls, request } = server();
    await saveReportFields({ carrierId: "c", saved: units, draft: structuredClone(units), request, onProgress: () => {} });
    expect(calls).toEqual([]);
  });

  it("途中で失敗してやり直しても、追加済みの種類と項目を二重に作らない", async () => {
    let saved: DraftUnit[] = [];
    let draft = [unit("n", [field("x", { id: undefined }), field("y", { id: undefined })], { id: undefined })];
    const onProgress = (nextSaved: DraftUnit[], nextDraft: DraftUnit[]) => { saved = nextSaved; draft = nextDraft; };
    const first = server(3);
    await expect(saveReportFields({ carrierId: "c", saved, draft, request: first.request, onProgress })).rejects.toThrow("保存できません");
    expect(first.calls).toEqual(["POST /api/admin/units", "POST /api/admin/unit-fields"]);
    const retry = server();
    await saveReportFields({ carrierId: "c", saved, draft, request: retry.request, onProgress });
    expect(retry.calls).toEqual(["POST /api/admin/unit-fields"]);
    expect(saved).toEqual(draft);
  });

  it("書いていない行は除き、消える登録済みの名前だけを確認に出す", () => {
    const draft = dropBlanks([unit("a", [field("a1"), field("n", { id: undefined, label: " " })]), unit("m", [], { id: undefined, name: "" })]);
    expect(draft.map(item => item.fields.map(own => own.key))).toEqual([["a1"]]);
    expect(removedNames([unit("a", [field("a1"), field("a2")]), unit("b", [field("b1")])], draft)).toEqual(["a2", "b"]);
  });
});
