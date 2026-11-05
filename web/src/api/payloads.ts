/**
 * 手动创建资源的请求体构建。放在不依赖 React 的模块里，表单值和线上字节都能单独验证。
 *
 * 大小写规则（System.Text.Json 区分大小写、无命名策略，写错不报错只静默丢字段）：
 * 外层 Contracts 手写 DTO 用 PascalCase，嵌套 k8s.Models 用 camelCase。
 */
import type {
  CreateConfigMapPayload,
  CreateDeploymentPayload,
  CreateDockerSecretPayload,
  CreateIngressPayload,
  CreatePvcPayload,
  CreateServicePayload,
  CreateTlsSecretPayload,
  EnvFromIn,
  EnvVarIn,
  IngressRuleIn,
  VolumeIn,
} from '../types/create'

type Ctx = { cluster: string; namespace: string }

/** 标签行（各创建表单共用；Deployment 用 PascalCase LabelRows，其余用同名，形状一致） */
export interface LabelRowIn {
  key?: string
  value?: string
}

/** {key,value}[] → Record，去空键、去保留键（如 Service/Deployment 的 app）；空则 undefined */
export function labelsFromRows(rows: LabelRowIn[] | undefined, reserved: string[] = []): Record<string, string> | undefined {
  const map: Record<string, string> = {}
  for (const l of rows ?? []) {
    const k = l?.key?.trim()
    if (!k || reserved.includes(k)) continue
    map[k] = l.value ?? ''
  }
  return Object.keys(map).length ? map : undefined
}

/** 描述非空时打成 kubesphere.io/description 注解对象，否则 undefined */
function descAnnotation(desc: string | undefined): Record<string, string> | undefined {
  const d = desc?.trim()
  return d ? { 'kubesphere.io/description': d } : undefined
}

/** {key,value}[] → ConfigMap data：去空键，值缺省为空串 */
export function dataFromRows(rows: LabelRowIn[] | undefined): Record<string, string> {
  const data: Record<string, string> = {}
  for (const row of rows ?? []) {
    const key = row?.key?.trim()
    if (!key) continue
    data[key] = row.value ?? ''
  }
  return data
}

/** 重复的键（已 trim、忽略空键）：编辑已有配置字典时用于拦下会被静默覆盖的行 */
export function duplicateDataKeys(rows: LabelRowIn[] | undefined): string[] {
  const seen = new Set<string>()
  const dup = new Set<string>()
  for (const row of rows ?? []) {
    const key = row?.key?.trim()
    if (!key) continue
    if (seen.has(key)) dup.add(key)
    else seen.add(key)
  }
  return [...dup]
}

/* ---------------- Deployment ---------------- */

type EnvKind = 'literal' | 'cm'

export interface EnvRowIn {
  kind?: EnvKind
  name?: string
  value?: string
  cmName?: string
  cmKey?: string
}

export type MountSource = 'host' | 'pvc'

export interface MountRowIn {
  name?: string
  mountPath?: string
  source?: MountSource
  hostPath?: string
  claimName?: string
}

export interface ContainerForm {
  ContainerName?: string
  Image?: string
  ContainerPort?: number
  HostPort?: number | null
  Env?: EnvRowIn[]
  envFromCms?: string[]
  envFromSecrets?: string[]
  Mounts?: MountRowIn[]
}

/** 暴露应用表单：创建向导与详情页「暴露应用」共用 */
export interface ExposeFormValues {
  /** Deployment 名，Service 靠 selector app=<Name> 选中 Pod */
  Name?: string
  ExposeMethod?: 'service' | 'ingress' | 'gateway'
  ExposeServiceName?: string
  ExposeServiceType?: 'ClusterIP' | 'NodePort'
  ExposeServicePort?: number
  ExposeHost?: string
  ExposePath?: string
  ExposePathType?: 'Prefix' | 'Exact' | 'ImplementationSpecific'
  ExposeIngressClass?: string
  /** 证书来源：不启用 / 已有 TLS Secret / cert-manager 自动签发 */
  ExposeTlsMode?: 'none' | 'secret' | 'certmanager'
  /** 已有证书的名字（ExposeTlsMode=secret） */
  ExposeTlsSecret?: string
  /** cert-manager 签发者类型与名称（ExposeTlsMode=certmanager） */
  ExposeIssuerKind?: 'ClusterIssuer' | 'Issuer'
  ExposeIssuerName?: string
  /** cert-manager 写入证书的 Secret 名，留空用 <服务名>-tls */
  ExposeCertSecret?: string
}

export interface DeploymentFormValues extends ExposeFormValues {
  Replicas?: number
  ImagePullSecrets?: string[]
  Containers?: ContainerForm[]
  Description?: string
  LabelRows?: LabelRowIn[]
  /** 是否在创建 Deployment 后一并暴露应用 */
  ExposeEnabled?: boolean
}

const mountSig = (m: MountRowIn) => (m.source === 'pvc' ? `pvc:${m.claimName ?? ''}` : `host:${m.hostPath ?? ''}`)

/** 同名卷必须同源，否则下面只会取第一条来源，用户以为挂了两份 */
export function deploymentVolumeConflict(containers: ContainerForm[] | undefined): string {
  const seen = new Map<string, string>()
  for (const c of containers ?? []) {
    for (const m of c?.Mounts ?? []) {
      if (!m?.name) continue
      const sig = mountSig(m)
      const prev = seen.get(m.name)
      if (prev && prev !== sig) return `卷「${m.name}」在不同挂载里来源不一致，同名卷必须指向同一个目录或同一个 PVC`
      seen.set(m.name, sig)
    }
  }
  return ''
}

export function buildDeploymentPayload(
  values: DeploymentFormValues,
  ctx: Ctx,
): CreateDeploymentPayload {
  const perContainer = (values.Containers ?? []).map((c) => {
    const env: EnvVarIn[] = (c.Env ?? [])
      .filter((e) => e?.name)
      .map((e) =>
        e.kind === 'cm'
          ? { name: e.name ?? '', valueFrom: { configMapKeyRef: { name: e.cmName ?? '', key: e.cmKey ?? '' } } }
          : { name: e.name ?? '', value: e.value ?? '' },
      )
    const envFrom: EnvFromIn[] = [
      ...(c.envFromCms ?? []).map((name) => ({ configMapRef: { name } })),
      ...(c.envFromSecrets ?? []).map((name) => ({ secretRef: { name } })),
    ]
    const mounts = (c.Mounts ?? [])
      .filter((m) => m?.name && m?.mountPath)
      .map((m) => ({ name: m.name ?? '', mountPath: m.mountPath ?? '' }))
    return { c, env, envFrom, mounts }
  })

  const volumes: VolumeIn[] = []
  const pushed = new Set<string>()
  for (const { c } of perContainer) {
    for (const m of c.Mounts ?? []) {
      if (!m?.name || pushed.has(m.name)) continue
      pushed.add(m.name)
      volumes.push(
        m.source === 'pvc'
          ? { name: m.name, persistentVolumeClaim: { claimName: m.claimName ?? '' } }
          : { name: m.name, hostPath: { path: m.hostPath ?? '', type: 'DirectoryOrCreate' } },
      )
    }
  }

  const labels = labelsFromRows(values.LabelRows, ['app'])
  const description = values.Description?.trim()

  return {
    ClustName: ctx.cluster,
    Name: values.Name ?? '',
    Namespace: ctx.namespace,
    Replicas: values.Replicas ?? 1,
    Containers: perContainer.map(({ c, env, envFrom, mounts }) => ({
      ContainerName: c.ContainerName ?? '',
      Image: c.Image ?? '',
      ContainerPort: c.ContainerPort ?? 80,
      ...(c.HostPort ? { HostPort: c.HostPort } : {}),
      ...(env.length ? { Env: env } : {}),
      ...(envFrom.length ? { EnvFrom: envFrom } : {}),
      ...(mounts.length ? { VolumeMounts: mounts } : {}),
    })),
    ...(values.ImagePullSecrets?.length ? { ImagePullSecrets: values.ImagePullSecrets } : {}),
    ...(volumes.length ? { Volumes: volumes } : {}),
    ...(description ? { Description: description } : {}),
    ...(labels ? { Labels: labels } : {}),
  }
}

/**
 * 创建向导「编辑 YAML」用：把表单值打成与 Create* 接口落到集群一致的清单。
 * 暴露应用开启时把 Service / Ingress 一并追加，避免切到 YAML 后这部分被静默丢掉。
 */
export function buildDeploymentManifests(
  values: DeploymentFormValues,
  ctx: Ctx,
  fallbackPort = 80,
): Record<string, unknown>[] {
  const req = buildDeploymentPayload(values, ctx)
  const labels = { ...(req.Labels ?? {}), app: req.Name }
  const docs: Record<string, unknown>[] = [
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: {
        name: req.Name,
        namespace: req.Namespace,
        labels,
        ...(req.Description ? { annotations: { 'kubesphere.io/description': req.Description } } : {}),
      },
      spec: {
        replicas: req.Replicas,
        selector: { matchLabels: { app: req.Name } },
        template: {
          metadata: { labels },
          spec: {
            ...(req.ImagePullSecrets?.length ? { imagePullSecrets: req.ImagePullSecrets.map((name) => ({ name })) } : {}),
            containers: req.Containers.map((c) => ({
              name: c.ContainerName,
              image: c.Image,
              ports: [{ containerPort: c.ContainerPort, ...(c.HostPort ? { hostPort: c.HostPort } : {}) }],
              ...(c.Env?.length ? { env: c.Env } : {}),
              ...(c.EnvFrom?.length ? { envFrom: c.EnvFrom } : {}),
              ...(c.VolumeMounts?.length ? { volumeMounts: c.VolumeMounts } : {}),
            })),
            ...(req.Volumes?.length ? { volumes: req.Volumes } : {}),
          },
        },
      },
    },
  ]
  if (!values.ExposeEnabled) return docs

  const { service, ingress } = buildExposePayloads(values, ctx, fallbackPort)
  docs.push(serviceToManifest(service))
  if (ingress) docs.push(ingressToManifest(ingress))
  return docs
}

/** CreateService 落库后的样子：app=<AppName> 同时进 label 与 selector，端口不带 targetPort */
function serviceToManifest(req: CreateServicePayload): Record<string, unknown> {
  const annotations = descAnnotation(req.Description)
  return {
    apiVersion: 'v1',
    kind: 'Service',
    metadata: {
      name: req.Name,
      namespace: req.Namespace,
      labels: { ...(req.Labels ?? {}), app: req.AppName },
      ...(annotations ? { annotations } : {}),
    },
    spec: {
      type: req.Type,
      selector: { app: req.AppName },
      ports: [{ port: req.Port }],
    },
  }
}

/** 注解合并规则与 Agent 的 BuildAnnotations 一致：描述优先，其余来自表单 */
function ingressToManifest(req: CreateIngressPayload): Record<string, unknown> {
  const annotations = {
    ...(req.Annotations ?? {}),
    ...(descAnnotation(req.Description) ?? {}),
  }
  return {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'Ingress',
    metadata: {
      name: req.Name,
      namespace: req.Namespace,
      ...(req.Labels ? { labels: req.Labels } : {}),
      ...(Object.keys(annotations).length ? { annotations } : {}),
    },
    spec: {
      ...(req.IngressClassName ? { ingressClassName: req.IngressClassName } : {}),
      ...(req.Tls?.length ? { tls: req.Tls } : {}),
      rules: req.Rules,
    },
  }
}

/* ---------------- Service ---------------- */

export interface ServiceFormValues {
  Name?: string
  AppName?: string
  Type?: string
  Port?: number
  Description?: string
  LabelRows?: LabelRowIn[]
}

/** 服务端把 AppName 同时写进 label 和 selector（app=<AppName>），Port 为 0 时回落成 80 */
export function buildServicePayload(values: ServiceFormValues, ctx: Ctx): CreateServicePayload {
  const name = values.Name?.trim() ?? ''
  const labels = labelsFromRows(values.LabelRows, ['app'])
  const description = values.Description?.trim()
  return {
    ClustName: ctx.cluster,
    Name: name,
    AppName: values.AppName?.trim() || name,
    Namespace: ctx.namespace,
    Type: values.Type === 'NodePort' ? 'NodePort' : 'ClusterIP',
    Port: values.Port && values.Port > 0 ? values.Port : 80,
    ...(description ? { Description: description } : {}),
    ...(labels ? { Labels: labels } : {}),
  }
}

/** 创建服务弹窗切到 YAML 时用，清单与 CreateService 落到集群的完全一致 */
export function buildServiceManifest(values: ServiceFormValues, ctx: Ctx): Record<string, unknown> {
  return serviceToManifest(buildServicePayload(values, ctx))
}

/* ---------------- Ingress ---------------- */

export interface PathRow {
  path?: string
  pathType?: 'Prefix' | 'Exact' | 'ImplementationSpecific'
  service?: string
  port?: number
}

interface RuleRow {
  host?: string
  paths?: PathRow[]
}

interface TlsRow {
  hosts?: string[]
  secretName?: string
}

export interface IngressFormValues {
  Name?: string
  IngressClassName?: string
  Rules?: RuleRow[]
  Tls?: TlsRow[]
  /** 额外注解，例如 cert-manager.io/cluster-issuer */
  Annotations?: Record<string, string>
  Description?: string
  LabelRows?: LabelRowIn[]
}

/** 空规则 / 空后端 / 没填证书的条目直接丢弃，不发出 {} 脏数据 */
export function buildIngressPayload(values: IngressFormValues, ctx: Ctx): CreateIngressPayload {
  const rules: IngressRuleIn[] = (values.Rules ?? [])
    .map((rule) => {
      const paths = (rule.paths ?? [])
        .filter((p) => p?.service?.trim())
        .map((p) => ({
          path: p.path?.trim() || '/',
          pathType: p.pathType ?? 'Prefix',
          backend: {
            service: {
              name: p.service!.trim(),
              port: { number: p.port && p.port > 0 ? p.port : 80 },
            },
          },
        }))
      const host = rule.host?.trim()
      return { ...(host ? { host } : {}), http: { paths } }
    })
    .filter((r) => r.http.paths.length > 0)

  const tls = (values.Tls ?? [])
    .filter((t) => t?.secretName?.trim())
    .map((t) => ({
      hosts: (t.hosts ?? []).map((h) => h.trim()).filter(Boolean),
      secretName: t.secretName!.trim(),
    }))

  const className = values.IngressClassName?.trim()
  const labels = labelsFromRows(values.LabelRows)
  const description = values.Description?.trim()
  const annotations = Object.fromEntries(
    Object.entries(values.Annotations ?? {})
      .map(([k, v]) => [k.trim(), (v ?? '').trim()])
      .filter(([k, v]) => k && v),
  )

  return {
    ClustName: ctx.cluster,
    Name: values.Name?.trim() ?? '',
    Namespace: ctx.namespace,
    ...(className ? { IngressClassName: className } : {}),
    ...(tls.length ? { Tls: tls } : {}),
    Rules: rules,
    ...(Object.keys(annotations).length ? { Annotations: annotations } : {}),
    ...(description ? { Description: description } : {}),
    ...(labels ? { Labels: labels } : {}),
  }
}

/** 创建路由弹窗切到 YAML 时用，清单与 CreateIngress 落到集群的完全一致 */
export function buildIngressManifest(values: IngressFormValues, ctx: Ctx): Record<string, unknown> {
  return ingressToManifest(buildIngressPayload(values, ctx))
}

/* ---------------- 暴露应用 ---------------- */

/**
 * Service 必须先于 Ingress 创建；Ingress / 网关方式都带一个 ClusterIP Service 作为后端。
 * 网关方式固定不指定 IngressClass，交给集群默认入口。
 */
export function buildExposePayloads(
  values: ExposeFormValues,
  ctx: Ctx,
  fallbackPort = 80,
): { service: CreateServicePayload; ingress?: CreateIngressPayload } {
  const name = values.ExposeServiceName?.trim() || values.Name?.trim() || ''
  const port =
    values.ExposeServicePort && values.ExposeServicePort > 0 ? values.ExposeServicePort : fallbackPort
  const method = values.ExposeMethod ?? 'service'
  const service = buildServicePayload(
    {
      Name: name,
      AppName: values.Name?.trim() ?? '',
      Type: method === 'service' ? values.ExposeServiceType : 'ClusterIP',
      Port: port,
    },
    ctx,
  )
  if (method === 'service') return { service }

  const host = values.ExposeHost?.trim()
  const tlsMode = values.ExposeTlsMode ?? (values.ExposeTlsSecret ? 'secret' : 'none')
  const certSecret = values.ExposeCertSecret?.trim() || `${name || 'app'}-tls`
  const tlsSecret = tlsMode === 'certmanager' ? certSecret : values.ExposeTlsSecret?.trim()
  const issuerName = values.ExposeIssuerName?.trim()
  const annotations =
    tlsMode === 'certmanager' && issuerName
      ? {
          [values.ExposeIssuerKind === 'Issuer' ? 'cert-manager.io/issuer' : 'cert-manager.io/cluster-issuer']:
            issuerName,
        }
      : undefined
  const ingress = buildIngressPayload(
    {
      Name: name,
      IngressClassName: method === 'ingress' ? values.ExposeIngressClass?.trim() : undefined,
      Rules: [
        {
          host,
          paths: [
            { path: values.ExposePath?.trim() || '/', pathType: values.ExposePathType ?? 'Prefix', service: name, port },
          ],
        },
      ],
      Annotations: annotations,
      // cert-manager 靠 spec.tls 才会去申请证书；没有注解时它什么都不做
      Tls: host && tlsSecret ? [{ hosts: [host], secretName: tlsSecret }] : undefined,
    },
    ctx,
  )
  return { service, ingress }
}

/* ---------------- ConfigMap ---------------- */

export interface ConfigMapRow {
  key?: string
  value?: string
}

export interface ConfigMapFormValues {
  name?: string
  items?: ConfigMapRow[]
  Description?: string
  LabelRows?: LabelRowIn[]
}

export function buildConfigMapPayload(
  values: ConfigMapFormValues,
  ctx: Ctx,
): CreateConfigMapPayload {
  const data = dataFromRows(values.items)
  const labels = labelsFromRows(values.LabelRows)
  const annotations = descAnnotation(values.Description)
  return {
    ClustName: ctx.cluster,
    Namespace: ctx.namespace,
    ConfigMap: {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: {
        name: values.name?.trim() ?? '',
        namespace: ctx.namespace,
        ...(labels ? { labels } : {}),
        ...(annotations ? { annotations } : {}),
      },
      data,
    },
  }
}

/** 请求体里嵌套的就是完整清单，YAML 模式直接取出 */
export function buildConfigMapManifest(values: ConfigMapFormValues, ctx: Ctx): Record<string, unknown> {
  return buildConfigMapPayload(values, ctx).ConfigMap as Record<string, unknown>
}

/* ---------------- Secret ---------------- */

export interface SecretFormValues {
  name?: string
  domain?: string
  username?: string
  password?: string
  passphrase?: string
  Description?: string
  LabelRows?: LabelRowIn[]
}

/** Agent 据此自建 kubernetes.io/dockerconfigjson，前端不嵌套 k8s 对象 */
export function buildDockerSecretPayload(values: SecretFormValues, ctx: Ctx): CreateDockerSecretPayload {
  const labels = labelsFromRows(values.LabelRows)
  const description = values.Description?.trim()
  return {
    ClustName: ctx.cluster,
    Name: values.name?.trim() ?? '',
    Namespace: ctx.namespace,
    Domain: values.domain?.trim() ?? '',
    UserName: values.username ?? '',
    Password: values.password ?? '',
    ...(description ? { Description: description } : {}),
    ...(labels ? { Labels: labels } : {}),
  }
}

/** 注意是 PassWord（W 大写）；没填口令就省略该键，Agent 用 X509Certificate2 解析 PFX */
export function buildTlsSecretPayload(
  values: SecretFormValues,
  base64Pfx: string | undefined,
  ctx: Ctx,
): CreateTlsSecretPayload {
  const passphrase = values.passphrase?.trim()
  const labels = labelsFromRows(values.LabelRows)
  const description = values.Description?.trim()
  return {
    ClustName: ctx.cluster,
    Name: values.name?.trim() ?? '',
    Namespace: ctx.namespace,
    Base64PfxFile: base64Pfx ?? '',
    ...(passphrase ? { PassWord: values.passphrase } : {}),
    ...(description ? { Description: description } : {}),
    ...(labels ? { Labels: labels } : {}),
  }
}

/** Secret 的 data 要求 base64；口令可能含中文，不能直接 btoa 原文 */
function base64Utf8(text: string): string {
  let bin = ''
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b)
  return btoa(bin)
}

/** 与 Agent 自建的 dockerconfigjson 内容一致（auths 下一层是 username/password） */
export function buildDockerSecretManifest(values: SecretFormValues, ctx: Ctx): Record<string, unknown> {
  const req = buildDockerSecretPayload(values, ctx)
  const config = JSON.stringify({
    auths: { [req.Domain]: { username: req.UserName, password: req.Password } },
  })
  const annotations = descAnnotation(req.Description)
  return {
    apiVersion: 'v1',
    kind: 'Secret',
    type: 'kubernetes.io/dockerconfigjson',
    metadata: {
      name: req.Name,
      namespace: req.Namespace,
      ...(req.Labels ? { labels: req.Labels } : {}),
      ...(annotations ? { annotations } : {}),
    },
    data: { '.dockerconfigjson': base64Utf8(config) },
  }
}

/**
 * PFX 只能由服务端用 X509Certificate2 解析，浏览器里给出待填的 PEM 模板。
 * 用 stringData 而不是 data，用户直接粘 PEM 明文即可，不必自己 base64。
 */
export function buildTlsSecretManifest(values: SecretFormValues, ctx: Ctx): Record<string, unknown> {
  const req = buildTlsSecretPayload(values, undefined, ctx)
  const annotations = descAnnotation(req.Description)
  return {
    apiVersion: 'v1',
    kind: 'Secret',
    type: 'kubernetes.io/tls',
    metadata: {
      name: req.Name,
      namespace: req.Namespace,
      ...(req.Labels ? { labels: req.Labels } : {}),
      ...(annotations ? { annotations } : {}),
    },
    stringData: { 'tls.crt': '', 'tls.key': '' },
  }
}

/* ---------------- PVC ---------------- */

export interface PvcFormValues {
  name?: string
  capacity?: number
  unit?: string
  accessModes?: string[]
  storageClassName?: string
  volumeName?: string
  Description?: string
  LabelRows?: LabelRowIn[]
}

export function buildPvcPayload(values: PvcFormValues, ctx: Ctx): CreatePvcPayload {
  const storage = values.capacity === undefined ? '' : `${values.capacity}${values.unit ?? ''}`
  const storageClassName = values.storageClassName?.trim()
  const volumeName = values.volumeName?.trim()
  const labels = labelsFromRows(values.LabelRows)
  const annotations = descAnnotation(values.Description)
  return {
    ClustName: ctx.cluster,
    Pvc: {
      apiVersion: 'v1',
      kind: 'PersistentVolumeClaim',
      // Agent 读的是 request.Pvc.NamespaceOrDefault()，清单里不带命名空间会落到 default
      metadata: {
        name: values.name?.trim() ?? '',
        namespace: ctx.namespace,
        ...(labels ? { labels } : {}),
        ...(annotations ? { annotations } : {}),
      },
      spec: {
        accessModes: values.accessModes ?? [],
        ...(storageClassName ? { storageClassName } : {}),
        ...(volumeName ? { volumeName } : {}),
        resources: { requests: { storage } },
      },
    },
  }
}

/** 请求体里嵌套的就是完整清单，YAML 模式直接取出 */
export function buildPvcManifest(values: PvcFormValues, ctx: Ctx): Record<string, unknown> {
  return buildPvcPayload(values, ctx).Pvc as Record<string, unknown>
}
