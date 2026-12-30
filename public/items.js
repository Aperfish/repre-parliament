// What machines make: names as in the game, the file of the picture in img/items/, and other words people search for.
// The pictures are those of the Minecraft Wiki (minecraft.wiki, "Invicon"), which are Mojang's. To add an item, put its
// picture there and a line here.
const LIST = `
沙子 sand 刷沙 玻璃 混凝土|红沙 red_sand 刷沙|沙砾 gravel 刷沙 砾石 燧石 混凝土|混凝土粉末 white_concrete_powder 混凝土|混凝土 white_concrete|TNT tnt 炸药 炮
圆石 cobblestone 刷石 石头|石头 stone 刷石|深板岩 deepslate|玄武岩 basalt|黑石 blackstone|黑曜石 obsidian|哭泣的黑曜石 crying_obsidian 重生锚|下界岩 netherrack|灵魂沙 soul_sand|末地石 end_stone|滴水石锥 pointed_dripstone|泥土 dirt|泥巴 mud|苔藓块 moss_block|黏土球 clay_ball 粘土
冰 ice|浮冰 packed_ice|蓝冰 blue_ice 冰船|雪球 snowball 雪|岩浆 lava_bucket 熔岩 燃料
铁锭 iron_ingot 刷铁 铁傀儡 铁|金锭 gold_ingot 金 猪人塔|金粒 gold_nugget 金 猪人塔 金锭|铜锭 copper_ingot 铜 溺尸|钻石 diamond|绿宝石 emerald 村民 交易 袭击|煤炭 coal 煤 燃料 凋灵骷髅|红石粉 redstone 红石 女巫|青金石 lapis_lazuli|下界石英 nether_quartz 石英|荧石粉 glowstone_dust 荧石 萤石 女巫|紫水晶碎片 amethyst_shard 紫水晶|下界合金碎片 netherite_scrap 下界合金 残骸
火药 gunpowder 苦力怕 烟花 TNT|骨头 bone 骷髅 骨粉|骨粉 bone_meal 肥料|腐肉 rotten_flesh 僵尸|线 string 蜘蛛 丝|箭 arrow 骷髅|蜘蛛眼 spider_eye|末影珍珠 ender_pearl 小黑塔 末影人 珍珠|黏液球 slimeball 史莱姆 粘液|岩浆膏 magma_cream 岩浆怪|烈焰棒 blaze_rod 烈焰人|旋风棒 breeze_rod 旋风人 风弹|恶魂之泪 ghast_tear 恶魂|幻翼膜 phantom_membrane 幻翼|潜影壳 shulker_shell 潜影盒 潜影贝 盒子|皮革 leather 牛 书|兔子皮 rabbit_hide|羽毛 feather 鸡|墨囊 ink_sac 鱿鱼|荧光墨囊 glow_ink_sac 发光鱿鱼|海晶碎片 prismarine_shard 守卫者 海晶灯|海晶砂粒 prismarine_crystals 守卫者 海晶灯|海绵 sponge 守卫者|鹦鹉螺壳 nautilus_shell|三叉戟 trident 溺尸|凋灵骷髅头颅 wither_skeleton_skull 凋灵 骷髅头|下界之星 nether_star 凋灵 信标|不死图腾 totem_of_undying 图腾 袭击|不祥之瓶 ominous_bottle 袭击|树脂团 resin_clump 嘎枝|犰狳鳞甲 armadillo_scute|海龟鳞甲 turtle_scute
小麦 wheat 面包 农田|胡萝卜 carrot 农田|马铃薯 potato 土豆 农田|甜菜根 beetroot|西瓜 melon 西瓜片|南瓜 pumpkin|甘蔗 sugar_cane 纸 糖 烟花|竹子 bamboo 燃料 脚手架|仙人掌 cactus 绿色染料|海带 kelp 干海带 燃料|干海带块 dried_kelp_block 燃料|海泡菜 sea_pickle|可可豆 cocoa_beans 曲奇|甜浆果 sweet_berries|发光浆果 glow_berries|下界疣 nether_wart 地狱疣 酿造 药水|绯红菌 crimson_fungus|诡异菌 warped_fungus|棕色蘑菇 brown_mushroom|红色蘑菇 red_mushroom|紫颂果 chorus_fruit|苹果 apple|蜂蜜瓶 honey_bottle 蜜蜂|蜜脾 honeycomb 蜜蜂 蜡|鸡蛋 egg|羊毛 white_wool 羊|染料 red_dye 颜色|花 poppy 染料|树苗 oak_sapling|树叶 oak_leaves
牛肉 raw_beef 牛排 熟牛肉 食物|猪肉 raw_porkchop 猪排 食物|鸡肉 raw_chicken 食物|羊肉 raw_mutton 食物|鳕鱼 raw_cod 鱼 食物|鲑鱼 raw_salmon 鱼 食物|河豚 pufferfish 鱼|金苹果 golden_apple|金胡萝卜 golden_carrot 食物
橡木 oak_log 木头 原木|云杉木 spruce_log 木头 原木|白桦木 birch_log 木头 原木|丛林木 jungle_log 木头 原木|金合欢木 acacia_log 木头 原木|深色橡木 dark_oak_log 木头 原木|红树木 mangrove_log 木头 原木|樱花木 cherry_log 木头 原木|苍白橡木 pale_oak_log 木头 原木|绯红菌柄 crimson_stem 木头|诡异菌柄 warped_stem 木头|木棍 stick
经验 bottle_o_enchanting 附魔 修复 练级|附魔书 enchanted_book 村民 图书管理员|村民交易 villager_spawn_egg 交易所 村民|烟花火箭 firework_rocket 烟花 鞘翅|铁轨 rail 刷铁轨|地毯 white_carpet 刷地毯 燃料|熔炼 furnace 熔炉 烧东西 熔炉组|分类存放 chest 仓库 全物品分类 储存|远程传送 eye_of_ender 珍珠炮 传送`;

export const ITEMS = LIST.trim().split(/[|\n]/).map((entry) => { const [name, file, ...also] = entry.split(' '); return { name, file, also }; });
const known = new Map(ITEMS.map((item) => [item.name, item]));
/** Anything may be typed in; what is not known by name gets the picture of a barrel. */
export const itemOf = (name) => known.get(name) ?? { name, file: 'other', also: [] };

/** The picture, for beside a name: it says nothing by itself to a screen reader. */
export function icon(name, size) {
  const img = document.createElement('img');
  Object.assign(img, { className: 'item', alt: '', width: size, height: size, decoding: 'async', src: new URL(`./img/items/${itemOf(name).file}.png`, import.meta.url) });
  return img;
}
/** Items a typed word may mean, the closest first. */
export function guess(typed, max = 8) {
  const s = typed.trim().toLowerCase();
  if (!s) return [];
  const rank = ({ name, also }) => { const n = name.toLowerCase(); return n === s ? 0 : n.startsWith(s) ? 1 : n.includes(s) ? 2 : also.some((a) => a.toLowerCase().includes(s)) ? 3 : 9; };
  return ITEMS.map((item) => [rank(item), item]).filter(([r]) => r < 9).sort(([a], [b]) => a - b).slice(0, max).map(([, item]) => item);
}
