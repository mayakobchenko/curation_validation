import { useState } from 'react'
import { Form, Input, Button, message, Alert } from 'antd'
import { ApartmentOutlined, CloudOutlined, FileTextOutlined, FolderOpenOutlined, RobotOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { api } from '../api.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default function NewValidation() {
  const [form] = Form.useForm()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const navigate = useNavigate()

  const onFinish = async (values) => {
    setLoading(true)
    setError(null)
    try {
      const run = await api.startRun({
        dataset_version_uuid: values.dataset_version_uuid.trim(),
        gitlab_issue_url: (values.gitlab_issue_url || '').trim(),
      })
      message.success('Fetched the dataset version from the Knowledge Graph, the Collab drive and the bucket.')
      navigate(`/validations/${run.id}`)
    } catch (e) {
      setError({ text: e.message, at: new Date().toLocaleTimeString(), uuid: values.dataset_version_uuid.trim() })
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Curation</div>
          <h1 className="page-title">Start a new validation</h1>
          <p>Enter the dataset version and the GitLab issue of the curation. Everything else is fetched for you.</p>
        </div>
      </div>
      <div className="two-col">
        <div className="card">
          <Form form={form} layout="vertical" onFinish={onFinish}>
            <Form.Item
              label="Dataset version UUID"
              name="dataset_version_uuid"
              rules={[
                { required: true, message: 'Required' },
                { pattern: UUID, message: 'Not a UUID, e.g. 724d4af0-fe28-4032-8837-120b0d64a81c' },
              ]}
            >
              <Input size="large" placeholder="724d4af0-fe28-4032-8837-120b0d64a81c" />
            </Form.Item>
            <Form.Item label="GitLab issue URL" name="gitlab_issue_url">
              <Input size="large" placeholder="https://gitlab.ebrains.eu/…/-/issues/1913" />
            </Form.Item>
            <Button type="primary" size="large" htmlType="submit" loading={loading}>
              Fetch data &amp; start validation
            </Button>
            {error && (
              <Alert style={{ marginTop: 16 }} type="error" showIcon closable onClose={() => setError(null)}
                message="The data could not be fetched"
                description={<>{error.text}<div style={{ marginTop: 6, opacity: 0.75, fontSize: 12 }}>{error.at} · dataset version {error.uuid}. This message stays until you close it or try again.</div></>} />
            )}
            {loading && (
              <Alert style={{ marginTop: 16 }} type="info" showIcon
                message="Fetching from the Knowledge Graph, the Collab drive and the bucket"
                description="This can take up to a minute for a dataset with many subjects." />
            )}
          </Form>
        </div>
        <div className="card">
          <div className="eyebrow" style={{ marginBottom: 14 }}>What is fetched for you</div>
          <div className="how">
            <div className="how-item"><span className="ico"><ApartmentOutlined /></span>
              <div><b>Knowledge Graph</b><span>Title, dataset and version, persons and ORCIDs, subjects, subject groups, tissue samples and collections.</span></div></div>
            <div className="how-item"><span className="ico"><CloudOutlined /></span>
              <div><b>Collab drive</b><span>The data descriptor and the metadata draft of the dataset's Collab.</span></div></div>
            <div className="how-item"><span className="ico"><FolderOpenOutlined /></span>
              <div><b>Bucket</b><span>The file names of the data, never the file contents.</span></div></div>
            <div className="how-item"><span className="ico"><FileTextOutlined /></span>
              <div><b>Checks</b><span>Automatic suggestions for the checklist, which you confirm or correct.</span></div></div>
            <div className="how-item"><span className="ico"><RobotOutlined /></span>
              <div><b>AI review (optional)</b><span>A language model reads the data descriptor against the metadata and the bucket.</span></div></div>
          </div>
        </div>
      </div>
    </>
  )
}
