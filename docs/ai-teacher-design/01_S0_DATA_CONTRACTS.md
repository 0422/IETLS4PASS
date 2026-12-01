# S0-E01/E05 · LearningAttempt 与 SessionAnalysisReport

候选契约 v1。四科已有正式 ID、题源和时钟字段见 `src/domain/types.ts`:65–149、`src/domain/speakingPractice.ts`:8–47、`src/domain/writing.ts`:9–36、`src/domain/records.ts`:9–54。读取旧模型，保留原生数据，不复制整张历史表。

## LearningAttempt

```ts
type Subject = "listening" | "reading" | "speaking" | "writing";
type Answer = string | string[] | null;
type NativeStore = "practice_records" | "speaking-sessions" | "writing-submissions";
type CompletionBasis = "submitted_at" | "finished_updated_at" | "unavailable";
type EvidenceQuality = "at_attempt" | "current_reference" | "facts_only";
type MissingCode =
  | "native_answers" | "objective" | "question" | "answer_key" | "explanation"
  | "transcript" | "image" | "audio" | "source_revision" | "alignment"
  | "permission" | "input_budget" | "time";
type ObjectiveResult = {
  points: number | null; possible: number | null;
  basis: "stored_desktop" | "stored_legacy" | "unknown";
  items: { questionId: string; points: number; possible: number }[];
};
type AttemptDetail =
  | { subject: "listening"; section: 1|2|3|4|null; answers: Record<string, Answer>|null }
  | { subject: "reading"; answers: Record<string, Answer>|null; timingVersion: number|null; hasAnnotations: boolean }
  | { subject: "speaking"; part: 1|2|3; messages: SpeakingMessage[] }
  | { subject: "writing"; task: "1"|"2"; answer: string };
type SpeakingMessage = {
  role: "assistant"|"user"; content: string; at: string; elapsedMs: number;
  phase: string; input?: "text"|"voice"; durationMs?: number; audioId?: string;
};
interface LearningAttempt {
  contractVersion: 1;
  attemptId: string;
  origin: { store: NativeStore; id: string; digest: string; adapterVersion: string };
  question: { key: string|null; bankId: string|null; nativeQuestionId: string|null; sourceVersion: string|null };
  title: string;
  completedAt: string|null; completedAtMs: number|null; completionBasis: CompletionBasis;
  elapsedMs: number|null;
  evidenceStatus: { quality: EvidenceQuality; missing: MissingCode[] };
  objective: ObjectiveResult|null;
  detail: AttemptDetail; // 唯一科目判别字段
}
```

- `attemptId = "att_" + sha256(JCS(["learning-attempt-v1", subject, store, nativeId]))`。主键稳定，适配版本、题库和可用证据变化不换 ID。唯一约束再校验 `(native_store,native_id)`。如果导入遇同一 ID 不同内容，不悄悄合并报告。
- `question.key` 由规范化的身份元组编码（用 JCS 数组保持结构），独立于尝试 ID。题库身份不明时为 null。`sourceVersion` 固定该题输入证据版本，仅在快照记录源见证时作为当次版本。可以从当前目录补材料，但标记 `current_reference`。参见 [证据](03_S0_EVIDENCE_AND_VERSIONING.md)。
- `origin.digest` 由适配器的评分、答案、来源、时间及必要内容投影规范化后哈希，不将浏览偏好纳入。对后续语义变更建立新快照，已存报告可继续用旧快照。UTC 毫秒用于分页，ISO 保留原事实，解析失败填 null 和 unavailable，不用导入日替代。题目相同只能推断可见历史重做，同题多次保留独立 ID。

| 适配器 | 纳入条件与原始联系 | 题目 key 与内容 | 时间与证据 |
|---|---|---|---|
| Listening | 宿主已接纳的 `practice_records` 听力 Section 成绩，`kind=listening`，原生 ID 为 `record.id` | `["listening",bankId,examId]`。Cambridge 同号可跨来源匹配候选，源仍纳入键。保留 answers/detail 和已存分 | `submittedAt`。`elapsedMs` 为活动时长。缺答案、分或材料时保持原判分 |
| Reading | 宿主已接纳的 `practice_records` 阅读 Passage 成绩，`kind=reading`，原生 ID 为 `record.id` | `["reading",bankId,canonicalExamId]`。遵循已核实的别名映射，记录原 `examId`、答案、判分、可选批注及计时来源 | `submittedAt`。用时声明 `foreground-selection` 或原版来源 |
| Speaking | `speaking-sessions` 中 finished 且有用户消息；以会话 UUID | `["speaking",topicId]`；topicId 现为 Part:id，原问题/回答按 session.messages，音频引用按会话归属读附件 | updatedAt，basis=finished_updated_at；原始 ASR/发音证据可缺，客观分为 null |
| Writing | `writing-submissions` 有效正式文档；native ID 为文档/提交一致的 UUID | `["writing",task,questionId]`；正文直接读取，目录有重号须防歧义，题图/范文是可选证据 | submittedAt；当前不存 elapsedMs 或评分，填 null |

适配器输出 `Ready(attempt)` 或 `Skipped(reason)`，拒绝身份字段不一致、非完成、违规集合与损坏结构。历史分页按 `(completed_at_ms DESC,attempt_id DESC)`，空时间独立范围选择。默认按需写最薄索引，后台历史页光标补齐可选。报告只在该次输入合法时创建，未加载或无正式记录的空态可提示。

## 持久化报告类型

```ts
type FindingKind = "fact" | "inference" | "hypothesis" | "insufficient";
type Outcome = "correct" | "incorrect" | "partially_correct" | "unanswered" | "unknown";
interface Finding {
  id: string; kind: FindingKind; valence: "strength"|"weakness"|"neutral";
  statement: string; questionIds: string[]; evidenceIds: string[];
  verifyBy: string|null;
}
interface WeaknessObservation {
  code: string; questionId: string|null; findingId: string;
  reliability: "observed"|"supported"|"tentative";
}
type SubjectData =
  | { subject: "listening"; items: {questionId:string; outcome:Outcome; findingIds:string[]}[];
      alignmentCoverage: {anchoredQuestions:number; totalQuestions:number};
      tips: {findingIds:string[]; action:string; successCriterion:string}[] }
  | { subject: "reading"; questionIds:string[]; passageEvidenceIds:string[] }
  | { subject: "speaking"; evidenceMode:"text_only"|"audio_supported"|"partial";
      bands: {fluencyCoherence:number|null; lexicalResource:number|null; grammar:number|null; pronunciation:number|null}|null }
  | { subject: "writing"; task:"1"|"2"; visualEvidence:"not_required"|"verified"|"missing"|"unknown";
      bands: {taskFulfilment:number|null; coherenceCohesion:number|null; lexicalResource:number|null; grammar:number|null}|null };
interface SessionAnalysisReport {
  schemaVersion: 1; reportId: string; attemptId: string; snapshotId: string; jobId: string; version: number;
  subject: Subject; createdAt: string; mode:"local_rules"|"model";
  provenance: {adapterVersion:string; taxonomyVersion:string; inputHash:string; promptFingerprint:string|null; model:string|null};
  evidenceStatus: { quality: EvidenceQuality; missing:MissingCode[] };
  facts: {completedAt:string|null; objective:ObjectiveResult|null};
  findings:Finding[]; weaknesses:WeaknessObservation[]; subjectData:SubjectData;
}
```

Rust wire 类型候选如下。宏用来明确多数枚举的 snake_case 字符串值，结构按 camelCase。此处以完整字段表达格式，独立实现时逐字段校验边界，与 Schema 进行夹具对比。

```rust
use serde::{Deserialize, Serialize};

macro_rules! wire_enum {
    ($name:ident { $($value:ident),+ $(,)? }) => {
        #[derive(Serialize, Deserialize)]
        #[serde(rename_all = "snake_case")]
        enum $name { $($value),+ }
    };
}
macro_rules! wire_struct {
    ($name:ident { $($field:ident : $ty:ty),+ $(,)? }) => {
        #[derive(Serialize, Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        struct $name { $($field: $ty),+ }
    };
}
wire_enum!(Subject { Listening, Reading, Speaking, Writing });
wire_enum!(Mode { LocalRules, Model });
wire_enum!(EvidenceQuality { AtAttempt, CurrentReference, FactsOnly });
wire_enum!(MissingCode { NativeAnswers, Objective, Question, AnswerKey, Explanation, Transcript, Image, Audio, SourceRevision, Alignment, Permission, InputBudget, Time });
wire_enum!(ScoreBasis { StoredDesktop, StoredLegacy, Unknown });
wire_enum!(FindingKind { Fact, Inference, Hypothesis, Insufficient });
wire_enum!(Valence { Strength, Weakness, Neutral });
wire_enum!(Reliability { Observed, Supported, Tentative });
wire_enum!(Outcome { Correct, Incorrect, PartiallyCorrect, Unanswered, Unknown });
wire_enum!(EvidenceMode { TextOnly, AudioSupported, Partial });
wire_enum!(VisualEvidence { NotRequired, Verified, Missing, Unknown });
#[derive(Serialize, Deserialize)]
enum WritingTask {
    #[serde(rename = "1")] One,
    #[serde(rename = "2")] Two,
}
wire_struct!(Provenance { adapter_version: String, taxonomy_version: String, input_hash: String, prompt_fingerprint: Option<String>, model: Option<String> });
wire_struct!(EvidenceStatus { quality: EvidenceQuality, missing: Vec<MissingCode> });
wire_struct!(ObjectiveItem { question_id: String, points: u32, possible: u32 });
wire_struct!(ObjectiveResult { points: Option<u32>, possible: Option<u32>, basis: ScoreBasis, items: Vec<ObjectiveItem> });
wire_struct!(Facts { completed_at: Option<String>, objective: Option<ObjectiveResult> });
wire_struct!(Finding { id: String, kind: FindingKind, valence: Valence, statement: String,
    question_ids: Vec<String>, evidence_ids: Vec<String>, verify_by: Option<String> });
wire_struct!(WeaknessObservation { code: String, question_id: Option<String>, finding_id: String, reliability: Reliability });
wire_struct!(ListeningItem { question_id: String, outcome: Outcome, finding_ids: Vec<String> });
wire_struct!(AlignmentCoverage { anchored_questions: u32, total_questions: u32 });
wire_struct!(Tip { finding_ids: Vec<String>, action: String, success_criterion: String });
wire_struct!(SpeakingBands { fluency_coherence: Option<f32>, lexical_resource: Option<f32>, grammar: Option<f32>, pronunciation: Option<f32> });
wire_struct!(WritingBands { task_fulfilment: Option<f32>, coherence_cohesion: Option<f32>, lexical_resource: Option<f32>, grammar: Option<f32> });
#[derive(Serialize, Deserialize)]
#[serde(tag = "subject", rename_all = "snake_case", rename_all_fields = "camelCase", deny_unknown_fields)]
enum SubjectData {
    Listening { items: Vec<ListeningItem>, alignment_coverage: AlignmentCoverage, tips: Vec<Tip> },
    Reading { question_ids: Vec<String>, passage_evidence_ids: Vec<String> },
    Speaking { evidence_mode: EvidenceMode, bands: Option<SpeakingBands> },
    Writing { task: WritingTask, visual_evidence: VisualEvidence, bands: Option<WritingBands> },
}
wire_struct!(SessionAnalysisReport {
  schema_version: u8, report_id: String, attempt_id: String, snapshot_id: String,
  job_id: String, version: u32, subject: Subject, created_at: String, mode: Mode,
  provenance: Provenance, evidence_status: EvidenceStatus, facts: Facts,
  findings: Vec<Finding>, weaknesses: Vec<WeaknessObservation>, subject_data: SubjectData
});
```

## JSON Schema 2020-12，持久化报告候选

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "urn:ietls4pass:session-analysis-report:1",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "reportId",
    "attemptId",
    "snapshotId",
    "jobId",
    "version",
    "subject",
    "createdAt",
    "mode",
    "provenance",
    "evidenceStatus",
    "facts",
    "findings",
    "weaknesses",
    "subjectData"
  ],
  "properties": {
    "schemaVersion": {
      "const": 1
    },
    "reportId": {
      "type": "string",
      "pattern": "^rpt_[a-f0-9-]{36}$"
    },
    "attemptId": {
      "type": "string",
      "pattern": "^att_[a-f0-9]{64}$"
    },
    "snapshotId": {
      "type": "string",
      "pattern": "^snap_[a-f0-9]{64}$"
    },
    "jobId": {
      "type": "string",
      "pattern": "^job_[a-f0-9-]{36}$"
    },
    "version": {
      "type": "integer",
      "minimum": 1
    },
    "subject": {
      "$ref": "#/$defs/subject"
    },
    "createdAt": {
      "type": "string",
      "format": "date-time"
    },
    "mode": {
      "enum": [
        "local_rules",
        "model"
      ]
    },
    "provenance": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "adapterVersion",
        "taxonomyVersion",
        "inputHash",
        "promptFingerprint",
        "model"
      ],
      "properties": {
        "adapterVersion": {
          "type": "string",
          "minLength": 1,
          "maxLength": 1024
        },
        "taxonomyVersion": {
          "type": "string",
          "minLength": 1,
          "maxLength": 1024
        },
        "inputHash": {
          "$ref": "#/$defs/digest"
        },
        "promptFingerprint": {
          "anyOf": [
            {
              "$ref": "#/$defs/digest"
            },
            {
              "type": "null"
            }
          ]
        },
        "model": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 1024
            },
            {
              "type": "null"
            }
          ]
        }
      }
    },
    "evidenceStatus": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "quality",
        "missing"
      ],
      "properties": {
        "quality": {
          "enum": [
            "at_attempt",
            "current_reference",
            "facts_only"
          ]
        },
        "missing": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/missingCode"
          },
          "maxItems": 20
        }
      }
    },
    "facts": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "completedAt",
        "objective"
      ],
      "properties": {
        "completedAt": {
          "anyOf": [
            {
              "type": "string",
              "format": "date-time"
            },
            {
              "type": "null"
            }
          ]
        },
        "objective": {
          "anyOf": [
            {
              "$ref": "#/$defs/objective"
            },
            {
              "type": "null"
            }
          ]
        }
      }
    },
    "findings": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/finding"
      },
      "maxItems": 160
    },
    "weaknesses": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/weakness"
      },
      "maxItems": 100
    },
    "subjectData": {
      "oneOf": [
        {
          "$ref": "#/$defs/listening"
        },
        {
          "$ref": "#/$defs/reading"
        },
        {
          "$ref": "#/$defs/speaking"
        },
        {
          "$ref": "#/$defs/writing"
        }
      ]
    }
  },
  "$defs": {
    "subject": {
      "enum": [
        "listening",
        "reading",
        "speaking",
        "writing"
      ]
    },
    "digest": {
      "type": "string",
      "pattern": "^[a-f0-9]{64}$"
    },
    "evidenceId": {
      "type": "string",
      "pattern": "^e_[a-f0-9]{32}$"
    },
    "questionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "findingId": {
      "type": "string",
      "pattern": "^f_[a-z0-9_]{1,32}$"
    },
    "missingCode": {
      "enum": [
        "native_answers",
        "objective",
        "question",
        "answer_key",
        "explanation",
        "transcript",
        "image",
        "audio",
        "source_revision",
        "alignment",
        "permission",
        "input_budget",
        "time"
      ]
    },
    "objective": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "points",
        "possible",
        "basis",
        "items"
      ],
      "properties": {
        "points": {
          "anyOf": [
            {
              "type": "integer",
              "minimum": 0,
              "maximum": 1000000
            },
            {
              "type": "null"
            }
          ]
        },
        "possible": {
          "anyOf": [
            {
              "type": "integer",
              "minimum": 0,
              "maximum": 1000000
            },
            {
              "type": "null"
            }
          ]
        },
        "basis": {
          "enum": [
            "stored_desktop",
            "stored_legacy",
            "unknown"
          ]
        },
        "items": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "questionId",
              "points",
              "possible"
            ],
            "properties": {
              "questionId": {
                "$ref": "#/$defs/questionId"
              },
              "points": {
                "type": "integer",
                "minimum": 0,
                "maximum": 1000000
              },
              "possible": {
                "type": "integer",
                "minimum": 1,
                "maximum": 1000000
              }
            }
          },
          "maxItems": 100
        }
      }
    },
    "finding": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id",
        "kind",
        "valence",
        "statement",
        "questionIds",
        "evidenceIds",
        "verifyBy"
      ],
      "properties": {
        "id": {
          "$ref": "#/$defs/findingId"
        },
        "kind": {
          "enum": [
            "fact",
            "inference",
            "hypothesis",
            "insufficient"
          ]
        },
        "valence": {
          "enum": [
            "strength",
            "weakness",
            "neutral"
          ]
        },
        "statement": {
          "type": "string",
          "minLength": 1,
          "maxLength": 1024
        },
        "questionIds": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/questionId"
          },
          "maxItems": 20
        },
        "evidenceIds": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/evidenceId"
          },
          "maxItems": 20
        },
        "verifyBy": {
          "anyOf": [
            {
              "type": "string",
              "minLength": 1,
              "maxLength": 1024
            },
            {
              "type": "null"
            }
          ]
        }
      }
    },
    "weakness": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "code",
        "questionId",
        "findingId",
        "reliability"
      ],
      "properties": {
        "code": {
          "type": "string",
          "pattern": "^[A-Z][A-Z0-9_]{1,63}$"
        },
        "questionId": {
          "anyOf": [
            {
              "$ref": "#/$defs/questionId"
            },
            {
              "type": "null"
            }
          ]
        },
        "findingId": {
          "$ref": "#/$defs/findingId"
        },
        "reliability": {
          "enum": [
            "observed",
            "supported",
            "tentative"
          ]
        }
      }
    },
    "listening": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "subject",
        "items",
        "alignmentCoverage",
        "tips"
      ],
      "properties": {
        "subject": {
          "const": "listening"
        },
        "items": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "questionId",
              "outcome",
              "findingIds"
            ],
            "properties": {
              "questionId": {
                "$ref": "#/$defs/questionId"
              },
              "outcome": {
                "enum": [
                  "correct",
                  "incorrect",
                  "partially_correct",
                  "unanswered",
                  "unknown"
                ]
              },
              "findingIds": {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/findingId"
                },
                "maxItems": 20
              }
            }
          },
          "maxItems": 10
        },
        "alignmentCoverage": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "anchoredQuestions",
            "totalQuestions"
          ],
          "properties": {
            "anchoredQuestions": {
              "type": "integer",
              "minimum": 0,
              "maximum": 1000000
            },
            "totalQuestions": {
              "type": "integer",
              "minimum": 0,
              "maximum": 1000000
            }
          }
        },
        "tips": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "findingIds",
              "action",
              "successCriterion"
            ],
            "properties": {
              "findingIds": {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/findingId"
                },
                "maxItems": 10
              },
              "action": {
                "type": "string",
                "minLength": 1,
                "maxLength": 1024
              },
              "successCriterion": {
                "type": "string",
                "minLength": 1,
                "maxLength": 1024
              }
            }
          },
          "maxItems": 5
        }
      }
    },
    "reading": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "subject",
        "questionIds",
        "passageEvidenceIds"
      ],
      "properties": {
        "subject": {
          "const": "reading"
        },
        "questionIds": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/questionId"
          },
          "maxItems": 100
        },
        "passageEvidenceIds": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/evidenceId"
          },
          "maxItems": 100
        }
      }
    },
    "speaking": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "subject",
        "evidenceMode",
        "bands"
      ],
      "properties": {
        "subject": {
          "const": "speaking"
        },
        "evidenceMode": {
          "enum": [
            "text_only",
            "audio_supported",
            "partial"
          ]
        },
        "bands": {
          "anyOf": [
            {
              "type": "object",
              "additionalProperties": false,
              "required": [
                "fluencyCoherence",
                "lexicalResource",
                "grammar",
                "pronunciation"
              ],
              "properties": {
                "fluencyCoherence": {
                  "$ref": "#/$defs/band"
                },
                "lexicalResource": {
                  "$ref": "#/$defs/band"
                },
                "grammar": {
                  "$ref": "#/$defs/band"
                },
                "pronunciation": {
                  "$ref": "#/$defs/band"
                }
              }
            },
            {
              "type": "null"
            }
          ]
        }
      }
    },
    "writing": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "subject",
        "task",
        "visualEvidence",
        "bands"
      ],
      "properties": {
        "subject": {
          "const": "writing"
        },
        "task": {
          "enum": [
            "1",
            "2"
          ]
        },
        "visualEvidence": {
          "enum": [
            "not_required",
            "verified",
            "missing",
            "unknown"
          ]
        },
        "bands": {
          "anyOf": [
            {
              "type": "object",
              "additionalProperties": false,
              "required": [
                "taskFulfilment",
                "coherenceCohesion",
                "lexicalResource",
                "grammar"
              ],
              "properties": {
                "taskFulfilment": {
                  "$ref": "#/$defs/band"
                },
                "coherenceCohesion": {
                  "$ref": "#/$defs/band"
                },
                "lexicalResource": {
                  "$ref": "#/$defs/band"
                },
                "grammar": {
                  "$ref": "#/$defs/band"
                }
              }
            },
            {
              "type": "null"
            }
          ]
        }
      }
    },
    "band": {
      "anyOf": [
        {
          "type": "number",
          "minimum": 0,
          "maximum": 9,
          "multipleOf": 0.5
        },
        {
          "type": "null"
        }
      ]
    }
  }
}
```

## 结构通过后的语义校验

1. 此 Schema 用于应用组装完成的报告，模型只输出 [S1 候选对象](07_S1_PROMPTS_AND_SCHEMAS.md)。AI 节点无权生成成绩、最终报告 ID、带引号原文、时码或宣布事实。
2. `subject == subjectData.subject`，所有 ID 与内存任务、数据库归属及快照一致。校验 UUID、UTC 时间值和最大字节上限。Rust 的 `Option<T>` 接受缺字段，raw JSON 仍必须通过 Schema 的 required。拒绝重复键、额外字段、不可识别的版本与 NaN/无效范围。
3. facts 只从适配器映射。`points <= possible`，字段缺失按 unknown。旧记录总分与明细若不一致，不修正式成绩，降级并留可解释状态。听力 items 仅包括该 Section 正式题号，合并填空产生的内部 slot 不做第二题。每题至多一个 outcome，数值不由生成结果决定。
4. 各 finding ID 唯一。refs 必须来自该快照与允许题号；模型只能引用本次实际发送的 ID，不可引用只存在本地的原文。事实本地构造，推断需可核验证据，假设需 verifyBy，证据不足不出薄弱点。跳转时码、摘录从快照内容显示，不从 statement 生成。
5. 弱项 code 必须在报告版本的词表，并满足 subject、evidence/strength 等规则。观察绑定本次题与 finding。口语和写作扩展允许 null，S1 不产出此两科估分。`mode=local_rules` 不填写模型或 Prompt 指纹。跨任务版本关系和外发范围审计见 [任务](04_S0_LLM_AND_JOB_SYSTEM.md) 和 [证据](03_S0_EVIDENCE_AND_VERSIONING.md)。

Schema 规范参考 [JSON Schema Draft 2020-12](https://json-schema.org/draft/2020-12)。
