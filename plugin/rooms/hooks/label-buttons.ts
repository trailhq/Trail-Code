// Elements for a surface that draws a Button's label alone and wraps every row
// unless told not to (VS Code): the label becomes the words the button shows,
// not the longer ones for a screen reader, and a row stays one row.

type Props = Record<string, unknown>
type Draw = (props: Props) => unknown

// The words in what a Button holds; a picture's `alt` where it holds no words.
export function wordsIn(node: unknown): string[] {
  if (typeof node === 'string' || typeof node === 'number') return [String(node)]
  if (Array.isArray(node)) return node.flatMap(wordsIn)
  if (node === null || typeof node !== 'object') return []
  const { props, children } = node as { props?: { children?: unknown; alt?: string }; children?: unknown }
  const inside = wordsIn(children ?? props?.children)
  return inside.length || !props?.alt ? inside : [props.alt]
}

export function labelButtons<T extends { Box: unknown; Button: unknown }>(el: T): T {
  const { Box, Button } = el
  const PlainButton: Draw = props => h(Button as never, { ...props, label: wordsIn(props.children).join(' ') || props.label } as never)
  const PlainBox: Draw = ({ children, ...props }) => {
    const isRow = String(props.flexDirection ?? 'row').startsWith('row')
    const held = Array.isArray(children) ? children : [children]
    return h(Box as never, { ...(isRow ? { flexWrap: 'nowrap' } : {}), ...props } as never, ...(held as never[]))
  }
  return { ...el, Box: PlainBox, Button: PlainButton } as T
}
