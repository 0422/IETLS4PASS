// 2026-12-03：以共享题目 ID 组织课程，先提供辨音、重音及弱读样题。
import type { PronunciationCourse, PronunciationExercise, PronunciationRule } from "./pronunciation";

const sound = (name: string) => `/pronunciation-audio/${name}.wav`;
export const rules: PronunciationRule[] = [
  { id: "vowelContrast", title: "/ɪ/ 与 /iː/", explanation: "ship 的 /ɪ/ 比 sheep 的 /iː/ 更松，舌位通常也稍低。", conditions: "先听相同辅音环境中的两个元音。", exceptions: "元音时长会随语速和上下文改变，辨音时还要听音色。", example: "ship /ʃɪp/ · sheep /ʃiːp/" },
  { id: "lexicalStress", title: "单词重音", explanation: "英语多音节词通常有一个主重音。听哪个音节突出，再跟读。", conditions: "对比同一词族的重音位置。", exceptions: "同一词族派生后，主重音可能移动。", example: "PHOtograph · phoTOGraphy" },
  { id: "reduction", title: "功能词弱读", explanation: "在自然语流中，非重读的功能词常出现较短、较弱的读法。", conditions: "不承担对比焦点、处于意群内部时，to 常读 /tə/。", exceptions: "在强调或对比时，to 可以保留 /tuː/。语速和口音也会影响读法。", example: "I need to leave. · to /tə/" },
];
export const ruleById = new Map(rules.map((rule) => [rule.id, rule]));

export const exercises: PronunciationExercise[] = [
  { id: "vowel-ship", kind: "listening", title: "辨音 1", reference: "ship", locale: "en-US", audio: sound("ship"), ruleIds: ["vowelContrast"], options: ["ship /ʃɪp/", "sheep /ʃiːp/"], correctOption: 0 },
  { id: "vowel-sheep", kind: "listening", title: "辨音 2", reference: "sheep", locale: "en-US", audio: sound("sheep"), ruleIds: ["vowelContrast"], options: ["ship /ʃɪp/", "sheep /ʃiːp/"], correctOption: 1 },
  { id: "stress-knowledge", kind: "knowledge", title: "重音位置", reference: "PHOtograph · phoTOGraphy", locale: "en-US", ruleIds: ["lexicalStress"] },
  { id: "stress-photograph", kind: "imitation", title: "photograph", reference: "photograph", locale: "en-US", audio: sound("photograph"), ruleIds: ["lexicalStress"] },
  { id: "stress-photography", kind: "imitation", title: "photography", reference: "photography", locale: "en-US", audio: sound("photography"), ruleIds: ["lexicalStress"] },
  { id: "weak-to-listen", kind: "recognition", title: "听辨 to", reference: "I need to leave.", locale: "en-US", audio: sound("weak-to"), ruleIds: ["reduction"], options: ["强读 /tuː/", "弱读 /tə/"], correctOption: 1 },
  { id: "weak-to-assess", kind: "assessment", title: "跟读 to", reference: "I need to leave.", locale: "en-US", audio: sound("weak-to"), ruleIds: ["reduction"], requires: ["reduction"] },
];
export const exerciseById = new Map(exercises.map((exercise) => [exercise.id, exercise]));

function course(id: string, title: string, symbol: string, groups: PronunciationCourse["groups"] = []): PronunciationCourse {
  return { id, title, symbol, groups };
}
const vowels = ["vowel-ship", "vowel-sheep"];
const stressWords = ["stress-photograph", "stress-photography"];
const weakTo = ["weak-to-listen", "weak-to-assess"];
export const courseSections = [
  { title: "基础发音", courses: [
    course("vowels", "元音", "ɑ", [{ title: "单元音", exerciseIds: vowels }, { title: "双元音", exerciseIds: [] }]),
    course("consonants", "辅音", "θ"), course("contrast", "音标辨析", "ɪ/iː", [{ title: "最小对立词", exerciseIds: vowels }]),
  ] },
  { title: "进阶发音", courses: [
    course("word-stress", "单词重音", "ˈAa", [{ title: "同词族重音", exerciseIds: ["stress-knowledge", ...stressWords] }]),
    course("sentence-stress", "句子重音", "ˈA"),
    course("reduction", "弱读", "ə", [
      { title: "介词与不定式标记", exerciseIds: weakTo }, { title: "冠词", exerciseIds: [] },
      { title: "助动词", exerciseIds: [] }, { title: "连词", exerciseIds: [] },
    ]),
    course("linking", "连读", "‿", [{ title: "辅元连读", exerciseIds: [] }, { title: "元元连读", exerciseIds: [] }]),
    course("assimilation", "同化", "dʒ"), course("elision", "省音", "∅"), course("unreleased", "不完全爆破", "d̚"),
    course("flap", "闪音", "ɾ"), course("intonation", "语调", "↗↘"), course("phrasing", "意群与节奏", "│ˈ"),
  ] },
  { title: "综合练习", courses: [
    course("words", "单词跟读", "Aa", [{ title: "单词重音", exerciseIds: stressWords }]), course("phrases", "短语跟读", "Aa‿"),
    course("sentences", "句子跟读", "Abc", [{ title: "功能词弱读", exerciseIds: ["weak-to-assess"] }]), course("paragraphs", "段落跟读", "¶"),
  ] },
  { title: "场景练习", courses: [
    course("daily", "日常生活", "日常", [{ title: "日常交流", exerciseIds: weakTo }]), course("travel", "旅行出行", "旅行"),
    course("campus", "校园学习", "校园"), course("work", "职场交流", "职场"), course("shopping", "购物", "购物"),
    course("dining", "餐饮", "餐饮"), course("ielts", "雅思话题", "IELTS", ["人物", "地点", "物品", "事件", "观点"].map((title) => ({ title, exerciseIds: [] }))),
  ] },
];
export const courseById = new Map(courseSections.flatMap(({ courses }) => courses.map((item) => [item.id, item] as const)));
