import assert from 'node:assert/strict';
import test from 'node:test';
import { streamAnswer, tabArrow } from '../src/api.js';

function eventStream(text, size) {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({
    start(controller) {
      for (let start = 0; start < bytes.length; start += size) controller.enqueue(bytes.slice(start, start + size));
      controller.close();
    },
  }));
}

test('reads progress and the verified answer even when Cyrillic is split across chunks', async (context) => {
  const answer = { answer: 'Ответ', sources: [{ path: 'source.py', start_line: 2, end_line: 3 }] };
  const stages = [];
  context.mock.method(globalThis, 'fetch', async () => eventStream(
    `event: stage\ndata: {"stage":"searching"}\n\nevent: done\ndata: ${JSON.stringify(answer)}\n\n`, 1,
  ));
  const result = await streamAnswer('http://127.0.0.1/question/stream', { question: 'Вопрос' }, (stage) => stages.push(stage));
  assert.deepEqual(result, answer);
  assert.deepEqual(stages, ['searching']);
});

test('treats a server error and an interrupted stream as distinct failures', async (context) => {
  const replies = [
    eventStream('event: error\ndata: {"message":"Ollama недоступна"}\n\n', 7),
    eventStream('event: stage\ndata: {"stage":"verifying"}\n\n', 13),
  ];
  context.mock.method(globalThis, 'fetch', async () => replies.shift());
  const answer = () => streamAnswer('http://127.0.0.1/question/stream', {}, () => {});
  await assert.rejects(answer, /Ollama недоступна/);
  await assert.rejects(answer, /Связь с сервером прервалась/);
});

test('tab navigation wraps and changes focus without activating the other group', () => {
  const tabs = ['code', 'graph'];
  const calls = [];
  tabArrow({ key: 'ArrowLeft', preventDefault() { calls.push('prevented'); },
    currentTarget: { querySelectorAll: () => tabs.map((tab) => ({ focus: () => calls.push(`focus:${tab}`) })) } },
  tabs, 'code', (tab) => calls.push(`select:${tab}`));
  assert.deepEqual(calls, ['prevented', 'select:graph', 'focus:graph']);
});
