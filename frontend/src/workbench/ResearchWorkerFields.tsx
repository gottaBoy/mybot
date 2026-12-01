import {
  AppCheckbox,
  AppInput,
  AppNumber,
  AppSelect,
  AppTextArea,
} from '../components/ui'
import type { Model, Task } from './api'
import type { Copy } from './state'
import type { WorkerDispatchWorkerConfig } from './worker-dispatch'

export function ResearchWorkerFields({
  worker,
  index,
  models,
  task,
  disabled,
  t,
  onChange,
}: {
  worker: WorkerDispatchWorkerConfig
  index: number
  models: Model[]
  task: Task
  disabled: boolean
  t: Copy
  onChange: (next: Partial<WorkerDispatchWorkerConfig>) => void
}) {
  return (
    <fieldset disabled={disabled}>
      <legend>Worker {index + 1}</legend>
      <AppInput
        label={t('键', 'Key')}
        value={worker.key}
        maxLength={32}
        onChange={(key) => onChange({ key })}
      />
      <AppInput
        label={t('标题', 'Title')}
        value={worker.title}
        maxLength={100}
        onChange={(title) => onChange({ title })}
      />
      <AppTextArea
        label={t('目标', 'Objective')}
        value={worker.objective}
        maxLength={4000}
        onChange={(objective) => onChange({ objective })}
      />
      <AppSelect
        label={t('模型', 'Model')}
        value={worker.model_id}
        options={[
          { value: '', label: t('请选择模型', 'Select a model') },
          ...models
            .filter((model) =>
              ['chat_completions', 'codex_cli', 'pi_sdk'].includes(model.kind),
            )
            .map((model) => ({
              value: model.id,
              label: `${model.name} · ${model.model}`,
            })),
        ]}
        onChange={(model_id) => onChange({ model_id })}
      />
      <fieldset>
        <legend>{t('明确选择文件', 'Selected files')}</legend>
        {task.files.map((file) => (
          <AppCheckbox
            key={file}
            label={file}
            value={worker.files.includes(file)}
            onChange={(checked) =>
              onChange({
                files: checked
                  ? [...worker.files, file]
                  : worker.files.filter((path) => path !== file),
              })
            }
          />
        ))}
        {!task.files.length && (
          <p className="wb-muted">{t('无任务文件', 'No Task files')}</p>
        )}
      </fieldset>
    </fieldset>
  )
}

export function ResearchBudgetFields({
  budget,
  t,
  onChange,
}: {
  budget: {
    max_output_tokens: number
    call_timeout_seconds: number
    minutes: number
  }
  t: Copy
  onChange: (next: Partial<typeof budget>) => void
}) {
  return (
    <div className="wb-form-grid">
      <AppNumber
        label={t('输出 Token 上限', 'Output token limit')}
        value={budget.max_output_tokens}
        min={256}
        max={8192}
        onChange={(max_output_tokens) => onChange({ max_output_tokens })}
      />
      <AppNumber
        label={t('单次调用时限（秒）', 'Call timeout (seconds)')}
        value={budget.call_timeout_seconds}
        min={10}
        max={180}
        onChange={(call_timeout_seconds) => onChange({ call_timeout_seconds })}
      />
      <AppNumber
        label={t('本轮时限（分钟）', 'This Run timeout (minutes)')}
        value={budget.minutes}
        min={1}
        max={10}
        onChange={(minutes) => onChange({ minutes })}
      />
    </div>
  )
}
