import assert from 'node:assert/strict';
import test from 'node:test';
import { createAgent } from '../server/agent.js';
import { registerFeatures } from '../server/features.js';

const context = { store: { state: () => ({ count: 3 }) }, feed: {} };
const query = {
  kind: 'query', name: 'sample', fields: { keyword: '关键词' }, title: '测试查询', description: '测试自动注册',
  run: (readers, params) => {
    assert.equal(readers.store, undefined);
    return { ...readers.state(), ...params };
  },
};
const change = { kind: 'change', name: 'sample.add', fields: { count: { kind: 'number', say: '数量', must: true } }, run: () => {} };
const agentFor = (...defs) => createAgent({ ...context, features: registerFeatures(context, defs) });

test('feature definitions generate the schema, dispatch and preview instructions without opening web routes', async () => {
  const features = registerFeatures(context, [query, change]);
  assert.equal(features.publicGet.size + features.consolePost.size, 0);
  const agent = createAgent({ ...context, features });
  const tools = agent.describe(false).tools;
  assert.deepEqual(tools.find((t) => t.name === 'sample').inputSchema.properties.keyword, { type: 'string', description: '关键词' });
  assert.match(tools.find((t) => t.name === 'preview_changes').description, /sample\.add：count\*/);
  const reader = { key: 'reader', write: false };
  assert.deepEqual(await agent.call('sample', { keyword: '测试', extra: true }, reader), { result: { count: 3, keyword: '测试' } });
  assert.equal((await agent.call('sample', { keyword: 1 }, reader)).error.code, 'INVALID_ARGUMENT');
  assert.equal((await agent.call('sample.add', {}, { write: true })).error.code, 'NOT_FOUND');
  const preview = await agent.call('preview_changes', { operations: [{ op: 'sample.add' }], note: '测试' }, reader);
  assert.match(preview.error.message, /缺少“count”/);
});

test('feature registration rejects duplicate names, sensitive paths and asynchronous writes', () => {
  assert.throws(() => agentFor(query, query), /Duplicate feature/);
  assert.throws(() => agentFor({ ...query, name: 'apply_changes' }), /Duplicate tool/);
  assert.throws(() => agentFor({ ...change, name: 'member.add' }), /Duplicate operation/);
  assert.throws(() => agentFor({ ...query, publicGet: 'keys' }), /Invalid feature route/);
  assert.throws(() => agentFor({ ...change, consolePost: 'password' }), /Invalid feature route/);
  assert.throws(() => agentFor({ ...change, publicGet: 'sample' }), /Invalid change/);
  assert.throws(() => agentFor({ ...change, run: async () => {} }), /Invalid change/);
  assert.throws(() => agentFor({ ...change, fields: { amount: { kind: 'typo', say: '数量' } } }), /Invalid change field/);
});
