// A restart the app asks for by itself: your agent gets your clock, or a new list of tools. It takes half a minute.
// Nobody pressed a button for it, so nobody should trip over it: what needs your agent waits here until it is back.
let planned = null;
/** Does the restart, one at a time. `work` ends when your agent is back. */
export const quietly = (work) => (planned ||= Promise.resolve().then(work).finally(() => { planned = null; }));
export const waking = () => Boolean(planned);
export const settled = async () => { await planned?.catch(() => {}); };
