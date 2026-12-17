import { describe, expect, it } from "vitest";
import { splitByGroup } from "./courseGroups";

const ec = { id: "ec", carrier_id: "y", name: "EC" };
const retail = { id: "retail", carrier_id: "y", name: "リテール" };

describe("区分ごとの見出し", () => {
  it("区分の順に分け、どれにも入らないコースを最後に置く", () => {
    const courses = [{ id: "1" }, { id: "2", group_id: "ec" }, { id: "3", group_id: "消えた区分" }];
    expect(splitByGroup(courses, [ec, retail]).map(({ group, courses }) => [group?.name ?? null, courses.map(course => course.id)]))
      .toEqual([["EC", ["2"]], ["リテール", []], [null, ["1", "3"]]]);
  });
  it("区分を使っていない会社では1つのまとまりのまま", () => {
    expect(splitByGroup([{ id: "1", group_id: null }], [])).toEqual([{ group: null, courses: [{ id: "1", group_id: null }] }]);
  });
});
