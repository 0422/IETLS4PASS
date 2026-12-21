// 2026-12-19：本次请求、报告版本与保存操作绑定到当前学习工作区。
// 2027-01-11?????????????????????
import { useWorkspace } from "../components/WorkspaceGuard";
// 2026-12-21：回看和发起口语文本分析分开。
import { confirmAnalysis } from "../domain/analysisApproval";
// 2026-12-21：题库练习不依赖文本模型，反馈按本机考试目标分层。
import { useExamPlan } from "./ExamPlanSettings";
import { comparableSpeakingTurns, finishExhaustedBank, nextBankQuestion, speakingMaterial, speakingTurns } from "../domain/speakingPractice";
// 2026-11-21：口语真题详情按分 Part 的阶段、轮数和时间运行语音问答。
// 2026-11-21：考官音色偏好沿用工作区设置存储。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
// 2026-11-21：语音气泡负责播放图标，练习页保留麦克风图标。
import { Mic } from "lucide-react";
// 2026-12-19：待发送录音仅留在当前练习，切换或关闭前需要用户明确放弃。
import { useWorkspaceDraft, useWorkspaceLeave } from "../components/WorkspaceGuard";
import { trackWorkspaceWrite } from "../services/workspaceWrites";
// import { useEffect, useRef, useState } from "react";
// 2026-12-09：为分析开关与实际侧栏建立关联。
import { useEffect, useId, useRef, useState } from "react";
// 2026-12-12：口语左右布局的分隔条支持指针拖动和键盘调整。
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import { speakingTopicId } from "../domain/speaking";
import type { SpeakingTopic } from "../domain/speaking";
// 2026-11-21：本机合成与考官音色选择使用统一标识。
import { defaultExaminerVoice, examinerVoices, isExaminerVoice } from "../domain/kokoroSpeech";
import type { ExaminerVoice } from "../domain/kokoroSpeech";
import {
  // 2026-11-22：选题页面提交提示词文档标识与实际对话数据。
  awaitingQuestion, beginLongTurn, examinerRequest, finishSpeaking, pauseSpeaking, recordSpeakingAnswer,
  speakingDeadline, speakingElapsed, speakingLimits, speakingMode, speakingRoundCount, speakingRoundLimit,
  speakingTimeLimit, startSpeakingSession,
} from "../domain/speakingPractice";
// 2026-12-20：已确认的会话同时更新成就摘要，避免每次暂停、回答都再读取所有会话。
import type { SpeakingMessage, SpeakingMode, SpeakingSession, SpeakingSummary } from "../domain/speakingPractice";
// 2026-11-29：AI 分析结果保存为独立文档，供学习诊断和多次练习对比。
// import { speakingAnalysisDocument, speakingCoachRequest, speakingProgressRequest } from "../domain/speakingAnalysis";
// 2026-12-16：只使用当前话题的最近作答，避免旧报告混入本轮分析。
import { speakingAnalysisDocument, speakingCoachRequest } from "../domain/speakingAnalysis";
// 2026-12-20：口语报告使用发起时的会话修订号，过期结果只供回看，冲突不重发。
import type { SpeakingAnalysis } from "../domain/speakingAnalysis";
// import { speakingReportCurrent } from "../domain/studyDiagnosis";
// 2026-12-20：当前页附件和单题展示沿用学情的进度与报告状态。
import { speakingReportStatus } from "../domain/studyDiagnosis";
import { dateText } from "../domain/records";
// 2026-12-08：助手读取口语话题、文字作答和同场分析。
import { assistantText, useAssistantPageContext } from "../services/assistantContext";
// 2026-11-29：AI 分析的 Markdown 结果在右侧面板中显示。
import { NoteMarkdown } from "../components/NoteMarkdown";
// 2026-12-12：口语右栏沿用写作的做题笔记选择器和 Markdown 编辑器。
import { NoteEditorPanel, NotePicker, PracticeNoteButton, useNoteEditor } from "./notes/NoteEditor";
import { desktop, desktopAvailable, documentsKey, errorText } from "../services/desktop";
import type { Document } from "../services/desktop";
// 2026-11-21：考官问题交给后台 Kokoro 合成。
import { createKokoroSpeech } from "../services/kokoroSpeech";
import { formatClock } from "./reading/usePracticeClock";
// 2026-11-21：对话语音条和原录音播放独立于作答表单。
import { SpeakingMessages, useSpeakingPlayback } from "./SpeakingMessages";
// 2026-12-08：发送语音后预取本机评估，弹窗复用同一条请求。
import { speakingPronunciationQuery } from "./SpeakingPronunciationDialog";
import { useAudioRecorder } from "../hooks/useAudioRecorder";
import type { RecordedAudio } from "../hooks/useAudioRecorder";

const sessionsKey = documentsKey("speaking-sessions");
// 2026-11-29：口语分析独立于会话保存，重新分析只覆盖同一次练习的结果。
const analysesKey = documentsKey("speaking-analyses");
// 2026-11-21：保存开始下一轮时使用的考官音色。
const voicePreferenceKey = "speaking-examiner-voice";
const statuses = { questions: "问答", prepare: "准备", "long-turn": "陈述", "follow-up": "追问", finished: "已结束" };
const endLabels = { time: "时间到", rounds: "已完成规定轮数", manual: "已结束练习" };

// 2026-11-21：本次录音可在发送前试听，按会话隔离。
interface VoiceDraft {
  // 2026-12-21：原转写仅保留到发送或重录，用于标记校对状态。
  recognized?: string;
  sessionId: string;
  url: string;
  durationMs: number;
  // 2026-11-21：同一份试听用 WAV 在发送时附加到本机对话记录。
  id: string;
  blob: Blob;
}

// 2026-11-21：用请求对象隔离停止、切换音色或离开后的过期播放。
interface SynthesizedQuestion {
  audio?: HTMLAudioElement;
  url?: string;
}

// 2026-11-21：录音保存沿用 JSON 备份格式，转写继续使用原始 WAV。
function encodeRecording(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const fail = () => reject(new Error("无法读取本次录音。"));
    reader.onerror = fail;
    reader.onabort = fail;
    reader.onload = () => {
      if (typeof reader.result !== "string" || !reader.result.startsWith("data:audio/wav;base64,")) {
        fail();
        return;
      }
      resolve(reader.result.slice("data:audio/wav;base64,".length));
    };
    reader.readAsDataURL(blob);
  });
}

function canTranscribe(models: Awaited<ReturnType<typeof desktop.aiModels>> | undefined) {
  const active = models?.find((model) => model.active);
  if (!active?.hasApiKey) return false;
  try {
    const url = new URL(active.baseUrl);
    return url.origin === "https://api.deepseek.com";
  } catch { return false; }
}

function firstQuestion(content: string) {
  const question = content.trim().match(/[^?]*\?/)?.[0]?.trim();
  if (!question) throw new Error("考官未返回问题，请重试。");
  return question;
}

export function SpeakingPractice({ topic }: { topic: SpeakingTopic }) {
  // 2026-12-09：使用稳定标识连接侧栏和它的展开按钮。
  const analysisPanelId = useId();
  // 2026-12-12：笔记按钮关联口语右侧的笔记区域。
  const notePanelId = useId();
  const enabled = desktopAvailable();
  const cache = useQueryClient();
  // 2026-12-21：与阅读使用同一个工作区确认入口。
  // const workspaceId = useWorkspace().generation;
  const { generation: workspaceId, confirm } = useWorkspace();
  const target = useExamPlan().data?.bands.speaking;
  const [questionSource, setQuestionSource] = useState<"bank" | "model">("bank");
  const examinerPermission = useRef<{ session: string; id: number; model: string; baseUrl: string }>();
  const records = useQuery({ queryKey: sessionsKey, queryFn: () => desktop.documents<SpeakingSession>("speaking-sessions"), enabled });
  // 2026-11-29：该话题的历史 AI 分析用于面板回看和多次练习对比。
  const analyses = useQuery({ queryKey: analysesKey, queryFn: () => desktop.documents<SpeakingAnalysis>("speaking-analyses"), enabled });
  const models = useQuery({ queryKey: ["ai-model-connections"], queryFn: desktop.aiModels, enabled });
  // 2026-11-21：记住考试外选择的音色，场内回放使用会话中的音色。
  const voicePreference = useQuery({
    queryKey: documentsKey("settings"), queryFn: () => desktop.documents<unknown>("settings"), enabled,
    select: (values) => {
      const voice = values.find(({ id }) => id === voicePreferenceKey)?.value;
      return isExaminerVoice(voice) ? voice : defaultExaminerVoice;
    },
  });
  const voiceChange = useMutation({
    mutationFn: (voice: ExaminerVoice) => desktop.put("settings", voicePreferenceKey, voice),
    onSuccess: () => cache.invalidateQueries({ queryKey: documentsKey("settings") }),
    onError: (reason) => setError(errorText(reason)),
  });
  const nextVoice = (voiceChange.isPending ? voiceChange.variables : voicePreference.data) ?? defaultExaminerVoice;
  const [selectedId, setSelectedId] = useState<string>();
  // 2026-11-29：开始新一轮前选择严格计时或练习模式，沿用上次所处的模式。
  const [mode, setMode] = useState<SpeakingMode>("timed");
  const sessions = (records.data ?? []).map(({ value }) => value).filter((item) => item.topicId === speakingTopicId(topic))
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt));
  const session = sessions.find(({ id }) => id === selectedId) ?? sessions[0];
  const [input, setInput] = useState("");
  // 2026-11-21：转写先进入输入框，录音仅用于本轮预览。
  const [voiceDraft, setVoiceDraft] = useState<VoiceDraft>();
  const previewAudio = useRef<HTMLAudioElement>(null);
  const [error, setError] = useState("");
  // 2026-11-21：区分考官当前播报与考生原录音回放。
  const [playingQuestion, setPlayingQuestion] = useState<number>();
  const recordedAudio = useSpeakingPlayback(setError);
  const [operation, setOperation] = useState("");
  const [voicing, setVoicing] = useState(false);
  // 2026-11-29：AI 分析面板和结果只在需要时展开或请求。
  // const [detail, setDetail] = useState(false);
  // 2026-12-12：口语分析和笔记共用右栏，笔记草稿随本题页保留。
  const [rightPane, setRightPane] = useState<"analysis" | "note" | null>(null);
  const detail = rightPane === "analysis";
  const noteOpen = rightPane === "note";
  // 2026-12-12：分析和笔记使用同一栏宽度，收起再打开时沿用所选比例。
  const [sideWidthPercent, setSideWidthPercent] = useState(30);
  const splitLayout = useRef<HTMLDivElement>(null);
  const sidePanel = useRef<HTMLElement>(null);
  const sideDrag = useRef<{ pointerId: number; startX: number; width: number }>();
  const [notePickerOpen, setNotePickerOpen] = useState(false);
  const noteEditor = useNoteEditor();
  const [analysing, setAnalysing] = useState(false);
  const [analysisError, setAnalysisError] = useState("");
  // 2026-11-29：多次练习对比只在本次页面内保存，可重新生成。
//   const [comparing, setComparing] = useState(false);
//   const [compareError, setCompareError] = useState("");
//   const [comparison, setComparison] = useState<{ signature: string; content: string }>();
  const [now, setNow] = useState(Date.now);
  const operationLock = useRef(false);
  // 2026-11-29：操作进行中点击结束练习时，等操作收尾后再结束。
  const endRequested = useRef(false);
  const mounted = useRef(false);
  const activeVoice = useRef<SpeechSynthesisUtterance>();
  // 2026-11-21：同一页面复用一个合成线程及其已生成音频。
  const [kokoro] = useState(createKokoroSpeech);
  const activeKokoro = useRef<SynthesizedQuestion>();
  // 2026-11-21：每场练习自动尝试连接一次，避免授权未通过后反复弹窗。
  const microphoneSession = useRef<string>();
  const transcript = useRef<HTMLDivElement>(null);
  // 2026-11-21：Kokoro 优先，系统语音可在本地合成出错时继续播报。
  const hasSystemVoice = typeof window.speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined";
  const hasKokoro = typeof Worker !== "undefined";
  const hasVoice = hasKokoro || hasSystemVoice;
  const voiceInput = canTranscribe(models.data);
  const elapsed = session ? speakingElapsed(session, now) : 0;
  const remaining = session ? speakingDeadline(session) - elapsed : 0;
  // 2026-11-29：严格计时按考试时长，练习模式放宽到兜底上限，Part 1 完全不计时。
  const currentMode: SpeakingMode = session ? speakingMode(session) : topic.part === 1 ? "untimed" : mode;
  const timed = currentMode === "timed";
  const untimed = currentMode === "untimed";
  const timeLimit = session ? speakingTimeLimit(session) : 0;
  // 2026-11-21：整场到点才释放，Part 2 各阶段之间复用同一设备。
  const totalTimeReached = Boolean(session && Number.isFinite(timeLimit) && elapsed >= timeLimit);
  const replyNeeded = Boolean(session && awaitingQuestion(session));
  // 2026-11-29：Part 1 到达默认轮数后等待考生选择继续或结束。
  // 2026-12-21：已经提出加问题时恢复输入，题库无剩余问题时无需继续点击提问。
  // const waitingForMore = Boolean(session && !replyNeeded && speakingRoundLimit(session));
  const waitingForMore = Boolean(session && speakingRoundLimit(session));
  const hasMore = session?.questionSource !== "bank" || !!nextBankQuestion(topic, session);
  const isAnswerPhase = session?.phase === "long-turn" || session?.phase === "questions" || session?.phase === "follow-up";
  // 2026-11-21：即使在作答时间到点后，也允许确认到点前录下的回答。
  const voiceReview = voiceDraft?.sessionId === session?.id ? voiceDraft : undefined;
  const leave = useWorkspaceLeave();
  // 2026-12-21：没有发送的文字也需要离页保护。
  // const unsent = voiceDraft ? { label: "口语录音和校对文本尚未发送" } : undefined;
  const unsent = voiceDraft ? { label: "口语录音和校对文本尚未提交" }
    : input.trim() ? { label: "口语文字尚未提交" } : undefined;
  useWorkspaceDraft(unsent);
  // 2026-12-21：到时锁定已有文字，保留主动提交的选择。
  // const canAnswer = Boolean(isAnswerPhase && !replyNeeded && !waitingForMore && !operation
  //   && (voiceReview || (session?.runningSince != null && remaining > 0)));
  const lockedAnswer = !voiceReview && remaining <= 0 && !!input.trim();
  const canAnswer = Boolean(isAnswerPhase && !replyNeeded && !waitingForMore && !operation
    && (voiceReview || lockedAnswer || (session?.runningSince != null && remaining > 0)));

  useEffect(() => {
    mounted.current = true;
    // 2026-11-21：进入话题时预加载模型，降低首个问题等待时间。
    if (hasKokoro) void kokoro.warm().catch(() => undefined);
    return () => {
      mounted.current = false;
      activeVoice.current = undefined;
      window.speechSynthesis?.cancel();
      // 2026-11-21：离开页面时释放生成音频及后台模型。
      disposeKokoroAudio();
      kokoro.close();
    };
  }, []);

  // 2026-11-21：发送、重录、切换会话或离开页面时释放临时试听地址。
  useEffect(() => {
    if (!voiceDraft) return;
    return () => URL.revokeObjectURL(voiceDraft.url);
  // 2026-12-21：补入转写不释放仍在试听的同一录音。
  // }, [voiceDraft]);
  }, [voiceDraft?.url]);

  useEffect(() => {
    if (!session || session.runningSince === null) return;
    // 2026-11-29：Part 1 不计时，不需要定时刷新。
    if (speakingMode(session) === "untimed") return;
    const timer = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(timer);
  }, [session?.id, session?.runningSince]);

  // 2026-11-29：切换到某场练习时，开始按钮沿用该场的计时模式。
  useEffect(() => {
    if (session?.mode) setMode(session.mode);
  }, [session?.id]);

  useEffect(() => {
    const list = transcript.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [session?.id, session?.messages.length, operation]);

  useEffect(() => {
    if (session?.phase !== "finished") return;
    stopVoice();
  }, [session?.id, session?.phase]);

  function stopVoice() {
    activeVoice.current = undefined;
    window.speechSynthesis?.cancel();
    // 2026-11-21：同时停止本地合成的考官播报。
    disposeKokoroAudio();
    setVoicing(false);
    // 2026-11-21：停止考官播报时复位对应气泡。
    setPlayingQuestion(undefined);
  }

  // 2026-11-21：清理本机合成音频的播放器与临时地址。
  function disposeKokoroAudio() {
    const current = activeKokoro.current;
    activeKokoro.current = undefined;
    current?.audio?.pause();
    if (current?.url) URL.revokeObjectURL(current.url);
  }

  // 2026-11-21：系统播报作为 Kokoro 失败后的备用声音。
  function playSystemVoice(text: string, index?: number) {
    if (!hasSystemVoice) {
      stopVoice();
      setError("当前系统语音不可用，可在题目区和对话记录中查看考官问题。");
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-GB";
    const completeVoice = () => {
      if (!mounted.current || activeVoice.current !== utterance) return false;
      activeVoice.current = undefined;
      setVoicing(false);
      // 2026-11-21：播报结束后恢复播放图标。
      setPlayingQuestion(undefined);
      return true;
    };
    utterance.onend = completeVoice;
    utterance.onerror = ({ error: reason }) => {
      if (!completeVoice() || reason === "canceled" || reason === "interrupted") return;
      setError("播报失败，可重听或在对话记录中查看问题。");
    };
    activeVoice.current = utterance;
    setVoicing(true);
    // 2026-11-21：单独的提示语不占据某条考官问题的播放状态。
    setPlayingQuestion(index);
    window.speechSynthesis.speak(utterance);
  }

  // 2026-11-21：语音条按会话音色播放，历史录音和考官问题互斥。
  async function play(text: string, index?: number, voice = session?.examinerVoice ?? defaultExaminerVoice,
    prepared?: ArrayBuffer | Error) {
    if (!mounted.current) return;
    if (index !== undefined && index === playingQuestion && (activeKokoro.current || activeVoice.current)) {
      stopVoice();
      return;
    }
    previewAudio.current?.pause();
    recordedAudio.stop();
    stopVoice();
    if (!hasKokoro) {
      playSystemVoice(text, index);
      return;
    }
    const current: SynthesizedQuestion = {};
    activeKokoro.current = current;
    setVoicing(true);
    setPlayingQuestion(index);
    const failed = (reason: unknown) => {
      if (activeKokoro.current !== current) return;
      disposeKokoroAudio();
      setError(hasSystemVoice ? `Kokoro 播报失败，已使用系统语音。 ${errorText(reason)}`
        : `Kokoro 播报失败，可在对话记录中查看问题。 ${errorText(reason)}`);
      if (hasSystemVoice) playSystemVoice(text, index);
      else stopVoice();
    };
    try {
      if (prepared instanceof Error) throw prepared;
      const wav = prepared ?? await kokoro.synthesize(text, voice);
      if (activeKokoro.current !== current) return;
      current.url = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
      const audio = new Audio(current.url);
      current.audio = audio;
      audio.onended = () => { if (activeKokoro.current === current) stopVoice(); };
      audio.onerror = () => failed(new Error("无法播放合成音频。"));
      await audio.play();
    } catch (reason) {
      failed(reason);
    }
  }

  // 2026-11-21：自动提问先合成再开始作答计时，失败时交给备用播报处理。
  async function prepareQuestion(text: string, voice: ExaminerVoice) {
    if (!hasKokoro) return undefined;
    try { return await kokoro.synthesize(text, voice); }
    catch (reason) { return reason instanceof Error ? reason : new Error(errorText(reason)); }
  }

  // 2026-11-21：可选录音附件与本次消息使用同一个保存事务。
  async function persist(value: SpeakingSession, recording?: string) {
    // const saved = await desktop.saveSpeakingSession({ ...value, updatedAt: new Date().toISOString() }, recording);
    // 2026-12-19：只等口语会话与已提交录音的实际写入，转写和考官回复不参与等待。
    // const saved = await trackWorkspaceWrite(desktop.saveSpeakingSession({ ...value, updatedAt: new Date().toISOString() }, recording));
    const saved = await trackWorkspaceWrite(desktop.saveSpeakingSession(workspaceId, { ...value, updatedAt: new Date().toISOString() }, recording));
    cache.setQueryData<Document<SpeakingSession>[]>(sessionsKey, (prior) => [
      ...(prior ?? []).filter(({ id }) => id !== saved.id), { collection: "speaking-sessions", id: saved.id, value: saved },
    ]);
    // 2026-12-20：只向已有总览列表合入本次结果，不能把单条会话当作全部历史。
    const overviewKey = [...sessionsKey, "overview"];
    cache.setQueryData<Document<SpeakingSummary>[]>(overviewKey, (prior) => prior && [
      ...prior.filter(({ id }) => id !== saved.id),
      { collection: "speaking-sessions", id: saved.id, value: { ...saved, messages: saved.messages.map(({ role }) => ({ role })) } },
    ]);
    if (mounted.current) { setSelectedId(saved.id); setNow(Date.now()); }
    return saved;
  }

  async function run(label: string, action: () => Promise<unknown>) {
    if (operationLock.current) return;
    operationLock.current = true;
    setOperation(label);
    setError("");
    try { await action(); }
    catch (reason) { if (mounted.current) setError(errorText(reason)); }
    finally {
      operationLock.current = false;
      if (mounted.current) { setOperation(""); setNow(Date.now()); }
    }
  }

  // 2026-11-29：Part 1 到达默认轮数后，由「再问一题」强制继续提问。
  // 2026-12-21：同一轮 AI 追问只需授权一次，切换服务或重进练习时重新核对。授权不写入备份。
  async function approveExaminer(id: string) {
    const active = models.data?.filter((model) => model.active);
    if (active?.length !== 1) throw new Error("请先配置文本模型，也可以使用题库原题练习。");
    const model = active[0];
    const current = examinerPermission.current;
    if (model.credentialError) throw new Error(model.credentialError);
    if (current?.session === id && current.id === model.id && current.model === model.model && current.baseUrl === model.baseUrl) {
      return { id: current.id, model: current.model, baseUrl: current.baseUrl };
    }
    if (!await confirm(`本轮 AI 考官使用 ${model.name} · ${model.model}（${model.baseUrl}）。每次提问会发送话题和本轮问答文字，可能产生费用。录音转写和答后分析另行选择。`, "使用 AI 考官")
      || !mounted.current) return;
    const approval = { id: model.id, baseUrl: model.baseUrl, model: model.model };
    examinerPermission.current = { session: id, ...approval };
    return approval;
  }

  // async function ask(value: SpeakingSession, force = false) {
  async function ask(value: SpeakingSession, force = false, repeatQuestion?: string) {
    // 2026-11-21：退出话题后保留已保存的回答，下次打开时才继续提问和计时。
    if (!mounted.current || (!force && !awaitingQuestion(value))) return;
    // 2026-11-22：每次考官发问读取最新的系统和口语提示词。
    // const reply = await desktop.generateText(examinerRequest(topic, value));
    // 2026-12-21：取题库原句时不发请求；同题重练第一问复用上轮选中的问题。
    // const reply = await desktop.generateText(examinerRequest(topic, value), workspaceId);
    let content = repeatQuestion?.trim();
    let model: string | undefined;
    if (!content && value.questionSource === "bank") {
      content = nextBankQuestion(topic, value);
      if (!content) {
        await persist(finishSpeaking(value, "rounds", Date.now()));
        return;
      }
    } else if (!content) {
      const analysisApproval = await approveExaminer(value.id);
      if (!analysisApproval || !mounted.current) return;
      try {
        const reply = await desktop.generateText({ ...examinerRequest(topic, value), analysisApproval }, workspaceId);
        content = firstQuestion(reply.content);
        model = reply.model;
      } catch (reason) {
        examinerPermission.current = undefined;
        void cache.invalidateQueries({ queryKey: ["ai-model-connections"] });
        throw reason;
      }
    }
    if (!mounted.current) return;
    // const content = firstQuestion(reply.content);
    // 2026-11-21：等待本地合成与等待文本模型使用同样的暂停计时规则。
    const voice = value.examinerVoice ?? defaultExaminerVoice;
    const prepared = await prepareQuestion(content, voice);
    if (!mounted.current) return;
    const time = Date.now();
    const message: SpeakingMessage = {
      // role: "assistant", content, at: new Date(time).toISOString(), model: reply.model, elapsedMs: value.elapsedMs, phase: value.phase,
      role: "assistant", content, at: new Date(time).toISOString(), model, elapsedMs: value.elapsedMs, phase: value.phase,
    };
    await persist({ ...value, runningSince: time, messages: [...value.messages, message] });
    // 2026-11-21：自动提问也高亮当前问题的语音条。
    // 2026-11-21：首个问题也使用新建会话记录的音色。
    if (hasVoice) void play(content, value.messages.length, voice, prepared);
  }

  // 2026-11-29：点击分析才请求模型，回看练习时不会自动产生额外调用。
  // async function analyse(value: SpeakingSession) {
  // 2026-12-21：分析必须经过人工确认，不在首次打开时自动发送。
  // async function analyse(value: SpeakingSession, automatic = false) {
  async function analyse(value: SpeakingSession) {
    if (analysing) return;
    setAnalysing(true);
    setAnalysisError("");
    try {
      // 2026-11-29：带上最近两次历史分析，让模型给出本轮相对上次的改进效果。
//       const previous = attempts
//         .filter((item) => item.sessionId !== value.id && item.startedAt < value.startedAt)
//         .slice(0, 2)
//         .reverse();
//       const reply = await desktop.generateText(speakingCoachRequest(topic, value, previous));
//       if (!mounted.current) return;
// 2026-12-16：只使用当前话题的最近作答，避免旧报告混入本轮分析。
      // const reply = await desktop.generateText(speakingCoachRequest(topic, value));
      const prior = analyses.data?.find((item) => item.id === value.id)?.value;
      // 2026-12-21：只授权此会话的本轮问答文本，不发送录音和其他练习。
      const analysisApproval = await confirmAnalysis(models.data ?? [], confirm, `《${topic.title}》`,
        "包含话题、参考问题、当前阶段、口语目标分、本次问答文字和文字来源。不发送录音、笔记和历史回答。");
      if (!analysisApproval || !mounted.current) return;
      // const requestId = await desktop.beginReport(workspaceId, { kind: "speaking", id: value.id, automatic,
      const requestId = await desktop.beginReport(workspaceId, { kind: "speaking", id: value.id, automatic: false,
        sessionRevision: value.revision, topicId: value.topicId,
        expectedCreatedAt: prior?.createdAt, expectedRequestId: prior?.requestId });
      // 2026-12-21：由后端核对确认时的接收方。
      // const reply = await desktop.generateText(speakingCoachRequest(topic, value), workspaceId);
      const reply = await desktop.generateText({ ...speakingCoachRequest(topic, value, target), analysisApproval }, workspaceId);
      if (!reply.content.trim() || reply.finishReason === "length") throw new Error("未收到完整的口语分析，请重试。");
      // const document = speakingAnalysisDocument(topic, value, reply.content, reply.model);
      const document = { ...speakingAnalysisDocument(topic, value, reply.content, reply.model), requestId };
      // 2026-11-29：分析结果写入独立文档，学习诊断与练习对比读取同一份数据。
      // await desktop.put("speaking-analyses", document.id, document);
      // await desktop.put("speaking-analyses", document.id, document, null, { generation: workspaceId, expectedCreatedAt: analyses.data?.find((item) => item.id === document.id)?.value.createdAt });
      await desktop.put("speaking-analyses", document.id, document, null, { generation: workspaceId, expectedCreatedAt: prior?.createdAt });
      await cache.invalidateQueries({ queryKey: analysesKey });
    } catch (reason) {
      if (mounted.current) setAnalysisError(errorText(reason));
      void cache.invalidateQueries({ queryKey: analysesKey });
      void cache.invalidateQueries({ queryKey: sessionsKey });
    } finally {
      if (mounted.current) setAnalysing(false);
    }
  }

  // 2026-11-29：把同一话题多次练习的分析一起交给模型，比较进步与退步。
//   async function compareAttempts(items: SpeakingAnalysis[]) {
//     if (comparing || items.length < 2) return;
//     setComparing(true);
//     setCompareError("");
//     try {
//       const reply = await desktop.generateText(speakingProgressRequest(topic, items));
//       if (!mounted.current) return;
//       setComparison({ signature: items.map(({ createdAt }) => createdAt).join("|"), content: reply.content });
//     } catch (reason) {
//       if (mounted.current) setCompareError(errorText(reason));
//     } finally {
//       if (mounted.current) setComparing(false);
//     }
//   }

  // 2026-11-21：发送语音回答时同时保存原录音与校对后的文字。
  async function submit(value: SpeakingSession, body: string, inputType: "text" | "voice", draft?: VoiceDraft) {
    const recording = draft && await encodeRecording(draft.blob);
    // 2026-12-21：校对结果与原录音关联，保留输入依据。
    // const written = await persist(recordSpeakingAnswer(value, body, inputType, Date.now(), draft?.durationMs, draft?.id), recording);
    const basis = !draft ? undefined : !draft.recognized ? "manual" : draft.recognized.trim() === body.trim() ? "asr" : "corrected";
    // 2026-12-21：题库练习的末次回答与结束状态一起保存。
    const next = recordSpeakingAnswer(value, body, inputType, Date.now(), draft?.durationMs, draft?.id, basis);
    const written = await persist(finishExhaustedBank(topic, next), recording);
    // 2026-11-21：确定保存成功后再清空输入和本次录音。
    if (mounted.current) { setInput(""); setVoiceDraft(undefined); }
    // 2026-12-08：录音提交成功后后台评分，继续向考官请求下一题。
    if (draft) void cache.prefetchQuery(speakingPronunciationQuery(written.id, draft.id));
    if (awaitingQuestion(written)) await ask(written);
  }

  function sendText() {
    if (!session || !input.trim() || !canAnswer || recorder.state !== "idle") return;
    // 2026-11-21：点发送才保存，保留已确认转写的语音输入来源。
    previewAudio.current?.pause();
    // 2026-11-21：点发送才将试听录音关联到对话。
    void run("正在处理回答…", () => submit(session, input, voiceReview ? "voice" : "text", voiceReview));
  }

  function sendAudio(audio: RecordedAudio) {
    if (!session || !isAnswerPhase || replyNeeded || session.runningSince === null) return;
    // 2026-11-21：用松手时间暂停计时，留待试听、编辑和确认，不在这里提交。
    // 2026-12-21：结束录音后先保留可试听的草稿，用户主动请求才发送音频。
    // void run("正在转写录音…", async () => {
    void run("正在准备本地试听…", async () => {
      // 2026-11-21：最后一段录音已收齐，到达整场上限时在转写前释放设备。
      const paused = pauseSpeaking(session, audio.endedAt);
      if (paused.elapsedMs >= speakingTimeLimit(paused)) releaseMicrophone();
      // 2026-12-21：先留住本次音频，即使写入计时失败也可以试听和重试。
      // await persist(paused);
      // if (!mounted.current) return;
      const recording = new Blob([new Uint8Array(audio.bytes)], { type: "audio/wav" });
      // 2026-11-21：固定草稿录音标识，保存失败时可重试该次发送。
      setVoiceDraft({ sessionId: session.id, url: URL.createObjectURL(recording), durationMs: audio.durationMs,
        id: crypto.randomUUID(), blob: recording });
      // setInput("");
      // const text = await desktop.transcribeSpeakingAudio(audio.bytes);
      // if (mounted.current) setInput(text);
      await persist(paused);
    });
  }

  async function transcribe(draft: VoiceDraft) {
    if (!voiceInput || operationLock.current || draft.sessionId !== session?.id) return;
    if (!await confirm(`将这条 ${(draft.durationMs / 1000).toFixed(1)} 秒录音发送至 DeepSeek（api.deepseek.com）转写，可能产生费用。${input.trim() ? "识别成功后会替换当前输入。" : "也可保留在本机并手动填写。"}`, "发送录音并转写")
      || !mounted.current) return;
    void run("正在转写录音…", async () => {
      const text = await desktop.transcribeSpeakingAudio(new Uint8Array(await draft.blob.arrayBuffer()));
      if (!mounted.current) return;
      setVoiceDraft({ ...draft, recognized: text });
      setInput(text);
    });
  }

  // 2026-11-21：重录恢复当前题计时，保留已完成的问答轮次。
  // function discardForRetake() {
  // 2026-12-19：重录前也允许回到原录音和校对文本。
  async function discardForRetake() {
    if (!session || !voiceReview || remaining <= 0) return;
    if (unsent && !await leave([unsent])) return;
    previewAudio.current?.pause();
    void run("正在准备重录…", async () => {
      await persist({ ...session, runningSince: Date.now() });
      if (mounted.current) { setInput(""); setVoiceDraft(undefined); }
    });
  }

  const recorder = useAudioRecorder(sendAudio, setError);
  const finished = session?.phase === "finished";
  // 2026-12-21：切页前明确提示正在采集的音频。失去窗口焦点时停止并保留本次试听。
  const longAnswer = session?.phase === "long-turn";
  useWorkspaceDraft(recorder.state !== "idle" ? { label: "录音尚未提交" } : undefined);
  useEffect(() => {
    if (recorder.state !== "recording") return;
    const stop = () => { recorder.stop(); };
    window.addEventListener("blur", stop);
    return () => window.removeEventListener("blur", stop);
  }, [recorder.state, recorder.stop]);

  // 2026-11-21：新练习和恢复中的练习共享自动连接，关麦时清理归属。
  function prepareMicrophone(practiceId: string) {
    // 2026-12-21：麦克风只在明确点击后启用，不依赖云端转写配置。
    // if (!voiceInput || microphoneSession.current === practiceId) return;
    if (recorder.microphone !== "off" && microphoneSession.current === practiceId) return;
    microphoneSession.current = practiceId;
    void recorder.enable();
  }

  function releaseMicrophone() {
    microphoneSession.current = undefined;
    recorder.disable();
  }

  // 2026-11-21：返回进行中的练习时恢复连接，已结束或关闭语音服务后释放。
  useEffect(() => {
    // 2026-12-21：重开历史对话不自动连接麦克风。
    // if (finished || !voiceInput) {
    //   releaseMicrophone();
    // } else if (session && !totalTimeReached) {
    //   prepareMicrophone(session.id);
    // }
    // }, [session?.id, finished, voiceInput, totalTimeReached]);
    if (finished || (session?.id !== microphoneSession.current && microphoneSession.current)) releaseMicrophone();
  }, [session?.id, finished]);

  // 2026-11-29：Part 2 的「开始陈述」由计时到点或练习模式的手动操作共用。
  async function startLongTurn(value: SpeakingSession) {
    const prompt = "Please begin speaking now.";
    const voice = value.examinerVoice ?? defaultExaminerVoice;
    // 2026-11-21：合成 Part 2 指令的时间不从陈述环节扣除。
    const prepared = await prepareQuestion(prompt, voice);
    if (!mounted.current) return;
    await persist(beginLongTurn(value, Date.now()));
    if (hasVoice) void play(prompt, undefined, voice, prepared);
  }

  useEffect(() => {
    // 2026-11-29：练习模式没有阶段到点，只在兜底上限触发一次结束。
    if (!session || session.phase === "finished" || session.runningSince === null || remaining > 0 || operationLock.current) return;
    if (recorder.state !== "idle" && recorder.stop()) return;
    // 2026-12-21：转写草稿或写入失败后的录音不能在超时时被跳过。
    if (voiceReview) return;
    // 2026-11-21：整场到时且没有待收尾的录音时，直接释放麦克风。
    if (totalTimeReached) releaseMicrophone();
    void run("正在保存练习…", async () => {
      const time = Date.now();
      // 2026-11-29：练习模式的准备阶段没有到点推进，到上限直接结束。
      if (session.phase === "prepare" && timed) {
        await startLongTurn(session);
      } else if (input.trim() && isAnswerPhase && !replyNeeded) {
        // 2026-12-21：到时暂停，只保留本机输入，用户确认后再提交。
        // await submit(session, input, "text");
        await persist(pauseSpeaking(session, time));
      } else {
        await persist(finishSpeaking(session, "time", time));
      }
    });
  // 2026-11-21：到点处理区分本阶段和整场。
  }, [session?.id, session?.revision, remaining, totalTimeReached, timed, operation, recorder.state]);

  // 2026-12-21：重答使用独立会话及上一轮的准确问题，不覆盖历史回答。
  // function begin() {
  function begin(repeatQuestion?: string) {
    setInput("");
    void run(topic.part === 2 ? "正在开始练习…" : "考官正在准备问题…", async () => {
      // 2026-11-21：用开始对话的点击直接启动麦克风授权，同时保存练习。
      // 2026-11-21：开始新一轮前停止旧回放，将当前选择固定在会话中。
      stopVoice();
      recordedAudio.stop();
      const created = startSpeakingSession(topic, Date.now(), nextVoice, mode);
      // prepareMicrophone(created.id);
      created.questionSource = questionSource;
      if (repeatQuestion !== undefined && session) created.repeatOf = session.id;
      if (questionSource === "model" && !await approveExaminer(created.id)) return;
      if (created.runningSince != null) created.runningSince = Date.now();
      const saved = await persist(created).catch((reason: unknown) => {
        releaseMicrophone();
        throw reason;
      });
      // if (awaitingQuestion(saved)) await ask(saved);
      if (awaitingQuestion(saved)) await ask(saved, false, repeatQuestion);
    });
  }

  // 2026-11-29：结束练习随时可点，录音未收尾时丢弃本次录音再保存。
  async function endPractice(value: SpeakingSession) {
    // 2026-12-19：包括转写期间排队的结束请求，不直接丢弃新产生的草稿。
    if (unsent && !await leave([unsent])) return;
    // 2026-12-21：正在录音时先收尾，不能因结束练习丢失原回答。
    // if (recorder.state !== "idle") recorder.stop(false);
    if (recorder.state !== "idle") { recorder.stop(); return; }
    releaseMicrophone();
    stopVoice();
    recordedAudio.stop();
    previewAudio.current?.pause();
    await run("正在保存练习…", async () => {
//       const saved = await persist(finishSpeaking(value, "manual", Date.now()));
//       if (!mounted.current) return;
//       setInput(""); setVoiceDraft(undefined);
//       // 2026-11-29：结束后直接给出本轮分析，看完分析可以再练一轮。
//       if (canAnalyse && !currentAnalysis && saved.messages.some(({ role }) => role === "user")) {
//         // setDetail(true);
//         // 2026-12-12：结束后照常生成分析，正打开的笔记继续显示。
//         setRightPane((current) => current === "note" ? current : "analysis");
//         void analyse(saved);
//       }
// 2026-12-16：只使用当前话题的最近作答，避免旧报告混入本轮分析。
      // 2026-12-16：结束练习只保存，点击 AI 分析后再调用模型。
      await persist(finishSpeaking(value, "manual", Date.now()));
      if (!mounted.current) return;
      setInput(""); setVoiceDraft(undefined);
    });
  }

  // 2026-11-29：提问或转写进行中先记下结束请求，等当前操作收尾后自动结束。
  function requestEnd() {
    if (!session || finished) return;
    if (operationLock.current) { endRequested.current = true; return; }
    void endPractice(session);
  }

  useEffect(() => {
    if (!endRequested.current) return;
    // 2026-11-29：切换或已经被其他条件结束后，清掉这次结束请求。
    if (!session || session.phase === "finished") { endRequested.current = false; return; }
    if (operationLock.current) return;
    endRequested.current = false;
    void endPractice(session);
  }, [operation, session?.revision]);

  // 2026-11-29：顶部记录下拉和右侧练习列表共用同一套切换清理。
  // function selectSession(id: string) {
  // 2026-12-19：返回继续时不释放麦克风、不切换会话、不撤销录音 URL。
  async function selectSession(id: string) {
    if (id === session?.id || (unsent && !await leave([unsent]))) return;
    // 2026-11-21：录音连接随练习切换释放。
    // 2026-11-21：切换到其他练习时重置自动连接归属。
    releaseMicrophone();
    setSelectedId(id); setInput(""); setError(""); setNow(Date.now());
    // 2026-11-21：切换问答存档时释放未提交的临时录音。
    setVoiceDraft(undefined);
    stopVoice();
    // 2026-11-21：切换练习时停止上一场的录音。
    recordedAudio.stop();
  }

  const messageText = error || (records.error ? errorText(records.error) : "");
  const showMessages = session?.messages ?? [];
  const answered = showMessages.some((item) => item.role === "user");
  // 2026-11-29：该话题已保存的分析，按练习开始时间倒序用于回看和对比。
//   const attempts = (analyses.data ?? []).map(({ value }) => value)
//     .filter((item) => item.topicId === speakingTopicId(topic))
//     .sort((left, right) => right.startedAt.localeCompare(left.startedAt));
//   const currentAnalysis = attempts.find((item) => item.sessionId === session?.id);
//   // 2026-11-29：这次练习还没分析时，把最近一次其他尝试的分析作为参考。
//   const previousAnalysis = attempts.find((item) => item.sessionId !== session?.id);
//   // 2026-11-29：这次练习又有了新回答时，提示可以重新分析。
//   const staleAnalysis = Boolean(currentAnalysis && session && currentAnalysis.messages !== session.messages.length);
// 2026-12-16：只使用当前话题的最近作答，避免旧报告混入本轮分析。
  const savedReport = (analyses.data ?? []).find(({ value }) => value.topicId === speakingTopicId(topic)
    && value.sessionId === session?.id)?.value;
  // const staleAnalysis = Boolean(savedReport && savedReport.messages !== session?.messages.length);
  // const staleAnalysis = Boolean(savedReport && (!session || !speakingReportCurrent(session, savedReport)));
  const feedbackStatus = session && speakingReportStatus(session, savedReport);
  const staleAnalysis = feedbackStatus?.reportStatus === "报告过期";
  const currentAnalysis = staleAnalysis ? undefined : savedReport;
  const previousReports = [...(savedReport?.previousVersions ?? [])].reverse();
  // 2026-12-21：只从同话题已完成的回答中选择可再次验证的原题。
  const retrySource = session?.repeatOf ? sessions.find((item) => item.id === session.repeatOf) : undefined;
  const comparisons = session && retrySource ? comparableSpeakingTurns(retrySource, session) : [];
  const material = speakingMaterial(topic);
  const cueCard = session?.cueCard ?? material.cueCard;
  const repeatable = session && finished ? speakingTurns(session).filter((turn) => turn.answer
    && (topic.part === 2 ? !turn.question && session.cueCard === material.cueCard : !!turn.question)) : [];
  if (staleAnalysis && savedReport) previousReports.unshift(savedReport);
  // 2026-12-08：口语上下文使用已经取得的文字转写和分析。
  useAssistantPageContext("口语", () => ({
    module: "speaking", title: topic.title,
    attempt: { kind: "speaking", topicId: speakingTopicId(topic), recordId: session?.id },
    data: {
      part: topic.part, phase: session?.phase,
      // 2026-12-21：助手也区分陈述要求和实际追问。
      // cueCard: assistantText(topic.cueCard, 3000),
      // questions: topic.questions.slice(0, 14).map((question) => assistantText(question, 450)),
      cueCard: assistantText(cueCard, 3000),
      questions: material.questions.slice(0, 14).map((question) => assistantText(question, 450)),
      messages: showMessages.slice(-16).map(({ role, content }) => ({ role, text: assistantText(content, 1400) })),
      draft: assistantText(input, 3000),
      analysis: assistantText(currentAnalysis?.content, 5500),
      analysisNeedsRefresh: staleAnalysis,
      ...feedbackStatus,
    },
  }));
//   const comparisonSignature = attempts.map(({ createdAt }) => createdAt).join("|");
//   const comparisonText = comparison?.signature === comparisonSignature ? comparison : undefined;
  // 2026-12-21：文本分析也支持已配置的无密钥模型，录音转写仍单独校验服务与密钥。
  // const canAnalyse = enabled && Boolean(models.data?.some(({ active, hasApiKey }) => active && hasApiKey));
  const canAnalyse = enabled && Boolean(models.data?.some(({ active, credentialError }) => active && !credentialError));
  // 2026-11-29：打开侧栏时还没有分析结果就自动请求一次。
  // 2026-12-21：面板切换只影响本地视图。
  // function toggleAnalysis(value: SpeakingSession) {
  function toggleAnalysis() {
    // if (detail) { setDetail(false); return; }
    // setDetail(true);
    // 2026-12-12：AI 分析按钮可从笔记切换到分析，也可收起分析栏。
    if (detail) { setRightPane(null); return; }
    setRightPane("analysis");
    // if (!currentAnalysis && canAnalyse && answered && !analysing) void analyse(value);
    // 2026-12-16：批改记录加载失败时避免自动覆盖已有报告。
    // if (!currentAnalysis && !analyses.isLoading && !analyses.error && canAnalyse && answered && !analysing) void analyse(value);
    // if (!savedReport && !analysisError && !analyses.isLoading && !analyses.error && canAnalyse && answered && !analysing) void analyse(value, true);
  }

  // 2026-12-12：从右栏当前实际宽度开始调整，窗口缩放后按比例重新排布。
  function changeSideWidth(width: number) {
    const layoutWidth = splitLayout.current?.clientWidth;
    if (!layoutWidth) return;
    setSideWidthPercent(Math.min(100, Math.max(0, width * 100 / layoutWidth)));
  }

  function startSideResize(event: PointerEvent<HTMLDivElement>) {
    const panel = sidePanel.current;
    if (!event.isPrimary || event.button !== 0 || !panel) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    sideDrag.current = { pointerId: event.pointerId, startX: event.clientX, width: panel.getBoundingClientRect().width };
  }

  function moveSideResize(event: PointerEvent<HTMLDivElement>) {
    const drag = sideDrag.current;
    if (drag?.pointerId === event.pointerId && event.currentTarget.hasPointerCapture(event.pointerId)) {
      changeSideWidth(drag.width + drag.startX - event.clientX);
    }
  }

  function resizeSideWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 32 : 8;
    const delta = event.key === "ArrowLeft" ? step : event.key === "ArrowRight" ? -step : 0;
    const panel = sidePanel.current;
    if (!delta || !panel) return;
    event.preventDefault();
    changeSideWidth(panel.getBoundingClientRect().width + delta);
  }

  // 2026-12-12：仅在右栏有内容时分配两列和拖动分隔条。
  const sideOpen = noteOpen || (detail && Boolean(session));
  return <section className="card speaking-practice" aria-label="口语对话">
    {/* 2026-11-29：状态、练习记录、开始操作和结束/分析按钮同排，空间不足时才换行。 */}
    <header className="speaking-head">
      <div className="speaking-status">
        {session && <div className="speaking-pace">
          <b>{statuses[session.phase]}</b>
          {/* 2026-12-21：训练期间持续标明提问来源和麦克风状态。 */}
          {!finished && <span className="muted">{session.questionSource === "bank" ? "本机原题" : "AI 考官"}</span>}
          {/* 2026-11-29：Part 1 不计时，只保留轮数。 */}
          {timed && !finished && <span className="time" role="timer" aria-label="剩余练习时间">{formatClock(Math.ceil(remaining / 1000) * 1000)}</span>}
          {currentMode === "practice" && !finished && <>
            <span className="time" role="timer" aria-label="已练习时间">已用 {formatClock(elapsed)}</span>
            <span className="muted">上限 {formatClock(timeLimit)}</span>
          </>}
          {timed && session.part === 2 && !finished && session.phase !== "follow-up" && <span className="muted">总剩余 {formatClock(speakingLimits[2].totalMs - elapsed)}</span>}
          {isAnswerPhase && session.phase !== "long-turn" && <span className="muted">
            {speakingRoundCount(session)}{untimed ? "" : ` / ${speakingLimits[session.part].rounds}`} 轮
          </span>}
          {/* 2026-12-21：题卡陈述后无额外追问时，明确区分原题用完和严格轮数。 */}
          {/* {session.endReason && <span className="muted">{endLabels[session.endReason]}</span>} */}
          {session.endReason && <span className="muted">{session.endReason === "rounds" && !hasMore
            ? "本轮题库问题已完成" : endLabels[session.endReason]}</span>}
        </div>}
        {sessions.length > 1 && <select aria-label="口语练习记录" value={session?.id} disabled={Boolean(operation) || recorder.state !== "idle"}
          onChange={(event) => selectSession(event.currentTarget.value)}>
          {sessions.map((item) => <option key={item.id} value={item.id}>{new Date(item.startedAt).toLocaleString()} · {statuses[item.phase]}{(item.mode ?? "timed") === "practice" ? " · 练习" : ""}</option>)}
        </select>}
        {/* 2026-11-21：自动连接期间只提示状态，取消单独的麦克风按钮。 */}
        {recorder.microphone === "opening" && <span className="muted" role="status">正在连接麦克风…</span>}
        {/* 2026-12-21：未启用时仅在准备阶段和回答区二选一显示麦克风入口。 */}
        {/* {session && !finished && !totalTimeReached && <button type="button" className="text-button" */}
        {session && !finished && !totalTimeReached && (session.phase === "prepare" || recorder.microphone === "ready") && <button type="button" className="text-button"
          disabled={recorder.microphone === "opening" || recorder.state !== "idle"}
          onClick={() => recorder.microphone === "ready" ? releaseMicrophone() : prepareMicrophone(session.id)}>
          {recorder.microphone === "ready" ? "关闭麦克风" : "启用麦克风"}</button>}
      </div>
      {/* 2026-11-21：在开始按钮左侧选择下一场使用的考官音色和计时模式。 */}
      {/* {(!session || finished) && <> */}
      {/* 2026-12-09：开练前把计时、音色和开始按钮集中到一个区域。 */}
      {(!session || finished) && <div className="speaking-setup" role="group" aria-label="开练设置">
        {/* 2026-12-21：提供无需模型的原题训练。 */}
        <label>提问方式
          <select value={questionSource} disabled={Boolean(operation)}
            onChange={(e) => setQuestionSource(e.target.value === "model" ? "model" : "bank")}>
            <option value="bank">题库原题 · 本机</option><option value="model">AI 考官 · 在线追问</option>
          </select>
        </label>
        {/* 2026-11-29：Part 1 不计时，不再显示计时模式。 */}
        {/* {topic.part !== 1 && <select aria-label="练习计时模式" value={mode} disabled={Boolean(operation)} onChange={(event) => { */}
        {topic.part !== 1 && <label>计时模式
          <select aria-label="练习计时模式" value={mode} disabled={Boolean(operation)} onChange={(event) => {
            const next = event.currentTarget.value;
            if (next === "timed" || next === "practice") setMode(next);
          }}>
            <option value="timed">严格计时</option>
            <option value="practice">练习模式</option>
          </select>
          {/* </select>} */}
        </label>}
        {/* 2026-12-09：给音色选项加上可见标签，便于在开练前调整。 */}
        <label>考官音色
          <select aria-label="考官音色" value={nextVoice} disabled={!enabled || voicePreference.isPending || voiceChange.isPending || Boolean(operation)}
            onChange={(event) => {
              const voice = event.currentTarget.value;
              if (isExaminerVoice(voice)) voiceChange.mutate(voice);
            }}>
            {Object.entries(examinerVoices).map(([voice, name]) => <option key={voice} value={voice}>{name}</option>)}
          </select>
        </label>
        <button className="button primary" type="button"
          // 2026-12-21：开始操作与选择重答原问分开。
          // disabled={!enabled || records.isPending || voicePreference.isPending || voiceChange.isPending || Boolean(records.error || operation)} onClick={begin}>
          disabled={!enabled || records.isPending || voicePreference.isPending || voiceChange.isPending || Boolean(records.error || operation)
            || (questionSource === "bank" && topic.part !== 2 && !topic.questions.length)} onClick={() => begin()}>
          {finished ? "再练一轮" : topic.part === 1 ? "开始练习" : mode === "timed" ? "开始计时" : "开始练习"}
        </button>
        {/* </>} */}
      </div>}
      {/* 2026-11-29：结束练习右侧是 AI 分析入口，点击后展开右侧分析栏。 */}
      {/* <div className="speaking-toolbar-end"> */}
      {/* 2026-12-09：会话开始后才展示结束和分析工具，录音和发送继续留在答复区。 */}
      {/* {session && <div className="speaking-toolbar-end" role="group" aria-label="会话操作"> */}
      {/* 2026-12-12：进入题页即可打开笔记，分析和笔记用听力同款的侧栏按钮组。 */}
      <div className="speaking-toolbar-end">
        {/* {session && !finished && <button className="button secondary" type="button" onClick={requestEnd}>结束练习</button>} */}
        {/* {!finished && <button className="button secondary" type="button" onClick={requestEnd}>结束练习</button>} */}
        {session && !finished && <button className="button secondary" type="button" onClick={requestEnd}>结束练习</button>}
        {/* <button className="button secondary speaking-analysis-toggle" type="button" aria-expanded={detail} */}
        {/* <button className="button secondary practice-pane-toggle" type="button" aria-expanded={detail}
          aria-controls={detail ? analysisPanelId : undefined} disabled={!answered}
          title={answered ? "按每轮回答给出分析与改进示例" : "至少回答一轮后才能分析"}
          onClick={() => toggleAnalysis(session)}>AI 分析</button> */}
        {/* 2026-12-12：答过一轮即可查看分析，笔记可在开始练习前打开。 */}
        <div className="practice-pane-actions" role="group" aria-label="侧栏面板">
          <span className="practice-pane-label" aria-hidden="true">侧栏</span>
          <button className="button secondary practice-pane-toggle" type="button" aria-expanded={detail}
            // aria-controls={detail ? analysisPanelId : undefined} disabled={!session || !answered}
            // 2026-12-16：等本次报告加载后再开放分析按钮。
            aria-controls={detail ? analysisPanelId : undefined} disabled={!session || !answered || analyses.isLoading}
            title={answered ? "按每轮回答给出分析与改进示例" : "至少回答一轮后才能分析"}
            // 2026-12-21：打开已保存报告时不触发模型。
            // onClick={() => { if (session) toggleAnalysis(session); }}>AI 分析</button>
            onClick={toggleAnalysis}>AI 分析</button>
          <PracticeNoteButton open={noteOpen} paneId={notePanelId} saving={noteEditor.save.isPending}
            onToggle={() => {
              if (noteOpen) setRightPane(null);
              else setNotePickerOpen(true);
            }} />
        </div>
      {/* </div>} */}
      </div>
    </header>
    {messageText && <p className="notice danger" role="alert">{messageText}</p>}
    {/* 2026-11-29：题目内容块始终展开，题卡和参考问题不再折叠。 */}
    {/* <section className="speaking-questions" aria-label="题目">
      <h3>题目</h3>
      {topic.cueCard ? <p lang="en">{topic.cueCard}</p> : null}
      {topic.questions.length > 0 && <ol lang="en">{topic.questions.map((question, index) => <li key={index}>{question}</li>)}</ol>}
    </section> */}
    {/* 2026-11-29：左侧保留原有对话交互，右侧按需展开 AI 分析。 */}
    {/* <div className="speaking-body"> */}
    {/* 2026-12-12：题目和作答位于左栏，侧栏展开时以所选宽度占用右侧。 */}
    <div className="speaking-body" ref={splitLayout} data-side-open={sideOpen || undefined}
      style={{ "--speaking-side-width": `${sideWidthPercent}%` } as CSSProperties}>
      <div className="speaking-main">
        {/* 2026-12-12：题面放在作答上方，右侧面板从题面顶部开始。 */}
        <section className="speaking-questions" aria-label="题目">
          {/* 2026-12-21：单独保留完整题卡，练习中收起后面的问题，避免提前看到全部考题。 */}
          {/* <h3>题目</h3>
          {topic.cueCard ? <p lang="en">{topic.cueCard}</p> : null}
          {topic.questions.length > 0 && <ol lang="en">{topic.questions.map((question, index) => <li key={index}>{question}</li>)}</ol>} */}
          {cueCard && <><h3>陈述题卡</h3><p lang="en">{cueCard}</p></>}
          {material.questions.length > 0 && <details key={session?.id ?? "setup"} open={!session || finished}>
            <summary>{topic.part === 2 ? "参考追问" : "题库问题"} · {material.questions.length}</summary>
            <ol lang="en">{material.questions.map((question, index) => <li key={index}>{question}</li>)}</ol>
          </details>}
          {topic.part === 2 && !material.questions.length && (session?.questionSource ?? questionSource) === "bank" &&
            <small className="muted">本题没有附加追问，提交陈述后即可复盘。</small>}
        </section>
        <div className="speaking-transcript" ref={transcript} role="log" aria-label="口语练习记录" aria-live="polite">
          {/* 2026-11-21：考官通过右键控制文字，用户语音回答同时显示录音和文字。 */}
          {/* {session && <SpeakingMessages key={session.id} messages={showMessages} finished={finished} hasVoice={hasVoice}
            canPlay={recorder.state === "idle"} playingQuestion={playingQuestion} playingAudio={recordedAudio.playing}
            onQuestion={play} onAudio={(audioId) => {
              stopVoice();
              previewAudio.current?.pause();
              void recordedAudio.play(session.id, audioId);
            }} />} */}
          {/* 2026-12-08：对话语音条与发音卡片共用原录音及其片段播放。 */}
          {session && <SpeakingMessages key={session.id} sessionId={session.id} messages={showMessages} finished={finished} hasVoice={hasVoice}
            canPlay={recorder.state === "idle"} playingQuestion={playingQuestion} playingAudio={recordedAudio.playing}
            onQuestion={play} onStopAudio={recordedAudio.stop} onAudio={(audioId, interval) => {
              stopVoice();
              previewAudio.current?.pause();
              void recordedAudio.play(session.id, audioId, interval);
            }} />}
          {operation && <p className="muted" role="status">{operation}</p>}
        </div>
        {session && replyNeeded && !operation && <button type="button" className="button secondary speaking-retry"
          onClick={() => void run("考官正在准备问题…", () => ask(session))}>
          {showMessages.length ? "重试考官提问" : "开始考官提问"}
        </button>}
        {/* 2026-11-29：练习模式没有准备截止时间，由考生自己开始陈述。 */}
        {session && !timed && session.phase === "prepare" && !operation && <button type="button" className="button secondary speaking-retry"
          onClick={() => void run("正在开始陈述…", () => startLongTurn(session))}>开始陈述</button>}
        {/* 2026-11-29：Part 1 完成默认轮数后不自动结束，可以继续提问或直接结束。 */}
        {session && waitingForMore && !operation && <section className="speaking-more" aria-label="继续练习">
          {/* 2026-12-21：兼容已完成题库的旧会话，允许结束后复盘。 */}
          {/* <p className="muted">已完成默认的 {speakingLimits[session.part].rounds} 轮问答。可以继续提问，或结束练习查看 AI 分析。</p>
          <button type="button" className="button secondary speaking-retry"
            onClick={() => void run("考官正在准备问题…", () => ask(session, true))}>再问一题</button> */}
          <p className="muted">已完成 {speakingRoundCount(session)} 轮问答。{hasMore ? "可以继续提问，或结束练习复盘。" : "本轮原题已用完，可结束练习复盘。"}</p>
          {hasMore && <button type="button" className="button secondary speaking-retry"
            onClick={() => void run("考官正在准备问题…", () => ask(session, true))}>再问一题</button>}
        </section>}
        {/* 2026-11-21：有待确认录音时继续显示预览，避免继续计时触发自动提交。 */}
        {/* 2026-12-21：超时后已有输入等待用户提交。 */}
        {/* {session && isAnswerPhase && !replyNeeded && session.runningSince === null && !operation && !voiceReview && <button type="button" className="button secondary speaking-retry" */}
        {lockedAnswer && <p role="status">作答时间已到。文字已锁定，请提交或结束练习。</p>}
        {session && isAnswerPhase && !replyNeeded && !waitingForMore && session.runningSince === null && !operation && !voiceReview && !lockedAnswer && <button type="button" className="button secondary speaking-retry"
          onClick={() => void run("正在继续练习…", () => persist({ ...session, runningSince: Date.now() }))}>继续练习</button>}
        {isAnswerPhase && !waitingForMore && <form className="speaking-answer" onSubmit={(event) => { event.preventDefault(); sendText(); }}>
          {/* 2026-11-21：使用本次发送给 DeepSeek 的同一份 WAV 试听。 */}
          {voiceReview && <div className="speaking-voice-review">
            <span>试听录音</span>
            {/* 2026-12-21：本机录音无需发送，支持用户主动转写、识别失败后重试或手填。 */}
            {voiceInput && <button type="button" className="text-button" disabled={!!operation}
              onClick={() => void transcribe(voiceReview)}>{voiceReview.recognized ? "重新转写" : "用 DeepSeek 转写"}</button>}
            <small>{voiceReview.recognized ? "请先核对转写，再提交回答。" : "录音暂存在本机，可手动填写回答。"}</small>
            {/* 2026-11-21：试听时停止聊天中的语音播放。 */}
            <audio key={voiceReview.url} ref={previewAudio} src={voiceReview.url} aria-label="试听本次录音" controls preload="metadata"
              onPlay={() => { stopVoice(); recordedAudio.stop(); }} />
          </div>}
          {/* 2026-11-21：转写成功可校对，转写失败可手动补写后再发送。 */}
          <textarea aria-label="我的口语回答" lang="en" value={input} rows={2} placeholder={voiceReview ? "校对或补写转写内容后发送" : "输入英文回答"}
            // 2026-12-21：超时不擅自发送或允许继续编辑原文字答案。
            // disabled={!canAnswer || recorder.state !== "idle"} onChange={(event) => setInput(event.currentTarget.value)} />
            disabled={!canAnswer || lockedAnswer || recorder.state !== "idle"} onChange={(event) => setInput(event.currentTarget.value)} />
          <div className="table-actions">
            {/* 2026-11-21：已启用麦克风后可立即录音，预览期间可重录。 */}
            {/* 2026-12-21：长回答点按起停，短回答保留按住操作，两者都先试听。 */}
            {/* {voiceReview ? <button className="button secondary" type="button" disabled={Boolean(operation) || !voiceInput || remaining <= 0} */}
            {voiceReview ? <button className="button secondary" type="button" disabled={Boolean(operation) || remaining <= 0}
              onClick={discardForRetake} title={remaining <= 0 ? "作答时间已到，可以校对本次转写后发送。" : undefined}>重录</button>
              : recorder.microphone !== "ready" ? <button type="button" className="button secondary" disabled={!session || !!operation
                || recorder.microphone === "opening" || totalTimeReached || lockedAnswer}
                onClick={() => { if (session) prepareMicrophone(session.id); }}>启用麦克风</button>
              : longAnswer ? <button type="button"
                className={`button secondary speaking-microphone${recorder.state === "recording" ? " recording" : ""}`}
                aria-pressed={recorder.state === "recording"}
                disabled={recorder.state === "finishing" || (recorder.state === "idle" && (!canAnswer || voicing || !!input.trim()))}
                onClick={() => {
                  if (recorder.state === "recording") { recorder.stop(); return; }
                  recordedAudio.stop();
                  recorder.start();
                }}><Mic size={16} aria-hidden="true" />
                {recorder.state === "recording" ? "停止录音并试听" : recorder.state === "finishing" ? "正在收尾…" : "开始录音 · 最长 2 分钟"}</button>
              : <button type="button" className={`button secondary speaking-microphone${recorder.state === "recording" ? " recording" : ""}`}
              // disabled={recorder.state === "finishing" || (recorder.state === "idle" && (!canAnswer || !voiceInput || voicing || recorder.microphone !== "ready"))}
              // title={!voiceInput ? "语音转写使用 DeepSeek 官方连接。" : recorder.microphone === "ready"
              //   ? "按住说话，松开后转写" : "麦克风就绪后可录音"}
              disabled={recorder.state === "finishing" || (recorder.state === "idle" && (!canAnswer || voicing || !!input.trim()))}
              title="按住说话，松开后先在本机试听"
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                // 2026-11-21：录制前先停止历史录音，避免回放声进入麦克风。
                recordedAudio.stop();
                void recorder.start();
              // }} onPointerUp={() => recorder.stop()} onPointerCancel={() => recorder.stop(false)} onLostPointerCapture={() => recorder.stop()}
              }} onPointerUp={() => recorder.stop()} onPointerCancel={() => recorder.stop()} onLostPointerCapture={() => recorder.stop()}
              onKeyDown={(event) => {
                if (event.key !== " " && event.key !== "Enter") return;
                event.preventDefault();
                // 2026-11-21：键盘开始录音时同样停止历史回放。
                if (!event.repeat) {
                  recordedAudio.stop();
                  void recorder.start();
                }
              }} onKeyUp={(event) => {
                if (event.key !== " " && event.key !== "Enter") return;
                event.preventDefault();
                recorder.stop();
              // }} onBlur={() => recorder.stop(false)}>
              }} onBlur={() => recorder.stop()}>
              {/* 2026-11-21：按实际收到音频、收尾的状态反馈。 */}
              {/* 2026-11-21：连接状态在顶部显示，作答区只显示本轮录音状态。 */}
              {/* <Mic size={16} aria-hidden="true" />{recorder.state === "recording" ? "录音中 · 松开转写" */}
              <Mic size={16} aria-hidden="true" />{recorder.state === "recording" ? "录音中 · 松开试听"
                : recorder.state === "finishing" ? "正在收尾…" : "按住说话"}
            </button>}
            {/* <button className="button primary" type="submit" disabled={!canAnswer || !input.trim() || recorder.state !== "idle"}>发送</button> */}
            <button className="button primary" type="submit" disabled={!canAnswer || !input.trim() || recorder.state !== "idle"}>
              {session?.questionSource === "bank" ? "提交本机回答" : "提交回答并继续"}</button>
          </div>
          {/* {!voiceInput && models.isSuccess && <p className="muted">按住说话使用 DeepSeek 官方连接，当前可输入文字。</p>} */}
          {!voiceInput && voiceReview && <p className="muted">当前连接不支持转写，试听后填写实际说出的内容即可保存。</p>}
        </form>}
      </div>
      {/* 2026-12-12：分析和笔记共用分隔条，拖动或按方向键即可调整宽度。 */}
      {sideOpen && <div className="speaking-pane-splitter" role="separator" aria-orientation="vertical" tabIndex={0}
        aria-label="调整作答区和侧栏宽度" aria-controls={noteOpen ? notePanelId : analysisPanelId}
        onPointerDown={startSideResize} onPointerMove={moveSideResize} onKeyDown={resizeSideWithKeyboard}
        onLostPointerCapture={(event) => {
          if (sideDrag.current?.pointerId === event.pointerId) sideDrag.current = undefined;
        }} />}
      {/* {session && detail && <aside className="speaking-detail" aria-label="AI 分析"> */}
      {/* 2026-12-09：为分析侧栏提供展开按钮引用的标识。 */}
      {/* {session && detail && <aside className="speaking-detail" id={analysisPanelId} aria-label="AI 分析"> */}
      {/* 2026-12-12：读取 AI 分析栏的实际宽度作为拖拽起点。 */}
      {session && detail && <aside ref={sidePanel} className="speaking-detail" id={analysisPanelId} aria-label="AI 分析">
        <div className="speaking-detail-head">
          <h2>AI 分析</h2>
          {/* <button className="text-button" type="button" onClick={() => setDetail(false)}>收起</button> */}
          {/* 2026-12-12：收起分析后恢复对话的单栏布局。 */}
          <button className="text-button" type="button" onClick={() => setRightPane(null)}>收起</button>
        </div>
        {/* 2026-11-29：按每一轮我的回答给出问题、改进方向和示例回答。 */}
        {/* <p className="muted speaking-detail-hint">针对每一轮我的回答给出分析、改进方向和示例回答，只发送本题问答文本。</p> */}
        {/* 2026-12-16：仅根据当前的问答文本估分。 */}
        <p className="muted speaking-detail-hint">只分析本次问答文本。发音和真实语速无法凭转写判断。</p>
        {/* 2026-12-21：本地对照原问两次的回答和录音，不把词数增加当作提升。 */}
        {comparisons.length > 0 && retrySource && <details className="practice-compare" open>
          <summary>同题重答 · 对照 {dateText(retrySource.startedAt)}</summary>
          {comparisons.map(({ previous, current }, index) => <div key={index}>
            <strong lang="en">{current.question || session.cueCard || topic.title}</strong>
            {([previous, current] as const).map((turn, i) => <section key={i}>
              <b>{i ? "本次" : "上次"} · {turn.basis}</b>
              {turn.audioId && <button type="button" className="text-button" disabled={recorder.state !== "idle"}
                onClick={() => { stopVoice(); void recordedAudio.play(i ? session.id : retrySource.id, turn.audioId!); }}>回听</button>}
              <p lang="en">{turn.answer}</p>
            </section>)}
          </div>)}
          <p>复查上次的问题是否仍然出现，并检查本次有没有给出更具体的理由或例子。</p>
        </details>}
        <p className="muted">{feedbackStatus?.sessionStatus} · {feedbackStatus?.reportStatus}</p>
        {/* {staleAnalysis && <p className="muted">本轮有新内容，请重新分析。</p>} */}
        {staleAnalysis && <p className="notice">会话已更新，原报告已过期。请主动重新分析。</p>}
        {/* 2026-12-21：文本服务连接与录音转写能力分开提示。 */}
        {/* {!canAnalyse && <p className="muted">需要在设置中启用带密钥的文本模型连接。</p>} */}
        {!canAnalyse && <p className="muted">使用 AI 分析需在设置中启用可用的文本模型。原题练习和两次回答对照可在本机完成。</p>}
        {analysisError && <p className="notice danger" role="alert">{analysisError}</p>}
        {/* 2026-12-16：读取失败时显示原因，不把失败误当作没有报告。 */}
        {analyses.error && <p className="notice danger" role="alert">{errorText(analyses.error)}</p>}
        {analysing && <p className="muted" role="status">正在请求模型分析本次问答…</p>}
        {currentAnalysis && <>
          {/* {staleAnalysis && <p className="muted">这次练习有新内容，可重新分析。</p>} */}
          <div className="speaking-detail-markdown"><NoteMarkdown content={currentAnalysis.content} /></div>
        </>}
        {previousReports.map((report, index) => <details key={report.requestId ?? index} className="speaking-attempt-previous">
          <summary>历史分析 · {dateText(report.createdAt)} · {report.messages} 条消息</summary>
          <div className="speaking-detail-markdown"><NoteMarkdown content={report.content} /></div>
        </details>)}
        {/* {!currentAnalysis && !analysing && answered && <p className="muted">这次练习还没有分析结果。</p>} */}
        {/* {!analysing && canAnalyse && answered && <button className="button secondary speaking-detail-again" type="button" */}
        {/* 2026-12-16：已有新回答时只提示重新分析，避免两个状态重叠。 */}
        {!savedReport && !analysing && !analyses.error && answered && <p className="muted">这次练习还没有分析结果。</p>}
        {/* {!analysing && !analyses.error && canAnalyse && answered && <button className="button secondary speaking-detail-again" type="button"
          onClick={() => void analyse(session)}>{currentAnalysis ? "重新分析" : "开始分析"}</button>} */}
        {/* 2026-12-21：已保存报告加载完成后再允许手动发送。 */}
        {/* {!analysing && !analyses.error && canAnalyse && answered && <button className="button secondary speaking-detail-again" type="button" */}
        {!analysing && analyses.isSuccess && canAnalyse && answered && <button className="button secondary speaking-detail-again" type="button"
          onClick={() => void analyse(session)}>{savedReport ? "重新分析" : "开始分析"}</button>}
        {repeatable.length > 0 && <details className="practice-compare">
          <summary>按原题重答并对照</summary>
          <p className="muted">先选一条改进建议，再按顶部设置开新一轮。原回答会保留。</p>
          {repeatable.map((turn, i) => <button key={i} className="text-button" type="button" disabled={!!operation || analysing}
            onClick={() => { setRightPane(null); begin(turn.question); }}>{turn.question || "按本次题卡重答"}</button>)}
        </details>}
        {/* 2026-11-29：看完分析后直接进入下一轮同一话题的练习。 */}
        {/* {finished && <p className="muted speaking-detail-hint">看完分析后点顶部「再练一轮」继续同一话题，练完可再次分析并对比。</p>} */}
        {/* 2026-11-29：同一话题的多次练习在这里对照，练完一轮可先参考上一次的分析。 */}
        {/* {sessions.length > 1 && <section className="speaking-attempts" aria-label="多次练习"> */}
        {/* <h3>多次练习</h3> */}
        {/* <p className="muted">该话题共 {sessions.length} 次练习，其中 {attempts.length} 次有 AI 分析。</p> */}
        {/* {!currentAnalysis && previousAnalysis && <details className="speaking-attempt-previous"> */}
        {/* <summary>参考上次分析</summary> */}
        {/* <div className="speaking-detail-markdown"><NoteMarkdown content={previousAnalysis.content} /></div> */}
        {/* </details>} */}
        {/* {attempts.length > 1 && <button className="button secondary speaking-detail-again" type="button" */}
        {/* disabled={comparing || !canAnalyse} onClick={() => void compareAttempts(attempts)}> */}
        {/* {comparing ? "正在对比…" : comparisonText ? "重新对比" : "对比多次练习"} */}
        {/* </button>} */}
        {/* {compareError && <p className="notice danger" role="alert">{compareError}</p>} */}
        {/* {comparisonText && <div className="speaking-detail-markdown"><NoteMarkdown content={comparisonText.content} /></div>} */}
        {/* {comparison && !comparisonText && <p className="muted">练习记录有更新，可重新对比。</p>} */}
        {/* </section>} */}
      </aside>}
      {/* 2026-12-12：笔记占用口语原有分析侧栏的位置，支持直接编辑原文。 */}
      {/* {noteOpen && <aside id={notePanelId} className="speaking-detail practice-note-pane" aria-label="做题笔记"> */}
      {/* 2026-12-12：笔记栏同样使用共享的宽度和拖拽起点。 */}
      {noteOpen && <aside ref={sidePanel} id={notePanelId} className="speaking-detail practice-note-pane" aria-label="做题笔记">
        {/* <NoteEditorPanel editor={noteEditor} /> */}
        {/* 2026-12-13：使用跨练习可复用的口语题目身份关联笔记。 */}
        <NoteEditorPanel editor={noteEditor} attempt={{ kind: "speaking", topicId: speakingTopicId(topic) }} />
      </aside>}
    </div>
    {/* 2026-12-12：选中或新建备忘录中的文档后打开口语笔记侧栏。 */}
    {notePickerOpen && <NotePicker selectedId={noteEditor.selected?.id} canSwitch={noteEditor.canSwitch}
      onClose={() => setNotePickerOpen(false)} onSelect={(entry) => {
        noteEditor.open(entry);
        setRightPane("note");
        setNotePickerOpen(false);
      }} />}
  </section>;
}
