// On a test version of Trail (`trail use test`), the line at the top of the
// pane that says so. Pressed, it opens what to try where, and the way back.
// The app never shows the notice a session starts with, so the pane says it.

import type { RenderElement } from 'claude-code'
import type { RoomView, TestVersion } from '../types'
import type { El } from './house-model'

const VERSION = /^\d+\.\d+\.\d+-test\.\d+$/
// Held to plain words, whatever printed the status: the titles are others'.
export function testVersionOf(raw: unknown): TestVersion | null {
  const t = raw as { version?: unknown; prs?: unknown } | null | undefined
  if (typeof t?.version !== 'string' || !VERSION.test(t.version)) return null
  const prs = (Array.isArray(t.prs) ? t.prs : []).flatMap((p: { number?: unknown; title?: unknown; relay?: unknown } | null) => {
    const title = typeof p?.title === 'string' ? p.title.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, 100) : ''
    return Number.isInteger(p?.number) && title ? [{ number: p!.number as number, title, relay: p!.relay === true }] : []
  })
  return { version: t.version, prs }
}

export type TestBar = { words: string; label: string; lines: { text: string; head?: true }[] }
export function testBar(view: RoomView | null, open: boolean): TestBar | null {
  const test = view && view.kind !== 'error' ? view.test : undefined
  if (!test) return null
  const words = `Test plugin ${test.version}`
  const list = (head: string, relay: boolean) => {
    const some = test.prs.filter(p => p.relay === relay)
    return some.length ? [{ text: head, head: true as const }, ...some.map(p => ({ text: `#${p.number} ${p.title}` }))] : []
  }
  return {
    words,
    label: open ? `${words}: hide what to try` : `${words}: show what to try`,
    lines: open ? [...list('Try only in trail-playground', true), ...list('Try in any project', false), { text: 'Back to the release: run trail use latest' }] : [],
  }
}

export function drawTestBar({ Box, Text, Button }: Pick<El, 'Box' | 'Text' | 'Button'>, graphic: boolean, bar: TestBar, toggle: () => void): RenderElement {
  return (
    <Box key="test-bar" flexDirection="column" flexShrink={0} {...(graphic ? { paddingX: 'sm' as const } : {})}>
      <Box flexDirection="row">
        <Button key="test-version" label={bar.label} plain onPress={toggle}>
          <Text size="footnote" weight="semibold" color="claude" wrap="truncate-end">{`${bar.words} ${bar.lines.length ? '▴' : '▾'}`}</Text>
        </Button>
      </Box>
      {bar.lines.map((l, i) => (
        <Text key={`test-line-${i}`} size="footnote" wrap="wrap" {...(l.head ? { weight: 'semibold' as const } : { dimColor: true })}>{l.text}</Text>
      ))}
    </Box>
  )
}
