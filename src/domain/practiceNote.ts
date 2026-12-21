// 2026-12-13：用户确认的题目关联随 Markdown 保存，移动或重命名笔记后仍能读取。
import type { AssistantAttempt } from "../services/assistantContext";

// const referencePattern = /^<!-- ietls4pass-practice: (\S+) -->\r?\n/;
// 2026-12-14：只有关联标记且末尾无换行的文档也应显示为空正文。
const referencePattern = /^<!-- ietls4pass-practice: (\S+) -->(?:\r?\n|$)/;

export function practiceReference(attempt: AssistantAttempt) {
  switch (attempt.kind) {
    case "speaking": return JSON.stringify([attempt.kind, attempt.topicId]);
    case "writing": return JSON.stringify([attempt.kind, attempt.bankId, attempt.task, attempt.questionId]);
    default: return JSON.stringify([attempt.kind, attempt.bankId, attempt.examId]);
  }
}

// export function readPracticeNote(content: string) {
// 2026-12-14：读取和取消关联共用文件头解析，保留其他关联行的原始文本。
function parsePracticeNote(content: string, removeReference?: string) {
  const references: string[] = [];
  // let text = content;
  // 2026-12-14：外部编辑器保存的 UTF-8 标记和题目关联一起保留在正文之前。
  // let text = content.startsWith("\uFEFF") ? content.slice(1) : content;
  const start = content.startsWith("\uFEFF") ? 1 : 0;
  let header = content.slice(0, start);
  let text = content.slice(start);
  for (let match = referencePattern.exec(text); match; match = referencePattern.exec(text)) {
    // try { references.push(decodeURIComponent(match[1])); } catch { break; }
    let reference: string;
    try { reference = decodeURIComponent(match[1]); } catch { break; }
    if (reference !== removeReference) {
      references.push(reference);
      header += match[0];
    }
    text = text.slice(match[0].length);
  }
  // return { references, text, header: content.slice(0, content.length - text.length) };
  return { references, text, header };
}

// 2026-12-14：原有消费者继续读取完整关联。
export function readPracticeNote(content: string) {
  return parsePracticeNote(content);
}

// 2026-12-14：按完整题目标识解除关联，保留正文和其他题目的标记。
export function unlinkPracticeNote(content: string, reference: string) {
  const { header, text } = parsePracticeNote(content, reference);
  return header + text;
}

// 2026-12-14：替换正文时原样保留关联标记，必要时补充分隔正文的换行。
export function replacePracticeNoteBody(header: string, text: string) {
  const separator = text && header.endsWith("-->") ? (header.includes("\r\n") ? "\r\n" : "\n") : "";
  return header + separator + text;
}

export function linkPracticeNote(content: string, reference: string) {
  if (readPracticeNote(content).references.includes(reference)) return content;
  const token = encodeURIComponent(reference).replace(/-/g, "%2D");
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  // return `<!-- ietls4pass-practice: ${token} -->${newline}${content}`;
  // 2026-12-14：给已有笔记添加关联时保持 UTF-8 标记在整个文件的开头。
  const start = content.startsWith("\uFEFF") ? 1 : 0;
  return `${content.slice(0, start)}<!-- ietls4pass-practice: ${token} -->${newline}${content.slice(start)}`;
}
