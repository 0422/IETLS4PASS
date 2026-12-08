// 2026-12-08：按 Pronunciada 的本机响应区分评分、可接受概率和录音时间。
export interface SpeakingAudioInterval {
  start: number;
  end: number;
}

interface ScoredSound extends SpeakingAudioInterval {
  ipa: string;
  prob: number;
  score?: number | null;
}

interface ScoredWord extends SpeakingAudioInterval {
  text: string;
  prob: number;
  score?: number | null;
  omitted?: boolean;
  stress_prob?: number | null;
  phones: ScoredSound[];
  syllables: (SpeakingAudioInterval & {
    stress_expected?: number | null;
    stress_prob?: number | null;
  })[];
}

export interface SpeakingPronunciationResult {
  version?: string;
  lang: string;
  text: string;
  prob: number;
  strictness: number;
  words: ScoredWord[];
  fluency?: number | null;
  completeness?: number | null;
  nativeness?: number | null;
  warnings: string[];
  scores: Partial<Record<"total" | "accuracy" | "fluency" | "prosodic", number | null>>;
  audio?: {
    duration_s?: number;
    speech_s?: number;
    snr_db?: number;
    peak_dbfs?: number;
    clipped_share?: number;
    retry_recommended?: boolean;
    issues: string[];
  } | null;
}
