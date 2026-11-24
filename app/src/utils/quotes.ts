/**
 * 开屏的古话：往前看、鼓励人的句子，配一行白话（不选说教的，如“由俭入奢易”“一粥一饭当思来处不易”）。
 * 按用处分类，每类 3–5 句（用户要的）；每天一句，同一天打开都是同一句。
 * 只用典籍、诗词原句，不用成语、俗语（读着像标语，用户嫌不好听）；白话要有温度，不要只是解释原句
 */
export interface Quote {
  text: string
  from?: string
  plain: string
}

export const QUOTES: Record<'start' | 'keep' | 'balance' | 'budget' | 'detail' | 'save', Quote[]> = {
  // 起步：第一笔
  start: [
    { text: '千里之行，始于足下', from: '《老子》', plain: '今天这一笔，就是第一步。' },
    { text: '九层之台，起于累土', from: '《老子》', plain: '家底，是一点点垒起来的。' },
    { text: '合抱之木，生于毫末', from: '《老子》', plain: '再大的树，也从一粒种子开始。' },
  ],
  // 坚持：连续记账
  keep: [
    { text: '不积跬步，无以至千里', from: '《荀子》', plain: '一天一笔，走得最远。' },
    { text: '锲而不舍，金石可镂', from: '《荀子》', plain: '记下去，日子会越来越清楚。' },
    { text: '千磨万击还坚劲，任尔东西南北风', from: '郑燮《竹石》', plain: '忙也好闲也好，照样记上一笔。' },
  ],
  // 收支：进多少、花多少，过得踏实
  balance: [
    { text: '量入以为出', from: '《礼记》', plain: '心里有数，花得踏实。' },
    { text: '人间有味是清欢', from: '苏轼', plain: '日子不必奢华，清清爽爽就好。' },
    { text: '粗缯大布裹生涯，腹有诗书气自华', from: '苏轼', plain: '穿得朴素，心里富足。' },
  ],
  // 预算：先定个数
  budget: [
    { text: '凡事预则立，不预则废', from: '《礼记》', plain: '先定个数，心里就有底。' },
    { text: '多算胜，少算不胜', from: '《孙子兵法》', plain: '算在前头，走得从容。' },
    { text: '运筹帷幄之中，决胜千里之外', from: '《史记》', plain: '账算明白了，日子就在掌心里。' },
  ],
  // 细算：一笔笔看值不值
  detail: [
    { text: '天下大事，必作于细', from: '《老子》', plain: '好日子，是一笔笔小账攒成的。' },
    { text: '图难于其易，为大于其细', from: '《老子》', plain: '难事从易处做，大事从细处做。' },
    { text: '致广大而尽精微', from: '《礼记》', plain: '看得远，也看得细。' },
  ],
  // 攒钱：心愿、储钱罐
  save: [
    { text: '积土成山，风雨兴焉', from: '《荀子》', plain: '攒着攒着，就有了底气。' },
    { text: '宜未雨而绸缪，毋临渴而掘井', from: '朱柏庐《治家格言》', plain: '晴天备好伞，雨天不慌张。' },
    { text: '博观而约取，厚积而薄发', from: '苏轼', plain: '慢慢攒下的，到时候都用得上。' },
    { text: '长风破浪会有时，直挂云帆济沧海', from: '李白《行路难》', plain: '攒下的，终会带你去想去的地方。' },
  ],
}

const ALL: Quote[] = Object.values(QUOTES).flat()

/** 某一天的那一句（'YYYY-MM-DD'）：按天数轮着来，同一天都一样 */
export function quoteOfDay(day: string): Quote {
  const n = Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000)
  return ALL[((n % ALL.length) + ALL.length) % ALL.length]!
}
