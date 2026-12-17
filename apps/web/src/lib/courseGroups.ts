/** コースの区分。キャリアとコースの間に、会社が作るまとまり（例: ヤマトの EC / リテール）。 */
export type CourseGroup = { id: string; carrier_id: string; name: string };

export const MAX_GROUP_NAME = 30;
