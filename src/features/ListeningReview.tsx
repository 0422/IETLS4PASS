// 2026-12-10：独立展示听力判分与标准答案，交卷后和资料失配时的回看共用。
import { useEffect, useRef } from "react";
import { answerText } from "../domain/scoring";
import type { PracticeRecord } from "../domain/types";

// 2026-11-29：空值和占位符不算作答，交卷得分和标准答案色块共用此判断。
function hasAnswerValue(value: string | null | undefined) {
  const text = value?.trim();
  return Boolean(text) && text !== "—";
}

// 2026-11-29：工具栏只显示得分，逐项统计放在悬停说明里。
export interface ListeningScore {
  points: number | null; possible: number | null; correct: number; wrong: number; blank: number;
}

export function listeningOutcome(record: PracticeRecord): ListeningScore {
  const details = record.details ?? [];
  const answered = details.filter(({ userAnswer }) =>
    (Array.isArray(userAnswer) ? userAnswer : [userAnswer]).some(hasAnswerValue));
  const correct = details.filter(({ points, possible }) => possible > 0 && points === possible).length;
  return { points: record.points, possible: record.possible, correct,
    wrong: answered.length - correct, blank: details.length - answered.length };
}

// 2026-11-29：交卷后左侧保留原题，题面底部只放一个标准答案内容框。
export function ListeningAnswerReview({ record, autoReveal = false }: {
  record: PracticeRecord; autoReveal?: boolean;
}) {
  const section = useRef<HTMLElement>(null);
  // 2026-11-29：刚交卷时把标准答案滚到左侧做题区内，完整可见时保持原位置。
  useEffect(() => {
    if (!autoReveal) return;
    const element = section.current;
    const container = element?.closest<HTMLElement>(".listening-question-content");
    if (!element || !container) return;
    const bounds = container.getBoundingClientRect();
    // 2026-12-21：跳到解析时优先让错因、提醒和答案一起出现，只滚动题目区域。
    // const own = element.getBoundingClientRect();
    // if (own.top >= bounds.top && own.bottom <= bounds.bottom) return;
    // element.scrollIntoView({ block: "start" });
    const actions = container.querySelector<HTMLElement>(".practice-feedback");
    const top = (actions ?? element).getBoundingClientRect().top;
    const bottom = element.getBoundingClientRect().bottom;
    if (top >= bounds.top && bottom <= bounds.bottom) return;
    container.scrollTop += top - bounds.top;
  }, [autoReveal]);
  const details = record.details ?? [];
  return <section ref={section} className="listening-review" aria-label="正确答案与答题笔记">
    {/* 2026-11-29：标准答案放在独立内容框内，从左到右排列并沿用交卷判分的颜色。 */}
    {details.length > 0 && <div className="listening-answer-key" aria-label="正确答案">
      <h3 className="listening-answer-key-title">正确答案</h3>
      <div className="listening-answer-key-items" role="list">
        {details.map((detail) => {
          const values = Array.isArray(detail.userAnswer) ? detail.userAnswer : [detail.userAnswer];
          const done = values.some(hasAnswerValue);
          const outcome = detail.possible > 0 && detail.points === detail.possible ? "correct" : done ? "incorrect" : "unanswered";
          return <span key={detail.questionId} role="listitem" className={`listening-answer-key-item ${outcome}`}
            aria-label={`第 ${detail.label} 题 标准答案 ${answerText(detail.correctAnswer)}`}
            title={`第 ${detail.label} 题 · 你的答案：${answerText(detail.userAnswer)}`}>
            <b>{detail.label}</b><span>{answerText(detail.correctAnswer)}</span>
          </span>;
        })}
      </div>
    </div>}
  </section>;
}
