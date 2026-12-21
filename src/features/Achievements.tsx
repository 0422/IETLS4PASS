// 2026-11-19：从正式记录生成成就，并把首次有效解锁时间保存到 SQLite。
import { useQuery, useQueryClient } from "@tanstack/react-query";
// 2026-11-27：总览成就卡使用折叠箭头，并支持旧链接定位。
import { Award, ChevronRight, LockKeyhole } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
// 2026-11-29：学习成就按听说读写和其他切换展示。
// 2026-12-01：听力成就按完成次数、场景覆盖、套题通关和得分四行展示。
import { achievementCategories, badges, listeningAchievementProgress, listeningMilestones, projectAchievements } from "../domain/achievements";
import type { AchievementCategory, Unlock } from "../domain/achievements";
import { dateText } from "../domain/records";
import { listeningRows } from "../domain/listening";
import type { ListeningDocument } from "../domain/listening";
import { isSubmittedSpeakingSession } from "../domain/speakingPractice";
// 2026-12-20：全局成就和成就卡只订阅总览统计，保留首次解锁算法。
import { desktop, desktopAvailable, documentsKey, errorText } from "../services/desktop";
import { useOverviewHistory, useOverviewRecords } from "./useOverviewHistory";
// 2026-12-02：9988 的练习进度参与成就投影。
import { useAnswerWordProgress } from "./answerWords/useAnswerWordProgress";

function useUnlocks() {
  return useQuery({ queryKey: documentsKey("achievements"), queryFn: () => desktop.documents<Unlock>("achievements"), enabled: desktopAvailable() });
}

export function AchievementProjection() {
  const cache = useQueryClient();
  // const records = useQuery({ queryKey: recordsKey, queryFn: desktop.records, enabled: desktopAvailable() });
  // const speaking = useQuery({ queryKey: documentsKey("speaking-sessions"),
  // queryFn: () => desktop.documents<SpeakingSession>("speaking-sessions"), enabled: desktopAvailable() });
  // const writing = useWritingSubmissions();
  const { records, speaking, writing } = useOverviewHistory();
  const listening = useQuery({ queryKey: documentsKey("listening"),
    queryFn: () => desktop.documents<ListeningDocument>("listening"), enabled: desktopAvailable() });
  const saved = useUnlocks();
  const answerWords = useAnswerWordProgress();
  // 2026-12-01：听力四行成就直接从题库目录和正式成绩计算进度。
  const listeningRowList = useMemo(() => listeningRows(listening.data ?? []), [listening.data]);
  // 2026-11-29：口语和写作提交也计入练习次数、连续天数和各科技能成就。
  const projected = useMemo(() => projectAchievements(records.data ?? [], {
    listeningRows: listeningRowList,
    speaking: (speaking.data ?? []).map(({ value }) => value).filter(isSubmittedSpeakingSession)
      .map((value) => ({ date: value.updatedAt, part: value.part, topicId: value.topicId, elapsedMs: value.elapsedMs })),
    writing: (writing.data ?? []).map(({ value }) => value).map((value) => ({
      date: value.submittedAt, task: value.task, questionId: value.questionId,
      // words: (value.answer ?? "").trim().split(/\s+/).filter(Boolean).length,
      words: value.words,
    })),
    answerWordUnlocks: answerWords.progress.unlocks,
  }), [records.data, speaking.data, writing.data, listeningRowList, answerWords.progress]);
  useEffect(() => {
    if (!saved.data || !projected.size) return;
    const current = new Map(saved.data.map(({ id, value }) => [id, value]));
    const changes = [...projected].filter(([id, next]) => {
      const previous = current.get(id);
      return previous === undefined || (next.unlockedAt !== null && (!previous.unlockedAt || next.unlockedAt < previous.unlockedAt));
    });
    if (changes.length) void Promise.all(changes.map(([id, value]) => desktop.put("achievements", id, value)))
      .then(() => cache.invalidateQueries({ queryKey: documentsKey("achievements") })).catch(() => {});
  }, [cache, projected, saved.data]);
  return null;
}

// 2026-11-27：成就独立页面改为总览底部的折叠区块。
export function Achievements({ reveal }: { reveal: boolean }) {
  const saved = useUnlocks();
  // const records = useQuery({ queryKey: recordsKey, queryFn: desktop.records, enabled: desktopAvailable() });
  const records = useOverviewRecords();
  const listening = useQuery({ queryKey: documentsKey("listening"),
    queryFn: () => desktop.documents<ListeningDocument>("listening"), enabled: desktopAvailable() });
  const lookup = new Map((saved.data ?? []).map(({ id, value }) => [id, value]));
  const [category, setCategory] = useState<AchievementCategory>("listening");
  const details = useRef<HTMLDetailsElement>(null);
  // 2026-11-27：通过旧链接进入时展开并滚动到成就卡，普通总览默认折叠。
  useLayoutEffect(() => {
    const disclosure = details.current;
    if (!disclosure) return;
    disclosure.open = reveal;
    if (reveal) disclosure.scrollIntoView({ block: "start" });
  }, [reveal]);
  // 2026-12-01：听力分类显示四行里程碑，其他分类继续使用原有徽章。
  const progress = useMemo(() => listeningAchievementProgress(records.data ?? [], listeningRows(listening.data ?? [])),
    [records.data, listening.data]);
  // 2026-12-02：听力分类合并 9988 答案词的四枚勋章，不再单独分类。
  const items = category === "listening"
    ? [
      ...listeningMilestones(progress).flatMap((row) => row.items),
      ...badges.filter(([id]) => id.startsWith("answer_words_")).map(([id, title]) => ({ id, title })),
    ]
    : badges.filter(([, , , group]) => group === category).map(([id, title]) => ({ id, title }));
  const unlocked = items.filter(({ id }) => lookup.has(id)).length;

  return <details className="card study-achievements" ref={details}>
    {/* 2026-11-29：分类按钮与块名同一行居中，点击时只切换分类，不折叠成就卡。 */}
    <summary>
      <span className="study-achievements-title">
        <ChevronRight className="study-achievements-chevron" size={16} aria-hidden="true" />
        <Award size={19} aria-hidden="true" />
        <span>学习成就</span>
      </span>
      <span className="study-achievements-tabs" role="group" aria-label="成就分类">
        {achievementCategories.map(([id, label]) => <button key={id} type="button" className="study-achievement-tab"
          aria-pressed={category === id}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setCategory(id);
            if (details.current) details.current.open = true;
          }}>{label}</button>)}
      </span>
      <small>已解锁 {saved.isLoading ? "—" : unlocked} / {items.length}</small>
    </summary>
    {saved.error && <p className="notice danger" role="alert">{errorText(saved.error)}</p>}
    {/* 2026-12-02：成就只展示徽章卡片，不再分行加说明文本。 */}
    <div className="milestone-list">{items.map(({ id, title }) => <MilestoneCard key={id} id={id}
      title={title} unlocked={lookup.has(id)} unlockedAt={lookup.get(id)?.unlockedAt} />)}</div>
  </details>;
}

// 2026-12-01：单张成就卡同时用于听力和其它分类。
function MilestoneCard({ id, title, unlocked, unlockedAt }: {
  id: string; title: string; unlocked: boolean; unlockedAt?: string | null;
}) {
  return <div key={id} className={`milestone ${unlocked ? "milestone-unlocked" : "milestone-locked"}`}>
    <b>{title}</b>
    {unlocked ? <small><Award size={14} aria-hidden="true" />已解锁 · {dateText(unlockedAt ?? undefined)}</small>
      : <small><LockKeyhole size={12} />待解锁</small>}
  </div>;
}
