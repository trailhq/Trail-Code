// Tool: verify.

import { text, fail } from "../context.mjs";
import { requireRoom } from "../houses.mjs";
import { startSignIn } from "../signin.mjs";

export function registerSignIn(tool) {
  tool(
    "verify",
    {
      description:
        "Sign in to this project's team room with GitHub, so teammates see which GitHub account each name belongs to, and so the user can join rooms that require it. " +
        "Returns a code for the user to enter on GitHub; show it to them. Use when the user asks to sign in or verify, or when a room says it requires GitHub sign-in.",
      inputSchema: {},
    },
    async () => {
      let room;
      try {
        room = requireRoom();
      } catch (err) {
        return fail(err.message);
      }
      try {
        return text(await startSignIn(room));
      } catch (err) {
        return fail(`Couldn't start GitHub sign-in: ${err.message}`);
      }
    },
  );
}
