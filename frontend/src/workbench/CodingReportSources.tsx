import type { CodingReport } from "./coding-reports";
import type { Copy } from "./state";

export function CodingReportSources({
  reports,
  t,
  expanded = false,
}: {
  reports?: CodingReport[];
  t: Copy;
  expanded?: boolean;
}) {
  if (!reports?.length) return null;
  return (
    <section
      className="wb-artifact-references"
      aria-label={t(
        "本次采用的方案",
        "Findings adopted for this implementation",
      )}
    >
      <strong>
        {t("本次采用的方案", "Findings adopted for this implementation")} ·{" "}
        {reports.length}
      </strong>
      {reports.map((item) => (
        <details
          className="wb-disclosure"
          key={item.id}
          open={expanded || undefined}
        >
          <summary>
            {item.title} · {item.bytes} bytes
          </summary>
          <p className="wb-wrap">
            <a
              href={`#run/${encodeURIComponent(item.run_id)}?runArtifact=${encodeURIComponent(item.id)}`}
            >
              Run {item.run_id} · {item.id}
            </a>
          </p>
          <p className="wb-wrap">
            {t("采用时报告已接受", "Report accepted at adoption")} ·{" "}
            {item.review.created_at}
          </p>
          <p className="wb-wrap">
            {t("审查记录", "Review record")} · <code>{item.review.id}</code>
          </p>
          <p className="wb-wrap">
            {t("记录摘要", "Record SHA-256")} · <code>{item.sha256}</code>
          </p>
          <p className="wb-wrap">
            {t("正文摘要", "Body SHA-256")} · <code>{item.body_sha256}</code>
          </p>
          <pre>{item.content}</pre>
        </details>
      ))}
    </section>
  );
}
