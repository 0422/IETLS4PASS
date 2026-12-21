// 2026-12-13：通过现有题库读取入口构造真题查询结果，供助手按提问读取四科资料。
// 2026-12-20：查询次数由助手领域协议提供，保留会话页当前使用的导出。
export { maxPracticeQueries } from "../domain/assistantSession";
// import { listeningRows, listeningPaperQuestionTypes, type ListeningDocument, type ListeningRow } from "../domain/listening";
// 2026-12-13：听力助手使用与题型视图一致的题型及逐题题号映射。
import { cambridgeIdentity, listeningRows, listeningRowQuestionTypes, listeningRowTypesByQuestion, listeningScene,
  type ListeningDocument, type ListeningRow } from "../domain/listening";
import { sceneForSection } from "../domain/listeningCatalog";
// 2026-12-21：使用交卷当时记录的题型，避免后期换题库改变历史统计。
import { listeningResultLabels } from "../domain/listeningExport";
import { SCORING_VERSION } from "../domain/scoring";
// import { mergeSpeakingTopics, speakingTopicId, type SpeakingTopic } from "../domain/speaking";
// 2026-12-20：话题链接保留所属季度视图，历年题地址保持原样。
import { mergeSpeakingTopics, speakingLink, speakingTopicId, type SpeakingTopic } from "../domain/speaking";
import { isSubmittedSpeakingSession, type SpeakingSession } from "../domain/speakingPractice";
// 2026-12-20：助手查询过期口语分析只返回需要更新的标识，不带旧报告正文。
import type { SpeakingAnalysis } from "../domain/speakingAnalysis";
// import { speakingReportCurrent } from "../domain/studyDiagnosis";
// 2026-12-20：按查询范围关联同一作答的有效分析，区分本机成绩、进行中反馈与正式提交。
// 2026-12-21：助手及学情按同一套证据规则读取批改。
// import { readingFeedback, speakingReportStatus, type ReadingAnalysis } from "../domain/studyDiagnosis";
import { readingFeedback, speakingReportStatus, writingFeedback, type ReadingAnalysis } from "../domain/studyDiagnosis";
// import type { ExamEntry, PassageHighlight, PracticeRecord, ReadingAnnotations, ReadingIndex } from "../domain/types";
// 2026-12-13：逐题判分用于题型成绩，区分目录的分组覆盖。
import type { AnswerResult, ExamEntry, PassageHighlight, PracticeRecord, ReadingAnnotations, ReadingIndex, ReadingWord } from "../domain/types";
// 2026-12-21：助手与词表使用同份本地复习次数。
import type { WordProgress } from "../domain/types";
import type { WritingAnalysis, WritingQuestion, WritingSubmission } from "../domain/writing";
// import { collectListeningCandidates, readListeningVocabulary } from "../domain/listeningVocabulary";
// 2026-12-19：助手从当前工作区重建听力词表，沿用当前词条修改与删除标记。
import { collectListeningCandidates, listeningState, listeningVocabularyWords, rebuildListeningWords } from "../domain/listeningVocabulary";
import { vocabularyEntries, type VocabularyEdit } from "../domain/vocabulary";
// import type { SessionAnalysisReport } from "../domain/aiTeacher/contracts";
// import { currentListeningReport, type SessionAnalysisReport } from "../domain/aiTeacher/contracts";
// 2026-12-20：助手仅查询已筛选的作答，学情先分页，词汇保留全部授权出处。
import type { ListeningReportFields } from "../domain/aiTeacher/contracts";
import { practiceReference, readPracticeNote } from "../domain/practiceNote";
// 2026-12-20：助手只依赖题源服务，查询范围和本轮读取缓存仍由 createPracticeReader 管理。
import { readAssistantListeningSection } from "./listeningBank";
import { readSpeakingCatalog } from "./speakingBank";
import { assistantPracticeData, assistantText, type AssistantPageContext } from "./assistantContext";
// 2026-12-19：阅读查询仅在题面版本一致时关联原文、题目和参考答案。
import { importedEntries, MAIN_BANK, readBankIndex, readingAsset, readingRecordsFor, type ImportedBank } from "./banks";
import { readingSourceHash, readingVersion } from "../domain/readingVersion";
import { desktop, errorText, type Document } from "./desktop";
import { readFolderCatalog } from "./folderBanks";
import { indexWritingQuestions, readWritingCatalog } from "./writingBank";

type Subject = "listening" | "reading" | "speaking" | "writing";
const subjects: Subject[] = ["listening", "reading", "speaking", "writing"];

// 2026-12-13：优先保留查询、题号与分页结果，长正文或旧报告不会使整轮发送失败。
export function boundPracticeResult(result: Record<string, unknown>) {
  const encoder = new TextEncoder();
  const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
  const limit = 55 * 1024;
  if (bytes(result) <= limit) return result;
  const omitted: string[] = [];
  const bounded: Record<string, unknown> = { omittedFields: omitted };
  const important = ["query", "itemId", "recordId", "subject", "title", "warnings", "transcript", "highlights", "rows"];
  const fields = [...new Set([...important, ...Object.keys(result)])];
  for (const key of fields) {
    if (!Object.hasOwn(result, key)) continue;
    const value = result[key];
    if (bytes({ ...bounded, [key]: value }) <= limit - 1500) bounded[key] = value;
    else omitted.push(key);
  }
  return bounded;
}

export interface PracticeQuery {
  kind: "progress" | "attempts" | "detail" | "notes" | "vocabulary" | "diagnosis";
  subject?: Subject | null;
  search?: string | null;
  category?: string | null;
  part?: string | null;
  // 2026-12-13：支持直接查询某种听力题型，并可同时限定场景。
  questionType?: string | null;
  from?: string | null;
  to?: string | null;
  recordId?: string | null;
  itemId?: string | null;
  noteId?: string | null;
  field?: string | null;
  offset?: number | null;
}

type ItemSource =
  | { kind: "listening"; row: ListeningRow }
  | { kind: "reading"; bankId: string; examId: string }
  | { kind: "speaking"; topic: SpeakingTopic }
  | { kind: "writing"; bankId: string; question: WritingQuestion };

interface Item {
  id: string;
  subject: Subject;
  title: string;
  part?: string;
  categories: string[];
  // questionTypes?: string[];
  // 2026-12-13：直接引用题库缓存的题型摘要。
  questionTypes?: readonly string[];
  route?: string;
  source?: ItemSource;
}

type RecordSource =
  | { kind: "objective"; record: PracticeRecord }
  | { kind: "speaking"; session: SpeakingSession }
  | { kind: "writing"; submission: WritingSubmission };

interface Attempt {
  id: string;
  item: Item;
  at: string;
  elapsedMs?: number;
  route?: string;
  source: RecordSource;
}

interface Bank {
  items: Item[];
  attempts: Attempt[];
  warnings?: string[];
}

const dateKey = (stamp: string) => {
  const date = new Date(stamp);
  if (Number.isNaN(date.valueOf())) return "";
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
};

const normalize = (value = "") => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const n = (value?: string | null) => normalize(value ?? "");
const link = (path: string, values: Record<string, string>) => `${path}?${new URLSearchParams(values)}`;
const clip = (value: string | undefined, length = 2000) => assistantText(value, length);
const clampOffset = (value: number | null | undefined) => Number.isSafeInteger(value) ? Math.max(0, value ?? 0) : 0;
const partNumber = (value?: string | null) => n(value).replace(/^(?:part|section|passage|task|p)/, "");
const readingId = (bankId: string, examId: string) => `reading:${bankId}:${examId}`;

function itemSummary(item: Item) {
  // return { itemId: item.id, subject: item.subject, title: item.title, part: item.part,
  // 2026-12-13：听力题目的编号只用于定位原题，进度维度使用场景和题型。
  return { itemId: item.id, subject: item.subject, title: item.title, part: item.subject === "listening" ? undefined : item.part,
    categories: item.categories, questionTypes: item.questionTypes, route: item.route };
}

function attemptSummary(attempt: Attempt) {
  const { source } = attempt;
  const score = source.kind === "objective" ? { points: source.record.points, possible: source.record.possible } : undefined;
  // return { ...itemSummary(attempt.item), recordId: attempt.id, submittedAt: attempt.at, elapsedMs: attempt.elapsedMs,
  return { ...itemSummary(attempt.item), recordId: attempt.id, elapsedMs: attempt.elapsedMs,
    ...(source.kind === "speaking" && !isSubmittedSpeakingSession(source.session) ? { updatedAt: attempt.at } : { submittedAt: attempt.at }),
    // route: attempt.route ?? attempt.item.route, score };
    // 2026-12-13：列表里的成绩属于整节，不能作为某一题型的得分。
    route: attempt.route ?? attempt.item.route, score, scoreScope: attempt.item.subject === "listening" ? "整节" : undefined };
}

function page<T>(items: T[], rawOffset?: number | null, size = 24, byteLimit = 24000) {
  const offset = clampOffset(rawOffset);
  const encoder = new TextEncoder();
  let remaining = byteLimit;
  const rows: T[] = [];
  for (const row of items.slice(offset, offset + size)) {
    remaining -= encoder.encode(JSON.stringify(row)).length + 1;
    if (remaining < 0 && rows.length) break;
    rows.push(row);
  }
  return { total: items.length, offset, nextOffset: offset + rows.length < items.length ? offset + rows.length : null, rows };
}

function matches(item: Item, query: PracticeQuery) {
  return (!query.itemId || item.id === query.itemId)
    && (!query.category || item.categories.some((category) => n(category) === n(query.category)))
    // && (!query.part || partNumber(item.part) === partNumber(query.part))
    // 2026-12-13：听力进度不受节序号影响，其余科目和具体题目查询沿用原筛选。
    && (!query.part || (item.subject === "listening" && query.kind === "progress") || partNumber(item.part) === partNumber(query.part))
    && (!query.questionType || (item.subject === "listening"
      && (item.questionTypes?.length ? item.questionTypes : ["未标注"]).includes(query.questionType)))
    && (!n(query.search) || [item.title, item.id, ...item.categories].some((value) => n(value).includes(n(query.search))));
}

function inDateRange(stamp: string, query: PracticeQuery) {
  if (!query.from && !query.to) return true;
  const day = dateKey(stamp);
  return Boolean(day && (!query.from || day >= query.from) && (!query.to || day <= query.to));
}

// function coverage(items: readonly Item[], attempts: Attempt[], axis: "科目" | "类目" | "Part/Task") {
// 2026-12-13：同一节可计入多个题型的覆盖范围，题型得分由实际判分的小题单独计算。
function coverage(items: readonly Item[], attempts: Attempt[], axis: "科目" | "类目" | "Part/Task" | "题型", questionType?: string | null) {
  const emptyScores = { attempts: 0, gradedAttempts: 0, points: 0, possible: 0 };
  type Scores = typeof emptyScores;
  const groups = new Map<string, Scores & { subject: Subject; label: string; total: number; practiced: number; archivedPracticed: number }>();
  const counts = new Map<string, Scores>();
  for (const { item, source } of attempts) {
    const result = counts.get(item.id) ?? { ...emptyScores };
    result.attempts++;
    if (source.kind === "objective" && typeof source.record.points === "number"
      && typeof source.record.possible === "number" && source.record.possible > 0) {
      // result.gradedAttempts++;
      // result.points += source.record.points;
      // result.possible += source.record.possible;
      // 2026-12-13：指定题型时，汇总分只纳入该题型的已判分小题。
      // 2026-12-21：传递原成绩用来区分新记录和需要兼容的旧记录。
      const record = source.record;
      // const scores = questionType ? (source.record.details ?? []).filter((answer) =>
      //   answer.possible > 0 && listeningAnswerType(item, answer) === questionType) : undefined;
      const scores = questionType ? (record.details ?? []).filter((answer) =>
        answer.possible > 0 && listeningAnswerType(item, answer, record) === questionType) : undefined;
      if (!scores || scores.length) {
        result.gradedAttempts++;
        result.points += scores ? scores.reduce((sum, { points }) => sum + points, 0) : source.record.points;
        result.possible += scores ? scores.reduce((sum, { possible }) => sum + possible, 0) : source.record.possible;
      }
    }
    counts.set(item.id, result);
  }
  function labels(item: Item) {
    if (axis === "科目") return [item.subject];
    // return axis === "类目" ? item.categories : [item.part ?? "未标注"];
    if (axis === "类目") return item.categories;
    if (axis === "题型") return item.subject === "listening" ? (item.questionTypes?.length ? item.questionTypes : ["未标注"]) : [];
    return item.subject === "listening" ? [] : [item.part ?? "未标注"];
  }
  function add(item: Item, available: boolean) {
    const scores = counts.get(item.id) ?? emptyScores;
    for (const label of new Set(labels(item))) {
      const id = JSON.stringify([item.subject, label]);
      const entry = groups.get(id) ?? { ...emptyScores, subject: item.subject, label, total: 0, practiced: 0, archivedPracticed: 0 };
      if (available) entry.total++;
      if (scores.attempts) {
        if (available) entry.practiced++;
        else entry.archivedPracticed++;
      }
      entry.attempts += scores.attempts;
      // entry.gradedAttempts += scores.gradedAttempts;
      // entry.points += scores.points;
      // entry.possible += scores.possible;
      // 2026-12-13：题型覆盖只计真题和交卷数量，避免重复分配整节的成绩。
      if (axis !== "题型") {
        entry.gradedAttempts += scores.gradedAttempts;
        entry.points += scores.points;
        entry.possible += scores.possible;
      }
      groups.set(id, entry);
    }
  }
  const availableIds = new Set(items.map(({ id }) => id));
  for (const item of items) add(item, true);
  const archived = new Map(attempts.filter(({ item }) => !availableIds.has(item.id)).map(({ item }) => [item.id, item]));
  for (const item of archived.values()) add(item, false);
  return [...groups.values()].sort((a, b) => b.attempts - a.attempts || a.label.localeCompare(b.label, "zh-CN"));
}

// 2026-12-13：旧判分格式可能将单选、多选或匹配合并为同一种控件。优先用同题源题号区分。
// 2026-12-21：仅已按新版保存的分类可以优先于索引。
// function listeningAnswerType(item: Item, answer: AnswerResult) {
function listeningAnswerType(item: Item, answer: AnswerResult, record: PracticeRecord) {
  const saved = listeningResultLabels.get(answer.type);
  if (saved && (record.raw as { scoringVersion?: string } | undefined)?.scoringVersion === SCORING_VERSION) return saved;
  const row = item.source?.kind === "listening" ? item.source.row : undefined;
  const typesByQuestion = listeningRowTypesByQuestion(row);
  if (Object.hasOwn(typesByQuestion, answer.questionId)) return typesByQuestion[answer.questionId];
  const catalogTypes = item.questionTypes ?? [];
  const kind = answer.type?.toLowerCase().replaceAll("_", "-") ?? "";
  if (catalogTypes.length === 1) return catalogTypes[0];
  if (kind.includes("diagram") || kind.includes("map-labelling")) return "地图";
  if (kind === "single-choice") return "单选";
  if (kind === "multi-choice" || kind === "listening-set") return "多选";
  if (kind === "multiple-choice") {
    const hasSingle = catalogTypes.includes("单选");
    const hasMulti = catalogTypes.includes("多选");
    return hasSingle === hasMulti ? "选择题（未区分）" : hasSingle ? "单选" : "多选";
  }
  if (/matching|classification/.test(kind)) return catalogTypes.includes("地图") ? "地图或匹配（未区分）" : "匹配";
  if (/fill|completion/.test(kind) && !catalogTypes.some((type) => type === "匹配" || type === "地图")) return "填空";
  return "未标注";
}

// function scoresByType(attempts: Attempt[]) {
//   const entries = new Map<string, { subject: Subject; type: string; graded: number; incorrect: number; points: number; possible: number }>();
// 2026-12-13：支持看单个场景内的题型结果，旧记录只在可辨认时归类。
function scoresByType(attempts: Attempt[], query: PracticeQuery, byScene = false) {
  const entries = new Map<string, { subject: Subject; type: string; scene?: string; graded: number; incorrect: number; points: number; possible: number }>();
  for (const { source, item } of attempts) {
    if (source.kind !== "objective") continue;
    for (const answer of source.record.details ?? []) {
      if (!(answer.possible > 0)) continue;
      // const type = answer.type || "未标注";
      // const key = JSON.stringify([item.subject, type]);
      // const result = entries.get(key) ?? { subject: item.subject, type, graded: 0, incorrect: 0, points: 0, possible: 0 };
      // 2026-12-21：题型对比与目录筛选使用相同的历史分类规则。
      // const type = item.subject === "listening" ? listeningAnswerType(item, answer) : answer.type || "未标注";
      const type = item.subject === "listening" ? listeningAnswerType(item, answer, source.record) : answer.type || "未标注";
      if (query.questionType && type !== query.questionType) continue;
      const scene = byScene ? item.categories[0] : undefined;
      const key = JSON.stringify([item.subject, scene, type]);
      const result = entries.get(key) ?? { subject: item.subject, type, scene, graded: 0, incorrect: 0, points: 0, possible: 0 };
      result.graded++;
      if (answer.points < answer.possible) result.incorrect++;
      result.points += answer.points;
      result.possible += answer.possible;
      entries.set(key, result);
    }
  }
  return [...entries.values()].sort((a, b) => b.incorrect - a.incorrect);
}

async function scanCatalogs<T extends { title: string }>(
  kind: "listening" | "reading", documents: Document<T>[], value: (catalog: NonNullable<ImportedBank["catalog"]>) => T,
) {
  const collection = kind === "reading" ? "banks" : "listening";
  const folders = (await desktop.bankFolders()).filter((folder) => folder.kind === kind);
  const indexed = new Map(documents.map((doc) => [doc.id, doc]));
  const warnings: string[] = [];
  for (const folder of folders) {
    try {
      const previous = indexed.get(folder.id)?.value as (T & { catalog?: ImportedBank["catalog"] }) | undefined;
      const { catalog } = await readFolderCatalog(folder, previous?.catalog);
      if (catalog) indexed.set(folder.id, { collection, id: folder.id, value: value(catalog) });
      else indexed.delete(folder.id);
    } catch (error) {
      warnings.push(`${folder.title}：${errorText(error)}`);
    }
  }
  return { documents: [...indexed.values()], warnings };
}

function objective(record: PracticeRecord, item: Item, route = item.route): Attempt {
  return { id: record.id, at: record.submittedAt, elapsedMs: record.elapsedMs, item, route, source: { kind: "objective", record } };
}

function archivedItem(subject: Subject, id: string, title: string, part?: string, category?: string): Item {
  return { subject, id, title, part, categories: [category || "未标注"] };
}

function listeningItem(row: ListeningRow): Item {
  const scene = row.scene ?? sceneForSection(row.book, row.test, row.section);
  // const questionTypes = row.source.type === "folder" ? row.source.entry.exportedListening?.questionTypes
  //   : listeningPaperQuestionTypes(row.source.part);
  // 2026-12-13：练习进度沿用题库表格的题型字段。
  const questionTypes = listeningRowQuestionTypes(row);
  return { subject: "listening", id: `listening:${row.id}`, title: row.title, part: String(row.section),
    categories: [scene || "未标注"], questionTypes, route: link("/listening", { section: row.id }), source: { kind: "listening", row } };
}

function readingItem(bankId: string, entry: ExamEntry): Item {
  return { id: readingId(bankId, entry.examId), subject: "reading", title: entry.title,
    part: partNumber(entry.category), categories: [entry.category], questionTypes: entry.questionTypes,
    route: `/reading/${encodeURIComponent(bankId)}/${encodeURIComponent(entry.examId)}`,
    source: { kind: "reading", bankId, examId: entry.examId } };
}

// 2026-12-13：每轮对话只加载被询问的资料，多步追问复用本轮的同一批读数。
export function createPracticeReader(currentPage?: () => AssistantPageContext | undefined) {
  let records: ReturnType<typeof desktop.records> | undefined;
  let listening: Promise<{ bank: Bank; rows: ListeningRow[] }> | undefined;
  let reading: Promise<{ bank: Bank; banks: Document<ImportedBank>[] }> | undefined;
  let speaking: Promise<Bank> | undefined;
  let writing: Promise<Bank> | undefined;
  let highlights: Promise<Document<PassageHighlight[]>[]> | undefined;
  let readingNotes: Promise<Document<ReadingAnnotations>[]> | undefined;
  let noteIndex: ReturnType<typeof desktop.listCourseNotes> | undefined;
  const getRecords = () => (records ??= desktop.records());
  const getHighlights = () => (highlights ??= desktop.documents<PassageHighlight[]>("listening-highlights"));

  async function loadListening() {
    const [catalog, records] = await Promise.all([
      desktop.documents<ListeningDocument>("listening").then((docs) =>
        scanCatalogs("listening", docs, (catalog): ListeningDocument => ({ title: catalog.title, catalog }))),
      getRecords(),
    ]);
    const rows = listeningRows(catalog.documents);
    const all = rows.map(listeningItem);
    const sourceIds = new Map<string, Item>();
    const canonical = new Map<string, Item>();
    const attempts: Attempt[] = [];
    const ordered = [...all].sort((a, b) => Number(b.source?.kind === "listening" && b.source.row.potentialPractice)
      - Number(a.source?.kind === "listening" && a.source.row.potentialPractice));
    for (const item of ordered) {
      if (item.source?.kind !== "listening") continue;
      const { row } = item.source;
      const key = row.book === undefined ? row.id : row.examId;
      // if (!canonical.has(key)) canonical.set(key, item);
      // 2026-12-13：同节有多份可作答题源时汇集其题型，一个正式编号仍只计一节。
      const preferred = canonical.get(key);
      if (!preferred) canonical.set(key, item);
      else if (row.potentialPractice && item.questionTypes?.length) {
        canonical.set(key, { ...preferred, questionTypes: [...new Set([...(preferred.questionTypes ?? []), ...item.questionTypes])] });
      }
      for (const examId of [row.examId, row.legacyExamId]) {
        // if (examId) sourceIds.set(JSON.stringify([row.bankId, examId]), item);
        // 2026-12-13：同一目录有重叠条目时保留优先排序的题源。
        if (examId) {
          const sourceId = JSON.stringify([row.bankId, examId]);
          if (!sourceIds.has(sourceId)) sourceIds.set(sourceId, item);
        }
      }
    }
    for (const record of records.filter(({ kind }) => kind === "listening")) {
      const original = sourceIds.get(JSON.stringify([record.bankId, record.examId]));
      const row = original?.source?.kind === "listening" ? original.source.row : undefined;
      const item = row ? canonical.get(row.book === undefined ? row.id : row.examId) ?? original : canonical.get(record.examId ?? "");
      // const resolved = item ?? archivedItem("listening", `listening:${record.bankId ?? ""}:${record.examId ?? record.id}`,
      //   record.title, undefined, record.category);
      // 2026-12-13：题源缺失的旧记录尽量从正式题名恢复场景，该记录的节序号不当成场景。
      const identity = !item ? cambridgeIdentity(record.title) : undefined;
      const scene = listeningScene(record.category) ?? sceneForSection(identity?.book, identity?.test, identity?.section);
      const resolved = item ?? archivedItem("listening", `listening:${record.bankId ?? ""}:${record.examId ?? record.id}`,
        record.title, undefined, scene);
      const replay = row && link("/listening", { section: row.id, mode: "result", attempt: record.id });
      // attempts.push(objective(record, original?.source ? { ...resolved, source: original.source } : resolved, replay));
      // 2026-12-13：按当次题源的小题分类，对比时才按同一正式试题去重。
      attempts.push(objective(record, original?.source ? { ...resolved, source: original.source,
        questionTypes: original.questionTypes?.length ? original.questionTypes : resolved.questionTypes } : resolved, replay));
    }
    const items = [...canonical.values()].filter(({ source }) => source?.kind === "listening" && source.row.potentialPractice);
    return { bank: { items, attempts, warnings: catalog.warnings }, rows };
  }

  async function loadReading() {
    const [catalog, indexResult, records] = await Promise.all([
      desktop.documents<ImportedBank>("banks").then((docs) =>
        scanCatalogs("reading", docs, (catalog) => ({ title: catalog.title, assets: {}, catalog }))),
      readBankIndex().then((index) => ({ index }), (error: unknown) => ({ warning: `内置阅读索引：${errorText(error)}` })),
      getRecords(),
    ]);
    const index: ReadingIndex | undefined = "index" in indexResult ? indexResult.index : undefined;
    const banks = catalog.documents;
    const items = (index?.entries ?? []).map((entry) => readingItem(MAIN_BANK, entry));
    for (const { id, value } of banks) {
      if (id === MAIN_BANK) continue;
      const pdfIds = new Set(value.catalog?.entries.filter(({ kind }) => kind === "pdf").map(({ examId }) => examId));
      items.push(...importedEntries(value).filter((entry) => !pdfIds.has(entry.examId)).map((entry) => readingItem(id, entry)));
    }
    const byId = new Map(items.map((item) => [item.id, item]));
    const matches = new Map<string, Item>();
    for (const bankId of [...banks.map(({ id }) => id).filter((id) => id !== MAIN_BANK), MAIN_BANK]) {
      for (const [examId, linked] of readingRecordsFor(bankId, records, index, banks)) {
        const item = byId.get(readingId(bankId, examId));
        if (item) for (const record of linked) {
          const existing = matches.get(record.id);
          if (!existing || record.bankId === bankId) matches.set(record.id, item);
        }
      }
    }
    const attempts = records.filter(({ kind }) => kind === "reading").map((record) => {
      const item = matches.get(record.id) ?? archivedItem("reading", readingId(record.bankId ?? "", record.examId ?? record.id),
        record.title, partNumber(record.category) || undefined, record.category);
      const route = item.route && link(item.route, { mode: "replay", record: record.id });
      return objective(record, item, route);
    });
    const warnings = "warning" in indexResult && indexResult.warning ? [...catalog.warnings, indexResult.warning] : catalog.warnings;
    return { bank: { items, attempts, warnings }, banks };
  }

  async function loadSpeaking(): Promise<Bank> {
    const [folders, entries] = await Promise.all([readSpeakingCatalog(), desktop.documents<SpeakingSession>("speaking-sessions")]);
    const items = mergeSpeakingTopics(folders.map(({ topics }) => topics)).map((topic): Item => ({
      subject: "speaking", id: `speaking:${speakingTopicId(topic)}`, title: topic.title, part: String(topic.part),
      categories: [topic.category || "未标注"], source: { kind: "speaking", topic },
      // route: link("/speaking", { part: String(topic.part), topic: speakingTopicId(topic) }),
      route: speakingLink(topic.part, "", speakingTopicId(topic), Boolean(topic.season)),
    }));
    const index = new Map(items.map((item) => [item.id, item]));
    // const attempts = entries.map(({ value }) => value).filter(isSubmittedSpeakingSession).map((session): Attempt => {
    const attempts = entries.map(({ value }) => value).filter((session) => session.messages.some(({ role }) => role === "user")).map((session): Attempt => {
      const id = `speaking:${session.topicId}`;
      const item = index.get(id) ?? archivedItem("speaking", id, session.title, String(session.part));
      return { id: session.id, item, at: session.updatedAt, elapsedMs: session.elapsedMs, source: { kind: "speaking", session } };
    });
    return { items, attempts, warnings: folders.flatMap(({ problems }) => problems) };
  }

  async function loadWriting(): Promise<Bank> {
    const [folders, entries] = await Promise.all([readWritingCatalog(), desktop.documents<WritingSubmission>("writing-submissions")]);
    const index = indexWritingQuestions(folders);
    const items = [...index.questions].map(([id, { bankId, question }]): Item => ({
      subject: "writing", id: `writing:${id}`, title: question.title, part: question.task,
      categories: [question.category || "未标注", ...question.topics], source: { kind: "writing", bankId, question },
      route: link("/writing-practice", { folder: bankId, question: question.file }),
    }));
    const byId = new Map(items.map((item) => [item.id, item]));
    const attempts = entries.map(({ value: submission }): Attempt => {
      const key = index.recordKey(submission) ?? `${submission.bankId ?? ""}:${submission.task}:${submission.questionId}`;
      const id = `writing:${key}`;
      const item = byId.get(id) ?? archivedItem("writing", id, submission.title, submission.task, submission.category);
      const route = item.route && `${item.route}&${new URLSearchParams({ submission: submission.id })}`;
      return { id: submission.id, item, route, at: submission.submittedAt, elapsedMs: submission.elapsedMs,
        source: { kind: "writing", submission } };
    });
    return { items, attempts, warnings: folders.flatMap(({ problems }) => problems) };
  }

  function load(subject: Subject): Promise<Bank> {
    switch (subject) {
      case "listening": return (listening ??= loadListening()).then(({ bank }) => bank);
      case "reading": return (reading ??= loadReading()).then(({ bank }) => bank);
      case "speaking": return (speaking ??= loadSpeaking());
      case "writing": return (writing ??= loadWriting());
    }
  }

  // async function listeningReport(id: string) {
  // // const { history } = await desktop.teacher.overview(id);
  // // return history.reports.find((report) => report.subject === "listening" && report.mode === "model");
  // const overview = await desktop.teacher.overview(id);
  // return { report: currentListeningReport(id, overview), stale: overview.stale };
  // }


  async function diagnosis(attempts: Attempt[], query: PracticeQuery) {
    // const [listeningStates, speakingReports, writingReports] = await Promise.allSettled([
    const [listeningStates, speakingReports, writingReports, readingReports] = await Promise.allSettled([
      attempts.some(({ item }) => item.subject === "listening") ? desktop.teacher.states() : {},
      attempts.some(({ item }) => item.subject === "speaking") ? desktop.documents<SpeakingAnalysis>("speaking-analyses") : [],
      attempts.some(({ item }) => item.subject === "writing") ? desktop.documents<WritingAnalysis>("writing-analyses") : [],
      attempts.some(({ item }) => item.subject === "reading") ? desktop.documents<ReadingAnalysis>("reading-analyses") : [],
    ]);
    // const warnings = [listeningStates, speakingReports, writingReports].flatMap((result, index) => result.status === "rejected"
    // ? [`${["听力", "口语", "写作"][index]}分析读取失败：${errorText(result.reason)}`] : []);
    const warnings = [listeningStates, speakingReports, writingReports, readingReports].flatMap((result, index) => result.status === "rejected"
      ? [`${["听力", "口语", "写作", "阅读"][index]}分析读取失败：${errorText(result.reason)}`] : []);
    const bySession = new Map((speakingReports.status === "fulfilled" ? speakingReports.value : []).map(({ value }) => [value.sessionId, value]));
    // const staleSessions = new Set(attempts.flatMap(({ id, source }) => {
    // const report = bySession.get(id);
    // return source.kind === "speaking" && report && !speakingReportCurrent(source.session, report) ? [id] : [];
    // }));
    const byReading = new Map((readingReports.status === "fulfilled" ? readingReports.value : [])
      .filter(({ id, value }) => id === value.recordId).map(({ id, value }) => [id, value]));
    const bySubmission = new Map((writingReports.status === "fulfilled" ? writingReports.value : []).map(({ value }) => [value.submissionId, value]));
    const states: Record<string, { hasReport: boolean }> = listeningStates.status === "fulfilled" ? listeningStates.value : {};
    const available = attempts.filter(({ id, item }) => item.subject === "listening" ? states[id]?.hasReport
      // : item.subject === "speaking" ? bySession.has(id) : item.subject === "writing" && bySubmission.has(id));
      : item.subject === "speaking" ? bySession.has(id) : item.subject === "reading" ? byReading.has(id) : bySubmission.has(id));
    const result = page(available.map(attemptSummary), query.offset, query.recordId ? 1 : 6);
    const listeningPage = result.rows.filter((row) => row.subject === "listening").map((row) => row.recordId);
    const selectedReports = await desktop.teacher.listeningReports(listeningPage, "assistant", true).catch(() => undefined);
    // const rows = await Promise.all(result.rows.map(async (summary) => {
    const rows = await Promise.all(result.rows.map(async (summary, index) => {
      const { source } = available[result.offset + index];
      const id = summary.recordId;
      if (summary.subject === "listening") {
        // const report = await listeningReport(id).catch(() => undefined);
        // return { ...summary, report: report && reportSummary(report) };
        // const selected = await listeningReport(id).catch(() => undefined);
        const selected = selectedReports?.get(id);
        return { ...summary, analysisNeedsRefresh: selected?.stale, report: selected?.report && reportSummary(selected.report) };
      }
      // if (summary.subject === "speaking" && staleSessions.has(id)) return { ...summary, analysisNeedsRefresh: true };
      // const report = summary.subject === "speaking" ? bySession.get(id) : bySubmission.get(id);
      if (summary.subject === "reading" && source.kind === "objective") {
        const report = byReading.get(id);
        return { ...summary, ...(report && readingFeedback(source.record, report)) };
      }
      if (source.kind === "speaking") {
        const report = bySession.get(id);
        const status = speakingReportStatus(source.session, report);
        return { ...summary, ...status, analysisNeedsRefresh: status.reportStatus === "报告过期",
          ...(status.reportStatus === "报告有效" && report
            ? { analysis: clip(report.content, 3000), createdAt: report.createdAt, model: report.model } : {}) };
      }
      const writing = bySubmission.get(id);
      // return { ...summary, analysis: clip(report?.content, 3000), createdAt: report?.createdAt, model: report?.model,
      // 2026-12-21：排除不可靠的分数，保留同次作文的教学反馈。
      // return { ...summary, analysis: clip(writing?.content, 3000), createdAt: writing?.createdAt, model: writing?.model,
      return { ...summary, analysis: clip(writing ? writingFeedback(writing) : undefined, 3000), createdAt: writing?.createdAt, model: writing?.model,
        spellingErrors: writing?.spellingErrors?.slice(0, 16) };
    }));
    return { ...result, rows, reportWarnings: warnings, eligibleAttempts: attempts.length,
      // message: "仅使用已有分析和批改。阅读题型正确率可查 progress。" };
      message: "仅使用已有分析和批改。localAccuracy 是阅读本机正确率，aiFeedback 是阅读 AI 反馈摘要。过期报告不提供正文。" };
  }

  async function detail(item: Item, attempt: Attempt | undefined, query: PracticeQuery) {
    const source = item.source;
    const record = attempt?.source.kind === "objective" ? attempt.source.record : undefined;
    const summary = attempt ? attemptSummary(attempt) : itemSummary(item);
    if (source?.kind === "listening") {
      const state = await listening;
      const [context, notes] = await Promise.all([
        readAssistantListeningSection(source.row, state?.rows ?? [], record),
        getHighlights(),
      ]);
      const ids = new Set([`transcript:${source.row.id}`, ...(record
        ? [`transcript-attempt:${record.id}`, `explanation-attempt:${record.id}`, `question:${record.id}`] : [])]);
      const { transcript, questionText, answerExplanations, structuredQuestions, questions, ...data } = context;
      const markDocs = notes.filter(({ id }) => ids.has(id));
      const questionId = record ? `question:${record.id}` : "";
      const marks = markDocs.flatMap(({ id, value }) =>
        value.map((mark) => ({ id, ...highlightSummary(mark) })));
      if (record?.questionHighlights && !markDocs.some(({ id }) => id === questionId)) {
        marks.push(...record.questionHighlights.map((mark) => ({ id: questionId, ...highlightSummary(mark) })));
      }
      const transcriptPage = page(transcript, query.field === "highlights" ? 0 : query.offset, 65, 16500);
      return { ...summary, ...data, questionText: clip(questionText, 5500),
        answerExplanations: answerExplanations?.map(({ section, text, questions }) => ({
          section, text: clip(text, 950), questions: questions?.map((question) => ({ ...question, text: clip(question.text, 600) })),
        })),
        questions: questions.map(({ text, ...group }) => ({ ...group, text: clip(text, 1200) })),
        structuredQuestions: structuredQuestions?.map((question) => ({ ...question, explanation: clip(question.explanation, 600) })),
        transcript: transcriptPage, highlights: page(marks, query.field === "highlights" ? query.offset : 0, 14, 5500),
        sourceEdition: record ? "题面、解析和原文取自当前可读题源，判分取自当次交卷。" : undefined };
    }
    if (source?.kind === "reading") {
      const state = await reading;
      // const asset = await readingAsset(source.bankId, source.examId, state?.banks ?? []).catch(() => undefined);
      const paper = await readingAsset(source.bankId, source.examId, state?.banks ?? []).catch(() => undefined);
      const asset = record && paper && (paper.resourceOnly || readingVersion(record, await readingSourceHash(paper.exam)) !== "match")
        ? undefined : paper;
      const notes = record ? (await (readingNotes ??= desktop.documents<ReadingAnnotations>("annotations")))
        .find(({ id }) => id === record.id)?.value ?? record.annotations : undefined;
      return { ...summary, ...assistantPracticeData(asset?.exam, record?.answers ?? {}, record, undefined, asset?.explanation),
        standardAnswers: asset?.exam.answerKey, notes: clip(notes?.notes, 4000),
        highlights: page((notes?.highlights ?? []).map(highlightSummary), query.offset, 20, 5500),
        markedQuestions: notes?.markedQuestions, sourceAvailable: Boolean(asset) };
    }
    if (source?.kind === "speaking" || attempt?.source.kind === "speaking") {
      const session = attempt?.source.kind === "speaking" ? attempt.source.session : undefined;
      const topic = source?.kind === "speaking" ? source.topic : undefined;
      return { ...summary, cueCard: clip(topic?.cueCard), questions: topic?.questions,
        conversation: page((session?.messages ?? []).map(({ content, ...message }) => ({ ...message, content: clip(content, 1800) })), query.offset, 14),
        sourceAvailable: Boolean(topic) };
    }
    if (source?.kind === "writing" || attempt?.source.kind === "writing") {
      const question = source?.kind === "writing" ? source.question : undefined;
      const submission = attempt?.source.kind === "writing" ? attempt.source.submission : undefined;
      return { ...summary, prompt: clip(question?.prompt.text), structuredChart: question?.visual,
        chartImages: question?.images.length, examples: page((question?.examples ?? []).map(({ band, text }) => ({ band, text: clip(text, 5000) })),
          query.offset, 2), answer: clip(submission?.answer, 8000), wordCount: submission?.wordCount, sourceAvailable: Boolean(question) };
    }
    return { ...summary, sourceAvailable: false, answers: record?.answers, questionResults: record?.details };
  }

  async function notes(query: PracticeQuery, references: ReadonlySet<string> = new Set()) {
    const { notes } = await (noteIndex ??= desktop.listCourseNotes());
    const entries = notes.filter(({ folder }) => folder === "做题笔记" || folder?.startsWith("做题笔记/"));
    if (query.noteId) {
      const entry = entries.find(({ id }) => id === query.noteId);
      if (!entry) return { rows: [], message: "做题笔记中找不到这个文档。" };
      const { text: content } = readPracticeNote((await desktop.readCourseNote(entry.id)).content);
      const offset = clampOffset(query.offset);
      const text = content.slice(offset, offset + 8500);
      return { ...entry, noteId: entry.id, text, offset, nextOffset: offset + text.length < content.length ? offset + text.length : null };
    }
    const search = query.search?.normalize("NFKC").trim().toLowerCase() ?? "";
    const scoped = Boolean(query.subject || query.itemId || query.recordId || query.part || query.category || query.from || query.to);
    const matches: { noteId: string; title: string; folder: string | null; match: string; excerpt?: string }[] = [];
    const unreadable: string[] = [];
    for (const entry of entries) {
      const result = { noteId: entry.id, title: entry.title, folder: entry.folder };
      if (!scoped && !search) {
        matches.push({ ...result, match: "目录" });
        continue;
      }
      try {
        const note = readPracticeNote((await desktop.readCourseNote(entry.id)).content);
        const related = note.references.some((reference) => references.has(reference));
        const at = search ? note.text.normalize("NFKC").toLowerCase().indexOf(search) : -1;
        const titleMatch = search && entry.title.normalize("NFKC").toLowerCase().includes(search);
        if (related || at >= 0 || titleMatch) {
          matches.push({ ...result, match: related ? "已关联题目" : "关键词匹配",
            excerpt: at >= 0 ? note.text.slice(Math.max(0, at - 150), at + search.length + 300)
              : related ? clip(note.text, 650) : undefined });
        }
      } catch {
        unreadable.push(entry.title);
      }
    }
    return { ...page(matches, query.offset), unreadable: unreadable.slice(0, 8),
      message: "明确关联与关键词匹配分别标注。日期筛选使用关联题目的作答日期，旧笔记可按题名检索。" };
  }

  async function vocabulary(query: PracticeQuery, attempts: Attempt[]) {
    const listeningRequested = !query.subject || query.subject === "listening";
    const readingRequested = !query.subject || query.subject === "reading";
    // const [savedReading, savedHighlights] = await Promise.all([
    // 2026-12-21：仅在获准查询听力词汇时合并对应词条的进度。
    // const [savedReading, savedHighlights, settings, edits] = await Promise.all([
    const [savedReading, savedHighlights, settings, edits, progress] = await Promise.all([
      readingRequested ? desktop.documents<ReadingWord>("reading-words") : [],
      listeningRequested ? getHighlights() : [],
      listeningRequested ? desktop.documents<unknown>("settings") : [],
      listeningRequested ? desktop.documents<VocabularyEdit>("vocabulary-edits") : [],
      listeningRequested ? desktop.documents<WordProgress>("vocabulary") : [],
    ]);
    const filtered = Boolean(query.part || query.category || query.itemId || query.recordId);
    // const candidates = listeningRequested ? collectListeningCandidates([], savedHighlights,
    // {}, attempts.flatMap(({ source }) => source.kind === "objective" && source.record.kind === "listening" ? [source.record] : []),
    // new Map((await listening)?.rows.map((row) => [row.id, row.title]))) : [];
    // const stored = listeningRequested ? readListeningVocabulary().words : [];
    const records = listeningRequested ? attempts.flatMap(({ source }) =>
      source.kind === "objective" && source.record.kind === "listening" ? [source.record] : []) : [];
    const states = records.length ? await desktop.teacher.states().catch(() => undefined) : undefined;
    const analyzed = records.filter(({ id }) => states?.[id]?.hasReport);
    const entries = [];
    const selected = await desktop.teacher.listeningReports(analyzed.map((record) => record.id), "vocabulary", true)
      .catch(() => undefined);
    for (const record of analyzed) {
      // const report = await listeningReport(record.id).catch(() => undefined);
      // const report = (await listeningReport(record.id).catch(() => undefined))?.report;
      const report = selected?.get(record.id)?.report;
      if (report) entries.push({ record, report });
    }
    const candidates = listeningRequested ? collectListeningCandidates(entries, savedHighlights, {}, records,
      new Map((await listening)?.rows.map((row) => [row.id, row.title]))) : [];
    // 2026-12-21：词表与助手共用同一个次数计算规则。
    // const words = rebuildListeningWords(candidates, listeningState(settings), new Date().toISOString());
    const words = rebuildListeningWords(candidates, listeningState(settings), new Date().toISOString(), progress);
    const stored = vocabularyEntries("listening", listeningVocabularyWords({ words }), edits)
      .map((entry) => ({ ...entry, ...entry.listening! }));
    const sourceTitles = new Set(attempts.map(({ item }) => n(item.title)));
    const readingSourceIds = new Set(attempts.flatMap(({ item, source }) => source.kind === "objective"
      && item.subject === "reading" ? [readingId(source.record.bankId ?? "", source.record.examId ?? ""), item.id] : []));
    const term = n(query.search);
    const rows = [
      ...stored.filter((word) => (!filtered || sourceTitles.has(n(word.sourceTitle))) && inDateRange(word.lastSeen, query))
        // 2026-12-21：明确区分出现次数与实际复习次数。
        // .map(({ word, sourceTitle, meaning, source, context, wrongAnswer, note, times, mastered, lastSeen }) =>
        .map(({ word, sourceTitle, meaning, source, context, wrongAnswer, note, times, mastered, reviews, countIsMinimum, nextReview, lastSeen }) =>
          ({ subject: "listening", word, sourceTitle, meaning: clip(meaning, 500), source, context: clip(context, 600), wrongAnswer,
            // note: clip(note, 500), times, mastered, lastSeen })),
            note: clip(note, 500), times, mastered, reviews, countIsMinimum, nextReview, lastSeen })),
      // ...candidates.filter((word) => !stored.some(({ word: saved, sourceTitle }) => n(saved) === n(word.word)
      // && sourceTitle === word.sourceTitle) && (!(filtered || query.from || query.to) || sourceTitles.has(n(word.sourceTitle))))
      // .map(({ word, sourceTitle, context, note }) => ({ subject: "listening", word, sourceTitle, source: "已标记高亮",
      // context: clip(context, 600), note: clip(note, 500) })),
      // 2026-12-19：高亮已进入同一重建结果，不追加被移除的原词。
      ...savedReading.map(({ value }) => value).filter((word) =>
        (!filtered || readingSourceIds.has(readingId(word.bankId, word.examId))) && inDateRange(word.savedAt, query))
        .map(({ word, title: sourceTitle, meaning, selectedText, savedAt }) =>
          ({ subject: "reading", word, sourceTitle, meaning: clip(meaning, 500), selectedText, savedAt })),
    ].filter(({ word, sourceTitle }) => !term || n(word).includes(term) || n(sourceTitle).includes(term));
    return { ...page(rows, query.offset, 30, 15000), message: "听力和阅读为已收录词或高亮提取。写作拼写证据见 diagnosis，口语词汇反馈见已有批改。" };
  }

  return async function queryPractice(query: PracticeQuery) {
    const notesOnly = query.kind === "notes" && (query.noteId || (!query.subject && !query.itemId && !query.recordId
      && !query.part && !query.category && !query.from && !query.to));
    if (notesOnly) return { query, ...(await notes(query)) };
    if (query.kind === "detail" && !query.recordId && !query.itemId && !query.search && !query.part && !query.category) {
      const focus = currentPage?.();
      if (focus && focus.module !== "notes" && (!query.subject || query.subject === focus.module)) {
        const { transcript, ...data } = focus.data;
        return { query, subject: focus.module, title: focus.title, attempt: focus.attempt, ...data,
          transcript: Array.isArray(transcript) ? page(transcript, query.offset, 65, 16500) : undefined };
      }
    }
    // const scope: Subject[] = query.subject ? [query.subject] : query.kind === "vocabulary" ? ["listening", "reading"] : subjects;
    // 2026-12-13：选择具体听力题型时只读取听力历史和题库。
    const scope: Subject[] = query.subject ? [query.subject] : query.questionType ? ["listening"]
      : query.kind === "vocabulary" ? ["listening", "reading"] : subjects;
    const settled = await Promise.allSettled(scope.map(load));
    const warnings = settled.flatMap((result, index) => result.status === "fulfilled"
      ? (result.value.warnings ?? []) : [`${scope[index]}：${errorText(result.reason)}`]).slice(0, 5).map((warning) => clip(warning, 350));
    const banks = settled.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    const items = banks.flatMap((bank) => bank.items).filter((item) => matches(item, query));
    const attempts = banks.flatMap((bank) => bank.attempts).filter((attempt) =>
      (attempt.source.kind !== "speaking" || query.kind === "diagnosis" || isSubmittedSpeakingSession(attempt.source.session)) &&
      matches(attempt.item, query.kind === "vocabulary" || query.kind === "notes" ? { ...query, search: undefined } : query)
      && (!query.recordId || attempt.id === query.recordId) && inDateRange(attempt.at, query))
      .sort((first, second) => Date.parse(second.at) - Date.parse(first.at));
    const info = { query, warnings };
    switch (query.kind) {
      case "detail": {
        const attempt = attempts[0];
        const item = query.recordId ? attempt?.item : items.find(({ id }) => id === query.itemId)
          ?? attempt?.item ?? (items.length === 1 ? items[0] : undefined);
        if (!item || (!query.recordId && !query.itemId && !query.search)) {
          return { ...info, message: "用进度或历史列表中的 itemId、recordId 定位详情。", ...page(items.map(itemSummary), 0, 10) };
        }
        return { ...info, ...(await detail(item, attempts.find(({ item: match }) => match.id === item.id), query)) };
      }
      case "attempts": return { ...info, ...page(attempts.map(attemptSummary), query.offset, 28) };
      case "diagnosis": return { ...info, ...(await diagnosis(attempts, query)) };
      case "vocabulary": return { ...info, ...(await vocabulary(query, attempts)) };
      case "notes": {
        const references = new Set<string>();
        for (const item of [...(query.recordId || query.from || query.to ? [] : banks.flatMap((bank) => bank.items)
          .filter((item) => matches(item, { ...query, search: undefined }))), ...attempts.map(({ item }) => item)]) {
          for (const reference of noteReferences(item)) references.add(reference);
        }
        return { ...info, ...(await notes(query, references)) };
      }
      case "progress": {
        const last = new Map<string, Attempt>();
        for (const attempt of attempts) if (!last.has(attempt.item.id)) last.set(attempt.item.id, attempt);
        // return { ...info, subjects: coverage(items, attempts, "科目"), categories: coverage(items, attempts, "类目"),
        //   parts: coverage(items, attempts, "Part/Task"), scoresByType: scoresByType(attempts),
        // 2026-12-13：听力按场景和题型出具进度与成绩，其他科目保留自己的分组。
        const typeCoverage = coverage(items, attempts, "题型")
          .filter(({ label }) => !query.questionType || label === query.questionType)
          .map(({ label, total, practiced, archivedPracticed, attempts }) => ({ type: label, total, practiced, archivedPracticed, attempts }));
        const parts = coverage(items, attempts, "Part/Task");
        return { ...info, subjects: coverage(items, attempts, "科目", query.questionType),
          categories: coverage(items, attempts, "类目", query.questionType),
          parts: parts.length ? parts : undefined, typeCoverage, scoresByType: scoresByType(attempts, query),
          listeningScoresBySceneAndType: scoresByType(attempts.filter(({ item }) => item.subject === "listening"), query, true),
          ...page(items.map((item) => ({ ...itemSummary(item), latest: last.has(item.id) ? attemptSummary(last.get(item.id)!) : null })),
            query.offset, 20, 11000),
          // counting: "total 为当前题库的可作答题目数。practiced 为其中已做题数，archivedPracticed 为缺少当前题源的已做题数。attempts 为正式作答次数，多标签类目可重叠。" };
          counting: "听力 total 和 practiced 按真题节数计算，attempts 为正式交卷次数，同节可以包含多个题型。scoresByType 按已判分的小题汇总，题目列表的 score 属于整节。archivedPracticed 为缺少当前题源的已练数量。" };
      }
    }
  };
}

function noteReferences(item: Item) {
  const source = item.source;
  if (source?.kind === "listening") {
    const { bankId, examId, legacyExamId } = source.row;
    return [examId, legacyExamId].filter((id): id is string => Boolean(id))
      .map((examId) => practiceReference({ kind: "listening", bankId, examId }));
  }
  if (source?.kind === "reading") return [practiceReference({ kind: "reading", bankId: source.bankId, examId: source.examId })];
  if (source?.kind === "speaking") return [practiceReference({ kind: "speaking", topicId: speakingTopicId(source.topic) })];
  if (source?.kind === "writing") return [practiceReference({ kind: "writing", bankId: source.bankId,
    task: source.question.task, questionId: source.question.id })];
  return [];
}

function highlightSummary(highlight: PassageHighlight) {
  return { blockId: highlight.blockId, quote: clip(highlight.text, 600), source: highlight.learning?.source,
    stage: highlight.learning?.stage, scope: highlight.learning?.scope, reasons: highlight.learning?.reasons,
    note: clip(highlight.learning?.note, 600), context: clip(highlight.learning?.context, 600),
    startOffset: highlight.start, endOffset: highlight.end };
}

// function reportSummary(report: SessionAnalysisReport) {
function reportSummary(report: ListeningReportFields["assistant"]) {
  // return { createdAt: report.createdAt, model: report.provenance.model,
  // return { reportId: report.reportId, version: report.version, createdAt: report.createdAt, model: report.provenance.model,
  // findings: report.findings.slice(0, 8), weaknesses: report.weaknesses.slice(0, 12), objective: report.facts.objective };
  return { reportId: report.reportId, version: report.version, createdAt: report.createdAt, model: report.model,
    findings: report.findings.slice(0, 8), weaknesses: report.weaknesses.slice(0, 12), objective: report.objective };
}
