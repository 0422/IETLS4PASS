// 2026-11-28：教师基础设施独立于原生交卷和口语考官。
mod adapters;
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
