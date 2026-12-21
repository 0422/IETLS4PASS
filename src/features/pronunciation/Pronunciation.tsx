// 2027-01-11?????????????????????
// 2026-12-03：大厅负责课程导航，专项页复用题型、录音和评估交互。
// 2026-12-03：使用图标返回键，为卡片内容留出顶部空间。
// import { AudioLines, BookOpen, ClipboardList, Headphones, Mic, Settings2, Target, Volume2 } from "lucide-react";
import { ArrowLeft, AudioLines, BookOpen, ClipboardList, Headphones, Mic, Settings2, Target, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
// 2026-12-03：把默认题写入地址，完成一道题后继续停留在该题。
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { assessmentAvailability, capabilities, courseProgress } from "../../domain/pronunciation";
import type { AssessmentResult, AudioInterval, PronunciationAttempt, PronunciationExercise, PronunciationRule } from "../../domain/pronunciation";
import { courseById, courseSections, exerciseById, ruleById, rules } from "../../domain/pronunciationCatalog";
import { errorText, pronunciationDesktop } from "../../services/desktop";
import { useAudioRecorder } from "../../hooks/useAudioRecorder";
import { usePronunciationAttempts, usePronunciationSettings } from "./usePronunciationData";

const root = "/pronunciation";
const settingsPath = "/settings/pronunciation-models";
const courseUrl = (course: string, exercise?: string) =>
  `${root}?course=${encodeURIComponent(course)}${exercise ? `&exercise=${encodeURIComponent(exercise)}` : ""}`;
const viewUrl = (view: string, rule?: string) => `${root}?view=${view}${rule ? `&rule=${encodeURIComponent(rule)}` : ""}`;
const completedFrom = (attempts: PronunciationAttempt[]) => new Set(attempts.map(({ exerciseId }) => exerciseId));

// 2026-12-03：返回入口只显示图标，名称通过无障碍标签和悬浮提示提供。
function HallBackLink() {
  return <Link className="button secondary" to={root} aria-label="返回训练大厅" title="返回训练大厅">
    <ArrowLeft size={16} aria-hidden="true" />
  </Link>;
}

function usePlayback(onError: (message: string) => void) {
  const current = useRef<{ element: HTMLAudioElement; url?: string }>();
  const request = useRef(0);
  // 2026-12-20：课程改用系统朗读，录音、回听及离页时仅中止本页发起的朗读。
  const speech = useRef<SpeechSynthesisUtterance>();

  function stop() {
    request.current++;
    if (speech.current) {
      speech.current = undefined;
      window.speechSynthesis.cancel();
    }
    current.current?.element.pause();
    if (current.current?.url) URL.revokeObjectURL(current.current.url);
    current.current = undefined;
  }

  // 2026-12-20：辨音题仍可听到隐藏的原词，用户录音继续走原来的音频回放。
  function speak({ reference, locale }: PronunciationExercise) {
    stop();
    onError("");
    const unavailable = "无法朗读，请检查系统是否已安装英语语音包。";
    if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === "undefined") return onError(unavailable);
    const utterance = new SpeechSynthesisUtterance(reference);
    utterance.lang = locale;
    utterance.onend = () => { if (speech.current === utterance) speech.current = undefined; };
    utterance.onerror = () => {
      if (speech.current !== utterance) return;
      speech.current = undefined;
      onError(unavailable);
    };
    speech.current = utterance;
    window.speechSynthesis.speak(utterance);
  }

  // async function play(source: string | Blob | (() => Promise<ArrayBuffer>), interval?: AudioInterval) {
  // 2026-12-20：仅回放当次录音或从历史记录读取的音频。
  async function play(source: Blob | (() => Promise<ArrayBuffer>), interval?: AudioInterval) {
    stop();
    const id = request.current;
    try {
      const resolved = typeof source === "function" ? new Blob([await source()], { type: "audio/wav" }) : source;
      if (request.current !== id) return;
      // const url = typeof resolved === "string" ? undefined : URL.createObjectURL(resolved);
      // const element = new Audio(url ?? (resolved as string));
      const url = URL.createObjectURL(resolved);
      const element = new Audio(url);
      current.current = { element, url };
      if (interval) {
        element.onloadedmetadata = () => {
          if (request.current === id && interval.startMs < element.duration * 1000) element.currentTime = interval.startMs / 1000;
        };
        element.ontimeupdate = () => { if (request.current === id && element.currentTime * 1000 >= interval.endMs) stop(); };
      }
      element.onended = () => { if (request.current === id) stop(); };
      element.onerror = () => { if (request.current === id) { stop(); onError("暂时无法播放这段音频。"); } };
      await element.play();
    } catch (failure) {
      if (request.current === id) { stop(); onError(errorText(failure)); }
    }
  }

  useEffect(() => stop, []);
  // return { play, stop };
  return { play, speak, stop };
}

function encode(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("无法读取录音。"));
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result.split(",")[1]) : reject(new Error("录音格式无效。"));
    reader.readAsDataURL(blob);
  });
}

function Hall({ completed, loading }: { completed: ReadonlySet<string>; loading: boolean }) {
  const settings = usePronunciationSettings();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function select(id: string) {
    setBusy(true);
    setError("");
    try { settings.update(await pronunciationDesktop.selectModel(id || null)); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }

  return <>
    {/* <h1>发音训练大厅</h1> */}
    {/* 2026-12-03：将发音工具和模型选择合在同一行，省去大厅标题。 */}
    <div className="pronunciation-topbar">
      <nav className="pronunciation-toolbar" aria-label="发音工具">
        <Link className="button secondary" to={viewUrl("knowledge")}><BookOpen size={16} />发音知识库</Link>
        <Link className="button secondary" to={viewUrl("history")}><ClipboardList size={16} />练习记录</Link>
        <Link className="button secondary" to={viewUrl("diagnosis")}><Target size={16} />学习诊断</Link>
      </nav>
      <div className="pronunciation-toolbar">
        <label htmlFor="pronunciation-model">评估模型</label>
        <select id="pronunciation-model" value={settings.current?.id ?? ""} disabled={busy || !settings.data}
          onChange={(event) => void select(event.currentTarget.value)}>
          <option value="">离线练习</option>
          {/* {settings.data?.models.filter((model) => model.enabled).map((model) => <option key={model.id} value={model.id}>{model.name}</option>)} */}
          {/* 2026-12-10：模型下拉框说明本机运行环境是否已找到。 */}
          {/* {settings.data?.models.filter((model) => model.enabled).map((model) => <option key={model.id} value={model.id}
            disabled={model.providerId === "pronunciada" && settings.runtime.data === false}>
            {model.name}{model.providerId === "pronunciada" && settings.runtime.data === false ? " · 需运行环境" : ""}
          </option>)} */}
          {/* 2026-12-20：大厅和评估按钮使用同一检测结果。 */}
          {settings.options.map(({ id, label, disabled }) =>
            <option key={id} value={id} disabled={disabled}>{label}</option>)}
        </select>
        <Link className="button secondary" to={settingsPath} title="模型设置" aria-label="模型设置"><Settings2 size={16} /></Link>
      </div>
    </div>
    {(error || settings.error) && <p className="notice danger" role="alert">{error || errorText(settings.error)}</p>}
    {courseSections.map((section) => <section className="card pronunciation-section" key={section.title}>
      <h2>{section.title}</h2>
      <div className="pronunciation-courses">
        {section.courses.map((course) => {
          const progress = courseProgress(course, exerciseById, completed);
          return <Link className="pronunciation-course" to={courseUrl(course.id)} key={course.id}
            aria-label={`${course.title}，${progress.total ? (loading ? "正在读取进度" : `已完成 ${progress.done}/${progress.total}`) : "暂无练习"}`}>
            <span className="pronunciation-course-ring" aria-hidden="true">{/* 2026-12-03：真正的题目完成比例驱动圆环。 */}
              <svg viewBox="0 0 64 64" focusable="false">
                <circle cx="32" cy="32" r="29" />
                <circle className="pronunciation-course-progress" cx="32" cy="32" r="29" pathLength="100"
                  strokeDasharray={`${loading ? 0 : progress.percent} 100`} />
              </svg>
              <span>{course.symbol}</span>
            </span>
            <strong>{course.title}</strong>
            <small className="muted">{progress.total ? (loading ? "…" : `${progress.percent}%`) : "暂无练习"}</small>
          </Link>;
        })}
      </div>
    </section>)}
  </>;
}

function RuleContent({ rule }: { rule: PronunciationRule }) {
  return <div className="pronunciation-rule">
    <p>{rule.explanation}</p>
    <dl><dt>适用条件</dt><dd>{rule.conditions}</dd><dt>例外</dt><dd>{rule.exceptions}</dd>
      <dt>示例</dt><dd>{rule.example}</dd></dl>
  </div>;
}

function AssessmentFeedback({ result, replay }: { result: AssessmentResult; replay: (interval: AudioInterval) => void }) {
  const findings = result.findings;
  const labels = { observed: "已观察到", acceptableVariant: "合理变体", suspectedError: "疑似偏差",
    indeterminate: "无法判断", unassessed: "未评估" };
  // 2026-12-03：缺失评分明确标记，避免用户把缺失值看成零分。
  const unavailable = [
    result.overall == null && "总体", !result.words?.length && "单词", !result.syllables?.length && "音节",
    !result.phonemes?.length && "音素",
    // 2026-12-10：本机评估缺少重音匹配数据时，在反馈中说明。
    result.source.providerId === "pronunciada" && !result.wordStress?.length && "单词重音",
  ].filter(Boolean);
  return <div className="pronunciation-results">
    <div className="pronunciation-toolbar"><strong>评估结果</strong><span className="muted">
      {result.source.modelName}{result.source.version ? ` · ${result.source.version}` : ""}</span>
      {result.overall !== undefined && <span>{result.overall} / 100</span>}
    </div>
    {!!unavailable.length && <p className="muted">未评估 · {unavailable.join("、")}</p>}
    {findings.length === 0 && <p className="muted">目标规则未评估。</p>}
    {findings.map((finding, index) => <div key={`${finding.ruleId}-${index}`}>
      <div className="pronunciation-toolbar">
        <span>{ruleById.get(finding.ruleId)?.title ?? finding.ruleId} · {labels[finding.status]}</span>
        {finding.interval && <button className="text-button" onClick={() => replay(finding.interval!)}>回听片段</button>}
      </div>
      {finding.suggestion && <p>{finding.suggestion}</p>}
    </div>)}
    {([["words", "单词"], ["syllables", "音节"], ["phonemes", "音素"]] as const).map(([field, title]) => {
      const scores = result[field];
      return scores?.length ? <details key={field}><summary>{title}评分</summary>
        <div className="pronunciation-capabilities">{scores.map((score, index) => <span key={index}>
          {score.interval ? <button className="text-button" onClick={() => replay(score.interval!)}>{score.text}</button> : score.text}
          {" "}{score.score}
        </span>)}</div></details> : null;
    })}
    {/* 2026-12-10：单词重音匹配以概率展示，并复用片段回听。 */}
    {!!result.wordStress?.length && <details><summary>单词重音匹配</summary>
      <div className="pronunciation-capabilities">{result.wordStress.map(({ text, probability, interval }, index) => <span key={index}>
        {interval ? <button className="text-button" onClick={() => replay(interval)}>{text}</button> : text}
        {` ${(probability * 100).toFixed(1)}%`}
      </span>)}</div>
    </details>}
  </div>;
}

function Exercise({ exercise, append }: { exercise: PronunciationExercise; append: (attempt: PronunciationAttempt) => void }) {
  const settings = usePronunciationSettings();
  // const availability = assessmentAvailability(settings.current, exercise.requires);
  // 2026-12-10：本机模型可先给出通用评分，题目专项规则仍由评估结果标记。
  const localAssessment = settings.current?.providerId === "pronunciada";
  const required = localAssessment ? [] : exercise.requires;
  const availability = assessmentAvailability(settings.current, required);
  const [error, setError] = useState("");
  const [option, setOption] = useState<number>();
  const [submitted, setSubmitted] = useState<PronunciationAttempt>();
  const [recording, setRecording] = useState<{ id: string; blob: Blob }>();
  const savedRecording = useRef<PronunciationAttempt>();
  const [result, setResult] = useState<AssessmentResult>();
  const [pending, setPending] = useState(false);
  const running = useRef(false);
  const requestId = useRef<string>();
  const [assessing, setAssessing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const audio = usePlayback(setError);
  const recorder = useAudioRecorder((take) => {
    savedRecording.current = undefined;
    setRecording({ id: crypto.randomUUID(), blob: new Blob([new Uint8Array(take.bytes)], { type: "audio/wav" }) });
    setResult(undefined);
    setSubmitted(undefined);
  }, setError);
  const choice = exercise.kind === "recognition" || exercise.kind === "listening";
  const canRecord = exercise.kind === "imitation" || exercise.kind === "assessment";
  // const assessment = exercise.kind === "assessment";
  // 2026-12-10：选用本机模型时，已有录音的模仿题也可以评估。
  const assessment = exercise.kind === "assessment" || (localAssessment && canRecord);

  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError("");
    try { await action(); }
    catch (failure) { setError(errorText(failure)); }
    finally { setPending(false); running.current = false; }
  }

  async function save(answer?: number) {
    if (recording && savedRecording.current?.id === recording.id) return savedRecording.current;
    const attempt = await pronunciationDesktop.saveAttempt({
      id: recording?.id ?? crypto.randomUUID(), exerciseId: exercise.id, answer,
      correct: answer === undefined ? undefined : answer === exercise.correctOption,
      recording: recording && await encode(recording.blob),
    });
    if (recording) savedRecording.current = attempt;
    append(attempt);
    setSubmitted(attempt);
    return attempt;
  }

  function submitAssessment() {
    void run(async () => {
      const attempt = await save();
      const id = crypto.randomUUID();
      requestId.current = id;
      setAssessing(true);
      try {
        // const response = await pronunciationDesktop.assess({ requestId: id, attemptId: attempt.id,
        //   reference: exercise.reference, locale: exercise.locale, ruleIds: exercise.ruleIds, required: exercise.requires ?? [] });
        // 2026-12-10：用题目原文评估当前录音，并锁定点击时选择的模型。
        const response = await pronunciationDesktop.assess({ requestId: id, attemptId: attempt.id, modelId: settings.current?.id,
          reference: exercise.reference, locale: exercise.locale, ruleIds: exercise.ruleIds, required: required ?? [] });
        append(response);
        setResult(response.assessments?.find((item) => item.requestId === id));
      } finally {
        requestId.current = undefined;
        setAssessing(false);
        setCancelling(false);
      }
    });
  }

  function cancelAssessment() {
    const id = requestId.current;
    if (!id) return;
    setCancelling(true);
    void pronunciationDesktop.cancel(id).catch((failure: unknown) => { setCancelling(false); setError(errorText(failure)); });
  }

  const startRecording = () => { audio.stop(); setError(""); recorder.start(); };
  return <article className="card pronunciation-exercise">
    {/* <h2>{choice ? (exercise.kind === "recognition" ? "辨识语流" : "听音辨析") : exercise.title}</h2> */}
    {exercise.kind !== "listening" && <p className="pronunciation-reference" lang="en">{exercise.reference}</p>}
    {exercise.kind === "knowledge" && exercise.ruleIds.map((id) => {
      const rule = ruleById.get(id);
      return rule && <RuleContent key={id} rule={rule} />;
    })}
    <div className="pronunciation-toolbar">
      {/* 2026-12-20：保留原六道练习的播放入口，知识卡无需朗读。 */}
      {(choice || canRecord) && <button className="button secondary" disabled={recorder.state !== "idle"}
        onClick={() => audio.speak(exercise)}><Volume2 size={16} />系统朗读</button>}
      {canRecord && (recorder.microphone === "off" ? <button className="button primary" disabled={pending}
        onClick={() => void recorder.enable()}><Mic size={16} />启用麦克风</button>
        : <button type="button" className={`button primary speaking-microphone${recorder.state === "recording" ? " recording" : ""}`}
          disabled={pending || recorder.microphone !== "ready" || recorder.state === "finishing"}
          onPointerDown={(event) => { if (event.button === 0) { event.currentTarget.setPointerCapture(event.pointerId); startRecording(); } }}
          onPointerUp={() => recorder.stop()} onPointerCancel={() => recorder.stop(false)} onLostPointerCapture={() => recorder.stop()}
          onKeyDown={(event) => {
            if (event.key === " " || event.key === "Enter") { event.preventDefault(); if (!event.repeat) startRecording(); }
          }}
          onKeyUp={(event) => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); recorder.stop(); } }}
          onBlur={() => recorder.stop(false)}><Mic size={16} />
          {recorder.microphone === "opening" ? "连接麦克风…" : recorder.state === "recording" ? "松手结束"
            : recorder.state === "finishing" ? "正在收尾…" : recording ? "按住重录" : "按住录音"}</button>)}
      {recording && <button className="button secondary" disabled={recorder.state !== "idle"}
        onClick={() => void audio.play(recording.blob)}><Headphones size={16} />回听</button>}
      {/* 2026-12-03：将知识入口放入操作栏，题面直接显示当前素材。 */}
      {exercise.ruleIds.map((id) => <Link className="text-button" key={id}
        to={viewUrl("knowledge", id)}>{ruleById.get(id)?.title ?? "知识点"}</Link>)}
    </div>
    {choice && <fieldset className="pronunciation-options">
      <legend>答案</legend>
      {exercise.options?.map((label, index) => <label key={label}><input type="radio" name="pronunciation-answer" checked={option === index}
        disabled={pending || !!submitted} onChange={() => setOption(index)} />{label}</label>)}
    </fieldset>}
    {submitted?.correct !== undefined && <p role="status">
      {submitted.correct ? "回答正确" : `正确答案：${exercise.options?.[exercise.correctOption ?? -1] ?? ""}`}</p>}
    <div className="pronunciation-toolbar">
      {choice && (submitted ? <button className="button secondary" onClick={() => { setSubmitted(undefined); setOption(undefined); }}>再练一次</button>
        : <button className="button primary" disabled={option === undefined || pending} onClick={() => void run(async () => { await save(option); })}>提交答案</button>)}
      {exercise.kind === "knowledge" && <button className="button primary" disabled={pending || !!submitted}
        onClick={() => void run(async () => { await save(); })}>{submitted ? "已完成" : "标记完成"}</button>}
      {recording && <button className="button secondary" disabled={pending || recorder.state !== "idle" || !!submitted}
        onClick={() => void run(async () => { await save(); })}>{submitted ? "已保存" : "保存练习"}</button>}
      {/* {assessment && availability.state === "ready" && <button className="button primary"
        disabled={pending || !recording || recorder.state !== "idle"} onClick={submitAssessment}
        title={`将本次录音发送给 ${settings.current?.name}`}>{assessing ? "评估中…" : result ? "重新评估" : "提交评估"}</button>} */}
      {/* 2026-12-10：本机评分按钮提示录音在本机处理。 */}
      {/* 2026-12-10：运行环境缺失时先显示恢复入口。 */}
      {assessment && availability.state === "ready" && <button className="button primary"
        // disabled={pending || !recording || recorder.state !== "idle" || (localAssessment && settings.runtime.data === false)} onClick={submitAssessment}
        disabled={pending || !recording || recorder.state !== "idle" || (localAssessment && settings.runtimeAvailable !== true)} onClick={submitAssessment}
        title={localAssessment ? "使用本机 Pronunciada 评估本次录音" : `将本次录音发送给 ${settings.current?.name}`}>
        {assessing ? "评估中…" : result ? "重新评估" : "提交评估"}</button>}
      {assessing && <button className="button secondary" disabled={cancelling} onClick={cancelAssessment}>取消评估</button>}
    </div>
    {assessment && availability.state === "offline" && <p className="muted">离线练习 · 未评估</p>}
    {/* 2026-12-10：已有本机选择在新设备上也可看见缺失原因。 */}
    {/* {assessment && localAssessment && settings.runtime.data === false && <p className="notice" role="status"> */}
    {assessment && localAssessment && settings.runtimeAvailable === undefined && <p className="notice" role="status">正在查看本机运行环境…</p>}
    {assessment && localAssessment && settings.runtimeAvailable === false && <p className="notice" role="status">
      当前机器缺少 Pronunciada 运行环境。<Link to={settingsPath}>查看发音评估模型设置</Link>
    </p>}
    {assessment && availability.state === "missing" && <p className="muted">未评估 · {availability.missing.map((id) =>
      `${capabilities[id]}${settings.current?.capabilities[id] === "unsupported" ? "不支持" : "尚未验证"}`).join("、")}</p>}
    {result && recording && <AssessmentFeedback result={result} replay={(interval) => void audio.play(recording.blob, interval)} />}
    {error && <p className="notice danger" role="alert">{error}</p>}
  </article>;
}

function CoursePage({ courseId, exerciseId, completed, append }: { courseId: string; exerciseId: string | null;
  completed: ReadonlySet<string>; append: (attempt: PronunciationAttempt) => void }) {
  const course = courseById.get(courseId);
  // if (!course) return <><Link className="back-link" to={root}>返回训练大厅</Link><p className="notice">未找到课程。</p></>;
  // 2026-12-03：无效课程也复用模块的返回工具栏。
  if (!course) return <><div className="pronunciation-toolbar"><HallBackLink /></div><p className="notice">未找到课程。</p></>;
  const ids = [...new Set(course.groups.flatMap(({ exerciseIds }) => exerciseIds).filter((id) => exerciseById.has(id)))];
  const currentId = exerciseId && ids.includes(exerciseId) ? exerciseId : ids.find((id) => !completed.has(id)) ?? ids[0];
  const exercise = currentId ? exerciseById.get(currentId) : undefined;
  const index = currentId ? ids.indexOf(currentId) : -1;
  // 2026-12-03：先确定当前题再开放作答，完成状态变化时不会自动换题。
  if (currentId && exerciseId !== currentId) return <Navigate replace to={courseUrl(courseId, currentId)} />;
  return <>
    {/* <Link className="back-link" to={root}>返回训练大厅</Link>
    <div className="section-heading"><h1>{course.title}</h1>{index >= 0 && <span className="muted">{index + 1} / {ids.length}</span>}</div> */}
    {/* 2026-12-03：专项顶部只保留返回和题号。 */}
    <div className="pronunciation-topbar">
      <HallBackLink />
      {index >= 0 && <span className="muted">{index + 1} / {ids.length}</span>}
    </div>
    <div className="pronunciation-workspace">
      <nav className="card pronunciation-directory" aria-label="课程目录">
        {course.groups.map(({ title, exerciseIds }) => <details key={title}
          open={exerciseIds.includes(currentId ?? "") || undefined}>
          <summary>{title}</summary>
          {exerciseIds.length === 0 && <span className="muted">暂无练习</span>}
          {exerciseIds.map((id) => {
            const item = exerciseById.get(id);
            return item && <Link className="pronunciation-item" key={id} aria-current={currentId === id ? "page" : undefined}
              to={courseUrl(course.id, id)}>
              <span className={completed.has(id) ? "pronunciation-done" : "muted"} aria-label={completed.has(id) ? "已完成" : "未完成"}>●</span>
              {item.title}</Link>;
          })}
        </details>)}
        {course.groups.length === 0 && <span className="muted">暂无练习</span>}
      </nav>
      <div className="pronunciation-content">
        {exercise ? <Exercise key={exercise.id} exercise={exercise} append={append} />
          : <section className="card empty"><AudioLines size={24} /><p>暂无练习素材。</p></section>}
        {index >= 0 && ids.length > 1 && <div className="pronunciation-pagination">
          {ids[index - 1] ? <Link className="button secondary" to={courseUrl(course.id, ids[index - 1])}>上一题</Link> : <span />}
          {ids[index + 1] && <Link className="button primary" to={courseUrl(course.id, ids[index + 1])}>下一题</Link>}
        </div>}
      </div>
    </div>
  </>;
}

function coursesForExercise(id: string) {
  return [...courseById.values()].filter((course) => course.groups.some((group) => group.exerciseIds.includes(id)));
}

function Knowledge({ ruleId }: { ruleId: string | null }) {
  const selected = ruleId ? ruleById.get(ruleId) : undefined;
  return <>
    {/* <h1>发音知识库</h1> */}
    {(selected ? [selected] : rules).map((rule) => {
      const related = [...exerciseById.values()].filter((exercise) => exercise.ruleIds.includes(rule.id));
      const courses = new Map(related.flatMap((exercise) => coursesForExercise(exercise.id).map((course) => [course.id, course] as const)));
      return <article className="card" key={rule.id}><h2>{rule.title}</h2><RuleContent rule={rule} />
        <div className="pronunciation-toolbar">{[...courses.values()].map((course) =>
          <Link className="text-button" key={course.id} to={courseUrl(course.id)}>{course.title}</Link>)}</div>
      </article>;
    })}</>;
}

function Records({ attempts }: { attempts: PronunciationAttempt[] }) {
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<string>();
  const audio = usePlayback(setError);
  return <>
    {/* <div className="section-heading"><h1>练习记录</h1></div> */}
    {error && <p className="notice danger" role="alert">{error}</p>}
    {!attempts.length && <div className="card empty"><p>暂无练习记录。</p></div>}
    {[...attempts].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((attempt) => {
      const id = attempt.audioId;
      const replay = (interval?: AudioInterval) => { if (id) void audio.play(() => pronunciationDesktop.readAudio(id), interval); };
      const course = coursesForExercise(attempt.exerciseId)[0];
      return <article className="card pronunciation-history" key={attempt.id}>
        <div className="section-heading">
          <div><h2>{exerciseById.get(attempt.exerciseId)?.title ?? attempt.exerciseId}</h2>
            <time dateTime={attempt.createdAt} className="muted">{new Date(attempt.createdAt).toLocaleString()}</time>
            <span className="muted"> · {attempt.assessments?.at(-1)?.source.modelName ??
              (attempt.correct === undefined ? "未评估" : attempt.correct ? "回答正确" : "回答错误")}</span></div>
          <div className="pronunciation-toolbar">
            {id && <button className="button secondary" onClick={() => replay()}>回听</button>}
            {!!attempt.assessments?.length && <button className="text-button" aria-expanded={expanded === attempt.id}
              onClick={() => setExpanded(expanded === attempt.id ? undefined : attempt.id)}>评估详情</button>}
            {course && <Link className="text-button" to={courseUrl(course.id, attempt.exerciseId)}>复练</Link>}
          </div>
        </div>
        {expanded === attempt.id && attempt.assessments?.map((result) =>
          <AssessmentFeedback key={result.requestId} result={result} replay={replay} />)}
      </article>;
    })}
  </>;
}

function Diagnosis({ attempts }: { attempts: PronunciationAttempt[] }) {
  const [ruleFilter, setRuleFilter] = useState("");
  const [after, setAfter] = useState("");
  const findings = attempts.flatMap((attempt) => (attempt.assessments ?? []).flatMap((result) => {
    if (after && new Date(result.assessedAt) < new Date(`${after}T00:00:00`)) return [];
    return result.findings.flatMap((finding) => finding.status === "suspectedError" && finding.evidence?.length
      && (!ruleFilter || finding.ruleId === ruleFilter) ? [{ attempt, finding, result }] : []);
  }));
  return <>
    {/* <div className="section-heading"><h1>发音学习诊断</h1></div> */}
    <div className="pronunciation-toolbar"><label>规则 <select value={ruleFilter} onChange={(e) => setRuleFilter(e.currentTarget.value)}>
      <option value="">全部</option>{rules.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select></label>
      <label>起始日期 <input type="date" value={after} onChange={(e) => setAfter(e.currentTarget.value)} /></label></div>
    {!findings.length && <div className="card empty"><p>暂无可用于诊断的发音评估证据。</p></div>}
    {findings.map(({ attempt, finding, result }, index) => {
      const course = coursesForExercise(attempt.exerciseId)[0];
      return <article className="card pronunciation-history" key={`${attempt.id}-${index}`}>
        <div className="section-heading"><h2>{ruleById.get(finding.ruleId)?.title ?? finding.ruleId}</h2>
          {course && <Link className="text-button" to={courseUrl(course.id, attempt.exerciseId)}>专项复练</Link>}</div>
        <p className="muted">{result.source.modelName} {result.source.version} · {finding.errorType ?? "疑似偏差"} · {new Date(result.assessedAt).toLocaleDateString()}</p>
        {finding.suggestion && <p>{finding.suggestion}</p>}
      </article>;
    })}
  </>;
}

export function Pronunciation() {
  const [params] = useSearchParams();
  const attempts = usePronunciationAttempts();
  const list = attempts.data ?? [];
  const courseId = params.get("course");
  const view = params.get("view");
  const completed = completedFrom(list);
  return <section className="pronunciation-page">
    {attempts.error && <p className="notice danger" role="alert">{errorText(attempts.error)}</p>}
    {courseId ? (attempts.isLoading ? <p role="status">正在读取课程进度…</p>
      : <CoursePage key={courseId} courseId={courseId} exerciseId={params.get("exercise")}
        completed={completed} append={attempts.append} />)
      : view ? <>
        {/* <Link className="back-link" to={root}>返回训练大厅</Link> */}
        {/* 2026-12-03：辅助页面只保留返回和相关操作。 */}
        <div className="pronunciation-toolbar">
          <HallBackLink />
          {view === "knowledge" && ruleById.has(params.get("rule") ?? "") &&
            <Link className="text-button" to={viewUrl("knowledge")}>全部规则</Link>}
        </div>
        {view === "knowledge" ? <Knowledge ruleId={params.get("rule")} />
          : attempts.isLoading ? <p role="status">正在读取练习记录…</p>
          : view === "history" ? <Records attempts={list} /> : <Diagnosis attempts={list} />}
      </> : <Hall completed={completed} loading={attempts.isLoading} />}
  </section>;
}
