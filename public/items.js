// What machines make. Every item of the game is known by its Chinese name (item-names.js, made by dev/items.mjs). Here
// are the words people use besides, and a few kinds that are no single item. The pictures in img/items/ are the
// inventory pictures of the Minecraft Wiki, which are Mojang's; each is named after the item's id.
import NAMES from './item-names.js';

// Name, the item whose picture it has, other words for it.
const KINDS = `
经验 experience_bottle 附魔 修复 练级|村民交易 villager_spawn_egg 交易所 村民|熔炼 furnace 熔炉组 烧东西|分类存放 chest 仓库 全物品分类 储存|远程传送 ender_eye 珍珠炮 传送
混凝土 white_concrete 水泥|混凝土粉末 white_concrete_powder 水泥|羊毛 white_wool 羊|地毯 white_carpet 刷地毯|染料 red_dye 颜色|花 poppy 花卉|原木 oak_log 木头 木材 树场|树苗 oak_sapling|树叶 oak_leaves`;
// Common ones first: among equals they are offered in this order, before all others.
const ALSO = `
铁锭 刷铁 铁傀儡|火药 苦力怕 烟花 TNT|沙子 刷沙 玻璃 混凝土|金粒 猪人塔 金锭|甘蔗 纸 糖 烟花|骨头 骷髅 骨粉|黑曜石 刷黑曜石|腐肉 僵尸|线 蜘蛛 丝 蜘蛛丝|箭 骷髅 弓箭|末影珍珠 小黑塔 末影人|潜影壳 潜影盒 潜影贝 盒子
圆石 刷石 石头|石头 刷石|红沙 刷沙|沙砾 刷沙 砾石 燧石 混凝土|TNT 炸药 炮|哭泣的黑曜石 重生锚|黏土球 粘土|蓝冰 冰船|雪球 雪|熔岩桶 岩浆 燃料|金锭 猪人塔|铜锭 溺尸|绿宝石 村民 交易 袭击|煤炭 燃料 凋灵骷髅|红石粉 红石 女巫|下界石英 石英|荧石粉 萤石 女巫|紫水晶碎片 紫水晶|下界合金碎片 残骸|骨粉 肥料
黏液球 史莱姆 粘液|岩浆膏 岩浆怪|烈焰棒 烈焰人|旋风棒 旋风人 风弹|恶魂之泪 恶魂|幻翼膜 幻翼|皮革 牛 书|羽毛 鸡|墨囊 鱿鱼|荧光墨囊 发光鱿鱼|海晶碎片 守卫者 海晶灯|海晶砂粒 守卫者 海晶灯|海绵 守卫者|三叉戟 溺尸|凋灵骷髅头颅 骷髅头|下界之星 凋灵 信标|不死图腾 袭击|不祥之瓶 袭击|树脂团 嘎枝
小麦 面包 农田|胡萝卜 农田|马铃薯 土豆 农田|西瓜 西瓜片|竹子 燃料 脚手架|仙人掌 绿色染料|海带 干海带 燃料|干海带块 燃料|可可豆 曲奇|下界疣 地狱疣 酿造 药水|蜂蜜瓶 蜜蜂|蜜脾 蜜蜂 蜡|鸡蛋 鸡|生牛肉 牛排 食物|生猪排 猪肉 食物|生鸡肉 食物|生羊肉 食物|生鳕鱼 鱼 食物|生鲑鱼 三文鱼 鱼 食物|河豚 鱼|金胡萝卜 食物
橡木原木 木头|云杉原木 木头|白桦原木 木头|丛林原木 木头|金合欢原木 木头|深色橡木原木 木头|红树原木 木头|樱花原木 木头|苍白橡木原木 木头|绯红菌柄 木头|诡异菌柄 木头|附魔书 村民 图书管理员|烟花火箭 烟花 鞘翅|铁轨 刷铁轨`;

const entries = (text) => text.trim().split(/[|\n]/).map((entry) => entry.split(' '));
const also = new Map(entries(ALSO).map(([name, ...words]) => [name, words]));
const named = new Map(NAMES.trim().split('\n').map((line) => { const [id, name] = line.split(' '); return [name, { name, id, also: also.get(name) ?? [] }]; }));
export const ITEMS = [...entries(KINDS).map(([name, id, ...words]) => ({ name, id, also: words })), ...[...also.keys()].map((name) => named.get(name)), ...[...named.values()].filter((item) => !also.has(item.name))];
const known = new Map(ITEMS.toReversed().map((item) => [item.name, item]));
/** Anything may be typed in; what is not known by name gets the picture of a barrel. */
export const itemOf = (name) => known.get(name) ?? { name, id: 'barrel', also: [] };

/** Some look just like others: waxed copper like the plain, infested stone like the sound one. */
export const pictureOf = (id) => (id === 'petrified_oak_slab' ? 'oak_slab' : id.endsWith('_banner_pattern') ? 'creeper_banner_pattern' : id.replace(/^(waxed|infested)_/, ''));
/** The picture, for beside a name: it says nothing by itself to a screen reader. */
export function icon(name, size) {
  const img = document.createElement('img');
  Object.assign(img, { className: 'item', alt: '', width: size, height: size, loading: document.prerendering ? 'eager' : 'lazy', decoding: 'async', src: new URL(`./img/items/${pictureOf(itemOf(name).id)}.png`, import.meta.url) });
  return img;
}

const search = ITEMS.map((item) => ({ item, name: item.name.toLowerCase(), words: item.also.join(' ').toLowerCase(), id: item.id.replaceAll('_', ' ') }));
/** Items that typed words may mean, the closest first. Chinese names, other words for them, and English ids are searched. */
export function guess(typed) {
  const s = typed.trim().toLowerCase().replaceAll('_', ' ');
  if (!s) return [];
  const parts = s.split(/\s+/);
  const rank = ({ name, words, id }) => {
    if (name === s) return 0;
    if (name.startsWith(s)) return 1;
    if (name.includes(s)) return 2;
    if (words.includes(s)) return 3;
    if (id === s || id.startsWith(s)) return 4;
    return parts.every((part) => name.includes(part) || words.includes(part) || id.includes(part)) ? 5 : 9;
  };
  return search.map((one) => [rank(one), one.item]).filter(([r]) => r < 9).sort(([a], [b]) => a - b).map(([, item]) => item);
}
