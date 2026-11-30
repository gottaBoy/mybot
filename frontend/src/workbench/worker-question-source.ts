import { api, type RunDetail } from './api'
import { questionRunFacts } from './QuestionRunFacts'
import { recordedRunExecution } from './run-execution'
import {
  assertQuestionSource,
  fetchQuestionJob,
  fetchWorkerQuestion,
  invalidQuestion,
  sameQuestionValue,
} from './worker-questions'

// The pending list is only an index. Controls use independently read source facts.
export async function fetchWorkerQuestionFacts(
  taskId: string,
  questionId: string,
  signal?: AbortSignal,
) {
  const question = await fetchWorkerQuestion(taskId, questionId, signal)
  signal?.throwIfAborted()
  const source = await fetchQuestionJob(
    taskId,
    question.source_request_id,
    signal,
  )
  signal?.throwIfAborted()
  assertQuestionSource(question, source)
  const detail = await api<RunDetail>(
    `/runs/${encodeURIComponent(question.source_run_id)}`,
    { signal },
  )
  signal?.throwIfAborted()
  recordedRunExecution(detail, true)
  const facts = questionRunFacts(detail)
  if (
    !facts ||
    facts.projection.request_id !== source.request_id ||
    !sameQuestionValue(facts.candidate, source.candidate) ||
    !facts.projection.question ||
    !sameQuestionValue(facts.projection.question, question)
  )
    invalidQuestion()
  return { question, source, facts }
}
