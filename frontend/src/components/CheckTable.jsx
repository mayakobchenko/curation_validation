import { Table, Radio, Input, Tag, Typography } from 'antd'
import { CheckCircleTwoTone, CloseCircleTwoTone, MinusCircleTwoTone } from '@ant-design/icons'

const autoIcon = (result) => {
  if (result === 'YES') return <CheckCircleTwoTone twoToneColor="#00c959" />
  if (result === 'NO') return <CloseCircleTwoTone twoToneColor="#ff4d68" />
  if (result === 'NA') return <MinusCircleTwoTone twoToneColor="#bfbfbf" />
  return null
}

export default function CheckTable({ items, onChange }) {
  const update = (index, patch) => {
    const next = items.map((it, i) => (i === index ? { ...it, ...patch } : it))
    onChange(next)
  }

  const columns = [
    {
      title: 'Item', dataIndex: 'label', key: 'label', width: '26%',
      render: (label, row) => (
        <div>
          <div>{label}</div>
          {row.description && <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 2 }}>{row.description}</Typography.Text>}
        </div>
      ),
    },
    {
      title: 'Auto-check (suggestion)',
      key: 'auto',
      width: '28%',
      render: (_, row) =>
        row.auto_result ? (
          <span>
            {autoIcon(row.auto_result)}{' '}
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>{row.auto_note}</Typography.Text>
          </span>
        ) : (
          <Tag>manual</Tag>
        ),
    },
    {
      title: 'Answer',
      key: 'answer',
      width: 260,
      render: (_, row, index) => (
        <Radio.Group
          className="ans"
          size="small"
          value={row.answer}
          onChange={(e) => update(index, { answer: e.target.value })}
        >
          <Radio.Button className="ans-yes" value="YES">Yes</Radio.Button>
          <Radio.Button className="ans-no" value="NO">No</Radio.Button>
          <Radio.Button className="ans-na" value="NA">N/A</Radio.Button>
          <Radio.Button className="ans-pending" value="PENDING">Pending</Radio.Button>
        </Radio.Group>
      ),
    },
    {
      title: 'Comment',
      key: 'comment',
      render: (_, row, index) => (
        <Input
          value={row.comment}
          onChange={(e) => update(index, { comment: e.target.value })}
          placeholder="Optional comment"
        />
      ),
    },
  ]

  return <Table rowKey="label" size="small" pagination={false} columns={columns} dataSource={items} />
}
