import assert from 'node:assert/strict';
import test from 'node:test';
import { foundersIn } from '../public/founders.js';

const intro = '原本是研讨会|游戏(开发)部|安芸（自由）市的三镇联合';
const find = (text, ...names) => foundersIn(text, names.map((name) => ({ name }))).map((f) => f.name);

test('town founders use the current faction names in the order of the introduction', () => {
  assert.deepEqual(find(intro, '安芸自由市', '研讨会', 'TSL', '游戏开发部'), ['研讨会', '游戏开发部', '安芸自由市']);
});

test('short and full faction names can coexist without repeats', () => {
  assert.deepEqual(find(intro + '，研讨会', '游戏部', '安芸市', '研讨会'), ['研讨会', '游戏部', '安芸市']);
  assert.deepEqual(find(intro, '安芸市', '研讨会', '游戏开发部'), ['研讨会', '游戏开发部', '安芸市']);
  assert.deepEqual(find('没有提到创始组织', '研讨会', '游戏部'), []);
});
