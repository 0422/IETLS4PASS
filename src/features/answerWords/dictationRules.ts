// 2026-12-01：9988 听写的判分、货币前缀和顺序工具。
export interface DictationWord {
  text: string;
  accepted?: string[];
  currency: number;
}

// 站点把货币符号显示在输入框左侧，只让考生填数字。
export const CURRENCY = ["", "￡", "$", "€"];

export function normalize(text: string) {
  return text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

// 同一答案的多种写法用 "/" 连接，导入时已拆成 accepted；旧资料缺 accepted 时按同样规则拆。
export function accepts(word: DictationWord, value: string) {
  const input = value.trim();
  if (!input) return false;
  const candidate = word.currency > 0 && !/^[£$€]/.test(input) ? `${CURRENCY[word.currency]}${input}` : input;
  const options = word.accepted?.length ? word.accepted : word.text.split("/");
  return options.map((option) => normalize(option)).includes(normalize(candidate));
}

// 每轮重新洗牌，避免同一顺序反复出现。
export function shuffleIndexes(length: number, random: () => number = Math.random) {
  const indexes = Array.from({ length }, (_, index) => index);
  for (let i = indexes.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [indexes[i], indexes[j]] = [indexes[j], indexes[i]];
  }
  return indexes;
}
