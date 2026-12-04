import type { AnatomyPart, BodyLayer, BodyProfile } from './types';

export const PROFILE_META: Record<BodyProfile, { label: string; short: string }> = {
      female: { label: '成人女性', short: '女性' },
      child: { label: '儿童（约6岁）', short: '儿童' },
      male: { label: '成人男性', short: '男性' }
    };

export const ANATOMY_DATA: Record<string, AnatomyPart> = {
      // ===== INTERNAL ORGANS =====
      brain: {
        id: 'brain',
        name: '大脑',
        shortLabel: '大脑',
        en: 'Brain',
        category: 'organ',
        layer: 'organs',
        system: '神经系统',
        dept: '神经内科',
        childDept: '小儿神经内科 / 儿科',
        desc: '控制意识、思维、感觉与运动的中枢器官。',
        symptoms: ['头痛/偏头痛', '头晕/眩晕', '失眠多梦', '记忆力减退', '视物模糊/重影', '肢体麻木无力'],
        childSymptoms: ['高热惊厥/抽搐', '精神萎靡/嗜睡', '频繁哭闹/头痛', '呕吐伴发热', '注意力不集中', '睡眠惊醒/夜啼']
      },
      throat: {
        id: 'throat',
        name: '咽喉 / 气管',
        shortLabel: '咽喉/气管',
        en: 'Throat & Trachea',
        category: 'organ',
        layer: 'organs',
        system: '呼吸与耳鼻喉系统',
        dept: '耳鼻喉科 / 呼吸内科',
        childDept: '儿科 / 小儿耳鼻喉科',
        desc: '连接口腔、鼻腔与肺部的呼吸与发声通道。',
        symptoms: ['咽喉肿痛', '声音嘶哑', '咽部异物感', '吞咽困难', '刺激性干咳', '咳痰/痰中带血'],
        childSymptoms: ['扁桃体红肿/咽痛', '犬吠样咳嗽（喉炎）', '声音嘶哑/哭声低沉', '吞咽抗拒/流涎', '夜间打鼾/张口呼吸', '喉间痰鸣']
      },
      thyroid: {
        id: 'thyroid',
        name: '甲状腺',
        shortLabel: '甲状腺',
        en: 'Thyroid',
        category: 'organ',
        layer: 'organs',
        system: '内分泌系统',
        dept: '内分泌科 / 甲状腺外科',
        childDept: '小儿内分泌科',
        desc: '位于颈前部，分泌甲状腺激素调节机体代谢。',
        symptoms: ['颈前肿大/结节', '怕热多汗', '怕冷乏力', '体重骤增或骤减', '心慌手抖', '情绪易怒或低落']
      },
      lungs: {
        id: 'lungs',
        name: '肺部',
        shortLabel: '肺部',
        en: 'Lungs',
        category: 'organ',
        layer: 'organs',
        system: '呼吸系统',
        dept: '呼吸与危重症医学科',
        childDept: '小儿呼吸内科',
        desc: '位于胸腔左右两侧，负责氧气与二氧化碳交换。',
        symptoms: ['持续咳嗽', '咳黄痰/白痰', '呼吸困难/气促', '吸气时胸痛', '喘息/哮鸣音', '低热盗汗'],
        childSymptoms: ['阵发性咳嗽/夜咳', '喘息/呼吸急促', '发热伴咳嗽', '鼻翼煽动/三凹征', '咳痰不畅', '活动后易气喘']
      },
      heart: {
        id: 'heart',
        name: '心脏',
        shortLabel: '心脏',
        en: 'Heart',
        category: 'organ',
        layer: 'organs',
        system: '心血管系统',
        dept: '心血管内科',
        childDept: '小儿心血管内科',
        desc: '位于胸腔中部偏左，负责推动全身血液循环。',
        symptoms: ['心前区压榨样疼痛', '心悸/心慌', '胸闷气短', '心跳过快或过慢', '夜间憋醒', '活动后明显乏力'],
        childSymptoms: ['活动耐力下降/易累', '口唇或指端发绀', '心跳过快/心悸', '胸闷叹气', '晕厥/眼前发黑', '发育迟缓']
      },
      liver: {
        id: 'liver',
        name: '肝脏',
        shortLabel: '肝脏',
        en: 'Liver',
        category: 'organ',
        layer: 'organs',
        system: '消化系统',
        dept: '消化内科 / 肝病科',
        childDept: '小儿消化科',
        desc: '位于右上腹，承担代谢、解毒与胆汁合成功能。',
        symptoms: ['右上腹隐痛/胀痛', '皮肤或巩膜发黄', '乏力倦怠', '食欲减退/厌油腻', '尿色深黄如茶', '蜘蛛痣/肝掌']
      },
      gallbladder: {
        id: 'gallbladder',
        name: '胆囊',
        shortLabel: '胆囊',
        en: 'Gallbladder',
        category: 'organ',
        layer: 'organs',
        system: '消化系统',
        dept: '肝胆外科 / 消化内科',
        childDept: '小儿外科 / 消化科',
        desc: '位于肝脏下方，储存并浓缩胆汁以帮助脂肪消化。',
        symptoms: ['右上腹阵发性绞痛', '进食油腻后疼痛加重', '右肩背部放射痛', '口苦恶心', '寒战高热', '消化不良']
      },
      stomach: {
        id: 'stomach',
        name: '胃',
        shortLabel: '胃',
        en: 'Stomach',
        category: 'organ',
        layer: 'organs',
        system: '消化系统',
        dept: '消化内科',
        childDept: '小儿消化科',
        desc: '位于上腹偏左，负责食物暂存、研磨与初步消化。',
        symptoms: ['上腹部疼痛/胃痛', '反酸烧心', '餐后饱胀/嗳气', '恶心呕吐', '空腹痛/夜间痛', '黑便或呕血'],
        childSymptoms: ['进食后呕吐/吐奶', '食欲不振/厌食', '积食腹胀/口臭', '上腹隐痛', '打嗝反酸', '进食后哭闹']
      },
      spleen: {
        id: 'spleen',
        name: '脾脏',
        shortLabel: '脾脏',
        en: 'Spleen',
        category: 'organ',
        layer: 'organs',
        system: '免疫与血液系统',
        dept: '血液内科 / 普外科',
        childDept: '小儿血液科',
        desc: '位于左上腹深部，参与血液过滤与免疫防御。',
        symptoms: ['左上腹胀痛或牵拉感', '早饱感', '反复感染/发热', '皮肤瘀斑或易出血', '贫血乏力', '左上腹触及包块']
      },
      pancreas: {
        id: 'pancreas',
        name: '胰腺',
        shortLabel: '胰腺',
        en: 'Pancreas',
        category: 'organ',
        layer: 'organs',
        system: '消化与内分泌系统',
        dept: '消化内科 / 内分泌科',
        childDept: '小儿内分泌 / 消化科',
        desc: '位于胃后方，兼具分泌消化酶和调节血糖功能。',
        symptoms: ['中上腹剧痛向腰背放射', '饱餐或饮酒后腹痛', '多饮多食多尿', '脂肪泻/大便油腻', '不明原因消瘦', '恶心呕吐']
      },
      kidneys: {
        id: 'kidneys',
        name: '肾脏',
        shortLabel: '肾脏',
        en: 'Kidneys',
        category: 'organ',
        layer: 'organs',
        system: '泌尿系统',
        dept: '肾内科 / 泌尿外科',
        childDept: '小儿肾内科',
        desc: '位于脊柱两侧腰部深处，负责过滤血液并生成尿液。',
        symptoms: ['单侧或双侧腰部酸痛', '肾绞痛向下腹放射', '泡沫尿/蛋白尿', '肉眼血尿', '眼睑或下肢水肿', '夜尿增多']
      },
      intestines: {
        id: 'intestines',
        name: '肠道（小肠/大肠）',
        shortLabel: '肠道',
        en: 'Intestines',
        category: 'organ',
        layer: 'organs',
        system: '消化系统',
        dept: '消化内科 / 胃肠外科',
        childDept: '小儿消化科 / 儿科',
        desc: '位于中下腹，负责营养吸收、水分重吸收与排便。',
        symptoms: ['脐周或下腹绞痛', '腹泻/水样便', '便秘/排便困难', '腹胀肠鸣/排气增多', '黏液脓血便', '排便习惯改变'],
        childSymptoms: ['阵发性脐周腹痛', '水样腹泻/蛋花样便', '大便干结/排便哭闹', '肠胀气/肠鸣活跃', '果酱样或黏液血便', '肛周瘙痒']
      },
      uterus: {
        id: 'uterus',
        name: '子宫 / 卵巢',
        shortLabel: '子宫/卵巢',
        en: 'Uterus & Ovaries',
        category: 'organ',
        layer: 'organs',
        system: '女性生殖系统',
        dept: '妇科',
        desc: '位于女性盆腔中央及两侧，主管月经周期与生殖内分泌功能。',
        symptoms: ['痛经/经期下腹坠痛', '月经周期紊乱/闭经', '经量过多或异常出血', '白带异常/异味瘙痒', '非经期盆腔/一侧下腹痛', '备孕困难/排卵期腹痛']
      },
      bladder: {
        id: 'bladder',
        name: '膀胱',
        shortLabel: '膀胱',
        en: 'Bladder',
        category: 'organ',
        layer: 'organs',
        system: '泌尿系统',
        dept: '泌尿外科',
        childDept: '小儿泌尿外科 / 儿科',
        desc: '位于盆腔前下方，负责储存与排出尿液。',
        symptoms: ['尿频/尿急', '排尿灼痛', '下腹耻骨上坠胀', '排尿困难/尿线变细', '尿失禁', '终末血尿'],
        childSymptoms: ['尿频/排尿哭闹', '夜间遗尿（尿床）', '排尿痛/尿液浑浊', '尿量明显减少', '下腹憋胀不适', '发热伴尿频']
      },

      // ===== EXTERNAL BODY PARTS =====
      head: {
        id: 'head',
        name: '头部 / 后脑',
        shortLabel: '头部',
        en: 'Head',
        category: 'part',
        layer: 'front',
        system: '神经与体表',
        dept: '神经内科',
        childDept: '儿科 / 小儿神经内科',
        desc: '包含颅顶、太阳穴及后枕部区域。',
        symptoms: ['胀痛/跳痛', '头皮麻木或压痛', '头晕目眩', '外伤肿痛', '脱发/头皮瘙痒']
      },
      face: {
        id: 'face',
        name: '面部 / 五官',
        shortLabel: '面部/五官',
        en: 'Face & ENT',
        category: 'part',
        layer: 'front',
        system: '五官科',
        dept: '眼科 / 耳鼻喉科 / 口腔科',
        childDept: '小儿五官科 / 儿科',
        desc: '包含眼、耳、鼻、口腔及面部皮肤。',
        symptoms: ['眼红干涩/视力下降', '鼻塞流涕/打喷嚏', '耳鸣耳痛/听力下降', '牙痛/口腔溃疡', '面部浮肿或皮疹', '口角歪斜'],
        childSymptoms: ['流涕鼻塞/打喷嚏', '抓耳哭闹/耳痛', '口腔疱疹/鹅口疮', '结膜充血/眼屎增多', '面部湿疹/红斑', '龋齿牙痛']
      },
      neck: {
        id: 'neck',
        name: '颈部 / 颈椎',
        shortLabel: '颈部',
        en: 'Neck',
        category: 'part',
        layer: 'front',
        system: '骨骼肌肉与淋巴',
        dept: '骨科 / 康复科',
        childDept: '儿科 / 小儿外科',
        desc: '包含前颈、侧颈淋巴结及后颈颈椎区域。',
        symptoms: ['颈部僵硬酸痛', '转头受限/落枕', '颈部淋巴结肿大', '上肢放射性麻木', '颈源性头晕']
      },
      chest: {
        id: 'chest',
        name: '胸部',
        shortLabel: '胸部',
        en: 'Chest',
        category: 'part',
        layer: 'front',
        system: '心肺与胸壁',
        dept: '心血管内科 / 胸外科',
        femaleDept: '乳腺外科 / 心血管内科',
        childDept: '儿科 / 小儿胸外科',
        desc: '包含胸壁、胸骨及乳腺区域。',
        symptoms: ['胸闷气短', '胸壁按压痛', '肋间刺痛', '心悸', '局部皮疹/疼痛'],
        femaleSymptoms: ['乳房胀痛/经前加重', '乳房触及硬块/结节', '乳头溢液/皮肤凹陷', '胸闷气短', '胸壁按压痛', '肋间刺痛']
      },
      abdomen: {
        id: 'abdomen',
        name: '腹部',
        shortLabel: '腹部',
        en: 'Abdomen',
        category: 'part',
        layer: 'front',
        system: '消化系统',
        dept: '消化内科 / 普外科',
        childDept: '儿科 / 小儿普外科',
        desc: '包含上腹、脐周及左右侧腹部。',
        symptoms: ['全腹或局部疼痛', '腹胀隆起', '腹部按压反跳痛', '腹部包块', '皮肤瘙痒/皮疹']
      },
      pelvis: {
        id: 'pelvis',
        name: '盆腔 / 下腹',
        shortLabel: '盆腔/下腹',
        en: 'Pelvis',
        category: 'part',
        layer: 'front',
        system: '泌尿与生殖系统',
        dept: '泌尿外科',
        femaleDept: '妇科 / 泌尿外科',
        childDept: '小儿外科 / 儿科',
        desc: '包含下腹、腹股沟及会阴周边区域。',
        symptoms: ['下腹坠胀痛', '腹股沟肿痛/可复性包块', '排尿异常', '会阴部不适'],
        femaleSymptoms: ['经期下腹坠胀/痛经', '非经期下腹隐痛', '分泌物异常/瘙痒', '排尿频急灼痛', '腹股沟肿痛/包块']
      },
      upper_back: {
        id: 'upper_back',
        name: '上背 / 肩胛',
        shortLabel: '上背/肩胛',
        en: 'Upper Back',
        category: 'part',
        layer: 'back',
        system: '骨骼肌肉系统',
        dept: '骨科 / 疼痛科',
        childDept: '小儿骨科 / 儿科',
        desc: '包含双侧肩胛骨、胸椎及上背部肌群。',
        symptoms: ['肩背酸沉僵硬', '肩胛区牵扯痛', '胸椎压痛', '背部皮疹/带状疱疹样痛', '活动受限']
      },
      lower_back: {
        id: 'lower_back',
        name: '腰部 / 腰椎',
        shortLabel: '腰部/腰椎',
        en: 'Lower Back',
        category: 'part',
        layer: 'back',
        system: '骨骼肌肉与泌尿',
        dept: '骨科 / 肾内科',
        childDept: '小儿骨科 / 肾内科',
        desc: '包含腰椎、腰肌及两侧肾区体表投影。',
        symptoms: ['腰肌酸痛/久坐加重', '弯腰受限/急性扭伤', '腰疼伴下肢放射痛', '肾区叩击痛', '晨起腰部僵硬']
      },
      gluteal: {
        id: 'gluteal',
        name: '臀部',
        shortLabel: '臀部',
        en: 'Gluteal',
        category: 'part',
        layer: 'back',
        system: '骨骼神经与肛肠',
        dept: '骨科 / 肛肠科',
        childDept: '儿科 / 小儿皮肤科',
        desc: '包含臀肌、坐骨神经走行区及骶尾部。',
        symptoms: ['臀部深处刺痛（坐骨神经痛）', '久坐骶尾部压痛', '肛周肿痛或便血', '臀部皮肤红肿硬结']
      },
      upper_limbs: {
        id: 'upper_limbs',
        name: '上肢（肩/臂/手）',
        shortLabel: '上肢',
        en: 'Upper Limbs',
        category: 'part',
        layer: 'front',
        system: '骨骼肌肉与神经',
        dept: '骨科 / 手外科',
        childDept: '小儿骨科 / 皮肤科',
        desc: '包含肩关节、上臂、肘、前臂、腕及手指。',
        symptoms: ['肩关节抬举疼痛', '肘/腕关节酸痛', '手指麻木刺痛', '上肢无力/持物不稳', '关节红肿晨僵', '局部皮疹/外伤']
      },
      lower_limbs: {
        id: 'lower_limbs',
        name: '下肢（髋/腿/足）',
        shortLabel: '下肢',
        en: 'Lower Limbs',
        category: 'part',
        layer: 'front',
        system: '骨骼肌肉与血管',
        dept: '骨科 / 血管外科',
        childDept: '小儿骨科 / 儿科',
        desc: '包含髋关节、大腿、膝盖、小腿、踝及足部。',
        symptoms: ['膝关节疼痛/上下楼加重', '小腿抽筋或胀痛', '下肢凹陷性水肿', '静脉曲张/皮肤发紫', '足底或踝关节扭伤痛', '间歇性跛行/发凉'],
        childSymptoms: ['夜间下肢酸痛（生长痛）', '膝/踝关节扭伤肿痛', '步态异常/跛行', '下肢紫癜或皮疹', '足部外伤疼痛']
      }
    };

export function getLayerParts(profile: BodyProfile, layer: BodyLayer): string[] {
  if (layer === 'organs') {
    const base = [
      'brain', 'throat', 'thyroid', 'lungs', 'heart', 'liver',
      'gallbladder', 'stomach', 'spleen', 'pancreas', 'kidneys', 'intestines'
    ];
    if (profile === 'female') base.push('uterus');
    base.push('bladder');
    return base;
  }
  if (layer === 'front') {
    return ['head', 'face', 'neck', 'chest', 'abdomen', 'pelvis', 'upper_limbs', 'lower_limbs'];
  }
  return ['head', 'neck', 'upper_back', 'lower_back', 'gluteal', 'upper_limbs', 'lower_limbs'];
}

export function getPartSymptoms(item: AnatomyPart, profile: BodyProfile): string[] {
  if (profile === 'child' && item.childSymptoms) return item.childSymptoms;
  if (profile === 'female' && item.femaleSymptoms) return item.femaleSymptoms;
  return item.symptoms;
}

export function getPartDept(item: AnatomyPart, profile: BodyProfile): string {
  if (profile === 'child' && item.childDept) return item.childDept;
  if (profile === 'female' && item.femaleDept) return item.femaleDept;
  return item.dept;
}
