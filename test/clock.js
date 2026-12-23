// Lets time pass at once, since much of what the extension does waits for a
// pause in typing.  Require it before the extension sets a timer.

const { mock } = require("node:test");
const { setImmediate: turn } = require("node:timers/promises");

mock.timers.enable({ apis: ["setTimeout"] });

/** Runs all that is due in this time, and what waits for it. */
async function sleep(ms) {
  mock.timers.tick(ms);
  await turn();
}

module.exports = { sleep };
