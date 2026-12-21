// 2026-11-28：教师基础设施独立于原生交卷和口语考官。
// 2026-12-20：恢复按原适配器核验教师报告所依据的作答摘要。
mod adapters;
pub(crate) use adapters::adapt_attempt;
mod contracts;
mod evidence;
mod hash;
mod jobs;
pub(crate) mod listening;
mod model;
mod report;
mod schema;
mod repository;
mod taxonomy;
pub(crate) mod commands;

pub(crate) use contracts::{AttemptDetail, LearningAttempt, Subject};
pub(crate) use evidence::{Kind, Reference, Source};
pub(crate) use hash::bytes as evidence_hash;
pub(crate) use repository::MIGRATION;

#[cfg(test)]
mod tests;
