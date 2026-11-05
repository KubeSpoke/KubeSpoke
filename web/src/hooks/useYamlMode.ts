import { useState } from 'react'
import { toYaml } from '../utils/yaml'

type Manifests = Record<string, unknown>[] | string

/**
 * 「编辑 YAML」开关的状态：打开时按当前表单生成清单，关闭时丢弃文本。
 * 表单值由调用方持有，这里不碰，切回表单时原值还在。
 */
export function useYamlMode(build: () => Manifests) {
  const [on, setOn] = useState(false)
  const [text, setText] = useState('')

  const toggle = (next: boolean) => {
    if (next) {
      const built = build()
      setText(typeof built === 'string' ? built : built.map((m) => toYaml(m)).join('\n---\n'))
    }
    setOn(next)
  }

  const reset = () => {
    setOn(false)
    setText('')
  }

  return { on, text, setText, toggle, reset }
}
