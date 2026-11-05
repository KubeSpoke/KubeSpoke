import { Col, Form, Input, InputNumber, Radio, Row, Select, Typography } from 'antd'

export type ExposeMethod = 'service' | 'ingress' | 'gateway'
type Option = { label: string; value: string }

const EXPOSE_METHODS: { label: string; value: ExposeMethod }[] = [
  { label: 'Service', value: 'service' },
  { label: 'Ingress', value: 'ingress' },
  { label: '网关', value: 'gateway' },
]

const PATH_TYPES = [
  { label: 'Prefix（前缀）', value: 'Prefix' },
  { label: 'Exact（精确）', value: 'Exact' },
  { label: 'ImplementationSpecific', value: 'ImplementationSpecific' },
]

const DNS1123_RE = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/

interface Props {
  /** 服务名留空时的占位：创建向导用 Deployment 名，详情页用当前应用名 */
  namePlaceholder?: string
  classOptions: Option[]
  tlsSecretOptions: Option[]
  classesLoading?: boolean
  secretsLoading?: boolean
}

/** 暴露应用表单字段（创建向导与详情页共用），依赖外层 Form 提供 Expose* 字段 */
export function ExposeFields({ namePlaceholder, classOptions, tlsSecretOptions, classesLoading, secretsLoading }: Props) {
  const method = (Form.useWatch('ExposeMethod') as ExposeMethod | undefined) ?? 'service'

  return (
    <>
      <Form.Item label="暴露方式" name="ExposeMethod" rules={[{ required: true, message: '必选' }]}>
        <Radio.Group optionType="button" options={EXPOSE_METHODS} />
      </Form.Item>

      <Row gutter={12}>
        <Col span={method === 'service' ? 12 : 16}>
          <Form.Item
            label="服务名称"
            name="ExposeServiceName"
            rules={[{ pattern: DNS1123_RE, message: '仅小写字母、数字和连字符，且不能以连字符开头或结尾' }]}
            extra="留空则与 Deployment 同名"
          >
            <Input placeholder={namePlaceholder || 'my-app'} />
          </Form.Item>
        </Col>
        <Col span={6}>
          <Form.Item
            label="服务端口"
            name="ExposeServicePort"
            rules={[{ required: true, message: '必填' }]}
            extra="需等于容器实际监听端口"
          >
            <InputNumber min={1} max={65535} className="w-full" />
          </Form.Item>
        </Col>
        {method === 'service' && (
          <Col span={6}>
            <Form.Item label="服务类型" name="ExposeServiceType">
              <Select
                options={[
                  { label: 'ClusterIP', value: 'ClusterIP' },
                  { label: 'NodePort', value: 'NodePort' },
                ]}
              />
            </Form.Item>
          </Col>
        )}
      </Row>

      {method !== 'service' && (
        <>
          <Row gutter={12}>
            <Col span={10}>
              <Form.Item label="域名" name="ExposeHost" extra="留空表示匹配所有域名（catch-all）">
                <Input placeholder="app.example.com" />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item label="路径" name="ExposePath" rules={[{ required: true, message: '必填' }]}>
                <Input placeholder="/" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="匹配方式" name="ExposePathType">
                <Select options={PATH_TYPES} />
              </Form.Item>
            </Col>
          </Row>

          {method === 'ingress' && (
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item label="Ingress Class" name="ExposeIngressClass" extra="留空使用集群默认入口">
                  <Select allowClear showSearch placeholder="集群默认" loading={classesLoading} options={classOptions} />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item label="TLS 证书" name="ExposeTlsSecret" extra="仅填写域名时生效">
                  <Select allowClear showSearch placeholder="可选" loading={secretsLoading} options={tlsSecretOptions} />
                </Form.Item>
              </Col>
            </Row>
          )}

          {method === 'gateway' && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              网关方式固定不指定 IngressClass，使用集群默认入口。
            </Typography.Text>
          )}
        </>
      )}
    </>
  )
}
