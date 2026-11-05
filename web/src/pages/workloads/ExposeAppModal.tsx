import { App, Form } from 'antd'
import { useState } from 'react'
import KsCreateModal from '../../components/KsCreateModal'
import { YamlPreview } from '../../components/YamlPreview'
import { clusterApi } from '../../api/cluster'
import { buildExposePayloads } from '../../api/payloads'
import type { ExposeFormValues } from '../../api/payloads'
import { useResource } from '../../hooks/useResource'
import { ExposeFields } from './ExposeFields'

interface Props {
  open: boolean
  onClose: () => void
  cluster: string
  namespace: string
  /** 目标 Deployment 名：Service 的 selector 固定 app=<appName> */
  appName: string
  /** 容器端口，默认填到服务端口 */
  defaultPort: number
  onCreated: () => void
}

export function ExposeAppModal({ open, onClose, cluster, namespace, appName, defaultPort, onCreated }: Props) {
  const { message } = App.useApp()
  const [form] = Form.useForm<ExposeFormValues>()
  const [busy, setBusy] = useState(false)

  const classes = useResource(() => (open ? clusterApi.ingressClasses(cluster) : Promise.resolve([])), [open, cluster])
  const secrets = useResource(() => (open ? clusterApi.secrets(cluster, namespace) : Promise.resolve([])), [
    open,
    cluster,
    namespace,
  ])

  const classOptions = (classes.data ?? [])
    .map((c) => c.metadata?.name)
    .filter((n): n is string => !!n)
    .map((n) => ({ label: n, value: n }))
  const tlsSecretOptions = (secrets.data ?? [])
    .filter((s) => s.type === 'kubernetes.io/tls')
    .map((s) => ({ label: s.name, value: s.name }))

  const watched = Form.useWatch([], form) as ExposeFormValues | undefined
  // Name 不是可见表单项，validateFields 不会带出来，统一补成当前应用名
  const withName = (v: ExposeFormValues | undefined): ExposeFormValues => ({ ...v, Name: v?.Name || appName })
  const { service, ingress } = buildExposePayloads(withName(watched), { cluster, namespace }, defaultPort)
  const preview = { Service: service, ...(ingress ? { Ingress: ingress } : {}) }

  const close = () => {
    form.resetFields()
    onClose()
  }

  const submit = async () => {
    let values: ExposeFormValues
    try {
      values = await form.validateFields()
    } catch {
      return // 校验失败由表单项自己提示
    }
    const payloads = buildExposePayloads(withName(values), { cluster, namespace }, defaultPort)
    setBusy(true)
    try {
      try {
        await clusterApi.createService(payloads.service)
      } catch (e) {
        message.error(`Service 创建失败：${(e as Error).message}`)
        return
      }
      if (payloads.ingress) {
        try {
          await clusterApi.createIngress(payloads.ingress)
        } catch (e) {
          message.warning(`Service 已创建，但 Ingress 创建失败：${(e as Error).message}`)
          onCreated()
          close()
          return
        }
      }
      message.success(payloads.ingress ? '暴露应用已创建' : 'Service 已创建')
      onCreated()
      close()
    } finally {
      setBusy(false)
    }
  }

  return (
    <KsCreateModal
      open={open}
      title="暴露应用"
      okText="创建"
      width={760}
      showYamlToggle={false}
      okButtonProps={{ loading: busy, disabled: busy }}
      onOk={submit}
      onCancel={close}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          Name: appName,
          ExposeMethod: 'service',
          ExposeServiceType: 'ClusterIP',
          ExposeServicePort: defaultPort,
          ExposePath: '/',
          ExposePathType: 'Prefix',
          ExposeTlsMode: 'none',
          ExposeIssuerKind: 'ClusterIssuer',
        }}
      >
        <ExposeFields
          namePlaceholder={appName}
          classOptions={classOptions}
          tlsSecretOptions={tlsSecretOptions}
          classesLoading={classes.loading}
          secretsLoading={secrets.loading}
        />
        <YamlPreview value={preview} label="暴露资源预览" />
      </Form>
    </KsCreateModal>
  )
}

export default ExposeAppModal
