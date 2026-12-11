// 2026-12-10：只接受题库明确提供的完整结构化图表，并按题源定位本机原图。
import { parent, safeRelative } from "./bankSource";
import type { WritingQuestion } from "./writing";

interface Measurement { value: number; approximate: boolean }
interface Series { label: string; values: Measurement[] }
interface Chart { kind: "chart"; title: string; unit: string; periods: string[] | null; series: Series[] }
interface MapItem { id: string; label: string; location: string }
interface MapRelation { from: string; to: string; relation: string }
interface MapState { label: string; items: MapItem[]; relations: MapRelation[] }
interface MapPanel { kind: "map"; title: string; states: MapState[] }
interface ProcessStep { id: string; description: string }
interface Process { kind: "process"; title: string; steps: ProcessStep[]; links: MapRelation[]; starts: string[]; ends: string[]; cycle: boolean }

export interface WritingStructuredVisual { version: 1; complete: true; panels: (Chart | MapPanel | Process)[] }

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown) { return typeof value === "string" ? value.trim() : ""; }

function items<T>(value: unknown, read: (item: unknown) => T | undefined, minimum = 1): T[] | undefined {
  if (!Array.isArray(value) || value.length < minimum || value.length > 500) return undefined;
  const result: T[] = [];
  for (const item of value) {
    const parsed = read(item);
    if (parsed === undefined) return undefined;
    result.push(parsed);
  }
  return result;
}

function unique(values: string[]) { return new Set(values).size === values.length; }
function names(value: unknown, minimum = 1) {
  const list = items(value, (item) => text(item) || undefined, minimum);
  return list && unique(list) ? list : undefined;
}

function measurement(value: unknown): Measurement | undefined {
  const raw = object(value);
  return typeof raw.value === "number" && Number.isFinite(raw.value) && typeof raw.approximate === "boolean"
    ? { value: raw.value, approximate: raw.approximate } : undefined;
}

function chart(title: string, raw: Record<string, unknown>): Chart | undefined {
  const unit = text(raw.unit);
  const periods = raw.periods === null ? null : names(raw.periods);
  const series = items(raw.series, (item) => {
    const label = text(object(item).label);
    const values = items(object(item).values, measurement);
    return label && values?.length === (periods?.length ?? 1) ? { label, values } : undefined;
  });
  if (!unit || periods === undefined || !series || !unique(series.map(({ label }) => label))) return undefined;
  return { kind: "chart", title, unit, periods, series };
}

function relationships(value: unknown, ids: string[], minimum: number) {
  return items(value, (item) => {
    const raw = object(item);
    const from = text(raw.from);
    const to = text(raw.to);
    const relation = text(raw.relation);
    return ids.includes(from) && ids.includes(to) && relation ? { from, to, relation } : undefined;
  }, minimum);
}

function mapPanel(title: string, raw: Record<string, unknown>): MapPanel | undefined {
  const states = items(raw.states, (value) => {
    const state = object(value);
    const label = text(state.label);
    const mapItems = items(state.items, (item) => {
      const rawItem = object(item);
      const id = text(rawItem.id);
      const label = text(rawItem.label);
      const location = text(rawItem.location);
      return id && label && location ? { id, label, location } : undefined;
    });
    if (!label || !mapItems) return undefined;
    const ids = mapItems.map(({ id }) => id);
    if (!unique(ids)) return undefined;
    const relations = relationships(state.relations, ids, 0);
    return relations ? { label, items: mapItems, relations } : undefined;
  });
  return states && unique(states.map(({ label }) => label)) ? { kind: "map", title, states } : undefined;
}

function reach(seeds: string[], links: MapRelation[], reverse = false) {
  const visited = new Set(seeds);
  const pending = [...seeds];
  for (const id of pending) {
    for (const { from, to } of links) {
      const [source, target] = reverse ? [to, from] : [from, to];
      if (source === id && !visited.has(target)) { visited.add(target); pending.push(target); }
    }
  }
  return visited.size;
}

function process(title: string, raw: Record<string, unknown>): Process | undefined {
  const steps = items(raw.steps, (value) => {
    const step = object(value);
    const id = text(step.id);
    const description = text(step.description);
    return id && description ? { id, description } : undefined;
  }, 2);
  const starts = names(raw.starts);
  const ends = names(raw.ends, raw.cycle === true ? 0 : 1);
  if (!steps || !starts || !ends || typeof raw.cycle !== "boolean") return undefined;
  const ids = steps.map(({ id }) => id);
  if (!unique(ids) || [...starts, ...ends].some((id) => !ids.includes(id))) return undefined;
  const links = relationships(raw.links, ids, 1);
  if (!links || reach(starts, links) !== ids.length || reach(ends.length ? ends : starts, links, true) !== ids.length) return undefined;
  return { kind: "process", title, steps, links, starts, ends, cycle: raw.cycle };
}

export function parseWritingVisual(value: unknown): WritingStructuredVisual | undefined {
  const raw = object(value);
  if (raw.version !== 1 || raw.complete !== true) return undefined;
  const panels = items<Chart | MapPanel | Process>(raw.panels, (value) => {
    const panel = object(value);
    const title = text(panel.title);
    if (!title) return undefined;
    switch (panel.kind) {
      case "chart": return chart(title, panel);
      case "map": return mapPanel(title, panel);
      case "process": return process(title, panel);
      default: return undefined;
    }
  });
  if (!panels) return undefined;
  const visual = { version: 1, complete: true, panels } as const;
  return new TextEncoder().encode(JSON.stringify(visual, null, 2)).length <= 48 * 1024 ? visual : undefined;
}

export function writingChartFiles(question: WritingQuestion, sources: string[], files: string[]) {
  const manifest = new Map(question.images.map(({ url, file }) => [url, file]));
  const library = new Map(files.map((file) => [file.toLowerCase(), file]));
  const directory = parent(question.file);
  const imagePaths = new Set<string>();
  let unresolvedImages = false;
  for (const src of [...sources.map((source) => manifest.get(source) ?? source), ...manifest.values()]) {
    // const local = safeRelative(src);
    // const nearQuestion = local && directory ? safeRelative(`${directory}/${local}`) : local;
    // const path = local && (library.get(nearQuestion?.toLowerCase() ?? "") ?? library.get(local.toLowerCase()));
    // 2026-12-10：允许题目引用题库内的相对上级目录，禁止外部图链接与同名猜测。
    const source = src.trim();
    if (!source || /^(?:[\\/]|[\w+.-]+:)/u.test(source)) { unresolvedImages = true; continue; }
    const local = safeRelative(source);
    const nearQuestion = directory ? safeRelative(`${directory}/${source}`) : local;
    const path = library.get(nearQuestion?.toLowerCase() ?? "") ?? library.get(local?.toLowerCase() ?? "");
    if (!path || !/\.(?:png|jpe?g|webp|gif)$/i.test(path)) { unresolvedImages = true; continue; }
    imagePaths.add(path);
  }
  return { imagePaths: [...imagePaths], unresolvedImages };
}
