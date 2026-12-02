// 2026-12-02：9988 答案词的练习进度与成就条件，总览和学习成就共用。
import type { Unlock } from "./achievements";

export interface AnswerWordAttemptFact {
  submittedAt: string;
  kind: "unit" | "category";
  code: string;
  words: readonly { wordId: string; correct: boolean; selfJudgment?: boolean }[];
}

export interface AnswerWordTotals {
  unitCodes: readonly string[];
  categoryCodes: readonly string[];
  unitWords: number;
  categoryWords: number;
}

export interface AnswerWordProgress {
  unitsPracticed: number;
  categoriesPracticed: number;
  unitWordsCorrect: number;
  categoryWordsCorrect: number;
  units: number;
  categories: number;
  unitWords: number;
  categoryWords: number;
  unlocks: Map<string, Unlock>;
}

// 成就标识与界面上的四张卡一一对应。
export const answerWordAchievements = {
  unitsAll: "answer_words_units_all",
  categoriesAll: "answer_words_categories_all",
  unitsCorrect: "answer_words_units_correct",
  categoriesCorrect: "answer_words_categories_correct",
} as const;

export function answerWordProgress(
  attempts: readonly AnswerWordAttemptFact[],
  totals: AnswerWordTotals,
): AnswerWordProgress {
  const unitCodes = new Set(totals.unitCodes);
  const categoryCodes = new Set(totals.categoryCodes);
  const practicedUnits = new Set<string>();
  const practicedCategories = new Set<string>();
  const correctUnits = new Set<string>();
  const correctCategories = new Set<string>();
  const unlocks = new Map<string, Unlock>();
  const ordered = [...attempts].sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt));

  for (const attempt of ordered) {
    const unit = attempt.kind !== "category";
    if (unit && unitCodes.has(attempt.code)) practicedUnits.add(attempt.code);
    if (!unit && categoryCodes.has(attempt.code)) practicedCategories.add(attempt.code);
    for (const word of attempt.words) {
      if (!word.correct && !word.selfJudgment) continue;
      if (unit) correctUnits.add(word.wordId);
      else correctCategories.add(word.wordId);
    }
    // 条件第一次满足的时间就是解锁时间。
    const unlock = (id: string) => {
      if (!unlocks.has(id)) unlocks.set(id, { unlockedAt: attempt.submittedAt });
    };
    if (unitCodes.size && practicedUnits.size >= unitCodes.size) unlock(answerWordAchievements.unitsAll);
    if (categoryCodes.size && practicedCategories.size >= categoryCodes.size) unlock(answerWordAchievements.categoriesAll);
    if (totals.unitWords && correctUnits.size >= totals.unitWords) unlock(answerWordAchievements.unitsCorrect);
    if (totals.categoryWords && correctCategories.size >= totals.categoryWords) unlock(answerWordAchievements.categoriesCorrect);
  }

  return {
    unitsPracticed: practicedUnits.size,
    categoriesPracticed: practicedCategories.size,
    unitWordsCorrect: correctUnits.size,
    categoryWordsCorrect: correctCategories.size,
    units: unitCodes.size,
    categories: categoryCodes.size,
    unitWords: totals.unitWords,
    categoryWords: totals.categoryWords,
    unlocks,
  };
}
