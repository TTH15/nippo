/** コースの区分。キャリアとコースの間に、会社が作るまとまり（例: ヤマトの EC / リテール）。 */
export type CourseGroup = { id: string; carrier_id: string; name: string };

export const MAX_GROUP_NAME = 30;

/** 一覧の見出し用に、区分ごとに分ける。どれにも入らないコースは最後。区分が使われていなければ1つのまま。 */
export function splitByGroup<T extends { group_id?: string | null }>(courses: T[], groups: CourseGroup[]): { group: CourseGroup | null; courses: T[] }[] {
  const known = new Set(groups.map(group => group.id));
  return [
    ...groups.map(group => ({ group, courses: courses.filter(course => course.group_id === group.id) })),
    { group: null, courses: courses.filter(course => !course.group_id || !known.has(course.group_id)) },
  ].filter(section => section.courses.length > 0 || section.group);
}
