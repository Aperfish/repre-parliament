// Only trusted modules shipped in the image can opt in. Never scan routes, uploads or the data directory.
import { readdirSync } from 'node:fs';
import { isAsyncFunction } from 'node:util/types';
import { fail } from './input.js';

const files = readdirSync(new URL('.', import.meta.url), { withFileTypes: true })
  .filter((f) => f.isFile() && f.name.endsWith('.feature.js')).map((f) => f.name).sort();
const modules = await Promise.all(files.map(async (file) => (await import(`./${file}`)).default));

const label = (s) => typeof s === 'string' && s.trim().length > 0;
const reserved = new Set(['account', 'agent', 'console', 'helpers', 'import', 'keys', 'login', 'logout', 'password', 'session']);

export function registerFeatures(context, definitions = modules) {
  const { store, feed } = context;
  const readers = { state: store.state, listMachines: store.listMachines, readFeed: feed.read };
  const queries = new Map(), changes = new Map(), publicGet = new Map(), consolePost = new Map();
  const add = (map, name, value) => {
    if (map.has(name)) throw new Error(`Duplicate feature: ${name}`);
    map.set(name, value);
  };
  const route = (map, path, handler) => {
    if (!label(path) || !/^[a-z][a-z0-9-]*$/.test(path) || reserved.has(path)) throw new Error(`Invalid feature route: ${path}`);
    add(map, path, handler);
  };
  for (const def of definitions) {
    const { name, kind, run, fields = {} } = def;
    if (!label(name) || name.length > 64 || typeof run !== 'function' || !fields || typeof fields !== 'object' || Array.isArray(fields))
      throw new Error(`Invalid feature: ${name}`);
    if (kind === 'query') {
      if (!/^[a-z][a-z0-9_]*$/.test(name) || !label(def.title) || !label(def.description) || def.consolePost !== undefined)
        throw new Error(`Invalid query: ${name}`);
      const properties = {};
      for (const [key, description] of Object.entries(fields)) {
        if (!/^[a-z][a-z0-9_]*$/.test(key) || !label(description)) throw new Error(`Invalid query field: ${name}.${key}`);
        properties[key] = { type: 'string', description };
      }
      const read = (args) => {
        const params = {};
        for (const key of Object.keys(fields)) if (Object.hasOwn(args, key)) {
          if (typeof args[key] !== 'string') fail(`${key} 应为字符串`);
          params[key] = args[key];
        }
        return run(readers, params);
      };
      add(queries, name, { title: def.title, description: def.description, input: { type: 'object', properties, required: [] }, run: read });
      if (def.publicGet !== undefined) route(publicGet, def.publicGet, { read, headers: def.headers });
    } else if (kind === 'change') {
      // Rehearsal must complete synchronously, inside the journal's rollback transaction.
      if (!/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(name) || isAsyncFunction(run) || def.publicGet !== undefined)
        throw new Error(`Invalid change: ${name}`);
      for (const [key, field] of Object.entries(fields)) {
        if (!/^[a-z][a-z0-9_]*$/.test(key) || key === 'op' || !label(field?.say) || !['string', 'number', 'list', 'place'].includes(field.kind))
          throw new Error(`Invalid change field: ${name}.${key}`);
      }
      const apply = (args) => {
        const result = run({ store }, args);
        if (typeof result?.then === 'function') throw new Error(`Change must be synchronous: ${name}`);
        return result;
      };
      add(changes, name, { fields, apply });
      if (def.consolePost !== undefined) route(consolePost, def.consolePost, apply);
    } else throw new Error(`Unknown feature kind: ${name}`);
  }
  return { queries, changes, publicGet, consolePost };
}
