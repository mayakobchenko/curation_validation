import { useEffect, useState } from 'react'
import { Table, Button, Empty } from 'antd'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../api.js'
import DeleteRun from '../components/DeleteRun.jsx'

const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '')

export default function Dashboard() {
  const [runs, setRuns] = useState([])
  const [loading, setLoading] = useState(true)
  const navigate = useNavigate()

  useEffect(() => {
    api.listRuns().then(setRuns).catch(() => {}).finally(() => setLoading(false))
  }, [])

  const columns = [
    {
      title: 'Dataset', key: 'title',
      render: (_, r) => (
        <div>
          <Link to={`/validations/${r.id}`} style={{ fontWeight: 600 }}>{r.dataset_info.dataset_title || 'Untitled dataset'}</Link>
          <div className="mono muted">{r.dataset_info.dataset_version_uuid}</div>
        </div>
      ),
    },
    { title: 'Primary curator', dataIndex: ['dataset_info', 'primary_curator_name'], key: 'primary', render: (v) => v || <span className="muted">—</span> },
    { title: 'Started', dataIndex: 'created_at', key: 'created_at', render: when, width: 190 },
    {
      title: 'Status', dataIndex: 'status', key: 'status', width: 130,
      render: (s) => <span className={`chip ${s === 'submitted' ? 'ok' : 'warn'}`}>{s === 'submitted' ? 'Submitted' : 'In progress'}</span>,
    },
    { title: '', key: 'del', width: 110, render: (_, r) => <DeleteRun run={r} small onDeleted={() => setRuns((all) => all.filter((x) => x.id !== r.id))} /> },
  ]

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Curation</div>
          <h1 className="page-title">Validation runs</h1>
          <p>Check another curator's work on a dataset version: the Knowledge Graph, the data descriptor and the bucket side by side.</p>
        </div>
        <Link to="/new"><Button type="primary" size="large">Start new validation</Button></Link>
      </div>
      <div className="card flush">
        <Table rowKey="id" loading={loading} columns={columns} dataSource={runs} pagination={{ pageSize: 10, hideOnSinglePage: true }}
          onRow={(r) => ({ onClick: () => navigate(`/validations/${r.id}`), style: { cursor: 'pointer' } })}
          locale={{ emptyText: <Empty description="No validation yet. Start one with the dataset version UUID." /> }} />
      </div>
    </>
  )
}
