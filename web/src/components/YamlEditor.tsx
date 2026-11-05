import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { yaml } from '@codemirror/lang-yaml'
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, syntaxHighlighting } from '@codemirror/language'
import { highlightSelectionMatches } from '@codemirror/search'
import { Annotation, Compartment, EditorSelection, EditorState, StateEffect, StateField } from '@codemirror/state'
import { tags } from '@lezer/highlight'
import {
  Decoration,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
  rectangularSelection,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { Input, type InputRef } from 'antd'
import { CloseOutlined, DownOutlined, UpOutlined } from '@ant-design/icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

/** 行高固定，minRows / maxRows 才能直接换算成高度；换字体也要保持 CSS 里的 line-height 与它一致 */
const LINE_H = 18

/** 外部回传的 value 不要当成用户输入再抛回 onChange */
const externalChange = Annotation.define<boolean>()

const setMatchRanges = StateEffect.define<{ from: number; to: number }[]>()

const matchRanges = StateField.define<{ from: number; to: number }[]>({
  create: () => [],
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setMatchRanges)) return e.value
    return value
  },
})

const hitMark = Decoration.mark({ class: 'ks-yaml-hit' })
const hitOnMark = Decoration.mark({ class: 'ks-yaml-hit ks-yaml-hit-on' })

/** 命中区间按 React 算好的偏移贴色：文档可能已经比偏移更新，越界的一律丢掉 */
function buildHits(state: EditorState): DecorationSet {
  const len = state.doc.length
  const sel = state.selection.main
  const out: { from: number; to: number; deco: Decoration }[] = []
  for (const r of state.field(matchRanges)) {
    if (r.from < 0 || r.to > len || r.from >= r.to) continue
    out.push({ ...r, deco: r.from === sel.from && r.to === sel.to ? hitOnMark : hitMark })
  }
  out.sort((a, b) => a.from - b.from)
  return Decoration.set(out.map((r) => r.deco.range(r.from, r.to)), true)
}

const hitPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = buildHits(view.state)
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.transactions.some((tr) => tr.effects.some((e) => e.is(setMatchRanges))))
        this.decorations = buildHits(update.state)
    }
  },
  { decorations: (v) => v.decorations },
)

/** 配色只写 CSS 变量，明暗主题各自在 index.css 里改值，这里不跟着主题重建扩展 */
const yamlStyle = HighlightStyle.define([
  { tag: tags.definition(tags.propertyName), color: 'var(--ks-tok-key)' },
  { tag: tags.string, color: 'var(--ks-tok-str)' },
  { tag: tags.content, color: 'var(--ks-tok-str)' },
  { tag: tags.special(tags.string), color: 'var(--ks-tok-mark)' },
  { tag: tags.lineComment, color: 'var(--ks-tok-comment)', fontStyle: 'italic' },
  { tag: tags.labelName, color: 'var(--ks-tok-anchor)' },
  { tag: tags.typeName, color: 'var(--ks-tok-tag)' },
  { tag: tags.keyword, color: 'var(--ks-tok-key)' },
  { tag: [tags.separator, tags.punctuation, tags.squareBracket, tags.brace, tags.meta], color: 'var(--ks-tok-punct)' },
])

function escapeRe(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 偏移按 UTF-16 计，和 CodeMirror 的 doc 偏移同一套口径 */
function scan(text: string, term: string, caseSensitive: boolean) {
  if (!term) return []
  const re = new RegExp(escapeRe(term), caseSensitive ? 'g' : 'gi')
  const hits: { from: number; to: number }[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (!m[0]) {
      re.lastIndex++
      continue
    }
    hits.push({ from: m.index, to: m.index + m[0].length })
    if (hits.length >= 2000) break
  }
  return hits
}

interface Props {
  /** 可以不给：antd Form.Item 会自己注入 value / onChange */
  value?: string
  onChange?: (value: string) => void
  readOnly?: boolean
  minRows?: number
  maxRows?: number
  placeholder?: string
  className?: string
}

/** 活着的编辑器按挂载先后排队：焦点不在编辑区时，Ctrl+F 交给最后挂上的那个（弹窗里的） */
let editorSeq = 0
let liveEditors: number[] = []

/**
 * YAML 编辑器：语法高亮 + 行号/折叠 + Ctrl+F 就地搜索。
 * 搜索框钉在编辑区右上角、弹出即获焦，命中处整体贴色，Enter / Shift+Enter 逐条跳。
 */
export function YamlEditor({ value = '', onChange, readOnly, minRows = 16, maxRows = 26, placeholder: hint, className }: Props) {
  const myId = useRef(0)
  if (!myId.current) myId.current = ++editorSeq
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const inputRef = useRef<InputRef | null>(null)
  const lastEmitted = useRef(value)
  const onChangeRef = useRef(onChange)
  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])
  const [roCompartment] = useState(() => new Compartment())
  const [findOpen, setFindOpen] = useState(false)
  const [term, setTerm] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)

  const hits = useMemo(() => (findOpen ? scan(value, term, caseSensitive) : []), [findOpen, value, term, caseSensitive])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const view = new EditorView({
      parent: host,
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        dropCursor(),
        drawSelection(),
        rectangularSelection(),
        history(),
        foldGutter(),
        indentOnInput(),
        bracketMatching(),
        highlightSelectionMatches(),
        EditorState.allowMultipleSelections.of(true),
        EditorView.lineWrapping,
        yaml(),
        syntaxHighlighting(yamlStyle),
        matchRanges,
        hitPlugin,
        keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
        roCompartment.of(readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []),
        hint ? placeholder(hint) : [],
        EditorView.theme({
          '&': { minHeight: `${minRows * LINE_H}px`, maxHeight: `${maxRows * LINE_H}px` },
          '.cm-scroller': { overflow: 'auto' },
        }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged || update.transactions.some((tr) => tr.annotation(externalChange))) return
          const text = update.state.doc.toString()
          lastEmitted.current = text
          onChangeRef.current?.(text)
        }),
      ],
    })
    viewRef.current = view
    liveEditors.push(myId.current)
    return () => {
      liveEditors = liveEditors.filter((x) => x !== myId.current)
      view.destroy()
      viewRef.current = null
    }
    // 只在挂载时建实例：value / readOnly / onChange 后续都走各自的分派，不重建编辑器
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 外部改文本（打开弹窗后拉到数据、重置、切对象）才整篇替换；自己敲回来的不再回灌 */
  useEffect(() => {
    const view = viewRef.current
    if (!view || value === lastEmitted.current || view.state.doc.toString() === value) return
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, annotations: externalChange.of(true) })
    lastEmitted.current = value
  }, [value])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: roCompartment.reconfigure(readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []) })
  }, [readOnly, roCompartment])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: setMatchRanges.of(hits), annotations: externalChange.of(true) })
  }, [hits])

  /** 只在弹出的那一刻抢焦点并全选；挂在 term 上会让每敲一个字都把已输入的选没 */
  useEffect(() => {
    if (!findOpen) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [findOpen])

  const go = (index: number) => {
    const hit = hits[index]
    const view = viewRef.current
    if (!hit || !view) return
    view.dispatch({
      selection: { anchor: hit.from, head: hit.to },
      effects: EditorView.scrollIntoView(EditorSelection.range(hit.from, hit.to), { y: 'nearest', yMargin: 40 }),
      annotations: externalChange.of(true),
    })
  }

  /** 从当前选区末端往前/往后找下一条，找不到绕回另一端；拿 from 当基准会在同一条上打转 */
  const step = (dir: 1 | -1) => {
    const view = viewRef.current
    if (!view || !hits.length) return
    const sel = view.state.selection.main
    if (dir > 0) {
      const next = hits.findIndex((h) => h.from >= sel.to)
      go(next === -1 ? 0 : next)
    } else {
      let prev = -1
      for (let i = hits.length - 1; i >= 0; i--)
        if (hits[i].to <= sel.from) {
          prev = i
          break
        }
      go(prev === -1 ? hits.length - 1 : prev)
    }
  }

  const openFind = useCallback(() => {
    const view = viewRef.current
    const sel = view?.state.selection.main
    const selected = view && sel && !sel.empty ? view.state.sliceDoc(sel.from, sel.to) : ''
    if (selected && selected.length <= 80 && !selected.includes('\n')) setTerm(selected)
    if (findOpen) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
    setFindOpen(true)
  }, [findOpen])

  const closeFind = useCallback(() => {
    setFindOpen(false)
    setTerm('')
    viewRef.current?.focus()
  }, [])

  /** 抢在浏览器与 CodeMirror 之前接住 Ctrl+F：搜索框只属于这个编辑区 */
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented) return
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
        // 焦点不在编辑区时，只认最后挂上的那个（弹窗里的），其余放行给浏览器原生搜索
        if (!hostRef.current?.contains(e.target as Node) && liveEditors.at(-1) !== myId.current) return
        e.preventDefault()
        openFind()
        return
      }
      if (e.key === 'Escape' && findOpen) {
        e.preventDefault()
        // 不往上冒，否则 antd Modal 会把「关搜索」当成「关弹窗」
        e.stopPropagation()
        closeFind()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [findOpen, openFind, closeFind])

  return (
    <div className={`ks-yaml${className ? ` ${className}` : ''}`}>
      <div ref={hostRef} className="ks-yaml-editor" />
      {findOpen && (
        <div className="ks-yaml-find" role="search">
          <Input
            ref={inputRef}
            size="small"
            className="ks-yaml-find-input"
            value={term}
            placeholder="搜索"
            onChange={(e) => setTerm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                step(e.shiftKey ? -1 : 1)
              }
            }}
          />
          <span className={`ks-yaml-find-count${hits.length ? '' : ' ks-yaml-find-none'}`}>{hits.length ? `${hits.length} 处` : '无匹配'}</span>
          <button
            type="button"
            className={`ks-yaml-find-btn${caseSensitive ? ' ks-yaml-find-btn-on' : ''}`}
            title="区分大小写"
            aria-label="区分大小写"
            onClick={() => setCaseSensitive((v) => !v)}
          >
            Aa
          </button>
          <button type="button" className="ks-yaml-find-btn" title="上一处 (Shift+Enter)" aria-label="上一处" onClick={() => step(-1)}>
            <UpOutlined />
          </button>
          <button type="button" className="ks-yaml-find-btn" title="下一处 (Enter)" aria-label="下一处" onClick={() => step(1)}>
            <DownOutlined />
          </button>
          <button type="button" className="ks-yaml-find-btn" title="关闭 (Esc)" aria-label="关闭搜索" onClick={closeFind}>
            <CloseOutlined />
          </button>
        </div>
      )}
    </div>
  )
}

export default YamlEditor
