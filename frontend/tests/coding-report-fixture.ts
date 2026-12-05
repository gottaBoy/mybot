import { createHash } from "node:crypto";
import type { CodingReport } from "../src/workbench/coding-reports";

const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");
const content = "Selected findings 中文 <script>untrusted()</script>";
const record = {
  bytes: new TextEncoder().encode(content).length,
  content,
  created_at: "2026-12-05T00:00:00Z",
  id: "report-a",
  kind: "report" as const,
  run_id: "research-a",
  task_id: "task-a",
  title: "Accepted research",
};
export const codingReport: CodingReport = {
  ...record,
  sha256: digest(JSON.stringify(record)),
  body_sha256: digest(content),
  review: {
    id: "review-a",
    seq: 3,
    decision: "accepted",
    created_at: "2026-12-05T00:01:00Z",
  },
  source: {
    request_id: "research-request-a",
    mode: "local-superagent",
    identity_hash: "b".repeat(64),
  },
};
export const codingReportRef = {
  id: codingReport.id,
  sha256: codingReport.sha256,
  review_id: codingReport.review.id,
  source_hash: codingReport.source.identity_hash,
};
export const codingReportPage = {
  schema_version: 1,
  unit: "coding_reports",
  task_id: "task-a",
  items: [
    {
      id: codingReport.id,
      run_id: codingReport.run_id,
      task_id: codingReport.task_id,
      title: codingReport.title,
      created_at: codingReport.created_at,
      bytes: codingReport.bytes,
      decision: "accepted",
      reference: codingReportRef,
      reason: null,
    },
  ],
  total: 1,
  requested_page: 1,
  page: 1,
  page_size: 20,
  total_pages: 1,
  has_more: false,
  order: "artifacts-created-v1",
};
