package com.rhn.platform.search.application;

import com.rhn.platform.search.api.ClinicalTextSearchMatcher;
import org.springframework.stereotype.Component;

import java.text.Normalizer;
import java.util.Locale;

@Component
public class SearchCodeGenerator {
    public static final String VERSION = "search-code-v1";

    private final WubiCodeProvider wubiCodes;

    public SearchCodeGenerator(WubiCodeProvider wubiCodes) {
        this.wubiCodes = wubiCodes;
    }

    public GeneratedCodes generate(String value) {
        String name = normalizeName(value);
        return new GeneratedCodes(name,
                limit(ClinicalTextSearchMatcher.pinyinInitials(name).toUpperCase(Locale.ROOT)),
                wubiInitials(name),
                VERSION + "+" + wubiCodes.version());
    }

    public String normalizeQuery(String value) {
        if (value == null) return "";
        return Normalizer.normalize(value, Normalizer.Form.NFKC).trim().replaceAll("\\s+", " ")
                .toUpperCase(Locale.ROOT);
    }

    private String normalizeName(String value) {
        String normalized = normalizeQuery(value);
        if (normalized.isBlank()) throw new IllegalArgumentException("检索名称不能为空");
        if (normalized.length() > 300) throw new IllegalArgumentException("检索名称不能超过300个字符");
        return normalized;
    }

    private String wubiInitials(String value) {
        StringBuilder result = new StringBuilder();
        value.codePoints().forEach(codePoint -> {
            if (Character.isLetterOrDigit(codePoint) && codePoint < 128) {
                result.appendCodePoint(Character.toUpperCase(codePoint));
                return;
            }
            if (!isHan(codePoint)) return;
            String code = wubiCodes.codePointCode(codePoint);
            if (code != null && !code.isBlank()) result.append(Character.toUpperCase(code.charAt(0)));
        });
        return limit(result.toString());
    }

    private boolean isHan(int codePoint) {
        return Character.UnicodeScript.of(codePoint) == Character.UnicodeScript.HAN;
    }

    private String limit(String value) {
        if (value.isEmpty()) return null;
        return value.length() <= 128 ? value : value.substring(0, 128);
    }

    public record GeneratedCodes(String normalizedName, String pinyin, String wubi, String generatorVersion) {}
}
