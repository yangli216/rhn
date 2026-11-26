const collator = new Intl.Collator('zh-Hans-CN-u-co-pinyin', {
  sensitivity: 'base',
  usage: 'sort',
})

const boundaries: Array<[initial: string, firstSyllable: string]> = [
  ['a', '阿'], ['b', '八'], ['c', '嚓'], ['d', '哒'], ['e', '妸'], ['f', '发'],
  ['g', '旮'], ['h', '哈'], ['j', '讥'], ['k', '咔'], ['l', '垃'], ['m', '妈'],
  ['n', '拿'], ['o', '噢'], ['p', '趴'], ['q', '七'], ['r', '呥'], ['s', '仨'],
  ['t', '他'], ['w', '挖'], ['x', '夕'], ['y', '丫'], ['z', '匝'],
]

// 按 ICU zh-Hans-CN-u-co-pinyin 排序校验的标准音节起点表（含 ü 记为 v），零三方依赖提取常用读音全拼
const FULL_SYLLABLE_SPEC =
  'a:吖|ai:哎|an:安|ang:肮|ao:柪|ba:八|bai:白|ban:攽|bang:邦|bao:勹|bei:卑|ben:奔|beng:伻|bi:屄|bian:边|biao:灬|bie:憋|bin:汃|bing:冫|bo:癶|bu:峬|' +
  'ca:擦|cai:猜|can:飡|cang:仓|cao:撡|ce:冊|cen:嵾|ceng:层|cha:叉|chai:芆|chan:辿|chang:昌|chao:抄|che:伡|chen:郴|cheng:阷|chi:妛|chong:充|chou:抽|chu:遚|chuai:揣|chuan:巛|chuang:刅|chui:吹|chun:旾|chuo:逴|ci:词|cong:匆|cou:凑|cu:粗|cuan:汆|cui:崔|cun:邨|cuo:搓|' +
  'da:咑|dai:獃|dan:丹|dang:当|dao:刀|de:恴|deng:灯|di:氐|dia:嗲|dian:敁|diao:刁|die:爹|ding:仃|diu:丟|dong:东|dou:吺|du:厾|duan:偳|dui:垖|dun:吨|duo:多|' +
  'e:妸|en:恩|er:而|' +
  'fa:发|fan:帆|fang:方|fei:飞|fen:分|feng:丰|fo:坲|fou:紑|fu:夫|' +
  'ga:旮|gai:该|gan:甘|gang:冈|gao:皋|ge:戈|gen:根|geng:揯|gong:工|gou:勾|gu:估|gua:瓜|guai:乖|guan:关|guang:光|gui:归|gun:衮|guo:呙|' +
  'ha:铪|hai:咍|han:佄|hang:苀|hao:蒿|he:诃|hei:黒|hen:拫|heng:亨|hong:叿|hou:齁|hu:乎|hua:花|huai:怀|huan:欢|huang:巟|hui:灰|hun:昏|huo:剨|' +
  'ji:丌|jia:加|jian:戋|jiang:江|jiao:艽|jie:阶|jin:巾|jing:坕|jiong:冂|jiu:丩|ju:凥|juan:姢|jue:噘|jun:军|' +
  'ka:咔|kai:开|kan:刊|kang:忼|kao:尻|ke:苛|ken:肎|keng:劥|kong:空|kou:抠|ku:扝|kua:夸|kuai:蒯|kuan:宽|kuang:匡|kui:亏|kun:坤|kuo:蛞|' +
  'la:垃|lai:来|lan:兰|lang:啷|lao:捞|le:仂|lei:雷|leng:崚|li:哩|lian:奁|liang:良|liao:撩|lie:咧|lin:拎|ling:伶|liu:溜|long:龙|lou:瞜|lu:噜|lv:驴|luan:娈|lve:掠|lun:抡|luo:啰|' +
  'ma:妈|mai:薶|man:嫚|mang:牤|mao:猫|mei:呅|men:门|meng:甿|mi:咪|mian:宀|miao:喵|mie:吀|min:民|ming:名|miu:谬|mo:摸|mou:哞|mu:毪|' +
  'na:拏|nai:熋|nan:囡|nang:囔|nao:孬|ne:讷|nei:馁|nen:嫩|neng:能|ni:妮|nian:拈|niang:娘|niao:茑|nie:捏|nin:囜|ning:宁|niu:妞|nong:农|nou:羺|nu:奴|nv:钕|nuan:渜|nve:虐|nuo:郍|' +
  'o:噢|ou:讴|' +
  'pa:妑|pai:拍|pan:眅|pang:乓|pao:抛|pei:呸|pen:喷|peng:匉|pi:丕|pian:囨|piao:剽|pie:氕|pin:贫|ping:乒|po:钋|pou:抔|pu:仆|' +
  'qi:七|qia:掐|qian:千|qiang:呛|qiao:悄|qie:切|qin:侵|qing:靑|qiong:卭|qiu:丘|qu:曲|quan:峑|que:缺|qun:夋|' +
  'ran:呥|rang:穣|rao:娆|re:惹|ren:人|reng:扔|ri:日|rong:戎|rou:禸|ru:邚|ruan:堧|rui:婑|run:瞤|ruo:楉|' +
  'sa:仨|sai:毢|san:三|sang:桒|sao:掻|se:涩|sen:森|seng:僧|sha:杀|shai:筛|shan:山|shang:伤|shao:弰|she:奢|shen:申|sheng:升|shi:尸|shou:収|shu:书|shua:刷|shuai:衰|shuan:栓|shuang:双|shui:脽|shun:吮|shuo:哾|si:厶|song:松|sou:捜|su:苏|suan:狻|sui:夊|sun:孙|suo:唆|' +
  'ta:他|tai:囼|tan:坍|tang:铴|tao:弢|te:忑|teng:熥|ti:剔|tian:天|tiao:旫|tie:帖|ting:厅|tong:通|tou:偷|tu:宊|tuan:湍|tui:推|tun:吞|tuo:乇|' +
  'wa:屲|wai:外|wan:弯|wang:尪|wei:危|wen:昷|weng:翁|wo:倭|wu:乌|' +
  'xi:夕|xia:呷|xian:仙|xiang:乡|xiao:灱|xie:些|xin:心|xing:星|xiong:凶|xiu:朽|xu:旴|xuan:吅|xue:靴|xun:坃|' +
  'ya:丫|yan:恹|yang:央|yao:幺|ye:倻|yi:一|yin:囙|ying:应|yo:哟|yong:佣|you:优|yu:扜|yuan:囦|yue:月|yun:晕|' +
  'za:帀|zai:災|zan:兂|zang:牂|zao:傮|ze:则|zei:贼|zen:譛|zeng:増|zha:吒|zhai:捚|zhan:詀|zhang:张|zhao:钊|zhe:蜇|zhen:贞|zheng:争|zhi:之|zhong:中|zhou:州|zhu:朱|zhua:抓|zhuai:拽|zhuan:专|zhuang:妆|zhui:追|zhun:宒|zhuo:拙|zi:孜|zong:宗|zou:邹|zu:租|zuan:钻|zui:厜|zun:尊|zuo:昨'

const syllableBoundaries: Array<[syllable: string, firstChar: string]> = FULL_SYLLABLE_SPEC
  .split('|')
  .map((entry) => entry.split(':') as [string, string])
  .sort((a, b) => collator.compare(a[1], b[1]))

const initialsCache = new Map<string, string>()
const fullPinyinCache = new Map<string, string>()

/** 规范化检索文本：NFKC 归一化、去首尾空白、折叠内部空白并转小写。 */
export function normalizeSearchText(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * Returns a compact search key such as “zjlx” for “证件类型”.
 * The browser's pinyin collation keeps the implementation dependency-free.
 */
export function pinyinInitials(value: string) {
  const cached = initialsCache.get(value)
  if (cached !== undefined) return cached
  const initials = Array.from(value.normalize('NFKC'))
    .map((character) => characterInitial(character))
    .join('')
    .toLocaleLowerCase()
  initialsCache.set(value, initials)
  return initials
}

/** 返回紧凑的无声调全拼（ASCII 字母数字保留，ü 记为 v），如 “引流管” -> “yinliuguan”。 */
export function fullPinyin(value: string): string {
  const cached = fullPinyinCache.get(value)
  if (cached !== undefined) return cached
  const result = Array.from(value.normalize('NFKC'))
    .map((character) => characterSyllable(character))
    .join('')
    .toLocaleLowerCase()
  fullPinyinCache.set(value, result)
  return result
}

function characterInitial(character: string) {
  if (/^[a-z0-9]$/i.test(character)) return character.toLowerCase()
  if (!/^\p{Script=Han}$/u.test(character)) return ''
  for (let i = boundaries.length - 1; i >= 0; i--) {
    if (collator.compare(character, boundaries[i][1]) >= 0) {
      return boundaries[i][0]
    }
  }
  return ''
}

function characterSyllable(character: string): string {
  if (/^[a-z0-9]$/i.test(character)) return character.toLowerCase()
  if (!/^\p{Script=Han}$/u.test(character)) return ''
  let lo = 0
  let hi = syllableBoundaries.length - 1
  let matched = ''
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (collator.compare(character, syllableBoundaries[mid][1]) >= 0) {
      matched = syllableBoundaries[mid][0]
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return matched
}

/**
 * 智能匹配字段：包含原文文本（忽略大小写）、拼音首字母缩写包含 query、或全拼包含 query。
 */
export function matchesPinyinOrText(text: string | undefined | null, query: string): boolean {
  if (!text) return false
  const textQuery = normalizeSearchText(query)
  if (!textQuery) return true
  const compactQuery = textQuery.replace(/\s+/g, '')
  const normText = normalizeSearchText(text)
  if (normText.includes(textQuery)) return true
  return pinyinInitials(normText).includes(compactQuery) || fullPinyin(normText).includes(compactQuery)
}

/** 判断单个字段是否对查询词构成左匹配（原文开头、拼音首字母开头或全拼开头）。 */
export function isLeftMatch(text: string | undefined | null, query: string): boolean {
  if (!text) return false
  const textQuery = normalizeSearchText(query)
  if (!textQuery) return false
  const compactQuery = textQuery.replace(/\s+/g, '')
  const normText = normalizeSearchText(text)
  if (normText.startsWith(textQuery)) return true
  return pinyinInitials(normText).startsWith(compactQuery) || fullPinyin(normText).startsWith(compactQuery)
}

/**
 * 计算左匹配分层优先级：
 * 1 = 主名称开头 / 拼音首字母开头 / 全拼开头
 * 2 = 别名 / 商品名 / 机构本地名 / 编码左匹配
 * 3 = 非左匹配（中间包含、规格文本、厂家或相似度命中）
 */
export function leftMatchTier(
  query: string,
  primaryTexts: Array<string | undefined | null>,
  secondaryTexts: Array<string | undefined | null> = [],
): 1 | 2 | 3 {
  if (!normalizeSearchText(query)) return 1
  if (primaryTexts.some((text) => isLeftMatch(text, query))) return 1
  if (secondaryTexts.some((text) => isLeftMatch(text, query))) return 2
  return 3
}
