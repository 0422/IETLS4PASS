-- 2026-11-28：在隔离数据库启用教师索引、证据、任务、报告及观察。
CREATE TABLE learning_attempts (
    attempt_id TEXT PRIMARY KEY NOT NULL,
    subject TEXT NOT NULL CHECK (subject IN ('listening','reading','speaking','writing')),
    native_store TEXT NOT NULL,
    native_id TEXT NOT NULL,
    native_digest TEXT NOT NULL CHECK (length(native_digest) = 64),
    adapter_version TEXT NOT NULL,
    question_key TEXT,
    capture_source_version TEXT,
    completed_at_ms INTEGER,
    completion_basis TEXT NOT NULL CHECK (completion_basis IN ('submitted_at','finished_updated_at','unavailable')),
    summary_json TEXT NOT NULL CHECK (json_valid(summary_json)),
    indexed_at_ms INTEGER NOT NULL,
    next_analysis_version INTEGER NOT NULL DEFAULT 1 CHECK (next_analysis_version > 0),
    UNIQUE (native_store, native_id),
    CHECK ((subject IN ('listening','reading') AND native_store = 'practice_records')
        OR (subject = 'speaking' AND native_store = 'speaking-sessions')
        OR (subject = 'writing' AND native_store = 'writing-submissions')),
    CHECK ((completed_at_ms IS NULL) = (completion_basis = 'unavailable'))
) STRICT;
CREATE INDEX learning_attempts_by_subject_time ON learning_attempts(subject, completed_at_ms DESC, attempt_id DESC);
CREATE INDEX learning_attempts_by_time ON learning_attempts(completed_at_ms DESC, attempt_id DESC);
CREATE INDEX learning_attempts_by_question ON learning_attempts(subject, question_key, completed_at_ms DESC);

CREATE TABLE learning_evidence_blobs (
    content_hash TEXT PRIMARY KEY NOT NULL CHECK (length(content_hash) = 64),
    byte_length INTEGER NOT NULL CHECK (byte_length BETWEEN 0 AND 1048576),
    data BLOB NOT NULL,
    created_at_ms INTEGER NOT NULL,
    CHECK (length(data) = byte_length)
) STRICT;

CREATE TABLE learning_evidence_snapshots (
    snapshot_id TEXT PRIMARY KEY NOT NULL,
    attempt_id TEXT NOT NULL REFERENCES learning_attempts(attempt_id) ON DELETE CASCADE,
    manifest_hash TEXT NOT NULL CHECK (length(manifest_hash) = 64),
    native_digest TEXT NOT NULL CHECK (length(native_digest) = 64),
    source_version TEXT,
    quality TEXT NOT NULL CHECK (quality IN ('at_attempt','current_reference','facts_only')),
    manifest_json TEXT NOT NULL CHECK (json_valid(manifest_json)),
    created_at_ms INTEGER NOT NULL,
    UNIQUE (attempt_id, manifest_hash),
    UNIQUE (snapshot_id, attempt_id)
) STRICT;
CREATE INDEX learning_evidence_by_attempt ON learning_evidence_snapshots(attempt_id, created_at_ms DESC);

CREATE TABLE learning_evidence_items (
    snapshot_id TEXT NOT NULL REFERENCES learning_evidence_snapshots(snapshot_id) ON DELETE CASCADE,
    evidence_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN
      ('question','user_answer','answer_key','objective_result','explanation','transcript_sentence',
       'image','audio','essay','cue_card','speaking_turn','annotation')),
    storage TEXT NOT NULL CHECK (storage IN ('copy','reference')),
    content_hash TEXT CHECK (content_hash IS NULL OR length(content_hash) = 64),
    blob_hash TEXT REFERENCES learning_evidence_blobs(content_hash) ON DELETE RESTRICT,
    locator_json TEXT NOT NULL CHECK (json_valid(locator_json)),
    policy TEXT NOT NULL CHECK (policy IN ('local_only','external_if_authorized')),
    PRIMARY KEY (snapshot_id, evidence_id),
    CHECK ((storage = 'copy' AND blob_hash IS NOT NULL AND content_hash IS NOT NULL AND blob_hash = content_hash)
        OR (storage = 'reference' AND blob_hash IS NULL))
) STRICT;
CREATE INDEX learning_evidence_items_by_blob ON learning_evidence_items(blob_hash) WHERE blob_hash IS NOT NULL;

CREATE TABLE ai_analysis_jobs (
    job_id TEXT PRIMARY KEY NOT NULL,
    attempt_id TEXT NOT NULL,
    snapshot_id TEXT NOT NULL,
    version_no INTEGER NOT NULL CHECK (version_no > 0),
    request_id TEXT NOT NULL,
    request_digest TEXT NOT NULL CHECK (length(request_digest) = 64),
    input_hash TEXT NOT NULL CHECK (length(input_hash) = 64),
    mode TEXT NOT NULL CHECK (mode IN ('local_rules','model')),
    state TEXT NOT NULL CHECK (state IN
      ('queued','running','retry_wait','cancel_requested','succeeded','failed','canceled','interrupted')),
    phase TEXT NOT NULL CHECK (phase IN ('queued','preflight','requesting','validating','saving','done')),
    dispatch_state TEXT NOT NULL CHECK (dispatch_state IN ('not_sent','maybe_sent','response_committed')),
    run_count INTEGER NOT NULL DEFAULT 0 CHECK (run_count >= 0),
    remote_count INTEGER NOT NULL DEFAULT 0 CHECK (remote_count BETWEEN 0 AND 2),
    lease_token TEXT,
    lease_until_ms INTEGER,
    next_run_at_ms INTEGER,
    revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
    error_code TEXT,
    request_json TEXT NOT NULL CHECK (json_valid(request_json)),
    telemetry_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(telemetry_json)),
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    FOREIGN KEY (snapshot_id, attempt_id) REFERENCES learning_evidence_snapshots(snapshot_id, attempt_id) ON DELETE CASCADE,
    UNIQUE (attempt_id, request_id),
    UNIQUE (attempt_id, version_no),
    UNIQUE (job_id, attempt_id, snapshot_id, version_no),
    CHECK ((lease_token IS NULL) = (lease_until_ms IS NULL))
) STRICT;
CREATE UNIQUE INDEX ai_attempt_one_active_job ON ai_analysis_jobs(attempt_id)
    WHERE state IN ('queued','running','retry_wait','cancel_requested');
CREATE INDEX ai_analysis_runnable ON ai_analysis_jobs(state, next_run_at_ms, created_at_ms);

CREATE TABLE ai_session_reports (
    report_id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL UNIQUE,
    attempt_id TEXT NOT NULL,
    snapshot_id TEXT NOT NULL,
    version_no INTEGER NOT NULL CHECK (version_no > 0),
    schema_version INTEGER NOT NULL CHECK (schema_version >= 1),
    taxonomy_version TEXT NOT NULL,
    report_hash TEXT NOT NULL CHECK (length(report_hash) = 64),
    report_json TEXT NOT NULL CHECK (json_valid(report_json)),
    created_at_ms INTEGER NOT NULL,
    FOREIGN KEY (job_id, attempt_id, snapshot_id, version_no)
        REFERENCES ai_analysis_jobs(job_id, attempt_id, snapshot_id, version_no) ON DELETE CASCADE,
    UNIQUE (attempt_id, version_no),
    UNIQUE (report_id, attempt_id)
) STRICT;

CREATE TABLE ai_weakness_observations (
    observation_id TEXT PRIMARY KEY NOT NULL,
    report_id TEXT NOT NULL,
    attempt_id TEXT NOT NULL,
    taxonomy_code TEXT NOT NULL,
    question_id TEXT,
    finding_id TEXT NOT NULL,
    reliability TEXT NOT NULL CHECK (reliability IN ('observed','supported','tentative')),
    evidence_ids_json TEXT NOT NULL CHECK (json_valid(evidence_ids_json)),
    FOREIGN KEY (report_id, attempt_id) REFERENCES ai_session_reports(report_id, attempt_id) ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX ai_weakness_once ON ai_weakness_observations(report_id,taxonomy_code,coalesce(question_id,''),finding_id);
CREATE INDEX ai_weakness_by_attempt ON ai_weakness_observations(attempt_id,taxonomy_code);
CREATE INDEX ai_weakness_by_code ON ai_weakness_observations(taxonomy_code, reliability);
CREATE UNIQUE INDEX ai_analysis_single_worker ON ai_analysis_jobs((1)) WHERE state IN ('running','cancel_requested');
-- 2026-11-28：删除原练习或覆盖工作区时撤销教师租约和派生证据。
CREATE TRIGGER teacher_remove_practice AFTER DELETE ON practice_records BEGIN
    DELETE FROM learning_attempts WHERE native_store = 'practice_records' AND native_id = OLD.id;
    DELETE FROM learning_evidence_blobs WHERE NOT EXISTS (
        SELECT 1 FROM learning_evidence_items WHERE blob_hash = content_hash
    );
END;
CREATE TRIGGER teacher_remove_submission AFTER DELETE ON workspace_documents
WHEN OLD.collection IN ('speaking-sessions', 'writing-submissions') BEGIN
    DELETE FROM learning_attempts WHERE native_store = OLD.collection AND native_id = OLD.id;
    DELETE FROM learning_evidence_blobs WHERE NOT EXISTS (
        SELECT 1 FROM learning_evidence_items WHERE blob_hash = content_hash
    );
END;
