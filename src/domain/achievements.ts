// 2026-11-19：移植上游成就阈值，以正式练习和实际日期推算解锁。
// 2026-11-23：成就和总览按同一批正式提交统计。
// 2026-11-29：口语和写作也进入同一份成就投影，徽章按听说读写和其他分类。
// 2026-12-01：听力成就改为完成次数、场景覆盖、套题通关和得分四行里程碑。
import { usableScore } from "./records";
import { sceneForSection } from "./listeningCatalog";
import type { PracticeRecord } from "./types";

export interface Unlock { unlockedAt: string | null }
export type AchievementCategory = "listening" | "speaking" | "reading" | "writing" | "other";

// 2026-11-29：总览成就卡按这组顺序切换展示。
export const achievementCategories: readonly (readonly [AchievementCategory, string])[] = [
  ["listening", "听"], ["speaking", "说"], ["reading", "读"], ["writing", "写"], ["other", "其他"],
];

type Badge = readonly [id: string, title: string, info: string, category: AchievementCategory];

// 2026-12-01：听力成就只按题库目录和正式听力成绩推算，四行共用同一份进度。
export interface ListeningAchievementRow {
  id: string;
  bankId: string;
  examId: string;
  legacyExamId?: string;
  scene?: string;
  book?: number;
  test?: number;
  section: number;
  potentialPractice: boolean;
}

export interface ListeningAchievementProgress {
  attempts: number;
  sections: number;
  totalSections: number;
  scenes: number;
  totalScenes: number;
  tests: number;
  totalTests: number;
  average: number | null;
}

export interface ListeningMilestone { id: string; title: string; info: string }
export interface ListeningMilestoneRow { title: string; items: ListeningMilestone[] }

const listeningCountMilestones = [
  [1, "listening_first", "完成 1 次"],
  [10, "listening_bronze", "完成 10 次"],
  [20, "listening_count_20", "完成 20 次"],
  [50, "listening_silver", "完成 50 次"],
  [100, "listening_gold", "完成 100 次"],
  [150, "listening_count_150", "完成 150 次"],
] as const;
const listeningSceneMilestones = [
  [1, "listening_scene_1", "练过 1 个场景"],
  [3, "listening_scene_3", "练过 3 个场景"],
  [6, "listening_scene_6", "练过 6 个场景"],
  [9, "listening_scene_9", "练过 9 个场景"],
  [12, "listening_scene_12", "练过 12 个场景"],
  [15, "listening_scene_15", "练过 15 个场景"],
] as const;
const listeningSetMilestones = [
  [1, "listening_test_1", "通关 1 套"],
  [2, "listening_set_2", "通关 2 套"],
  [4, "listening_set_4", "通关 4 套"],
  [8, "listening_set_8", "通关 8 套"],
  [16, "listening_set_16", "通关 16 套"],
  [20, "listening_set_20", "通关 20 套"],
] as const;

const emptyListeningProgress: ListeningAchievementProgress = {
  attempts: 0, sections: 0, totalSections: 0, scenes: 0, totalScenes: 0, tests: 0, totalTests: 0, average: null,
};

// 2026-12-01：四行里程碑的标题、阈值和实时进度都从这里生成，界面不另写一份。
export function listeningMilestones(progress: ListeningAchievementProgress): ListeningMilestoneRow[] {
  const average = progress.average === null ? "—" : progress.average.toFixed(1);
  return [
    { title: "完成次数", items: [
      ...listeningCountMilestones.map(([, id, title]) => ({ id, title, info: `当前 ${progress.attempts} 次` })),
      { id: "listening_count_all", title: "全题库",
        info: progress.totalSections ? `${progress.sections} / ${progress.totalSections} 个 Section` : "题库读取中…" },
    ] },
    { title: "场景覆盖", items: [
      ...listeningSceneMilestones.map(([, id, title]) => ({ id, title, info: `当前 ${progress.scenes} 个场景` })),
      { id: "listening_scene_all", title: "全场景",
        info: progress.totalScenes ? `${progress.scenes} / ${progress.totalScenes} 个场景` : "题库读取中…" },
    ] },
    { title: "套题通关", items: [
      ...listeningSetMilestones.map(([, id, title]) => ({ id, title, info: `当前 ${progress.tests} 套` })),
      { id: "listening_set_all", title: "全套",
        info: progress.totalTests ? `${progress.tests} / ${progress.totalTests} 套` : "题库读取中…" },
    ] },
    { title: "得分里程碑", items: [
      { id: "listening_perfect", title: "单个 Section 满分", info: "任一次单个 Section 获得满分" },
      // 2026-12-21：保留成就标识，明示各节历史最佳百分比换算，避免误解为一次整套考试或 IELTS 分数。
      // { id: "listening_test_perfect", title: "整套 Test 满分", info: "一套 Test 的四个 Section 均获满分" },
      // { id: "listening_average_7", title: "Section 平均 7 分", info: `已练习 Section 平均 ${average} 分` },
      // { id: "listening_average_8", title: "Section 平均 8 分", info: `已练习 Section 平均 ${average} 分` },
      // { id: "listening_average_9", title: "Section 平均 9 分", info: `已练习 Section 平均 ${average} 分` },
      { id: "listening_test_perfect", title: "同套四节分别满分", info: "同套四个 Section 都曾获得满分，可以分次完成" },
      ...[7, 8, 9].map((score) => ({ id: `listening_average_${score}`, title: `各节最佳均分 ${score}/10`,
        info: `每节取历史最高正确率，当前平均 ${average}/10。仅为练习统计。` })),
    ] },
  ];
}

interface Dated { ms: number; date: string | null }
function dated(value: string): Dated | null {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? { ms, date: new Date(ms).toISOString() } : null;
}

interface ListeningAnalysis {
  progress: ListeningAchievementProgress;
  unlocks: Map<string, string>;
}

// 2026-12-01：按提交顺序累积已练 Section、场景和套题，并取每个 Section 的最好成绩计算平均分。
function listeningAnalysis(records: PracticeRecord[], rows: readonly ListeningAchievementRow[]): ListeningAnalysis {
  const unlocks = new Map<string, string>();
  const set = (id: string, date: string | null) => {
    if (date && !unlocks.has(id)) unlocks.set(id, date);
  };
  const practiceable = rows.filter((row) => row.potentialPractice);
  const byExam = new Map<string, ListeningAchievementRow>();
  const bySource = new Map<string, ListeningAchievementRow>();
  const allSections = new Set<string>();
  const allScenes = new Set<string>();
  const catalogTests = new Map<string, Set<number>>();
  // 2026-12-01：题源缺少场景字段时按剑雅预设目录反查，和诊断页保持一致。
  const rowScene = (row: ListeningAchievementRow) =>
    row.scene ?? sceneForSection(row.book, row.test, row.section);
  for (const row of practiceable) {
    // 2026-12-01：剑雅按原题标识归并，其他题源用带题库前缀的条目编号。
    allSections.add(row.book === undefined ? row.id : row.examId);
    const scene = rowScene(row);
    if (scene) allScenes.add(scene);
    if (row.book !== undefined && row.test !== undefined) {
      const testKey = `${row.book}-${row.test}`;
      const sections = catalogTests.get(testKey) ?? new Set<number>();
      sections.add(row.section);
      catalogTests.set(testKey, sections);
    }
    if (row.book !== undefined && !byExam.has(row.examId)) byExam.set(row.examId, row);
    bySource.set(`${row.bankId}\u0000${row.examId}`, row);
    if (row.legacyExamId) bySource.set(`${row.bankId}\u0000${row.legacyExamId}`, row);
  }
  // 2026-12-01：只有四节齐全的 Test 才计入全部套题，避免缺失题源让「全套」无法解锁。
  const allTests = new Set([...catalogTests].filter(([, sections]) =>
    [1, 2, 3, 4].every((section) => sections.has(section))).map(([key]) => key));

  const completedSections = new Set<string>();
  const completedScenes = new Set<string>();
  const testSections = new Map<string, Set<number>>();
  const perfectSections = new Map<string, Set<number>>();
  const bestScores = new Map<string, number>();
  let attempts = 0;
  const completedTests = () => [...testSections.values()]
    .filter((sections) => [1, 2, 3, 4].every((section) => sections.has(section))).length;

  const ordered = records
    .filter((record) => record.kind === "listening")
    .map((record) => ({ record, ...(dated(record.submittedAt) ?? { ms: Infinity, date: null }) }))
    .sort((left, right) => left.ms - right.ms);

  for (const { record, date } of ordered) {
    attempts += 1;
    const row = bySource.get(`${record.bankId}\u0000${record.examId}`)
      ?? (record.examId ? byExam.get(record.examId) : undefined);
    const key = row ? (row.book === undefined ? row.id : row.examId)
      : record.examId ? `exam:${record.examId}` : `record:${record.id}`;
    if (row) {
      completedSections.add(key);
      const scene = rowScene(row);
      if (scene) completedScenes.add(scene);
      if (row.book !== undefined && row.test !== undefined) {
        const sectionSet = testSections.get(`${row.book}-${row.test}`) ?? new Set<number>();
        sectionSet.add(row.section);
        testSections.set(`${row.book}-${row.test}`, sectionSet);
      }
    }
    // 2026-12-01：四行里程碑都按提交时间解锁，已解锁时间不会因后续成绩回退。
    for (const [threshold, id] of listeningCountMilestones) if (attempts >= threshold) set(id, date);
    for (const [threshold, id] of listeningSceneMilestones) if (completedScenes.size >= threshold) set(id, date);
    const tests = completedTests();
    for (const [threshold, id] of listeningSetMilestones) if (tests >= threshold) set(id, date);
    if (allSections.size > 0 && completedSections.size >= allSections.size) set("listening_count_all", date);
    if (allScenes.size > 0 && completedScenes.size >= allScenes.size) set("listening_scene_all", date);
    if (allTests.size > 0 && tests >= allTests.size) set("listening_set_all", date);

    const possible = record.possible ?? 0;
    if (possible <= 0 || typeof record.points !== "number" || !Number.isFinite(record.points)) continue;
    const ratio = Math.max(0, Math.min(1, record.points / possible));
    bestScores.set(key, Math.max(bestScores.get(key) ?? 0, ratio));
    if (ratio >= 1) {
      set("listening_perfect", date);
      if (row?.book !== undefined && row.test !== undefined) {
        const testKey = `${row.book}-${row.test}`;
        const sectionSet = perfectSections.get(testKey) ?? new Set<number>();
        sectionSet.add(row.section);
        perfectSections.set(testKey, sectionSet);
        if ([1, 2, 3, 4].every((section) => sectionSet.has(section))) set("listening_test_perfect", date);
      }
    }
    const average = [...bestScores.values()].reduce((sum, value) => sum + value, 0) / bestScores.size * 10;
    if (average >= 7) set("listening_average_7", date);
    if (average >= 8) set("listening_average_8", date);
    if (average >= 9) set("listening_average_9", date);
  }

  const totalAverage = bestScores.size
    ? [...bestScores.values()].reduce((sum, value) => sum + value, 0) / bestScores.size * 10 : null;
  return {
    progress: {
      attempts, sections: completedSections.size, totalSections: allSections.size,
      scenes: completedScenes.size, totalScenes: allScenes.size,
      tests: completedTests(), totalTests: allTests.size, average: totalAverage,
    },
    unlocks,
  };
}

export function listeningAchievementProgress(records: PracticeRecord[], rows: readonly ListeningAchievementRow[]) {
  return listeningAnalysis(records, rows).progress;
}

const otherBadges: Badge[] = [
  ["first_step", "迈出第一步", "完成第一次练习", "other"],
  ["practice_bronze", "初出茅庐", "累计完成 10 次练习", "other"],
  ["practice_silver", "渐入佳境", "累计完成 50 次练习", "other"],
  ["practice_gold", "百炼成钢", "累计完成 100 次练习", "other"],
  ["practice_platinum", "千锤百炼", "累计完成 200 次练习", "other"],
  ["streak_bronze", "持之以恒", "连续学习 3 天", "other"],
  ["streak_silver", "习惯养成", "连续学习 7 天", "other"],
  ["streak_gold", "意志如铁", "连续学习 30 天", "other"],
  ["streak_platinum", "长期主义", "连续学习 60 天", "other"],
  ["balanced_foundation", "双线推进", "阅读与听力各完成 10 次", "other"],
  ["balanced_advanced", "均衡进阶", "阅读与听力各完成 30 次", "other"],
  ["time_focus_60", "专注一小时", "累计练习记录用时达 60 分钟", "other"],
  ["time_focus_300", "沉浸五小时", "累计练习记录用时达 300 分钟", "other"],
  ["time_focus_1000", "深度备考", "累计练习记录用时达 1,000 分钟", "other"],
  ["accuracy_stable", "稳中有进", "10 次练习后平均正确率达到 70%", "other"],
  ["accuracy_elite", "高分稳定", "20 次练习后平均正确率达到 85%", "other"],
  ["accuracy_perfect", "神射手", "一次练习获得满分", "other"],
  ["perfect_three", "三次满分", "累计 3 次练习获得满分", "other"],
  ["perfect_ten", "十全十美", "累计 10 次练习获得满分", "other"],
  ["speed_demon", "唯快不破", "一次练习在 5 分钟内超过 80%", "other"],
  ["speed_three", "快速稳定", "3 次练习在 5 分钟内超过 80%", "other"],
  ["speed_ten", "闪电节奏", "10 次练习在 5 分钟内超过 80%", "other"],
];
const readingBadges: Badge[] = [
  ["reading_first", "开卷第一篇", "完成 1 篇阅读练习", "reading"],
  ["reading_bronze", "火眼金睛（铜）", "累计完成 10 次阅读练习", "reading"],
  ["reading_silver", "火眼金睛（银）", "累计完成 50 次阅读练习", "reading"],
  ["reading_gold", "火眼金睛（金）", "累计完成 100 次阅读练习", "reading"],
  ["reading_types_3", "题型初探", "练过 3 种阅读题型", "reading"],
  ["reading_types_6", "题型猎手", "练过 6 种阅读题型", "reading"],
  ["reading_types_10", "题型全能", "练过 10 种阅读题型", "reading"],
  ["reading_average_70", "阅读均分 70%", "10 次阅读后平均正确率达到 70%", "reading"],
  ["reading_average_85", "阅读均分 85%", "10 次阅读后平均正确率达到 85%", "reading"],
  ["reading_perfect", "阅读满分", "一次阅读练习获得满分", "reading"],
];
const speakingBadges: Badge[] = [
  ["speaking_first", "开口第一篇", "完成 1 次口语练习", "speaking"],
  ["speaking_bronze", "能说会道（铜）", "累计完成 10 次口语练习", "speaking"],
  ["speaking_silver", "能说会道（银）", "累计完成 50 次口语练习", "speaking"],
  ["speaking_gold", "能说会道（金）", "累计完成 100 次口语练习", "speaking"],
  ["speaking_part_1", "Part 1 开口", "完成 1 次 Part 1", "speaking"],
  ["speaking_part_2", "Part 2 独白", "完成 1 次 Part 2", "speaking"],
  ["speaking_part_3", "Part 3 讨论", "完成 1 次 Part 3", "speaking"],
  ["speaking_parts_all", "三部分齐全", "Part 1、2、3 都练过", "speaking"],
  ["speaking_topics_5", "话题探索", "练过 5 个口语话题", "speaking"],
  ["speaking_topics_10", "话题达人", "练过 10 个口语话题", "speaking"],
  ["speaking_minutes_30", "开口半小时", "累计口语练习 30 分钟", "speaking"],
];
const writingBadges: Badge[] = [
  ["writing_first", "落笔第一篇", "完成 1 次写作练习", "writing"],
  ["writing_bronze", "下笔成章（铜）", "累计完成 10 次写作练习", "writing"],
  ["writing_silver", "下笔成章（银）", "累计完成 50 次写作练习", "writing"],
  ["writing_gold", "下笔成章（金）", "累计完成 100 次写作练习", "writing"],
  ["writing_task_1", "Task 1 首篇", "完成 1 次 Task 1", "writing"],
  ["writing_task_2", "Task 2 首篇", "完成 1 次 Task 2", "writing"],
  ["writing_tasks_both", "大小作文齐全", "Task 1 和 Task 2 都完成过", "writing"],
  ["writing_questions_5", "五题落笔", "练过 5 道不同写作题", "writing"],
  ["writing_questions_10", "十题落笔", "练过 10 道不同写作题", "writing"],
  ["writing_words_250", "写满 250 词", "一篇作文达到 250 词", "writing"],
];
// 2026-12-01：四行听力里程碑同时保留为徽章定义，旧备份导入仍能识别原有标识。
const listeningBadges: Badge[] = listeningMilestones(emptyListeningProgress)
  .flatMap((group) => group.items.map((item) => [item.id, item.title, item.info, "listening"] as const));

// 2026-12-02：9988 答案词的四枚勋章放在听力的成就里。
const answerWordBadges: Badge[] = [
  ["answer_words_units_all", "单元全覆盖", "所有单元已练习", "listening"],
  ["answer_words_categories_all", "专项全覆盖", "所有易丢分专项已练习", "listening"],
  ["answer_words_units_correct", "单元全对", "单元中的答案词都写对过", "listening"],
  ["answer_words_categories_correct", "专项全对", "专项中的答案词都写对过", "listening"],
];

export const badges: readonly Badge[] = [
  ...otherBadges, ...readingBadges, ...listeningBadges, ...speakingBadges, ...writingBadges, ...answerWordBadges,
];

// 2026-12-01：已被四行里程碑替代的旧听力标识，仅用于导入旧备份中的解锁记录。
export const retiredAchievementIds = [
  "listening_types_2", "listening_types_4", "listening_types_all",
  "listening_book_1", "listening_book_5", "listening_book_10", "listening_test_5", "listening_average_85",
] as const;

export interface SpeakingAchievementFact { date: string; part: number; topicId: string; elapsedMs: number }
export interface WritingAchievementFact { date: string; task: string; questionId: string; words: number }
export interface AchievementFacts {
  speaking?: SpeakingAchievementFact[];
  writing?: WritingAchievementFact[];
  // 2026-12-01：听力题库目录提供场景、套题和全题库的完成度。
  listeningRows?: readonly ListeningAchievementRow[];
  // 2026-12-02：9988 答案词的解锁时间由练习记录推算后传入。
  answerWordUnlocks?: ReadonlyMap<string, Unlock>;
}

// 2026-11-29：口语、写作的提交时间与阅读、听力一起用于练习次数和连续天数，判分相关成就仍只看有分数的记录。
// export function projectAchievements(records: PracticeRecord[], extra: AchievementFacts = {}) {
// 2026-12-20：总览按成绩传递去重后的阅读题型，完整成绩仍支持原始明细。
export function projectAchievements(records: (PracticeRecord & { readingTypes?: string[] })[], extra: AchievementFacts = {}) {
  const candidates = new Map<string, Unlock>();
  const set = (id: string, timestamp: string | null) => {
    if (!candidates.has(id)) candidates.set(id, { unlockedAt: timestamp });
  };
  const scored = records.map((record) => ({ record, ...(dated(record.submittedAt) ?? { ms: Infinity, date: null }) }))
    .sort((a, b) => a.ms - b.ms);
  const speaking = (extra.speaking ?? []).flatMap((fact) => {
    const when = dated(fact.date);
    return when ? [{ ...fact, ...when }] : [];
  }).sort((a, b) => a.ms - b.ms);
  const writing = (extra.writing ?? []).flatMap((fact) => {
    const when = dated(fact.date);
    return when ? [{ ...fact, ...when }] : [];
  }).sort((a, b) => a.ms - b.ms);
  const submissions = [...scored, ...speaking, ...writing].sort((a, b) => a.ms - b.ms);
  for (const [id, threshold] of [["first_step", 1], ["practice_bronze", 10], ["practice_silver", 50], ["practice_gold", 100], ["practice_platinum", 200]] as const) {
    if (submissions.length >= threshold) set(id, submissions[threshold - 1].date);
  }
  const reading = scored.filter(({ record }) => record.kind === "reading");
  const listening = scored.filter(({ record }) => record.kind === "listening");
  for (const [group, entries] of [["reading", reading], ["listening", listening], ["speaking", speaking], ["writing", writing]] as const) {
    for (const [suffix, threshold] of [["first", 1], ["bronze", 10], ["silver", 50], ["gold", 100]] as const) {
      if (entries.length >= threshold) set(`${group}_${suffix}`, entries[threshold - 1].date);
    }
  }
  for (const [suffix, threshold] of [["foundation", 10], ["advanced", 30]] as const) {
    if (reading.length >= threshold && listening.length >= threshold) {
      const values = [reading[threshold - 1].date, listening[threshold - 1].date];
      set(`balanced_${suffix}`, values.every(Boolean) ? values.sort()[1] : null);
    }
  }

  // 2026-12-01：听力独立的四行成就，目录缺失时仍保留按次数的里程碑。
  if (extra.listeningRows) {
    for (const [id, timestamp] of listeningAnalysis(records, extra.listeningRows).unlocks) set(id, timestamp);
  }

  // 2026-12-02：9988 四个条件由 answerWordProgress 算出，时间取首次满足的那次提交。
  for (const [id, value] of extra.answerWordUnlocks ?? []) set(id, value.unlockedAt);

  // 2026-11-29：阅读的题型覆盖、均分和满分。
  const readingTypes = new Set<string>();
  let readingCount = 0;
  let readingSum = 0;
  reading.forEach(({ record, date }) => {
    // for (const detail of record.details ?? []) if (detail.type) readingTypes.add(detail.type);
    for (const type of record.readingTypes ?? (record.details ?? []).map((detail) => detail.type)) if (type) readingTypes.add(type);
    if (readingTypes.size >= 3) set("reading_types_3", date);
    if (readingTypes.size >= 6) set("reading_types_6", date);
    if (readingTypes.size >= 10) set("reading_types_10", date);
    const possible = record.possible ?? 0;
    if (possible <= 0) return;
    if (record.points === possible) set("reading_perfect", date);
    readingCount += 1;
    readingSum += (record.points ?? 0) / possible;
    if (readingCount >= 10) {
      const average = readingSum / readingCount;
      if (average >= 0.7) set("reading_average_70", date);
      if (average >= 0.85) set("reading_average_85", date);
    }
  });

  // 2026-11-29：口语的 Part、话题和累计时长。
  const speakingParts = new Map<number, string | null>();
  const speakingTopics = new Map<string, string | null>();
  let speakingMs = 0;
  for (const entry of speaking) {
    if (!speakingParts.has(entry.part)) speakingParts.set(entry.part, entry.date);
    if (!speakingTopics.has(entry.topicId)) speakingTopics.set(entry.topicId, entry.date);
    speakingMs += Math.max(0, Number.isFinite(entry.elapsedMs) ? entry.elapsedMs : 0);
    if (speakingMs >= 30 * 60_000) set("speaking_minutes_30", entry.date);
  }
  for (const part of [1, 2, 3]) if (speakingParts.has(part)) set(`speaking_part_${part}`, speakingParts.get(part)!);
  if ([1, 2, 3].every((part) => speakingParts.has(part))) {
    const dates = [1, 2, 3].map((part) => speakingParts.get(part)!).sort();
    set("speaking_parts_all", dates.at(-1)!);
  }
  const topicDates = [...speakingTopics.values()];
  if (topicDates.length >= 5) set("speaking_topics_5", topicDates[4]);
  if (topicDates.length >= 10) set("speaking_topics_10", topicDates[9]);

  // 2026-11-29：写作的 Task、不同题目和单篇词数。
  const writingTasks = new Map<string, string | null>();
  const writingQuestions = new Map<string, string | null>();
  for (const entry of writing) {
    if (!writingTasks.has(entry.task)) writingTasks.set(entry.task, entry.date);
    const question = `${entry.task}:${entry.questionId}`;
    if (!writingQuestions.has(question)) writingQuestions.set(question, entry.date);
    if (entry.words >= 250) set("writing_words_250", entry.date);
  }
  if (writingTasks.has("1")) set("writing_task_1", writingTasks.get("1")!);
  if (writingTasks.has("2")) set("writing_task_2", writingTasks.get("2")!);
  if (writingTasks.has("1") && writingTasks.has("2")) {
    const dates = [writingTasks.get("1")!, writingTasks.get("2")!].sort();
    set("writing_tasks_both", dates.at(-1)!);
  }
  const writingQuestionDates = [...writingQuestions.values()];
  if (writingQuestionDates.length >= 5) set("writing_questions_5", writingQuestionDates[4]);
  if (writingQuestionDates.length >= 10) set("writing_questions_10", writingQuestionDates[9]);

  let cumulativeMs = 0;
  let cumulativeAccuracy = 0;
  let perfect = 0;
  let fast = 0;
  const days = new Map<string, string>();
  scored.forEach(({ record, date }, index) => {
    const accuracy = usableScore(record) ? (record.points ?? 0) / (record.possible ?? 1) : 0;
    const ms = typeof record.elapsedMs === "number" && Number.isFinite(record.elapsedMs) ? Math.max(0, record.elapsedMs) : 0;
    cumulativeMs += ms;
    cumulativeAccuracy += accuracy;
    for (const threshold of [60, 300, 1_000]) if (cumulativeMs >= threshold * 60_000) set(`time_focus_${threshold}`, date);
    if (index + 1 >= 10 && cumulativeAccuracy / (index + 1) >= 0.7) set("accuracy_stable", date);
    if (index + 1 >= 20 && cumulativeAccuracy / (index + 1) >= 0.85) set("accuracy_elite", date);
    if (accuracy === 1) {
      perfect += 1;
      set("accuracy_perfect", date);
      if (perfect === 3) set("perfect_three", date);
      if (perfect === 10) set("perfect_ten", date);
    }
    if (accuracy > 0.8 && ms > 0 && ms <= 300_000) {
      fast += 1;
      set("speed_demon", date);
      if (fast === 3) set("speed_three", date);
      if (fast === 10) set("speed_ten", date);
    }
  });
  for (const { date } of submissions) if (date && !days.has(date.slice(0, 10))) days.set(date.slice(0, 10), date);
  let last = -Infinity;
  let streak = 0;
  for (const [day, date] of days) {
    const current = Date.parse(`${day}T00:00:00.000Z`);
    streak = current - last === 86_400_000 ? streak + 1 : 1;
    last = current;
    for (const [id, threshold] of [["streak_bronze", 3], ["streak_silver", 7], ["streak_gold", 30], ["streak_platinum", 60]] as const) {
      if (streak === threshold) set(id, date);
    }
  }
  return candidates;
}
