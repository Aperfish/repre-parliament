export default {
  kind: 'change', name: 'faction.add', consolePost: 'factions',
  fields: {
    name: { kind: 'string', say: '名称', must: true },
    color: { kind: 'string', say: '#RRGGBB', must: true },
    description: { kind: 'string', say: '说明，400 字内' },
  },
  run: ({ store }, args) => ({ id: store.addFaction(args) }),
};
