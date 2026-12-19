// 2026-11-29：单节作答以本机草稿恢复，交卷后在同一页展示答案并可打开精听侧栏。
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
// 2026-11-20：独立呈现听力播放、进度和音量控制。
// 2026-11-27：右侧精听由同一个耳机按钮展开和收起。
import { FileAudio, Headphones, Pause, Play, Volume2 } from "lucide-react";
// 2026-11-23：题面渲染后按已保存的文字范围恢复高亮。
// 2026-11-27：为精听工具栏按钮关联右侧面板。
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
// 2026-11-20：做题操作与播放控件共用一行。
import type { PointerEvent as ReactPointerEvent, ReactNode, RefObject } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
// 2026-11-20：导出题面中的题图通过现有本地资源映射读取。
// 2026-11-21：题图映射仅使用本机题库中的相对路径。
// import { baseName, legacyHtmlPaper, localImageRefs, parent, safeRelative } from "../domain/bankSource";
// 2027-01-11：题目读取只生成相对音频候选，播放器独立查找录音。
import { baseName, legacyHtmlPaper, listeningAudioPaths, localImageRefs, parent, safeRelative } from "../domain/bankSource";
import { listeningExam, parseListeningPaper, questionsPerSection } from "../domain/listening";
import type { ListeningDraft, ListeningPart, ListeningRow } from "../domain/listening";
// 2026-11-20：直接读取导出题源的逐句时间轴和题面。
// 2026-11-20：交卷时按导出题号评分，包括同一题号下的成对填空。
// 2026-11-21：从导出数据恢复题图文件名与解析。
import { listeningExportImagePath, parseListeningExport, scoreListeningExport } from "../domain/listeningExport";
// 2026-11-20：使用导出题组的实际题号绑定填空、选项和地图标记。
import type { ListeningAnswerPair, ListeningExportBlock, ListeningSentence } from "../domain/listeningExport";
// 2026-11-20：共享多选也按选满数量计算作答状态。
// 2026-11-27：按交卷时的评分和选项匹配结果还原错题颜色。
// 2026-11-29：交卷后的正确答案使用与答案对比相同的文本规则。
import { answerText, answeredReadingQuestions, answersMatch } from "../domain/scoring";
// 2026-12-10：交卷结果使用独立的听力判分视图。
import { ListeningAnswerReview, listeningOutcome, type ListeningScore } from "./ListeningReview";
// 2026-12-12：听力侧栏复用写作的 Markdown 笔记选择和编辑交互。
import { NoteEditorPanel, NotePicker, PracticeNoteButton, useNoteEditor } from "./notes/NoteEditor";
// 2026-11-21：详解及交卷结果使用同一份题目解析。
// 2026-11-23：听力题面和阅读原文共享文字范围结构。
import type { AnswerResult, Answers, Explanation, PassageHighlight, PracticeRecord, ReadingExam } from "../domain/types";
// import { desktop, documentsKey, errorText, recordsKey } from "../services/desktop";
// 2027-01-11：独立录音查询仅在桌面本机协议可用时运行。
import { desktop, desktopAvailable, documentsKey, errorText, recordsKey } from "../services/desktop";
import { listeningAudioKey, resourceFile } from "../services/resourceDirectories";
// 2026-12-10：离页和关窗时保留当前听力作答与播放进度。
import { registerWorkspaceWriter, trackWorkspaceWrite } from "../services/workspaceWrites";
// 2026-12-08：为助手提供听力题面、作答及播放位置附近的原文。
import { assistantPracticeData, assistantText, useAssistantPageContext } from "../services/assistantContext";
import type { AssistantPageContext } from "../services/assistantContext";
import type { Document } from "../services/desktop";
import { useFolderMedia } from "../services/folderBanks";
// 2026-11-23：PDF 打开组件独立于已移除的旧目录面板。
import { LocalPdf } from "./LocalPdf";
import { ReadingPaper } from "./reading/ReadingPaper";
// 2026-11-27：题面和原文共用高亮工具，回看单独保存批注。
import type { AnswerFeedback } from "./reading/ReadingPaper";
import { ListeningHighlightActions, ListeningHighlightNotes, ListeningPracticeHighlights, useListeningHighlightPaint, useSavedListeningHighlights } from "./ListeningHighlights";
// 2026-11-28：实际打开的听力题源与本次作答、批注和报告共享版本。
import { ListeningAnalysisPanel, sourceRequest, useListeningTeacher } from "./aiTeacher/ListeningTeacher";
import type { MarkContext } from "../domain/aiTeacher/listeningMarks";
// 2026-11-29：旧题库通用高亮移植到本次练习笔记时补齐学习标注元数据。
import { newListeningMark } from "../domain/aiTeacher/listeningMarks";
// 2026-11-27：精听面板和题面工具栏共用原文选区及批注状态。
import type { ListeningHighlightTarget } from "./ListeningHighlights";
import { formatClock, usePracticeClock } from "./reading/usePracticeClock";

interface SectionContent {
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
function assistantListeningPage(row: ListeningRow, source: SectionContent, phase: string, position: number | undefined,
  answers: Answers = {}, record?: PracticeRecord, supplement?: SectionContent) {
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
      explanation: assistantText(question.explanation, 1800),
    })),
    standardAnswers,
    answerExplanations: explanation?.questionExplanations?.map((group) => ({
      section: group.sectionTitle,
      text: assistantText(group.text, 5500),
      questions: group.items?.map((item) => ({
        question: item.questionNumber ?? item.questionId, text: assistantText(item.text, 1800),
      })),
    })),
    sourceIssue: source.problem,
  };
  // 2026-12-12：优先保留当前题源原文，在请求大小许可范围内按顺序附带整句和时间戳。
  const available = source.transcript?.length ? source.transcript : supplement?.transcript ?? [];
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
    data: { ...data, transcript, transcriptStatus },
  // };
  } satisfies AssistantPageContext;
}

function jsonSection(row: ListeningRow, part?: ListeningPart): SectionContent {
  return part ? { exam: listeningExam(row, part), part, graded: part.questions.length === questionsPerSection } : { graded: false };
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
async function loadSection(row: ListeningRow, teacherEnabled = false): Promise<SectionContent> {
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

// 2026-11-27：作答和历史回看共用题源与精听资源。
// export function ListeningSection({ row, draft, mode, back, result, intensiveRow }: {
//   row: ListeningRow; draft?: ListeningDraft; mode: string; back: string; result?: PracticeRecord; intensiveRow: ListeningRow;
// 2026-12-12：在当前题源没有原文时，助手可使用已匹配的同一节原文。
export function ListeningSection({ row, draft, mode, back, result, intensiveRow, assistantTranscriptRow }: {
  row: ListeningRow; draft?: ListeningDraft; mode: string; back: string; result?: PracticeRecord; intensiveRow: ListeningRow;
  assistantTranscriptRow?: ListeningRow;
}) {
  const teacher = useListeningTeacher();
  const teacherEnabled = teacher.data?.enabled === true;
  const query = useQuery({ queryKey: ["listening-asset", row.bankId, row.id, teacherEnabled],
    queryFn: () => loadSection(row, teacherEnabled), enabled: !teacher.isLoading });
  // 2026-12-12：在题源确定后预读同节原文和解析，附带入口等待资料读取完成。
  const transcriptRow = query.data && (!query.data.transcript?.length || (!query.data.explanation
    && !query.data.part?.questions.some((question) => question.explanation))) ? assistantTranscriptRow : undefined;
  const assistantTranscript = useQuery({ queryKey: ["listening-asset", transcriptRow?.bankId, transcriptRow?.id, teacherEnabled],
    queryFn: transcriptRow ? () => loadSection(transcriptRow, teacherEnabled) : skipToken });
  const assistantReady = !assistantTranscript.isLoading;
  // 2026-11-20：从续做页也能重开本节，复用开始答题时替换草稿的流程。
  const [restartRequested, setRestartRequested] = useState(false);
  // 2026-12-10：题源丢失或已更换时，回看仍可展示原始判分，不套用当前题面。
  // if (result && (query.error || (query.data && result.listeningSourceHash && result.listeningSourceHash !== query.data.sourceHash))) {
  // 2026-12-12：题源无法核验时，助手和页面一样只使用交卷存档的判分。
  // const sourceUnavailable = query.error || (query.data && result?.listeningSourceHash && result.listeningSourceHash !== query.data.sourceHash);
  // 2026-12-12：回看分别说明资料读取失败、题面版本无法核对和已确认的版本差异。
  let reviewSourceProblem = query.error ? "原题资料暂不可用。" : undefined;
  if (!reviewSourceProblem && query.data && result?.listeningSourceHash && result.listeningSourceHash !== query.data.sourceHash) {
    reviewSourceProblem = query.data.sourceHash ? "当前题库题面与交卷时的版本不同。" : "暂时无法核对当前题库题面与交卷时的版本。";
  }
  // useAssistantPageContext(result && sourceUnavailable ? "听力" : undefined, () => result && assistantListeningPage(row,
  //   { graded: false, problem: "原题资料暂不可用或题源版本与交卷记录不一致。" }, "回放", undefined,
  //   savedListeningAnswers(result), result));
  // 2026-12-12：回看页与助手对同一题源使用一致的提示。
  useAssistantPageContext(result && reviewSourceProblem ? "听力" : undefined, () => result && assistantListeningPage(row,
    { graded: false, problem: reviewSourceProblem }, "回放", undefined,
    savedListeningAnswers(result), result));
  // if (result && sourceUnavailable) {
  // 2026-12-12：题面暂不可回看时，明确显示交卷记录的作答和得分来源。
  if (result && reviewSourceProblem) {
    return <section className="listening-section exercise-page">
      <Link className="button secondary back-link" to={back}>返回听力题库</Link>
      {/* <p className="notice" role="status">{query.error ? "原题资料暂不可用。" : "当前题源与交卷时的版本无法匹配。"}以下为交卷时保存的判分。</p> */}
      {/* 2026-12-12：明确题面不可用的原因与仍可回看的交卷信息。 */}
      <p className="notice" role="status">{reviewSourceProblem}以下作答和得分来自交卷记录。</p>
      <p className="muted">得分 {result.points ?? "—"} / {result.possible ?? "—"}</p>
      <ListeningAnswerReview record={result} />
      <ol>{result.details?.map((detail) => <li key={detail.questionId}>
        第 {detail.label} 题 · 你的答案 {answerText(detail.userAnswer)} · {detail.points} / {detail.possible}
      </li>)}</ol>
    </section>;
  }
  if (query.error) return <p className="notice danger" role="alert">{errorText(query.error)}</p>;
  if (!query.data) return <p className="muted">正在读取听力资料…</p>;
  // 2026-11-29：历史回看独立挂载，读取上次交卷的快照。
  // if (result) return <ListeningResultPage row={row} source={query.data} back={back} record={result} intensiveRow={intensiveRow} />;
  // 2026-12-12：回看、资料预览和作答使用同一规则补足原文。
  const assistantSource = assistantTranscript.data;
  if (result) return <ListeningResultPage row={row} source={query.data} back={back} record={result} intensiveRow={intensiveRow}
    assistantReady={assistantReady} assistantSource={assistantSource} />;
  // 2026-11-29：答案和解析只在交卷后展示，不再提供独立的标准答案页面。
  // 2026-11-20：已识别完整答题位的导出表格可先做草稿练习。
  if (!(query.data.graded || query.data.practiceForm) || !query.data.exam) {
    // return <ListeningReference row={row} source={query.data} back={back} />;
    // 2026-12-12：仅有资料预览时也可向助手附带本节已有资料。
    return <ListeningReference row={row} source={query.data} back={back} assistantReady={assistantReady} assistantSource={assistantSource} />;
  }
  // return <SectionAttempt key={restartRequested ? "restart" : "attempt"} row={row} source={query.data} exam={query.data.exam}
  //   prior={draft} restart={mode === "restart" || restartRequested} onRestart={() => setRestartRequested(true)} back={back} />;
  // 2026-12-12：作答时附带当前题面和已读取的原文。
  return <SectionAttempt key={restartRequested ? "restart" : "attempt"} row={row} source={query.data} exam={query.data.exam}
    prior={draft} restart={mode === "restart" || restartRequested} onRestart={() => setRestartRequested(true)} back={back}
    assistantReady={assistantReady} assistantSource={assistantSource} />;
}

// 2026-11-21：优先展示新版导出解析，兼容旧 JSON 的逐题说明。
function listeningExplanation(source: SectionContent, details: AnswerResult[]): Explanation {
  if (source.explanation) return source.explanation;
  return { questionExplanations: details.flatMap(({ label }, index) => {
    const text = source.part?.questions[index]?.explanation;
    return text ? [{ sectionTitle: `第 ${label} 题`, text }] : [];
  }) };
}

// 2026-11-29：交卷后统一在题面下方展示答题情况、正确答案和解析。
function useLocalFileUrl(file?: File) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const current = file && URL.createObjectURL(file);
    setUrl(current);
    return () => { if (current) URL.revokeObjectURL(current); };
  }, [file]);
  return url;
}

// 2026-11-20：播放条、时间和音量与做题操作同排，精听可以同步原文。
// 2026-11-21：做题时在播放器内同时展示题名和作答计时。
// 2026-11-27：播放器开始播放时通知并排的另一条音轨暂停。
// 2026-11-29：共用播放器时把语速和循环控件放在页面播放条上。
function ListeningMedia({ row, source, player, position = 0, compact = false, preferences = false, onPause, onPlay, onPosition, actions, playbackLocked, attemptElapsedMs }: {
  row: ListeningRow; source: SectionContent; player: RefObject<HTMLAudioElement>; position?: number;
  onPause?: () => void; onPlay?: () => void; onPosition?: (time: number) => void; actions?: ReactNode; playbackLocked?: boolean;
  attemptElapsedMs?: number; compact?: boolean; preferences?: boolean;
}) {
  const [audio, setAudio] = useState<File>();
  const [rate, setRate] = useState(1);
  const [repeat, setRepeat] = useState(false);
  // const nativeMedia = useFolderMedia(row.bankId, source.audio ? { audio: source.audio } : undefined);
  // const file = useLocalFileUrl(audio) ?? nativeMedia.urls?.audio;
  // 2027-01-11：优先探测独立音频目录，已有题库同目录音频仍可作为回退。
  const entry = row.source.type === "folder" ? row.source.entry : undefined;
  const paths = listeningAudioPaths(row.examId, entry?.file ?? entry?.pdf, source.audioHint, source.audio);
  const external = useQuery({ queryKey: [...listeningAudioKey, row.id, paths], enabled: desktopAvailable() && paths.length > 0,
    retry: false, refetchOnMount: "always", queryFn: async ({ signal }) => {
      for (const path of paths) {
        const url = resourceFile("listening-audio", path);
        const response = await fetch(url, { method: "HEAD", signal });
        if (response.ok) return url;
      }
      return null;
    } });
  const [reload, setReload] = useState(0);
  const nativeMedia = useFolderMedia(row.bankId, !external.isLoading && !external.data && source.audio ? { audio: source.audio } : undefined, reload);
  const automatic = external.data ?? nativeMedia.urls?.audio;
  const loadingAudio = external.isLoading || nativeMedia.loading;
  const file = useLocalFileUrl(audio) ?? automatic;
  useEffect(() => { if (player.current) player.current.playbackRate = rate; }, [file, player, rate]);
  // 2026-11-27：切换录音或离开页面时暂停已挂载的音轨。
  useEffect(() => {
    const element = player.current;
    return () => { element?.pause(); };
  }, [file, player]);
  // 2026-11-20：播放状态跟随媒体事件，切换录音后按新录音刷新。
  const [track, setTrack] = useState({ time: 0, duration: 0, playing: false, volume: 1 });
  const [error, setError] = useState("");
  const positionRestored = useRef(false);
  function syncAudio(audio: HTMLAudioElement) {
    setTrack({ time: audio.currentTime, duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      playing: !audio.paused && !audio.ended, volume: audio.volume });
    onPosition?.(audio.currentTime);
  }
  function togglePlayback() {
    const element = player.current;
    if (!element) return;
    if (element.paused) void element.play().catch(() => setError("暂时无法播放此音频。"));
    else element.pause();
  }
  const playbackLabel = track.playing ? "暂停播放" : "播放";
  // const suppliedAudio = Boolean(source.audio);
  // 2026-11-21：作答计时从零开始。
  const showAttemptHeader = attemptElapsedMs !== undefined;
  // 2026-11-29：侧栏紧凑播放器和共用播放器都可以调整语速和循环。
  const listeningPreferences = (compact || preferences) && <>
    <label>语速 <select value={rate} onChange={(event) => setRate(Number(event.target.value))}>
      {[0.75, 1, 1.25, 1.5].map((value) => <option key={value} value={value}>{value}×</option>)}
    </select></label>
    <label><input type="checkbox" checked={repeat} onChange={(event) => setRepeat(event.target.checked)} /> 循环播放</label>
  </>;
  return <>
    {/* 2026-11-21：题名放在音轨左侧，宽度不足时播放器内部换行。 */}
    <div className={`listening-player${showAttemptHeader ? " listening-attempt-player" : ""}${compact ? " listening-player-compact" : ""}`}>
      {showAttemptHeader && <h2 className="listening-attempt-title">{row.title}</h2>}
      <div className="listening-track">
        {file ? <>
          <audio ref={player} src={file} loop={repeat} preload="metadata"
            onLoadStart={({ currentTarget }) => { setError(""); syncAudio(currentTarget); }}
            onLoadedMetadata={({ currentTarget }) => {
              if (!positionRestored.current && position > 0 && position < currentTarget.duration) {
                currentTarget.currentTime = position;
              }
              positionRestored.current = true;
              syncAudio(currentTarget);
            }}
            onPlay={({ currentTarget }) => { syncAudio(currentTarget); onPlay?.(); }}
            onPause={({ currentTarget }) => { syncAudio(currentTarget); onPause?.(); }}
            onEnded={({ currentTarget }) => syncAudio(currentTarget)}
            onTimeUpdate={({ currentTarget }) => syncAudio(currentTarget)}
            onSeeked={({ currentTarget }) => syncAudio(currentTarget)}
            onVolumeChange={({ currentTarget }) => syncAudio(currentTarget)}
            onError={() => setError("暂时无法播放此音频。")} />
          <button type="button" className="listening-play-toggle" onClick={togglePlayback} disabled={playbackLocked}
            aria-label={playbackLabel} title={playbackLabel}>
            {track.playing ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
          </button>
          <input type="range" min={0} max={track.duration || 1} step="any" value={track.time}
            aria-label="播放进度" disabled={playbackLocked || !track.duration} onChange={(event) => {
              const element = player.current;
              if (!element) return;
              element.currentTime = Number(event.currentTarget.value);
              syncAudio(element);
            }} />
          <span className="listening-time">{formatClock(track.time * 1000)} / {formatClock(track.duration * 1000)}</span>
        {/* 2027-01-11：录音缺失时题面与评分仍可使用。 */}
        </> : <span className="muted">{loadingAudio ? "正在加载音频…" : "未找到本节音频。请检查设置中的听力真题音频目录，或手动选择文件。"}</span>}
      </div>
      <div className="listening-player-actions">
        {actions}
        {file && <label className="listening-volume"><Volume2 size={17} aria-hidden="true" />
          <input type="range" min={0} max={1} step={0.05} value={track.volume} aria-label="音量" onChange={(event) => {
            if (player.current) player.current.volume = Number(event.currentTarget.value);
          }} />
        </label>}
        {listeningPreferences}
        {/* 2026-11-21：作答用时放在右端，与进度条旁的播放时间区分。 */}
        {showAttemptHeader && <span className="time listening-attempt-time" role="timer" aria-label="作答计时" title="作答计时">
          {formatClock(attemptElapsedMs)}
        </span>}
      </div>
    </div>
    {error && <p className="notice danger" role="alert">{error}</p>}
    <div className="table-actions listening-media">
    {/* 2026-11-20：已有可读录音的本地题源直接使用，兼容旧资料的手选音频。 */}
    {/* {!nativeMedia.urls?.audio && !nativeMedia.loading && <label className="button secondary file-button"><FileAudio size={16} />{file ? "更换音频" : "选择音频"} */}
    {/* 2027-01-11：补齐默认目录里的文件后可在原页面重新查找。 */}
    {!automatic && !loadingAudio && <label className="button secondary file-button"><FileAudio size={16} />{file ? "更换音频" : "选择音频"}
      <input type="file" accept="audio/*,.m4a,.mp3,.wav" onChange={(event) => setAudio(event.currentTarget.files?.[0])} />
    </label>}
    {desktopAvailable() && (!file || error) && <button type="button" className="button secondary" disabled={loadingAudio || external.isFetching}
      onClick={() => { setError(""); setReload((value) => value + 1); if (paths.length) void external.refetch(); player.current?.load(); }}>重新加载音频</button>}
    {/* 2026-11-23：展示与本节关联的本地参考资料。 */}
    {row.source.type === "folder" && row.source.entry.pdf && <LocalPdf folderId={row.bankId} relative={row.source.entry.pdf} />}
    </div>
  </>;
}

function learningContext(row: ListeningRow, source: SectionContent | undefined, type: MarkContext["source"],
  stage: MarkContext["stage"], attemptId?: string): MarkContext {
  return { bankId: row.bankId, examId: row.examId, sourceHash: source?.sourceHash, source: type, stage,
    scope: attemptId ? "attempt" : "bank" };
}

// 2026-11-29：在同一份原文读取题库高亮和本次交卷高亮，保存时保留两种归属。
function useTranscriptHighlights(row: ListeningRow | undefined, source: SectionContent | undefined, attemptId?: string) {
  const root = useRef<HTMLOListElement>(null);
  const bank = useSavedListeningHighlights(row && `transcript:${row.id}`);
  const attempt = useSavedListeningHighlights(row && attemptId ? `transcript-attempt:${attemptId}` : undefined);
  const block = "data-listening-sentence";
  return {
    bank: { root, block, ...bank, existingOnly: true, markContext: row && learningContext(row, source, "transcript", "intensive") },
    attempt: { root, block, ...attempt, markContext: row && learningContext(row, source, "transcript", "intensive", attemptId) },
  };
}

// 2026-11-29：题面无法作答时保留原有资源预览，独立精听页面已合入回看。
// function ListeningReference({ row, source, back }: { row: ListeningRow; source: SectionContent; back: string }) {
// 2026-12-12：资料预览支持引用同节原文及解析。
function ListeningReference({ row, source, back, assistantReady, assistantSource }: {
  row: ListeningRow; source: SectionContent; back: string; assistantReady: boolean; assistantSource?: SectionContent;
}) {
  const player = useRef<HTMLAudioElement>(null);
  // 2026-12-08：预览模式也能引用当前阅读到的题面和播放片段。
  // useAssistantPageContext("听力", () =>
  //   assistantListeningPage(row, source, "资料预览", player.current?.currentTime));
  // 2026-12-12：只在已读取当前节可用资料后显示附带入口。
  useAssistantPageContext(assistantReady ? "听力" : undefined, () =>
    assistantListeningPage(row, source, "资料预览", player.current?.currentTime, undefined, undefined, assistantSource));
  return <section className="card">
    <Link className="back-link" to={back}>返回听力题库</Link>
    <h2>{row.title}</h2>
    <ListeningMedia row={row} source={source} player={player} />
    {source.questionText && <div className="listening-question-text" lang="en">{source.questionText}</div>}
    <p className="notice">本节需要能识别的 10 道题和标准答案才能评分。{source.problem && ` ${source.problem}`}</p>
  </section>;
}

// 2026-11-29：精听共用页面播放器时只展示逐句原文，跟随同一套进度和音量。
function ListeningIntensive({ row, source, player, annotations, onPlay, shared, annotating, onCloseAnnotation, questionAnnotations }: {
  row: ListeningRow; source: SectionContent; player: RefObject<HTMLAudioElement>;
  annotations: ReturnType<typeof useTranscriptHighlights>; onPlay?: () => void; shared: boolean;
  annotating?: PassageHighlight; onCloseAnnotation: () => void; questionAnnotations: ListeningHighlightTarget;
}) {
  // 2026-11-20：跟随音频时间高亮当前句，点击原文可定位。
  const [position, setPosition] = useState(0);
  const highlighted = useRef<HTMLLIElement>(null);
  const migrated = useRef(false);
  const { bank, attempt } = annotations;
  // 2026-11-29：把旧版题库通用高亮复制到本次练习高亮，原题库高亮留作历史，不再单独展示。
  useEffect(() => {
    if (migrated.current || bank.disabled || attempt.disabled || !bank.highlights.length || !attempt.markContext) return;
    migrated.current = true;
    const now = new Date().toISOString();
    const additions = bank.highlights
      .filter((item) => !attempt.highlights.some((existing) => existing.blockId === item.blockId
        && existing.start === item.start && existing.end === item.end && existing.text === item.text))
      .map((item) => ({
        ...item,
        learning: item.learning
          ? { ...item.learning, ...attempt.markContext!, id: crypto.randomUUID(), createdAt: now, updatedAt: now }
          : newListeningMark(attempt.markContext!, item.text),
      }));
    if (additions.length) attempt.update([...attempt.highlights, ...additions]);
  }, [attempt, bank]);
  // 2026-11-29：只绘制本次练习高亮；旧题库通用高亮会先复制到这里。
  useListeningHighlightPaint(attempt.root, attempt.block, attempt.highlights, source.transcript);
  // 2026-11-29：共用播放器时订阅主播放条的播放时间，不再另建进度和音量控件。
  useEffect(() => {
    if (!shared) return;
    let attached: HTMLAudioElement | undefined;
    const update = () => { if (attached) setPosition(attached.currentTime); };
    const attach = () => {
      const element = attached ?? player.current;
      if (!element || attached) return;
      attached = element;
      update();
      element.addEventListener("timeupdate", update);
      element.addEventListener("seeked", update);
      element.addEventListener("loadedmetadata", update);
    };
    attach();
    // 题源音频可能晚于侧栏挂载，等待主播放器出现后再绑定。
    const timer = attached ? 0 : window.setInterval(() => { attach(); if (attached) window.clearInterval(timer); }, 200);
    return () => {
      if (timer) window.clearInterval(timer);
      if (!attached) return;
      attached.removeEventListener("timeupdate", update);
      attached.removeEventListener("seeked", update);
      attached.removeEventListener("loadedmetadata", update);
    };
  }, [shared, player]);
  const currentSentence = source.transcript?.findIndex(({ start, end }) =>
    start !== undefined && end !== undefined && position >= start && position < end);
  useEffect(() => { highlighted.current?.scrollIntoView({ block: "nearest" }); }, [currentSentence]);
  return <>
    {/* 2026-11-20：精听在播放条下方展示逐句原文。 */}
    {shared ? <h2 className="listening-pane-title">精听</h2>
      : <ListeningMedia row={row} source={source} player={player} compact onPosition={setPosition} onPlay={onPlay} />}
    {source.transcript?.length ? <ol ref={attempt.root} className="listening-transcript" aria-label="听力原文" lang="en">
      {source.transcript.map(({ text, start }, index) => <Fragment key={index}>
        <li data-listening-sentence={index}
          ref={index === currentSentence ? highlighted : undefined} aria-current={index === currentSentence ? "true" : undefined}>
          {start === undefined ? text : <button type="button" onClick={() => {
            const element = player.current;
            if (!element || !Number.isFinite(element.duration) || window.getSelection()?.isCollapsed === false) return;
            element.currentTime = Math.min(start, element.duration);
            setPosition(element.currentTime);
          }}><span className="listening-time">{formatClock(start * 1000)}</span><span>{text}</span></button>}
        </li>
        {annotating && annotating.blockId === String(index) && <ListeningAnnotationEditor highlight={annotating} target={attempt} onClose={onCloseAnnotation} />}
      </Fragment>)}
    </ol> : <p className="muted" role="status">{source.problem || "本节暂无听力原文。"}</p>}
    <ListeningPracticeHighlights question={questionAnnotations} transcript={attempt} />
  </>;
}

// 2026-11-29：高亮后在原句下方插入一句话说明，保存到同一条学习标注的备注，供 AI 分析使用。
function ListeningAnnotationEditor({ highlight, target, onClose }: {
  highlight: PassageHighlight; target: ListeningHighlightTarget; onClose: () => void;
}) {
  const [note, setNote] = useState(highlight.learning?.note ?? "");
  const row = useRef<HTMLLIElement>(null);
  // 说明行紧贴高亮句，滚动到可见位置但不覆盖原文。
  useEffect(() => { row.current?.scrollIntoView({ block: "nearest" }); }, []);
  function save() {
    const text = note.trim();
    if (!highlight.learning || !text) { onClose(); return; }
    const markId = highlight.learning.id;
    const updated = { ...highlight.learning, note: text, updatedAt: new Date().toISOString() };
    const next = target.highlights.some((item) => item.learning?.id === markId)
      ? target.highlights.map((item) => item.learning?.id === markId ? { ...item, learning: updated } : item)
      : [...target.highlights, { ...highlight, learning: updated }];
    target.update(next);
    onClose();
  }
  return <li ref={row} className="listening-annotation-editor">
    <span className="listening-annotation-editor-title">一句话说明</span>
    <input autoFocus value={note} maxLength={300} aria-label="高亮处的一句话说明"
      placeholder="例如：此处同义替换导致漏听"
      onChange={(event) => setNote(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") { event.preventDefault(); save(); }
        if (event.key === "Escape") onClose();
      }} />
    <div className="table-actions">
      <button type="button" className="button primary" disabled={!note.trim()} onClick={save}>保存说明</button>
      <button type="button" className="text-button" onClick={onClose}>跳过</button>
    </div>
  </li>;
}

// 2026-11-27：精听面板打开时才读取对应的录音和逐句原文。
// 2026-11-27：读取结果和原文批注来自共同的题面工具栏。
function ListeningIntensivePane({ id, row, source, problem, player, onPlay, annotations, shared, annotating, onCloseAnnotation, questionAnnotations }: {
  id: string; row: ListeningRow; source?: SectionContent; problem?: string; player: RefObject<HTMLAudioElement>; onPlay: () => void;
  annotations: ReturnType<typeof useTranscriptHighlights>; shared: boolean;
  annotating?: PassageHighlight; onCloseAnnotation: () => void; questionAnnotations: ListeningHighlightTarget;
}) {
  return <aside id={id} className="card listening-intensive-pane listening-transcript-pane" aria-label="精听">
    {source ? <ListeningIntensive row={row} source={source} player={player} annotations={annotations} onPlay={onPlay} shared={shared}
      annotating={annotating} onCloseAnnotation={onCloseAnnotation} questionAnnotations={questionAnnotations} />
      : problem ? <p className="notice danger" role="alert">{problem}</p>
      : <p className="muted" role="status">正在读取精听资料…</p>}
  </aside>;
}

// 2026-11-29：答案解析、精听、AI 分析可以同时展开，顺序固定，之间可拖拽改宽。
// type ListeningPane = "explanation" | "intensive" | "ai";
// const listeningPaneOrder: ListeningPane[] = ["explanation", "intensive", "ai"];
// 2026-12-12：笔记作为独立侧栏，沿用原来的分隔条及显示顺序。
type ListeningPane = "explanation" | "intensive" | "ai" | "note";
const listeningPaneOrder: ListeningPane[] = ["explanation", "intensive", "ai", "note"];

// 2026-11-29：交卷后的作答页和回看页传入 AI 分析、解析与精听配置，作答过程中仍只显示题面高亮工具栏。
// function ListeningQuestionLayout({ intensive, explanation, ai, score, leading, questionAnnotations, children }: {
// 2026-12-08：题面布局结合真实的精听播放器和当前练习数据。
// function ListeningQuestionLayout({ intensive, explanation, ai, score, leading, questionAnnotations, assistantContext, children }: {
// 2026-12-12：附带听力资料由当前节控制，精听侧栏的开关只影响播放器展示。
// function ListeningQuestionLayout({ intensive, explanation, ai, score, leading, questionAnnotations, assistantContext, assistantReady, children }: {
// 2026-12-13：关联笔记只需题库和题号，无需随播放进度重复构造原文快照。
function ListeningQuestionLayout({ intensive, explanation, ai, score, leading, questionAnnotations, assistantContext, assistantReady, noteSource, children }: {
  intensive?: { row: ListeningRow; source?: SectionContent; player: RefObject<HTMLAudioElement>;
    mainPlayer: RefObject<HTMLAudioElement>; attemptId: string };
  explanation?: ReturnType<typeof useListeningReviewAnnotations>; ai?: ReactNode;
  score?: ListeningScore; leading?: ReactNode;
  questionAnnotations: ListeningHighlightTarget; children: ReactNode;
  assistantContext: () => AssistantPageContext;
  assistantReady: boolean;
  noteSource: Pick<ListeningRow, "bankId" | "examId">;
}) {
  const [search] = useSearchParams();
  const mark = search.get("mark");
  const [openPanes, setOpenPanes] = useState<Set<ListeningPane>>(() => new Set<ListeningPane>(mark && intensive ? ["intensive"] : []));
  // 2026-12-12：选择器关闭或笔记侧栏收起后，在本题页保留编辑草稿。
  const [notePickerOpen, setNotePickerOpen] = useState(false);
  const noteEditor = useNoteEditor();
  // 2026-11-29：刚新增的原文高亮，用于在句子下方插入说明输入行。
  const [annotating, setAnnotating] = useState<PassageHighlight>();
  // 2026-11-29：题干高亮后弹窗输入说明。
  const [questionNote, setQuestionNote] = useState<PassageHighlight>();
  // 2026-11-29：各列的弹性权重，分隔条拖动时只调整相邻两列。
  // const [weights, setWeights] = useState<Record<string, number>>({ question: 4, explanation: 3, intensive: 3, ai: 3 });
  // 2026-12-12：笔记和其他听力侧栏使用相同的初始宽度权重。
  const [weights, setWeights] = useState<Record<string, number>>({ question: 4, explanation: 3, intensive: 3, ai: 3, note: 3 });
  const layout = useRef<HTMLDivElement>(null);
  const drag = useRef<{ left: string; right: string; startX: number; leftWeight: number; rightWeight: number;
    total: number; width: number }>();
  const teacher = useListeningTeacher();
  const teacherEnabled = teacher.data?.enabled === true;
  const paneId = useId();
  const explanationTarget = explanation?.hasExplanation ? explanation.target : undefined;
  // 2026-11-29：精听与页面播放器使用同一题源时共用一个音轨和一套控件。
  const sharedAudio = Boolean(intensive?.source);
  // 2026-11-27：沿用已加载的同源录音，展开后才读取备用精听题源及原文批注。
  const audioRow = intensive?.row;
  // 2026-11-29：已有同源资料时不创建与回看题源共用查询键的备用查询。
  const alternateRow = intensive?.source ? undefined : audioRow;
  const intensiveOpen = openPanes.has("intensive") && Boolean(intensive);
  const audio = useQuery({ queryKey: ["listening-asset", alternateRow?.bankId, alternateRow?.id, teacherEnabled],
    queryFn: alternateRow && intensiveOpen && !teacher.isLoading
      ? () => loadSection(alternateRow, teacherEnabled) : skipToken });
  const content = intensive?.source ?? audio.data;
  const hasTranscript = intensiveOpen && Boolean(content?.transcript?.length);
  /* 2026-12-12：题页快照直接携带原文，停用仅限精听侧栏的片段共享。
  // 2026-12-08：精听侧栏展开时附带其播放位置附近的原文。
  useAssistantPageContext("听力", () => {
    const page = assistantContext();
    if (!hasTranscript || !intensive) return page;
    const time = (sharedAudio ? intensive.mainPlayer : intensive.player).current?.currentTime;
    return { ...page, data: {
      ...page.data,
      intensive: { title: intensive.row.title, positionSeconds: time, excerpt: assistantListeningExcerpt(content, time) },
    } };
  });
  */
  // 2026-12-12：本节题面、答案、解析和原文均由同一个提供者附带。
  useAssistantPageContext(assistantReady ? "听力" : undefined, assistantContext);
  const transcriptAnnotations = useTranscriptHighlights(hasTranscript ? audioRow : undefined, content, intensive?.attemptId);
  // 2026-11-29：标注链接指向解析时直接打开解析侧栏，原文标注仍打开精听。
  const explanationMark = Boolean(mark) && Boolean(explanationTarget?.highlights.some((item) => item.learning?.id === mark));
  const appliedMark = useRef(false);
  useEffect(() => {
    if (!mark || !explanationMark || appliedMark.current) return;
    appliedMark.current = true;
    setOpenPanes((current) => new Set(current).add("explanation"));
  }, [mark, explanationMark]);
  // 2026-11-28：交卷和回看共用一组高亮按钮，按选区路由到题面、解析或精听。
  const transcriptTarget = hasTranscript ? {
    ...transcriptAnnotations.attempt,
    onCreated: (highlight: PassageHighlight) => { if (highlight.learning) setAnnotating(highlight); },
  } : undefined;
  // 2026-11-29：题干高亮也先记录，弹出说明输入框。
  const questionTarget = {
    ...questionAnnotations,
    onCreated: (highlight: PassageHighlight) => { if (highlight.learning) setQuestionNote(highlight); },
  };
  const targets: ListeningHighlightTarget[] = [questionTarget];
  if (explanationTarget) targets.push(explanationTarget);
  if (transcriptTarget) targets.push(transcriptTarget);
  const explanationOpen = openPanes.has("explanation") && Boolean(explanationTarget && explanation);
  const aiOpen = openPanes.has("ai") && Boolean(ai);
  // const panes = listeningPaneOrder.filter((key) => key === "explanation" ? explanationOpen : key === "intensive" ? intensiveOpen : aiOpen);
  // 2026-12-12：笔记可在作答和回看中与其他可用侧栏并排打开。
  const noteOpen = openPanes.has("note");
  const opened = { explanation: explanationOpen, intensive: intensiveOpen, ai: aiOpen, note: noteOpen };
  const panes = listeningPaneOrder.filter((key) => opened[key]);
  function togglePane(next: ListeningPane) {
    // 切换侧栏时放弃尚未保存的说明行。
    // setAnnotating(undefined);
    // 2026-12-12：收起笔记时保留精听栏中正在输入的标注说明。
    if (next !== "note") setAnnotating(undefined);
    const opening = !openPanes.has(next);
    const updated = new Set(openPanes);
    if (opening) updated.add(next); else updated.delete(next);
    // 独立音轨时只保留一个播放器；共用音轨时打开精听不暂停主播放条。
    if (next === "intensive" && !sharedAudio) {
      if (opening) intensive?.mainPlayer.current?.pause();
      else intensive?.player.current?.pause();
    }
    setOpenPanes(updated);
  }
  // 2026-11-29：拖动相邻列之间的分隔条，按当前总权重换算成两列的弹性变化。
  function startResize(event: ReactPointerEvent<HTMLDivElement>, leftKey: string, rightKey: string) {
    const container = layout.current;
    if (!container) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const total = ["question", ...panes].reduce((sum, key) => sum + (weights[key] ?? 1), 0);
    drag.current = { left: leftKey, right: rightKey, startX: event.clientX, leftWeight: weights[leftKey] ?? 1,
      rightWeight: weights[rightKey] ?? 1, total, width: container.getBoundingClientRect().width };
  }
  function moveResize(event: ReactPointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current) return;
    const delta = (event.clientX - current.startX) / Math.max(1, current.width) * current.total;
    const minimum = 1.5;
    const nextLeft = Math.min(Math.max(current.leftWeight + delta, minimum), current.leftWeight + current.rightWeight - minimum);
    setWeights((values) => ({ ...values, [current.left]: nextLeft,
      [current.right]: current.leftWeight + current.rightWeight - nextLeft }));
  }
  function endResize(event: ReactPointerEvent<HTMLDivElement>) {
    drag.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function resizeByKeyboard(delta: number, leftKey: string, rightKey: string) {
    setWeights((values) => {
      const left = values[leftKey] ?? 1;
      const right = values[rightKey] ?? 1;
      const next = Math.min(Math.max(left + delta, 1.5), left + right - 1.5);
      return { ...values, [leftKey]: next, [rightKey]: left + right - next };
    });
  }
  return <>
    <div className="listening-question-toolbar">
      {/* 2026-11-29：返回入口与高亮按钮同组，靠左排列。 */}
      <div className="listening-question-toolbar-leading">
        {leading}
        <ListeningHighlightActions targets={targets} label="听力文字高亮" />
      </div>
      {/* 2026-11-29：交卷得分居中显示，答案与解析各自在内容框和侧栏展示。 */}
      {score && <span className="listening-toolbar-score" role="status"
        title={`正确 ${score.correct} · 错误 ${score.wrong}${score.blank > 0 ? ` · 未作答 ${score.blank}` : ""}`}>
        答对 <b>{score.points ?? "—"}/{score.possible ?? "—"}</b>
        {/* 2026-12-16：听力正确率直接使用本机成绩。 */}
        {score.points != null && score.possible != null && score.possible > 0
          && ` · 正确率 ${Math.round(score.points / score.possible * 1000) / 10}%`}
      </span>}
      {/* <div className="listening-question-toolbar-actions"> */}
      {/* 2026-12-09：把解析、精听和分析呈现为可独立展开的侧栏操作。 */}
      {/* {Boolean(explanationTarget || intensive || ai) && <div className="listening-question-toolbar-actions" role="group" aria-label="侧栏面板"> */}
      {/* 2026-12-12：作答期间也显示侧栏按钮组，方便随时打开做题笔记。 */}
      <div className="listening-question-toolbar-actions practice-pane-actions" role="group" aria-label="侧栏面板">
        {/* <span className="practice-pane-label">侧栏</span> */}
        <span className="practice-pane-label" aria-hidden="true">侧栏</span>
        {/* {explanationTarget && <button type="button" className="button secondary listening-pane-toggle" */}
        {explanationTarget && <button type="button" className="button secondary practice-pane-toggle"
          aria-expanded={openPanes.has("explanation")} aria-controls={openPanes.has("explanation") ? `${paneId}-explanation` : undefined}
          onClick={() => togglePane("explanation")}>答案解析</button>}
        {/* {intensive && <button type="button" className="button secondary listening-pane-toggle" */}
        {intensive && <button type="button" className="button secondary practice-pane-toggle"
          aria-expanded={openPanes.has("intensive")} aria-controls={openPanes.has("intensive") ? `${paneId}-intensive` : undefined}
          onClick={() => togglePane("intensive")}>
          <Headphones size={16} aria-hidden="true" /> 精听
        </button>}
        {/* {ai && <button type="button" className="button secondary listening-pane-toggle" */}
        {ai && <button type="button" className="button secondary practice-pane-toggle"
          aria-expanded={openPanes.has("ai")} aria-controls={openPanes.has("ai") ? `${paneId}-ai` : undefined}
          onClick={() => togglePane("ai")}>AI 分析</button>}
        {/* 2026-12-12：从做题笔记中选择文档，已展开时可直接收起。 */}
        <PracticeNoteButton open={noteOpen} paneId={`${paneId}-note`} saving={noteEditor.save.isPending}
          onToggle={() => {
            if (noteOpen) togglePane("note");
            else setNotePickerOpen(true);
          }} />
        {/* </div> */}
      {/* </div>} */}
      </div>
    </div>
    <div className="listening-question-layout" ref={layout}>
      {/* 2026-11-29：左侧只保留题面和交卷后的正确答案，标注列表移到结果区底部。 */}
      <div className="listening-question-content" style={{ flexGrow: weights.question }}>{children}</div>
      {panes.map((key, index) => {
        const leftKey = index === 0 ? "question" : panes[index - 1];
        return <Fragment key={key}>
          <div className="listening-pane-splitter" role="separator" aria-orientation="vertical" tabIndex={0}
            aria-label="调整左右宽度"
            onPointerDown={(event) => startResize(event, leftKey, key)}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            onPointerCancel={endResize}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft") { event.preventDefault(); resizeByKeyboard(-0.3, leftKey, key); }
              if (event.key === "ArrowRight") { event.preventDefault(); resizeByKeyboard(0.3, leftKey, key); }
            }} />
          <div className="listening-pane-column" style={{ flexGrow: weights[key] }}>
            {key === "explanation" && explanation && <ListeningExplanationPane id={`${paneId}-explanation`} annotations={explanation} />}
            {key === "intensive" && intensive && <ListeningIntensivePane id={`${paneId}-intensive`} row={intensive.row} source={content}
              problem={audio.error ? errorText(audio.error) : undefined}
              player={sharedAudio ? intensive.mainPlayer : intensive.player} shared={sharedAudio}
              annotations={transcriptAnnotations} annotating={annotating}
              questionAnnotations={questionAnnotations}
              onCloseAnnotation={() => setAnnotating(undefined)}
              onPlay={() => intensive.mainPlayer.current?.pause()} />}
            {key === "ai" && ai && <aside id={`${paneId}-ai`} className="card listening-intensive-pane listening-analysis-pane" aria-label="AI 分析">
              {ai}
            </aside>}
            {/* 2026-12-12：在可调宽度的听力侧栏中编辑和查看同一份 Markdown 笔记。 */}
            {key === "note" && <aside id={`${paneId}-note`} className="card listening-intensive-pane practice-note-pane" aria-label="做题笔记">
              {/* <NoteEditorPanel editor={noteEditor} /> */}
              {/* 2026-12-13：通过实际题源标识关联本节听力。 */}
              <NoteEditorPanel editor={noteEditor} attempt={{ kind: "listening", bankId: noteSource.bankId, examId: noteSource.examId }} />
            </aside>}
          </div>
        </Fragment>;
      })}
    </div>
    {questionNote && <ListeningQuestionNoteDialog highlight={questionNote} target={questionAnnotations}
      onClose={() => setQuestionNote(undefined)} />}
    {/* 2026-12-12：打开已有或新建的做题笔记后，再展开对应侧栏。 */}
    {/* {notePickerOpen && <NotePicker selectedId={noteEditor.selected?.id} canSwitch={noteEditor.canSwitch} ... />} */}
    {/* 2026-12-13：首次选听力笔记时优先打开已存在的听力子目录。 */}
    {notePickerOpen && <NotePicker preferredFolder="做题笔记/听力" selectedId={noteEditor.selected?.id} canSwitch={noteEditor.canSwitch}
      onClose={() => setNotePickerOpen(false)} onSelect={(entry) => {
        noteEditor.open(entry);
        setOpenPanes((current) => new Set(current).add("note"));
        setNotePickerOpen(false);
      }} />}
  </>;
}

// 2026-11-29：题干高亮后的说明弹窗，保存到题干标注文档。
function ListeningQuestionNoteDialog({ highlight, target, onClose }: {
  highlight: PassageHighlight; target: ListeningHighlightTarget; onClose: () => void;
}) {
  const [note, setNote] = useState(highlight.learning?.note ?? "");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  function save() {
    const text = note.trim();
    if (!highlight.learning || !text) { onClose(); return; }
    const markId = highlight.learning.id;
    const updated = { ...highlight.learning, note: text, updatedAt: new Date().toISOString() };
    const next = target.highlights.some((item) => item.learning?.id === markId)
      ? target.highlights.map((item) => item.learning?.id === markId ? { ...item, learning: updated } : item)
      : [...target.highlights, { ...highlight, learning: updated }];
    target.update(next);
    onClose();
  }
  return <div className="listening-note-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="card listening-note-dialog" role="dialog" aria-modal="true" aria-labelledby="listening-question-note-title">
      <h2 id="listening-question-note-title">添加高亮说明</h2>
      <p className="muted">已高亮：{highlight.text.length > 80 ? `${highlight.text.slice(0, 80)}…` : highlight.text}</p>
      <input ref={input} value={note} maxLength={300} placeholder="例如：题干关键词定位错误" aria-label="题干高亮说明"
        onChange={(event) => setNote(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); save(); }
          if (event.key === "Escape") onClose();
        }} />
      <div className="table-actions">
        <button type="button" className="button primary" disabled={!note.trim()} onClick={save}>保存说明</button>
        <button type="button" className="text-button" onClick={onClose}>跳过</button>
      </div>
    </section>
  </div>;
}

// 2026-11-29：答案解析占用与精听相同的右侧栏，保留原有文字高亮和标注。
function ListeningExplanationPane({ id, annotations }: { id: string; annotations: ReturnType<typeof useListeningReviewAnnotations> }) {
  const { explanation, hasExplanation, target } = annotations;
  useListeningHighlightPaint(target.root, target.block, target.highlights, explanation);
  return <aside id={id} className="card listening-intensive-pane listening-explanation-pane" aria-label="答案解析">
    <h2 className="listening-pane-title">答案解析</h2>
    {hasExplanation ? <>
      <div ref={target.root} className="listening-explanation-body" lang="en">
        {explanation.questionExplanations!.map((section, index) => section.items?.length
          ? section.items.map((item, itemIndex) => {
            const number = item.questionNumber ?? (item.questionId ? Number(item.questionId.replace(/^[a-z]+/i, "")) : NaN);
            return <p key={`${index}-${itemIndex}`} data-listening-explanation={`explanation-${index}-${itemIndex}`}>
              {Number.isFinite(number) && <b className="listening-explanation-label">第 {number} 题</b>}{item.text}
            </p>;
          })
          : <p key={index} data-listening-explanation={`explanation-${index}`}>
            {section.sectionTitle && <b className="listening-explanation-label">{section.sectionTitle}</b>}{section.text}
          </p>)}
      </div>
      <ListeningHighlightNotes target={target} label="解析高亮" />
    </> : <p className="muted" role="status">本节暂无可读取的解析。</p>}
  </aside>;
}

// 2026-11-27：用交卷快照中的答案和得分标记题面，复选和合并填空细分到每个输入位。
function listeningAnswerFeedback(details: AnswerResult[] | undefined, pairs: ListeningAnswerPair[] = [], answers: Answers): AnswerFeedback | undefined {
  if (!details?.length) return undefined;
  const results = new Map(details.map((detail) => [detail.questionId, detail]));
  const paired = new Map<string, boolean>();
  for (const { ids: [first, second], exchange } of pairs) {
    const detail = results.get(first);
    if (Number(second.slice(1)) <= 40 || !detail || !Array.isArray(detail.correctAnswer)) continue;
    const [firstKey, secondKey] = detail.correctAnswer;
    const left = answers[first] ?? null;
    const right = answers[second] ?? null;
    let leftMatches = answersMatch(left, firstKey ?? null);
    let rightMatches = answersMatch(right, secondKey ?? null);
    if (exchange && Number(leftMatches) + Number(rightMatches) < 2) {
      const swappedLeft = answersMatch(left, secondKey ?? null);
      const swappedRight = answersMatch(right, firstKey ?? null);
      if (Number(swappedLeft) + Number(swappedRight) > Number(leftMatches) + Number(rightMatches)) {
        leftMatches = swappedLeft;
        rightMatches = swappedRight;
      }
    }
    const fullyCorrect = detail.possible > 0 && detail.points === detail.possible;
    paired.set(first, fullyCorrect || leftMatches);
    paired.set(second, fullyCorrect || rightMatches);
  }
  return (ids, value, checkbox) => {
    const id = ids[0];
    const detail = results.get(id);
    if (paired.has(id)) return paired.get(id) ? "correct" : "incorrect";
    if (!detail || detail.possible <= 0) return undefined;
    if (checkbox && (ids.length > 1 || Array.isArray(detail.correctAnswer))) {
      return ids.some((questionId) => answersMatch(value, results.get(questionId)?.correctAnswer ?? null)) ? "correct" : "incorrect";
    }
    return detail.points === detail.possible ? "correct" : "incorrect";
  };
}

// 2026-11-27：作答、交卷和回看沿用同一份原题面及高亮绘制逻辑。
function ListeningQuestionPaper({ source, exam, answers, disabled, imagesLoading, media, paper, highlights, details, onChange }: {
  source: SectionContent; exam: ReadingExam; answers: Answers; disabled: boolean; imagesLoading: boolean;
  media: (name: string) => string | undefined; paper: RefObject<HTMLDivElement>; onChange?: (patch: Answers) => void;
  highlights: PassageHighlight[]; details?: AnswerResult[];
}) {
  const block = source.part ? "data-listening-question" : "data-reading-group";
  const [inputScope] = useState(() => crypto.randomUUID());
  useListeningHighlightPaint(paper, block, highlights, imagesLoading ? undefined : exam, media);
  const answerFeedback = useMemo(() => listeningAnswerFeedback(details, source.pairs, answers), [details, source.pairs, answers]);
  // 2026-11-23：旧 JSON 题面以题号定位题干，导出题面以原题组定位。
  return source.part ? <div className="card listening-questions" ref={paper}>
    {source.part.questions.map((question, index) => {
      const id = exam.questionOrder[index];
      const value = typeof answers[id] === "string" ? answers[id] as string : "";
      // 2026-11-27：旧 JSON 题面的下拉和输入框也用交卷时的实际结果上色。
      const feedback = value.trim() ? answerFeedback?.([id], value) : undefined;
      // 2026-11-23：为文字题干标记稳定范围，答案输入控件独立显示。
      return <label key={id}><span data-listening-question={id}>{id.slice(1)}. {question.prompt}</span>
        {question.options ? <select disabled={disabled} value={value} data-answer-feedback={feedback}
          onChange={(event) => onChange?.({ [id]: event.target.value })}>
          <option value="">选择答案</option>{question.options.map((option, position) => <option key={position} value={option}>{option}</option>)}
        </select> : <input disabled={disabled} value={value} data-answer-feedback={feedback}
          autoComplete="off" autoCorrect="off" spellCheck={false} name={`listen-${inputScope}-${id}`}
          onChange={(event) => onChange?.({ [id]: event.target.value })} />}
        {disabled && question.options && <span className="listening-review-options" data-listening-question={`option-${id}`} data-listening-option>
          {question.options.join(" · ")}
        </span>}
      </label>;
    })}
  </div> : !imagesLoading && <div className="local-listening-paper" ref={paper}>
    <ReadingPaper exam={exam} answers={answers} disabled={disabled} mediaUrl={media} answerFeedback={answerFeedback} disableAnswerAutocomplete
      onChange={(patch) => onChange?.(patch)} onCoverage={() => {}} />
  </div>;
}

// 2026-11-27：旧记录只有逐题结果时，用保存的答案回填成对输入位。
function savedListeningAnswers(record: PracticeRecord, pairs: ListeningAnswerPair[] = []): Answers {
  if (record.answers) return record.answers;
  const answers: Answers = Object.fromEntries((record.details ?? []).map(({ questionId, userAnswer }) => [questionId, userAnswer]));
  for (const { ids: [first, second] } of pairs) {
    const pair = answers[first];
    if (Number(second.slice(1)) <= 40 || !Array.isArray(pair)) continue;
    answers[first] = pair[0] === "—" ? "" : pair[0] ?? null;
    answers[second] = pair[1] === "—" ? "" : pair[1] ?? null;
  }
  return answers;
}

// 2026-11-27：显示已保存的判分，题库答案后续更新时历史成绩仍按交卷记录展示。
function useListeningReviewAnnotations(row: ListeningRow, source: SectionContent, details: AnswerResult[], record?: PracticeRecord) {
  const root = useRef<HTMLDivElement>(null);
  const block = "data-listening-explanation";
  const saved = useSavedListeningHighlights(record ? `explanation-attempt:${record.id}` : undefined);
  const explanation = useMemo(() => listeningExplanation(source, details), [source, details]);
  const hasExplanation = Boolean(explanation.questionExplanations?.length);
  const target = { root, block, ...saved, disabled: saved.disabled || !hasExplanation,
    markContext: learningContext(row, source, "explanation", "review", record?.id) };
  return { explanation, hasExplanation, target };
}

// 2026-12-10：下方原实现已迁入 ListeningReview。
// // 2026-11-29：空值和占位符不算作答，交卷得分和标准答案色块共用此判断。
// function hasAnswerValue(value: string | null | undefined) {
//   const text = value?.trim();
//   return Boolean(text) && text !== "—";
// }
//
// // 2026-11-29：工具栏只显示得分，逐项统计放在悬停说明里。
// interface ListeningScore {
//   points: number | null; possible: number | null; correct: number; wrong: number; blank: number;
// }
//
// function listeningOutcome(record: PracticeRecord): ListeningScore {
//   const details = record.details ?? [];
//   const answered = details.filter(({ userAnswer }) =>
//     (Array.isArray(userAnswer) ? userAnswer : [userAnswer]).some(hasAnswerValue));
//   const correct = details.filter(({ points, possible }) => possible > 0 && points === possible).length;
//   return { points: record.points, possible: record.possible, correct,
//     wrong: answered.length - correct, blank: details.length - answered.length };
// }
//
// // 2026-11-29：交卷后左侧保留原题，题面底部只放一个标准答案内容框。
// function ListeningAnswerReview({ record, autoReveal = false }: {
//   record: PracticeRecord; autoReveal?: boolean;
// }) {
//   const section = useRef<HTMLElement>(null);
//   // 2026-11-29：刚交卷时把标准答案滚到左侧做题区内，完整可见时保持原位置。
//   useEffect(() => {
//     if (!autoReveal) return;
//     const element = section.current;
//     const container = element?.closest<HTMLElement>(".listening-question-content");
//     if (!element || !container) return;
//     const bounds = container.getBoundingClientRect();
//     const own = element.getBoundingClientRect();
//     if (own.top >= bounds.top && own.bottom <= bounds.bottom) return;
//     element.scrollIntoView({ block: "start" });
//   }, [autoReveal]);
//   const details = record.details ?? [];
//   return <section ref={section} className="listening-review" aria-label="正确答案与答题笔记">
//     {/* 2026-11-29：标准答案放在独立内容框内，从左到右排列并沿用交卷判分的颜色。 */}
//     {details.length > 0 && <div className="listening-answer-key" aria-label="正确答案">
//       <h3 className="listening-answer-key-title">正确答案</h3>
//       <div className="listening-answer-key-items" role="list">
//         {details.map((detail) => {
//           const values = Array.isArray(detail.userAnswer) ? detail.userAnswer : [detail.userAnswer];
//           const done = values.some(hasAnswerValue);
//           const outcome = detail.possible > 0 && detail.points === detail.possible ? "correct" : done ? "incorrect" : "unanswered";
//           return <span key={detail.questionId} role="listitem" className={`listening-answer-key-item ${outcome}`}
//             aria-label={`第 ${detail.label} 题 标准答案 ${answerText(detail.correctAnswer)}`}
//             title={`第 ${detail.label} 题 · 你的答案：${answerText(detail.userAnswer)}`}>
//             <b>{detail.label}</b><span>{answerText(detail.correctAnswer)}</span>
//           </span>;
//         })}
//       </div>
//     </div>}
//   </section>;
// }

// 2026-11-27：历史回看保留原题面和精听，使用最近一次交卷的答案及判分。
// function ListeningResultPage({ row, source, record, back, intensiveRow }: {
// 2026-12-12：历史回看同样提供当前节资料给助手。
function ListeningResultPage({ row, source, record, back, intensiveRow, assistantReady, assistantSource }: {
  row: ListeningRow; source: SectionContent; record: PracticeRecord; back: string; intensiveRow: ListeningRow;
  assistantReady: boolean; assistantSource?: SectionContent;
}) {
  const player = useRef<HTMLAudioElement>(null);
  const intensivePlayer = useRef<HTMLAudioElement>(null);
  // 2026-11-27：回看时保存个人高亮，已提交的答案和评分保持只读。
  const paper = useRef<HTMLDivElement>(null);
  const saved = useSavedListeningHighlights(`question:${record.id}`, record.questionHighlights);
  const explanations = useListeningReviewAnnotations(row, source, record.details ?? [], record);
  const images = useFolderMedia(row.bankId, source.images);
  const media = useCallback((name: string) => images.urls?.[name], [images.urls]);
  const questionTarget = { ...saved, root: paper, block: source.part ? "data-listening-question" : "data-reading-group",
    markContext: learningContext(row, source, "question", "review", record.id),
    disabled: saved.disabled || !source.exam || (!source.part && images.loading) };
  return <section className="listening-section exercise-page">
    {/* 2026-12-10：旧记录可继续回看，并明确显示题源版本的可验证状态。 */}
    {/* {!record.listeningSourceHash && <p className="muted" role="status">这条旧记录缺少交卷题源版本，题面取自当前题库。</p>} */}
    {/* 2026-12-12：缺少版本指纹时说明显示内容的来源，避免将本次作答称为旧记录。 */}
    {/* 2026-12-12：题目固定，正常回看时隐藏题面来源说明。
    {source.exam && !record.listeningSourceHash && <p className="muted" role="status">
      作答和得分来自交卷记录。题面来自当前题库，暂无法核对交卷时的版本。
    </p>}
    */}
    {/* 2026-11-29：返回入口移到高亮工具栏左侧，播放条只保留播放相关控件。 */}
    <ListeningMedia row={row} source={source} player={player} attemptElapsedMs={record.elapsedMs ?? 0}
      preferences={row.id === intensiveRow.id}
      onPlay={() => intensivePlayer.current?.pause()} />
    {/* 2026-12-13：关联原作答的听力题源，即使复盘使用另一份音频。 */}
    <ListeningQuestionLayout noteSource={row} intensive={{ row: intensiveRow, source: row.id === intensiveRow.id ? source : undefined,
      player: intensivePlayer, mainPlayer: player, attemptId: record.id }}
      // assistantContext={() => assistantListeningPage(row, source, "回放", player.current?.currentTime,
      //   savedListeningAnswers(record, source.pairs), record)}
      // 2026-12-12：以历史判分和本节可用题源构造助手资料。
      assistantContext={() => assistantListeningPage(row, source, "回放", player.current?.currentTime,
        savedListeningAnswers(record, source.pairs), record, assistantSource)} assistantReady={assistantReady}
      explanation={explanations} score={listeningOutcome(record)}
      // ai={<ListeningAnalysisPanel record={record} sourceToken={source.sourceToken} embedded />}
      // 2026-12-16：按当前 Section 及历史题号核对最近一次提交。
      ai={<ListeningAnalysisPanel row={row} record={record} sourceToken={source.sourceToken} embedded />}
      leading={<Link className="button secondary" to={back}>返回听力题库</Link>}
      questionAnnotations={questionTarget}>
      {source.exam ? <ListeningQuestionPaper source={source} exam={source.exam} answers={savedListeningAnswers(record, source.pairs)}
        disabled imagesLoading={images.loading} media={media} paper={paper} highlights={saved.highlights} details={record.details} />
        : <p className="notice" role="status">{source.problem || "本节原题面暂不可用。"}</p>}
      <ListeningAnswerReview record={record} />
    </ListeningQuestionLayout>
  </section>;
}

function updateDraftCache(cache: ReturnType<typeof useQueryClient>, id: string, draft?: ListeningDraft) {
  cache.setQueryData<Document<ListeningDraft>[]>(documentsKey("listening-drafts"), (previous) => [
    ...(previous ?? []).filter((item) => item.id !== id),
    ...(draft ? [{ collection: "listening-drafts" as const, id, value: draft }] : []),
  ]);
}

// 2026-11-20：续做页收到重开回调后，可重新开始本节。
// function SectionAttempt({ row, source, exam, prior, restart, onRestart, back }: {
// 2026-12-12：交卷前后的助手快照都使用本节可用原文。
function SectionAttempt({ row, source, exam, prior, restart, onRestart, back, assistantReady, assistantSource }: {
  row: ListeningRow; source: SectionContent; exam: ReadingExam; prior?: ListeningDraft; restart: boolean; back: string;
  onRestart: () => void;
  assistantReady: boolean; assistantSource?: SectionContent;
}) {
  const cache = useQueryClient();
  const navigate = useNavigate();
  // 2026-11-20：只在旧链接显式带有重开模式时清理 URL 参数。
  const [search, setSearch] = useSearchParams();
  const [resumed] = useState(!restart && prior?.examId === row.examId && prior.bankId === row.bankId);
  const [base] = useState<ListeningDraft>(() => resumed && prior ? {
    ...prior, listeningSourceHash: prior.listeningSourceHash === source.sourceHash ? prior.listeningSourceHash : undefined,
  } : {
    id: crypto.randomUUID(), revision: 0, bankId: row.bankId, examId: row.examId, startedAt: "",
    elapsedMs: 0, position: 0, answers: {}, listeningSourceHash: source.sourceHash,
  });
  const expected = useRef(prior ? { id: prior.id, revision: prior.revision } : null);
  const startTime = useRef(base.startedAt);
  const [answers, setAnswers] = useState(base.answers);
  const latestAnswers = useRef(answers);
  // 2026-11-23：续做时读取本节题面高亮，选区提示只在作答页内显示。
  const [questionHighlights, setQuestionHighlights] = useState<PassageHighlight[]>(base.questionHighlights ?? []);
  const latestHighlights = useRef(questionHighlights);
  const questionPaper = useRef<HTMLDivElement>(null);
  const highlightBlock = source.part ? "data-listening-question" : "data-reading-group";
  const [active, setActive] = useState(false);
  // 2026-11-20：暂停练习时冻结计时和作答，并记住是否需要恢复播放。
  const [paused, setPaused] = useState(false);
  const resumePlayback = useRef(false);
  const [saveError, setSaveError] = useState("");
  const saveTail = useRef(Promise.resolve());
  const player = useRef<HTMLAudioElement>(null);
  const frozen = useRef<{ record: PracticeRecord; expected: ListeningDraft }>();
  const images = useFolderMedia(row.bankId, source.images);
  const media = useCallback((name: string) => images.urls?.[name], [images.urls]);
  const [savingResult, setSavingResult] = useState(false);
  const [capturing, setCapturing] = useState(false);
  // 2026-11-20：交卷期间停止音频，暂停事件不另存一份草稿。
  const submitting = useRef(false);
  // 2026-11-20：暂停答题时停止累计练习时间。
  const clock = usePracticeClock(base.elapsedMs, active && !paused && !savingResult && !frozen.current);

  function persist(next = latestAnswers.current) {
    // 2026-11-23：题面高亮与作答、计时和音频位置一起写入有版本的草稿。
    const snapshot = { ...base, startedAt: startTime.current, elapsedMs: clock.elapsed(),
      position: player.current?.currentTime ?? base.position, answers: next, questionHighlights: latestHighlights.current };
    // const pending = saveTail.current.then(async () => {
    // 2026-12-10：草稿写入加入跨页面等待队列。
    const pending = trackWorkspaceWrite(saveTail.current.then(async () => {
      const draft = await desktop.saveListeningDraft(row.id, { ...snapshot, revision: (expected.current?.revision ?? 0) + 1 }, expected.current);
      expected.current = { id: draft.id, revision: draft.revision };
      updateDraftCache(cache, row.id, draft);
      return draft;
    // });
    }));
    saveTail.current = pending.then(() => setSaveError(""), (error: unknown) => setSaveError(errorText(error)));
    return pending;
  }

  function change(patch: Answers) {
    const next = { ...latestAnswers.current, ...patch };
    latestAnswers.current = next;
    setAnswers(next);
    void persist(next).catch(() => undefined);
  }

  const start = useMutation({
    mutationFn: () => {
      if (!startTime.current) startTime.current = new Date().toISOString();
      return persist();
    },
    onSuccess: () => {
      setActive(true);
      if (restart && search.get("mode") === "restart") setSearch((current) => {
        const next = new URLSearchParams(current);
        next.delete("mode");
        return next;
      }, { replace: true });
    },
  });
  const leave = useMutation({
    mutationFn: () => persist(),
    onSuccess: () => navigate(back),
  });
  const submit = useMutation({
    // 2026-11-20：交卷前保留当前音频位置，停止继续播放。
    onMutate: () => {
      submitting.current = true;
      player.current?.pause();
      setSavingResult(true);
    },
    mutationFn: async () => {
      if (!frozen.current) {
        const saved = await persist();
        // 2026-11-20：保留原有记录协议，每节始终生成十条判分结果。
        const details = scoreListeningExport(exam, saved.answers, source.pairs);
        frozen.current = { expected: saved, record: {
          id: saved.id, kind: "listening", source: "desktop", title: row.title, bankId: row.bankId, examId: row.examId,
          category: `P${row.section}`, startedAt: saved.startedAt, submittedAt: new Date().toISOString(), elapsedMs: saved.elapsedMs,
          // 2026-11-27：交卷时留存草稿里的高亮供历史回看。
          questionHighlights: saved.questionHighlights,
          answers: saved.answers, details, points: details.reduce((sum, item) => sum + item.points, 0), possible: questionsPerSection,
        } };
      }
      const { record, expected } = frozen.current;
      return desktop.submitListeningSection(row.id, record, { id: expected.id, revision: expected.revision });
    },
    onSuccess: (record) => {
      updateDraftCache(cache, row.id);
      cache.setQueryData<PracticeRecord[]>(recordsKey, (records) => [record, ...(records ?? []).filter(({ id }) => id !== record.id)]);
      void cache.invalidateQueries({ queryKey: recordsKey });
      if (source.sourceToken) {
        setCapturing(true);
        void desktop.teacher.captureListening(record.id, source.sourceToken).catch(() => undefined).finally(() => {
          setCapturing(false);
          void cache.invalidateQueries({ queryKey: ["teacher-listening","overview",record.id] });
        });
      }
    },
    // 2026-11-20：保存请求结束后恢复正常的音频暂停处理。
    onSettled: () => {
      submitting.current = false;
      setSavingResult(false);
    },
  });
  const result = submit.data;
  // 2026-12-10：关闭窗口时保存当前播放位置及作答，交卷期间等待提交任务。
  useEffect(() => registerWorkspaceWriter(async () => {
    if (active && !result && !submitting.current) await persist();
  }));
  const explanations = useListeningReviewAnnotations(row, source, result?.details ?? [], result);
  // 2026-11-27：交卷前更新草稿，交卷后的高亮作为本次成绩的个人批注保存。
  const reviewHighlights = useSavedListeningHighlights(result ? `question:${result.id}` : undefined, result?.questionHighlights);
  const displayedHighlights = result ? reviewHighlights.highlights : questionHighlights;
  // 2026-11-20：在顶部安全地暂停、退出和交卷，并继续使用现有的草稿与评分。
  const disabled = !active || paused || savingResult || submit.isPending || Boolean(frozen.current) || leave.isPending;
  const error = saveError || (submit.error && errorText(submit.error));
  // 2026-11-29：题面工具栏和交卷结果共用同一个高亮目标。
  const questionTarget = { root: questionPaper, block: highlightBlock, highlights: displayedHighlights, update: updateQuestionHighlights,
    markContext: learningContext(row, source, "question", result ? "review" : "practice", base.id),
    disabled: (!source.part && images.loading) || (result ? reviewHighlights.disabled : disabled),
    problem: result ? reviewHighlights.problem : undefined };
  function updateQuestionHighlights(next: PassageHighlight[]) {
    if (result) {
      reviewHighlights.update(next);
      return;
    }
    latestHighlights.current = next;
    setQuestionHighlights(next);
    void persist().catch(() => undefined);
  }

  function toggleAttemptPause() {
    const element = player.current;
    if (paused) {
      setPaused(false);
      if (element && resumePlayback.current) void element.play().catch(() => undefined);
    } else {
      resumePlayback.current = Boolean(element && !element.paused && !element.ended);
      element?.pause();
      setPaused(true);
      void persist().catch(() => undefined);
    }
  }
  function confirmSubmission() {
    if (!source.graded) return;
    if (!frozen.current) {
      const answered = answeredReadingQuestions(exam, latestAnswers.current);
      const extraSlots = new Set<string>();
      for (const { ids: [first, second] } of source.pairs ?? []) {
        if (Number(second.slice(1)) <= 40) continue;
        extraSlots.add(second);
        if (!answered.has(second)) answered.delete(first);
      }
      const unanswered = exam.questionOrder.filter((id) => !extraSlots.has(id) && !answered.has(id)).length;
      if (unanswered && !window.confirm(`还有 ${unanswered} 题未作答。确定交卷吗？`)) return;
    }
    // submit.mutate();
    // 2026-12-10：关窗或进入备份时等待本次听力交卷的完整任务。
    void trackWorkspaceWrite(submit.mutateAsync()).catch(() => undefined);
  }
  // 2026-11-29：交卷后左侧仍保留原题，答题情况和详解接在题面底部展示。
  return <section className="listening-section exercise-page">
    {/* 2026-11-20：答题操作置于题面上方的音频条右侧。 */}
    {/* 2026-11-21：把作答计时与题名放入播放器所在的一行。 */}
    <ListeningMedia row={row} source={source} player={player} position={base.position}
      attemptElapsedMs={result?.elapsedMs ?? clock.elapsedMs}
      preferences={Boolean(result)}
      playbackLocked={paused || savingResult || submit.isPending || leave.isPending}
      onPause={() => { if (active && !disabled && !submitting.current) void persist().catch(() => undefined); }}
      actions={<>
        {/* 2026-12-09：保留启动、暂停和交卷的原有条件，强调当前可继续的动作。 */}
        {!active ? <button type="button" className="button primary" onClick={() => start.mutate()} disabled={start.isPending}>
          {/* {resumed ? "继续答题" : "开始答题"} */}
          {resumed ? "继续作答" : "开始作答"}
          {/* </button> : !result && <button type="button" className="button secondary" onClick={toggleAttemptPause} */}
        </button> : !result && <button type="button" className={paused ? "button primary" : "button secondary"} onClick={toggleAttemptPause}
          disabled={savingResult || submit.isPending || Boolean(frozen.current) || leave.isPending}>
          {/* {paused ? "继续答题" : "暂停答题"} */}
          {paused ? "继续作答" : "暂停作答"}
        </button>}
        {active && !frozen.current ? <button type="button" className="button secondary" onClick={() => leave.mutate()}
          disabled={leave.isPending || savingResult || submit.isPending}>退出练习</button>
          : submit.isPending ? <button type="button" className="button secondary" disabled>退出练习</button>
          : <Link className="button secondary" to={back}>退出练习</Link>}
        {/* {!result && <button type="button" className="button primary" onClick={confirmSubmission} */}
        {/* 2026-12-09：开始作答后才展示交卷，暂停时优先提示继续作答。 */}
        {active && !result && <button type="button" className={paused ? "button secondary" : "button primary"} onClick={confirmSubmission}
          disabled={!source.graded || !active || paused || submit.isPending || leave.isPending}>
          {frozen.current ? "重试提交" : "交卷"}
        </button>}
      </>} />
    {error && <p className="notice danger" role="alert">{error}</p>}
    {/* 2026-11-20：只有题面时允许完成草稿，评分入口等标准答案就绪。 */}
    {!source.graded && <p className="notice" role="status">本节缺少标准答案，作答可保存为草稿。</p>}
    {/* 2026-11-29：交卷后得分显示在工具栏，标准答案在题面底部，解析和 AI 分析都在右侧栏打开。 */}
    <ListeningQuestionLayout
      // 2026-12-13：正在作答的笔记可关联当前听力题源。
      noteSource={row}
      intensive={result ? { row, source, player, mainPlayer: player, attemptId: result.id } : undefined}
      // assistantContext={() => assistantListeningPage(row, source, result ? "已交卷" : paused ? "暂停作答" : active ? "正在作答" : "准备作答",
      //   player.current?.currentTime, result ? savedListeningAnswers(result, source.pairs) : latestAnswers.current, result)}
      // 2026-12-12：保留当前作答阶段和实际答卷，并附带本节原文。
      assistantContext={() => assistantListeningPage(row, source, result ? "已交卷" : paused ? "暂停作答" : active ? "正在作答" : "准备作答",
        player.current?.currentTime, result ? savedListeningAnswers(result, source.pairs) : latestAnswers.current, result, assistantSource)}
      assistantReady={assistantReady}
      explanation={result ? explanations : undefined}
      // ai={result ? <ListeningAnalysisPanel record={result} sourceToken={source.sourceToken} sourceLoading={capturing} embedded /> : undefined}
      // 2026-12-16：按当前 Section 及历史题号核对最近一次提交。
      ai={result ? <ListeningAnalysisPanel row={row} record={result} sourceToken={source.sourceToken} sourceLoading={capturing} embedded /> : undefined}
      score={result ? listeningOutcome(result) : undefined}
      questionAnnotations={questionTarget}>
      {/* 2026-11-27：交卷后的原题统一回填数据库返回的答案快照。 */}
      <ListeningQuestionPaper source={source} exam={exam} answers={result?.answers ?? answers} disabled={disabled} imagesLoading={images.loading}
        media={media} paper={questionPaper} highlights={displayedHighlights} details={result?.details} onChange={change} />
      {result && <ListeningAnswerReview record={result} autoReveal />}
    </ListeningQuestionLayout>
    <div className="table-actions listening-attempt-actions">
      {/* 2026-11-20：统一列表入口后，续做时仍可确认重开。 */}
      {resumed && !active && <button type="button" className="button secondary" disabled={start.isPending} onClick={() => {
        if (window.confirm("重新做题会替换本节未提交的草稿。继续吗？")) onRestart();
      }}>重新做题</button>}
    </div>
  </section>;
}
