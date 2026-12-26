import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Input, InputNumber, Popconfirm, Progress, Select, Table, Tag, Upload, message } from 'antd'
import { CloudUploadOutlined, RobotOutlined } from '@ant-design/icons'
import { api } from '../api.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const toBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1] || '')
  r.onerror = () => reject(new Error('The file could not be read.'))
  r.readAsDataURL(file)
})

export default function SubjectsImport() {
  const [dsv, setDsv] = useState('')
  const [file, setFile] = useState(null)
  const [llmInfo, setLlmInfo] = useState(null)
  const [model, setModel] = useState(undefined)
  const [terms, setTerms] = useState({})
  const [busy, setBusy] = useState('')            // '' | 'reading' | 'planning' | 'writing'
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const [records, setRecords] = useState(null)
  const [read, setRead] = useState(null)          // what the reading said: skipped rows, problems, model, sheet
  const [plan, setPlan] = useState(null)
  const [done, setDone] = useState(null)
  const timer = useRef(null)

  useEffect(() => {
    api.llmInfo().then((i) => { setLlmInfo(i); setModel(i.default || undefined) }).catch(() => setLlmInfo({ available: false, models: [] }))
    return () => clearTimeout(timer.current)
  }, [])

  const dsvOk = UUID.test(dsv.trim())
  const fail = (e) => setError({ text: e.message, at: new Date().toLocaleTimeString() })

  const start = async () => {
    setError(null); setRecords(null); setPlan(null); setDone(null); setRead(null); setBusy('reading'); setProgress({ done: 0, total: 1 })
    try {
      const [t, job] = await Promise.all([api.importTerms(), toBase64(file).then((content_base64) => api.importExtract({ filename: file.name, content_base64, model: model || null }))])
      setTerms(t)
      const poll = async (id) => {
        try {
          const st = await api.importStatus(id)
          if (st.status === 'running') { setProgress(st.progress); timer.current = setTimeout(() => poll(id), 1500); return }
          setBusy('')
          if (st.status === 'error') { fail(new Error(st.error)); return }
          setRead({ ...st.result, sheet: st.sheet, sheets: st.sheets })
          setRecords(st.result.records)
        } catch (e) { setBusy(''); fail(e) }
      }
      poll(job.job)
    } catch (e) { setBusy(''); fail(e) }
  }

  const edit = (row, patch) => { setPlan(null); setRecords((rs) => rs.map((r) => (r.row === row ? { ...r, ...patch } : r))) }

  const check = async () => {
    setError(null); setBusy('planning')
    try {
      const p = await api.importPlan({ dataset_version_uuid: dsv.trim(), records })
      setRecords(p.records); setPlan(p)
    } catch (e) { fail(e) } finally { setBusy('') }
  }

  const write = async () => {
    setError(null); setBusy('writing')
    try {
      const r = await api.importApply({ dataset_version_uuid: dsv.trim(), records, plan_hash: plan.plan_hash })
      setDone(r); setPlan(null); message.success(`${r.subjects_written} subjects written to the dataset version.`)
    } catch (e) { fail(e) } finally { setBusy('') }
  }

  const sel = (field, kind, multiple) => (_, r) => (
    <Select size="small" mode={multiple ? 'multiple' : undefined} allowClear showSearch style={{ minWidth: multiple ? 150 : 120 }} value={multiple ? r[field] : (r[field] || undefined)}
      onChange={(v) => edit(r.row, { [field]: multiple ? v : (v || '') })} options={(terms[kind] || []).map((n) => ({ value: n, label: n }))} />
  )
  const txt = (field, width = 90) => (_, r) => <Input size="small" style={{ width }} value={r[field] || ''} onChange={(e) => edit(r.row, { [field]: e.target.value })} />

  const columns = [
    { title: 'Use', width: 50, fixed: 'left', render: (_, r) => <Checkbox checked={r.include} onChange={(e) => edit(r.row, { include: e.target.checked })} /> },
    { title: 'Row', dataIndex: 'row', width: 50, fixed: 'left' },
    { title: 'Subject ID', width: 120, fixed: 'left', render: txt('subject_id', 108) },
    { title: 'Time point', width: 80, render: (_, r) => <InputNumber size="small" min={1} style={{ width: 62 }} value={r.timepoint} onChange={(v) => edit(r.row, { timepoint: v })} /> },
    { title: 'Sex', width: 110, render: sel('sex', 'sex') },
    { title: 'Species', width: 140, render: sel('species', 'species') },
    { title: 'Strain', width: 130, render: sel('strain', 'strain') },
    { title: 'Handedness', width: 140, render: sel('handedness', 'handedness') },
    { title: 'Age', width: 80, render: txt('age', 66) },
    { title: 'Age unit', width: 100, render: sel('age_unit', 'age_unit') },
    { title: 'Age category', width: 120, render: sel('age_category', 'age_category') },
    { title: 'Weight', width: 80, render: txt('weight', 66) },
    { title: 'Weight unit', width: 110, render: sel('weight_unit', 'weight_unit') },
    { title: 'Pathology', width: 170, render: sel('pathology', 'pathology', true) },
    { title: 'Attribute', width: 160, render: sel('attribute', 'attribute', true) },
    { title: 'Since previous', width: 90, render: txt('since', 66) },
    { title: 'Unit', width: 100, render: sel('since_unit', 'age_unit') },
    { title: 'Remarks', width: 170, render: txt('remarks', 158) },
    { title: 'Group (not written)', width: 110, render: txt('group', 98) },
    { title: 'To check', width: 320, render: (_, r) => (
      <div style={{ fontSize: 12 }}>
        {(r.issues || []).map((i, k) => <div key={`i${k}`} style={{ color: '#b4322b' }}>{i.message}</div>)}
        {(r.flags || []).map((f, k) => <div key={`f${k}`} style={{ color: '#8a6d00' }}>{f}</div>)}
        {r.note && <div style={{ color: '#666' }}>Model: {r.note}</div>}
      </div>) },
  ]

  const models = (llmInfo?.models || []).filter((m) => m.available)
  const issues = (records || []).filter((r) => r.include && (r.issues || []).length).length

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Curation</div>
          <h1 className="page-title">Import subjects from a spreadsheet</h1>
          <p>For Excel or CSV files that are not perfectly filled in. A language model reads the rows and proposes clean values, the program checks each value against the Knowledge Graph lists, you correct the table, and then the subjects are added to the dataset version.</p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: 'grid', gap: 12, maxWidth: 720 }}>
          <label>Dataset version UUID
            <Input value={dsv} onChange={(e) => setDsv(e.target.value)} placeholder="724d4af0-fe28-4032-8837-120b0d64a81c" status={dsv && !dsvOk ? 'error' : ''} />
          </label>
          <Upload accept=".xlsx,.xlsm,.csv,.tsv,.txt" maxCount={1} beforeUpload={(f) => { setFile(f); return false }} onRemove={() => setFile(null)}>
            <Button icon={<CloudUploadOutlined />}>Choose the Excel or CSV file</Button>
          </Upload>
          {models.length > 1 && (
            <label>Language model
              <Select style={{ width: '100%' }} value={model} onChange={setModel} options={models.map((m) => ({ value: m.id, label: `${m.label} (${m.data_class} data)` }))} />
            </label>
          )}
          <Alert type="info" showIcon message="The rows of the file are sent to the selected UiO language model. Use only files whose subject data are not personal or confidential (green data)." />
          {llmInfo && !llmInfo.available && <Alert type="warning" showIcon message="No language model is configured for this deployment." />}
          <div>
            <Button type="primary" icon={<RobotOutlined />} loading={busy === 'reading'} disabled={!file || !dsvOk || !llmInfo?.available || !!busy} onClick={start}>Read the file</Button>
          </div>
          {busy === 'reading' && progress && <Progress percent={Math.round((progress.done / Math.max(progress.total, 1)) * 100)} />}
        </div>
      </div>

      {error && <Alert type="error" showIcon style={{ marginBottom: 16 }} message={`${error.text} (${error.at})`} />}

      {records && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>1. Check the table</h2>
          <p>
            {records.length} rows were read{read?.sheets?.length > 1 ? ` from the sheet "${read.sheet}"` : ''} with {read?.model || 'the model'}.
            Values that are not in the Knowledge Graph lists were emptied (red). Yellow notes come from the reading and stay for your information. Take a row out with "Use".
            {issues > 0 && <> <Tag color="red">{issues} {issues === 1 ? "row" : "rows"} with something to fix</Tag></>}
          </p>
          {(read?.problems || []).map((p, i) => <Alert key={i} type="warning" showIcon style={{ marginBottom: 8 }} message={p} />)}
          {(read?.skipped || []).length > 0 && <p style={{ fontSize: 12, color: '#666' }}>Rows not used: {read.skipped.map((s) => `${s.row} (${s.why || 'not a subject row'})`).join(', ')}</p>}
          <Table size="small" rowKey="row" dataSource={records} columns={columns} pagination={{ pageSize: 25 }} scroll={{ x: 2400 }} />
          <div style={{ marginTop: 12 }}>
            <Button type="primary" loading={busy === 'planning'} disabled={!!busy || !dsvOk} onClick={check}>Check the table and show what will be written</Button>
          </div>
        </div>
      )}

      {plan && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>2. What will be written</h2>
          <p><b>{plan.subjects.length}</b> new subjects with {plan.instances - plan.subjects.length} states ({plan.instances} instances) into the dataset version {dsv.trim()}.</p>
          {plan.skipped.map((s) => <Alert key={s.label} type="info" showIcon style={{ marginBottom: 6 }} message={`${s.label}: ${s.why}`} />)}
          {plan.problems.map((p, i) => <Alert key={i} type="warning" showIcon style={{ marginBottom: 6 }} message={p} />)}
          {plan.ignored_groups.length > 0 && <Alert type="info" showIcon style={{ marginBottom: 6 }} message={`The groups (${plan.ignored_groups.join(', ')}) are not created; the subjects are written without a group.`} />}
          {plan.needs_attention > 0 && <Alert type="error" showIcon style={{ marginBottom: 6 }} message="Some rows have a value without a unit. Choose the unit or take the row out, then check again." />}
          <Table size="small" rowKey="label" dataSource={plan.subjects} pagination={{ pageSize: 10 }}
            columns={[{ title: 'Subject', dataIndex: 'label' }, { title: 'States', dataIndex: 'states' }, { title: 'Sex', dataIndex: 'sex' }, { title: 'Species', dataIndex: 'species' }, { title: 'Strain', dataIndex: 'strain' }]} />
          <div style={{ marginTop: 12 }}>
            <Popconfirm title={`Write ${plan.subjects.length} subjects to the Knowledge Graph?`} description="Each one is read back after it is written. Subjects already in the dataset version are not changed." okText="Write" onConfirm={write}
              disabled={!plan.subjects.length || plan.needs_attention > 0}>
              <Button type="primary" danger loading={busy === 'writing'} disabled={!plan.subjects.length || plan.needs_attention > 0 || !!busy}>Write to the dataset version</Button>
            </Popconfirm>
          </div>
        </div>
      )}

      {done && <Alert type="success" showIcon message={`${done.subjects_written} subjects were written to the dataset version: ${done.subjects.join(', ')}.`} description="Every instance was read back from the Knowledge Graph and the dataset version lists the new subjects." />}
    </>
  )
}
