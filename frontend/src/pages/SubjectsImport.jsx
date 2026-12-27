import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Input, InputNumber, Popconfirm, Progress, Select, Table, Tag, Upload, message } from 'antd'
import { CheckCircleFilled, CloseCircleFilled, CloudUploadOutlined, RobotOutlined } from '@ant-design/icons'
import { api } from '../api.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const WISH_EXAMPLES = [
  '">=65" means the age category "late adult", "<65" means "adult".',
  'All subjects are Homo sapiens.',
  'The ages are in years.',
  '"pat" in the group column is a patient group.',
  'Set the attribute "alive" for everybody.',
]

const toBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1] || '')
  r.onerror = () => reject(new Error('The file could not be read.'))
  r.readAsDataURL(file)
})

export default function SubjectsImport() {
  const [dsv, setDsv] = useState('')
  const [file, setFile] = useState(null)
  const [fileInfo, setFileInfo] = useState('')
  const [llmInfo, setLlmInfo] = useState(null)
  const [model, setModel] = useState(undefined)
  const [terms, setTerms] = useState({})
  const [busy, setBusy] = useState('')            // '' | 'reading' | 'planning' | 'writing'
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const [records, setRecords] = useState(null)
  const [read, setRead] = useState(null)          // what the reading said: skipped rows, problems, model, sheet
  const [plan, setPlan] = useState(null)
  const [wishes, setWishes] = useState('')
  const [makeGroups, setMakeGroups] = useState(true)
  const [request, setRequest] = useState('')
  const [jobId, setJobId] = useState(null)
  const [reply, setReply] = useState('')
  const [fillField, setFillField] = useState(undefined)
  const [fillValue, setFillValue] = useState(undefined)
  const [done, setDone] = useState(null)
  const timer = useRef(null)

  useEffect(() => {
    api.llmInfo().then((i) => { setLlmInfo(i); setModel(i.default || undefined) }).catch(() => setLlmInfo({ available: false, models: [] }))
    return () => clearTimeout(timer.current)
  }, [])

  const dsvOk = UUID.test(dsv.trim())
  const pick = (f) => {
    setFile(f)
    const kb = f.size < 1024 * 1024 ? `${Math.max(1, Math.round(f.size / 1024))} KB` : `${(f.size / 1024 / 1024).toFixed(1)} MB`
    setFileInfo(kb)
    if (/\.(csv|tsv|txt)$/i.test(f.name)) f.text().then((t) => setFileInfo(`${kb}, ${t.split(/\r?\n/).filter((l) => l.trim()).length} lines`)).catch(() => {})
  }
  const fail = (e) => setError({ text: e.message, at: new Date().toLocaleTimeString() })

  // follow a reading or a correction until it is finished; onDone gets the result
  const follow = (id, onDone) => {
    const poll = async () => {
      try {
        const st = await api.importStatus(id)
        if (st.status === 'running') { setProgress(st.progress); timer.current = setTimeout(poll, 1500); return }
        setBusy('')
        if (st.status === 'error') {
          const hint = st.error_kind === 'quota' ? ' Nothing was lost: the rows read so far are not kept, so choose another model above or try again later.'
            : st.error_kind === 'truncated' ? ' Try again with fewer rows.' : ''
          fail(new Error(st.error + hint)); return
        }
        onDone(st)
      } catch (e) { setBusy(''); fail(e) }
    }
    poll()
  }

  const start = async () => {
    setError(null); setRecords(null); setPlan(null); setDone(null); setRead(null); setReply(''); setBusy('reading'); setProgress({ done: 0, total: 1 })
    try {
      const [t, job] = await Promise.all([api.importTerms(), toBase64(file).then((content_base64) => api.importExtract({ filename: file.name, content_base64, model: model || null, wishes: wishes || null }))])
      setTerms(t); setJobId(job.job)
      follow(job.job, (st) => { setRead({ ...st.result, sheet: st.sheet, sheets: st.sheets }); setRecords(st.result.records) })
    } catch (e) { setBusy(''); fail(e) }
  }

  const askModel = async () => {
    setError(null); setPlan(null); setReply(''); setBusy('revising'); setProgress({ done: 0, total: 1 })
    try {
      const job = await api.importRevise({ job: jobId, records, request, model: model || null })
      setJobId(job.job)
      follow(job.job, (st) => {
        setRecords(st.result.records); setReply(st.result.reply || '')
        if (st.result.problems?.length) setRead((r) => ({ ...r, problems: [...(r?.problems || []), ...st.result.problems] }))
        message.success(`${st.result.changed_rows} rows changed by the model (blue). Check them.`)
      })
    } catch (e) { setBusy(''); fail(e) }
  }

  const download = async () => {
    try {
      const blob = await api.importAnnotated({ job: jobId, records, make_groups: makeGroups })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = `${(file?.name || 'subjects').replace(/\.[^.]+$/, '')}_checked.xlsx`
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { fail(e) }
  }

  const FILL_KINDS = { species: ['species', false], sex: ['sex', false], handedness: ['handedness', false], age_category: ['age_category', false], attribute: ['attribute', true], pathology: ['pathology', true] }
  const fillEmpty = () => {
    const multi = FILL_KINDS[fillField][1]
    setPlan(null)
    setRecords((rs) => rs.map((r) => {
      if (!r.include) return r
      const empty = multi ? !(r[fillField] || []).length : !r[fillField]
      return empty ? settle({ ...r, [fillField]: fillValue, changed: [...new Set([...(r.changed || []), fillField])] }, [fillField]) : r
    }))
  }

  const changeGroups = (v) => { setPlan(null); setMakeGroups(v) }
  const settle = (r, fields) => ({ ...r, issues: (r.issues || []).filter((i) => !fields.includes(i.field)), inferred: (r.inferred || []).filter((x) => !fields.includes(x)) })
  const edit = (row, patch) => { setPlan(null); setRecords((rs) => rs.map((r) => (r.row === row ? settle({ ...r, ...patch }, Object.keys(patch).filter((k) => k !== 'changed')) : r))) }

  const check = async () => {
    setError(null); setBusy('planning')
    try {
      const p = await api.importPlan({ dataset_version_uuid: dsv.trim(), records, make_groups: makeGroups })
      setRecords(p.records); setPlan(p)
    } catch (e) { fail(e) } finally { setBusy('') }
  }

  const write = async () => {
    setError(null); setBusy('writing')
    try {
      const r = await api.importApply({ dataset_version_uuid: dsv.trim(), records, plan_hash: plan.plan_hash, make_groups: makeGroups })
      setDone(r); setPlan(null); message.success(`${r.subjects_written} subjects and ${r.groups_written} groups written to the dataset version.`)
    } catch (e) { fail(e) } finally { setBusy('') }
  }

  // red: wrong or missing (the reason is in the last column) | yellow: the model concluded it, it is not in the file | blue: changed on request
  const mark = (r, field) => {
    if ((r.issues || []).some((i) => i.field === field)) return ['error', '#fff1f0']
    if ((r.changed || []).includes(field)) return [undefined, '#e6f4ff']
    if ((r.inferred || []).includes(field)) return ['warning', '#fffbe6']
    return [undefined, 'transparent']
  }
  const cell = (r, field, node) => <div style={{ background: mark(r, field)[1], padding: 2, borderRadius: 6 }}>{node}</div>
  const sel = (field, kind, multiple) => (_, r) => cell(r, field, (
    <Select size="small" status={mark(r, field)[0]} mode={multiple ? 'multiple' : undefined} allowClear showSearch style={{ width: '100%', minWidth: 90 }} value={multiple ? r[field] : (r[field] || undefined)}
      onChange={(v) => edit(r.row, { [field]: multiple ? v : (v || ''), changed: (r.changed || []).filter((x) => x !== field) })} options={(terms[kind] || []).map((n) => ({ value: n, label: n }))} />
  ))
  const txt = (field, width = 90) => (_, r) => cell(r, field, (
    <Input size="small" status={mark(r, field)[0]} style={{ width: '100%', minWidth: width }} value={r[field] || ''} onChange={(e) => edit(r.row, { [field]: e.target.value })} />))

  const columns = [
    { title: 'Use', width: 50, fixed: 'left', render: (_, r) => <Checkbox checked={r.include} onChange={(e) => edit(r.row, { include: e.target.checked })} /> },
    { title: 'Row', dataIndex: 'row', width: 50, fixed: 'left' },
    { title: 'Subject ID *', width: 120, fixed: 'left', render: txt('subject_id', 108) },
    { title: 'Time point', width: 80, render: (_, r) => cell(r, 'timepoint', <InputNumber size="small" status={mark(r, 'timepoint')[0]} min={1} style={{ width: '100%' }} value={r.timepoint} onChange={(v) => edit(r.row, { timepoint: v })} />) },
    { title: 'Sex', width: 110, render: sel('sex', 'sex') },
    { title: 'Species *', width: 140, render: sel('species', 'species') },
    { title: 'Strain', width: 130, render: sel('strain', 'strain') },
    { title: 'Handedness', width: 140, render: sel('handedness', 'handedness') },
    { title: 'Age', width: 80, render: txt('age', 66) },
    { title: 'Age unit', width: 100, render: sel('age_unit', 'age_unit') },
    { title: 'Age category *', width: 130, render: sel('age_category', 'age_category') },
    { title: 'Weight', width: 80, render: txt('weight', 66) },
    { title: 'Weight unit', width: 110, render: sel('weight_unit', 'weight_unit') },
    { title: 'Pathology', width: 200, render: sel('pathology', 'pathology', true) },
    { title: 'Attribute *', width: 200, render: sel('attribute', 'attribute', true) },
    { title: 'Since previous', width: 90, render: txt('since', 66) },
    { title: 'Unit', width: 100, render: sel('since_unit', 'age_unit') },
    { title: 'Remarks', width: 170, render: txt('remarks', 158) },
    { title: 'Group', width: 110, render: txt('group', 98) },
    { title: 'To check', width: 360, render: (_, r) => (
      <div style={{ fontSize: 12 }}>
        {(r.issues || []).map((i, k) => <div key={`i${k}`} style={{ color: '#b4322b' }}>{i.message}</div>)}
        {(r.flags || []).map((f, k) => <div key={`f${k}`} style={{ color: '#8a6d00' }}>{f}</div>)}
        {(r.inferred || []).length > 0 && <div style={{ color: '#8a6d00' }}>Concluded by the model, not written in the file: {r.inferred.join(', ')}.</div>}
        {r.note && <div style={{ color: '#666' }}>Model's remark: {r.note}</div>}
      </div>) },
  ]

  const models = (llmInfo?.models || []).filter((m) => m.available)
  const selected = models.find((m) => m.id === model)
  const issues = (records || []).filter((r) => r.include && (r.issues || []).length).length
  const notes = (records || []).filter((r) => r.include && !(r.issues || []).length && ((r.inferred || []).length || (r.flags || []).length)).length

  return (
    <>
      <div className="page-head">
        <div style={{ width: '100%' }}>
          <div className="eyebrow">Curation</div>
          <h1 className="page-title">Import subjects from a spreadsheet</h1>
          <p style={{ maxWidth: 'none', textAlign: 'justify' }}>For Excel or CSV files that are not perfectly filled in. A language model reads the rows and proposes clean values, the program checks each value against the Knowledge Graph lists, you correct the table, and then the subjects are added to the dataset version.</p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h2 style={{ marginTop: 0, marginBottom: 12 }}>1. Choose the file</h2>
        <Alert type="info" showIcon style={{ marginBottom: 16 }} message={`The rows of the file are sent to the selected UiO language model${selected ? ` (${selected.data_class} data)` : ''}. Use only files whose subject data are not personal or confidential (green data).`} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 24 }}>
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <label>Dataset version UUID
              <Input value={dsv} onChange={(e) => setDsv(e.target.value.trim())} placeholder="724d4af0-fe28-4032-8837-120b0d64a81c" status={dsv && !dsvOk ? 'error' : ''} />
              {dsv && (dsvOk
                ? <span style={{ color: '#237804', fontSize: 12 }}><CheckCircleFilled /> This looks like a dataset version ID.</span>
                : <span style={{ color: '#b4322b', fontSize: 12 }}><CloseCircleFilled /> This is not a UUID (like 724d4af0-fe28-4032-8837-120b0d64a81c).</span>)}
            </label>
            <Upload.Dragger accept=".xlsx,.xlsm,.csv,.tsv,.txt" maxCount={1} showUploadList={false} beforeUpload={(f) => { pick(f); return false }}>
              <p style={{ margin: 0, fontSize: 28 }}><CloudUploadOutlined /></p>
              {file
                ? <><p style={{ margin: '4px 0 0' }}><b>{file.name}</b></p><p style={{ margin: 0, color: '#666' }}>{fileInfo}. Click or drop another file to replace it.</p></>
                : <><p style={{ margin: '4px 0 0' }}><b>Drop the Excel or CSV file here</b></p><p style={{ margin: 0, color: '#666' }}>or click to choose it (.xlsx, .csv, .tsv)</p></>}
            </Upload.Dragger>
            {models.length > 1 && (
              <label>Language model
                <Select style={{ width: '100%' }} value={model} onChange={setModel} options={models.map((m) => ({ value: m.id, label: `${m.label} (${m.data_class} data)` }))} />
              </label>
            )}
          </div>
          <div style={{ display: 'grid', gap: 8, alignContent: 'start' }}>
            <label>Wishes for the model (optional)
              <Input.TextArea rows={6} maxLength={2000} value={wishes} onChange={(e) => setWishes(e.target.value)}
                placeholder={'For example: ">=65" means the age category "late adult" and "<65" means "adult". "pat" is a person with stroke. All subjects are Homo sapiens.'} />
            </label>
            <div style={{ fontSize: 12, color: '#666' }}>Click an example to add it:
              <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {WISH_EXAMPLES.map((w) => <Tag key={w} style={{ cursor: 'pointer', whiteSpace: 'normal' }} onClick={() => setWishes((t) => (t ? t.replace(/\s*$/, ' ') : '') + w)}>{w}</Tag>)}
              </div>
            </div>
          </div>
        </div>
        {llmInfo && !llmInfo.available && <Alert type="warning" showIcon style={{ marginTop: 12 }} message="No language model is configured for this deployment." />}
        <div style={{ marginTop: 16 }}>
          <Button type="primary" icon={<RobotOutlined />} loading={busy === 'reading'} disabled={!file || !dsvOk || !llmInfo?.available || !!busy} onClick={start}>Read the file</Button>
        </div>
        {busy === 'reading' && progress && <Progress style={{ marginTop: 12 }} percent={Math.round((progress.done / Math.max(progress.total, 1)) * 100)} />}
      </div>

      {error && <Alert type="error" showIcon style={{ marginBottom: 16 }} message={`${error.text} (${error.at})`} />}

      {records && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>2. Check the table</h2>
          <p>{records.length} rows were read{read?.sheets?.length > 1 ? ` from the sheet "${read.sheet}"` : ''} with {read?.model || 'the model'}. Fields marked * are required (the wizard needs them too).</p>
          <Alert type="info" showIcon style={{ marginBottom: 12 }} message="How to read the table" description={
            <div>
              <div><span style={{ background: '#fff1f0', border: '1px solid #ff7875', padding: '0 6px', borderRadius: 4 }}>red</span> The value is missing or wrong. The reason is in the last column, "To check". Fix it in the table, or take the row out with "Use". Red rows block the writing. (Also red: a value from your file that is not in the Knowledge Graph list; it was removed.)</div>
              <div style={{ marginTop: 4 }}><span style={{ background: '#fffbe6', border: '1px solid #ffd666', padding: '0 6px', borderRadius: 4 }}>yellow</span> The model concluded this value, it is not written in your file (for example the species). It is only a suggestion: check that it is right.</div>
              <div style={{ marginTop: 4 }}><span style={{ background: '#e6f4ff', border: '1px solid #91caff', padding: '0 6px', borderRadius: 4 }}>blue</span> Changed after you asked the model (or filled in below).</div>
              <div style={{ marginTop: 4 }}>{issues > 0 ? <Tag color="red">{issues} {issues === 1 ? 'row' : 'rows'} to fix</Tag> : <Tag color="green">no red rows</Tag>} {notes > 0 && <Tag color="gold">{notes} {notes === 1 ? 'row' : 'rows'} with yellow suggestions</Tag>}</div>
            </div>} />
          <div style={{ display: 'grid', gap: 8, marginBottom: 12, maxWidth: 820 }}>
            <label>Ask the model to correct the table
              <Input.TextArea rows={2} maxLength={2000} value={request} onChange={(e) => setRequest(e.target.value)}
                placeholder={'For example: "Set the age category late adult for everybody with >=65 and adult for <65."'} />
            </label>
            <div><Button icon={<RobotOutlined />} loading={busy === 'revising'} disabled={!request.trim() || !!busy} onClick={askModel}>Let the model correct the table</Button></div>
            {busy === 'revising' && progress && <Progress percent={Math.round((progress.done / Math.max(progress.total, 1)) * 100)} />}
            {reply && <Alert type="success" showIcon message={`The model: ${reply}`} />}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span>Fill all empty cells of the included rows:</span>
              <Select size="small" style={{ width: 150 }} placeholder="field" value={fillField} onChange={(v) => { setFillField(v); setFillValue(undefined) }} options={Object.keys(FILL_KINDS).map((k) => ({ value: k, label: k.replace('_', ' ') }))} />
              {fillField && <Select size="small" showSearch style={{ minWidth: 200 }} mode={FILL_KINDS[fillField][1] ? 'multiple' : undefined} placeholder="value" value={fillValue}
                onChange={setFillValue} options={(terms[FILL_KINDS[fillField][0]] || []).map((n) => ({ value: n, label: n }))} />}
              <Button size="small" disabled={!fillField || !(FILL_KINDS[fillField]?.[1] ? (fillValue || []).length : fillValue)} onClick={fillEmpty}>Fill</Button>
            </div>
          </div>
          {(read?.problems || []).map((p, i) => <Alert key={i} type="warning" showIcon style={{ marginBottom: 8 }} message={p} />)}
          {(read?.skipped || []).length > 0 && <p style={{ fontSize: 12, color: '#666' }}>Rows not used: {read.skipped.map((s) => `${s.row} (${s.why || 'not a subject row'})`).join(', ')}</p>}
          <Table size="small" rowKey="row" dataSource={records} columns={columns} pagination={{ pageSize: 25 }} sticky={{ offsetHeader: 61 }} scroll={{ x: 2600 }} tableLayout="fixed" />
          <div style={{ marginTop: 12 }}>
            <Checkbox checked={makeGroups} onChange={(e) => changeGroups(e.target.checked)} style={{ marginRight: 12 }}>Create a group for each name in the group column</Checkbox>
            <Button type="primary" loading={busy === 'planning'} disabled={!!busy || !dsvOk} onClick={check}>Check the table and show what will be written</Button>
            <Button style={{ marginLeft: 8 }} disabled={!!busy} onClick={download}>Download my file with the problems marked</Button>
          </div>
        </div>
      )}

      {plan && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>3. What will be written</h2>
          <p><b>{plan.subjects.length}</b> new subjects{plan.groups.length > 0 && <> in <b>{plan.groups.length}</b> {plan.groups.length === 1 ? 'group' : 'groups'}</>} ({plan.instances} instances with the states) into the dataset version {dsv.trim()}.</p>
          {plan.skipped.map((s) => <Alert key={s.label} type="info" showIcon style={{ marginBottom: 6 }} message={`${s.label}: ${s.why}`} />)}
          {plan.problems.map((p, i) => <Alert key={i} type="warning" showIcon style={{ marginBottom: 6 }} message={p} />)}
          {plan.make_groups && plan.without_group.length > 0 && <Alert type="info" showIcon style={{ marginBottom: 6 }} message={`No group is given for ${plan.without_group.join(', ')}; they are written without a group.`} />}
          {plan.needs_attention > 0 && <Alert type="error" showIcon style={{ marginBottom: 6 }} message={`${plan.needs_attention} included ${plan.needs_attention === 1 ? "row misses" : "rows miss"} a required value or a unit (red in the table). Fix ${plan.needs_attention === 1 ? "it" : "them"} or take the rows out, then check again.`} />}
          <Table size="small" rowKey="label" dataSource={plan.subjects} pagination={{ pageSize: 10 }}
            columns={[{ title: 'Subject', dataIndex: 'label' }, { title: 'Group', dataIndex: 'group' }, { title: 'States', dataIndex: 'states' }, { title: 'Sex', dataIndex: 'sex' }, { title: 'Species', dataIndex: 'species' }, { title: 'Strain', dataIndex: 'strain' }]} />
          {plan.groups.length > 0 && (
            <Table size="small" style={{ marginTop: 12 }} rowKey="label" dataSource={plan.groups} pagination={false}
              columns={[{ title: 'Group', dataIndex: 'label' }, { title: 'Subjects', dataIndex: 'subjects' },
                { title: 'Age category', render: (_, g) => g.age_category.join(', ') }, { title: 'Attributes', render: (_, g) => g.attribute.join(', ') },
                { title: 'Pathology', render: (_, g) => g.pathology.join(', ') }, { title: 'Handedness', dataIndex: 'handedness' },
                { title: 'Age range', render: (_, g) => (g.age_min === null ? '' : `${g.age_min}–${g.age_max} ${g.age_unit}`) }]} />
          )}
          <div style={{ marginTop: 12 }}>
            <Popconfirm title={`Write ${plan.subjects.length} subjects${plan.groups.length ? ` and ${plan.groups.length} groups` : ''} to the Knowledge Graph?`} description="Each one is read back after it is written. Subjects and groups already in the dataset version are not changed." okText="Write" onConfirm={write} placement="topLeft" overlayStyle={{ maxWidth: 380 }}
              disabled={!plan.subjects.length || plan.needs_attention > 0}>
              <Button type="primary" danger loading={busy === 'writing'} disabled={!plan.subjects.length || plan.needs_attention > 0 || !!busy}>Write to the dataset version</Button>
            </Popconfirm>
          </div>
        </div>
      )}

      {done && <Alert type="success" showIcon message={`${done.subjects_written} subjects${done.groups_written ? ` and ${done.groups_written} groups (${done.groups.join(', ')})` : ''} were written to the dataset version: ${done.subjects.join(', ')}.`} description="Every instance was read back from the Knowledge Graph and the dataset version lists the new subjects and groups." />}
    </>
  )
}
