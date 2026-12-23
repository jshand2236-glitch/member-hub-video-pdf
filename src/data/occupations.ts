/** 会員登録で選ぶ職種。FMCは医療従事者と医療系の学生が対象。 */
export const STUDENT_OCCUPATION = "医療系の学生";
export const OTHER_OCCUPATION = "その他の医療職";

export const OCCUPATIONS = [
  "柔道整復師",
  "鍼灸師・あん摩マッサージ指圧師",
  "理学療法士",
  "作業療法士",
  "看護師",
  "医師",
  OTHER_OCCUPATION,
  STUDENT_OCCUPATION,
] as const;

export function isOccupation(v: string): boolean {
  return (OCCUPATIONS as readonly string[]).includes(v);
}
