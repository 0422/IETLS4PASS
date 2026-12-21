// 2026-11-19：以剑雅书号、Test 和 Section 识别听力条目，并保留自备题源的场景信息。
import type { FolderCatalog, LocalEntry } from "./bankSource";
// 2026-11-23：听力题面使用原有的文本范围结构记录高亮。
import type { Answers, PassageHighlight, PracticeRecord, ReadingExam } from "./types";
// 2026-12-13：题库和助手请求使用同一份听力题型定义。
// import practiceQuery from "../../shared/contracts/assistant/practice-query.json";
// 2026-12-13：原生 Node 验证也可以读取题型协议。
import practiceQuery from "../../shared/contracts/assistant/practice-query.json" with { type: "json" };

// 2026-11-20：统一听力题库的分类顺序，兼容含义对应的旧目录名和场景字段。
// 2026-11-29：按相近场景分组排列，方便在相邻类别间切换。
export const listeningScenes = [
  // 工作与职场
  "求职", "经营管理",
  // 校园与学术
  "新生入学", "图书馆", "作业讨论", "课题研究", "人文社科", "生物",
  // 出行与户外
  "地理", "旅游", "住宿", "运动",
  // 日常生活与服务
  "日常生活", "建筑环境", "健康医疗", "保险",
] as const;
export type ListeningScene = (typeof listeningScenes)[number];

const legacyListeningScenes = new Map<string, ListeningScene>([
  ["租房", "住宿"],
  ["改造建设", "建筑环境"],
  ["医疗", "健康医疗"],
]);
export const questionsPerSection = 10;

// 2026-11-20：每题可附带给详解页使用的解析文字。
interface ListeningQuestion { prompt: string; answer: string | string[]; options?: string[]; explanation?: string }
export interface ListeningPart { part: number; questions: ListeningQuestion[]; title?: string; scene?: string }
export interface ListeningPaper { title: string; parts: ListeningPart[]; sourceName?: string; scene?: string }
export type ListeningDocument = ListeningPaper | { title: string; catalog: FolderCatalog };

// 2026-11-29：听力目录按原卷顺序汇总题型，简单 JSON 的选项在作答页按单选显示。
// export type ListeningQuestionType = "填空" | "单选" | "多选" | "匹配" | "地图";
// 2026-12-13：目录分类、题型列和助手汇总使用相同的五类题型。
// export const listeningQuestionTypes = ["填空", "单选", "多选", "匹配", "地图"] as const;
// export type ListeningQuestionType = (typeof listeningQuestionTypes)[number];
export type ListeningQuestionType = keyof typeof practiceQuery.listeningQuestionTypes;
export const listeningQuestionTypes = Object.keys(practiceQuery.listeningQuestionTypes) as ListeningQuestionType[];

export function listeningPaperQuestionTypes(part: ListeningPart): ListeningQuestionType[] {
  return [...new Set<ListeningQuestionType>(part.questions.map(({ options }) => options?.length ? "单选" : "填空"))];
}

// 2026-12-13：用正式题号关联纸卷判分详情和目录题型。
export function listeningPaperTypesByQuestion(part: ListeningPart): Record<string, ListeningQuestionType> {
  return Object.fromEntries(part.questions.map(({ options }, index) =>
    [`q${(part.part - 1) * questionsPerSection + index + 1}`, options?.length ? "单选" : "填空"] as const));
}

export interface ListeningDraft {
  id: string;
  revision: number;
  bankId: string;
  examId: string;
  startedAt: string;
  elapsedMs: number;
  position: number;
  answers: Answers;
  // 2026-11-23：续做时恢复本节题面高亮，旧草稿可省略此字段。
  questionHighlights?: PassageHighlight[];
  listeningSourceHash?: string;
  // 2026-12-21：与作答快照一起恢复听音条件，避免退出后刷新单遍次数。
  playback?: ListeningPlayback;
}

// 2026-12-21：记录本节实际听音条件，区分自由训练和单遍训练，不推断整套模考成绩。
export interface ListeningPlayback {
  mode: "free" | "single";
  played: boolean;
  finished: boolean;
  paused: boolean;
  adjusted: boolean;
  manual: boolean;
  resumed: boolean;
}

export function initialPlayback(prior?: ListeningDraft): ListeningPlayback {
  return { mode: "free", played: false, finished: false, paused: false, adjusted: false, manual: false,
    ...prior?.playback, resumed: Boolean(prior) };
}

export type ListeningAction = "play" | "finish" | "pause" | "adjust" | "manual" | "free";
export function listeningAction(playback: ListeningPlayback, action: ListeningAction): ListeningPlayback {
  switch (action) {
    case "play":
      if (playback.finished && playback.mode === "single") return playback;
      return { ...playback, played: true, adjusted: playback.adjusted || playback.finished, finished: false };
    case "finish": return { ...playback, played: true, finished: true };
    case "pause": return playback.played && !playback.finished ? { ...playback, paused: true } : playback;
    case "adjust": return playback.mode === "single" ? playback : { ...playback, adjusted: true };
    case "manual": return { ...playback, manual: true };
    case "free": return { ...playback, mode: "free" };
  }
}

export function playbackOf(record: PracticeRecord) {
  const value = (record.raw as { playback?: ListeningPlayback } | undefined)?.playback;
  return record.kind === "listening" && (value?.mode === "free" || value?.mode === "single") ? value : undefined;
}

export function listeningConditions(value: ListeningPlayback) {
  return [value.mode === "single" ? "单遍练习" : "自由练习", value.resumed && "曾续做", value.manual && "自选音频",
    value.adjusted && "调过进度或重播", value.paused && "有暂停",
    value.finished ? "播放到结尾" : value.played ? "未播到结尾" : "本次未播放"].filter(Boolean).join(" · ");
}

const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every(text);
const fileTitle = (name: string) => name.replace(/\.(?:html?|json|pdf|mp3|m4a|wav|ogg|aac|flac|mp4)$/i, "");

export function cambridgeIdentity(name: string) {
  const match = /(?:剑雅|Cambridge(?:\s+IELTS)?)[ _-]*(\d{1,3})[ _-]*Test[ _-]*(\d{1,2})(?!\d)(?:[ _–—-]*(?:Section|Part|P)[ _-]*([1-4])(?!\d))?/i.exec(name);
  if (!match || !Number(match[1]) || !Number(match[2])) return undefined;
  const subtitle = fileTitle(name.slice(match.index + match[0].length)).replace(/^[\s_–—-]+/, "");
  return { book: Number(match[1]), test: Number(match[2]), section: match[3] ? Number(match[3]) : undefined, subtitle };
}

export function parseListeningPaper(value: unknown, name = "", exact = false): ListeningPaper {
  const input = object(value);
  const title = text(input.title) || fileTitle(name);
  const identity = cambridgeIdentity(name) ?? cambridgeIdentity(title);
  if (input.format !== "ietls4pass-listening-v1" || !title || !Array.isArray(input.parts) || input.parts.length < 1 || input.parts.length > 4) {
    throw new Error("听力 JSON 需要 ietls4pass-listening-v1 格式和 1 至 4 个 Section。");
  }
  const parts = input.parts.map((value): ListeningPart => {
    const part = object(value);
    if (typeof part.part !== "number" || !Number.isInteger(part.part) || part.part < 1 || part.part > 4
      || !Array.isArray(part.questions) || part.questions.length < 1 || part.questions.length > questionsPerSection
      || (exact && part.questions.length !== questionsPerSection)) {
      throw new Error("Section 编号需要在 1 至 4 之间，新导入的每个 Section 固定为 10 道题。");
    }
    return {
      part: part.part, title: text(part.title) || undefined, scene: text(part.scene) || undefined,
      questions: part.questions.map((value) => {
        const question = object(value);
        const prompt = text(question.prompt);
        const answer = question.answer;
        const options = question.options;
        if (!prompt || !(typeof answer === "string" ? text(answer) : strings(answer)) || (options !== undefined && !strings(options))) {
          throw new Error(`Section ${part.part} 的每题需填写题干和答案，选项需为字符串数组。`);
        }
        // 2026-11-20：读取可选的逐题解析，兼容原有题目文件。
        return { prompt, answer: answer as string | string[], options: options as string[] | undefined,
          explanation: text(question.explanation) || undefined };
      }),
    };
  });
  if (new Set(parts.map((part) => part.part)).size !== parts.length) throw new Error("听力 JSON 内的 Section 编号重复。");
  if (identity?.section && (parts.length !== 1 || parts[0].part !== identity.section)) {
    throw new Error(`文件名的 Section ${identity.section} 与 JSON 的 part 不一致。`);
  }
  return { title, parts: parts.sort((a, b) => a.part - b.part), sourceName: name || undefined, scene: text(input.scene) || undefined };
}

export function listeningScene(...values: (string | undefined)[]) {
  for (const value of values) {
    // 2026-11-20：目录名和已存的场景字段使用同一套分类名称。
    for (const part of value?.split(/[\\/]/) ?? []) {
      const name = part.trim();
      const scene = listeningScenes.find((candidate) => candidate === name) ?? legacyListeningScenes.get(name);
      if (scene) return scene;
    }
  }
  // 2026-11-19：未识别场景的题目只出现在「全部」。
  return undefined;
}

export interface ListeningRow {
  id: string;
  bankId: string;
  examId: string;
  legacyExamId?: string;
  title: string;
  subtitle?: string;
  scene?: string;
  section: number;
  book?: number;
  test?: number;
  potentialPractice: boolean;
  source: { type: "paper"; part: ListeningPart } | { type: "folder"; catalog: FolderCatalog; entry: LocalEntry };
}

// 2026-12-13：题型视图和原有题型列读取同一个题型摘要。
export function listeningRowQuestionTypes(row: ListeningRow): readonly ListeningQuestionType[] {
  return row.source.type === "paper" ? listeningPaperQuestionTypes(row.source.part)
    : row.source.entry.exportedListening?.questionTypes ?? [];
}

// 2026-12-13：按小题统计时优先使用明确的题号映射。
export function listeningRowTypesByQuestion(row?: ListeningRow): Readonly<Record<string, ListeningQuestionType>> {
  if (!row) return {};
  return row.source.type === "paper" ? listeningPaperTypesByQuestion(row.source.part)
    : row.source.entry.exportedListening?.questionTypesById ?? {};
}

function makeRow(bankId: string, label: string, subtitle: string, section: number, legacyExamId: string | undefined,
  scene: string | undefined, potentialPractice: boolean, source: ListeningRow["source"]): ListeningRow {
  const identity = cambridgeIdentity(label);
  const examId = identity ? `cambridge-${identity.book}-${identity.test}-${section}`
    : source.type === "folder" ? source.entry.examId : `section-${section}`;
  // 保留同一目录内来源独立的条目，续做只恢复原题源的作答。
  const sourceKey = source.type === "folder" ? source.entry.examId : `part-${section}`;
  const title = identity ? `剑雅${identity.book} Test ${identity.test}-Section ${section}` : `${label} · Section ${section}`;
  return { id: `${bankId}:${sourceKey}`, bankId, examId, legacyExamId, title,
    subtitle: identity?.subtitle || (cambridgeIdentity(subtitle) ? undefined : subtitle === label ? undefined : subtitle),
    section, book: identity?.book, test: identity?.test, scene, potentialPractice, source };
}

export function listeningRows(documents: { id: string; value: ListeningDocument }[]) {
  const rows = documents.flatMap(({ id, value }): ListeningRow[] => {
    if ("catalog" in value) return value.catalog.entries.map((entry) => {
      const file = entry.file ?? entry.pdf ?? entry.audio ?? "";
      const label = [file.split("/").at(-1), entry.title].find((part) => part && cambridgeIdentity(part)) ?? entry.title;
      const section = cambridgeIdentity(label)?.section ?? Number(entry.category.slice(1));
      // 2026-11-20：导出资料有录音时仍需独立检查做题数据。
      return makeRow(id, label, entry.title, section, entry.examId, listeningScene(entry.scene, file),
        entry.exportedListening?.hasQuestions ?? Boolean(entry.file), { type: "folder", catalog: value.catalog, entry });
    });
    const label = [value.sourceName, value.title].find((name) => name && cambridgeIdentity(name));
    return value.parts.map((part) => makeRow(id, label || part.title || value.title, part.title || value.title, part.part,
      value.parts.length === 1 ? id : undefined, listeningScene(part.scene, value.scene),
      part.questions.length === questionsPerSection, { type: "paper", part }));
  });
  return rows.sort((a, b) => (b.book ?? 0) - (a.book ?? 0) || (a.test ?? 0) - (b.test ?? 0) || a.section - b.section
    || a.title.localeCompare(b.title, "zh-CN"));
}

// 2026-11-20：顺序视图可单独定位同一节可播放的题源。
export function canListenToRow(row?: ListeningRow) {
  const source = row?.source;
  // return source?.type === "paper" || Boolean(source?.entry.audio || source?.entry.kind === "html");
  // 2027-01-11：独立录音仍可用于题库条目，索引无同目录音频也能进入精听。
  return source?.type === "paper" || Boolean(source?.entry.audio || source?.entry.kind === "html" || source?.entry.kind === "listening-json");
}

export function listeningExam(row: ListeningRow, part: ListeningPart): ReadingExam {
  const questions = part.questions.map((question, index) => [`q${(row.section - 1) * questionsPerSection + index + 1}`, question.answer] as const);
  return { examId: row.examId, meta: { title: row.title, category: "P1" }, passage: { blocks: [] },
    // 2026-12-21：仅结构化选项允许“A. 选项文本”匹配字母，避免影响相邻填空。
    scoringGroups: questions.map(([id], i) => ({ groupId: id, questionIds: [id], bodyHtml: "",
      kind: part.questions[i].options?.length ? "single_choice" : "fill-blank" })),
    questionGroups: [], answerKey: Object.fromEntries(questions), questionOrder: questions.map(([id]) => id) };
}

export function latestListeningResult(row: ListeningRow, records: PracticeRecord[]) {
  return records.find((record) => record.kind === "listening" && record.bankId === row.bankId
    && (record.examId === row.examId || (row.legacyExamId !== undefined && record.examId === row.legacyExamId))
    && record.possible === questionsPerSection && typeof record.points === "number" && Number.isInteger(record.points)
    && record.points >= 0 && record.points <= questionsPerSection);
}
