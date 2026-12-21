// 2026-12-20：练习页、回放和本轮助手查询共用听力题源读取、题号转换与补充原文。
import { baseName, legacyHtmlPaper, localImageRefs, parent, safeRelative } from "../domain/bankSource";
import { listeningExam, parseListeningPaper, questionsPerSection, type ListeningPart, type ListeningRow } from "../domain/listening";
// 2026-12-21：将打开的题面自带的逐题分类传给判分，避免用控件外观推测。
import { listeningPaperTypesByQuestion, type ListeningQuestionType } from "../domain/listening";
import { listeningExportImagePath, parseListeningExport, type ListeningAnswerPair, type ListeningExportBlock,
  type ListeningSentence } from "../domain/listeningExport";
import type { ListeningSourceRequest } from "../domain/aiTeacher/contracts";
import type { Answers, Explanation, PracticeRecord, ReadingExam } from "../domain/types";
import { assistantPracticeData, assistantText, type AssistantPageContext } from "./assistantContext";
import { desktop, errorText } from "./desktop";

export function sourceRequest(row: ListeningRow): ListeningSourceRequest {
  return {
    bankId: row.bankId, examId: row.examId, section: row.section,
    relative: row.source.type === "folder" ? row.source.entry.file : undefined,
  };
}

export interface SectionContent {
  // 2026-12-21：题型映射使用本次已读到的题面，避免使用过期目录索引。
  questionTypesById?: Record<string, ListeningQuestionType>;
  exam?: ReadingExam;
  part?: ListeningPart;
  graded: boolean;
  audio?: string;
  // 2027-01-11：用现有 JSON 或 HTML 声明关联可能尚未安装的音频。
  audioHint?: string;
  images?: Record<string, string>;
  problem?: string;
  // 2026-11-20：录音、题面预览和评分题目可以分别存在。
  transcript?: ListeningSentence[];
  questionText?: string;
  // 2026-11-20：题面无标准答案时仍可填写、暂停并保存草稿。
  practiceForm?: boolean;
  pairs?: ListeningAnswerPair[];
  // 2026-11-21：记录刷新后读取到的新版解析。
  explanation?: Explanation;
  // 2026-12-12：即使题面无法完整作答，也保留导出资料里可读的标准答案。
  answerKey?: Answers;
  sourceHash?: string;
  sourceToken?: string;
}

/* 2026-12-12：当前节原文随题面附带，无需先打开精听侧栏或定位到某句。
// 2026-12-08：从实际播放器位置选取当前句和相邻原文。
function assistantListeningExcerpt(source: SectionContent | undefined, time: number | undefined) {
  if (time === undefined || !source?.transcript) return undefined;
  const index = source.transcript.findIndex(({ start, end }) =>
    start !== undefined && end !== undefined && time >= start && time < end);
  if (index < 0) return undefined;
  return source.transcript.slice(Math.max(0, index - 1), index + 2).map(({ start, text }) => ({
    seconds: start, text: assistantText(text, 700),
  }));
}
*/

// function assistantListeningPage(row: ListeningRow, source: SectionContent, phase: string, position: number | undefined,
//   answers: Answers = {}, record?: PracticeRecord): AssistantPageContext {
// 2026-12-12：听力快照包含本节题面、标准答案、解析及可定位的逐句原文。
// function assistantListeningPage(row: ListeningRow, source: SectionContent, phase: string, position: number | undefined,
//   answers: Answers = {}, record?: PracticeRecord, supplement?: SectionContent): AssistantPageContext {
// 2026-12-13：保留快照具体字段类型，供真题查询逐句分页。
export function assistantListeningPage(row: ListeningRow, source: SectionContent, phase: string, position: number | undefined,
  // 2026-12-21：显式区分作答页和用户主动查询题库，避免交卷前把答案和原文附到当前页面。
  // answers: Answers = {}, record?: PracticeRecord, supplement?: SectionContent) {
  answers: Answers = {}, record?: PracticeRecord, supplement?: SectionContent, inProgress = false) {
  // 2026-12-12：主资料只有音频或 PDF 时，使用已匹配的同节导出题面。
  const exam = source.exam ?? supplement?.exam;
  const display = exam?.questionDisplayMap;
  const part = source.part ?? (source.exam ? undefined : supplement?.part);
  const explanation = source.explanation ?? supplement?.explanation;
  // 2026-12-12：同节导出答案只补缺，本页实际用于自动判分的答案优先。
  const answerKey = { ...supplement?.answerKey, ...supplement?.exam?.answerKey, ...source.answerKey, ...source.exam?.answerKey };
  const standardAnswers = record?.details?.length ? record.details.map(({ questionId, label, correctAnswer }) => ({
    id: questionId, question: label, answer: correctAnswer,
  })) : Object.entries(answerKey).map(([id, answer]) => ({
    id, question: display?.[id] ?? id.replace(/^q/, ""), answer,
  }));
  const data = {
    phase, section: row.section, positionSeconds: position,
    // ...assistantPracticeData(source.exam, answers, record, undefined, record ? source.explanation : undefined),
    // questionText: assistantText(source.questionText, 4000),
    ...assistantPracticeData(exam, answers, record, undefined, undefined, 2400),
    // structuredQuestions: source.part?.questions.slice(0, 12).map((question, index) => ({
    // 2026-12-12：可预览的同节题面也能提供题干、选项和解析。
    questionText: assistantText(source.questionText || (!source.exam ? supplement?.questionText : undefined), 8000),
    structuredQuestions: part?.questions.slice(0, 12).map((question, index) => ({
      number: (row.section - 1) * questionsPerSection + index + 1,
      // text: assistantText(question.prompt, 550),
      // options: question.options?.slice(0, 16).map((option) => assistantText(option, 100)),
      // explanation: record ? assistantText(question.explanation, 300) : undefined,
      text: assistantText(question.prompt, 1000),
      options: question.options?.map((option) => assistantText(option, 400)),
      // 2026-12-21：未交卷时只共享可见题面、选项和本人的输入。
      // explanation: assistantText(question.explanation, 1800),
      explanation: inProgress ? undefined : assistantText(question.explanation, 1800),
    })),
    // standardAnswers,
    // answerExplanations: explanation?.questionExplanations?.map((group) => ({
    standardAnswers: inProgress ? undefined : standardAnswers,
    answerExplanations: inProgress ? undefined : explanation?.questionExplanations?.map((group) => ({
      section: group.sectionTitle,
      text: assistantText(group.text, 5500),
      questions: group.items?.map((item) => ({
        question: item.questionNumber ?? item.questionId, text: assistantText(item.text, 1800),
      })),
    })),
    sourceIssue: source.problem,
  };
  // 2026-12-12：优先保留当前题源原文，在请求大小许可范围内按顺序附带整句和时间戳。
  // 2026-12-21：练习中不附带题库或补充来源里的完整听力稿。
  // const available = source.transcript?.length ? source.transcript : supplement?.transcript ?? [];
  const available = inProgress ? [] : source.transcript?.length ? source.transcript : supplement?.transcript ?? [];
  const transcript: ListeningSentence[] = [];
  const encoder = new TextEncoder();
  let remaining = 136 * 1024 - encoder.encode(JSON.stringify(data)).length;
  for (const sentence of available) {
    remaining -= encoder.encode(JSON.stringify(sentence)).length + 1;
    if (remaining < 0) break;
    transcript.push(sentence);
  }
  const transcriptStatus = !available.length ? "unavailable" : transcript.length === available.length ? "complete" : "partial";
  return {
    module: "listening", title: row.title,
    attempt: {
      kind: "listening", bankId: row.bankId, examId: row.examId,
      legacyExamId: row.legacyExamId, recordId: record?.id,
    },
    // 2026-12-21：明确提示助手不要在作答期间主动给出答案。
    // data: { ...data, transcript, transcriptStatus },
    data: { ...data, transcript, transcriptStatus: inProgress ? "作答中，仅提供方法提示，勿代答或查询答案与原文" : transcriptStatus },
  // };
  } satisfies AssistantPageContext;
}

function jsonSection(row: ListeningRow, part?: ListeningPart): SectionContent {
  // 2026-12-21：结构化 JSON 和导出卷共用同一判分入口。
  // return part ? { exam: listeningExam(row, part), part, graded: part.questions.length === questionsPerSection } : { graded: false };
  return part ? { exam: listeningExam(row, part), part, graded: part.questions.length === questionsPerSection,
    questionTypesById: listeningPaperTypesByQuestion(part) } : { graded: false };
}

// 2026-11-20：保留现有题面排版，构建阅读答题组件可复用的单选、多选和匹配控件。
function appendExportHtml(node: HTMLElement, html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  node.append(template.content);
}

// 2026-11-21：先匹配新版的 URL 到本地图片路径，再兼容旧版同名文件。
function exportedQuestionGroup(block: ListeningExportBlock, questionOrder: string[], imageFiles: ReadonlyMap<string, string>) {
  const template = document.createElement("template");
  template.innerHTML = block.html;
  const ids = new Set<string>();
  const groupIds = block.questionIds.filter((id) => questionOrder.includes(id));
  const select = (id: string, choices: { label: string; html: string }[]) => {
    const field = document.createElement("select");
    field.name = id;
    field.append(new Option("选择答案", ""));
    for (const { label, html } of choices) {
      const option = document.createElement("template");
      option.innerHTML = html;
      field.append(new Option(`${label}${html ? `. ${option.content.textContent?.trim() ?? ""}` : ""}`, label));
    }
    ids.add(id);
    return field;
  };

  if ((block.type === "201" || block.type === "202") && groupIds.length && block.choices.length) {
    const group = document.createElement("div");
    group.className = "listening-export-choices";
    for (const { label, html } of block.choices) {
      const option = document.createElement("label");
      const input = document.createElement("input");
      input.type = groupIds.length === 1 ? "radio" : "checkbox";
      input.name = groupIds.join("_");
      input.value = label;
      const caption = document.createElement("span");
      caption.dataset.listeningOption = "true";
      caption.append(`${label}. `);
      appendExportHtml(caption, html);
      option.append(input, caption);
      group.append(option);
    }
    template.content.append(group);
    groupIds.forEach((id) => ids.add(id));
  }

  if (block.type === "223" && block.labels.length) {
    groupIds.forEach((id, index) => {
      const item = block.choices[index];
      if (!item) return;
      const label = document.createElement("label");
      label.className = "listening-map-choice";
      const caption = document.createElement("span");
      caption.append(`${id.slice(1)}. `);
      appendExportHtml(caption, item.html);
      label.append(caption, select(id, block.labels.map((label) => ({ label, html: "" }))));
      template.content.append(label);
    });
  }

  if (block.type === "216" || block.type === "208") {
    // 2026-11-21：匹配题保留原题的共用选项，填答时可对照查看。
    if (block.type === "208" && block.choices.length) {
      const bank = document.createElement("div");
      if (block.heading) {
        const heading = document.createElement("strong");
        heading.textContent = block.heading;
        bank.append(heading);
      }
      const options = document.createElement("ul");
      for (const { label, html } of block.choices) {
        const option = document.createElement("li");
        option.dataset.listeningOption = "true";
        option.append(`${label}. `);
        appendExportHtml(option, html);
        options.append(option);
      }
      bank.append(options);
      template.content.prepend(bank);
    }
    const fields = [...template.content.querySelectorAll<HTMLInputElement>('input.input-item[type="text"][placeholder]')];
    fields.forEach((input, index) => {
      const id = block.blankIds[fields.length === block.blankIds.length ? index : Number(input.placeholder) - 1];
      if (!questionOrder.includes(id)) return;
      if (block.type === "208" && block.choices.length) input.replaceWith(select(id, block.choices));
      else {
        input.name = id;
        const pair = block.pairs.find(({ ids }) => Number(id.slice(1)) > 40 && ids[1] === id);
        input.placeholder = (pair?.ids[0] ?? id).slice(1);
        if (pair) input.setAttribute("aria-label", `第 ${input.placeholder} 题第二空`);
        ids.add(id);
      }
    });
  }
  // 2026-11-20：导出的题图网址只用于匹配用户已经放入目录的同名本地图片。
  for (const image of template.content.querySelectorAll("img")) {
    // 2026-11-21：导出图片位于 Section 对应的子目录，文件名可能与网址不同。
    const source = image.getAttribute("src") ?? "";
    const mapped = listeningExportImagePath(source, imageFiles);
    const filename = (mapped && safeRelative(mapped)) || source.match(/^https?:\/\/[^/]+\/[^?#]*?([^/?#]+)(?:[?#].*)?$/i)?.[1];
    if (filename) image.setAttribute("src", filename);
  }
  return { questionIds: [...ids], html: template.innerHTML,
    kind: block.type === "201" || block.type === "202" ? (groupIds.length > 1 ? "multi_choice" : "multiple_choice") : "fill-blank" };
}

// 2026-11-20：根据导出的题号生成答题页，完整覆盖十题时才开启草稿练习。
// 2026-11-21：将本节的题图映射传给所有题面和选项。
function exportedListeningExam(row: ListeningRow, blocks: ListeningExportBlock[], keys: Answers, file: string, files: string[],
  imageFiles: ReadonlyMap<string, string>) {
  const offset = (row.section - 1) * questionsPerSection;
  const questionOrder = Array.from({ length: questionsPerSection }, (_, index) => `q${offset + index + 1}`);
  // 2026-11-20：额外输入位参与保存，交卷时合并回所属的正式题号。
  const pairs = blocks.flatMap(({ pairs }) => pairs);
  questionOrder.push(...pairs.map(({ ids }) => ids[1]).filter((id) => Number(id.slice(1)) > 40));
  const found = new Set<string>();
  const images: Record<string, string> = {};
  const questionGroups = blocks.map((block, index) => {
    // 2026-11-21：先恢复导出图片路径，再沿用题库媒体读取。
    const { html, kind, questionIds } = exportedQuestionGroup(block, questionOrder, imageFiles);
    questionIds.forEach((id) => found.add(id));
    return { groupId: `export-${index}`, kind, questionIds,
      bodyHtml: localImageRefs(html, files, parent(file), images) };
  });
  // 2026-11-20：题面需要覆盖正式题号，评分另外检查每个填空位的答案。
  if (!questionOrder.every((id) => found.has(id))) return undefined;
  const exam: ReadingExam = { examId: row.examId, meta: { title: row.title, category: "P1" }, passage: { blocks: [] },
    questionGroups, questionOrder, answerKey: keys };
  return { exam, images, practiceForm: true, graded: questionOrder.every((id) => Boolean(keys[id])), pairs };
}

// 2026-11-28：用后端捕获的相同字节呈现题面，题源证据读取失败时仍可正常练习。
export async function loadSection(row: ListeningRow, teacherEnabled = false): Promise<SectionContent> {
  const opened = teacherEnabled ? await desktop.teacher.openListeningSource(sourceRequest(row)).catch(() => undefined) : undefined;
  const receipt = opened && { sourceHash: opened.sourceHash, sourceToken: opened.token };
  if (row.source.type === "paper") {
    if (opened) {
      try {
        const part = parseListeningPaper(JSON.parse(opened.text.replace(/^\uFEFF/, "")), row.title).parts
          .find((item) => item.part === row.section);
        if (part) return { ...jsonSection(row, part), ...receipt };
      } catch { /* 兼容原有题源。 */ }
    }
    return jsonSection(row, row.source.part);
  }
  const { catalog, entry } = row.source;
  // if (!entry.file) return { graded: false, audio: entry.audio };
  // 2027-01-11：音频提示也适用于只有 PDF 的题源。
  if (!entry.file) return { graded: false, audio: entry.audio, audioHint: entry.audioHint };
  try {
    const text = (opened?.text ?? await desktop.bankText(catalog.folderId, entry.file)).replace(/^\uFEFF/, "");
    if (entry.kind === "listening-json" || entry.file.toLowerCase().endsWith(".json")) {
      // 2026-11-20：导出题源沿用本地媒体，不从 JSON 请求网络地址。
      const data: unknown = JSON.parse(text);
      if (entry.exportedListening) {
        const exported = parseListeningExport(data, row.title);
        if (!exported) throw new Error("听力导出资料与该 Section 不匹配。");
        // 2026-11-21：新版题源的图片与解析跟随本节读入。
        const practice = !exported.part && exported.questionBlocks.length
          ? exportedListeningExam(row, exported.questionBlocks, exported.keys, entry.file, catalog.files, exported.imageFiles) : undefined;
        // return { ...jsonSection(row, exported.part), ...practice, ...receipt, audio: entry.audio,
        // 2027-01-11：导出资料的音频文件名在原目录无音频时仍可匹配外置目录。
        // return { ...jsonSection(row, exported.part), ...practice, ...receipt, audio: entry.audio, audioHint: exported.audioFile,
        //   transcript: exported.transcript, questionText: exported.questionText, explanation: exported.explanation };
        // 2026-12-12：独立保留可用于资料预览和助手引用的答案。
        return { ...jsonSection(row, exported.part), ...practice, ...receipt, audio: entry.audio, audioHint: exported.audioFile,
          // 2026-12-21：复用目录解析器已识别的地图、匹配和选择题分类。
          questionTypesById: exported.questionTypesById,
          transcript: exported.transcript, questionText: exported.questionText, explanation: exported.explanation, answerKey: exported.keys };
      }
      const source = parseListeningPaper(data, baseName(entry.file));
      // return { ...jsonSection(row, source.parts.find((part) => part.part === row.section)), ...receipt, audio: entry.audio };
      // 2027-01-11：普通题库 JSON 可用 audioFile 指定录音。
      const audioFile = (data as { audioFile?: unknown } | null)?.audioFile;
      return { ...jsonSection(row, source.parts.find((part) => part.part === row.section)), ...receipt,
        audio: entry.audio, audioHint: typeof audioFile === "string" ? audioFile : entry.audioHint };
    }
    // const { exam, graded, media, audio } = legacyHtmlPaper(text, entry, catalog.files, "listening");
    // return { exam, graded: graded && exam.questionOrder.length === questionsPerSection, ...receipt, audio, images: media };
    // 2027-01-11：旧 HTML 播放路径继续支持同目录与外置目录。
    const { exam, graded, media, audio, audioHint } = legacyHtmlPaper(text, entry, catalog.files, "listening");
    return { exam, graded: graded && exam.questionOrder.length === questionsPerSection, ...receipt, audio, audioHint, images: media };
  } catch (error) {
    return { graded: false, audio: entry.audio, problem: errorText(error) };
  }
}

// 2026-12-13：题库助手复用作答页的题面、解析和完整逐句原文。
export async function readAssistantListeningSection(row: ListeningRow, rows: readonly ListeningRow[], record?: PracticeRecord) {
  const source = await loadSection(row);
  const needsSupplement = !source.transcript?.length || (!source.explanation
    && !source.part?.questions.some((question) => question.explanation));
  const alternate = needsSupplement && row.book !== undefined && row.test !== undefined
    ? rows.find((candidate) => candidate.id !== row.id && candidate.book === row.book
      && candidate.test === row.test && candidate.section === row.section
      && candidate.source.type === "folder" && candidate.source.entry.exportedListening)
    : undefined;
  const supplement = alternate ? await loadSection(alternate) : undefined;
  const data = assistantListeningPage(row, source, record ? "回放" : "题库资料", undefined, record?.answers, record, supplement).data;
  const transcript = source.transcript?.length ? source.transcript : supplement?.transcript ?? [];
  return { ...data, transcript, transcriptStatus: transcript.length ? "complete" : "unavailable" };
}
