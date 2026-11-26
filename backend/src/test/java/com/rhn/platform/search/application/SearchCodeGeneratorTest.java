package com.rhn.platform.search.application;

import com.rhn.platform.search.api.ClinicalTextSearchMatcher;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class SearchCodeGeneratorTest {
    private final SearchCodeGenerator generator = new SearchCodeGenerator(new WubiCodeProvider() {
        private final Map<Integer, String> values = Map.of(
                (int) '黄', "amw", (int) '芪', "aqab", (int) '对', "cf", (int) '乙', "nnll");

        @Override public String codePointCode(int codePoint) { return values.get(codePoint); }
        @Override public String version() { return "test-wubi"; }
    });

    @Test
    void generatesDeterministicPinyinAndWubiInitials() {
        var codes = generator.generate(" 黄芪 ");

        assertThat(codes.normalizedName()).isEqualTo("黄芪");
        assertThat(codes.pinyin()).isEqualTo("HQ");
        assertThat(codes.wubi()).isEqualTo("AA");
        assertThat(codes.generatorVersion()).isEqualTo("search-code-v1+test-wubi");
    }

    @Test
    void preservesAsciiAndNormalizesFullWidthCharacters() {
        var codes = generator.generate("Ａ-对乙 01");

        assertThat(codes.normalizedName()).isEqualTo("A-对乙 01");
        assertThat(codes.pinyin()).isEqualTo("ADY01");
        assertThat(codes.wubi()).isEqualTo("ACN01");
    }

    @Test
    void extractsFullPinyinAndRanksLeftMatchesBeforeMiddleAndSpecMatches() {
        assertThat(ClinicalTextSearchMatcher.pinyinInitials("引流管冲洗")).isEqualTo("ylgcx");
        assertThat(ClinicalTextSearchMatcher.fullPinyin("引流管冲洗")).isEqualTo("yinliuguanchongxi");
        assertThat(ClinicalTextSearchMatcher.fullPinyin("复方氯化钠注射液")).isEqualTo("fufanglvhuanazhusheye");

        // AC 1/2/3/5/6: 首字母、全拼、中文左匹配均归入 Tier 1，且忽略大小写与首尾空格
        assertThat(ClinicalTextSearchMatcher.leftMatchTier("  YL  ", List.of("引流管冲洗"), List.of(), List.of()))
                .isEqualTo(ClinicalTextSearchMatcher.TIER_PRIMARY_LEFT);
        assertThat(ClinicalTextSearchMatcher.leftMatchTier("yinliu", List.of("引流管冲洗"), List.of(), List.of()))
                .isEqualTo(ClinicalTextSearchMatcher.TIER_PRIMARY_LEFT);
        assertThat(ClinicalTextSearchMatcher.leftMatchTier("引流", List.of("引流管冲洗"), List.of(), List.of()))
                .isEqualTo(ClinicalTextSearchMatcher.TIER_PRIMARY_LEFT);

        // Tier 2: 别名/编码左匹配
        assertThat(ClinicalTextSearchMatcher.leftMatchTier("yl", List.of("复方制剂"), List.of("引流专用液"), List.of()))
                .isEqualTo(ClinicalTextSearchMatcher.TIER_SECONDARY_LEFT);

        // AC 4: 仅在规格(250ml)或名称中间命中归入 Tier 3
        assertThat(ClinicalTextSearchMatcher.leftMatchTier("m", List.of("吗丁啉"), List.of(), List.of()))
                .isEqualTo(ClinicalTextSearchMatcher.TIER_PRIMARY_LEFT);
        assertThat(ClinicalTextSearchMatcher.leftMatchTier("M", List.of("复方氯化钠注射液"), List.of(), List.of("250ml")))
                .isEqualTo(ClinicalTextSearchMatcher.TIER_NON_LEFT);
        assertThat(ClinicalTextSearchMatcher.leftMatchTier("引流", List.of("中心引流管"), List.of(), List.of()))
                .isEqualTo(ClinicalTextSearchMatcher.TIER_NON_LEFT);
    }
}
