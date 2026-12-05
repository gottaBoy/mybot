import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw, X } from "lucide-react";
import { AppButton, AppCheckbox, AppLoading } from "../components/ui";
import {
  fetchCodingReports,
  type CodingReportPage,
  type CodingReportRef,
} from "./coding-reports";
import type { Copy } from "./state";

export function CodingReportPicker({
  taskId,
  selected,
  disabled,
  t,
  onChange,
}: {
  taskId: string;
  selected?: CodingReportRef[];
  disabled: boolean;
  t: Copy;
  onChange: (refs: CodingReportRef[] | undefined) => void;
}) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<CodingReportPage>();
  const [loadedKey, setLoadedKey] = useState("");
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const readKey = JSON.stringify([taskId, page, revision]);
  const presented = loadedKey === readKey ? result : undefined;
  const current = useRef({
    disabled,
    selected,
    result: presented,
    loading,
    error,
  });
  current.current = { disabled, selected, result: presented, loading, error };
  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    const timer = setTimeout(() => controller.abort(), 15000);
    setResult(undefined);
    setError(false);
    setLoading(true);
    void fetchCodingReports(taskId, page, controller.signal)
      .then((value) => {
        if (!disposed && !controller.signal.aborted) {
          setResult(value);
          setLoadedKey(readKey);
        }
      })
      .catch(() => {
        if (!disposed) setError(true);
      })
      .finally(() => {
        clearTimeout(timer);
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [taskId, page, revision]);
  const change = (expected: CodingReportRef | null, checked: boolean) => {
    const state = current.current;
    if (state.disabled || state.loading || state.error || !expected) return;
    const id = expected.id;
    const option = state.result?.items.find((item) => item.id === id);
    const refs = state.selected ?? [];
    if (
      !option?.reference ||
      JSON.stringify(option.reference) !== JSON.stringify(expected)
    )
      return;
    if (checked && refs.length >= 2 && !refs.some((ref) => ref.id === id))
      return;
    const next = checked
      ? [...refs.filter((ref) => ref.id !== id), option.reference]
      : refs.filter((ref) => ref.id !== id);
    onChange(next.length ? next : undefined);
  };
  return (
    <section
      className="wb-artifact-references"
      aria-label={t("采用研究方案", "Adopt research findings")}
    >
      <div className="wb-artifact-reference-tools">
        <strong>
          {t("采用研究方案", "Adopt research findings")} ·{" "}
          {selected?.length ?? 0}/2
        </strong>
        <AppButton
          label={t("刷新方案", "Refresh findings")}
          icon={<RefreshCw size={15} />}
          iconOnly
          disabled={disabled || loading}
          onClick={() => setRevision((v) => v + 1)}
        />
      </div>
      {loading ? (
        <AppLoading label={t("正在核对方案来源", "Checking findings")} />
      ) : error ? (
        <p role="alert" className="wb-error">
          {t(
            "方案读取失败，请刷新。",
            "Findings could not be read. Refresh to retry.",
          )}
        </p>
      ) : (
        presented && (
          <>
            {presented.items.map((item) => (
              <div className="wb-artifact-reference-option" key={item.id}>
                <AppCheckbox
                  label={item.title}
                  value={Boolean(selected?.some((ref) => ref.id === item.id))}
                  isDisabled={
                    disabled ||
                    !item.reference ||
                    ((selected?.length ?? 0) >= 2 &&
                      !selected?.some((ref) => ref.id === item.id))
                  }
                  onChange={(checked) => change(item.reference, checked)}
                />
                <small>
                  Run <code>{item.run_id}</code> · {item.bytes} bytes ·{" "}
                  {item.reason === "report_unaccepted"
                    ? t("报告尚未接受", "Report not accepted")
                    : item.reason === "body_unavailable"
                      ? t("正文为空或超过32 KiB", "Empty or exceeds 32 KiB")
                      : item.reason === "source_unavailable"
                        ? t("来源不可采用", "Source not eligible")
                        : t("报告已接受", "Report accepted")}
                </small>
              </div>
            ))}
            {!presented.total && (
              <p>
                {t(
                  "尚无已结束研究的报告。",
                  "No reports from completed research yet.",
                )}
              </p>
            )}
            <div className="wb-artifact-reference-tools">
              <span>
                {presented.page}/{presented.total_pages} · {presented.total}
              </span>
              <div>
                <AppButton
                  label={t("上一页方案", "Previous findings")}
                  icon={<ChevronLeft size={15} />}
                  iconOnly
                  disabled={disabled || presented.page <= 1}
                  onClick={() => setPage(presented.page - 1)}
                />
                <AppButton
                  label={t("下一页方案", "Next findings")}
                  icon={<ChevronRight size={15} />}
                  iconOnly
                  disabled={disabled || !presented.has_more}
                  onClick={() => setPage(presented.page + 1)}
                />
              </div>
            </div>
          </>
        )
      )}
      {selected?.map((ref) => (
        <div className="wb-artifact-reference-tools" key={ref.id}>
          <code className="wb-wrap">{ref.id}</code>
          <AppButton
            label={t("移除所选方案", "Remove selected finding")}
            icon={<X size={15} />}
            iconOnly
            disabled={disabled}
            onClick={() => {
              if (current.current.disabled) return;
              const next = current.current.selected?.filter(
                (value) => value.id !== ref.id,
              );
              onChange(next?.length ? next : undefined);
            }}
          />
        </div>
      ))}
    </section>
  );
}
