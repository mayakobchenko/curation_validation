import { Button, Modal, message } from 'antd'
import { DeleteOutlined } from '@ant-design/icons'
import { api } from '../api.js'

// Deleting is permanent: the dialog says so and points to the exports and the descriptor download.
export default function DeleteRun({ run, onDeleted, small }) {
  const ask = (e) => {
    e?.stopPropagation()
    Modal.confirm({
      title: 'Delete this validation?',
      icon: <DeleteOutlined />,
      content: (
        <div>
          <p><b>{run.dataset_info.dataset_title || 'Untitled dataset'}</b>{run.status === 'submitted' ? ' (submitted)' : ''}</p>
          <p>The validation, your answers and the stored copy of the data descriptor are deleted for good. This cannot be undone.
            If you want a copy, cancel and download it first (Export .docx or .pdf, Download data descriptor).</p>
        </div>
      ),
      okText: 'Delete for good', okButtonProps: { danger: true }, cancelText: 'Cancel',
      onOk: async () => {
        await api.deleteRun(run.id)
        message.success('The validation was deleted.')
        onDeleted?.()
      },
    })
  }
  return <Button danger size={small ? 'small' : undefined} icon={<DeleteOutlined />} onClick={ask}>Delete</Button>
}
