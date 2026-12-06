import DOMPurify, { type Config } from 'dompurify'
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import css from 'highlight.js/lib/languages/css'
import go from 'highlight.js/lib/languages/go'
import xml from 'highlight.js/lib/languages/xml'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import yaml from 'highlight.js/lib/languages/yaml'
import MarkdownIt from 'markdown-it'
import type { MarkdownIt as MarkdownParser, RendererRule, StateBlock, StateInline, Token } from 'markdown-it'

// ---------------------------------------------------------------------------
// 代码高亮：只登记问答里常见的语言。围栏未闭合时不调用这里。
// ---------------------------------------------------------------------------

hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('json', json)
hljs.registerLanguage('python', python)
hljs.registerLanguage('bash', bash)
hljs.registerLanguage('sql', sql)
hljs.registerLanguage('yaml', yaml)
hljs.registerLanguage('markdown', markdown)
hljs.registerLanguage('java', java)
hljs.registerLanguage('go', go)
hljs.registerLanguage('css', css)
hljs.registerLanguage('xml', xml)

const HIGHLIGHT_ALIAS: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  javascript: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  typescript: 'typescript',
  json: 'json',
  py: 'python',
  python: 'python',
  sh: 'bash',
  shell: 'bash',
  bash: 'bash',
  zsh: 'bash',
  sql: 'sql',
  yml: 'yaml',
  yaml: 'yaml',
  md: 'markdown',
  markdown: 'markdown',
  java: 'java',
  go: 'go',
  golang: 'go',
  css: 'css',
  html: 'xml',
  htm: 'xml',
  xml: 'xml',
}

/** 围栏已闭合且语言在白名单内时，返回高亮后的 HTML；否则返回空串，交给解析器转义。 */
function highlightCode(code: string, lang: string): string {
  const name = HIGHLIGHT_ALIAS[lang.trim().toLowerCase()]
  if (!name) return ''
  try {
    return hljs.highlight(code, { language: name, ignoreIllegals: true }).value
  } catch {
    return ''
  }
}

// ---------------------------------------------------------------------------
// 解析器：GFM 表格和删除线用 markdown-it 默认预设。
// 引用角标优先于链接和加粗。图片关掉。链接只留 http、https、mailto。
// ---------------------------------------------------------------------------

const CITE = /^(?:\[(\d{1,2})\]|【(\d{1,2})】)/
const CALLOUT = /^(?:⚠️|⚠)/

interface CiteEnv {
  citeCount?: number
}

/** 行内规则：把 [1]、【1】收成角标 token。silent 为真时只探测，不写入 token。 */
function citeRule(state: StateInline, silent: boolean): boolean {
  const matched = CITE.exec(state.src.slice(state.pos))
  if (!matched) return false
  if (!silent) {
    const token = state.push('cite', '', 0)
    token.content = matched[0]
    token.meta = { n: Number(matched[1] ?? matched[2] ?? '') }
  }
  state.pos += matched[0].length
  return true
}

/** 角标渲染成按钮或普通文字。citeCount 是本条回答的引用条数，超出的编号不可点。 */
const renderCite: RendererRule = (tokens, idx, _options, env) => {
  const token = tokens[idx]
  const n = Number(token?.meta?.n)
  const count = typeof (env as CiteEnv | undefined)?.citeCount === 'number' ? (env as CiteEnv).citeCount ?? 0 : 0
  if (!Number.isInteger(n)) return escapeHtml(token?.content ?? '')
  const label = `[${n}]`
  if (n >= 1 && n <= count) return `<button type="button" class="cite-mark" data-cite="${n}">${label}</button>`
  return `<span class="cite-mark is-plain">${label}</span>`
}

/** 块规则：以 ⚠ 开头的一行做成提示，不并进前后段落。 */
function calloutRule(state: StateBlock, startLine: number, _endLine: number, silent: boolean): boolean {
  const pos = state.bMarks[startLine] + state.tShift[startLine]
  const text = state.src.slice(pos, state.eMarks[startLine])
  if (!CALLOUT.test(text)) return false
  if (silent) return true
  const open = state.push('callout_open', 'p', 1)
  open.attrSet('class', 'callout')
  open.map = [startLine, startLine + 1]
  const inline = state.push('inline', '', 0)
  inline.content = text
  inline.map = [startLine, startLine + 1]
  inline.children = []
  state.push('callout_close', 'p', -1)
  state.line = startLine + 1
  return true
}

/** 只允许 http、https、mailto。其它协议（含 javascript:）不能跳转。 */
function isSafeHref(href: string): boolean {
  const value = href.trim()
  if (/^https?:\/\//i.test(value)) return true
  if (/^mailto:/i.test(value)) return !/[\s<>]/.test(value)
  return false
}

function matchingLinkOpen(tokens: Token[], closeIdx: number): Token | undefined {
  let depth = 0
  for (let index = closeIdx; index >= 0; index -= 1) {
    const token = tokens[index]
    if (!token) continue
    if (token.type === 'link_close') depth += 1
    else if (token.type === 'link_open') {
      depth -= 1
      if (depth === 0) return token
    }
  }
  return undefined
}

/** 安全链接新窗口打开；不安全的链接改成普通文字，href 不进页面。 */
function applyLinks(md: MarkdownParser) {
  const openDefault = md.renderer.rules.link_open
  const closeDefault = md.renderer.rules.link_close
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    if (!token) return ''
    const href = String(token.attrGet('href') ?? '')
    if (!isSafeHref(href)) {
      token.meta = { ...(token.meta ?? {}), blocked: true }
      return '<span>'
    }
    token.attrSet('target', '_blank')
    token.attrSet('rel', 'noopener noreferrer')
    if (openDefault) return openDefault(tokens, idx, options, env, self)
    return self.renderToken(tokens, idx, options)
  }
  md.renderer.rules.link_close = (tokens, idx, options, env, self) => {
    if (matchingLinkOpen(tokens, idx)?.meta?.blocked === true) return '</span>'
    if (closeDefault) return closeDefault(tokens, idx, options, env, self)
    return self.renderToken(tokens, idx, options)
  }
}

/** 建一个解析器。highlight 为假时，代码围栏只转义，不着亮。 */
function createParser(highlight: boolean): MarkdownParser {
  const md = new MarkdownIt({
    html: false,
    linkify: false,
    breaks: true,
    highlight: highlight ? highlightCode : () => '',
  })
  md.disable('image')
  md.inline.ruler.before('emphasis', 'cite', citeRule)
  md.renderer.rules.cite = renderCite
  md.block.ruler.before('paragraph', 'callout', calloutRule, {
    alt: ['paragraph', 'blockquote', 'list'],
  })
  applyLinks(md)
  md.renderer.rules.table_open = () => '<div class="table-wrap"><table>\n'
  md.renderer.rules.table_close = () => '</table></div>\n'
  return md
}

const parserHighlight = createParser(true)
const parserPlain = createParser(false)

const SANITIZE: Config = {
  ALLOWED_TAGS: [
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'p',
    'br',
    'strong',
    'em',
    's',
    'del',
    'code',
    'pre',
    'ul',
    'ol',
    'li',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
    'blockquote',
    'hr',
    'a',
    'button',
    'span',
    'div',
  ],
  ALLOWED_ATTR: ['href', 'target', 'rel', 'class', 'data-cite', 'type', 'start'],
  ALLOW_DATA_ATTR: false,
}

/** 白名单消毒。输入解析器产出的 HTML，输出可放进页面的字符串。 */
function sanitize(html: string): string {
  const clean = DOMPurify.sanitize(html, SANITIZE)
  return typeof clean === 'string' ? clean : String(clean)
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// ---------------------------------------------------------------------------
// 流式切分：已收完的块进入 stable，末尾还可能继续长的留在 tail。
// 拼接后等于把 \r\n 换成 \n 的原文。
// ---------------------------------------------------------------------------

interface SourceLine {
  text: string
  /** 这一行在原文中的结束下标，不含换行符 */
  end: number
  /** 行尾已经有换行，才算这一行写完 */
  closed: boolean
}

interface Scan {
  closed: boolean
  /** 下一次从这一行接着看 */
  next: number
}

function sourceLines(src: string): SourceLine[] {
  const lines: SourceLine[] = []
  let start = 0
  for (let index = 0; index < src.length; index += 1) {
    if (src.charCodeAt(index) !== 10) continue
    lines.push({ text: src.slice(start, index), end: index, closed: true })
    start = index + 1
  }
  if (start < src.length) lines.push({ text: src.slice(start), end: src.length, closed: false })
  return lines
}

function afterLine(line: SourceLine): number {
  return line.closed ? line.end + 1 : line.end
}

function isHeading(text: string): boolean {
  return /^ {0,3}#{1,6}(?:\s|$)/.test(text)
}

function isHr(text: string): boolean {
  return /^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(text)
}

function isCallout(text: string): boolean {
  return CALLOUT.test(text.trim())
}

function isAtomic(text: string): boolean {
  return isHeading(text) || isHr(text) || isCallout(text)
}

function isQuoteLine(text: string): boolean {
  return /^ {0,3}>/.test(text)
}

function isListLine(text: string): boolean {
  return /^ {0,3}(?:[-+*]|\d{1,9}[.)])\s+\S/.test(text)
}

function isListContinuation(text: string): boolean {
  return /^(?: {2,}|\t)\S/.test(text)
}

function isIndentedCode(text: string): boolean {
  return /^(?: {4}|\t)\S/.test(text)
}

function fenceInfo(text: string): { char: string; len: number } | null {
  const matched = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text)
  if (!matched) return null
  const marker = matched[1] ?? ''
  const rest = matched[2] ?? ''
  if (marker.startsWith('`') && rest.includes('`')) return null
  const char = marker[0]
  if (!char) return null
  return { char, len: marker.length }
}

function isFenceOpen(text: string): boolean {
  return fenceInfo(text) !== null
}

function isFenceClose(text: string, open: { char: string; len: number }): boolean {
  const matched = /^ {0,3}([`~]+)\s*$/.exec(text)
  const marker = matched?.[1]
  if (!marker) return false
  return marker[0] === open.char && marker.length >= open.len
}

function isSetextUnderline(text: string): boolean {
  return /^ {0,3}(?:=+|-+)\s*$/.test(text)
}

function isHtmlBlock(text: string): boolean {
  return /^ {0,3}<(?:!--|\/?[A-Za-z])/.test(text)
}

function isTableTerminator(text: string): boolean {
  return isFenceOpen(text) || isHeading(text) || isHr(text) || isListLine(text) || isQuoteLine(text) || isCallout(text) || isHtmlBlock(text)
}

/** 像表行：以竖线开头，或至少两根竖线。句子里夹一根竖线不当成表。 */
function isTableLikeLine(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed.includes('|')) return false
  const pipes = trimmed.split('|').length - 1
  return trimmed.startsWith('|') || pipes >= 2
}

function escapedSplit(value: string): string[] {
  const result: string[] = []
  let pos = 0
  let escaped = false
  let lastPos = 0
  let current = ''
  while (pos < value.length) {
    const code = value.charCodeAt(pos)
    if (code === 124 && !escaped) {
      result.push(current + value.slice(lastPos, pos))
      current = ''
      lastPos = pos + 1
    } else if (code === 124 && escaped) {
      current += value.slice(lastPos, pos - 1)
      lastPos = pos
    }
    escaped = code === 92
    pos += 1
  }
  result.push(current + value.slice(lastPos))
  return result
}

/** 表头有几列。没有竖线时返回 0。 */
function headerCount(text: string): number {
  const trimmed = text.trim()
  if (!trimmed.includes('|')) return 0
  const parts = escapedSplit(trimmed)
  if (parts[0] === '') parts.shift()
  if (parts.length > 0 && parts[parts.length - 1] === '') parts.pop()
  return parts.length
}

/** 分隔行有几列。不像分隔行时返回 0。 */
function separatorCount(text: string): number {
  const trimmed = text.trim()
  if (trimmed.length < 2) return 0
  const first = trimmed.charCodeAt(0)
  if (first !== 124 && first !== 45 && first !== 58) return 0
  if (/[^|:\-\s]/.test(trimmed)) return 0
  const parts = trimmed.split('|')
  let count = 0
  for (let index = 0; index < parts.length; index += 1) {
    const cell = parts[index]?.trim() ?? ''
    if (!cell) {
      if (index === 0 || index === parts.length - 1) continue
      return 0
    }
    if (!/^:?-+:?$/.test(cell)) return 0
    count += 1
  }
  return count
}

function isTableStart(lines: SourceLine[], index: number): boolean {
  const header = lines[index]
  const separator = lines[index + 1]
  if (!header?.closed || !separator?.closed) return false
  const columns = headerCount(header.text)
  if (columns === 0) return false
  return separatorCount(separator.text) === columns
}

function isParagraphLine(lines: SourceLine[], index: number): boolean {
  const line = lines[index]
  if (!line?.closed || !line.text.trim()) return false
  const text = line.text
  if (isFenceOpen(text) || isAtomic(text) || isQuoteLine(text) || isListLine(text) || isIndentedCode(text)) return false
  if (isTableStart(lines, index)) return false
  if (isTableLikeLine(text)) {
    const next = lines[index + 1]
    if (next && !next.closed) return false
  }
  return true
}

function scanWhile(lines: SourceLine[], start: number, continues: (line: SourceLine, index: number) => boolean): Scan {
  let index = start
  while (index < lines.length) {
    const line = lines[index]
    if (!line?.closed) return { closed: false, next: start }
    if (!continues(line, index)) break
    index += 1
  }
  if (index === start) return { closed: false, next: start }
  const next = lines[index]
  if (!next?.closed) return { closed: false, next: start }
  return { closed: true, next: index }
}

function findFenceClose(lines: SourceLine[], start: number): number {
  const open = fenceInfo(lines[start]?.text ?? '')
  if (!open) return -1
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (!line?.closed) return -1
    if (isFenceClose(line.text, open)) return index
  }
  return -1
}

function scanTable(lines: SourceLine[], start: number): Scan {
  let index = start + 2
  while (index < lines.length) {
    const line = lines[index]
    if (!line?.closed) return { closed: false, next: start }
    if (!line.text.trim() || isTableTerminator(line.text)) break
    index += 1
  }
  const next = lines[index]
  if (!next?.closed) return { closed: false, next: start }
  return { closed: true, next: index }
}

function scanParagraph(lines: SourceLine[], start: number): Scan {
  let index = start
  while (index < lines.length) {
    const line = lines[index]
    if (!line?.closed) return { closed: false, next: start }
    if (!isParagraphLine(lines, index)) break
    const underline = lines[index + 1]
    if (underline && isSetextUnderline(underline.text)) {
      if (!underline.closed) return { closed: false, next: start }
      return { closed: true, next: index + 2 }
    }
    index += 1
  }
  if (index === start) return { closed: false, next: start }
  const next = lines[index]
  if (!next?.closed) return { closed: false, next: start }
  return { closed: true, next: index }
}

/** 从这一行开始认一个块。认不出或块还没收完时 closed 为假。 */
function scanBlock(lines: SourceLine[], index: number): Scan {
  const line = lines[index]
  if (!line) return { closed: false, next: index }
  if (isFenceOpen(line.text)) {
    const closeAt = findFenceClose(lines, index)
    if (closeAt < 0) return { closed: false, next: index }
    return { closed: true, next: closeAt + 1 }
  }
  if (isAtomic(line.text)) return { closed: true, next: index + 1 }
  if (isQuoteLine(line.text)) return scanWhile(lines, index, (item) => isQuoteLine(item.text))
  if (isListLine(line.text)) {
    return scanWhile(lines, index, (item, itemIndex) => {
      if (itemIndex === index) return isListLine(item.text)
      return isListLine(item.text) || isListContinuation(item.text)
    })
  }
  if (isIndentedCode(line.text)) return scanWhile(lines, index, (item) => isIndentedCode(item.text))
  if (isTableStart(lines, index)) return scanTable(lines, index)
  return scanParagraph(lines, index)
}

function findCut(src: string): number {
  const lines = sourceLines(src)
  let index = 0
  let cut = 0
  while (index < lines.length) {
    const line = lines[index]
    if (!line?.closed) return cut
    if (!line.text.trim()) {
      cut = afterLine(line)
      index += 1
      continue
    }
    const scan = scanBlock(lines, index)
    if (!scan.closed || scan.next <= index) return cut
    const last = lines[scan.next - 1]
    if (!last) return cut
    cut = afterLine(last)
    index = scan.next
  }
  return cut
}

/** 把回答切成已完成的前缀和还在增长的后缀。输入原文，输出两段，拼接后等于换行归一化的原文。 */
export function splitStable(content: string): { stable: string; tail: string } {
  const src = content.replace(/\r\n/g, '\n')
  const cut = findCut(src)
  return { stable: src.slice(0, cut), tail: src.slice(cut) }
}

// ---------------------------------------------------------------------------
// 输出：stable 用带高亮的解析器，未闭合围栏只补结束符、不着亮。
// 分隔行还没到齐的竖线行先放进等宽文本，避免被拆成段落。
// ---------------------------------------------------------------------------

function tailHasTable(tail: string): boolean {
  const lines = tail.split('\n')
  for (let index = 0; index < lines.length - 1; index += 1) {
    const header = lines[index] ?? ''
    const separator = lines[index + 1] ?? ''
    const columns = headerCount(header)
    if (columns > 0 && separatorCount(separator) === columns) return true
  }
  return false
}

/** 后缀还像半张表：每行都像表行，但分隔行还没写完。 */
function isPendingTable(tail: string): boolean {
  if (tailHasTable(tail)) return false
  const content = tail.replace(/\n$/, '').split('\n').filter((line) => line.trim())
  if (!content.length) return false
  return content.every((line) => isTableLikeLine(line))
}

/** 未闭合的围栏补上结束符，让流式过程中已经是代码块。open 为真时不要着亮。 */
function closeOpenFence(tail: string): { text: string; open: boolean } {
  const lines = tail.split('\n')
  let open: { char: string; len: number } | null = null
  for (const line of lines) {
    if (!open) {
      open = fenceInfo(line)
      continue
    }
    if (isFenceClose(line, open)) open = null
  }
  if (!open) return { text: tail, open: false }
  const closer = open.char.repeat(open.len)
  const text = tail.endsWith('\n') ? `${tail}${closer}\n` : `${tail}\n${closer}\n`
  return { text, open: true }
}

function renderPiece(source: string, citeCount: number, highlight: boolean): string {
  if (!source.trim()) return ''
  // markdown-it 的普通文字会吞掉【】，先换成 [n]，角标规则才认得到。代码块里不会再解析成按钮。
  const normalized = source.replace(/【(\d{1,2})】/g, '[$1]')
  const parser = highlight ? parserHighlight : parserPlain
  return sanitize(parser.render(normalized, { citeCount }))
}

function renderTail(tail: string, citeCount: number): string {
  if (!tail.trim()) return ''
  if (isPendingTable(tail)) {
    const shown = tail.endsWith('\n') ? tail.slice(0, -1) : tail
    return sanitize(`<pre class="pending-table">${escapeHtml(shown)}</pre>`)
  }
  const fence = closeOpenFence(tail)
  return renderPiece(fence.text, citeCount, !fence.open)
}

export interface MarkdownHtml {
  stableHtml: string
  tailHtml: string
}

/** 把整段回答渲染成两段 HTML。citeCount 决定哪些角标可以点。 */
export function renderMarkdown(content: string, citeCount: number): MarkdownHtml {
  const { stable, tail } = splitStable(content)
  return {
    stableHtml: renderPiece(stable, citeCount, true),
    tailHtml: renderTail(tail, citeCount),
  }
}
