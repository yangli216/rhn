package com.rhn.ai.application;

import org.junit.jupiter.api.Test;
import java.util.*;
import static com.rhn.ai.application.ClinicalScoreRules.*;
import static org.assertj.core.api.Assertions.*;

class ClinicalScoreRulesTest {
    private static List<Diagnosis> dx(String code,String name){return List.of(new Diagnosis(code,name));}

    @Test void triggersFollowDiagnosisCodesAgeAndUnconfirmedWording() {
        assertThat(triggers(dx("I48.000","心房颤动"),70)).containsExactly(CHA2DS2_VA,HAS_BLED);
        assertThat(triggers(dx("I48.100","心房扑动"),null)).containsExactly(CHA2DS2_VA,HAS_BLED);
        assertThat(triggers(dx("I48.000","房颤待查"),70)).isEmpty();
        assertThat(triggers(dx("I48.000","疑似房颤"),70)).isEmpty();
        assertThat(triggers(dx("I48.000","房颤？"),70)).isEmpty();
        assertThat(triggers(List.of(new Diagnosis("I10","高血压"),new Diagnosis("E11.900","2型糖尿病")),70)).isEmpty();
        assertThat(triggers(dx("J18.900","肺炎"),18)).containsExactly(CRB_65);
        assertThat(triggers(dx("J18.900","肺炎"),16)).isEmpty();
        assertThat(triggers(dx("J15.900","医院获得性肺炎"),40)).isEmpty();
        assertThat(triggers(dx("J69.000","吸入性肺炎"),40)).isEmpty();
        assertThat(triggers(dx("J11.000","流行性感冒伴肺炎"),40)).isEmpty();
        assertThat(triggers(dx("J03.900","急性扁桃体炎"),2)).isEmpty();
        assertThat(triggers(dx("J03.900","急性扁桃体炎"),3)).containsExactly(CENTOR);
        assertThat(triggers(dx("J02.900","急性咽炎"),30)).containsExactly(CENTOR);
    }

    @Test void structuredDiagnosisMapUsesIcdRangesAndOnlyYieldsTrueKeys() {
        assertThat(diagnosisItems(CHA2DS2_VA,"I10.x00x002")).containsExactly("htn");
        assertThat(diagnosisItems(CHA2DS2_VA,"I15.000")).containsExactly("htn");
        assertThat(diagnosisItems(CHA2DS2_VA,"I11.000")).containsExactly("htn","chf");
        assertThat(diagnosisItems(CHA2DS2_VA,"E14.900")).containsExactly("dm");
        assertThat(diagnosisItems(CHA2DS2_VA,"I50.900")).containsExactly("chf");
        assertThat(diagnosisItems(CHA2DS2_VA,"G45.900")).containsExactly("stroke");
        assertThat(diagnosisItems(CHA2DS2_VA,"I74.300")).containsExactly("stroke");
        assertThat(diagnosisItems(CHA2DS2_VA,"I25.100")).containsExactly("vascular");
        assertThat(diagnosisItems(CHA2DS2_VA,"I73.900")).containsExactly("vascular");
        assertThat(diagnosisItems(CHA2DS2_VA,"I73.000")).isEmpty();
        assertThat(diagnosisItems(CHA2DS2_VA,"I42.100")).containsExactly("hcm");
        assertThat(diagnosisItems(CHA2DS2_VA,"I42.200")).containsExactly("hcm");
        // Codes without severity/valve type/organ involvement never set special populations.
        assertThat(diagnosisItems(CHA2DS2_VA,"E85.400")).isEmpty();
        assertThat(diagnosisItems(CHA2DS2_VA,"I05.000")).isEmpty();
        assertThat(diagnosisItems(CHA2DS2_VA,"I05.200")).isEmpty();
        assertThat(diagnosisItems(CHA2DS2_VA,"I34.200")).isEmpty();
        assertThat(diagnosisItems(CHA2DS2_VA,"Z95.200")).isEmpty();
        assertThat(diagnosisItems(HAS_BLED,"I63.900")).containsExactly("stroke_history");
        assertThat(diagnosisItems(CRB_65,"I10")).isEmpty();
    }

    @Test void medicationClassesMatchGenericNames() {
        assertThat(anticoagulant("利伐沙班片")).isTrue();assertThat(anticoagulant("华法林钠片")).isTrue();
        assertThat(anticoagulant("阿司匹林肠溶片")).isFalse();
        assertThat(antiplateletOrNsaid("阿司匹林肠溶片")).isTrue();assertThat(antiplateletOrNsaid("洛索洛芬钠片")).isTrue();
        assertThat(antiplateletOrNsaid("氨氯地平片")).isFalse();
    }

    @Test void familyHistoryStrippingDropsOnlyKinshipClauses() {
        assertThat(stripFamilyHistory("女，72岁，高血压10年")).isEqualTo("女，72岁，高血压10年");
        assertThat(stripFamilyHistory("父亲脑梗死")).isEmpty();
        assertThat(stripFamilyHistory("高血压10年；父亲脑梗死，母亲糖尿病。否认冠心病")).isEqualTo("高血压10年；否认冠心病");
        assertThat(stripFamilyHistory("子宫肌瘤术后，家族中无类似疾病\n糖尿病5年")).isEqualTo("子宫肌瘤术后，糖尿病5年");
        assertThat(stripFamilyHistory(null)).isEmpty();
    }

    @Test void conclusionsCoverEveryThreshold() {
        assertThat(conclusion(CHA2DS2_VA,0,false)).isEqualTo("无需以预防卒中为目的的抗栓治疗");
        assertThat(conclusion(CHA2DS2_VA,1,false)).isEqualTo("可考虑口服抗凝（Ⅱa 类），医患共同决策");
        assertThat(conclusion(CHA2DS2_VA,2,false)).isEqualTo("推荐口服抗凝（Ⅰ类）");
        assertThat(conclusion(CHA2DS2_VA,5,true)).isEqualTo(ANTICOAGULATED_CONCLUSION).doesNotContain("推荐口服抗凝");
        assertThat(specialConclusion(List.of("hcm"))).isEqualTo("无需评分，应常规抗凝");
        assertThat(specialConclusion(List.of("cardiac_amyloidosis","moderate_severe_mitral_stenosis"))).isEqualTo("应使用华法林，不适用 DOAC");
        assertThat(conclusion(CRB_65,0,false)).isEqualTo("低危：可门诊治疗");
        assertThat(conclusion(CRB_65,1,false)).isEqualTo("中危：建议住院或严格随访下院外治疗");
        assertThat(conclusion(CRB_65,2,false)).isEqualTo("中危：建议住院或严格随访下院外治疗");
        assertThat(conclusion(CRB_65,3,false)).isEqualTo("高危：应住院治疗");
        assertThat(conclusion(CENTOR,3,false)).isEqualTo("建议咽拭子 A 族链球菌快速抗原检测，或考虑经验性抗链球菌治疗（青霉素类首选，疗程 10 天）");
        assertThat(conclusion(CENTOR,2,false)).isEqualTo("建议快速抗原检测，阳性再治疗");
        assertThat(conclusion(CENTOR,1,false)).isEqualTo("病毒感染可能大，不建议常规使用抗菌药物");
        assertThat(conclusion(CENTOR,-1,false)).isEqualTo("病毒感染可能大，不建议常规使用抗菌药物");
        assertThat(autoExpand(CHA2DS2_VA,"COMPLETE",2,false)).isTrue();
        assertThat(autoExpand(CHA2DS2_VA,"COMPLETE",2,true)).isFalse();
        assertThat(autoExpand(CHA2DS2_VA,"PENDING",3,false)).isFalse();
        assertThat(autoExpand(CRB_65,"COMPLETE",1,false)).isTrue();
        assertThat(autoExpand(CRB_65,"COMPLETE",0,false)).isFalse();
        assertThat(autoExpand(CENTOR,"COMPLETE",4,false)).isFalse();
    }

    @Test void recordLineListsCountedItemsAndIsNullWhenIncomplete() {
        var items=new LinkedHashMap<String,Object>(Map.of("chf",false,"htn",true,"age",70,"dm",true,"stroke",false,"vascular",false));
        assertThat(recordLine(CHA2DS2_VA,"COMPLETE",3,"推荐口服抗凝（Ⅰ类）",items,List.of()))
                .isEqualTo("【临床评分】CHA2DS2-VA 3分（高血压1、年龄65–74岁1、糖尿病1）：推荐口服抗凝（Ⅰ类）");
        assertThat(recordLine(CHA2DS2_VA,"PENDING",3,null,items,List.of())).isNull();
        var centor=new HashMap<String,Object>(Map.of("tonsil_exudate",true,"tender_cervical_nodes",false,"fever",true,"no_cough",true,"age",50));
        assertThat(recordLine(CENTOR,"COMPLETE",2,conclusion(CENTOR,2,false),centor,List.of()))
                .isEqualTo("【临床评分】改良Centor 2分（扁桃体渗出/肿大1、发热（体温>38℃）1、无咳嗽1、年龄≥45岁-1）：建议快速抗原检测，阳性再治疗");
        var crb=new HashMap<String,Object>(Map.of("confusion",false,"rr",32,"sbp",85,"dbp",50,"age",40));
        assertThat(recordLine(CRB_65,"COMPLETE",2,conclusion(CRB_65,2,false),crb,List.of())).contains("呼吸频率≥30次/分1、低血压1）");
    }

    @Test void itemNormalizationRejectsUnknownKeysAndWrongTypes() {
        assertThat(normalizeItems(HAS_BLED,Map.of("sbp",161.0,"drugs",true))).containsEntry("sbp",161).containsEntry("drugs",true).containsEntry("age",null);
        assertThatThrownBy(()->normalizeItems(HAS_BLED,Map.of("name","张三"))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->normalizeItems(HAS_BLED,Map.of("drugs","yes"))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->normalizeItems(HAS_BLED,Map.of("sbp",true))).isInstanceOf(IllegalArgumentException.class);
    }
}
