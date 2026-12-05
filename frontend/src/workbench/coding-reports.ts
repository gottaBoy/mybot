import { api } from "./api";
import { parseArtifactSources, type ArtifactSource } from "./task-artifacts";
import { isTaskReadIdentifier, maxTaskQueryPage } from "./task-query";

export type CodingReportRef = {
  id: string;
  sha256: string;
  review_id: string;
  source_hash: string;
};
export type CodingReport = ArtifactSource & {
  kind: "report";
  body_sha256: string;
  review: { id: string; seq: number; decision: "accepted"; created_at: string };
  source: { request_id: string; mode: string; identity_hash: string };
};
export type CodingReportOption = {
  id: string;
  run_id: string;
  task_id: string;
  title: string;
  created_at: string;
  bytes: number;
  decision: "pending" | "accepted" | "changes_requested";
  reference: CodingReportRef | null;
  reason:
    "body_unavailable" | "report_unaccepted" | "source_unavailable" | null;
};
export type CodingReportPage = {
  schema_version: 1;
  unit: "coding_reports";
  task_id: string;
  items: CodingReportOption[];
  total: number;
  requested_page: number;
  page: number;
  page_size: 20;
  total_pages: number;
  has_more: boolean;
  order: "artifacts-created-v1";
};
const fail = (): never => {
  throw new Error("coding_reports_response_invalid");
};
const object = (v: unknown, keys: string[]): v is Record<string, unknown> =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((key) => Object.hasOwn(v, key));
const hash = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const count = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const time = (v: unknown): v is string =>
  typeof v === "string" && v.includes("T") && Number.isFinite(Date.parse(v));
const modes = [
  "local-superagent",
  "pi-tools-v1",
  "bounded-workers-v1",
  "question-worker-v1",
  "question-workers-v1",
];

export function parseCodingReportRefs(value: unknown): CodingReportRef[] {
  if (!Array.isArray(value) || !value.length || value.length > 2) return fail();
  const result = value.map((item) => {
    if (
      !object(item, ["id", "sha256", "review_id", "source_hash"]) ||
      !isTaskReadIdentifier(item.id) ||
      !isTaskReadIdentifier(item.review_id) ||
      !hash(item.sha256) ||
      !hash(item.source_hash)
    )
      return fail();
    return {
      id: item.id,
      sha256: item.sha256,
      review_id: item.review_id,
      source_hash: item.source_hash,
    };
  });
  if (new Set(result.map((item) => item.id)).size !== result.length)
    return fail();
  return result;
}

export function parseCodingReports(
  value: unknown,
  taskId: string,
  refs: CodingReportRef[],
): CodingReport[] {
  if (!Array.isArray(value) || value.length !== refs.length) return fail();
  return value.map((item, index) => {
    if (
      !object(item, [
        "id",
        "run_id",
        "task_id",
        "title",
        "kind",
        "created_at",
        "bytes",
        "sha256",
        "content",
        "body_sha256",
        "review",
        "source",
      ])
    )
      return fail();
    const { body_sha256, review, source, ...record } = item;
    const artifact = parseArtifactSources([record], taskId)[0];
    if (
      artifact.kind !== "report" ||
      artifact.content.includes("\0") ||
      !hash(body_sha256) ||
      artifact.id !== refs[index].id ||
      artifact.sha256 !== refs[index].sha256 ||
      !object(review, ["id", "seq", "decision", "created_at"]) ||
      review.id !== refs[index].review_id ||
      !count(review.seq) ||
      !review.seq ||
      review.decision !== "accepted" ||
      !time(review.created_at) ||
      !object(source, ["request_id", "mode", "identity_hash"]) ||
      !isTaskReadIdentifier(source.request_id) ||
      !modes.includes(source.mode as string) ||
      source.identity_hash !== refs[index].source_hash
    )
      return fail();
    return {
      ...artifact,
      kind: "report",
      body_sha256,
      review,
      source,
    } as CodingReport;
  });
}

export async function verifyCodingReportDigests(reports?: CodingReport[]) {
  const digest = async (text: string) =>
    Array.from(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
      ),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
  for (const report of reports ?? []) {
    const record = Object.fromEntries(
      [
        "bytes",
        "content",
        "created_at",
        "id",
        "kind",
        "run_id",
        "task_id",
        "title",
      ].map((key) => [key, report[key as keyof CodingReport]]),
    );
    if (
      (await digest(report.content)) !== report.body_sha256 ||
      (await digest(JSON.stringify(record))) !== report.sha256
    )
      fail();
  }
}

export function parseCodingReportPage(
  value: unknown,
  taskId: string,
  requested: number,
): CodingReportPage {
  if (
    !object(value, [
      "schema_version",
      "unit",
      "task_id",
      "items",
      "total",
      "requested_page",
      "page",
      "page_size",
      "total_pages",
      "has_more",
      "order",
    ]) ||
    value.schema_version !== 1 ||
    value.unit !== "coding_reports" ||
    value.task_id !== taskId ||
    value.requested_page !== requested ||
    value.page_size !== 20 ||
    value.order !== "artifacts-created-v1" ||
    !count(value.total) ||
    !Array.isArray(value.items)
  )
    return fail();
  const pages = Math.max(1, Math.ceil(value.total / 20)),
    page = Math.min(requested, pages);
  if (
    value.page !== page ||
    value.total_pages !== pages ||
    value.has_more !== page < pages ||
    value.items.length !==
      Math.min(20, Math.max(0, value.total - (page - 1) * 20))
  )
    return fail();
  for (const item of value.items) {
    if (
      !object(item, [
        "id",
        "run_id",
        "task_id",
        "title",
        "created_at",
        "bytes",
        "decision",
        "reference",
        "reason",
      ]) ||
      !isTaskReadIdentifier(item.id) ||
      !isTaskReadIdentifier(item.run_id) ||
      item.task_id !== taskId ||
      typeof item.title !== "string" ||
      !time(item.created_at) ||
      !count(item.bytes) ||
      !["pending", "accepted", "changes_requested"].includes(
        item.decision as string,
      )
    )
      return fail();
    if (item.reference !== null) {
      if (
        item.reason !== null ||
        item.decision !== "accepted" ||
        item.bytes < 1 ||
        item.bytes > 32768 ||
        parseCodingReportRefs([item.reference])[0].id !== item.id
      )
        return fail();
    } else if (
      !["body_unavailable", "report_unaccepted", "source_unavailable"].includes(
        item.reason as string,
      )
    )
      return fail();
  }
  if (new Set(value.items.map((item) => item.id)).size !== value.items.length)
    return fail();
  return value as unknown as CodingReportPage;
}

export async function fetchCodingReports(
  taskId: string,
  page: number,
  signal: AbortSignal,
) {
  if (
    !isTaskReadIdentifier(taskId) ||
    !count(page) ||
    page < 1 ||
    page > maxTaskQueryPage
  )
    return fail();
  const value = await api<unknown>(
    `/tasks/${encodeURIComponent(taskId)}/coding/reports?page=${page}`,
    { signal },
  );
  signal.throwIfAborted();
  return parseCodingReportPage(value, taskId, page);
}
