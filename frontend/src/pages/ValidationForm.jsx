import { useEffect, useState, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { Tabs, Button, message, Spin, Input, Form, Alert } from 'antd'
import { api } from '../api.js'
import CheckTable from '../components/CheckTable.jsx'
import SourcesPanel from '../components/SourcesPanel.jsx'
import ComparisonPanel from '../components/ComparisonPanel.jsx'
import ReviewPanel from '../components/ReviewPanel.jsx'
import DeleteRun from '../components/DeleteRun.jsx'

// what the secondary curator edits; the rest of a run (fetched data, suggestions) belongs to the server
const EDITABLE = ['dataset_info', 'secondary_curator_info', 'data_descriptor_checks', 'structure_checks', 'kge_metadata_checks', 'file_repository_checks']

// every checklist item of a run, to show how far the secondary curator has come
const allItems = (run) => [
  ...run.data_descriptor_checks.items, ...run.structure_checks.items,
  ...Object.values(run.kge_metadata_checks).flat(), ...run.file_repository_checks.items,
]
const count = (items, answer) => items.filter((i) => i.answer === answer).length

// a tab title with the number of items still to answer
const tabLabel = (text, items) => {
  const open = items.filter((i) => !i.answer || i.answer === 'PENDING').length
  return <span>{text}<span className={`tab-count${open ? '' : ' done'}`}>{open || '✓'}</span></span>
}

export default function ValidationForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [run, setRun] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    api.getRun(id).then(setRun).catch((e) => message.error(e.message)).finally(() => setLoading(false))
  }, [id])

  useEffect(() => { load() }, [load])

  const save = async (patch) => {
    setSaving(true)
    try {
      const merged = { ...run, ...patch }
      const body = Object.fromEntries(EDITABLE.map((k) => [k, merged[k]]))
      const updated = await api.updateRun(id, body)
      setRun(updated)
    } catch (e) {
      message.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  const refresh = async () => {
    try {
      setRefreshing(true)
      const updated = await api.refreshSources(id)
      setRun(updated)
      message.success('Fetched the Knowledge Graph, the Collab drive and the bucket again and re-ran the checks.')
    } catch (e) {
      message.error(e.message)
    } finally {
      setRefreshing(false)
    }
  }

  const submit = async () => {
    const updated = await api.submitRun(id)
    setRun(updated)
    message.success('Validation marked as submitted.')
  }

  const reopen = async () => {
    setRun(await api.reopenRun(id))
    message.success('Validation reopened for editing.')
  }

  if (loading || !run) return <Spin style={{ marginTop: 48 }} />

  const notes = Object.entries(run.sources || {}).flatMap(([name, src]) => (src?.notes || []).map((n) => ({ name, n })))
  const items = [
    {
      key: 'sources',
      label: 'Sources',
      children: <SourcesPanel run={run} />,
    },
    {
      key: 'comparison',
      label: 'Draft vs KG',
      children: <ComparisonPanel run={run} />,
    },
    {
      key: 'review',
      label: 'AI review',
      children: <ReviewPanel run={run} onRun={setRun} />,
    },
    {
      key: 'dataDescriptor',
      label: tabLabel('3. Data Descriptor', run.data_descriptor_checks.items),
      children: (
        <CheckTable
          items={run.data_descriptor_checks.items}
          onChange={(next) => save({ data_descriptor_checks: { ...run.data_descriptor_checks, items: next } })}
        />
      ),
    },
    {
      key: 'structure',
      label: tabLabel('4. Structure & file storage', run.structure_checks.items),
      children: (
        <CheckTable
          items={run.structure_checks.items}
          onChange={(next) => save({ structure_checks: { ...run.structure_checks, items: next } })}
        />
      ),
    },
    {
      key: 'dsDsv',
      label: tabLabel('5a. Dataset / DSV', run.kge_metadata_checks.dataset_and_version),
      children: (
        <CheckTable
          items={run.kge_metadata_checks.dataset_and_version}
          onChange={(next) =>
            save({ kge_metadata_checks: { ...run.kge_metadata_checks, dataset_and_version: next } })
          }
        />
      ),
    },
    {
      key: 'subjects',
      label: tabLabel('5b. Subjects', run.kge_metadata_checks.subjects),
      children: (
        <CheckTable
          items={run.kge_metadata_checks.subjects}
          onChange={(next) => save({ kge_metadata_checks: { ...run.kge_metadata_checks, subjects: next } })}
        />
      ),
    },
    {
      key: 'tissue',
      label: tabLabel('5c. Tissue samples', run.kge_metadata_checks.tissue_samples),
      children: (
        <CheckTable
          items={run.kge_metadata_checks.tissue_samples}
          onChange={(next) =>
            save({ kge_metadata_checks: { ...run.kge_metadata_checks, tissue_samples: next } })
          }
        />
      ),
    },
    {
      key: 'project',
      label: tabLabel('5d. Project', run.kge_metadata_checks.project),
      children: (
        <CheckTable
          items={run.kge_metadata_checks.project}
          onChange={(next) => save({ kge_metadata_checks: { ...run.kge_metadata_checks, project: next } })}
        />
      ),
    },
    {
      key: 'fileRepo',
      label: tabLabel('6. File repository', run.file_repository_checks.items),
      children: (
        <CheckTable
          items={run.file_repository_checks.items}
          onChange={(next) => save({ file_repository_checks: { ...run.file_repository_checks, items: next } })}
        />
      ),
    },
  ]

  const items_all = allItems(run)
  const total = items_all.length
  const n = { YES: count(items_all, 'YES'), NO: count(items_all, 'NO'), NA: count(items_all, 'NA') }
  n.PENDING = total - n.YES - n.NO - n.NA
  const answered = total - n.PENDING
  const pct = (x) => `${total ? (x / total) * 100 : 0}%`
  const di = run.dataset_info
  const set = (key, value) => save({ dataset_info: { ...di, [key]: value } })

  return (
    <>
      <div className="card">
        <div className="run-head">
          <div>
            <div className="eyebrow">Dataset version{saving ? ' · saving…' : ''}</div>
            <h1 className="page-title" style={{ marginTop: 6 }}>{di.dataset_title || 'Untitled dataset'}</h1>
            <div className="meta">
              <span className={`chip ${run.status === 'submitted' ? 'ok' : 'warn'}`}>{run.status === 'submitted' ? 'Submitted' : 'In progress'}</span>
              {di.version_identifier && <span className="chip info">{di.version_identifier}</span>}
              <span className="chip mono" title="Dataset version UUID">{di.dataset_version_uuid}</span>
              {di.gitlab_issue_url && <span className="chip"><a href={di.gitlab_issue_url} target="_blank" rel="noreferrer">GitLab issue</a></span>}
            </div>
          </div>
          <div className="progress-box">
            <div className="eyebrow">Checklist</div>
            <div className="big" style={{ marginTop: 6 }}>{answered}<small> of {total} answered</small></div>
            <div className="stack-bar">
              <span className="c-yes" style={{ width: pct(n.YES) }} />
              <span className="c-no" style={{ width: pct(n.NO) }} />
              <span className="c-na" style={{ width: pct(n.NA) }} />
            </div>
            <div className="legend">
              <span><i className="c-yes" />Yes {n.YES}</span><span><i className="c-no" />No {n.NO}</span>
              <span><i className="c-na" />N/A {n.NA}</span><span><i className="c-pending" />Pending {n.PENDING}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="eyebrow" style={{ marginBottom: 12 }}>The validation</div>
        <Form layout="vertical" className="fields">
          <Form.Item label="Primary curator">
            <Input value={di.primary_curator_name} onChange={(e) => set('primary_curator_name', e.target.value)} />
          </Form.Item>
          <Form.Item label="GitLab issue URL">
            <Input value={di.gitlab_issue_url} onChange={(e) => set('gitlab_issue_url', e.target.value)} />
          </Form.Item>
          <Form.Item label="Secondary curator">
            <Input
              value={run.secondary_curator_info.secondary_curator_name}
              onChange={(e) => save({ secondary_curator_info: { ...run.secondary_curator_info, secondary_curator_name: e.target.value } })}
            />
          </Form.Item>
          <Form.Item label="Date of the validation (YYYY-MM-DD)">
            <Input value={run.secondary_curator_info.validation_date}
              onChange={(e) => save({ secondary_curator_info: { ...run.secondary_curator_info, validation_date: e.target.value } })} />
          </Form.Item>
        </Form>
        <div className="actions" style={{ marginTop: 4 }}>
          {run.status === 'submitted'
            ? <Button onClick={reopen}>Submitted: reopen for editing</Button>
            : <Button type="primary" onClick={submit}>Submit validation</Button>}
          <Button onClick={refresh} loading={refreshing}>Fetch again (KG, Collab drive, bucket) &amp; re-run checks</Button>
          <span style={{ flex: 1 }} />
          {run.descriptor?.has_file && <Button href={api.descriptorFileUrl(id)}>Download data descriptor</Button>}
          <Button href={api.exportDocxUrl(id)} target="_blank">Export .docx</Button>
          <Button href={api.exportPdfUrl(id)} target="_blank">Export .pdf</Button>
          <DeleteRun run={run} onDeleted={() => navigate('/')} />
        </div>
      </div>

      <div className="card tabs-card">
        {(notes.length > 0 || Object.values(run.sources || {}).some((x) => x && x.ok === false)) && (
        <Alert type="warning" showIcon style={{ margin: '12px 0' }}
          message="Some data is missing or incomplete"
          description={<ul style={{ margin: 0, paddingLeft: 18 }}>
            {Object.entries(run.sources || {}).filter(([, x]) => x && x.ok === false).map(([name, x]) => <li key={`e-${name}`}><b>{name}:</b> {x.error}</li>)}
            {notes.map((x, k) => <li key={`n-${k}`}><b>{x.name}:</b> {x.n}</li>)}
          </ul>} />
      )}
      <Tabs items={items} />
      </div>
    </>
  )
}
