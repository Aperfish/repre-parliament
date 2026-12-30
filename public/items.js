// What machines make: names as in the game, other words people search for, and a small drawing of each.
const SHAPES = { // [path, tone]: 0 the colour itself, 1 lighter, -1 darker, 2 nearly white, -2 nearly black
  cube: [['M12 2.5 21 7V17L12 21.5 3 17V7Z', 0], ['M12 2.5 21 7 12 11.5 3 7Z', 1], ['M21 7V17L12 21.5V11.5Z', -1]],
  log: [['M12 2.5 21 7V17L12 21.5 3 17V7Z', 0], ['M12 2.5 21 7 12 11.5 3 7Z', 2], ['M12 5 16 7 12 9 8 7Z', 0], ['M21 7V17L12 21.5V11.5Z', -1]],
  ingot: [['M7 7 15 4 22 14 10 20 2 16Z', 0], ['M7 7 15 4 18.5 9 10 12.5Z', 1], ['M18.5 9 22 14 10 20 10 12.5Z', -1]],
  nugget: [['M8 8 14 6 18 11 16 16 10 18 6 13Z', 0], ['M8 8 14 6 12 12 6 13Z', 1], ['M18 11 16 16 10 18 12 12Z', -1]],
  powder: [['M12 6 17 11 22 19H2L7 11Z', 0], ['M12 6 7 11 2 19H8L11 12Z', 1], ['M17 11 22 19H15Z', -1], ['M5 5H7V7H5ZM17 4H19V6H17Z', 0]],
  ball: [['M8 3H16L21 8V16L16 21H8L3 16V8Z', 0], ['M8 3H16L12 9 6 13 3 8Z', 1], ['M21 8V16L16 21H8L18 15Z', -1]],
  gem: [['M7 4H17L22 10 12 21 2 10Z', 0], ['M7 4H17L22 10H2Z', 1], ['M22 10 12 21 15 10Z', -1]],
  shard: [['M13 2 18 9 15 22 7 15Z', 0], ['M13 2 12 13 7 15Z', 1], ['M18 9 15 22 12 13Z', -1]],
  rod: [['M17 2 22 7 7 22 2 17Z', 0], ['M17 2 19.5 4.5 4.5 19.5 2 17Z', 1]],
  cane: [['M4 5H8V22H4ZM10 2H14V22H10ZM16 7H20V22H16Z', 0], ['M4 5H6V22H4ZM10 2H12V22H10ZM16 7H18V22H16Z', 1], ['M4 12H8V13.5H4ZM10 9H14V10.5H10ZM10 16H14V17.5H10ZM16 14H20V15.5H16Z', -1]],
  bone: [['M5 2 9 4 9 7.5 16.5 15H20L22 19 19 20 18 22.5 15 20V16.5L7.5 9H4L2 5 5 5Z', 0], ['M9 7.5 16.5 15 15 16.5 7.5 9Z', 1]],
  shell: [['M12 3 20 8 22 17 12 21 2 17 4 8Z', 0], ['M12 3 12 21 2 17 4 8Z', 1], ['M3 12 12 16 21 12V14.5L12 18.5 3 14.5Z', -1]],
  plant: [['M11 22V12L4 9 4 3 11 7 12 2 13 7 20 3 20 9 13 12V22Z', 0], ['M11 12 4 9 4 3 11 7Z', 1], ['M13 12 20 9 20 3 13 7Z', -1]],
  meat: [['M6 7 12 3 20 5 21 13 14 19 8 16Z', 0], ['M6 7 12 3 14 9 8 16Z', 1], ['M8 16 11 18 6 22 5 20 2 19Z', 2]],
  fish: [['M2 12 8 6 15 8 22 4 20 12 22 20 15 16 8 18Z', 0], ['M2 12 8 6 15 8 12 12Z', 1], ['M6 10H8V12H6Z', -2]],
  mushroom: [['M2 13 6 5H18L22 13Z', 0], ['M2 13 6 5H12L9 13Z', 1], ['M9 13H15V21H9Z', 2]],
  drop: [['M12 2 19 12 17 20H7L5 12Z', 0], ['M12 2 12 20H7L5 12Z', 1]],
  feather: [['M21 3 20 11 11 18 5 19 6 13 13 5Z', 0], ['M21 3 6 13 13 5Z', 1], ['M20 4 21 3 4 22 2.5 20.5Z', -1]],
  thread: [['M4 3H20V6L9 9H20V12L9 15H20V21H4V18H15L4 15V12L15 9 4 6Z', 0]],
  book: [['M4 3H20V21H4Z', 0], ['M4 3H8V21H4Z', -1], ['M11 7H17V10H11Z', 2]],
  bottle: [['M9 2H15V8L20 13V22H4V13L9 8Z', 0], ['M9 2H15V5H9Z', -1], ['M9 8 4 13V22H8V13Z', 1]],
  rocket: [['M12 1 17 7V17H7V7Z', 0], ['M12 1 7 7V17H11Z', 1], ['M10 17H12V23H10Z', -1]],
  arrow: [['M14 2H22V10L19 7.5 6 21 3 18 16.5 5Z', 0], ['M3 15 3 21H9L6 21 3 18Z', -1]],
  star: [['M12 1 15 9 23 12 15 15 12 23 9 15 1 12 9 9Z', 0], ['M12 1 12 12 1 12 9 9Z', 1]],
  egg: [['M12 2 18 10 18 17 14 21H10L6 17V10Z', 0], ['M12 2 6 10V17L10 13Z', 1]],
  ring: [['M12 1 21 6V18L12 23 3 18V6ZM12 6 7.5 8.5V15.5L12 18 16.5 15.5V8.5Z', 0], ['M12 6 16.5 8.5V15.5L12 18 7.5 15.5V8.5Z', -2]],
  crate: [['M3 5H21V20H3Z', 0], ['M3 5H21V9H3Z', 1], ['M10 8H14V12H10Z', -2]],
};
const [ICE, WOOD, LEAF, STONE] = ['#8fc4ef', '#8a6238', '#5c9440', '#8b8f90'];
const LIST = `
沙子 cube #dccb94 刷沙 玻璃 混凝土|红沙 cube #bf672a 刷沙|沙砾 cube #857f7c 刷沙 砾石 燧石 混凝土|混凝土粉末 cube #d9dcdd 混凝土|混凝土 cube #c8cccd|TNT cube #d7402b 炸药 炮
圆石 cube ${STONE} 刷石 石头|石头 cube #9a9d9d 刷石|深板岩 cube #55555b|玄武岩 cube #5d5d66|黑石 cube #35303a|黑曜石 cube #2f2147|哭泣的黑曜石 cube #5b1fb0 重生锚|下界岩 cube #7a3232|灵魂沙 cube #5a4537|末地石 cube #dfe2a8|滴水石锥 shard #8a6c5e|泥土 cube #8a5f3f|泥巴 cube #4a464a|苔藓块 cube #63762f|黏土球 ball #a5abb8 粘土
冰 cube ${ICE}|浮冰 cube #7ab0ea|蓝冰 cube #5d92ec 冰船|雪球 ball #eef5f6 雪|岩浆 cube #e8721c 熔岩 燃料
铁锭 ingot #d5d6d5 刷铁 铁傀儡 铁|金锭 ingot #f2c83a 金 猪人塔|金粒 nugget #f2c83a 金 猪人塔 金锭|铜锭 ingot #d2714f 铜 溺尸|钻石 gem #4fdcd4|绿宝石 gem #2fc25b 村民 交易 袭击|煤炭 nugget #3a3a3c 煤 燃料 凋灵骷髅|红石粉 powder #d8180c 红石 女巫|青金石 nugget #2c56b8|下界石英 shard #ece6df 石英|荧石粉 powder #f0bd55 荧石 萤石 女巫|紫水晶碎片 shard #a678e8 紫水晶|下界合金碎片 nugget #6a4c40 下界合金 残骸
火药 powder #74787a 苦力怕 烟花 TNT|骨头 bone #e6e2cf 骷髅 骨粉|骨粉 powder #ecebe2 肥料|腐肉 meat #a2562f 僵尸|线 thread #dfe4e5 蜘蛛 丝|箭 arrow #a98f6c 骷髅|蜘蛛眼 ball #a3202e|末影珍珠 ball #1f8f7c 小黑塔 末影人 珍珠|黏液球 ball #79c05a 史莱姆 粘液|岩浆膏 ball #e39a34 岩浆怪|烈焰棒 rod #f0a21d 烈焰人|旋风棒 rod #9aa6e4 旋风人 风弹|恶魂之泪 drop #d6e4e4 恶魂|幻翼膜 feather #cfc6a5 幻翼|潜影壳 shell #9a6a9a 潜影盒 潜影贝 盒子|皮革 crate #b4683a 牛 书|兔子皮 crate #c49a6c|羽毛 feather #eceeee 鸡|墨囊 drop #38384a 鱿鱼|荧光墨囊 drop #2fc6b4 发光鱿鱼|海晶碎片 shard #6fb3a3 守卫者 海晶灯|海晶砂粒 powder #bfe0d6 守卫者 海晶灯|海绵 cube #cfc84a 守卫者|鹦鹉螺壳 shell #dfc9b8|三叉戟 arrow #3f9a90 溺尸|凋灵骷髅头颅 cube #3b3b3b 凋灵 骷髅头|下界之星 star #f3f6ea 凋灵 信标|不死图腾 star #ecc04a 图腾 袭击|不祥之瓶 bottle #55707a 袭击|树脂团 nugget #ec7a22 嘎枝|犰狳鳞甲 shell #b58880|海龟鳞甲 shell #4bb04b
小麦 plant #d9b84a 面包 农田|胡萝卜 rod #ec8a1f 农田|马铃薯 nugget #d9b25a 土豆 农田|甜菜根 ball #a5333a|西瓜 cube #5fa032 西瓜片|南瓜 cube #dd8424|甘蔗 cane #8fc764 纸 糖 烟花|竹子 cane #6fa52e 燃料 脚手架|仙人掌 cube #4f8f38 绿色染料|海带 cane #4c8a3a 干海带 燃料|干海带块 cube #35422a 燃料|海泡菜 cane #7f9a3a|可可豆 nugget #94562c 曲奇|甜浆果 plant #c02a30|发光浆果 plant #e09a3a|下界疣 mushroom #a52a30 地狱疣 酿造 药水|绯红菌 mushroom #b02c2c|诡异菌 mushroom #25a08c|棕色蘑菇 mushroom #a98263|红色蘑菇 mushroom #d8352c|紫颂果 ball #9a6f9a|苹果 ball #d8302c|蜂蜜瓶 bottle #eda32a 蜜蜂|蜜脾 cube #eda32a 蜜蜂 蜡|鸡蛋 egg #e6d3ae|羊毛 cube #eceeee 羊|染料 powder #c24fb0 颜色|花 plant #e06a8c 染料|树苗 plant ${LEAF}|树叶 cube ${LEAF}
牛肉 meat #b03a34 牛排 熟牛肉 食物|猪肉 meat #e58c86 猪排 食物|鸡肉 meat #e8c2a0 食物|羊肉 meat #c8503f 食物|鳕鱼 fish #b89a6e 鱼 食物|鲑鱼 fish #c2483c 鱼 食物|河豚 fish #e8c02e 鱼|金苹果 ball #f2c83a|金胡萝卜 rod #f2c83a 食物
橡木 log ${WOOD} 木头 原木|云杉木 log #5b3d20 木头 原木|白桦木 log #d6d3c4 木头 原木|丛林木 log #6d5228 木头 原木|金合欢木 log #6a625a 木头 原木|深色橡木 log #463219 木头 原木|红树木 log #6b3327 木头 原木|樱花木 log #4a2732 木头 原木|苍白橡木 log #a9a09e 木头 原木|绯红菌柄 log #7b3552 木头|诡异菌柄 log #35706e 木头|木棍 rod ${WOOD}
经验 ball #a6e02e 附魔 修复 练级|附魔书 book #a23bb5 村民 图书管理员|村民交易 star #a9744f 交易所 村民|烟花火箭 rocket #d8443a 烟花 鞘翅|铁轨 thread #a58d6a 刷铁轨|地毯 cube #e2e5e5 刷地毯 燃料|熔炼 cube #6f6f72 熔炉 烧东西 熔炉组|分类存放 crate ${WOOD} 仓库 全物品分类 储存|远程传送 ring #1fb8a4 珍珠炮 传送`;

export const ITEMS = LIST.trim().split(/[|\n]/).map((entry) => { const [name, shape, color, ...also] = entry.split(' '); return { name, shape, color, also }; });
const known = new Map(ITEMS.map((item) => [item.name, item]));
export const itemOf = (name) => known.get(name) ?? { name, shape: 'crate', color: '#8d999d', also: [] };

const SVG = 'http://www.w3.org/2000/svg';
const TONES = { 1: ['#fff', 0.3], '-1': ['#000', 0.24], 2: ['#f6efdf', 0.85], '-2': ['#0b0f10', 0.75] };
/** The drawing, for beside a name: it says nothing by itself to a screen reader. */
export function icon(name, size = 28) {
  const { shape, color } = itemOf(name);
  const svg = document.createElementNS(SVG, 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, class: 'item', 'aria-hidden': 'true' })) svg.setAttribute(key, value);
  for (const [d, tone] of SHAPES[shape]) {
    const path = document.createElementNS(SVG, 'path');
    const [fill, opacity] = TONES[tone] ?? [color, 1];
    for (const [key, value] of Object.entries({ d, fill, 'fill-opacity': opacity, 'fill-rule': 'evenodd', ...(tone === 0 && { stroke: '#0b0f10', 'stroke-opacity': 0.4, 'stroke-width': 0.8, 'stroke-linejoin': 'bevel' }) })) path.setAttribute(key, value);
    svg.append(path);
  }
  return svg;
}
/** Items a typed word may mean, the closest first. */
export function guess(typed, max = 8) {
  const s = typed.trim().toLowerCase();
  if (!s) return [];
  const rank = ({ name, also }) => { const n = name.toLowerCase(); return n === s ? 0 : n.startsWith(s) ? 1 : n.includes(s) ? 2 : also.some((a) => a.toLowerCase().includes(s)) ? 3 : 9; };
  return ITEMS.map((item) => [rank(item), item]).filter(([r]) => r < 9).sort(([a], [b]) => a - b).slice(0, max).map(([, item]) => item);
}
