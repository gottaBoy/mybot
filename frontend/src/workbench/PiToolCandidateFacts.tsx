import type { PiToolCandidate } from './pi-tools'
import type { Copy } from './state'
import './pi-tools.css'

export function PiToolCandidateFacts({
  candidate,
  t,
}: {
  candidate: PiToolCandidate
  t: Copy
}) {
  const { config, snapshot } = candidate
  return (
    <div className="wb-pi-tool-facts" data-testid="pi-tool-candidate">
      <dl>
        <dt>{t('任务元数据', 'Task metadata')}</dt>
        <dd>
          <code>{snapshot.task.id}</code> · {snapshot.task.title}
          <p>{snapshot.task.goal}</p>
          <p>{snapshot.task.acceptance}</p>
        </dd>
        <dt>{t('项目元数据', 'Project metadata')}</dt>
        <dd>
          <code>{snapshot.project.id}</code> · {snapshot.project.name}
          <p>{snapshot.project.goal}</p>
          <p>{snapshot.project.notes}</p>
        </dd>
        <dt>{t('模型', 'Model')}</dt>
        <dd>
          <code>{snapshot.model.id}</code> · {snapshot.model.name} ·{' '}
          {snapshot.model.model}
          <p className="wb-wrap">{snapshot.model.endpoint}</p>
        </dd>
        <dt>{t('固定工具集', 'Fixed toolset')}</dt>
        <dd>
          <code>{snapshot.toolset.id}</code> v{snapshot.toolset.version}
          <ul>
            {snapshot.toolset.tools.map((tool) => (
              <li key={tool}>
                <code>{tool}</code>
              </li>
            ))}
          </ul>
        </dd>
        <dt>{t('预算', 'Budgets')}</dt>
        <dd>
          {t('模型调用', 'Model calls')} {config.max_calls} ·{' '}
          {t('工具调用', 'Tool calls')} {config.max_tool_calls}
          <p>
            {t('累计工具结果字节', 'Cumulative tool result bytes')}{' '}
            {config.max_tool_result_bytes}
          </p>
          <p>
            {t('每次输出Token', 'Output tokens per call')}{' '}
            {config.max_output_tokens}
          </p>
          <p>
            {t('每次调用秒数 / 总分钟数', 'Seconds per call / total minutes')}{' '}
            {config.call_timeout_seconds} / {config.minutes}
          </p>
        </dd>
        <dt>{t('文件清单与SHA-256', 'File manifest and SHA-256')}</dt>
        <dd>
          {snapshot.files.length ? (
            <ul>
              {snapshot.files.map((file) => (
                <li key={file.path}>
                  <code>{file.path}</code> · {file.bytes} B<br />
                  <code>{file.sha256}</code>
                </li>
              ))}
            </ul>
          ) : (
            t('无所选文件，仅元数据', 'No selected files; metadata only')
          )}
        </dd>
        {snapshot.task_plan_scope && (
          <>
            <dt>{t('任务准入哈希', 'Task scope hash')}</dt>
            <dd>
              <code>{snapshot.task_plan_scope.scope_hash}</code>
            </dd>
          </>
        )}
        <dt>{t('完整候选哈希', 'Complete candidate hash')}</dt>
        <dd>
          <code>{candidate.candidate_hash}</code>
        </dd>
      </dl>
    </div>
  )
}
