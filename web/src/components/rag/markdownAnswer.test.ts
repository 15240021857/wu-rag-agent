import { describe, expect, it } from 'vitest'
import { renderMarkdown, splitStable } from './markdownAnswer'

function htmlOf(content: string, citeCount = 0) {
  const html = renderMarkdown(content, citeCount)
  return html.stableHtml + html.tailHtml
}

describe('splitStable', () => {
  it('半张表留在后缀，前面的段落留在前缀', () => {
    const src = '前文\n\n| 名称 | 数量 |\n| 苹果'
    const parts = splitStable(src)
    expect(parts.stable + parts.tail).toBe(src)
    expect(parts.stable).toContain('前文')
    expect(parts.tail.startsWith('| 名称')).toBe(true)
    expect(htmlOf(src)).toContain('pending-table')
    expect(htmlOf(src)).not.toContain('<table')
  })

  it('分隔行到齐后画成表格', () => {
    const src = '前文\n\n| 名称 | 数量 |\n| --- | --- |\n| 苹果 | 1 |\n'
    const html = htmlOf(src)
    expect(html).toContain('<table')
    expect(html).toContain('苹果')
    expect(html).not.toContain('pending-table')
  })

  it('后面已经换段时，表格进入前缀', () => {
    const src = '前文\n\n| 名称 | 数量 |\n| --- | --- |\n| 苹果 | 1 |\n\n结束\n'
    const parts = splitStable(src)
    expect(parts.stable).toContain('| 苹果 | 1 |')
    expect(parts.tail).toContain('结束')
    expect(renderMarkdown(src, 0).stableHtml).toContain('<table')
  })
})

describe('renderMarkdown', () => {
  it('未闭合的代码围栏不影响前面的段落，也不着亮', () => {
    const src = '前面一段。\n\n```js\nconst n = 1'
    const parts = splitStable(src)
    expect(parts.stable + parts.tail).toBe(src)
    expect(parts.stable).toContain('前面一段')
    expect(parts.tail.startsWith('```')).toBe(true)
    const html = renderMarkdown(src, 0)
    expect(html.stableHtml).toContain('前面一段')
    expect(html.stableHtml).not.toContain('const n')
    expect(html.tailHtml).toContain('<pre')
    expect(html.tailHtml).toContain('const n')
    expect(html.tailHtml).not.toContain('hljs-keyword')
  })

  it('围栏闭合后给代码着亮', () => {
    const src = '前面一段。\n\n```js\nconst n = 1\n```\n'
    const html = htmlOf(src)
    expect(html).toContain('hljs-keyword')
    expect(html).toContain('const')
  })

  it('引用在范围内是按钮，超出的是普通文字', () => {
    const html = htmlOf('见 [1] 和 【2】。', 1)
    expect(html).toContain('<button type="button" class="cite-mark" data-cite="1">')
    expect(html).toContain('class="cite-mark is-plain"')
    expect(html).not.toContain('data-cite="2"')
  })

  it('去掉不安全链接的跳转，保留 https 链接', () => {
    const blocked = htmlOf('[点我](javascript:alert(1))')
    expect(blocked).not.toContain('<a ')
    expect(blocked).not.toContain('href="javascript')
    expect(blocked).toContain('点我')

    const ftp = htmlOf('[文件](ftp://example.com/a)')
    expect(ftp).not.toContain('<a ')
    expect(ftp).not.toContain('ftp://')
    expect(ftp).toContain('文件')

    const safe = htmlOf('[文档](https://example.com/a)')
    expect(safe).toContain('<a ')
    expect(safe).toContain('href="https://example.com/a"')
    expect(safe).toContain('target="_blank"')
    expect(safe).toContain('rel="noopener noreferrer"')
  })

  it('原文里的 script 被转义', () => {
    const html = htmlOf('你好 <script>alert(1)</script>')
    expect(html).not.toContain('<script')
    expect(html).toContain('&lt;script&gt;')
  })

  it('不渲染图片', () => {
    expect(htmlOf('![图](https://example.com/a.png)')).not.toContain('<img')
  })
})
