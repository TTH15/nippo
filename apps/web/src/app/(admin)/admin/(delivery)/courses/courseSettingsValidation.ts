export type CourseSettingsValidationField = "name" | "cycles";

export type CourseSettingsValidationError = {
  field: CourseSettingsValidationField;
  message: string;
};

export function validateCourseSettings(input: {
  name: string;
  usesCycles: boolean;
  cycleCount: number;
}): CourseSettingsValidationError[] {
  const errors: CourseSettingsValidationError[] = [];

  if (!input.name.trim()) {
    errors.push({ field: "name", message: "コース名を入力してください" });
  }

  if (input.usesCycles && input.cycleCount === 0) {
    errors.push({ field: "cycles", message: "サイクルを1つ以上追加してください" });
  }

  return errors;
}
