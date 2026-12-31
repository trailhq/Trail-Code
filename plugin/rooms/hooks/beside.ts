// Whether Coffeehouse's own plugin is on in this session too (see
// server/src/beside.mjs): then it runs the rooms and the pane, and these stay
// off. register.ts asks as the session starts, before anything here starts.
export const beside = { on: false }
