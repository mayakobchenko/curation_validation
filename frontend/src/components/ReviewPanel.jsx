import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Button, Select, Table, Tag, Typography, message } from 'antd'
import { api } from '../api.js'

const { Paragraph, Text } = Typography
const CLASS_INFO = {
  yellow: { name: 'Yellow data', note: 'Approved for data up to the yellow class. Do not use it for confidential (red) data.' },
  red: { name: 'Red data', note: 'Approved for confidential (red) data.' },
}
const dot = (c) => <span className={`dot dot-${c}`} />
const VERDICT = { ok: ['green', 'consistent'], issue: ['red', 'issue'], unclear: ['default', 'unclear'] }

export default function ReviewPanel({ run, onRun }) {
  const [llm, setLlm] = useState(null)
  const [model, setModel] = useState(null)
  const [busy, setBusy] = useState(false)
  const [startedAt, setStartedAt] = useState(null)
  const [failure, setFailure] = useState(null)
  const [elapsed, setElapsed] = useState(0)
  const timer = useRef(null)
  const alive = useRef(true)
  useEffect(() => {
    api.llmInfo().then((info) => { setLlm(info); setModel(info.default || null) }).catch(() => setLlm({ available: false }))
  }, [])
  const options = (llm?.models || []).filter((m) => m.available)
  const chosen = options.find((m) => m.id === model)

  // The model can take minutes, so the review runs on the server and the page asks how it is going every few seconds.
  const poll = useCallback(async () => {
    try {
      const s = await api.llmReviewStatus(run.id)
      if (!alive.current) return
      if (s.status === 'running') {
        setBusy(true)
        setStartedAt((prev) => prev || (s.started_at ? Date.parse(s.started_at) : Date.now()))
        timer.current = setTimeout(poll, 3000)
        return
      }
      setBusy(false)
      setStartedAt(null)
      if (s.status === 'done') {
        onRun(await api.getRun(run.id))
        message.success('The review is ready.')
      } else if (s.status === 'error') {
        setFailure({ message: s.error || 'The review failed.', kind: s.error_kind, model: s.model })
      }
    } catch (e) {
      if (!alive.current) return
      setBusy(false)
      setStartedAt(null)
      setFailure({ message: e.message })
    }
  }, [run.id, onRun])

  // a review that was started before the page was opened or reloaded is picked up again
  useEffect(() => {
    alive.current = true
    poll()
    return () => { alive.current = false; clearTimeout(timer.current) }
  }, [poll])

  useEffect(() => {
    if (!startedAt) { setElapsed(0); return undefined }
    const t = setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000)
    return () => clearInterval(t)
  }, [startedAt])

  const start = async (modelId = model) => {
    setModel(modelId)
    setBusy(true)
    setFailure(null)
    setStartedAt(Date.now())
    try {
      await api.llmReview(run.id, modelId)
      clearTimeout(timer.current)
      timer.current = setTimeout(poll, 2000)
    } catch (e) {
      setBusy(false)
      setStartedAt(null)
      setFailure({ message: e.message })
    }
  }

  const review = run.llm_review
  const hasText = !!run.descriptor?.text
  return (
    <>
      <Alert type="info" showIcon style={{ marginBottom: 16 }}
        message="The model reads the data descriptor and checks it against the Knowledge Graph metadata and the bucket"
        description={
          <>
            It compares title, abstract, persons, subjects, tissue samples, techniques, licence and the file organisation, and looks for
            template text and typos. What is sent to {chosen?.label || llm?.label || 'the language model service'}: the text of the data descriptor, the metadata of
            the collab space in the KG, and the <b>file names</b> of the bucket (no file contents). The KG is the reference; the metadata draft is not sent, so settle the differences on the <i>Draft vs KG</i> tab first.
            The result is a set of <b>suggestions</b>: your own Yes/No answers are never changed.
          </>
        } />
      {llm && !llm.available && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="No language model is configured for this deployment (LLM_BASE_URL, LLM_API_KEY, LLM_MODEL)." />}
      {!hasText && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="There is no data descriptor text yet: fetch the data descriptor from the Collab drive first (see Sources)." />}
      {options.length > 0 && (
        <div style={{ marginBottom: 16, maxWidth: 520 }}>
          <div className="eyebrow" style={{ marginBottom: 6 }}>Language model</div>
          <Select style={{ width: '100%' }} size="large" value={model} onChange={setModel} disabled={busy}
            options={['yellow', 'red'].map((c) => ({
              label: <span>{dot(c)}{CLASS_INFO[c].name}</span>,
              options: options.filter((m) => m.data_class === c).map((m) => ({
                value: m.id,
                label: <span>{dot(c)}{m.label}<Tag style={{ marginLeft: 8 }} color={m.images ? 'blue' : undefined}>{m.images ? 'images' : 'text only'}</Tag></span>,
              })),
            })).filter((g) => g.options.length)} />
          {chosen && (
            <Paragraph type={chosen.data_class === 'red' ? undefined : 'secondary'} style={{ margin: '8px 0 0', fontSize: 13 }}>
              <b>{CLASS_INFO[chosen.data_class].name}.</b> {CLASS_INFO[chosen.data_class].note}{' '}
              {chosen.images ? 'This model can also read pictures.' : 'This model reads text only.'} The review itself sends text only.
            </Paragraph>
          )}
        </div>
      )}
      <Button type="primary" loading={busy} disabled={!llm?.available || !hasText || !chosen} onClick={() => start()}>
        {review ? 'Run the review again' : `Review with ${chosen?.label || llm?.label || 'the language model'}`}
      </Button>
      {busy && <Text type="secondary" style={{ marginLeft: 12 }}>The model is reading ({Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}). This can take several minutes; you can keep working on other tabs.</Text>}

      {failure && <Alert type="error" showIcon closable onClose={() => setFailure(null)} style={{ marginTop: 16 }}
        message={failure.kind === 'quota' ? 'The quota of this model is used up' : 'The review did not finish'}
        description={(
          <div>
            <div>{failure.message}</div>
            {failure.kind === 'quota' && (() => {
              const failed = options.find((m) => m.id === failure.model)
              const others = options.filter((m) => m.id !== failure.model && m.data_class === failed?.data_class)
              return others.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  <div style={{ marginBottom: 6 }}>Try another model approved for {failed.data_class} data:</div>
                  {others.map((m) => <Button key={m.id} style={{ margin: '0 8px 8px 0' }} onClick={() => start(m.id)}>{m.label}</Button>)}
                </div>
              )
            })()}
          </div>
        )} />}

      {review && (
        <div style={{ marginTop: 24 }}>
          <Paragraph type="secondary">
            {review.data_class && <Tag color={review.data_class === 'red' ? 'red' : 'gold'}>{review.data_class} data model</Tag>}{review.service} ({review.model}), {new Date(review.created_at).toLocaleString()}
          </Paragraph>
          <Paragraph>{review.summary}</Paragraph>
          <Table size="small" pagination={false} rowKey={(r) => `${r.area}|${r.item}`} dataSource={review.findings}
            columns={[
              { title: 'Area', dataIndex: 'area', width: 150 },
              { title: '', dataIndex: 'verdict', width: 110, render: (v) => <Tag color={VERDICT[v][0]}>{VERDICT[v][1]}</Tag> },
              { title: 'Checked', dataIndex: 'item' },
              { title: 'Evidence', dataIndex: 'evidence' },
              { title: 'Suggestion', dataIndex: 'suggestion' },
            ]} />
          <Paragraph type="secondary" style={{ marginTop: 8 }}>
            AI suggestions can be wrong. They are shown next to the items of Table 3 as “AI suggestion”; check the evidence yourself.
          </Paragraph>
        </div>
      )}
    </>
  )
}
