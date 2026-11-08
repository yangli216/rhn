package com.rhn.ai.application;

import com.rhn.ai.api.ClinicalScoreContracts.*;
import java.time.Instant;
import java.util.*;
import java.util.regex.Pattern;

/**
 * Deterministic RHN-side rules for clinical scores: triggers, structured prefill, text clean-up and conclusion
 * wording. Scoring itself belongs to the knowledge base; these functions never create orders or name drug doses.
 */
public final class ClinicalScoreRules {
    private ClinicalScoreRules() {}

    public static final String CHA2DS2_VA="cha2ds2_va", HAS_BLED="has_bled", CRB_65="crb_65", CENTOR="centor";
    public static final List<String> CALCULATORS=List.of(CHA2DS2_VA,HAS_BLED,CRB_65,CENTOR);

    public enum Kind { BOOLEAN, NUMBER }
    /** points: fixed points for a positive boolean item; numeric items derive points from their value. */
    public record ItemSpec(String key, String label, Kind kind, int points, boolean optional, boolean modifiable) {}
    public record Scale(String calculator, String title, String shortName, List<ItemSpec> items) {
        public Optional<ItemSpec> item(String key) { return items.stream().filter(i->i.key().equals(key)).findFirst(); }
    }

    private static ItemSpec bool(String key,String label,int points) {return new ItemSpec(key,label,Kind.BOOLEAN,points,false,false);}
    private static ItemSpec number(String key,String label) {return new ItemSpec(key,label,Kind.NUMBER,0,false,false);}
    private static ItemSpec special(String key,String label) {return new ItemSpec(key,label,Kind.BOOLEAN,0,true,false);}
    private static ItemSpec modifiable(String key,String label,Kind kind,int points) {return new ItemSpec(key,label,kind,points,false,true);}

    public static final Map<String,Scale> SCALES=Map.of(
            CHA2DS2_VA,new Scale(CHA2DS2_VA,"房颤卒中风险（CHA2DS2-VA）","CHA2DS2-VA",List.of(
                    bool("chf","慢性心力衰竭或LVEF≤40%",1),bool("htn","高血压",1),number("age","年龄"),
                    bool("dm","糖尿病",1),bool("stroke","既往卒中/TIA/血栓栓塞",2),
                    bool("vascular","血管疾病（心肌梗死/外周动脉疾病/主动脉斑块）",1),
                    special("hcm","肥厚型心肌病"),special("cardiac_amyloidosis","心脏淀粉样变"),
                    special("mechanical_valve","机械瓣膜"),special("moderate_severe_mitral_stenosis","中重度二尖瓣狭窄"))),
            HAS_BLED,new Scale(HAS_BLED,"出血风险因素（HAS-BLED，仅供参考）","HAS-BLED",List.of(
                    modifiable("sbp","收缩压（>160mmHg 计分）",Kind.NUMBER,0),bool("renal_disease","肾功能异常",1),
                    bool("liver_disease","肝功能异常",1),bool("stroke_history","卒中史",1),
                    bool("bleeding_history","出血史或出血倾向/贫血",1),modifiable("labile_inr","INR不稳定（TTR<60%）",Kind.BOOLEAN,1),
                    number("age","年龄（>65岁计分）"),modifiable("drugs","合用抗血小板药或NSAIDs",Kind.BOOLEAN,1),
                    modifiable("alcohol","酗酒（≥8杯/周）",Kind.BOOLEAN,1))),
            CRB_65,new Scale(CRB_65,"肺炎严重程度（CRB-65）","CRB-65",List.of(
                    bool("confusion","新发意识障碍",1),number("rr","呼吸频率（≥30次/分计分）"),
                    number("sbp","收缩压（<90mmHg 计分）"),number("dbp","舒张压（≤60mmHg 计分）"),number("age","年龄（≥65岁计分）"))),
            CENTOR,new Scale(CENTOR,"咽炎链球菌感染评估（改良 Centor）","改良Centor",List.of(
                    bool("tonsil_exudate","扁桃体渗出/肿大",1),bool("tender_cervical_nodes","颈前淋巴结肿大伴压痛",1),
                    bool("fever","发热（体温>38℃）",1),bool("no_cough","无咳嗽",1),number("age","年龄（3–14岁+1，≥45岁−1）"))));

    public static Scale scale(String calculator) {return calculator==null?null:SCALES.get(calculator);}

    // ---------------------------------------------------------------- triggers
    public record Diagnosis(String code, String name) {}
    private static final List<String> UNCONFIRMED=List.of("待查","?","？","疑似");

    public static List<String> triggers(List<Diagnosis> diagnoses, Integer age) {
        var result=new LinkedHashSet<String>();
        for(var d:diagnoses==null?List.<Diagnosis>of():diagnoses) {
            String code=normalizeCode(d.code()), name=d.name()==null?"":d.name();
            if(code.startsWith("I48")&&UNCONFIRMED.stream().noneMatch(name::contains)) {result.add(CHA2DS2_VA);result.add(HAS_BLED);}
            if(inRange(code,"J",12,18)&&!name.contains("医院获得性")&&!name.contains("吸入性")&&age!=null&&age>=18) result.add(CRB_65);
            if((code.startsWith("J02")||code.startsWith("J03"))&&age!=null&&age>=3) result.add(CENTOR);
        }
        return List.copyOf(result);
    }

    static String normalizeCode(String code) {return code==null?"":code.trim().toUpperCase(Locale.ROOT);}
    /** Letter plus two-digit category, inclusive: I10–I15 matches I10, I11.0, I15.x00. */
    static boolean inRange(String code,String letter,int from,int to) {
        if(code.length()<3||!code.startsWith(letter)||!Character.isDigit(code.charAt(1))||!Character.isDigit(code.charAt(2))) return false;
        int value=Integer.parseInt(code.substring(1,3));return value>=from&&value<=to;
    }

    // ---------------------------------------------------------------- structured diagnoses → items
    /** Item keys a structured diagnosis can set to TRUE for the given calculator; never FALSE. */
    public static List<String> diagnosisItems(String calculator,String rawCode) {
        String code=normalizeCode(rawCode);var keys=new ArrayList<String>();
        if(code.isEmpty()) return keys;
        switch(calculator) {
            case CHA2DS2_VA -> {
                if(inRange(code,"I",10,15)) keys.add("htn");
                if(inRange(code,"E",10,14)) keys.add("dm");
                if(code.startsWith("I50")||code.startsWith("I11.0")) keys.add("chf");
                if(code.startsWith("I63")||code.startsWith("I64")||code.startsWith("G45")||code.startsWith("I74")) keys.add("stroke");
                if(inRange(code,"I",21,25)||code.startsWith("I70")||code.startsWith("I73.9")) keys.add("vascular");
                // Only HCM is coded specifically enough. Mitral stenosis codes (I05.0/I05.2/I34.2) carry no severity,
                // Z95.2 includes bioprosthetic valves and E85 is not necessarily cardiac, so moderate/severe mitral
                // stenosis, mechanical valve and cardiac amyloidosis come only from explicit record text (hydrate).
                if(code.startsWith("I42.1")||code.startsWith("I42.2")) keys.add("hcm");
            }
            case HAS_BLED -> { if(code.startsWith("I63")||code.startsWith("I64")) keys.add("stroke_history"); }
            default -> {}
        }
        return keys;
    }

    // ---------------------------------------------------------------- medications
    public static final List<String> ANTICOAGULANTS=List.of("华法林","达比加群","利伐沙班","阿哌沙班","艾多沙班");
    public static final List<String> ANTIPLATELET_NSAIDS=List.of("阿司匹林","氯吡格雷","替格瑞洛","吲哚布芬","西洛他唑",
            "布洛芬","双氯芬酸","洛索洛芬","塞来昔布","依托考昔","美洛昔康","萘普生","吲哚美辛");
    public static boolean anticoagulant(String name) {return name!=null&&ANTICOAGULANTS.stream().anyMatch(name::contains);}
    public static boolean antiplateletOrNsaid(String name) {return name!=null&&ANTIPLATELET_NSAIDS.stream().anyMatch(name::contains);}

    // ---------------------------------------------------------------- family history
    private static final List<String> KINSHIP=List.of("父亲","母亲","父母","其父","其母","兄弟","姐妹","哥哥","弟弟","姐姐","妹妹",
            "儿子","女儿","子女","祖父","祖母","外公","外婆","爷爷","奶奶","家族","家属","亲属");
    private static final Pattern CLAUSE=Pattern.compile("(?<=[。；;，,\\n])");
    /** Drops only clauses naming a relative, so “女，72岁，高血压10年” keeps the patient's own history. */
    public static String stripFamilyHistory(String text) {
        if(text==null||text.isBlank()) return "";
        var kept=new StringBuilder();
        for(String clause:CLAUSE.split(text)) if(KINSHIP.stream().noneMatch(clause::contains)) kept.append(clause);
        return kept.toString().trim();
    }

    // ---------------------------------------------------------------- points and wording
    /** Points this item contributes for display/record line. Score authority stays with the knowledge base. */
    public static int points(String calculator,ItemSpec spec,Object value,Map<String,Object> all) {
        if(value==null) return 0;
        if(spec.kind()==Kind.BOOLEAN) return Boolean.TRUE.equals(value)?spec.points():0;
        double v=((Number)value).doubleValue();
        return switch(calculator+"."+spec.key()) {
            case "cha2ds2_va.age" -> v>=75?2:v>=65?1:0;
            case "has_bled.age" -> v>65?1:0;
            case "has_bled.sbp" -> v>160?1:0;
            case "crb_65.rr" -> v>=30?1:0;
            case "crb_65.age" -> v>=65?1:0;
            case "crb_65.sbp" -> v>0&&v<90?1:0;
            case "crb_65.dbp" -> {
                var sbp=all.get("sbp") instanceof Number n?n.doubleValue():null;
                yield (sbp==null||!(sbp>0&&sbp<90))&&v>0&&v<=60?1:0;
            }
            case "centor.age" -> v>=3&&v<=14?1:v>=45?-1:0;
            default -> 0;
        };
    }

    static String countedLabel(String calculator,ItemSpec spec,Object value) {
        if(spec.kind()==Kind.BOOLEAN) return shortLabel(spec);
        double v=((Number)value).doubleValue();
        return switch(calculator+"."+spec.key()) {
            case "cha2ds2_va.age" -> v>=75?"年龄≥75岁":"年龄65–74岁";
            case "has_bled.age" -> "年龄>65岁";
            case "has_bled.sbp" -> "收缩压>160mmHg";
            case "crb_65.rr" -> "呼吸频率≥30次/分";
            case "crb_65.age" -> "年龄≥65岁";
            case "crb_65.sbp","crb_65.dbp" -> "低血压";
            case "centor.age" -> v>=45?"年龄≥45岁":"年龄3–14岁";
            default -> spec.label();
        };
    }
    private static String shortLabel(ItemSpec spec) {
        return switch(spec.key()) {
            case "chf" -> "心力衰竭"; case "stroke" -> "卒中/TIA/血栓栓塞"; case "vascular" -> "血管疾病";
            case "labile_inr" -> "INR不稳定"; case "drugs" -> "合用抗血小板药/NSAIDs"; case "alcohol" -> "酗酒";
            case "bleeding_history" -> "出血史"; case "tonsil_exudate" -> "扁桃体渗出/肿大";
            default -> spec.label();
        };
    }

    public static final String ANTICOAGULATED_CONCLUSION="已在口服抗凝，请评估依从性及可纠正出血因素";
    public static final String HAS_BLED_NOTE="出血风险高不能作为不启用口服抗凝的依据";
    public static final String CRB_NOTE="评分需结合年龄、基础疾病、社会经济状况、胃肠功能及治疗依从性综合判断；对流感病毒肺炎可能低估严重度";

    /** Conclusion for a complete, non-special result. */
    public static String conclusion(String calculator,int score,boolean anticoagulated) {
        return switch(calculator) {
            case CHA2DS2_VA -> anticoagulated?ANTICOAGULATED_CONCLUSION
                    :score>=2?"推荐口服抗凝（Ⅰ类）":score==1?"可考虑口服抗凝（Ⅱa 类），医患共同决策":"无需以预防卒中为目的的抗栓治疗";
            case HAS_BLED -> score>=3?"出血风险较高，请纠正可改变的出血危险因素并加强随访":"出血风险未达高危，仍应关注可改变的出血危险因素";
            case CRB_65 -> score>=3?"高危：应住院治疗":score>=1?"中危：建议住院或严格随访下院外治疗":"低危：可门诊治疗";
            case CENTOR -> score>=3?"建议咽拭子 A 族链球菌快速抗原检测，或考虑经验性抗链球菌治疗（青霉素类首选，疗程 10 天）"
                    :score==2?"建议快速抗原检测，阳性再治疗":"病毒感染可能大，不建议常规使用抗菌药物";
            default -> null;
        };
    }

    public static String specialConclusion(Collection<String> keys) {
        return keys.contains("mechanical_valve")||keys.contains("moderate_severe_mitral_stenosis")
                ?"应使用华法林，不适用 DOAC":"无需评分，应常规抗凝";
    }

    public static boolean autoExpand(String calculator,String status,Integer score,boolean anticoagulated) {
        if(!"COMPLETE".equals(status)||score==null) return false;
        return CHA2DS2_VA.equals(calculator)&&score>=2&&!anticoagulated||CRB_65.equals(calculator)&&score>=1;
    }

    /** “【临床评分】CHA2DS2-VA 3分（高血压1、年龄65–74岁1、糖尿病1）：推荐口服抗凝（Ⅰ类）”; null unless complete. */
    public static String recordLine(String calculator,String status,Integer score,String conclusion,Map<String,Object> items,
                                    Collection<String> specialKeys) {
        var scale=scale(calculator);
        if(scale==null||conclusion==null) return null;
        if("SPECIAL_POPULATION".equals(status)) {
            var labels=scale.items().stream().filter(i->specialKeys.contains(i.key())).map(ItemSpec::label).toList();
            return "【临床评分】"+scale.shortName()+" 特殊人群（"+String.join("、",labels)+"）："+conclusion;
        }
        if(!"COMPLETE".equals(status)||score==null) return null;
        var counted=new ArrayList<String>();int sum=0;
        for(var spec:scale.items()) {
            int p=points(calculator,spec,items.get(spec.key()),items);
            if(p!=0) {counted.add(countedLabel(calculator,spec,items.get(spec.key()))+p);sum+=p;}
        }
        String detail=sum==score&&!counted.isEmpty()?"（"+String.join("、",counted)+"）":"";
        return "【临床评分】"+scale.shortName()+" "+score+"分"+detail+"："+conclusion;
    }

    /** Validates and normalizes doctor-supplied items: unknown keys or wrong value types are rejected. */
    public static Map<String,Object> normalizeItems(String calculator,Map<String,?> raw) {
        var scale=scale(calculator);
        if(scale==null) throw new IllegalArgumentException("calculator");
        var result=new LinkedHashMap<String,Object>();
        scale.items().forEach(i->result.put(i.key(),null));
        if(raw!=null) for(var e:raw.entrySet()) {
            var spec=scale.item(e.getKey()).orElseThrow(()->new IllegalArgumentException("item"));
            Object v=e.getValue();
            if(v==null) continue;
            if(spec.kind()==Kind.BOOLEAN) {
                if(!(v instanceof Boolean)) throw new IllegalArgumentException("boolean");
                result.put(spec.key(),v);
            } else {
                if(!(v instanceof Number n)||!Double.isFinite(n.doubleValue())||n.doubleValue()<0||n.doubleValue()>300)
                    throw new IllegalArgumentException("number");
                double d=n.doubleValue();
                result.put(spec.key(),d==Math.rint(d)?(Object)(int)d:(Object)d);
            }
        }
        return result;
    }

    /** Parameters for the knowledge base: our item keys equal its keys except Centor's inverted cough flag. */
    public static Map<String,Object> kbParams(String calculator,Map<String,Object> items) {
        var params=new LinkedHashMap<String,Object>();
        items.forEach((k,v)->{
            if(CENTOR.equals(calculator)&&"no_cough".equals(k)) {if(v!=null) params.put("no_cough",v);}
            else if(v!=null) params.put(k,v);
        });
        return params;
    }
    /** Knowledge-base pending field → RHN item key. */
    public static String itemKey(String calculator,String kbKey) {
        return CENTOR.equals(calculator)&&"cough".equals(kbKey)?"no_cough":kbKey;
    }

    public static ClinicalScoreSource source(String type,String detail,Instant at) {return new ClinicalScoreSource(type,detail,at);}
}
