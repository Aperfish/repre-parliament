/** The town introduction uses optional name parts, e.g. 游戏(开发)部.
 * Match both spellings, keeping the order of the introduction, not the roster. */
export function foundersIn(intro, factions) {
  const found = new Set();
  for (const part of intro.split(/[|｜、，。]/)) {
    const full = part.replace(/[()（）]/g, '');
    const short = part.replace(/[(（][^)）]*[)）]/g, '');
    const mentions = [];
    for (const faction of factions) {
      const at = full.indexOf(faction.name);
      const index = at < 0 ? short.indexOf(faction.name) : at;
      if (index >= 0) mentions.push({ faction, index });
    }
    for (const { faction } of mentions.sort((a, b) => a.index - b.index)) found.add(faction);
  }
  return [...found];
}
