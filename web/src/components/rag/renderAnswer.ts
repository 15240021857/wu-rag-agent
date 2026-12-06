const HEADING = /^#{1,6}\s+(\S.*)$/

const SUPERSCRIPTS: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
}

// 取出正文开头连续的 Markdown 标题，最多 5 条。输入原文，输出标题文字。
export function leadingHeadings(content: string): string[] {
  const headings: string[] = []
  for (const line of content.replace(/\r\n/g, '\n').split('\n')) {
    const match = HEADING.exec(line.trim())
    if (match?.[1]) {
      headings.push(match[1].trim())
      continue
    }
    if (!line.trim() && !headings.length) continue
    break
  }
  return headings.slice(0, 5)
}

// 去掉开头的标题行，留下条款正文。输入原文，输出给引用抽屉看的纯文本。
export function clauseBody(content: string): string {
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  let index = 0
  let seenHeading = false
  while (index < lines.length) {
    const line = lines[index] ?? ''
    if (!line.trim()) {
      if (seenHeading) break
      index += 1
      continue
    }
    if (HEADING.test(line.trim())) {
      seenHeading = true
      index += 1
      continue
    }
    break
  }
  const body = seenHeading ? lines.slice(index).join('\n').trim() : content
  return displayClause(body || content)
}

function displayClause(content: string) {
  return content
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<sup>\s*([^<]*)\s*<\/sup>/gi, (_, inner: string) => toSuperscript(inner))
    .replace(/<\/?(?:sub|p|div|span|b|strong|em|i)\b[^>]*>/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .trim()
}

function toSuperscript(value: string) {
  return [...value].map((char) => SUPERSCRIPTS[char] ?? char).join('')
}
