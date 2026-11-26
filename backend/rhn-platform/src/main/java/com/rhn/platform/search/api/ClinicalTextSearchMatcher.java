package com.rhn.platform.search.api;

import net.sourceforge.pinyin4j.PinyinHelper;
import net.sourceforge.pinyin4j.format.HanyuPinyinCaseType;
import net.sourceforge.pinyin4j.format.HanyuPinyinOutputFormat;
import net.sourceforge.pinyin4j.format.HanyuPinyinToneType;
import net.sourceforge.pinyin4j.format.HanyuPinyinVCharType;
import net.sourceforge.pinyin4j.format.exception.BadHanyuPinyinOutputFormatCombination;

import java.text.Normalizer;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/**
 * 门诊医嘱与目录检索使用的拼音（首字母/全拼）及左匹配分层工具。
 * 所有层级的同层比较均配合稳定排序使用，不改变既有业务相关性顺序。
 */
public final class ClinicalTextSearchMatcher {
    public static final int TIER_PRIMARY_LEFT = 1;
    public static final int TIER_SECONDARY_LEFT = 2;
    public static final int TIER_NON_LEFT = 3;

    private static final int CACHE_LIMIT = 8192;
    private static final HanyuPinyinOutputFormat PINYIN_FORMAT = createFormat();
    private static final Map<String, PinyinCodes> PINYIN_CACHE = Collections.synchronizedMap(
            new LinkedHashMap<>(256, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, PinyinCodes> eldest) {
                    return size() > CACHE_LIMIT;
                }
            });

    private ClinicalTextSearchMatcher() {}

    private static HanyuPinyinOutputFormat createFormat() {
        HanyuPinyinOutputFormat format = new HanyuPinyinOutputFormat();
        format.setCaseType(HanyuPinyinCaseType.LOWERCASE);
        format.setToneType(HanyuPinyinToneType.WITHOUT_TONE);
        format.setVCharType(HanyuPinyinVCharType.WITH_V);
        return format;
    }

    /** 规范化查询词或名称：NFKC 归一化、去首尾空白、折叠连续空白并转小写。 */
    public static String normalizeText(String value) {
        if (value == null) return "";
        return Normalizer.normalize(value, Normalizer.Form.NFKC).trim()
                .replaceAll("\\s+", " ")
                .toLowerCase(Locale.ROOT);
    }

    /** 去除全部空白的规范化字符串，用于拼音首字母与全拼比对。 */
    public static String compactText(String value) {
        return normalizeText(value).replaceAll("\\s+", "");
    }

    /** 提取小写拼音首字母（ASCII 字母数字保留，汉字取常用首音首字母）。 */
    public static String pinyinInitials(String value) {
        return codes(value).initials();
    }

    /** 提取小写全拼（ASCII 字母数字保留，汉字取常用首音无声调全拼，ü 记作 v）。 */
    public static String fullPinyin(String value) {
        return codes(value).full();
    }

    /** 判断候选文本集合中是否存在任一字段命中原文、拼音首字母或全拼。 */
    public static boolean matchesAny(String query, String... texts) {
        String textQuery = normalizeText(query);
        if (textQuery.isEmpty()) return true;
        String compactQuery = textQuery.replaceAll("\\s+", "");
        if (texts == null) return false;
        for (String text : texts) {
            if (matchesSingle(text, textQuery, compactQuery)) return true;
        }
        return false;
    }

    /** 判断单个文本是否对查询词构成左匹配（原文开头、拼音首字母开头或全拼开头）。 */
    public static boolean isLeftMatch(String query, String text) {
        String textQuery = normalizeText(query);
        if (textQuery.isEmpty()) return false;
        return isLeftMatchNormalized(text, textQuery, textQuery.replaceAll("\\s+", ""));
    }

    /**
     * 计算候选条目的左匹配优先级层级：
     * 1 = 主名称左匹配，2 = 别名/商品名/本地名/编码左匹配，3 = 非左匹配（中间/规格/相似度等）。
     */
    public static int leftMatchTier(String query,
                                    Collection<String> primaryTexts,
                                    Collection<String> secondaryTexts,
                                    Collection<String> fallbackTexts) {
        String textQuery = normalizeText(query);
        if (textQuery.isEmpty()) return TIER_PRIMARY_LEFT;
        String compactQuery = textQuery.replaceAll("\\s+", "");
        if (anyLeftMatch(primaryTexts, textQuery, compactQuery)) return TIER_PRIMARY_LEFT;
        if (anyLeftMatch(secondaryTexts, textQuery, compactQuery)) return TIER_SECONDARY_LEFT;
        return TIER_NON_LEFT;
    }

    private static boolean anyLeftMatch(Collection<String> texts, String textQuery, String compactQuery) {
        if (texts == null || texts.isEmpty()) return false;
        for (String text : texts) {
            if (isLeftMatchNormalized(text, textQuery, compactQuery)) return true;
        }
        return false;
    }

    private static boolean isLeftMatchNormalized(String text, String textQuery, String compactQuery) {
        if (text == null || text.isBlank()) return false;
        String normText = normalizeText(text);
        if (normText.startsWith(textQuery)) return true;
        PinyinCodes codes = codes(normText);
        return codes.initials().startsWith(compactQuery) || codes.full().startsWith(compactQuery);
    }

    private static boolean matchesSingle(String text, String textQuery, String compactQuery) {
        if (text == null || text.isBlank()) return false;
        String normText = normalizeText(text);
        if (normText.contains(textQuery)) return true;
        PinyinCodes codes = codes(normText);
        return codes.initials().contains(compactQuery) || codes.full().contains(compactQuery);
    }

    private static PinyinCodes codes(String value) {
        if (value == null || value.isBlank()) return PinyinCodes.EMPTY;
        String normalized = normalizeText(value);
        if (normalized.isEmpty()) return PinyinCodes.EMPTY;
        PinyinCodes cached = PINYIN_CACHE.get(normalized);
        if (cached != null) return cached;
        StringBuilder initials = new StringBuilder();
        StringBuilder full = new StringBuilder();
        normalized.codePoints().forEach(codePoint -> {
            if (Character.isLetterOrDigit(codePoint) && codePoint < 128) {
                initials.appendCodePoint(codePoint);
                full.appendCodePoint(codePoint);
                return;
            }
            if (!isHan(codePoint) || !Character.isBmpCodePoint(codePoint)) return;
            try {
                String[] values = PinyinHelper.toHanyuPinyinStringArray((char) codePoint, PINYIN_FORMAT);
                if (values != null && values.length > 0 && !values[0].isEmpty()) {
                    String syllable = values[0].replace("u:", "v");
                    initials.append(syllable.charAt(0));
                    full.append(syllable);
                }
            } catch (BadHanyuPinyinOutputFormatCombination exception) {
                throw new IllegalStateException("拼音编码生成器配置错误", exception);
            }
        });
        PinyinCodes computed = new PinyinCodes(initials.toString(), full.toString());
        PINYIN_CACHE.put(normalized, computed);
        return computed;
    }

    private static boolean isHan(int codePoint) {
        return Character.UnicodeScript.of(codePoint) == Character.UnicodeScript.HAN;
    }

    private record PinyinCodes(String initials, String full) {
        static final PinyinCodes EMPTY = new PinyinCodes("", "");
    }
}
