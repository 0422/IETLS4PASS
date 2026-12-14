// 2026-11-21：以 React 元素预览课程笔记的常见 Markdown 结构。
import { createElement } from "react";
import type { ReactNode } from "react";
// 2026-12-13：真题关联随 Markdown 文件保存，阅读视图展示正文。
import { readPracticeNote } from "../domain/practiceNote";

function inline(text: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(/`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^\s)]+)\)/g)) {
    const start = match.index;
    tokens.push(text.slice(cursor, start));
    if (match[1]) tokens.push(<code key={start}>{match[1]}</code>);
    else if (match[2]) tokens.push(<strong key={start}>{match[2]}</strong>);
    else if (match[3]) tokens.push(<em key={start}>{match[3]}</em>);
    else if (/^(?:https?:\/\/|mailto:)/i.test(match[5])) {
      tokens.push(<a key={start} href={match[5]} target="_blank" rel="noreferrer">{match[4]}</a>);
    } else tokens.push(match[0]);
    cursor = start + match[0].length;
  }
  tokens.push(text.slice(cursor));
  return tokens;
}

const headingPattern = /^(#{1,6})\s+(.+)$/;
const fencePattern = /^ {0,3}(`{3,}|~{3,})/;
const listPattern = /^\s*([-+*]|\d+\.)\s+(.+)$/;
const quotePattern = /^\s*>\s?/;
const tableCells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
const tableStart = (line: string, separator = "") => line.includes("|") && separator.includes("|")
  && tableCells(separator).every((cell) => /^:?-{3,}:?$/.test(cell));

// 2026-12-11：写作报告优先按编号拆分章节，兼容只有 Markdown 标题的旧报告。
interface MarkdownHeading { index: number; level: number; section: number | undefined }

function reportHeadings(headings: MarkdownHeading[]) {
  const numbered = headings.filter((heading) => heading.section !== undefined);
  if (numbered.length > 1 && numbered.every((heading, index) => index === 0 ||
      Number(heading.section) > Number(numbered[index - 1].section))) return numbered;
  const first = headings[0];
  const rest = headings.slice(1);
  const candidates = first && rest.length && rest.every((heading) => heading.level > first.level) ? rest : headings;
  const level = Math.min(...candidates.map((heading) => heading.level));
  return candidates.filter((heading) => heading.level === level);
}

// export function NoteMarkdown({ content }: { content: string }) {
// 2026-12-11：按调用方要求折叠报告，直接复用已渲染的 Markdown 节点。
export function NoteMarkdown({ content, foldSections = false }: { content: string; foldSections?: boolean }) {
  // const lines = content.split(/\r?\n/);
  // 2026-12-13：识别笔记首部的题目关联信息。
  const lines = readPracticeNote(content).text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  const headings: MarkdownHeading[] = [];
  for (let row = 0; row < lines.length;) {
    const line = lines[row];
    const key = row++;
    if (!line.trim()) continue;
    const fence = fencePattern.exec(line)?.[1];
    const heading = headingPattern.exec(line);
    const item = listPattern.exec(line);
    if (fence) {
      const code: string[] = [];
      while (row < lines.length && !lines[row].trim().startsWith(fence)) code.push(lines[row++]);
      if (row < lines.length) row++;
      blocks.push(<pre key={key}><code>{code.join("\n")}</code></pre>);
    } else if (heading) {
      // 2026-12-11：复用 Markdown 标题识别，代码块内的文字不会被当作报告章节。
      if (foldSections) {
        const section = /^([0-6])[.、．)）]/u.exec(heading[2])?.[1];
        headings.push({ index: blocks.length, level: heading[1].length, section: section === undefined ? undefined : Number(section) });
      }
      blocks.push(createElement(`h${heading[1].length}`, { key }, inline(heading[2])));
    } else if (item) {
      const ordered = /\d/.test(item[1]);
      const List = ordered ? "ol" : "ul";
      const values = [item[2]];
      while (row < lines.length) {
        const next = listPattern.exec(lines[row]);
        if (!next || /\d/.test(next[1]) !== ordered) break;
        values.push(next[2]);
        row++;
      }
      blocks.push(<List key={key}>{values.map((value, index) => <li key={index}>{inline(value)}</li>)}</List>);
    } else if (quotePattern.test(line)) {
      const quote = [line.replace(quotePattern, "")];
      while (row < lines.length && quotePattern.test(lines[row])) quote.push(lines[row++].replace(quotePattern, ""));
      blocks.push(<blockquote key={key}>{inline(quote.join("\n"))}</blockquote>);
    } else if (tableStart(line, lines[row])) {
      const headers = tableCells(line);
      const rows: string[][] = [];
      row++;
      while (row < lines.length && lines[row].includes("|")) rows.push(tableCells(lines[row++]));
      blocks.push(<table key={key}><thead><tr>{headers.map((cell, index) => <th key={index}>{inline(cell)}</th>)}</tr></thead>
        <tbody>{rows.map((values, index) => <tr key={index}>{headers.map((_, column) => <td key={column}>{inline(values[column] ?? "")}</td>)}</tr>)}</tbody></table>);
    } else {
      const paragraph = [line];
      while (row < lines.length && lines[row].trim() && !headingPattern.test(lines[row]) && !fencePattern.test(lines[row])
        && !listPattern.test(lines[row]) && !quotePattern.test(lines[row]) && !tableStart(lines[row], lines[row + 1])) {
        paragraph.push(lines[row++]);
      }
      blocks.push(<p key={key}>{inline(paragraph.join("\n"))}</p>);
    }
  }
  // 2026-12-11：折叠时保留正文节点和原有文字顺序，可按原偏移恢复写作高亮。
  const sections = headings.length ? reportHeadings(headings) : [];
  if (sections.length) return <div className="course-note-markdown">
    {blocks.slice(0, sections[0].index)}
    {sections.map(({ index }, position) => <details className="writing-analysis-section" key={index}>
      <summary>{blocks[index]}</summary>
      <div className="writing-analysis-section-body">{blocks.slice(index + 1, sections[position + 1]?.index)}</div>
    </details>)}
  </div>;
  return <div className="course-note-markdown">{blocks}</div>;
}
