// What a person presses first to reach a control that isn't drawn yet: More on
// an opened row, for what is rarely needed (hooks/house-items.ts).
export const firstTo = (key: string): string | null => {
  const more = /^(td-.+)-(share|link|unshare|give|move|delete|thread|hide)$/.exec(key)
  return more ? `${more[1]}-menu` : null
}
