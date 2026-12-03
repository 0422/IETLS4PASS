// 2026-12-03：使用本地字符对齐定位打字差异，允许一次相邻字符颠倒。
export type TypingError = "omission" | "replacement" | "extra" | "duplicate" | "transpose" | "other";
type Step = "match" | "remove" | "insert" | "replace" | "transpose";
export interface TypingDifference {
  target: string;
  input: string;
  distance: number;
  length: number;
  errors: TypingError[];
  targetMarks: number[];
  inputMarks: number[];
}

export function typingText(value: string) {
  return value.trim().normalize("NFC").toLowerCase();
}

export function typingDifference(expected: string, actual: string): TypingDifference {
  const target = typingText(expected);
  const input = typingText(actual);
  const left = Array.from(target);
  const right = Array.from(input);
  const grid = Array.from({ length: left.length + 1 }, () =>
    Array<{ cost: number; step: Step }>(right.length + 1));
  for (let i = 0; i <= left.length; i++) grid[i][0] = { cost: i, step: "remove" };
  for (let j = 1; j <= right.length; j++) grid[0][j] = { cost: j, step: "insert" };

  for (let i = 1; i <= left.length; i++) {
    for (let j = 1; j <= right.length; j++) {
      const same = left[i - 1] === right[j - 1];
      const choices: { cost: number; step: Step }[] = [];
      if (same) choices.push({ cost: grid[i - 1][j - 1].cost, step: "match" });
      if (i > 1 && j > 1 && !same && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
        choices.push({ cost: grid[i - 2][j - 2].cost + 1, step: "transpose" });
      }
      // 2026-12-03：同成本时优先保留匹配，其次颠倒、替换、遗漏和插入。
      if (!same) choices.push({ cost: grid[i - 1][j - 1].cost + 1, step: "replace" });
      choices.push({ cost: grid[i - 1][j].cost + 1, step: "remove" }, { cost: grid[i][j - 1].cost + 1, step: "insert" });
      grid[i][j] = choices.reduce((best, choice) => choice.cost < best.cost ? choice : best);
    }
  }

  const errors: TypingError[] = [];
  const targetMarks: number[] = [];
  const inputMarks: number[] = [];
  const letter = (char: string) => /^\p{L}$/u.test(char);
  let i = left.length;
  let j = right.length;
  while (i || j) {
    switch (grid[i][j].step) {
      case "match": i--; j--; break;
      case "replace":
        errors.push(letter(left[i - 1]) && letter(right[j - 1]) ? "replacement" : "other");
        targetMarks.push(--i); inputMarks.push(--j); break;
      case "remove":
        errors.push(letter(left[i - 1]) ? "omission" : "other");
        targetMarks.push(--i); break;
      case "insert": {
        const inserted = right[j - 1];
        const repeated = inserted === left[i - 1] || inserted === left[i];
        errors.push(letter(inserted) ? repeated ? "duplicate" : "extra" : "other");
        inputMarks.push(--j); break;
      }
      case "transpose":
        errors.push([left[i - 2], left[i - 1]].every(letter) ? "transpose" : "other");
        targetMarks.push(--i, --i); inputMarks.push(--j, --j); break;
    }
  }
  return { target, input, distance: grid[left.length][right.length].cost, length: Math.max(left.length, right.length),
    errors: errors.reverse(), targetMarks: targetMarks.reverse(), inputMarks: inputMarks.reverse() };
}
