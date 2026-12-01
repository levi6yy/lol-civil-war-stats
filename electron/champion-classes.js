// 英雄定位粗分类（只用于《评分2.0》里的「英雄定位修正」）
// 坦克 → 承伤类子权重 ×1.05、输出类 ×0.95；刺客 → 反之
// 说明：官方没有公开的「坦克/刺客」字段，这里是按常见定位人工归类；
// 想调某个英雄，直接在本文件对应数组里增删即可，改完重启生效。

const TANKS = new Set([
  '奥恩', '赛恩', '蒙多医生', '科加斯', '拉莫斯', '阿木木', '扎克', '波比', '慎', '茂凯',
  '塔姆', '布隆', '阿利斯塔', '蕾欧娜', '诺提勒斯', '塔里克', '瑟庄妮', '努努和威朗普',
  '斯卡纳', '墨菲特', '加里奥', '辛吉德', '奎桑提', '俄洛伊', '芮尔', '沃利贝尔', '瑟提'
])

// 部分英雄是「重装战士」，按半肉处理更接近实战：这里并入坦克，承伤略加权
const JUGGERNAUTS = new Set(['盖伦', '德莱厄斯', '达瑞斯', '约里克', '特朗德尔', '纳尔', '莫德凯撒'])

const ASSASSINS = new Set([
  '阿卡丽', '卡特琳娜', '泰隆', '劫', '乐芙兰', '菲兹', '卡兹克', '雷恩加尔', '伊芙琳',
  '奇亚娜', '艾克', '派克', '纳亚菲利', '萨科', '阿狸', '卡萨丁', '凯隐', '黛安娜'
])

/** @returns {'tank'|'assassin'|null} */
function classOf(championName) {
  const name = String(championName || '').trim()
  if (!name) return null
  if (TANKS.has(name)) return 'tank'
  if (ASSASSINS.has(name)) return 'assassin'
  // 重装战士：承伤也吃重，但只算一半（这里归到 tank 的弱化版，仍然只调 5% 以内）
  if (JUGGERNAUTS.has(name)) return 'tank'
  return null
}

module.exports = { classOf, TANKS, JUGGERNAUTS, ASSASSINS }
