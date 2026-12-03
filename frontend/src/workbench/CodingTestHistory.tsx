import { FileSearch } from 'lucide-react'
import { AppBadge, AppButton } from '../components/ui'
import { AppDataTable } from '../components/ui/DataTable'
import {
  codingTestAttemptLabel,
  codingTestStateLabel,
  type CodingTestHistory as History,
} from './coding-test-history'
import type { Copy } from './state'

export function CodingTestHistory({
  history,
  invalid,
  onArtifact,
  t,
}: {
  history?: History
  invalid: boolean
  onArtifact: (id: string) => void
  t: Copy
}) {
  const unknown = t('未知', 'Unknown')
  return (
    <section
      className="wb-coding-history"
      aria-label={t('实际测试过程', 'Actual test history')}
      data-testid="coding-test-history"
    >
      <h3>{t('实际测试过程', 'Actual test history')}</h3>
      {invalid ? (
        <p role="alert" className="wb-error">
          {t(
            '测试来源或轮次无法验证，请重新读取运行记录。',
            'Test sources or attempts could not be verified. Refresh the Run record.',
          )}
        </p>
      ) : !history?.rows.length ? (
        <p className="wb-muted">
          {t('尚无实际测试记录', 'No test attempts recorded')}
        </p>
      ) : (
        <div className="wb-table-scroll">
          <AppDataTable
            rows={history.rows}
            label={t('逐轮测试结果', 'Test attempt results')}
            empty={null}
            columns={[
              {
                key: 'round',
                title: t('轮次', 'Attempt'),
                minWidth: 180,
                render: (row) =>
                  codingTestAttemptLabel(row.round, history.baseline, t),
              },
              {
                key: 'state',
                title: t('结果', 'Result'),
                minWidth: 150,
                render: (row) => (
                  <AppBadge
                    tone={
                      row.state === 'passed'
                        ? 'success'
                        : row.state === 'failed' ||
                            row.state === 'timed_out' ||
                            row.state === 'output_limit'
                          ? 'error'
                          : 'neutral'
                    }
                  >
                    {codingTestStateLabel(row.state, t)}
                  </AppBadge>
                ),
              },
              {
                key: 'count',
                title: t('测试数', 'Tests'),
                width: 72,
                render: (row) => row.result?.receipt?.tests_run ?? unknown,
              },
              {
                key: 'failures',
                title: t('失败', 'Failures'),
                width: 80,
                render: (row) => row.result?.receipt?.failures ?? unknown,
              },
              {
                key: 'errors',
                title: t('错误', 'Errors'),
                width: 72,
                render: (row) => row.result?.receipt?.errors ?? unknown,
              },
              {
                key: 'skipped',
                title: t('跳过', 'Skipped'),
                width: 80,
                render: (row) => row.result?.receipt?.skipped ?? unknown,
              },
              {
                key: 'duration',
                title: t('耗时', 'Duration'),
                width: 100,
                render: (row) =>
                  row.result ? `${row.result.duration_ms} ms` : unknown,
              },
              {
                key: 'exit',
                title: t('退出码', 'Exit code'),
                width: 104,
                render: (row) => row.result?.exit_code ?? unknown,
              },
              {
                key: 'evidence',
                title: t('证据', 'Evidence'),
                width: 104,
                render: (row) =>
                  row.artifactId ? (
                    <AppButton
                      label={t(
                        `查看测试证据：${codingTestAttemptLabel(row.round, history.baseline, t)}`,
                        `View test evidence: ${codingTestAttemptLabel(row.round, history.baseline, t)}`,
                      )}
                      icon={<FileSearch size={16} />}
                      iconOnly
                      tone="ghost"
                      onClick={() => onArtifact(row.artifactId!)}
                    />
                  ) : (
                    <span>{t('暂无', 'Unavailable')}</span>
                  ),
              },
            ]}
          />
        </div>
      )}
    </section>
  )
}
