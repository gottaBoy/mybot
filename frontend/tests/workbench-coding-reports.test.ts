import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  codingReport,
  codingReportRef,
  codingReportPage,
} from "./coding-report-fixture";
import {
  parseCodingReportRefs,
  parseCodingReports,
  parseCodingReportPage,
  verifyCodingReportDigests,
  fetchCodingReports,
} from "../src/workbench/coding-reports";
import {
  parseCodingCandidate,
  parseCodingConfig,
  previewCoding,
} from "../src/workbench/coding";
import { CodingReportSources } from "../src/workbench/CodingReportSources";

const config = {
  model_id: "model-a",
  writable: ["code.py"],
  tests: ["test_code.py"],
  max_rounds: 2,
  test_timeout: 5,
  max_output_tokens: 8192,
};
const candidate = {
  config: { ...config, report_refs: [codingReportRef] },
  candidate_hash: "c".repeat(64),
  snapshot: {
    task_id: "task-a",
    goal: "Implement",
    acceptance: "",
    notes: "",
    profile: "python-unittest",
    files: [
      { path: "code.py", content: "x=0", bytes: 3 },
      { path: "test_code.py", content: "", bytes: 0 },
    ],
    model: {
      id: "model-a",
      name: "Local fixture",
      model: "fixture",
      kind: "chat_completions",
      endpoint: "http://localhost/v1",
    },
    reports: [codingReport],
  },
};
afterEach(() => vi.unstubAllGlobals());
const reply = (value: unknown) =>
  new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json" },
  });

describe("coding report handoff admission", () => {
  it("preserves legacy absence and binds exact source/review/body in a new candidate", async () => {
    expect(parseCodingConfig(config)).not.toHaveProperty("report_refs");
    expect(parseCodingCandidate(candidate, "task-a")).toEqual(candidate);
    await expect(
      verifyCodingReportDigests([codingReport]),
    ).resolves.toBeUndefined();
  });
  it.each([
    null,
    [],
    [codingReportRef, codingReportRef],
    [codingReportRef, codingReportRef, codingReportRef],
    [{ ...codingReportRef, source_hash: "bad" }],
    [{ ...codingReportRef, review_id: null }],
    [{ ...codingReportRef, content: "injected" }],
  ])("rejects invalid selection %#", (value) => {
    expect(() => parseCodingReportRefs(value)).toThrow();
    expect(() =>
      parseCodingConfig({ ...config, report_refs: value }),
    ).toThrow();
  });
  it.each([
    { ...codingReport, task_id: "foreign" },
    { ...codingReport, bytes: 1 },
    {
      ...codingReport,
      review: { ...codingReport.review, decision: "pending" },
    },
    { ...codingReport, review: { ...codingReport.review, id: "other" } },
    { ...codingReport, review: { ...codingReport.review, seq: 0 } },
    { ...codingReport, source: { ...codingReport.source, mode: "coding-v1" } },
    {
      ...codingReport,
      source: { ...codingReport.source, identity_hash: "a".repeat(64) },
    },
    { ...codingReport, kind: "plan_suggestion" },
    { ...codingReport, extra: true },
  ])("rejects foreign/malformed source snapshot %#", (report) => {
    expect(() =>
      parseCodingReports([report], "task-a", [codingReportRef]),
    ).toThrow();
  });
  it("rejects missing and unrequested frozen bodies", () => {
    expect(() =>
      parseCodingCandidate({ ...candidate, config }, "task-a"),
    ).toThrow();
    expect(() =>
      parseCodingCandidate(
        { ...candidate, snapshot: { ...candidate.snapshot, reports: [] } },
        "task-a",
      ),
    ).toThrow();
  });
  it("detects body and record hash corruption at the HTTP boundary before admission", async () => {
    for (const report of [
      {
        ...codingReport,
        content: codingReport.content.replace("Selected", "Injected"),
      },
      { ...codingReport, title: "Tampered title" },
      { ...codingReport, body_sha256: "f".repeat(64) },
    ]) {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          reply({
            ...candidate,
            snapshot: { ...candidate.snapshot, reports: [report] },
          }),
        ),
      );
      await expect(previewCoding("task-a", candidate.config)).rejects.toThrow();
    }
  });
  it("reads only bounded metadata with exact task/page and forwards cancellation", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply(codingReportPage));
    vi.stubGlobal("fetch", fetcher);
    const controller = new AbortController();
    expect(await fetchCodingReports("task-a", 1, controller.signal)).toEqual(
      codingReportPage,
    );
    expect(fetcher.mock.calls[0][0]).toBe(
      "/api/tasks/task-a/coding/reports?page=1",
    );
    expect(fetcher.mock.calls[0][1].signal).toBe(controller.signal);
    expect(fetcher.mock.calls[0][1].method).toBeUndefined();
    expect(() =>
      parseCodingReportPage(codingReportPage, "foreign", 1),
    ).toThrow();
    expect(() =>
      parseCodingReportPage(codingReportPage, "task-a", 2),
    ).toThrow();
  });
  it.each([
    { ...codingReportPage, total: 2 },
    { ...codingReportPage, has_more: true },
    {
      ...codingReportPage,
      items: [{ ...codingReportPage.items[0], reference: null }],
    },
    {
      ...codingReportPage,
      items: [{ ...codingReportPage.items[0], reason: "source_unavailable" }],
    },
    {
      ...codingReportPage,
      items: [{ ...codingReportPage.items[0], decision: "pending" }],
    },
  ])("rejects malformed/error-shaped pages %#", (value) => {
    expect(() => parseCodingReportPage(value, "task-a", 1)).toThrow();
  });
  it("shows frozen review provenance and escapes untrusted report text without executing it", () => {
    const html = renderToStaticMarkup(
      createElement(CodingReportSources, {
        reports: [codingReport],
        t: (_zh: string, en: string) => en,
        expanded: true,
      }),
    );
    expect(html).toContain("Findings adopted for this implementation");
    expect(html).toContain("Report accepted at adoption");
    expect(html).toContain("Record SHA-256");
    expect(html).toContain("Body SHA-256");
    expect(html).toContain("#run/research-a?runArtifact=report-a");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain('open=""');
  });
});
