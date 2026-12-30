// The first line of a new chat: your name, the time of day, and not the same words every time.
import { app } from './app.js';

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const PARTS = {
  morning: [['Good morning, NAME.', 'Morning, NAME.', 'NAME, good morning.'], ['Where do you want to start?', 'What’s first today?', 'What can I take off your plate this morning?']],
  afternoon: [['Good afternoon, NAME.', 'Welcome back, NAME.', 'Hey, NAME.'], ['What are we working on?', 'What needs handling this afternoon?', 'What should we knock out next?']],
  evening: [['Good evening, NAME.', 'Evening, NAME.', 'Welcome back, NAME.'], ['What are we getting done tonight?', 'Anything to wrap up before tomorrow?', 'What’s on your mind?']],
  night: [['Working late, NAME?', 'Still at it, NAME?', 'Hey, NAME.'], ['What can I take off your plate?', 'What’s keeping you up?', 'Tell me what to handle.']],
};
export const partOfDay = (hour) => (hour < 5 || hour >= 22 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening');

/** Chosen once per visit, so the words don't change while you read them. The name may arrive a moment later. */
export function greeting(hour = new Date().getHours()) {
  const [hellos, asks] = PARTS[partOfDay(hour)]; const hello = pick(hellos); const ask = pick(asks);
  return () => {
    const name = (app.setup?.owner || app.me?.name || '').trim().split(/\s+/)[0];
    const line = name ? hello.replace('NAME', name) : hello.replace(/^NAME, (.)/, (_, c) => c.toUpperCase()).replace(', NAME', '');
    return { hello: line, ask: app.needs ? `${app.needs === 1 ? 'One thing is' : `${app.needs} things are`} waiting for your OK on Home.` : ask };
  };
}
