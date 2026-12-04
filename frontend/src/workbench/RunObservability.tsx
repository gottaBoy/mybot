import { useRef, useState } from 'react'
import { Cpu, Filter, Search, Users, Workflow, X } from 'lucide-react'
import { AppBadge, AppButton, AppSegments } from '../components/ui'
import { AppDataTable } from '../components/ui/DataTable'
import type { RunDetail } from './api'
import { statusText, statusTone, type Copy } from './state'
import {
  observedCallIsCurrent,
  runObservation,
  selectedObservedCalls,
  type Metric,
  type ObservationDimension,
  type ObservationSelection,
  type RunObservation,
} from './run-observability'
import './run-observability.css'

function MetricValue({ metric, duration = false, t }: { metric: Metric; duration?: boolean; t: Copy }) {
  return (
    <span className="wb-observation-metric">
      <span>{metric.value === null
        ? t('未知', 'Unknown')
        : duration ? `${metric.value.toLocaleString()} ms` : metric.value.toLocaleString()}</span>
      <small>{t(`已记录 ${metric.reported}/${metric.total}`, `Reported ${metric.reported}/${metric.total}`)}</small>
    </span>
  )
}

export function RunObservability({ detail, onCall, t }: {
  detail: RunDetail
  onCall: (id: string) => void
  t: Copy
}) {
  const [dimension, setDimension] = useState<ObservationDimension>('agents')
  const [selection, setSelection] = useState<ObservationSelection | null>(null)
  let facts: RunObservation | null = null
  try { facts = runObservation(detail) } catch { /* Show an explicit unavailable state below. */ }
  const current = useRef(facts)
  current.current = facts
  if (!facts) return (
    <section aria-label={t('用量与调用', 'Usage and calls')} data-testid="run-observability">
      <p role="alert" className="wb-error">
        {t('调用身份或指标无法核验，请重新同步运行记录。', 'Call identities or metrics could not be verified. Resync the Run record.')}
      </p>
    </section>
  )
  const source = facts
  const rows = selectedObservedCalls(source, selection)
  const selected = selection && selection.runId === source.runId
    ? source.groups[selection.dimension].find((group) => group.id === selection.groupId)
    : undefined
  return (
    <section className="wb-observation" aria-label={t('用量与调用', 'Usage and calls')} data-testid="run-observability">
      <div className="wb-usage-strip">
        <div>
          <small>{t('已返回 Token', 'Reported tokens')}</small>
          <strong>{source.totals.tokens.value?.toLocaleString() ?? t('未知', 'Unknown')}</strong>
          <span>{source.totals.incomplete} {t('次用量不完整', 'calls with incomplete usage')}</span>
        </div>
        <div>
          <small>{t('调用耗时合计', 'Recorded Call time sum')}</small>
          <MetricValue metric={source.totals.duration} duration t={t} />
        </div>
        <div>
          <small>{t('缓存读／写（已包含在输入）', 'Cache read / write (included in input)')}</small>
          <span className="wb-observation-cache">
            <MetricValue metric={source.totals.cacheRead} t={t} />
            <span>/</span>
            <MetricValue metric={source.totals.cacheWrite} t={t} />
          </span>
        </div>
        <div>
          <small>{t('金额', 'Cost')}</small>
          <strong>{t('未知', 'Unknown')}</strong>
          <span>{t('未配置价格快照', 'No pricing snapshot')}</span>
        </div>
      </div>
      <div className="wb-observation-toolbar">
        <h3>{t('本次运行汇总', 'This Run')}</h3>
        <AppSegments
          label={t('汇总维度', 'Group usage by')}
          value={dimension}
          onChange={(value) => {
            if (value === 'agents' || value === 'models' || value === 'harness') setDimension(value)
          }}
          options={[
            { value: 'agents', label: 'Agent', icon: <Users size={16} /> },
            { value: 'models', label: t('模型', 'Model'), icon: <Cpu size={16} /> },
            { value: 'harness', label: 'Harness', icon: <Workflow size={16} /> },
          ]}
        />
      </div>
      <div className="wb-table-scroll">
        <AppDataTable
          rows={source.groups[dimension]}
          label={t('运行用量分组', 'Run usage groups')}
          empty={<p>{t('尚无分组记录', 'No groups recorded')}</p>}
          columns={[
            { key: 'name', title: t('来源', 'Source'), minWidth: 200, render: (row) => (
              <span className="wb-observation-source">
                <span>{row.label}</span>
                <small>{row.reference ?? t('未记录模型 ID', 'Model ID not recorded')}</small>
              </span>
            ) },
            { key: 'calls', title: t('调用数', 'Calls'), width: 90, render: (row) => row.calls },
            { key: 'input', title: t('输入', 'Input'), width: 115, render: (row) => <MetricValue metric={row.input} t={t} /> },
            { key: 'output', title: t('输出', 'Output'), width: 115, render: (row) => <MetricValue metric={row.output} t={t} /> },
            { key: 'duration', title: t('调用耗时合计', 'Call time sum'), width: 145, render: (row) => <MetricValue metric={row.duration} duration t={t} /> },
            { key: 'uncertain', title: t('结果不确定', 'Uncertain'), width: 130, render: (row) => row.uncertain },
            { key: 'inspect', title: t('查看', 'Inspect'), width: 76, render: (row) => (
              <AppButton
                label={t(`查看调用：${row.label}`, `Inspect calls: ${row.label}`)}
                icon={<Filter size={16} />} iconOnly tone="ghost"
                onClick={() => {
                  const latest = current.current
                  if (latest?.runId === source.runId &&
                      latest.groups[dimension].some((group) => group.id === row.id))
                    setSelection({ runId: source.runId, dimension, groupId: row.id })
                }}
              />
            ) },
          ]}
        />
      </div>
      <div className="wb-observation-toolbar">
        <h3>{rows === null
          ? t('所选来源不可用', 'Selected source unavailable')
          : selected?.label ?? t('全部调用', 'All calls')} · {rows?.length ?? t('未知', 'Unknown')}</h3>
        {selection && <AppButton
          label={t('清除调用筛选', 'Clear call filter')} icon={<X size={16} />} iconOnly tone="ghost"
          onClick={() => setSelection(null)}
        />}
      </div>
      {rows === null ? (
        <p className="wb-error" role="status">{t('所选来源已不可用。', 'The selected source is no longer available.')}</p>
      ) : (
        <div className="wb-table-scroll" data-testid="observed-calls">
          <AppDataTable
            rows={rows}
            label={t('模型调用', 'Model calls')}
            empty={<p>{t('尚无模型调用', 'No model calls')}</p>}
            columns={[
              { key: 'id', title: t('调用', 'Call'), width: 144, render: (row) => (
                <AppButton
                  label={t(`查看调用 ${row.id}`, `Inspect call ${row.id}`)}
                  icon={<Search size={15} />} tone="ghost" size="sm"
                  onClick={() => {
                    if (observedCallIsCurrent(current.current, source, row)) onCall(row.id)
                  }}
                >{row.id.slice(0, 7)}</AppButton>
              ) },
              { key: 'agent', title: 'Agent', minWidth: 150, render: (row) =>
                <span className="wb-observation-source">{source.groups.agents.find((agent) => agent.id === row.agentId)!.label}</span> },
              { key: 'model', title: t('模型', 'Model'), minWidth: 180, render: (row) =>
                <code className="wb-observation-source">{row.model}</code> },
              { key: 'status', title: t('状态', 'Status'), width: 115, render: (row) =>
                <AppBadge tone={statusTone(row.status)}>{statusText(row.status, t)}</AppBadge> },
              { key: 'duration', title: t('耗时', 'Duration'), width: 110, render: (row) =>
                row.duration === null ? t('未知', 'Unknown') : `${row.duration.toLocaleString()} ms` },
              { key: 'input', title: t('输入', 'Input'), width: 90, render: (row) => row.input ?? t('未知', 'Unknown') },
              { key: 'output', title: t('输出', 'Output'), width: 90, render: (row) => row.output ?? t('未知', 'Unknown') },
              { key: 'attempt', title: t('尝试', 'Attempt'), width: 96, render: (row) => row.attempt },
            ]}
          />
        </div>
      )}
    </section>
  )
}
