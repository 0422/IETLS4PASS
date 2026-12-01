// 2026-11-28：独立授权的未来音频分析契约。当前仅实现可验证媒体引用。
export type SpeechPhenomenon = "linking" | "weak_form" | "stress" | "elision" | "unreleased_stop" | "sound_change";
export interface SpeechAnalysisInput {
  audio: { referenceId: string; version: string; sha256: string; startMs: number; endMs: number };
  sentence: { sentenceId: string; text: string; context?: string };
  evidenceIds: string[];
  highlight?: { markId: string; text: string; reasons: string[]; note?: string };
  phenomena: SpeechPhenomenon[];
}
export interface SpeechAnalysisResult {
  engine: { provider: string; model: string; version: string };
  findings: {
    phenomenon: SpeechPhenomenon; word?: string; phonemes?: string[];
    startMs?: number; endMs?: number; description: string;
    measurements?: { name: string; unit: string; value: number }[];
    certainty: "hypothesis" | "supported" | "verified";
    evidenceIds: string[];
  }[];
  limitations: string[];
}
export interface AudioAnalysisProvider {
  analyze(input: SpeechAnalysisInput, signal: AbortSignal): Promise<SpeechAnalysisResult>;
}
